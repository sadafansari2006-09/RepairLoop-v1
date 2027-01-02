const crypto = require("crypto");
const express = require("express");
const Razorpay = require("razorpay");
const { env, isRazorpayConfigured } = require("../config/env");
const { asyncHandler, AppError, isMissingRelationError } = require("../utils/errors");
const { validate } = require("../middleware/validate");
const { createPaymentOrderSchema, verifyPaymentSchema } = require("../validators/schemas");
const { createNotification } = require("../services/notificationService");
const { logger } = require("../utils/logger");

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

function createPaymentsRouter({ requireAuth, createRazorpayClient } = {}) {
  const router = express.Router();

  const getRazorpayClient = () => {
    if (!isRazorpayConfigured()) {
      throw new AppError(
        503,
        "Razorpay test-mode credentials are not configured on the server. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.",
        "CONFIG_MISSING"
      );
    }
    if (createRazorpayClient) {
      return createRazorpayClient(env.razorpayKeyId, env.razorpayKeySecret);
    }
    return new Razorpay({
      key_id: env.razorpayKeyId,
      key_secret: env.razorpayKeySecret,
    });
  };

  const assertTestModeKey = () => {
    if (env.razorpayKeyId.startsWith("rzp_live_")) {
      throw new AppError(
        403,
        "Live Razorpay keys are disabled. Only TEST MODE keys (rzp_test_*) are permitted.",
        "LIVE_MODE_FORBIDDEN"
      );
    }
    if (!env.razorpayKeyId.startsWith("rzp_test_")) {
      throw new AppError(
        403,
        "Only Razorpay TEST MODE keys (rzp_test_*) are permitted.",
        "TEST_MODE_REQUIRED"
      );
    }
  };

  const buildOrderResponse = (payment, { idempotent = false, reusedActiveOrder = false } = {}) => ({
    success: true,
    payment,
    order: {
      id: payment.provider_order_id,
      amount: payment.amount_paise,
      currency: payment.currency,
    },
    keyId: env.razorpayKeyId,
    isTest: true,
    ...(idempotent ? { idempotent: true } : {}),
    ...(reusedActiveOrder ? { reusedActiveOrder: true } : {}),
  });

  // Expose safe public configuration status (never secrets!)
  router.get("/payments/config", (req, res) => {
    const configured = isRazorpayConfigured();
    const isTestKey = configured && env.razorpayKeyId.startsWith("rzp_test_");
    res.json({
      success: true,
      configured: isTestKey,
      mode: "test",
      keyId: isTestKey ? env.razorpayKeyId : null,
      message: isTestKey
        ? "Razorpay TEST MODE enabled."
        : configured
          ? "Only Razorpay TEST MODE keys (rzp_test_*) are permitted."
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

      // Safety guard: refuse live or non-test keys in test-only deployment
      assertTestModeKey();

      // Check idempotency key first
      if (idempotencyKey) {
        const { data: existingByKey } = await req.supabase
          .from("payments")
          .select("*")
          .eq("idempotency_key", idempotencyKey)
          .eq("customer_id", req.user.id)
          .maybeSingle();

        if (existingByKey) {
          if (existingByKey.status === "paid") {
            throw new AppError(
              409,
              "This repair job has already been paid.",
              "ALREADY_PAID"
            );
          }
          if (["created", "pending"].includes(existingByKey.status)) {
            if (!existingByKey.provider_order_id) {
              throw new AppError(
                409,
                "A payment order is currently being created for this job. Please wait a moment and try again.",
                "ORDER_IN_PROGRESS"
              );
            }
            return res.json(buildOrderResponse(existingByKey, { idempotent: true }));
          }
          throw new AppError(
            409,
            "This payment attempt is already closed. Please start a new payment attempt.",
            "PAYMENT_ATTEMPT_CLOSED"
          );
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

      // Check if already paid (use limit(1) so legacy duplicates never trigger PGRST116)
      const { data: paidRows, error: paidErr } = await req.supabase
        .from("payments")
        .select("id")
        .eq("job_id", jobId)
        .eq("status", "paid")
        .limit(1);

      if (paidErr && isMissingRelationError(paidErr)) {
        throw new AppError(
          503,
          "Payments require applying database migration 001_repairloop_schema.sql.",
          "MIGRATION_REQUIRED"
        );
      }
      if (Array.isArray(paidRows) && paidRows.length > 0) {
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

      // Fast-path check for an existing active ('created'/'pending') order for this job
      const { data: activeRows } = await req.supabase
        .from("payments")
        .select("*")
        .eq("job_id", job.id)
        .eq("customer_id", req.user.id)
        .in("status", ["created", "pending"])
        .order("created_at", { ascending: false })
        .limit(1);

      if (Array.isArray(activeRows) && activeRows[0]) {
        if (!activeRows[0].provider_order_id) {
          throw new AppError(
            409,
            "A payment order is currently being created for this job. Please wait a moment and try again.",
            "ORDER_IN_PROGRESS"
          );
        }
        return res.json(
          buildOrderResponse(activeRows[0], {
            idempotent: true,
            reusedActiveOrder: true,
          })
        );
      }

      // ATOMIC DATABASE RESERVATION BEFORE CALLING EXTERNAL RAZORPAY API:
      // Backed by UNIQUE partial index idx_payments_active_per_job on (job_id)
      // WHERE status IN ('created', 'pending'). Only the winning insert calls Razorpay.
      const { data: reserved, error: reserveErr } = await req.supabase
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
            provider_order_id: null,
            idempotency_key: idempotencyKey || null,
            status: "created",
            is_test: true,
          },
        ])
        .select()
        .single();

      if (reserveErr) {
        if (reserveErr.code === "23505") {
          const { data: nowPaid } = await req.supabase
            .from("payments")
            .select("id")
            .eq("job_id", job.id)
            .eq("status", "paid")
            .limit(1);
          if (Array.isArray(nowPaid) && nowPaid.length > 0) {
            throw new AppError(
              409,
              "This repair job has already been paid.",
              "ALREADY_PAID"
            );
          }

          const { data: winningActive } = await req.supabase
            .from("payments")
            .select("*")
            .eq("job_id", job.id)
            .eq("customer_id", req.user.id)
            .in("status", ["created", "pending"])
            .limit(1);
          if (Array.isArray(winningActive) && winningActive[0]) {
            if (!winningActive[0].provider_order_id) {
              throw new AppError(
                409,
                "A payment order is currently being created for this job. Please wait a moment and try again.",
                "ORDER_IN_PROGRESS"
              );
            }
            return res.json(
              buildOrderResponse(winningActive[0], {
                idempotent: true,
                reusedActiveOrder: true,
              })
            );
          }

          throw new AppError(
            409,
            "A conflicting payment order already exists. Please refresh and try again.",
            "DUPLICATE_ORDER"
          );
        }

        throw new AppError(500, "Failed to reserve payment order.", "DB_ERROR");
      }

      const receipt = `rl_test_${job.id.slice(0, 8)}_${Date.now()}`;
      let order;
      try {
        order = await razorpay.orders.create({
          amount: amountPaise,
          currency: "INR",
          receipt,
          notes: {
            mode: "TEST_ONLY",
            jobId: job.id,
            requestId: job.request_id,
            paymentId: reserved.id,
          },
        });
      } catch (err) {
        // Release the reservation cleanly if Razorpay order creation failed
        await req.supabase
          .from("payments")
          .update({ status: "failed" })
          .eq("id", reserved.id)
          .is("provider_order_id", null);
        throw err;
      }

      const { data: payment, error: updateErr } = await req.supabase
        .from("payments")
        .update({ provider_order_id: order.id })
        .eq("id", reserved.id)
        .select()
        .single();

      if (updateErr) {
        logger.error("payment_order_persist_failed", {
          paymentId: reserved.id,
          jobId: job.id,
          providerOrderId: order.id,
          code: updateErr.code,
        });
        throw new AppError(500, "Failed to persist payment order.", "DB_ERROR");
      }

      res.status(201).json(buildOrderResponse(payment));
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

      // Conditional atomic transition prevents concurrent duplicate verification/notifications
      const { data: updated, error } = await req.supabase
        .from("payments")
        .update({
          provider_payment_id: razorpayPaymentId,
          provider_signature: razorpaySignature,
          status: "paid",
        })
        .eq("id", payment.id)
        .neq("status", "paid")
        .select()
        .maybeSingle();

      if (error) {
        if (error.code === "23505") {
          throw new AppError(
            409,
            "This payment has already been recorded.",
            "DUPLICATE_PAYMENT"
          );
        }
        throw new AppError(500, "Failed to update payment status.", "DB_ERROR");
      }

      if (!updated) {
        const { data: latest } = await req.supabase
          .from("payments")
          .select("*")
          .eq("id", payment.id)
          .eq("customer_id", req.user.id)
          .maybeSingle();
        if (latest?.status === "paid") {
          return res.json({ success: true, payment: latest, idempotent: true });
        }
        throw new AppError(409, "Payment state changed concurrently.", "INVALID_STATE");
      }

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
