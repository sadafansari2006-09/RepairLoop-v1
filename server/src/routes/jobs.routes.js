const express = require("express");
const { asyncHandler, AppError, isMissingRelationError } = require("../utils/errors");
const { validate } = require("../middleware/validate");
const {
  acceptEstimateSchema,
  updateJobStatusSchema,
} = require("../validators/schemas");
const {
  canTransitionJobStatus,
  CUSTOMER_COMPLETION_ALLOWED_FROM,
} = require("../utils/constants");
const { createNotification } = require("../services/notificationService");
const { recordStatusHistory } = require("../services/historyService");
const { signImageUrl } = require("../services/storageService");

function createJobsRouter({ requireAuth, requireRole }) {
  const router = express.Router();

  // Accept a quotation and atomically assign a repair job
  router.post(
    "/repair-jobs",
    requireAuth,
    validate(acceptEstimateSchema),
    asyncHandler(async (req, res) => {
      const { requestId, estimateId } = req.body;

      // Primary path: atomic PostgreSQL RPC transaction (migration 001)
      const { data: rpcJob, error: rpcError } = await req.supabase.rpc(
        "accept_estimate",
        {
          p_request_id: requestId,
          p_estimate_id: estimateId,
          p_owner_id: req.user.id,
        }
      );

      if (!rpcError && rpcJob) {
        return res.status(201).json({
          success: true,
          message: "Quotation accepted and repairer assigned!",
          job: rpcJob,
        });
      }

      if (rpcError && !isMissingRelationError(rpcError)) {
        if (rpcError.code === "42501") {
          throw new AppError(403, rpcError.message, "FORBIDDEN");
        }
        if (rpcError.code === "P0002") {
          throw new AppError(404, rpcError.message, "NOT_FOUND");
        }
        if (rpcError.code === "22023" || rpcError.code === "23505") {
          throw new AppError(409, rpcError.message || "Quotation already processed.", "CONFLICT");
        }
        throw new AppError(500, "Failed to accept quotation.", "DB_ERROR");
      }

      // Guarded fallback when RPC migration is not yet applied
      const { data: request } = await req.supabase
        .from("repair_requests")
        .select("id, owner_id, status, item_id")
        .eq("id", requestId)
        .eq("owner_id", req.user.id)
        .maybeSingle();

      if (!request) {
        throw new AppError(403, "You can only choose a repairer for your own request.", "FORBIDDEN");
      }
      if (!["open", "quoted"].includes(request.status)) {
        throw new AppError(409, "This repair request is no longer accepting quotations.", "CONFLICT");
      }

      const { data: existingJob } = await req.supabase
        .from("repair_jobs")
        .select("id")
        .eq("request_id", requestId)
        .maybeSingle();
      if (existingJob) {
        throw new AppError(409, "A repairer has already been assigned to this request.", "CONFLICT");
      }

      const { data: estimate } = await req.supabase
        .from("estimates")
        .select("*")
        .eq("id", estimateId)
        .eq("request_id", requestId)
        .maybeSingle();

      if (!estimate) throw new AppError(404, "Quotation not found.", "NOT_FOUND");
      if (estimate.repairer_id === req.user.id) {
        throw new AppError(403, "You cannot accept your own quotation.", "FORBIDDEN");
      }
      if (estimate.status !== "pending") {
        throw new AppError(409, "Only pending quotations can be accepted.", "CONFLICT");
      }
      if (estimate.valid_until) {
        const today = new Date().toISOString().slice(0, 10);
        if (String(estimate.valid_until).slice(0, 10) < today) {
          throw new AppError(409, "This quotation has expired and cannot be accepted.", "QUOTATION_EXPIRED");
        }
      }

      // Conditionally claim the request first to minimize race window
      const { data: claimed, error: claimErr } = await req.supabase
        .from("repair_requests")
        .update({ status: "assigned" })
        .eq("id", requestId)
        .in("status", ["open", "quoted"])
        .select()
        .maybeSingle();

      if (claimErr || !claimed) {
        throw new AppError(409, "This repair request was already assigned.", "CONFLICT");
      }

      const { data: job, error: jobError } = await req.supabase
        .from("repair_jobs")
        .insert([
          {
            request_id: requestId,
            repairer_id: estimate.repairer_id,
            owner_id: req.user.id,
            status: "assigned",
            notes: "Quotation accepted by customer.",
          },
        ])
        .select()
        .single();

      if (jobError) {
        // Best-effort rollback
        await req.supabase
          .from("repair_requests")
          .update({ status: request.status })
          .eq("id", requestId);
        throw new AppError(500, "Failed to create repair job.", "DB_ERROR");
      }

      await req.supabase.from("estimates").update({ status: "accepted" }).eq("id", estimateId);
      await req.supabase
        .from("estimates")
        .update({ status: "rejected" })
        .eq("request_id", requestId)
        .neq("id", estimateId);
      await req.supabase.from("items").update({ status: "assigned" }).eq("id", request.item_id);

      await recordStatusHistory(req.supabase, {
        requestId,
        jobId: job.id,
        previousStatus: request.status,
        newStatus: "assigned",
        changedBy: req.user.id,
        notes: "Customer accepted quotation.",
      });

      await createNotification(req.supabase, {
        userId: estimate.repairer_id,
        type: "quotation_accepted",
        title: "Quotation accepted!",
        body: "Your quotation was accepted and a repair job was assigned to you.",
        link: `/repairer/jobs/${job.id}`,
        metadata: { requestId, jobId: job.id, estimateId },
      });

      res.status(201).json({
        success: true,
        message: "Quotation accepted and repairer assigned!",
        job,
      });
    })
  );

  // Repairer's assigned jobs
  router.get(
    "/repairer/jobs",
    requireAuth,
    requireRole("repairer"),
    asyncHandler(async (req, res) => {
      const { data: jobs, error: jobsError } = await req.supabase
        .from("repair_jobs")
        .select("*")
        .eq("repairer_id", req.user.id)
        .order("created_at", { ascending: false });

      if (jobsError) throw new AppError(500, "Failed to load repairer jobs.", "DB_ERROR");
      if (!jobs || jobs.length === 0) return res.json({ success: true, jobs: [] });

      const requestIds = [...new Set(jobs.map((j) => j.request_id))];
      const { data: requests } = await req.supabase
        .from("repair_requests")
        .select("*")
        .in("id", requestIds);

      const itemIds = [...new Set((requests || []).map((r) => r.item_id).filter(Boolean))];
      const [{ data: items }, { data: estimates }] = await Promise.all([
        req.supabase.from("items").select("*").in("id", itemIds),
        req.supabase
          .from("estimates")
          .select("id, request_id, amount, status")
          .eq("repairer_id", req.user.id)
          .eq("status", "accepted")
          .in("request_id", requestIds),
      ]);

      const formattedJobs = await Promise.all(
        jobs.map(async (job) => {
          const request = (requests || []).find((r) => r.id === job.request_id);
          const item = (items || []).find((i) => i.id === request?.item_id);
          const est = (estimates || []).find((e) => e.request_id === job.request_id);

          return {
            id: job.id,
            requestId: job.request_id,
            itemName: item?.item_name || "Unknown item",
            category: item?.category || "Other",
            description: item?.description || "",
            image: item?.image_url ? await signImageUrl(req.supabase, item.image_url) : null,
            agreedAmount: Number(job.agreed_amount ?? est?.amount ?? 0),
            status: job.status,
            notes: job.notes || null,
            createdAt: job.created_at,
            createdDateLabel: new Date(job.created_at).toLocaleDateString("en-IN"),
          };
        })
      );

      res.json({ success: true, jobs: formattedJobs });
    })
  );

  // Repairer job details
  router.get(
    "/repairer/jobs/:id",
    requireAuth,
    requireRole("repairer"),
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { data: job, error: jobError } = await req.supabase
        .from("repair_jobs")
        .select("*")
        .eq("id", id)
        .eq("repairer_id", req.user.id)
        .maybeSingle();

      if (jobError || !job) throw new AppError(404, "Job not found.", "NOT_FOUND");

      const { data: request } = await req.supabase
        .from("repair_requests")
        .select("*")
        .eq("id", job.request_id)
        .maybeSingle();

      const { data: item } = request
        ? await req.supabase.from("items").select("*").eq("id", request.item_id).maybeSingle()
        : { data: null };

      const { data: estimate } = await req.supabase
        .from("estimates")
        .select("*")
        .eq("request_id", job.request_id)
        .eq("repairer_id", req.user.id)
        .eq("status", "accepted")
        .maybeSingle();

      const { data: history, error: histErr } = await req.supabase
        .from("repair_status_history")
        .select("*")
        .eq("request_id", job.request_id)
        .order("created_at", { ascending: true });

      const { data: ownerProfile } = await req.supabase
        .from("profiles")
        .select("id, name, location")
        .eq("id", job.owner_id)
        .maybeSingle();

      const signedItem = item
        ? {
            ...item,
            image_url: item.image_url ? await signImageUrl(req.supabase, item.image_url) : null,
          }
        : null;

      res.json({
        success: true,
        job,
        request: request || null,
        item: signedItem,
        estimate: estimate || null,
        customer: ownerProfile || null,
        history: histErr ? [] : history || [],
      });
    })
  );

  // Repairer updates job status with STRICT state-machine enforcement
  router.patch(
    "/repairer/jobs/:id/status",
    requireAuth,
    requireRole("repairer"),
    validate(updateJobStatusSchema),
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { status, notes } = req.body;

      const { data: job } = await req.supabase
        .from("repair_jobs")
        .select("*")
        .eq("id", id)
        .eq("repairer_id", req.user.id)
        .maybeSingle();

      if (!job) throw new AppError(404, "Job not found.", "NOT_FOUND");

      if (!canTransitionJobStatus(job.status, status)) {
        throw new AppError(
          400,
          `Invalid status transition from '${job.status}' to '${status}'.`,
          "INVALID_TRANSITION"
        );
      }

      const updatePayload = {
        status,
        notes: notes ?? job.notes ?? null,
      };
      if (status === "completed") {
        updatePayload.completed_at = new Date().toISOString();
      }

      let { data: updatedJob, error: updateError } = await req.supabase
        .from("repair_jobs")
        .update(updatePayload)
        .eq("id", id)
        .eq("repairer_id", req.user.id)
        .select()
        .single();

      if (updateError && isMissingRelationError(updateError)) {
        const legacy = await req.supabase
          .from("repair_jobs")
          .update({ status, notes: notes ?? job.notes ?? null })
          .eq("id", id)
          .eq("repairer_id", req.user.id)
          .select()
          .single();
        updatedJob = legacy.data;
        updateError = legacy.error;
      }

      if (updateError) throw new AppError(500, "Failed to update job status.", "DB_ERROR");

      // Sync repair request & item statuses
      const { data: reqRow } = await req.supabase
        .from("repair_requests")
        .update({ status })
        .eq("id", job.request_id)
        .select("item_id")
        .maybeSingle();

      if (reqRow?.item_id) {
        await req.supabase.from("items").update({ status }).eq("id", reqRow.item_id);
      }

      await recordStatusHistory(req.supabase, {
        requestId: job.request_id,
        jobId: job.id,
        previousStatus: job.status,
        newStatus: status,
        changedBy: req.user.id,
        notes: notes || `Status updated to ${status.replace(/_/g, " ")}.`,
      });

      const titleMap = {
        in_progress: "Repair started",
        ready_for_delivery: "Repair ready for pickup/delivery",
        completed: "Repair marked completed",
      };

      await createNotification(req.supabase, {
        userId: job.owner_id,
        type: status === "ready_for_delivery" ? "repair_ready" : status === "completed" ? "repair_completed" : "status_updated",
        title: titleMap[status] || "Repair status updated",
        body: notes || `Your repair moved to ${status.replace(/_/g, " ")}.`,
        link: `/repair-requests/${job.request_id}`,
        metadata: { jobId: job.id, requestId: job.request_id, status },
      });

      res.json({
        success: true,
        message: "Job status updated successfully.",
        job: updatedJob,
      });
    })
  );

  // Customer confirms completion of a ready/in-progress repair
  router.post(
    "/repair-jobs/:id/confirm-completion",
    requireAuth,
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { data: job } = await req.supabase
        .from("repair_jobs")
        .select("*")
        .eq("id", id)
        .eq("owner_id", req.user.id)
        .maybeSingle();

      if (!job) throw new AppError(404, "Repair job not found.", "NOT_FOUND");
      if (!CUSTOMER_COMPLETION_ALLOWED_FROM.includes(job.status)) {
        throw new AppError(
          400,
          `Cannot confirm completion while job is '${job.status}'.`,
          "INVALID_TRANSITION"
        );
      }

      let { data: updatedJob, error } = await req.supabase
        .from("repair_jobs")
        .update({
          status: "completed",
          completed_at: new Date().toISOString(),
          notes: req.body?.notes || "Completion confirmed by customer.",
        })
        .eq("id", id)
        .select()
        .single();

      if (error && isMissingRelationError(error)) {
        const legacy = await req.supabase
          .from("repair_jobs")
          .update({
            status: "completed",
            notes: req.body?.notes || "Completion confirmed by customer.",
          })
          .eq("id", id)
          .select()
          .single();
        updatedJob = legacy.data;
        error = legacy.error;
      }

      if (error) throw new AppError(500, "Failed to confirm completion.", "DB_ERROR");

      const { data: reqRow } = await req.supabase
        .from("repair_requests")
        .update({ status: "completed" })
        .eq("id", job.request_id)
        .select("item_id")
        .maybeSingle();

      if (reqRow?.item_id) {
        await req.supabase.from("items").update({ status: "completed" }).eq("id", reqRow.item_id);
      }

      await recordStatusHistory(req.supabase, {
        requestId: job.request_id,
        jobId: job.id,
        previousStatus: job.status,
        newStatus: "completed",
        changedBy: req.user.id,
        notes: req.body?.notes || "Customer confirmed repair completion.",
      });

      await createNotification(req.supabase, {
        userId: job.repairer_id,
        type: "repair_completed",
        title: "Repair confirmed complete!",
        body: "The customer confirmed the repair is complete.",
        link: `/repairer/jobs/${job.id}`,
        metadata: { jobId: job.id, requestId: job.request_id },
      });

      res.json({ success: true, message: "Repair marked completed!", job: updatedJob });
    })
  );

  return router;
}

module.exports = { createJobsRouter };
