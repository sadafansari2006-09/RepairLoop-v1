const express = require("express");
const { asyncHandler, AppError, isMissingRelationError } = require("../utils/errors");
const { validate } = require("../middleware/validate");
const { createEstimateSchema } = require("../validators/schemas");
const { createNotification } = require("../services/notificationService");
const { recordStatusHistory } = require("../services/historyService");
const { signImageUrl } = require("../services/storageService");

function createEstimatesRouter({ requireAuth, requireRole }) {
  const router = express.Router();

  // Repairer submits a quotation (enforces role, blocks self-quotes, prevents duplicates)
  router.post(
    "/estimates",
    requireAuth,
    requireRole("repairer"),
    validate(createEstimateSchema),
    asyncHandler(async (req, res) => {
      const {
        requestId,
        amount,
        estimatedDays,
        message,
        partsCost,
        laborCost,
        notes,
        validUntil,
      } = req.body;

      const { data: request, error: requestError } = await req.supabase
        .from("repair_requests")
        .select("id, owner_id, status, item_id")
        .eq("id", requestId)
        .maybeSingle();

      if (requestError || !request) {
        throw new AppError(404, "Repair request not found.", "NOT_FOUND");
      }

      if (request.owner_id === req.user.id) {
        throw new AppError(403, "You cannot quote on your own repair request.", "FORBIDDEN");
      }

      if (!["open", "quoted"].includes(request.status)) {
        throw new AppError(
          400,
          "This repair request is no longer accepting quotations.",
          "INVALID_STATE"
        );
      }

      if (validUntil) {
        const today = new Date().toISOString().slice(0, 10);
        if (validUntil < today) {
          throw new AppError(
            400,
            "Quotation validity date must be today or in the future.",
            "INVALID_VALID_UNTIL"
          );
        }
      }

      // Prevent duplicate pending quotations from the same repairer
      const { data: duplicate } = await req.supabase
        .from("estimates")
        .select("id")
        .eq("request_id", requestId)
        .eq("repairer_id", req.user.id)
        .eq("status", "pending")
        .maybeSingle();

      if (duplicate) {
        throw new AppError(
          409,
          "You already have an active quotation for this repair request.",
          "DUPLICATE_QUOTATION"
        );
      }

      const fullPayload = {
        request_id: requestId,
        repairer_id: req.user.id,
        amount: Number(amount),
        estimated_days: estimatedDays ?? null,
        message: message || "",
        parts_cost: partsCost ?? null,
        labor_cost: laborCost ?? null,
        notes: notes || null,
        valid_until: validUntil || null,
        status: "pending",
      };

      let { data, error } = await req.supabase
        .from("estimates")
        .insert([fullPayload])
        .select()
        .single();

      // Graceful fallback if optional migration columns aren't applied yet
      if (error && isMissingRelationError(error)) {
        const legacyMsg = [
          message || "",
          estimatedDays ? `Turnaround: ${estimatedDays} day(s).` : "",
          partsCost ? `Parts: ₹${partsCost}.` : "",
          laborCost ? `Labor: ₹${laborCost}.` : "",
          notes ? `Notes: ${notes}` : "",
        ]
          .filter(Boolean)
          .join(" ");

        const legacy = await req.supabase
          .from("estimates")
          .insert([
            {
              request_id: requestId,
              repairer_id: req.user.id,
              amount: Number(amount),
              message: legacyMsg,
              status: "pending",
            },
          ])
          .select()
          .single();
        data = legacy.data;
        error = legacy.error;
      }

      if (error) {
        if (error.code === "23505") {
          throw new AppError(
            409,
            "You already have an active quotation for this repair request.",
            "DUPLICATE_QUOTATION"
          );
        }
        throw new AppError(500, "Failed to save quotation.", "DB_ERROR");
      }

      // Transition request from 'open' -> 'quoted' when first quotation arrives
      if (request.status === "open") {
        await req.supabase
          .from("repair_requests")
          .update({ status: "quoted" })
          .eq("id", requestId)
          .eq("status", "open");

        await recordStatusHistory(req.supabase, {
          requestId,
          previousStatus: "open",
          newStatus: "quoted",
          changedBy: req.user.id,
          notes: "First quotation received.",
        });
      }

      await createNotification(req.supabase, {
        userId: request.owner_id,
        type: "quotation_received",
        title: "New quotation received",
        body: `${req.user.name} sent a quotation of ₹${Number(amount).toLocaleString("en-IN")}.`,
        link: `/repair-requests/${requestId}`,
        metadata: { requestId, estimateId: data.id },
      });

      res.status(201).json({
        success: true,
        message: "Quotation submitted successfully.",
        estimate: data,
      });
    })
  );

  // Repairer lists their own submitted quotations
  router.get(
    "/estimates/mine",
    requireAuth,
    requireRole("repairer"),
    asyncHandler(async (req, res) => {
      const { data: estimates, error } = await req.supabase
        .from("estimates")
        .select("*")
        .eq("repairer_id", req.user.id)
        .order("created_at", { ascending: false });

      if (error) throw new AppError(500, "Failed to load quotations.", "DB_ERROR");
      if (!estimates || estimates.length === 0) {
        return res.json({ success: true, estimates: [] });
      }

      const requestIds = [...new Set(estimates.map((e) => e.request_id))];
      const { data: requests } = await req.supabase
        .from("repair_requests")
        .select("id, item_id, status, created_at")
        .in("id", requestIds);

      const itemIds = [...new Set((requests || []).map((r) => r.item_id).filter(Boolean))];
      const { data: items } = await req.supabase
        .from("items")
        .select("id, item_name, category, image_url")
        .in("id", itemIds);

      const enriched = await Promise.all(
        estimates.map(async (e) => {
          const request = (requests || []).find((r) => r.id === e.request_id);
          const item = (items || []).find((i) => i.id === request?.item_id);
          return {
            ...e,
            requestStatus: request?.status || "unknown",
            itemName: item?.item_name || "Unknown item",
            category: item?.category || "Other",
            image: item?.image_url ? await signImageUrl(req.supabase, item.image_url) : null,
          };
        })
      );

      res.json({ success: true, estimates: enriched });
    })
  );

  // Owner explicitly rejects a single pending quotation
  router.patch(
    "/estimates/:id/reject",
    requireAuth,
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { data: est } = await req.supabase
        .from("estimates")
        .select("*")
        .eq("id", id)
        .maybeSingle();

      if (!est) throw new AppError(404, "Quotation not found.", "NOT_FOUND");

      const { data: request } = await req.supabase
        .from("repair_requests")
        .select("id, owner_id")
        .eq("id", est.request_id)
        .eq("owner_id", req.user.id)
        .maybeSingle();

      if (!request) {
        throw new AppError(403, "Not authorized to reject this quotation.", "FORBIDDEN");
      }

      if (est.status !== "pending") {
        throw new AppError(400, "Only pending quotations can be rejected.", "INVALID_STATE");
      }

      const { data: updated, error } = await req.supabase
        .from("estimates")
        .update({ status: "rejected" })
        .eq("id", id)
        .select()
        .single();

      if (error) throw new AppError(500, "Failed to reject quotation.", "DB_ERROR");

      await createNotification(req.supabase, {
        userId: est.repairer_id,
        type: "quotation_rejected",
        title: "Quotation declined",
        body: "A customer declined your quotation for a repair request.",
        link: "/repairer/quotations",
        metadata: { requestId: est.request_id, estimateId: est.id },
      });

      res.json({ success: true, estimate: updated });
    })
  );

  // Repairer withdraws their own pending quotation
  router.delete(
    "/estimates/:id",
    requireAuth,
    requireRole("repairer"),
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { data: est } = await req.supabase
        .from("estimates")
        .select("*")
        .eq("id", id)
        .eq("repairer_id", req.user.id)
        .maybeSingle();

      if (!est) throw new AppError(404, "Quotation not found.", "NOT_FOUND");
      if (est.status !== "pending") {
        throw new AppError(400, "Only pending quotations can be withdrawn.", "INVALID_STATE");
      }

      const { error } = await req.supabase.from("estimates").delete().eq("id", id);
      if (error) throw new AppError(500, "Failed to withdraw quotation.", "DB_ERROR");

      res.json({ success: true, message: "Quotation withdrawn." });
    })
  );

  return router;
}

module.exports = { createEstimatesRouter };
