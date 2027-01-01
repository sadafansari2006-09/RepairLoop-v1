const express = require("express");
const { asyncHandler, AppError, isMissingRelationError } = require("../utils/errors");
const { validate } = require("../middleware/validate");
const {
  updateProfileSchema,
  updateRepairerProfileSchema,
} = require("../validators/schemas");
const { haversineKm, parsePagination } = require("../utils/constants");
const {
  extractStoragePath,
  isOwnedStoragePath,
  signImageUrl,
} = require("../services/storageService");

const roundApprox = (v) =>
  v === null || v === undefined || !Number.isFinite(Number(v))
    ? null
    : Math.round(Number(v) * 100) / 100;

function createProfileRouter({ requireAuth, requireRole, getSupabase }) {
  const router = express.Router();

  // Current user's full profile
  router.get(
    "/profiles/me",
    requireAuth,
    asyncHandler(async (req, res) => {
      const { data: profile, error } = await req.supabase
        .from("profiles")
        .select("*")
        .eq("id", req.user.id)
        .single();

      if (error) throw new AppError(404, "Profile not found.", "NOT_FOUND");

      let repairerProfile = null;
      if (profile.role === "repairer") {
        const { data: rp, error: rpError } = await req.supabase
          .from("repairer_profiles")
          .select("*")
          .eq("id", req.user.id)
          .maybeSingle();

        if (!rpError) repairerProfile = rp;
      }

      const signedAvatar = profile.avatar_url
        ? await signImageUrl(req.supabase, profile.avatar_url)
        : null;

      res.json({
        success: true,
        profile: { ...profile, avatar_url: signedAvatar },
        repairerProfile,
      });
    })
  );

  // Update current user's profile
  router.patch(
    "/profiles/me",
    requireAuth,
    validate(updateProfileSchema),
    asyncHandler(async (req, res) => {
      const payload = {};
      if (req.body.name !== undefined) payload.name = req.body.name;
      if (req.body.phone !== undefined) payload.phone = req.body.phone;
      if (req.body.location !== undefined) payload.location = req.body.location;
      if (req.body.bio !== undefined) payload.bio = req.body.bio;
      if (req.body.avatarUrl !== undefined) {
        if (req.body.avatarUrl && !isOwnedStoragePath(req.body.avatarUrl, req.user.id)) {
          throw new AppError(403, "You can only use your own uploaded avatar image.", "FORBIDDEN");
        }
        payload.avatar_url = req.body.avatarUrl
          ? extractStoragePath(req.body.avatarUrl) || req.body.avatarUrl
          : null;
      }
      if (req.body.latitude !== undefined) payload.latitude = req.body.latitude;
      if (req.body.longitude !== undefined) payload.longitude = req.body.longitude;

      if (Object.keys(payload).length === 0) {
        throw new AppError(400, "No valid profile fields provided.", "VALIDATION_ERROR");
      }

      let { data, error } = await req.supabase
        .from("profiles")
        .update(payload)
        .eq("id", req.user.id)
        .select()
        .single();

      // Graceful fallback if optional migration columns (bio/lat/lng) aren't applied yet
      if (error && isMissingRelationError(error)) {
        const legacyPayload = {};
        if (payload.name !== undefined) legacyPayload.name = payload.name;
        if (payload.phone !== undefined) legacyPayload.phone = payload.phone;
        if (payload.location !== undefined) legacyPayload.location = payload.location;
        if (payload.avatar_url !== undefined) legacyPayload.avatar_url = payload.avatar_url;

        const fallback = await req.supabase
          .from("profiles")
          .update(legacyPayload)
          .eq("id", req.user.id)
          .select()
          .single();
        data = fallback.data;
        error = fallback.error;
      }

      if (error) throw new AppError(500, "Failed to update profile.", "DB_ERROR");

      const signedAvatar = data?.avatar_url
        ? await signImageUrl(req.supabase, data.avatar_url)
        : null;

      res.json({ success: true, profile: { ...data, avatar_url: signedAvatar } });
    })
  );

  // Public/authenticated repairer discovery with search, category, rating, and Haversine distance filtering
  router.get(
    "/repairers",
    asyncHandler(async (req, res) => {
      const supabase = getSupabase();
      const { q, category, minRating, lat, lng, maxDistanceKm } = req.query;
      const { page, limit } = parsePagination(req.query, 20, 50);

      // Load public fields ONLY (never email or phone!)
      const { data: profiles, error: pError } = await supabase
        .from("profiles")
        .select("id, name, location, shop_name, specialty, member_since, avatar_url, rating")
        .eq("role", "repairer");

      if (pError) throw new AppError(500, "Failed to load repairers.", "DB_ERROR");

      const repairerIds = (profiles || []).map((p) => p.id);
      let extendedMap = {};
      let completedMap = {};
      let reviewCountMap = {};

      if (repairerIds.length > 0) {
        const { data: rpData, error: rpErr } = await supabase
          .from("repairer_profiles")
          .select("*")
          .in("id", repairerIds);
        if (!rpErr && rpData) {
          extendedMap = Object.fromEntries(rpData.map((r) => [r.id, r]));
        }

        const { data: jobsData } = await supabase
          .from("repair_jobs")
          .select("repairer_id")
          .eq("status", "completed")
          .in("repairer_id", repairerIds);
        for (const j of jobsData || []) {
          completedMap[j.repairer_id] = (completedMap[j.repairer_id] || 0) + 1;
        }

        const { data: revData, error: revErr } = await supabase
          .from("reviews")
          .select("repairer_id, rating")
          .in("repairer_id", repairerIds);
        if (!revErr && revData) {
          const sumMap = {};
          for (const r of revData) {
            sumMap[r.repairer_id] = (sumMap[r.repairer_id] || 0) + r.rating;
            reviewCountMap[r.repairer_id] = (reviewCountMap[r.repairer_id] || 0) + 1;
          }
          for (const id of Object.keys(sumMap)) {
            reviewCountMap[id] = {
              count: reviewCountMap[id],
              avg: Math.round((sumMap[id] / reviewCountMap[id]) * 100) / 100,
            };
          }
        }
      }

      const userLat = lat !== undefined ? Number(lat) : null;
      const userLng = lng !== undefined ? Number(lng) : null;
      const maxDist = maxDistanceKm !== undefined ? Number(maxDistanceKm) : null;
      const minRate = minRating !== undefined ? Number(minRating) : 0;
      const search = q ? String(q).trim().toLowerCase() : "";
      const catFilter = category ? String(category).trim().toLowerCase() : "";

      let list = (profiles || []).map((p) => {
        const ext = extendedMap[p.id];
        const revInfo = reviewCountMap[p.id];
        const avgRating = revInfo ? revInfo.avg : Number(ext?.avg_rating ?? p.rating ?? 0);
        const reviewCount = revInfo ? revInfo.count : Number(ext?.review_count ?? 0);
        const distanceKm =
          userLat !== null && userLng !== null && ext?.latitude != null && ext?.longitude != null
            ? haversineKm(userLat, userLng, ext.latitude, ext.longitude)
            : null;

        return {
          id: p.id,
          name: p.name,
          businessName: ext?.business_name || p.shop_name || `${p.name} Repairs`,
          bio: ext?.bio || "",
          specialty: p.specialty || (ext?.specializations || []).join(", ") || "",
          specializations: ext?.specializations || (p.specialty ? [p.specialty] : []),
          serviceCategories: ext?.service_categories || [],
          yearsExperience: ext?.years_experience ?? null,
          serviceLocation: ext?.service_location || p.location || "Location not specified",
          latitude: roundApprox(ext?.latitude),
          longitude: roundApprox(ext?.longitude),
          serviceRadiusKm: ext?.service_radius_km ?? 15,
          isAvailable: ext?.is_available ?? true,
          memberSince: p.member_since,
          avatarUrl: p.avatar_url,
          avgRating,
          reviewCount,
          completedJobs: completedMap[p.id] || 0,
          distanceKm,
        };
      });

      if (search) {
        list = list.filter((r) =>
          [r.name, r.businessName, r.specialty, r.serviceLocation, ...r.specializations]
            .join(" ")
            .toLowerCase()
            .includes(search)
        );
      }

      if (catFilter && catFilter !== "all") {
        list = list.filter((r) => {
          const cats = [...r.serviceCategories, ...r.specializations, r.specialty]
            .join(" ")
            .toLowerCase();
          return cats.includes(catFilter);
        });
      }

      if (minRate > 0) {
        list = list.filter((r) => r.avgRating >= minRate);
      }

      if (maxDist !== null && Number.isFinite(maxDist) && maxDist > 0) {
        list = list.filter((r) => r.distanceKm !== null && r.distanceKm <= maxDist);
      }

      // Sort by distance if provided, otherwise rating then completed jobs
      list.sort((a, b) => {
        if (a.distanceKm !== null && b.distanceKm !== null) return a.distanceKm - b.distanceKm;
        if (a.distanceKm !== null) return -1;
        if (b.distanceKm !== null) return 1;
        if (b.avgRating !== a.avgRating) return b.avgRating - a.avgRating;
        return b.completedJobs - a.completedJobs;
      });

      const total = list.length;
      const start = (page - 1) * limit;
      const paginated = await Promise.all(
        list.slice(start, start + limit).map(async (r) => ({
          ...r,
          avatarUrl: r.avatarUrl ? await signImageUrl(supabase, r.avatarUrl) : null,
        }))
      );

      res.json({
        success: true,
        repairers: paginated,
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) || 1 },
      });
    })
  );

  // Single public repairer profile with recent reviews
  router.get(
    "/repairers/:id",
    asyncHandler(async (req, res) => {
      const supabase = getSupabase();
      const { id } = req.params;

      const { data: profile, error } = await supabase
        .from("profiles")
        .select("id, name, location, shop_name, specialty, member_since, avatar_url, rating, role")
        .eq("id", id)
        .eq("role", "repairer")
        .maybeSingle();

      if (error || !profile) {
        throw new AppError(404, "Repairer not found.", "NOT_FOUND");
      }

      const { data: ext } = await supabase
        .from("repairer_profiles")
        .select("*")
        .eq("id", id)
        .maybeSingle();

      const { count: completedJobs } = await supabase
        .from("repair_jobs")
        .select("id", { count: "exact", head: true })
        .eq("repairer_id", id)
        .eq("status", "completed");

      const { data: reviews, error: revErr } = await supabase
        .from("reviews")
        .select("id, rating, comment, category, created_at, customer_id")
        .eq("repairer_id", id)
        .order("created_at", { ascending: false })
        .limit(30);

      let formattedReviews = [];
      if (!revErr && reviews && reviews.length > 0) {
        const customerIds = [...new Set(reviews.map((r) => r.customer_id))];
        const { data: customers } = await supabase
          .from("profiles")
          .select("id, name")
          .in("id", customerIds);
        const nameMap = Object.fromEntries((customers || []).map((c) => [c.id, c.name]));
        formattedReviews = reviews.map((r) => ({
          id: r.id,
          rating: r.rating,
          comment: r.comment,
          category: r.category,
          createdAt: r.created_at,
          customerName: nameMap[r.customer_id] || "Customer",
        }));
      }

      const avgRating =
        formattedReviews.length > 0
          ? Math.round(
              (formattedReviews.reduce((sum, r) => sum + r.rating, 0) /
                formattedReviews.length) *
                100
            ) / 100
          : Number(ext?.avg_rating ?? profile.rating ?? 0);

      res.json({
        success: true,
        repairer: {
          id: profile.id,
          name: profile.name,
          businessName: ext?.business_name || profile.shop_name || `${profile.name} Repairs`,
          bio: ext?.bio || "",
          specialty: profile.specialty || (ext?.specializations || []).join(", ") || "",
          specializations: ext?.specializations || (profile.specialty ? [profile.specialty] : []),
          serviceCategories: ext?.service_categories || [],
          yearsExperience: ext?.years_experience ?? null,
          serviceLocation: ext?.service_location || profile.location || "Location not specified",
          latitude: roundApprox(ext?.latitude),
          longitude: roundApprox(ext?.longitude),
          serviceRadiusKm: ext?.service_radius_km ?? 15,
          isAvailable: ext?.is_available ?? true,
          memberSince: profile.member_since,
          avatarUrl: profile.avatar_url ? await signImageUrl(supabase, profile.avatar_url) : null,
          avgRating,
          reviewCount: formattedReviews.length,
          completedJobs: completedJobs || 0,
        },
        reviews: formattedReviews,
      });
    })
  );

  // Repairer updates own workshop profile
  router.put(
    "/repairers/me",
    requireAuth,
    requireRole("repairer"),
    validate(updateRepairerProfileSchema),
    asyncHandler(async (req, res) => {
      const b = req.body;

      // Sync basic columns on profiles table (always exists)
      const profileUpdate = {};
      if (b.name !== undefined) profileUpdate.name = b.name;
      if (b.phone !== undefined) profileUpdate.phone = b.phone;
      if (b.businessName !== undefined) profileUpdate.shop_name = b.businessName;
      if (b.serviceLocation !== undefined) profileUpdate.location = b.serviceLocation;
      if (b.specializations !== undefined && b.specializations.length > 0) {
        profileUpdate.specialty = b.specializations.join(", ");
      }

      if (Object.keys(profileUpdate).length > 0) {
        const { error: pErr } = await req.supabase
          .from("profiles")
          .update(profileUpdate)
          .eq("id", req.user.id);
        if (pErr) throw new AppError(500, "Failed to update base profile.", "DB_ERROR");
      }

      const rpPayload = { id: req.user.id };
      if (b.businessName !== undefined) rpPayload.business_name = b.businessName;
      if (b.bio !== undefined) rpPayload.bio = b.bio;
      if (b.specializations !== undefined) rpPayload.specializations = b.specializations;
      if (b.serviceCategories !== undefined) rpPayload.service_categories = b.serviceCategories;
      if (b.yearsExperience !== undefined) rpPayload.years_experience = b.yearsExperience;
      if (b.serviceLocation !== undefined) rpPayload.service_location = b.serviceLocation;
      if (b.latitude !== undefined) rpPayload.latitude = b.latitude;
      if (b.longitude !== undefined) rpPayload.longitude = b.longitude;
      if (b.serviceRadiusKm !== undefined) rpPayload.service_radius_km = b.serviceRadiusKm;
      if (b.isAvailable !== undefined) rpPayload.is_available = b.isAvailable;

      const { data: rp, error: rpErr } = await req.supabase
        .from("repairer_profiles")
        .upsert(rpPayload, { onConflict: "id" })
        .select()
        .single();

      if (rpErr) {
        if (isMissingRelationError(rpErr)) {
          return res.json({
            success: true,
            migrationRequired: true,
            message:
              "Base profile updated. Apply migration 001_repairloop_schema.sql to save extended workshop fields (coordinates, bio, radius, categories).",
            repairerProfile: null,
          });
        }
        throw new AppError(500, "Failed to update repairer profile.", "DB_ERROR");
      }

      res.json({
        success: true,
        message: "Repairer profile updated.",
        repairerProfile: rp,
      });
    })
  );

  return router;
}

module.exports = { createProfileRouter };
