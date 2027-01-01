const express = require("express");
const { asyncHandler, AppError, isMissingRelationError } = require("../utils/errors");
const { validate } = require("../middleware/validate");
const { createReviewSchema } = require("../validators/schemas");
const { createNotification } = require("../services/notificationService");

function createReviewsRouter({ requireAuth, getSupabase }) {
  const router = express.Router();

  // Public list of reviews for a repairer
  router.get(
    "/repairers/:id/reviews",
    asyncHandler(async (req, res) => {
      const supabase = getSupabase();
      const { id } = req.params;

      const { data: reviews, error } = await supabase
        .from("reviews")
        .select("id, rating, comment, category, created_at, customer_id")
        .eq("repairer_id", id)
        .order("created_at", { ascending: false });

      if (error) {
        if (isMissingRelationError(error)) {
          return res.json({ success: true, reviews: [], avgRating: 0, totalReviews: 0, migrationRequired: true });
        }
        throw new AppError(500, "Failed to load reviews.", "DB_ERROR");
      }

      const customerIds = [...new Set((reviews || []).map((r) => r.customer_id))];
      let nameMap = {};
      if (customerIds.length > 0) {
        const { data: customers } = await supabase
          .from("profiles")
          .select("id, name")
          .in("id", customerIds);
        nameMap = Object.fromEntries((customers || []).map((c) => [c.id, c.name]));
      }

      const formatted = (reviews || []).map((r) => ({
        id: r.id,
        rating: r.rating,
        comment: r.comment,
        category: r.category,
        createdAt: r.created_at,
        customerName: nameMap[r.customer_id] || "Customer",
      }));

      const avgRating =
        formatted.length > 0
          ? Math.round((formatted.reduce((sum, r) => sum + r.rating, 0) / formatted.length) * 100) /
            100
          : 0;

      res.json({
        success: true,
        reviews: formatted,
        avgRating,
        totalReviews: formatted.length,
      });
    })
  );

  // Submit review for a completed repair job (one per job, customer only, no self-review)
  router.post(
    "/reviews",
    requireAuth,
    validate(createReviewSchema),
    asyncHandler(async (req, res) => {
      const { jobId, rating, comment } = req.body;

      const { data: job } = await req.supabase
        .from("repair_jobs")
        .select("*")
        .eq("id", jobId)
        .maybeSingle();

      if (!job) throw new AppError(404, "Repair job not found.", "NOT_FOUND");
      if (job.owner_id !== req.user.id) {
        throw new AppError(403, "Only the customer of this repair can submit a review.", "FORBIDDEN");
      }
      if (job.repairer_id === req.user.id) {
        throw new AppError(403, "You cannot review yourself.", "FORBIDDEN");
      }
      if (job.status !== "completed") {
        throw new AppError(400, "You can only review a completed repair.", "INVALID_STATE");
      }

      const { data: reqRow } = await req.supabase
        .from("repair_requests")
        .select("item_id")
        .eq("id", job.request_id)
        .maybeSingle();

      const { data: item } = reqRow
        ? await req.supabase.from("items").select("category").eq("id", reqRow.item_id).maybeSingle()
        : { data: null };

      const { data: review, error } = await req.supabase
        .from("reviews")
        .insert([
          {
            job_id: jobId,
            request_id: job.request_id,
            customer_id: req.user.id,
            repairer_id: job.repairer_id,
            category: item?.category || "Other",
            rating,
            comment: comment || null,
          },
        ])
        .select()
        .single();

      if (error) {
        if (isMissingRelationError(error)) {
          throw new AppError(
            503,
            "Reviews require applying database migration 001_repairloop_schema.sql.",
            "MIGRATION_REQUIRED"
          );
        }
        if (error.code === "23505") {
          throw new AppError(409, "You have already reviewed this completed repair.", "DUPLICATE_REVIEW");
        }
        throw new AppError(500, "Failed to submit review.", "DB_ERROR");
      }

      // Update aggregate rating on profiles/repairer_profiles (redundant with DB trigger for safety)
      const { data: allRevs } = await req.supabase
        .from("reviews")
        .select("rating")
        .eq("repairer_id", job.repairer_id);

      if (allRevs && allRevs.length > 0) {
        const avg = Math.round((allRevs.reduce((s, r) => s + r.rating, 0) / allRevs.length) * 100) / 100;
        await req.supabase.from("profiles").update({ rating: avg }).eq("id", job.repairer_id);
        await req.supabase
          .from("repairer_profiles")
          .upsert({ id: job.repairer_id, avg_rating: avg, review_count: allRevs.length }, { onConflict: "id" });
      }

      await createNotification(req.supabase, {
        userId: job.repairer_id,
        type: "review_received",
        title: `New ${rating}-star review`,
        body: comment ? comment.slice(0, 120) : "A customer rated your completed repair.",
        link: "/repairer/reviews",
        metadata: { reviewId: review.id, jobId },
      });

      res.status(201).json({ success: true, message: "Review submitted.", review });
    })
  );

  return router;
}

module.exports = { createReviewsRouter };
