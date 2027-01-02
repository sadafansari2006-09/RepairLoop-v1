const fs = require("node:fs");
const path = require("node:path");
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const express = require("express");
const request = require("supertest");

const { createApp } = require("../app");
const { env, parseOrigins, validateBackendEnv } = require("../config/env");
const { createPaymentsRouter } = require("../routes/payments.routes");
const { errorHandler } = require("../middleware/errorHandler");

function makePaymentApp({
  tables = {},
  insertError = null,
  verifyRaceAlreadyPaid = false,
  enforceActiveUnique = false,
  razorpayError = null,
  razorpayDelayMs = 0,
  onOrderCreate = null,
  onNotification = null,
} = {}) {
  const store = {
    payments: [...(tables.payments || [])],
    repair_jobs: [...(tables.repair_jobs || [])],
    estimates: [...(tables.estimates || [])],
    notifications: [...(tables.notifications || [])],
  };

  const getSupabase = () => ({
    from(table) {
      const state = { filters: [], limitCount: null, inserted: null, patch: null };
      const applyFilters = () =>
        (store[table] || []).filter((row) => state.filters.every((fn) => fn(row)));

      const api = {
        select() { return api; },
        eq(col, val) {
          state.filters.push((r) => r[col] === val);
          return api;
        },
        neq(col, val) {
          state.filters.push((r) => r[col] !== val);
          return api;
        },
        is(col, val) {
          state.filters.push((r) => (val === null ? r[col] == null : r[col] === val));
          return api;
        },
        in(col, vals) {
          state.filters.push((r) => vals.includes(r[col]));
          return api;
        },
        order() { return api; },
        limit(n) {
          state.limitCount = n;
          return api;
        },
        insert(rows) {
          state.inserted = rows[0];
          if (table === "notifications" && onNotification) {
            onNotification(rows[0]);
          }
          return api;
        },
        update(patch) {
          state.patch = patch;
          return api;
        },
        async maybeSingle() {
          if (state.patch) {
            if (table === "payments" && verifyRaceAlreadyPaid) {
              const matched = applyFilters();
              if (matched[0]) matched[0].status = "paid";
              return { data: null, error: null };
            }
            const matched = applyFilters();
            if (!matched[0]) return { data: null, error: null };
            Object.assign(matched[0], state.patch);
            return { data: { ...matched[0] }, error: null };
          }
          const matched = applyFilters();
          return { data: matched[0] || null, error: null };
        },
        async single() {
          if (state.inserted) {
            if (table === "payments" && insertError) {
              return { data: null, error: insertError };
            }
            if (table === "payments" && enforceActiveUnique && ["created", "pending"].includes(state.inserted.status)) {
              const existingActive = store.payments.find(
                (p) => p.job_id === state.inserted.job_id && ["created", "pending"].includes(p.status)
              );
              if (existingActive) {
                return { data: null, error: { code: "23505", message: "duplicate active payment reservation" } };
              }
            }
            const created = { id: `pay-${store[table].length + 1}`, ...state.inserted };
            store[table].push(created);
            return { data: created, error: null };
          }
          if (state.patch) {
            const matched = applyFilters();
            if (!matched[0]) return { data: null, error: { code: "PGRST116", message: "Not found" } };
            Object.assign(matched[0], state.patch);
            return { data: { ...matched[0] }, error: null };
          }
          const matched = applyFilters();
          if (!matched[0]) return { data: null, error: { code: "PGRST116", message: "Not found" } };
          return { data: matched[0], error: null };
        },
        then(resolve) {
          if (state.patch) {
            const matched = applyFilters();
            for (const row of matched) Object.assign(row, state.patch);
            return resolve({ data: matched, error: null });
          }
          let matched = applyFilters();
          if (state.limitCount != null) matched = matched.slice(0, state.limitCount);
          resolve({ data: matched, error: null });
        },
      };
      return api;
    },
  });

  const requireAuth = (req, _res, next) => {
    req.user = { id: "owner-1", role: "owner", email: "owner@example.com" };
    req.supabase = getSupabase();
    next();
  };

  let orderCounter = 0;
  const createRazorpayClient = () => ({
    orders: {
      async create(payload) {
        orderCounter += 1;
        if (onOrderCreate) onOrderCreate(payload);
        if (razorpayDelayMs > 0) {
          await new Promise((r) => setTimeout(r, razorpayDelayMs));
        }
        if (razorpayError) throw razorpayError;
        return {
          id: `order_test_${orderCounter}`,
          amount: payload.amount,
          currency: payload.currency,
        };
      },
    },
  });

  const app = express();
  app.use(express.json());
  app.use("/api", createPaymentsRouter({ requireAuth, createRazorpayClient }));
  app.use(errorHandler);
  return { app, store, getOrderCounter: () => orderCounter };
}

describe("Production CORS & Env Validation", () => {
  it("excludes localhost origins in production while preserving Render frontend", () => {
    const origins = parseOrigins(
      "http://localhost:5173, https://custom.repairloop.app/",
      true
    );
    assert.ok(origins.includes("https://repairloop-frontend.onrender.com"));
    assert.ok(origins.includes("https://custom.repairloop.app"));
    assert.equal(origins.includes("http://localhost:5173"), false);
  });

  it("includes localhost defaults in development", () => {
    const origins = parseOrigins("", false);
    assert.ok(origins.includes("http://localhost:5173"));
    assert.ok(origins.includes("https://repairloop-frontend.onrender.com"));
  });

  it("rejects disallowed CORS origins with 403 CORS_FORBIDDEN instead of 500", async () => {
    const app = createApp({ getSupabase: () => ({}) });
    const res = await request(app)
      .get("/api/health")
      .set("Origin", "https://evil.attacker.invalid");
    assert.equal(res.status, 403);
    assert.equal(res.body.code, "CORS_FORBIDDEN");
  });

  it("validates backend env and rejects placeholders, localhost in prod, and live Razorpay keys", () => {
    const bad = validateBackendEnv({
      isProd: true,
      supabaseUrl: "https://your-project-ref.supabase.co",
      supabaseServiceKey: "placeholder-key",
      razorpayKeyId: "rzp_live_12345",
      razorpayKeySecret: "",
    });
    assert.equal(bad.valid, false);
    assert.ok(bad.errors.some((e) => e.includes("SUPABASE_URL")));
    assert.ok(bad.errors.some((e) => e.includes("SUPABASE_SERVICE_ROLE_KEY")));
    assert.ok(bad.errors.some((e) => e.includes("rzp_live_*")));
    assert.ok(bad.errors.some((e) => e.includes("must be set together")));

    const good = validateBackendEnv({
      isProd: true,
      supabaseUrl: "https://myproject123.supabase.co",
      supabaseServiceKey: "real-secret-key-value",
      razorpayKeyId: "rzp_test_12345",
      razorpayKeySecret: "test_secret",
    });
    assert.equal(good.valid, true);
  });
});

describe("Razorpay Test-Mode Duplicate Payment Protection", () => {
  const jobId = "11111111-1111-4111-8111-111111111111";
  const reqId = "22222222-2222-4222-8222-222222222222";
  const secret = "test_rzp_secret";

  const withTestRazorpay = async (fn) => {
    const saved = { id: env.razorpayKeyId, secret: env.razorpayKeySecret };
    env.razorpayKeyId = "rzp_test_unit_key";
    env.razorpayKeySecret = secret;
    try {
      await fn();
    } finally {
      env.razorpayKeyId = saved.id;
      env.razorpayKeySecret = saved.secret;
    }
  };

  it("refuses live Razorpay keys with 403 LIVE_MODE_FORBIDDEN", async () => {
    const saved = { id: env.razorpayKeyId, secret: env.razorpayKeySecret };
    env.razorpayKeyId = "rzp_live_forbidden";
    env.razorpayKeySecret = secret;
    try {
      const { app } = makePaymentApp();
      const res = await request(app)
        .post("/api/payments/orders")
        .send({ jobId });
      assert.equal(res.status, 403);
      assert.equal(res.body.code, "LIVE_MODE_FORBIDDEN");
    } finally {
      env.razorpayKeyId = saved.id;
      env.razorpayKeySecret = saved.secret;
    }
  });

  it("reuses active order for same job & amount without calling Razorpay again", async () => {
    await withTestRazorpay(async () => {
      const { app, getOrderCounter } = makePaymentApp({
        tables: {
          repair_jobs: [
            { id: jobId, owner_id: "owner-1", repairer_id: "rep-1", request_id: reqId, agreed_amount: 1500 },
          ],
          payments: [
            {
              id: "pay-existing",
              job_id: jobId,
              customer_id: "owner-1",
              amount_paise: 150000,
              currency: "INR",
              provider_order_id: "order_existing_1",
              status: "created",
              idempotency_key: "rl-pay-first-attempt",
            },
          ],
        },
      });

      const res = await request(app)
        .post("/api/payments/orders")
        .send({ jobId, idempotencyKey: "rl-pay-second-tab" });
      assert.equal(res.status, 200);
      assert.equal(res.body.idempotent, true);
      assert.equal(res.body.reusedActiveOrder, true);
      assert.equal(res.body.order.id, "order_existing_1");
      assert.equal(getOrderCounter(), 0);
    });
  });

  it("rejects closed cancelled/failed idempotency key with 409 PAYMENT_ATTEMPT_CLOSED", async () => {
    await withTestRazorpay(async () => {
      const { app } = makePaymentApp({
        tables: {
          repair_jobs: [
            { id: jobId, owner_id: "owner-1", repairer_id: "rep-1", request_id: reqId, agreed_amount: 1500 },
          ],
          payments: [
            {
              id: "pay-old",
              job_id: jobId,
              customer_id: "owner-1",
              status: "cancelled",
              idempotency_key: "rl-pay-cancelled-key",
            },
          ],
        },
      });

      const res = await request(app)
        .post("/api/payments/orders")
        .send({ jobId, idempotencyKey: "rl-pay-cancelled-key" });
      assert.equal(res.status, 409);
      assert.equal(res.body.code, "PAYMENT_ATTEMPT_CLOSED");
    });
  });

  it("returns 409 ALREADY_PAID when job already has a paid payment", async () => {
    await withTestRazorpay(async () => {
      const { app } = makePaymentApp({
        tables: {
          repair_jobs: [
            { id: jobId, owner_id: "owner-1", repairer_id: "rep-1", request_id: reqId, agreed_amount: 1500 },
          ],
          payments: [
            { id: "pay-1", job_id: jobId, customer_id: "owner-1", status: "paid" },
          ],
        },
      });

      const res = await request(app)
        .post("/api/payments/orders")
        .send({ jobId });
      assert.equal(res.status, 409);
      assert.equal(res.body.code, "ALREADY_PAID");
    });
  });

  it("handles 23505 unique constraint conflict on reservation WITHOUT calling Razorpay", async () => {
    await withTestRazorpay(async () => {
      const { app, getOrderCounter } = makePaymentApp({
        insertError: { code: "23505", message: "duplicate key value" },
        tables: {
          repair_jobs: [
            { id: jobId, owner_id: "owner-1", repairer_id: "rep-1", request_id: reqId, agreed_amount: 1500 },
          ],
        },
      });

      const res = await request(app)
        .post("/api/payments/orders")
        .send({ jobId, idempotencyKey: "rl-pay-race-key" });
      assert.equal(res.status, 409);
      assert.equal(res.body.code, "DUPLICATE_ORDER");
      assert.equal(getOrderCounter(), 0);
    });
  });

  it("allows only ONE Razorpay order across two simultaneous requests with different idempotency keys (mocked UNIQUE partial index)", async () => {
    await withTestRazorpay(async () => {
      const { app, store, getOrderCounter } = makePaymentApp({
        enforceActiveUnique: true,
        razorpayDelayMs: 25,
        tables: {
          repair_jobs: [
            { id: jobId, owner_id: "owner-1", repairer_id: "rep-1", request_id: reqId, agreed_amount: 1500 },
          ],
        },
      });

      const [res1, res2] = await Promise.all([
        request(app).post("/api/payments/orders").send({ jobId, idempotencyKey: "rl-pay-key-alpha" }),
        request(app).post("/api/payments/orders").send({ jobId, idempotencyKey: "rl-pay-key-beta" }),
      ]);

      const statuses = [res1.status, res2.status].sort((a, b) => a - b);
      assert.deepEqual(statuses, [201, 409]);
      const loser = res1.status === 409 ? res1 : res2;
      assert.equal(loser.body.code, "ORDER_IN_PROGRESS");
      assert.equal(getOrderCounter(), 1);
      assert.equal(store.payments.length, 1);
      assert.equal(store.payments[0].provider_order_id, "order_test_1");
    });
  });

  it("releases the DB reservation as failed if razorpay.orders.create() throws", async () => {
    await withTestRazorpay(async () => {
      const { app, store } = makePaymentApp({
        enforceActiveUnique: true,
        razorpayError: new Error("Razorpay timeout"),
        tables: {
          repair_jobs: [
            { id: jobId, owner_id: "owner-1", repairer_id: "rep-1", request_id: reqId, agreed_amount: 1500 },
          ],
        },
      });

      const res = await request(app)
        .post("/api/payments/orders")
        .send({ jobId, idempotencyKey: "rl-pay-fail-create" });
      assert.equal(res.status, 500);
      assert.equal(store.payments.length, 1);
      assert.equal(store.payments[0].status, "failed");
      assert.equal(store.payments[0].provider_order_id, null);
    });
  });

  it("defines BOTH paid and active constraints as UNIQUE partial indexes in migration 003", () => {
    const sqlPath = path.resolve(
      __dirname,
      "../../../supabase/migrations/003_payment_duplicate_protection.sql"
    );
    const sql = fs.readFileSync(sqlPath, "utf8");
    assert.match(
      sql,
      /CREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_payments_one_paid_per_job[\s\S]*?WHERE\s+status\s*=\s*'paid'/i
    );
    assert.match(
      sql,
      /CREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_payments_active_per_job[\s\S]*?WHERE\s+status\s+IN\s*\(\s*'created'\s*,\s*'pending'\s*\)/i
    );
  });

  it("skips duplicate notifications when concurrent /payments/verify hits already-paid row", async () => {
    await withTestRazorpay(async () => {
      let notifCount = 0;
      const paymentId = "33333333-3333-4333-8333-333333333333";
      const orderId = "order_race_1";
      const rzpPayId = "pay_race_1";
      const sig = crypto
        .createHmac("sha256", secret)
        .update(`${orderId}|${rzpPayId}`)
        .digest("hex");

      const { app } = makePaymentApp({
        verifyRaceAlreadyPaid: true,
        onNotification: () => { notifCount += 1; },
        tables: {
          payments: [
            {
              id: paymentId,
              job_id: jobId,
              customer_id: "owner-1",
              repairer_id: "rep-1",
              amount_paise: 150000,
              provider_order_id: orderId,
              status: "created",
            },
          ],
        },
      });

      const res = await request(app)
        .post("/api/payments/verify")
        .send({
          paymentId,
          razorpayOrderId: orderId,
          razorpayPaymentId: rzpPayId,
          razorpaySignature: sig,
        });

      assert.equal(res.status, 200);
      assert.equal(res.body.idempotent, true);
      assert.equal(notifCount, 0);
    });
  });
});
