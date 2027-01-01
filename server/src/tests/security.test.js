const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const request = require("supertest");

const { createApp } = require("../app");
const {
  extractStoragePath,
  isOwnedStoragePath,
} = require("../services/storageService");

function makeStatefulSupabase({ users = {}, tables = {} } = {}) {
  const db = Object.fromEntries(
    Object.entries(tables).map(([k, v]) => [k, v.map((r) => ({ ...r }))])
  );

  const buildQuery = (table) => {
    if (!db[table]) db[table] = [];
    const state = { filters: [], mode: "select", inserted: null, patch: null };
    const matchRows = () => db[table].filter((r) => state.filters.every((f) => f(r)));

    const api = {
      select() { return api; },
      eq(col, val) { state.filters.push((r) => r[col] === val); return api; },
      neq(col, val) { state.filters.push((r) => r[col] !== val); return api; },
      in(col, vals) { state.filters.push((r) => vals.includes(r[col])); return api; },
      or() { return api; },
      order() { return api; },
      limit() { return api; },
      range() { return api; },
      is(col, val) { state.filters.push((r) => r[col] === val); return api; },
      gte() { return api; },
      insert(rows) {
        state.mode = "insert";
        state.inserted = rows.map((r, i) => ({ id: r.id || `gen-${Date.now()}-${i}`, ...r }));
        return api;
      },
      update(patch) {
        state.mode = "update";
        state.patch = patch;
        return api;
      },
      upsert(row) {
        state.mode = "upsert";
        state.inserted = Array.isArray(row) ? row : [row];
        return api;
      },
      delete() {
        state.mode = "delete";
        return api;
      },
      async maybeSingle() {
        if (state.mode === "insert") {
          db[table].push(...state.inserted);
          return { data: state.inserted[0], error: null };
        }
        const matched = matchRows();
        if (state.mode === "update") {
          if (!matched[0]) return { data: null, error: null };
          Object.assign(matched[0], state.patch);
          return { data: { ...matched[0] }, error: null };
        }
        return { data: matched[0] ? { ...matched[0] } : null, error: null };
      },
      async single() {
        if (state.mode === "insert") {
          db[table].push(...state.inserted);
          return { data: state.inserted[0], error: null };
        }
        if (state.mode === "upsert") {
          return { data: { ...state.inserted[0] }, error: null };
        }
        const matched = matchRows();
        if (state.mode === "update") {
          if (!matched[0]) return { data: null, error: { code: "PGRST116", message: "Not found" } };
          Object.assign(matched[0], state.patch);
          return { data: { ...matched[0] }, error: null };
        }
        if (!matched[0]) return { data: null, error: { code: "PGRST116", message: "Not found" } };
        return { data: { ...matched[0] }, error: null };
      },
      then(resolve) {
        if (state.mode === "insert") {
          db[table].push(...state.inserted);
          return resolve({ data: state.inserted, error: null, count: state.inserted.length });
        }
        const matched = matchRows();
        if (state.mode === "update") {
          for (const r of matched) Object.assign(r, state.patch);
          return resolve({ data: matched, error: null, count: matched.length });
        }
        if (state.mode === "delete") {
          db[table] = db[table].filter((r) => !matched.includes(r));
          return resolve({ data: matched, error: null, count: matched.length });
        }
        return resolve({ data: matched, error: null, count: matched.length });
      },
    };
    return api;
  };

  return {
    auth: {
      async getUser(token) {
        const user = users[token];
        if (!user) return { data: { user: null }, error: new Error("Invalid token") };
        return { data: { user }, error: null };
      },
    },
    storage: {
      from() {
        return {
          async createSignedUrl(p) {
            return { data: { signedUrl: `https://signed.example/${p}?token=abc` }, error: null };
          },
          async remove() {
            return { data: [], error: null };
          },
        };
      },
    },
    rpc: async () => ({ data: null, error: { code: "PGRST205", message: "Could not find the function" } }),
    from: (table) => buildQuery(table),
    _db: db,
  };
}

describe("Migration 001 Static Security Audit", () => {
  const sqlPath = path.resolve(__dirname, "../../../supabase/migrations/001_repairloop_schema.sql");
  const sql = fs.readFileSync(sqlPath, "utf8");

  it("wraps migration in BEGIN / COMMIT transaction", () => {
    assert.match(sql, /^BEGIN;/m);
    assert.match(sql, /^COMMIT;\s*$/m);
  });

  it("sets repair-images bucket private and removes public read policy", () => {
    assert.match(sql, /'repair-images',\s*\n\s*'repair-images',\s*\n\s*FALSE/);
    assert.match(sql, /SET public = FALSE/);
    assert.equal(/CREATE POLICY "repair_images_public_read"/.test(sql), false);
    assert.match(sql, /CREATE POLICY "repair_images_authorized_read"/);
  });

  it("drops all 11 legacy live-database policies before recreating hardened policies", () => {
    const legacyPolicies = [
      ["Owners can view estimates for their requests", "public.estimates"],
      ["Repairers can create estimates", "public.estimates"],
      ["Repairers can view items for open requests", "public.items"],
      ["Users can view their own items", "public.items"],
      ["Users can create their own profile", "public.profiles"],
      ["Users can view their own profile", "public.profiles"],
      ["Owners can view their own repair requests", "public.repair_requests"],
      ["Repairers can view open repair requests", "public.repair_requests"],
      ["Users can view their own repair requests", "public.repair_requests"],
      ["Anyone can view repair images", "storage.objects"],
      ["Authenticated users can upload repair images", "storage.objects"],
    ];

    for (const [policy, table] of legacyPolicies) {
      const escaped = policy.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`DROP POLICY IF EXISTS\\s+"${escaped}"\\s+ON\\s+${table.replace(".", "\\.")};`);
      assert.match(sql, re, `Missing DROP POLICY IF EXISTS for "${policy}" ON ${table}`);
    }

    // Confirm drops appear inside BEGIN ... COMMIT and before replacement CREATE POLICY statements
    const beginIdx = sql.indexOf("BEGIN;");
    const commitIdx = sql.lastIndexOf("COMMIT;");
    const firstDropIdx = sql.indexOf('DROP POLICY IF EXISTS "Owners can view estimates for their requests"');
    const firstCreateIdx = sql.indexOf('CREATE POLICY "profiles_select_self"');
    assert.ok(beginIdx >= 0 && firstDropIdx > beginIdx && firstDropIdx < firstCreateIdx);
    const storageDropIdx = sql.indexOf('DROP POLICY IF EXISTS "Anyone can view repair images"');
    const storageCreateIdx = sql.indexOf('CREATE POLICY "repair_images_authorized_read"');
    assert.ok(storageDropIdx > beginIdx && storageDropIdx < storageCreateIdx && storageCreateIdx < commitIdx);
  });

  it("never schema-qualifies special PostgreSQL expressions like COALESCE, NULLIF, GREATEST, LEAST, EXTRACT", () => {
    const invalidPatterns = [
      /pg_catalog\.coalesce\s*\(/i,
      /pg_catalog\.nullif\s*\(/i,
      /pg_catalog\.greatest\s*\(/i,
      /pg_catalog\.least\s*\(/i,
      /pg_catalog\.extract\s*\(/i,
      /pg_catalog\.cast\s*\(/i,
    ];
    for (const pattern of invalidPatterns) {
      assert.equal(pattern.test(sql), false, `Found invalid schema-qualified expression: ${pattern}`);
    }
  });

  it("enforces storage ownership in item_images, items, profiles, and can_read_storage_object", () => {
    const itemImgInsert = sql.match(/CREATE POLICY "item_images_insert_owner"[\s\S]*?;/)[0];
    assert.match(itemImgInsert, /public\.is_owned_storage_ref\(storage_path, auth\.uid\(\), FALSE\)/);
    assert.match(itemImgInsert, /public\.is_owned_storage_ref\(public_url, auth\.uid\(\), FALSE\)/);

    const itemImgUpdate = sql.match(/CREATE POLICY "item_images_update_owner"[\s\S]*?;/)[0];
    assert.match(itemImgUpdate, /public\.is_owned_storage_ref\(storage_path, auth\.uid\(\), FALSE\)/);

    const itemsInsert = sql.match(/CREATE POLICY "items_insert_owner"[\s\S]*?;/)[0];
    assert.match(itemsInsert, /public\.is_owned_storage_ref\(image_url, auth\.uid\(\), FALSE\)/);

    const storageFn = sql.match(/CREATE OR REPLACE FUNCTION public\.can_read_storage_object[\s\S]*?\$\$;/)[0];
    assert.match(storageFn, /\(storage\.foldername\(p_object_name\)\)\[1\] = i\.owner_id::text/);
  });

  it("protects raw repairer and customer coordinates and anon review customer_id", () => {
    const rpPolicy = sql.match(/CREATE POLICY "repairer_profiles_select_self"[\s\S]*?;/)[0];
    assert.match(rpPolicy, /USING \(auth\.uid\(\) = id\)/);
    assert.equal(/CREATE POLICY "repairer_profiles_select_authenticated"/.test(sql), false);
    assert.match(sql, /CREATE OR REPLACE VIEW public\.public_repairer_profiles/);
    assert.match(sql, /approx_latitude/);
    assert.match(sql, /approx_longitude/);

    // repair_requests SELECT grant must omit latitude & longitude
    const rrGrant = sql.match(/GRANT SELECT \([^)]+\) ON public\.repair_requests TO authenticated;/)[0];
    assert.equal(/latitude|longitude/.test(rrGrant), false);

    // anon reviews grant must omit customer_id
    const revGrant = sql.match(/GRANT SELECT \([^)]+\) ON public\.reviews TO anon;/)[0];
    assert.equal(/customer_id/.test(revGrant), false);
  });

  it("locks repair_requests row FOR SHARE during quotation insert and update", () => {
    const estFn = sql.match(/CREATE OR REPLACE FUNCTION public\.validate_estimate_integrity[\s\S]*?\$\$;/)[0];
    const shareLocks = estFn.match(/FOR SHARE;/g) || [];
    assert.ok(shareLocks.length >= 2, `Expected >=2 FOR SHARE locks in validate_estimate_integrity, got ${shareLocks.length}`);
  });

  it("uses strpos/chr(92) for backslash detection while preserving path traversal check", () => {
    const fn = sql.match(/CREATE OR REPLACE FUNCTION public\.is_owned_storage_ref[\s\S]*?\$\$;/)[0];
    assert.equal(/LIKE\s+'%\\%'/.test(fn), false, "Must not use LIKE '%\\%' for backslash detection");
    assert.match(fn, /v_trimmed LIKE '%\.\.%'/);
    assert.match(fn, /pg_catalog\.strpos\(v_trimmed,\s*pg_catalog\.chr\(92\)\)\s*>\s*0/);
  });

  it("explicitly revokes column-level privileges on all 14 tables before re-granting", () => {
    const expectedTables = [
      "profiles",
      "repairer_profiles",
      "items",
      "item_images",
      "repair_requests",
      "estimates",
      "repair_jobs",
      "repair_status_history",
      "conversations",
      "conversation_participants",
      "messages",
      "notifications",
      "payments",
      "reviews",
    ];
    const section18 = sql.match(/-- 18\. Explicit Table & Column Privileges[\s\S]*?-- 19\./)[0];
    const revokeIdx = section18.indexOf("REVOKE SELECT (%I), INSERT (%I), UPDATE (%I), REFERENCES (%I) ON TABLE %I.%I FROM PUBLIC, anon, authenticated");
    const firstGrantIdx = section18.indexOf("GRANT SELECT (id, repairer_id");
    assert.ok(revokeIdx > 0, "Missing explicit column-level REVOKE block in Section 18");
    assert.ok(revokeIdx < firstGrantIdx, "Column-level REVOKE must run before least-privilege GRANT statements");

    const doBlock = section18.match(/DO \$\$[\s\S]*?END \$\$;/)[0];
    for (const tbl of expectedTables) {
      assert.match(doBlock, new RegExp(`'${tbl}'`), `Table ${tbl} missing from column-level REVOKE loop`);
    }

    const preflightSql = fs.readFileSync(
      path.resolve(__dirname, "../../../supabase/migrations/000_preflight_check.sql"),
      "utf8"
    );
    assert.match(preflightSql, /FROM information_schema\.column_privileges/);
  });

  it("casts member_since to integer in handle_new_user() in both 001 and incremental 002 migrations", () => {
    const mig002Path = path.resolve(__dirname, "../../../supabase/migrations/002_fix_registration_trigger.sql");
    const mig002 = fs.readFileSync(mig002Path, "utf8");

    for (const [label, content] of [["001", sql], ["002", mig002]]) {
      const fn = content.match(/CREATE OR REPLACE FUNCTION public\.handle_new_user\(\)[\s\S]*?\$\$;/)[0];
      assert.equal(/EXTRACT\s*\(\s*YEAR[\s\S]*?\)::text/i.test(fn), false, `${label}: member_since must NOT be cast to ::text`);
      assert.match(fn, /EXTRACT\(YEAR FROM CURRENT_DATE\)::integer/i, `${label}: member_since must be cast to ::integer`);
      // Preserves both customer ('owner') and repairer provisioning
      assert.match(fn, /WHEN COALESCE\(NEW\.raw_user_meta_data->>'role', 'owner'\) = 'repairer' THEN 'repairer'/);
      assert.match(fn, /ELSE 'owner'/);
      assert.match(fn, /INSERT INTO public\.repairer_profiles \(id, business_name, avg_rating, review_count, completed_jobs_count\)/);
      // Preserves security hardening
      assert.match(fn, /SECURITY DEFINER/i);
      assert.match(fn, /SET search_path = ''/i);
      assert.match(content, /REVOKE ALL ON FUNCTION public\.handle_new_user\(\) FROM PUBLIC, anon, authenticated;/);
    }

    assert.match(mig002, /^BEGIN;/m);
    assert.match(mig002, /^COMMIT;\s*$/m);
    const mig002SqlOnly = mig002.replace(/--.*$/gm, "");
    assert.equal(/DROP TABLE|DELETE FROM|DISABLE ROW LEVEL SECURITY/i.test(mig002SqlOnly), false);
  });

  it("eliminates recursive RLS on conversation_participants and circular repair_requests/estimates", () => {
    const convPolicy = sql.match(/CREATE POLICY "conv_participants_select_self_or_peer"[\s\S]*?;/)[0];
    assert.equal(/FROM public\.conversation_participants/.test(convPolicy), false);
    assert.match(convPolicy, /public\.is_conversation_participant\(conversation_id\)/);

    const reqPolicy = sql.match(/CREATE POLICY "repair_requests_select_policy"[\s\S]*?;/)[0];
    assert.equal(/FROM public\.estimates/.test(reqPolicy), false);
    assert.match(reqPolicy, /public\.has_estimate_on_request\(id\)/);

    const estPolicy = sql.match(/CREATE POLICY "estimates_select_policy"[\s\S]*?;/)[0];
    assert.equal(/FROM public\.repair_requests/.test(estPolicy), false);
    assert.match(estPolicy, /public\.is_request_owner\(request_id\)/);
  });

  it("locks down every SECURITY DEFINER function with empty search_path and REVOKE FROM PUBLIC", () => {
    const fnBlocks = sql.split(/CREATE OR REPLACE FUNCTION\s+/).slice(1);
    const secDefBlocks = fnBlocks.filter((b) => /SECURITY DEFINER/i.test(b));
    assert.ok(secDefBlocks.length >= 10, `Expected >=10 SECURITY DEFINER functions, got ${secDefBlocks.length}`);

    for (const block of secDefBlocks) {
      const name = block.split("(")[0].trim();
      assert.match(block, /SET search_path = ''/i, `${name} must set search_path = ''`);
      assert.match(block, /REVOKE ALL ON FUNCTION[\s\S]*FROM PUBLIC/i, `${name} must revoke PUBLIC execute`);
    }

    // accept_estimate must ONLY grant execute to service_role
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.accept_estimate\(UUID, UUID, UUID\) FROM PUBLIC, anon, authenticated;/);
    assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.accept_estimate\(UUID, UUID, UUID\) TO service_role;/);
  });

  it("restricts column grants on profiles, repairer_profiles, notifications, and conversation_participants", () => {
    assert.match(sql, /GRANT UPDATE \(name, phone, location, bio, avatar_url, latitude, longitude, updated_at\) ON public\.profiles TO authenticated;/);
    assert.match(sql, /GRANT UPDATE \(last_read_at\) ON public\.conversation_participants TO authenticated;/);
    assert.match(sql, /GRANT UPDATE \(is_read\) ON public\.notifications TO authenticated;/);
    assert.equal(/GRANT\s+(?:INSERT|UPDATE|DELETE|ALL)[^;]*ON public\.repair_jobs TO (?:anon|authenticated)/i.test(sql), false);
  });
});

describe("Storage Path Authorization & Traversal Defense (Mocked)", () => {
  it("extracts legacy public URLs and rejects path traversal", () => {
    const uid = "11111111-1111-4111-8111-111111111111";
    const legacy = `https://example.supabase.co/storage/v1/object/public/repair-images/${uid}/photo.jpg`;
    assert.equal(extractStoragePath(legacy), `${uid}/photo.jpg`);
    assert.equal(extractStoragePath(`${uid}/../other/secret.jpg`), null);
    assert.equal(isOwnedStoragePath(legacy, uid), true);
    assert.equal(isOwnedStoragePath(legacy, "22222222-2222-4222-8222-222222222222"), false);
  });
});

describe("API Security Regression Tests (Mocked Supabase)", () => {
  const ownerA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const ownerB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const repA = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const itemB = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const reqB = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const estValid = "12121212-1212-4121-8121-121212121212";
  const estExpired = "34343434-3434-4343-8343-343434343434";
  const convId = "56565656-5656-4565-8565-565656565656";

  const setup = () =>
    makeStatefulSupabase({
      users: {
        "tok-owner-a": { id: ownerA, email: "a@example.com" },
        "tok-owner-b": { id: ownerB, email: "b@example.com" },
        "tok-rep-a": { id: repA, email: "rep@example.com" },
      },
      tables: {
        profiles: [
          { id: ownerA, name: "Owner A", email: "a@example.com", role: "owner", rating: 0 },
          { id: ownerB, name: "Owner B", email: "b@example.com", role: "owner", rating: 0 },
          { id: repA, name: "Rep A", email: "rep@example.com", role: "repairer", rating: 3.5 },
        ],
        repairer_profiles: [
          { id: repA, business_name: "Rep A Shop", avg_rating: 3.5, review_count: 2, completed_jobs_count: 4 },
        ],
        items: [{ id: itemB, owner_id: ownerB, item_name: "Private Laptop", category: "Electronics", status: "open" }],
        repair_requests: [{ id: reqB, owner_id: ownerB, item_id: itemB, status: "open" }],
        estimates: [
          { id: estValid, request_id: reqB, repairer_id: repA, amount: 1500, status: "pending", valid_until: "2099-01-01" },
          { id: estExpired, request_id: reqB, repairer_id: repA, amount: 1400, status: "pending", valid_until: "2020-01-01" },
        ],
        repair_jobs: [],
        conversations: [{ id: convId, job_id: null, request_id: reqB }],
        conversation_participants: [{ conversation_id: convId, user_id: ownerB }],
        messages: [{ id: "m1", conversation_id: convId, sender_id: ownerB, body: "Private message" }],
      },
    });

  it("blocks cross-account item access and deletion", async () => {
    const sb = setup();
    const app = createApp({ getSupabase: () => sb });

    const getRes = await request(app).get(`/api/items/${itemB}`).set("Authorization", "Bearer tok-owner-a");
    assert.equal(getRes.status, 404);

    const delRes = await request(app).delete(`/api/items/${itemB}`).set("Authorization", "Bearer tok-owner-a");
    assert.equal(delRes.status, 404);
  });

  it("strips unauthorized role and rating fields on profile and repairer updates", async () => {
    const sb = setup();
    const app = createApp({ getSupabase: () => sb });

    await request(app)
      .patch("/api/profiles/me")
      .set("Authorization", "Bearer tok-owner-a")
      .send({ name: "Owner A Updated", role: "repairer", rating: 5 });

    const profA = sb._db.profiles.find((p) => p.id === ownerA);
    assert.equal(profA.role, "owner");
    assert.equal(profA.rating, 0);

    await request(app)
      .put("/api/repairers/me")
      .set("Authorization", "Bearer tok-rep-a")
      .send({ businessName: "Updated Shop", avg_rating: 5, review_count: 999, completed_jobs_count: 999 });

    const rp = sb._db.repairer_profiles.find((r) => r.id === repA);
    assert.equal(rp.avg_rating, 3.5);
    assert.equal(rp.review_count, 2);
    assert.equal(rp.completed_jobs_count, 4);
  });

  it("blocks unauthorized user from attaching another user's private image path", async () => {
    const sb = setup();
    const app = createApp({ getSupabase: () => sb });

    const res = await request(app)
      .post("/api/items")
      .set("Authorization", "Bearer tok-owner-a")
      .send({
        itemName: "Stolen Photo Item",
        category: "Electronics",
        description: "Attempting to attach owner B private photo.",
        imageUrl: `${ownerB}/private-photo.jpg`,
      });
    assert.equal(res.status, 403);

    const avatarRes = await request(app)
      .patch("/api/profiles/me")
      .set("Authorization", "Bearer tok-owner-a")
      .send({ avatarUrl: `avatars/${ownerB}/avatar.png` });
    assert.equal(avatarRes.status, 403);
  });

  it("blocks unauthorized quotation acceptance, expired quotation, and concurrent double acceptance", async () => {
    const sb = setup();
    const app = createApp({ getSupabase: () => sb });

    // Owner A cannot accept Owner B's request
    const wrongOwner = await request(app)
      .post("/api/repair-jobs")
      .set("Authorization", "Bearer tok-owner-a")
      .send({ requestId: reqB, estimateId: estValid });
    assert.equal(wrongOwner.status, 403);

    // Owner B cannot accept expired quotation
    const expired = await request(app)
      .post("/api/repair-jobs")
      .set("Authorization", "Bearer tok-owner-b")
      .send({ requestId: reqB, estimateId: estExpired });
    assert.equal(expired.status, 409);
    assert.equal(expired.body.code, "QUOTATION_EXPIRED");

    // Concurrent acceptance: first wins (201), second gets 409
    const [r1, r2] = await Promise.all([
      request(app)
        .post("/api/repair-jobs")
        .set("Authorization", "Bearer tok-owner-b")
        .send({ requestId: reqB, estimateId: estValid }),
      request(app)
        .post("/api/repair-jobs")
        .set("Authorization", "Bearer tok-owner-b")
        .send({ requestId: reqB, estimateId: estValid }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [201, 409]);
  });

  it("blocks non-participants from reading or sending messages in private conversations", async () => {
    const sb = setup();
    const app = createApp({ getSupabase: () => sb });

    const readRes = await request(app)
      .get(`/api/conversations/${convId}/messages`)
      .set("Authorization", "Bearer tok-owner-a");
    assert.equal(readRes.status, 403);

    const sendRes = await request(app)
      .post(`/api/conversations/${convId}/messages`)
      .set("Authorization", "Bearer tok-owner-a")
      .send({ body: "Intruding!" });
    assert.equal(sendRes.status, 403);
  });
});
