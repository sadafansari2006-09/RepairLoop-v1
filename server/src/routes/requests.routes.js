const express = require("express");
const { asyncHandler, AppError, isMissingRelationError } = require("../utils/errors");
const { validate } = require("../middleware/validate");
const {
  createRepairRequestSchema,
  updateRepairRequestSchema,
} = require("../validators/schemas");
const { CANCELLABLE_REQUEST_STATUSES, parsePagination } = require("../utils/constants");
const { recordStatusHistory } = require("../services/historyService");
const { createNotification } = require("../services/notificationService");
const { signImageUrl } = require("../services/storageService");

function createRequestsRouter({ requireAuth, requireRole }) {
  const router = express.Router();

  // Customer's own repair requests
  router.get(
    "/repair-requests",
    requireAuth,
    asyncHandler(async (req, res) => {
      const { status, category, q } = req.query;
      const { page, limit } = parsePagination(req.query, 20, 100);

      let query = req.supabase
        .from("repair_requests")
        .select("*")
        .eq("owner_id", req.user.id)
        .order("created_at", { ascending: false });

      if (status && status !== "all") {
        query = query.eq("status", String(status));
      }

      const { data: requests, error } = await query;
      if (error) throw new AppError(500, "Failed to load repair requests.", "DB_ERROR");
      if (!requests || requests.length === 0) {
        return res.json({
          success: true,
          requests: [],
          pagination: { page, limit, total: 0, totalPages: 1 },
        });
      }

      const itemIds = [...new Set(requests.map((r) => r.item_id).filter(Boolean))];
      const requestIds = requests.map((r) => r.id);

      const [{ data: items }, { data: estimates }, { data: jobs }] = await Promise.all([
        req.supabase.from("items").select("*").in("id", itemIds),
        req.supabase.from("estimates").select("id, request_id, status").in("request_id", requestIds),
        req.supabase.from("repair_jobs").select("id, request_id, status, repairer_id").in("request_id", requestIds),
      ]);

      let list = requests.map((r) => {
        const item = (items || []).find((i) => i.id === r.item_id);
        const reqEsts = (estimates || []).filter((e) => e.request_id === r.id);
        const job = (jobs || []).find((j) => j.request_id === r.id) || null;
        return {
          ...r,
          itemName: item?.item_name || "Unknown item",
          category: item?.category || "Other",
          description: item?.description || "",
          image: item?.image_url || null,
          estimateCount: reqEsts.length,
          pendingEstimateCount: reqEsts.filter((e) => e.status === "pending").length,
          job,
        };
      });

      if (category && category !== "all") {
        list = list.filter((r) => r.category.toLowerCase() === String(category).toLowerCase());
      }
      if (q && String(q).trim()) {
        const term = String(q).trim().toLowerCase();
        list = list.filter(
          (r) =>
            r.itemName.toLowerCase().includes(term) ||
            r.description.toLowerCase().includes(term)
        );
      }

      const total = list.length;
      const start = (page - 1) * limit;
      const paged = await Promise.all(
        list.slice(start, start + limit).map(async (r) => ({
          ...r,
          image: r.image ? await signImageUrl(req.supabase, r.image) : null,
        }))
      );

      res.json({
        success: true,
        requests: paged,
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) || 1 },
      });
    })
  );

  // Repairers browse available open/quoted requests (no private owner email/phone exposed!)
  router.get(
    "/repair-requests/available",
    requireAuth,
    requireRole("repairer"),
    asyncHandler(async (req, res) => {
      const { category, q, maxBudget, minBudget } = req.query;
      const { page, limit } = parsePagination(req.query, 20, 100);

      const { data: requests, error } = await req.supabase
        .from("repair_requests")
        .select("*")
        .in("status", ["open", "quoted"])
        .order("created_at", { ascending: false });

      if (error) throw new AppError(500, "Failed to load available requests.", "DB_ERROR");
      if (!requests || requests.length === 0) {
        return res.json({
          success: true,
          requests: [],
          pagination: { page, limit, total: 0, totalPages: 1 },
        });
      }

      const itemIds = [...new Set(requests.map((r) => r.item_id).filter(Boolean))];
      const requestIds = requests.map((r) => r.id);

      const [{ data: items }, { data: myEstimates }] = await Promise.all([
        req.supabase
          .from("items")
          .select("id, item_name, category, description, image_url")
          .in("id", itemIds),
        req.supabase
          .from("estimates")
          .select("id, request_id, amount, status")
          .eq("repairer_id", req.user.id)
          .in("request_id", requestIds),
      ]);

      let list = requests
        .filter((r) => r.owner_id !== req.user.id)
        .map((r) => {
          const item = (items || []).find((i) => i.id === r.item_id);
          const myEst = (myEstimates || []).find((e) => e.request_id === r.id) || null;
          return {
            id: r.id,
            itemId: r.item_id,
            itemName: item?.item_name || "Unknown item",
            category: item?.category || "Other",
            description: item?.description || "",
            image: item?.image_url || null,
            requirements: r.requirements || null,
            preferredBudget: r.preferred_budget ?? null,
            preferredDate: r.preferred_date || null,
            approximateLocation: r.approximate_location || null,
            status: r.status,
            createdAt: r.created_at,
            myEstimate: myEst,
          };
        });

      if (category && category !== "all") {
        list = list.filter((r) => r.category.toLowerCase() === String(category).toLowerCase());
      }
      if (q && String(q).trim()) {
        const term = String(q).trim().toLowerCase();
        list = list.filter(
          (r) =>
            r.itemName.toLowerCase().includes(term) ||
            r.description.toLowerCase().includes(term) ||
            (r.approximateLocation || "").toLowerCase().includes(term)
        );
      }
      if (minBudget !== undefined && Number(minBudget) > 0) {
        list = list.filter(
          (r) => r.preferredBudget !== null && Number(r.preferredBudget) >= Number(minBudget)
        );
      }
      if (maxBudget !== undefined && Number(maxBudget) > 0) {
        list = list.filter(
          (r) => r.preferredBudget !== null && Number(r.preferredBudget) <= Number(maxBudget)
        );
      }

      const total = list.length;
      const start = (page - 1) * limit;
      const paged = await Promise.all(
        list.slice(start, start + limit).map(async (r) => ({
          ...r,
          image: r.image ? await signImageUrl(req.supabase, r.image) : null,
        }))
      );

      res.json({
        success: true,
        requests: paged,
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) || 1 },
      });
    })
  );

  // Single repair request details (authorized owner or eligible repairer)
  router.get(
    "/repair-requests/:id",
    requireAuth,
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { data: request, error } = await req.supabase
        .from("repair_requests")
        .select("*")
        .eq("id", id)
        .maybeSingle();

      if (error || !request) {
        throw new AppError(404, "Repair request not found.", "NOT_FOUND");
      }

      const isOwner = request.owner_id === req.user.id;
      const isRepairer = req.user.role === "repairer";
      if (!isOwner && !isRepairer) {
        throw new AppError(403, "Not authorized to view this repair request.", "FORBIDDEN");
      }

      const { data: job } = await req.supabase
        .from("repair_jobs")
        .select("*")
        .eq("request_id", id)
        .maybeSingle();

      if (
        !isOwner &&
        !["open", "quoted"].includes(request.status) &&
        job?.repairer_id !== req.user.id
      ) {
        throw new AppError(403, "Not authorized to view this repair request.", "FORBIDDEN");
      }

      const { data: item } = await req.supabase
        .from("items")
        .select("*")
        .eq("id", request.item_id)
        .maybeSingle();

      const signedItem = item
        ? {
            ...item,
            image_url: item.image_url ? await signImageUrl(req.supabase, item.image_url) : null,
          }
        : null;

      let estimates;
      if (isOwner) {
        const { data: estRows } = await req.supabase
          .from("estimates")
          .select("*")
          .eq("request_id", id)
          .order("created_at", { ascending: true });

        const repairerIds = [...new Set((estRows || []).map((e) => e.repairer_id))];
        let repairerMap = {};
        if (repairerIds.length > 0) {
          const { data: profs } = await req.supabase
            .from("profiles")
            .select("id, name, shop_name, location, specialty, avatar_url, rating")
            .in("id", repairerIds);
          repairerMap = Object.fromEntries((profs || []).map((p) => [p.id, p]));
        }

        estimates = (estRows || []).map((e) => ({
          ...e,
          repairer: repairerMap[e.repairer_id] || null,
        }));
      } else {
        const { data: myEst } = await req.supabase
          .from("estimates")
          .select("*")
          .eq("request_id", id)
          .eq("repairer_id", req.user.id);
        estimates = myEst || [];
      }

      const { data: history, error: histErr } = await req.supabase
        .from("repair_status_history")
        .select("*")
        .eq("request_id", id)
        .order("created_at", { ascending: true });

      const { data: review } = job
        ? await req.supabase.from("reviews").select("*").eq("job_id", job.id).maybeSingle()
        : { data: null };

      res.json({
        success: true,
        request,
        item: signedItem,
        estimates,
        job: job || null,
        history: histErr ? [] : history || [],
        review: review || null,
      });
    })
  );

  // Create repair request for an owned item
  router.post(
    "/repair-requests",
    requireAuth,
    validate(createRepairRequestSchema),
    asyncHandler(async (req, res) => {
      const {
        itemId,
        requirements,
        preferredBudget,
        preferredDate,
        approximateLocation,
        latitude,
        longitude,
      } = req.body;

      const { data: item, error: itemError } = await req.supabase
        .from("items")
        .select("id, owner_id")
        .eq("id", itemId)
        .eq("owner_id", req.user.id)
        .maybeSingle();

      if (itemError || !item) {
        throw new AppError(403, "You can only create a request for your own item.", "FORBIDDEN");
      }

      // Prevent duplicate active open/quoted request on same item
      const { data: existingOpen } = await req.supabase
        .from("repair_requests")
        .select("id, status")
        .eq("item_id", itemId)
        .in("status", ["open", "quoted", "assigned", "in_progress", "ready_for_delivery"])
        .maybeSingle();

      if (existingOpen) {
        throw new AppError(
          409,
          "This item already has an active repair request.",
          "ACTIVE_REQUEST_EXISTS",
          { existingRequestId: existingOpen.id }
        );
      }

      let { data, error } = await req.supabase
        .from("repair_requests")
        .insert([
          {
            item_id: itemId,
            owner_id: req.user.id,
            status: "open",
            requirements: requirements || null,
            preferred_budget: preferredBudget ?? null,
            preferred_date: preferredDate || null,
            approximate_location: approximateLocation || null,
            latitude: latitude ?? null,
            longitude: longitude ?? null,
          },
        ])
        .select()
        .single();

      if (error && isMissingRelationError(error)) {
        const legacy = await req.supabase
          .from("repair_requests")
          .insert([{ item_id: itemId, owner_id: req.user.id, status: "open" }])
          .select()
          .single();
        data = legacy.data;
        error = legacy.error;
      }

      if (error) throw new AppError(500, "Failed to create repair request.", "DB_ERROR");

      await recordStatusHistory(req.supabase, {
        requestId: data.id,
        previousStatus: null,
        newStatus: "open",
        changedBy: req.user.id,
        notes: "Repair request published.",
      });

      res.status(201).json({
        success: true,
        message: "Repair request created successfully.",
        request: data,
      });
    })
  );

  // Update draft/open repair request
  router.patch(
    "/repair-requests/:id",
    requireAuth,
    validate(updateRepairRequestSchema),
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { data: existing } = await req.supabase
        .from("repair_requests")
        .select("*")
        .eq("id", id)
        .eq("owner_id", req.user.id)
        .maybeSingle();

      if (!existing) throw new AppError(404, "Repair request not found.", "NOT_FOUND");
      if (!CANCELLABLE_REQUEST_STATUSES.includes(existing.status)) {
        throw new AppError(400, "Cannot edit a request after a repairer is assigned.", "INVALID_STATE");
      }

      const b = req.body;
      const update = {};
      if (b.requirements !== undefined) update.requirements = b.requirements;
      if (b.preferredBudget !== undefined) update.preferred_budget = b.preferredBudget;
      if (b.preferredDate !== undefined) update.preferred_date = b.preferredDate;
      if (b.approximateLocation !== undefined) update.approximate_location = b.approximateLocation;
      if (b.latitude !== undefined) update.latitude = b.latitude;
      if (b.longitude !== undefined) update.longitude = b.longitude;
      if (b.status !== undefined) update.status = b.status;

      const { data, error } = await req.supabase
        .from("repair_requests")
        .update(update)
        .eq("id", id)
        .select()
        .single();

      if (error) throw new AppError(500, "Failed to update repair request.", "DB_ERROR");
      res.json({ success: true, request: data });
    })
  );

  // Cancel eligible repair request
  router.post(
    "/repair-requests/:id/cancel",
    requireAuth,
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { data: existing } = await req.supabase
        .from("repair_requests")
        .select("*")
        .eq("id", id)
        .eq("owner_id", req.user.id)
        .maybeSingle();

      if (!existing) throw new AppError(404, "Repair request not found.", "NOT_FOUND");
      if (!CANCELLABLE_REQUEST_STATUSES.includes(existing.status)) {
        throw new AppError(
          400,
          "Only draft, open, or quoted requests can be cancelled.",
          "INVALID_STATE"
        );
      }

      const { data: updated, error } = await req.supabase
        .from("repair_requests")
        .update({ status: "cancelled" })
        .eq("id", id)
        .eq("owner_id", req.user.id)
        .in("status", CANCELLABLE_REQUEST_STATUSES)
        .select()
        .maybeSingle();

      if (error) throw new AppError(500, "Failed to cancel repair request.", "DB_ERROR");
      if (!updated) {
        throw new AppError(
          409,
          "This repair request can no longer be cancelled (it may have just been assigned).",
          "CONFLICT"
        );
      }

      // Close pending estimates & notify repairers
      const { data: pendingEsts } = await req.supabase
        .from("estimates")
        .select("id, repairer_id")
        .eq("request_id", id)
        .eq("status", "pending");

      await req.supabase
        .from("estimates")
        .update({ status: "rejected" })
        .eq("request_id", id)
        .eq("status", "pending");

      for (const est of pendingEsts || []) {
        await createNotification(req.supabase, {
          userId: est.repairer_id,
          type: "request_cancelled",
          title: "Repair request cancelled",
          body: "The customer cancelled a repair request you quoted on.",
          link: "/repairer/quotations",
          metadata: { requestId: id, estimateId: est.id },
        });
      }

      await recordStatusHistory(req.supabase, {
        requestId: id,
        previousStatus: existing.status,
        newStatus: "cancelled",
        changedBy: req.user.id,
        notes: req.body?.reason || "Cancelled by customer.",
      });

      res.json({ success: true, message: "Repair request cancelled.", request: updated });
    })
  );

  return router;
}

module.exports = { createRequestsRouter };
