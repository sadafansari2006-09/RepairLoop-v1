# RepairLoop — Security Measures & Database Audit

**Last Security Audit:** 2027-01-01  
**Migration Audited:** `supabase/migrations/001_repairloop_schema.sql`  
**Preflight Script:** `supabase/migrations/000_preflight_check.sql` (read-only)

## Database & RLS Protections (Hardened in `001_repairloop_schema.sql`)

1. **Transactional, Non-Destructive Migration:** Wrapped in `BEGIN; ... COMMIT;`. Preserves all existing rows (including 2 verified legacy `items` rows with `NULL owner_id`) and never drops tables or resets data.
2. **Eliminated Recursive / Circular RLS Policies:**
   - Replaced self-referencing `conversation_participants` SELECT query with `public.is_conversation_participant(conversation_id)`.
   - Broke the `repair_requests` ↔ `estimates` circular policy dependency using `public.has_estimate_on_request(id)` and `public.is_request_owner(request_id)`.
   - Consolidated item/image visibility into `public.can_view_item(item_id)` and Storage reads into `public.can_read_storage_object(name)`.
3. **Role Escalation Prevention:**
   - `profiles` SELECT policy restricted strictly to `auth.uid() = id` (customers never read repairer `email`/`phone` via direct PostgREST queries; public workshop discovery goes through the Express backend without `email`/`phone`).
   - `profiles_insert_self` restricts direct client inserts to `role IN ('owner', 'customer')` with `rating = 0`. Repairer accounts are provisioned server-side by the `on_auth_user_created` Auth trigger.
   - Column-level grants revoke direct client `UPDATE` on `id`, `role`, `rating`, `email`, and `created_at`; `trg_protect_profile_columns` provides a second line of defense.
4. **Repairer Rating & Stats Protection:**
   - Only verified `repairer` accounts (`public.is_repairer()`) can insert/update their `repairer_profiles` row.
   - Column-level grants + `trg_protect_repairer_stats` block direct client modification of `avg_rating`, `review_count`, and `completed_jobs_count`.
   - Maintained exclusively by `recalculate_repairer_rating()` and `recalculate_repairer_completed_jobs()` triggers.
5. **Repair Lifecycle & Quotation Validity:**
   - Direct client mutations are blocked on `repair_jobs`, `repair_status_history`, and `payments` (`REVOKE ALL` + SELECT-only policies).
   - `trg_protect_item_columns`, `trg_protect_request_columns`, and `trg_validate_estimate_integrity` prevent ownership/relationship tampering, self-quoting, direct status jumps, and expired `valid_until` dates.
   - `public.accept_estimate` verifies `service_role` caller, locks `repair_requests` (`FOR UPDATE`), prevents self-acceptance, enforces `valid_until >= CURRENT_DATE`, and prevents double-assignment.
   - `trg_validate_review_insert` verifies `reviews` reference a real `completed` job whose `request_id`, `owner_id`, and `repairer_id` match exactly.
6. **`SECURITY DEFINER` Function Hardening:**
   - Every `SECURITY DEFINER` function uses `SET search_path = ''` with fully qualified `public.*` / `auth.*` / `storage.*` references.
   - Every function explicitly runs `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon`.
   - Trigger functions also revoke `authenticated`.
   - `public.accept_estimate(UUID, UUID, UUID)` grants `EXECUTE` **exclusively** to `service_role`.
   - Backend passes `req.user.id` (from verified JWT) — never client-supplied user IDs.
7. **Least-Privilege Read-State Updates:**
   - `notifications`: column-level `GRANT UPDATE (is_read)` + `trg_protect_notification_update`.
   - `conversation_participants`: column-level `GRANT UPDATE (last_read_at)` + `trg_protect_conv_participant_update`.
8. **Private Storage (`repair-images`):**
   - Flips `repair-images` bucket to `public = FALSE`, enforces 5 MB size limit and `image/jpeg`, `image/png`, `image/webp`, `image/gif` MIME allowlist.
   - Drops `repair_images_public_read` and replaces it with `repair_images_authorized_read` backed by `public.can_read_storage_object(name)`.
   - Preserves all 4 existing uploaded objects (`<uuid>/<uuid>.<ext>`).
   - Backend `server/src/services/storageService.js` parses both new storage paths and legacy `/storage/v1/object/public/repair-images/...` URLs, validates ownership on attach (`isOwnedStoragePath`), blocks path traversal (`..`), and issues short-lived signed URLs (`createSignedUrl`, 1 hr).
9. **Approximate Location Privacy:**
   - Public `GET /api/repairers` rounds workshop coordinates to 2 decimals (~1.1 km neighborhood precision) and never exposes `email` or `phone`.

## Mocked vs. Live Security Testing

- **Executed (Mocked / Static):** `server/src/tests/api.test.js` + `server/src/tests/security.test.js` (**25/25 passed**), `src/test/components.test.jsx` (**8/8 passed**), `npm run lint` (**0 errors**), `npm run build` (**succeeded**).
  - Covers static SQL audit of `001_repairloop_schema.sql`, storage path traversal & ownership checks, cross-account item access, role/rating stripping, unauthorized image attach, expired/unauthorized/concurrent quotation acceptance, and unauthorized message access.
- **Not Yet Executed Against Live PostgreSQL:** RLS recursion freedom, `BEFORE UPDATE` triggers, column-level `REVOKE`/`GRANT` enforcement, private Storage signed URL delivery, and real PostgreSQL `FOR UPDATE` locking must be verified live in Supabase **after** running `000_preflight_check.sql` and `001_repairloop_schema.sql`.
