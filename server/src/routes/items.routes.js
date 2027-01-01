const express = require("express");
const { asyncHandler, AppError, isMissingRelationError } = require("../utils/errors");
const { validate } = require("../middleware/validate");
const {
  createItemSchema,
  updateItemSchema,
  addItemImageSchema,
} = require("../validators/schemas");
const { ACTIVE_JOB_STATUSES, parsePagination } = require("../utils/constants");
const {
  extractStoragePath,
  isOwnedStoragePath,
  signItemImages,
} = require("../services/storageService");

function createItemsRouter({ requireAuth }) {
  const router = express.Router();

  // List authenticated owner's items with search, category, status filter & pagination
  router.get(
    "/items",
    requireAuth,
    asyncHandler(async (req, res) => {
      const { q, category, status } = req.query;
      const { page, limit, from, to } = parsePagination(req.query, 24, 100);

      let query = req.supabase
        .from("items")
        .select("*", { count: "exact" })
        .eq("owner_id", req.user.id);

      if (category && category !== "all") {
        query = query.eq("category", String(category));
      }
      if (status && status !== "all") {
        query = query.eq("status", String(status));
      }
      if (q && String(q).trim()) {
        const term = String(q).trim().replace(/[%_,()]/g, "");
        if (term) {
          query = query.or(`item_name.ilike.%${term}%,description.ilike.%${term}%`);
        }
      }

      const { data: items, error, count } = await query
        .order("id", { ascending: false })
        .range(from, to);

      if (error) throw new AppError(500, "Failed to load items.", "DB_ERROR");

      const itemIds = (items || []).map((i) => i.id);
      const imageMap = {};
      if (itemIds.length > 0) {
        const { data: imgs, error: imgErr } = await req.supabase
          .from("item_images")
          .select("*")
          .in("item_id", itemIds)
          .order("sort_order", { ascending: true });
        if (!imgErr && imgs) {
          for (const img of imgs) {
            if (!imageMap[img.item_id]) imageMap[img.item_id] = [];
            imageMap[img.item_id].push(img);
          }
        }
      }

      const enriched = await Promise.all(
        (items || []).map((item) =>
          signItemImages(req.supabase, {
            ...item,
            images: imageMap[item.id] || [],
          })
        )
      );

      res.json({
        success: true,
        items: enriched,
        pagination: {
          page,
          limit,
          total: count ?? enriched.length,
          totalPages: Math.ceil((count ?? enriched.length) / limit) || 1,
        },
      });
    })
  );

  // Get single item owned by current user
  router.get(
    "/items/:id",
    requireAuth,
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { data: item, error } = await req.supabase
        .from("items")
        .select("*")
        .eq("id", id)
        .eq("owner_id", req.user.id)
        .maybeSingle();

      if (error || !item) {
        throw new AppError(404, "Item not found.", "NOT_FOUND");
      }

      const { data: images, error: imgErr } = await req.supabase
        .from("item_images")
        .select("*")
        .eq("item_id", id)
        .order("sort_order", { ascending: true });

      const { data: requests } = await req.supabase
        .from("repair_requests")
        .select("*")
        .eq("item_id", id)
        .eq("owner_id", req.user.id)
        .order("created_at", { ascending: false });

      const signedItem = await signItemImages(req.supabase, {
        ...item,
        images: imgErr ? [] : images || [],
      });

      res.json({
        success: true,
        item: signedItem,
        requests: requests || [],
      });
    })
  );

  // Create damaged item (supports single imageUrl and/or multi-image array)
  router.post(
    "/items",
    requireAuth,
    validate(createItemSchema),
    asyncHandler(async (req, res) => {
      const {
        itemName,
        category,
        brand,
        description,
        damageDescription,
        estimatedValue,
        estimatedWeightKg,
        imageUrl,
        images,
      } = req.body;

      const primaryImageRef = imageUrl || images?.[0]?.storagePath || images?.[0]?.publicUrl || null;
      if (primaryImageRef && !isOwnedStoragePath(primaryImageRef, req.user.id)) {
        throw new AppError(403, "You can only attach your own uploaded images.", "FORBIDDEN");
      }
      if (images && images.some((img) => !isOwnedStoragePath(img.storagePath, req.user.id))) {
        throw new AppError(403, "You can only attach your own uploaded images.", "FORBIDDEN");
      }
      const primaryImage = primaryImageRef ? extractStoragePath(primaryImageRef) || primaryImageRef : null;

      const fullRow = {
        owner_id: req.user.id,
        item_name: itemName,
        category,
        brand: brand || null,
        description,
        damage_description: damageDescription || null,
        estimated_value: estimatedValue ?? null,
        estimated_weight_kg: estimatedWeightKg ?? null,
        image_url: primaryImage,
        status: "open",
      };

      let { data: item, error } = await req.supabase
        .from("items")
        .insert([fullRow])
        .select()
        .single();

      // Graceful fallback if optional migration columns aren't applied yet
      if (error && isMissingRelationError(error)) {
        const legacy = await req.supabase
          .from("items")
          .insert([
            {
              owner_id: req.user.id,
              item_name: itemName,
              category,
              description,
              image_url: primaryImage,
              status: "open",
            },
          ])
          .select()
          .single();
        item = legacy.data;
        error = legacy.error;
      }

      if (error) {
        throw new AppError(500, "Failed to save repair item.", "DB_ERROR");
      }

      let savedImages = [];
      if (images && images.length > 0) {
        const rows = images.map((img, idx) => ({
          item_id: item.id,
          storage_path: img.storagePath,
          public_url: img.storagePath,
          sort_order: idx,
        }));
        const { data: imgRows, error: imgErr } = await req.supabase
          .from("item_images")
          .insert(rows)
          .select();
        if (!imgErr && imgRows) savedImages = imgRows;
      }

      const signed = await signItemImages(req.supabase, { ...item, images: savedImages });
      res.status(201).json({
        success: true,
        message: "Repair item saved successfully.",
        item: signed,
      });
    })
  );

  // Update item owned by current user
  router.patch(
    "/items/:id",
    requireAuth,
    validate(updateItemSchema),
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { data: existing, error: findErr } = await req.supabase
        .from("items")
        .select("id, owner_id")
        .eq("id", id)
        .eq("owner_id", req.user.id)
        .maybeSingle();

      if (findErr || !existing) {
        throw new AppError(404, "Item not found.", "NOT_FOUND");
      }

      const b = req.body;
      const update = {};
      if (b.itemName !== undefined) update.item_name = b.itemName;
      if (b.category !== undefined) update.category = b.category;
      if (b.brand !== undefined) update.brand = b.brand;
      if (b.description !== undefined) update.description = b.description;
      if (b.damageDescription !== undefined) update.damage_description = b.damageDescription;
      if (b.estimatedValue !== undefined) update.estimated_value = b.estimatedValue;
      if (b.estimatedWeightKg !== undefined) update.estimated_weight_kg = b.estimatedWeightKg;
      if (b.imageUrl !== undefined) {
        if (b.imageUrl && !isOwnedStoragePath(b.imageUrl, req.user.id)) {
          throw new AppError(403, "You can only attach your own uploaded images.", "FORBIDDEN");
        }
        update.image_url = b.imageUrl ? extractStoragePath(b.imageUrl) || b.imageUrl : null;
      }

      let { data, error } = await req.supabase
        .from("items")
        .update(update)
        .eq("id", id)
        .eq("owner_id", req.user.id)
        .select()
        .single();

      if (error && isMissingRelationError(error)) {
        const legacyUpdate = {};
        if (update.item_name !== undefined) legacyUpdate.item_name = update.item_name;
        if (update.category !== undefined) legacyUpdate.category = update.category;
        if (update.description !== undefined) legacyUpdate.description = update.description;
        if (update.image_url !== undefined) legacyUpdate.image_url = update.image_url;

        const fallback = await req.supabase
          .from("items")
          .update(legacyUpdate)
          .eq("id", id)
          .eq("owner_id", req.user.id)
          .select()
          .single();
        data = fallback.data;
        error = fallback.error;
      }

      if (error) throw new AppError(500, "Failed to update item.", "DB_ERROR");

      res.json({ success: true, message: "Item updated.", item: data });
    })
  );

  // Add image metadata to an owned item
  router.post(
    "/items/:id/images",
    requireAuth,
    validate(addItemImageSchema),
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { data: item } = await req.supabase
        .from("items")
        .select("id, image_url")
        .eq("id", id)
        .eq("owner_id", req.user.id)
        .maybeSingle();

      if (!item) throw new AppError(404, "Item not found.", "NOT_FOUND");

      const { count } = await req.supabase
        .from("item_images")
        .select("id", { count: "exact", head: true })
        .eq("item_id", id);

      if ((count || 0) >= 8) {
        throw new AppError(400, "Maximum of 8 photos per item.", "LIMIT_EXCEEDED");
      }

      if (!isOwnedStoragePath(req.body.storagePath, req.user.id)) {
        throw new AppError(403, "You can only attach your own uploaded images.", "FORBIDDEN");
      }

      const { data: img, error } = await req.supabase
        .from("item_images")
        .insert([
          {
            item_id: id,
            storage_path: req.body.storagePath,
            public_url: req.body.storagePath,
            sort_order: count || 0,
          },
        ])
        .select()
        .single();

      if (error) {
        if (isMissingRelationError(error)) {
          throw new AppError(
            503,
            "Multi-image gallery requires migration 001_repairloop_schema.sql.",
            "MIGRATION_REQUIRED"
          );
        }
        throw new AppError(500, "Failed to attach image.", "DB_ERROR");
      }

      if (!item.image_url) {
        await req.supabase
          .from("items")
          .update({ image_url: req.body.storagePath })
          .eq("id", id);
      }

      const signed = await signItemImages(req.supabase, { image_url: img.storage_path, images: [img] });
      res.status(201).json({ success: true, image: signed.images[0] });
    })
  );

  // Remove image from an owned item
  router.delete(
    "/items/:id/images/:imageId",
    requireAuth,
    asyncHandler(async (req, res) => {
      const { id, imageId } = req.params;
      const { data: item } = await req.supabase
        .from("items")
        .select("id, image_url")
        .eq("id", id)
        .eq("owner_id", req.user.id)
        .maybeSingle();

      if (!item) throw new AppError(404, "Item not found.", "NOT_FOUND");

      const { data: img } = await req.supabase
        .from("item_images")
        .select("*")
        .eq("id", imageId)
        .eq("item_id", id)
        .maybeSingle();

      if (!img) throw new AppError(404, "Image not found.", "NOT_FOUND");

      await req.supabase.from("item_images").delete().eq("id", imageId);
      if (img.storage_path) {
        await req.supabase.storage.from("repair-images").remove([img.storage_path]);
      }

      // If primary image was removed, promote next image or null
      if (item.image_url === img.public_url || item.image_url === img.storage_path) {
        const { data: nextImg } = await req.supabase
          .from("item_images")
          .select("storage_path")
          .eq("item_id", id)
          .order("sort_order", { ascending: true })
          .limit(1)
          .maybeSingle();
        await req.supabase
          .from("items")
          .update({ image_url: nextImg?.storage_path || null })
          .eq("id", id);
      }

      res.json({ success: true, message: "Image removed." });
    })
  );

  // Delete item — STRICTLY blocked if tied to any active repair job
  router.delete(
    "/items/:id",
    requireAuth,
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { data: item } = await req.supabase
        .from("items")
        .select("id")
        .eq("id", id)
        .eq("owner_id", req.user.id)
        .maybeSingle();

      if (!item) throw new AppError(404, "Item not found.", "NOT_FOUND");

      const { data: requests } = await req.supabase
        .from("repair_requests")
        .select("id")
        .eq("item_id", id);

      const requestIds = (requests || []).map((r) => r.id);
      if (requestIds.length > 0) {
        const { data: activeJobs } = await req.supabase
          .from("repair_jobs")
          .select("id, status")
          .in("request_id", requestIds)
          .in("status", ACTIVE_JOB_STATUSES);

        if (activeJobs && activeJobs.length > 0) {
          throw new AppError(
            409,
            "Cannot delete an item with an active repair job in progress.",
            "ACTIVE_JOB_EXISTS"
          );
        }
      }

      const { error } = await req.supabase
        .from("items")
        .delete()
        .eq("id", id)
        .eq("owner_id", req.user.id);

      if (error) throw new AppError(500, "Failed to delete item.", "DB_ERROR");

      res.json({ success: true, message: "Item deleted." });
    })
  );

  return router;
}

module.exports = { createItemsRouter };
