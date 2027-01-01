const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const request = require("supertest");

const { createApp } = require("../app");
const {
  canTransitionJobStatus,
  haversineKm,
  normalizeRole,
} = require("../utils/constants");
const { verifyRazorpaySignature } = require("../routes/payments.routes");

function makeMockSupabase({ user = null, tables = {} } = {}) {
  const buildQuery = (table) => {
    const state = { filters: [], rows: [...(tables[table] || [])] };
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
      in(col, vals) {
        state.filters.push((r) => vals.includes(r[col]));
        return api;
      },
      or() { return api; },
      order() { return api; },
      limit() { return api; },
      range() { return api; },
      is() { return api; },
      gte() { return api; },
      insert(rows) {
        state.inserted = rows[0];
        return api;
      },
      update(patch) {
        state.patch = patch;
        return api;
      },
      upsert(row) {
        state.inserted = row;
        return api;
      },
      delete() {
        return api;
      },
      async maybeSingle() {
        if (state.inserted) return { data: { id: "new-id", ...state.inserted }, error: null };
        const matched = state.rows.filter((r) => state.filters.every((f) => f(r)));
        if (state.patch && matched[0]) return { data: { ...matched[0], ...state.patch }, error: null };
        return { data: matched[0] || null, error: null };
      },
      async single() {
        if (state.inserted) return { data: { id: "new-id", ...state.inserted }, error: null };
        const matched = state.rows.filter((r) => state.filters.every((f) => f(r)));
        if (state.patch && matched[0]) return { data: { ...matched[0], ...state.patch }, error: null };
        if (!matched[0]) return { data: null, error: { code: "PGRST116", message: "Not found" } };
        return { data: matched[0], error: null };
      },
      then(resolve) {
        const matched = state.rows.filter((r) => state.filters.every((f) => f(r)));
        resolve({ data: matched, error: null, count: matched.length });
      },
    };
    return api;
  };

  return {
    auth: {
      async getUser(token) {
        if (!user || token !== "valid-token") {
          return { data: { user: null }, error: new Error("Invalid token") };
        }
        return { data: { user }, error: null };
      },
    },
    rpc: async () => ({ data: null, error: { code: "PGRST205", message: "Could not find the function" } }),
    from(table) {
      if (table === "profiles" && user && !tables.profiles) {
        return buildQuery("profiles");
      }
      return buildQuery(table);
    },
  };
}

describe("Utility & Domain Logic", () => {
  it("normalizes owner/customer and repairer roles correctly", () => {
    assert.equal(normalizeRole("owner"), "owner");
    assert.equal(normalizeRole("customer"), "owner");
    assert.equal(normalizeRole("repairer"), "repairer");
    assert.equal(normalizeRole("admin"), "owner");
  });

  it("enforces repair job status state machine transitions", () => {
    assert.equal(canTransitionJobStatus("assigned", "in_progress"), true);
    assert.equal(canTransitionJobStatus("in_progress", "ready_for_delivery"), true);
    assert.equal(canTransitionJobStatus("ready_for_delivery", "completed"), true);
    assert.equal(canTransitionJobStatus("completed", "in_progress"), false);
    assert.equal(canTransitionJobStatus("completed", "assigned"), false);
    assert.equal(canTransitionJobStatus("cancelled", "in_progress"), false);
    assert.equal(canTransitionJobStatus("in_progress", "in_progress"), false);
  });

  it("computes accurate Haversine distance in km", () => {
    // Mumbai (19.0760, 72.8777) to Pune (18.5204, 73.8567) is ~118-122 km
    const dist = haversineKm(19.076, 72.8777, 18.5204, 73.8567);
    assert.ok(dist > 110 && dist < 130, `Expected ~120 km, got ${dist}`);
    assert.equal(haversineKm(19.076, 72.8777, 19.076, 72.8777), 0);
    assert.equal(haversineKm(null, 72.87, 19.0, 72.8), null);
  });

  it("verifies Razorpay HMAC-SHA256 signatures strictly", () => {
    const secret = "test_secret_123";
    const orderId = "order_abc";
    const paymentId = "pay_xyz";
    const validSig = crypto
      .createHmac("sha256", secret)
      .update(`${orderId}|${paymentId}`)
      .digest("hex");

    assert.equal(verifyRazorpaySignature(orderId, paymentId, validSig, secret), true);
    assert.equal(verifyRazorpaySignature(orderId, paymentId, "0".repeat(validSig.length), secret), false);
    assert.equal(verifyRazorpaySignature(orderId, paymentId, "short", secret), false);
  });
});

describe("API Security & Endpoints", () => {
  it("returns health check with integration status and security headers", async () => {
    const app = createApp({ getSupabase: () => makeMockSupabase() });
    const res = await request(app).get("/api/health");
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.ok(res.headers["x-content-type-options"]);
    assert.equal(typeof res.body.integrations.razorpayTestMode, "boolean");
    assert.equal(typeof res.body.integrations.aiAssistant, "boolean");
  });

  it("does not leak PII on /api/test-supabase", async () => {
    const app = createApp({
      getSupabase: () =>
        makeMockSupabase({
          tables: {
            profiles: [{ id: "u1", email: "secret@example.com", name: "Private User" }],
          },
        }),
    });
    const res = await request(app).get("/api/test-supabase");
    assert.equal(res.status, 200);
    assert.equal(res.body.data, undefined);
    assert.equal(JSON.stringify(res.body).includes("secret@example.com"), false);
  });

  it("rejects unauthenticated requests to protected routes with 401", async () => {
    const app = createApp({ getSupabase: () => makeMockSupabase() });
    const endpoints = [
      ["get", "/api/items"],
      ["post", "/api/items"],
      ["get", "/api/repairer/jobs"],
      ["post", "/api/estimates"],
      ["get", "/api/notifications"],
      ["get", "/api/conversations"],
      ["get", "/api/payments"],
      ["get", "/api/analytics/sustainability"],
    ];

    for (const [method, path] of endpoints) {
      const res = await request(app)[method](path);
      assert.equal(res.status, 401, `Expected 401 for ${method.toUpperCase()} ${path}`);
    }
  });

  it("blocks owner accounts from repairer-only endpoints with 403", async () => {
    const mockSb = makeMockSupabase({
      user: { id: "owner-1", email: "owner@example.com" },
      tables: {
        profiles: [{ id: "owner-1", name: "Owner", email: "owner@example.com", role: "owner" }],
      },
    });
    const app = createApp({ getSupabase: () => mockSb });

    const jobsRes = await request(app)
      .get("/api/repairer/jobs")
      .set("Authorization", "Bearer valid-token");
    assert.equal(jobsRes.status, 403);

    const estRes = await request(app)
      .post("/api/estimates")
      .set("Authorization", "Bearer valid-token")
      .send({ requestId: "11111111-1111-4111-8111-111111111111", amount: 500 });
    assert.equal(estRes.status, 403);
  });

  it("validates request payloads and rejects invalid item/estimate input with 400", async () => {
    const mockSb = makeMockSupabase({
      user: { id: "rep-1", email: "rep@example.com" },
      tables: {
        profiles: [{ id: "rep-1", name: "Rep", email: "rep@example.com", role: "repairer" }],
      },
    });
    const app = createApp({ getSupabase: () => mockSb });

    const badItem = await request(app)
      .post("/api/items")
      .set("Authorization", "Bearer valid-token")
      .send({ itemName: "A", category: "InvalidCat", description: "x" });
    assert.equal(badItem.status, 400);

    const badEst = await request(app)
      .post("/api/estimates")
      .set("Authorization", "Bearer valid-token")
      .send({ requestId: "not-a-uuid", amount: -50 });
    assert.equal(badEst.status, 400);
  });

  it("prevents invalid repairer status transitions with 400", async () => {
    const jobId = "22222222-2222-4222-8222-222222222222";
    const mockSb = makeMockSupabase({
      user: { id: "rep-1", email: "rep@example.com" },
      tables: {
        profiles: [{ id: "rep-1", name: "Rep", email: "rep@example.com", role: "repairer" }],
        repair_jobs: [
          {
            id: jobId,
            repairer_id: "rep-1",
            owner_id: "owner-1",
            request_id: "33333333-3333-4333-8333-333333333333",
            status: "completed",
          },
        ],
      },
    });
    const app = createApp({ getSupabase: () => mockSb });

    const res = await request(app)
      .patch(`/api/repairer/jobs/${jobId}/status`)
      .set("Authorization", "Bearer valid-token")
      .send({ status: "assigned" });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, "INVALID_TRANSITION");
  });

  it("prevents duplicate active quotations from same repairer with 409", async () => {
    const reqId = "44444444-4444-4444-8444-444444444444";
    const mockSb = makeMockSupabase({
      user: { id: "rep-1", email: "rep@example.com" },
      tables: {
        profiles: [{ id: "rep-1", name: "Rep", email: "rep@example.com", role: "repairer" }],
        repair_requests: [{ id: reqId, owner_id: "owner-1", status: "open", item_id: "i1" }],
        estimates: [{ id: "est-1", request_id: reqId, repairer_id: "rep-1", status: "pending" }],
      },
    });
    const app = createApp({ getSupabase: () => mockSb });

    const res = await request(app)
      .post("/api/estimates")
      .set("Authorization", "Bearer valid-token")
      .send({ requestId: reqId, amount: 1200, estimatedDays: 3 });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "DUPLICATE_QUOTATION");
  });

  it("blocks deleting an item that has an active repair job with 409", async () => {
    const itemId = "55555555-5555-4555-8555-555555555555";
    const reqId = "66666666-6666-4666-8666-666666666666";
    const mockSb = makeMockSupabase({
      user: { id: "owner-1", email: "owner@example.com" },
      tables: {
        profiles: [{ id: "owner-1", name: "Owner", email: "owner@example.com", role: "owner" }],
        items: [{ id: itemId, owner_id: "owner-1", item_name: "Laptop", category: "Electronics" }],
        repair_requests: [{ id: reqId, item_id: itemId, owner_id: "owner-1", status: "in_progress" }],
        repair_jobs: [{ id: "job-1", request_id: reqId, status: "in_progress" }],
      },
    });
    const app = createApp({ getSupabase: () => mockSb });

    const res = await request(app)
      .delete(`/api/items/${itemId}`)
      .set("Authorization", "Bearer valid-token");
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "ACTIVE_JOB_EXISTS");
  });

  it("returns 503 CONFIG_MISSING honestly when AI or Razorpay keys are absent", async () => {
    const { env } = require("../config/env");
    const saved = {
      aiApiKey: env.aiApiKey,
      razorpayKeyId: env.razorpayKeyId,
      razorpayKeySecret: env.razorpayKeySecret,
    };
    env.aiApiKey = "";
    env.razorpayKeyId = "";
    env.razorpayKeySecret = "";

    try {
      const mockSb = makeMockSupabase({
        user: { id: "owner-1", email: "owner@example.com" },
        tables: {
          profiles: [{ id: "owner-1", name: "Owner", email: "owner@example.com", role: "owner" }],
        },
      });
      const app = createApp({ getSupabase: () => mockSb });

      const aiRes = await request(app)
        .post("/api/ai/diagnose")
        .set("Authorization", "Bearer valid-token")
        .send({ description: "My laptop screen flickers when opened halfway." });
      assert.equal(aiRes.status, 503);
      assert.equal(aiRes.body.code, "CONFIG_MISSING");

      const payRes = await request(app)
        .post("/api/payments/orders")
        .set("Authorization", "Bearer valid-token")
        .send({ jobId: "77777777-7777-4777-8777-777777777777" });
      assert.equal(payRes.status, 503);
      assert.equal(payRes.body.code, "CONFIG_MISSING");
    } finally {
      Object.assign(env, saved);
    }
  });

  it("returns 404 JSON for unknown API routes", async () => {
    const app = createApp({ getSupabase: () => makeMockSupabase() });
    const res = await request(app).get("/api/does-not-exist");
    assert.equal(res.status, 404);
    assert.equal(res.body.code, "NOT_FOUND");
  });
});
