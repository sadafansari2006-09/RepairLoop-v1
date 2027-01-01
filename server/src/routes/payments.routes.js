const crypto = require("crypto");
const express = require("express");
const Razorpay = require("razorpay");
const { env, isRazorpayConfigured } = require("../config/env");
const { asyncHandler, AppError, isMissingRelationError } = require("../utils/errors");
const { validate } = require("../middleware/validate");
const { createPaymentOrderSchema, verifyPaymentSchema } = require("../validators/schemas");
const { createNotification } = require("../services/notificationService");

function verifyRazorpaySignature(orderId, paymentId, signature, secret) {
  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");

  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(String(signature || ""), "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function createPaymentsRouter({ requireAuth }) {
  const router = express.Router();

  const getRazorpayClient = () => {
    if (!isRazorpayConfigured()) {
      throw new AppError(
        503,
        "Razorpay test-mode credentials are not configured on the server. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.",
        "CONFIG_MISSING"
      );
    }
    return new Razorpay({
      key_id: env.razorpayKeyId,
      key_secret: env.razorpayKeySecret,
    });
  };

  // Expose safe public configuration status (never secrets!)
  router.get("/payments/config", (req, res) => {
    const configured = isRazorpayConfigured();
    res.json({
      success: true,
      configured,
      mode: "test",
      keyId: configured ? env.razorpayKeyId : null,
      message: configured
        ? "Razorpay TEST MODE enabled."
        : "Payment gateway awaiting RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET configuration.",
    });
  });

  // Payment history for customer or repairer
  router.get(
    "/payments",
    requireAuth,
    asyncHandler(async (req, res) => {
      const { data, error } = await req.supabase
        .from("payments")
        .select("*")
        .or(`customer_id.eq.${req.user.id},repairer_id.eq.${req.user.id}`)
        .order("created_at", { ascending: false });

      if (error) {
        if (isMissingRelationError(error)) {
          return res.json({
            success: true,
            payments: [],
            migrationRequired: true,
          });
        }
        throw new AppError(500, "Failed to load payments.", "DB_ERROR");
      }

      res.json({ success: true, payments: data || [] });
    })
  );

  // Create Razorpay TEST ORDER from TRUSTED database job/estimate amount
  router.post(
    "/payments/orders",
    requireAuth,
    validate(createPaymentOrderSchema),
    asyncHandler(async (req, res) => {
      const { jobId, idempotencyKey } = req.body;
      const razorpay = getRazorpayClient();

      // Safety guard: refuse live keys in test-only deployment
      if (env.razorpayKeyId.startsWith("rzp_live_")) {
        throw new AppError(
          403,
          "Live Razorpay keys are disabled. Only TEST MODE keys (rzp_test_*) are permitted.",
          "LIVE_MODE_FORBIDDEN"
        );
      }

      // Check idempotency key first
      if (idempotencyKey) {
        const { data: existingByKey } = await req.supabase
          .from("payments")
          .select("*")
          .eq("idempotency_key", idempotencyKey)
          .eq("customer_id", req.user.id)
          .maybeSingle();

        if (existingByKey) {
          return res.json({
            success: true,
            payment: existingByKey,
            order: {
              id: existingByKey.provider_order_id,
              amount: existingByKey.amount_paise,
              currency: existingByKey.currency,
            },
            keyId: env.razorpayKeyId,
            isTest: true,
            idempotent: true,
          });
        }
      }

      const { data: job } = await req.supabase
        .from("repair_jobs")
        .select("*")
        .eq("id", jobId)
        .eq("owner_id", req.user.id)
        .maybeSingle();

      if (!job) {
        throw new AppError(404, "Repair job not found.", "NOT_FOUND");
      }

      // Check if already paid
      const { data: paidRow, error: paidErr } = await req.supabase
        .from("payments")
        .select("id")
        .eq("job_id", jobId)
        .eq("status", "paid")
        .maybeSingle();

      if (paidErr && isMissingRelationError(paidErr)) {
        throw new AppError(
          503,
          "Payments require applying database migration 001_repairloop_schema.sql.",
          "MIGRATION_REQUIRED"
        );
      }
      if (paidRow) {
        throw new AppError(409, "This repair job has already been paid.", "ALREADY_PAID");
      }

      // Derive amount EXCLUSIVELY from trusted DB records (never client input!)
      let trustedRupees = Number(job.agreed_amount || 0);
      if (!trustedRupees || trustedRupees <= 0) {
        const { data: acceptedEst } = await req.supabase
          .from("estimates")
          .select("amount")
          .eq("request_id", job.request_id)
          .eq("status", "accepted")
          .maybeSingle();
        trustedRupees = Number(acceptedEst?.amount || 0);
      }

      if (!trustedRupees || trustedRupees <= 0) {
        throw new AppError(
          400,
          "Could not determine a valid agreed repair amount from the database.",
          "INVALID_AMOUNT"
        );
      }

      const amountPaise = Math.round(trustedRupees * 100);
      const receipt = `rl_test_${job.id.slice(0, 8)}_${Date.now()}`;

      const order = await razorpay.orders.create({
        amount: amountPaise,
        currency: "INR",
        receipt,
        notes: {
          mode: "TEST_ONLY",
          jobId: job.id,
          requestId: job.request_id,
        },
      });

      const { data: payment, error: insertErr } = await req.supabase
        .from("payments")
        .insert([
          {
            job_id: job.id,
            request_id: job.request_id,
            customer_id: req.user.id,
            repairer_id: job.repairer_id,
            amount_paise: amountPaise,
            currency: "INR",
            provider: "razorpay_test",
            provider_order_id: order.id,
            idempotency_key: idempotencyKey || null,
            status: "created",
            is_test: true,
          },
        ])
        .select()
        .single();

      if (insertErr) {
        throw new AppError(500, "Failed to persist payment order.", "DB_ERROR");
      }

      res.status(201).json({
        success: true,
        payment,
        order: { id: order.id, amount: order.amount, currency: order.currency },
        keyId: env.razorpayKeyId,
        isTest: true,
      });
    })
  );

  // Server-side cryptographic HMAC-SHA256 verification
  router.post(
    "/payments/verify",
    requireAuth,
    validate(verifyPaymentSchema),
    asyncHandler(async (req, res) => {
      if (!isRazorpayConfigured()) {
        throw new AppError(503, "Razorpay credentials not configured.", "CONFIG_MISSING");
      }

      const { paymentId, razorpayOrderId, razorpayPaymentId, razorpaySignature } = req.body;

      const { data: payment } = await req.supabase
        .from("payments")
        .select("*")
        .eq("id", paymentId)
        .eq("customer_id", req.user.id)
        .maybeSingle();

      if (!payment) throw new AppError(404, "Payment record not found.", "NOT_FOUND");
      if (payment.status === "paid") {
        return res.json({ success: true, payment, idempotent: true });
      }
      if (payment.provider_order_id !== razorpayOrderId) {
        throw new AppError(400, "Order ID mismatch.", "ORDER_MISMATCH");
      }

      const valid = verifyRazorpaySignature(
        razorpayOrderId,
        razorpayPaymentId,
        razorpaySignature,
        env.razorpayKeySecret
      );

      if (!valid) {
        await req.supabase
          .from("payments")
          .update({ status: "failed" })
          .eq("id", payment.id);
        throw new AppError(400, "Payment signature verification failed.", "INVALID_SIGNATURE");
      }

      const { data: updated, error } = await req.supabase
        .from("payments")
        .update({
          provider_payment_id: razorpayPaymentId,
          provider_signature: razorpaySignature,
          status: "paid",
        })
        .eq("id", payment.id)
        .select()
        .single();

      if (error) throw new AppError(500, "Failed to update payment status.", "DB_ERROR");

      await createNotification(req.supabase, {
        userId: payment.repairer_id,
        type: "payment_updated",
        title: "Test payment received",
        body: `A test-mode payment of ₹${(payment.amount_paise / 100).toLocaleString("en-IN")} was verified.`,
        link: `/repairer/earnings`,
        metadata: { paymentId: payment.id, jobId: payment.job_id, isTest: true },
      });

      await createNotification(req.supabase, {
        userId: payment.customer_id,
        type: "payment_updated",
        title: "Test payment confirmed",
        body: `Your test-mode payment of ₹${(payment.amount_paise / 100).toLocaleString("en-IN")} succeeded.`,
        link: `/payments`,
        metadata: { paymentId: payment.id, jobId: payment.job_id, isTest: true },
      });

      res.json({ success: true, message: "Test payment verified.", payment: updated });
    })
  );

  // Mark payment cancelled or failed
  router.post(
    "/payments/:id/status",
    requireAuth,
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const nextStatus = req.body?.status;
      if (!["cancelled", "failed"].includes(nextStatus)) {
        throw new AppError(400, "Only 'cancelled' or 'failed' status updates are permitted here.", "VALIDATION_ERROR");
      }

      const { data: payment } = await req.supabase
        .from("payments")
        .select("*")
        .eq("id", id)
        .eq("customer_id", req.user.id)
        .maybeSingle();

      if (!payment) throw new AppError(404, "Payment not found.", "NOT_FOUND");
      if (payment.status === "paid") {
        throw new AppError(409, "Cannot modify a verified paid transaction.", "INVALID_STATE");
      }

      const { data: updated, error } = await req.supabase
        .from("payments")
        .update({ status: nextStatus })
        .eq("id", id)
        .select()
        .single();

      if (error) throw new AppError(500, "Failed to update payment status.", "DB_ERROR");
      res.json({ success: true, payment: updated });
    })
  );

  return router;
}

module.exports = { createPaymentsRouter, verifyRazorpaySignature };
