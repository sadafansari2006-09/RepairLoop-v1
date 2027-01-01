# RepairLoop — Database Architecture

RepairLoop uses **Supabase PostgreSQL** with UUID primary keys, strict foreign-key referential integrity, least-privilege Row-Level Security (RLS) policies, indexes on hot query paths, and an atomic PL/pgSQL RPC function for quotation acceptance.

## Compatibility With Existing Schema

The initial RepairLoop database already contained 5 tables (`profiles`, `items`, `repair_requests`, `estimates`, `repair_jobs`) with existing rows. Migration [`001_repairloop_schema.sql`](../supabase/migrations/001_repairloop_schema.sql) **extends** those tables non-destructively using `ADD COLUMN IF NOT EXISTS` instead of dropping or duplicating them:

- `estimates` serves as the quotations table (extended with `estimated_days`, `parts_cost`, `labor_cost`, `notes`, `valid_until`, `updated_at`, and a partial unique index preventing duplicate pending quotations per `(request_id, repairer_id)`).
- Existing status values remain lowercase (`draft`, `open`, `quoted`, `assigned`, `in_progress`, `ready_for_delivery`, `completed`, `cancelled`).
- Existing profile roles remain `'owner'` (customer) and `'repairer'`.

## Entity-Relationship Diagram

```mermaid
erDiagram
    profiles ||--o| repairer_profiles : "has (repairer)"
    profiles ||--o{ items : "owns"
    items ||--o{ item_images : "has photos"
    items ||--o{ repair_requests : "requested via"
    profiles ||--o{ repair_requests : "submits"
    repair_requests ||--o{ estimates : "receives quotations"
    profiles ||--o{ estimates : "quotes (repairer)"
    repair_requests ||--o| repair_jobs : "assigned to"
    estimates ||--o| repair_jobs : "accepted for"
    repair_requests ||--o{ repair_status_history : "logs transitions"
    repair_jobs ||--o| conversations : "opens chat"
    conversations ||--o{ conversation_participants : "includes"
    profiles ||--o{ conversation_participants : "participates"
    conversations ||--o{ messages : "contains"
    profiles ||--o{ messages : "sends"
    profiles ||--o{ notifications : "receives"
    repair_jobs ||--o{ payments : "paid via (test mode)"
    repair_jobs ||--o| reviews : "reviewed once"
```

## Tables Summary

| Table | Purpose | Key Constraints |
| --- | --- | --- |
| `profiles` | Core account info for owners & repairers | PK `id` (UUID), `role IN ('owner','customer','repairer')` |
| `repairer_profiles` | Extended workshop profile, coordinates, radius, rating cache | PK/FK `id -> profiles(id)`, lat/lng bounds, `service_radius_km > 0` |
| `items` | Damaged items owned by customers | FK `owner_id`, non-negative `estimated_value` & `estimated_weight_kg` |
| `item_images` | Multiple photo references in Supabase Storage | FK `item_id -> items(id) ON DELETE CASCADE` |
| `repair_requests` | Published repair requests with budget/date/location | FK `item_id`, FK `owner_id`, indexed on `(status, created_at)` |
| `estimates` | Repairer quotations with turnaround & cost breakdown | Partial unique index `(request_id, repairer_id) WHERE status = 'pending'` |
| `repair_jobs` | Assigned repair job created atomically on acceptance | Unique `request_id`, FK `estimate_id`, FK `owner_id`, FK `repairer_id` |
| `repair_status_history` | Append-only audit log of lifecycle status changes | FK `request_id`, FK `job_id`, `changed_by` |
| `conversations` | Chat threads opened upon quotation acceptance | Unique `job_id` where not null |
| `conversation_participants` | Authorized users + `last_read_at` for unread counts | Composite PK `(conversation_id, user_id)` |
| `messages` | Real-time messages (published via `supabase_realtime`) | Body length 1..4000, RLS participant-only |
| `notifications` | In-app notification feed (published via `supabase_realtime`) | Partial index on unread notifications |
| `payments` | Razorpay **test-mode** payment orders & verifications | `is_test = TRUE`, unique `provider_order_id`, `provider_payment_id`, `idempotency_key` |
| `reviews` | Customer ratings (1–5) & comments after completion | Unique `job_id`, `customer_id <> repairer_id`, trigger updates `avg_rating` |

## Atomic Quotation Acceptance (`accept_estimate`)

The PL/pgSQL function `public.accept_estimate(p_request_id, p_estimate_id, p_owner_id)`:

1. Acquires a `FOR UPDATE` row lock on `repair_requests` to serialize concurrent requests.
2. Verifies ownership (`owner_id = p_owner_id`) and eligible status (`open` or `quoted`).
3. Locks and verifies the selected `estimates` row is `pending` and belongs to the request.
4. Inserts the `repair_jobs` record (unique index guarantees at most one job per request).
5. Marks the chosen estimate `accepted` and all other pending estimates `rejected` (notifying rejected repairers).
6. Transitions `repair_requests.status` and `items.status` to `assigned`.
7. Logs the transition in `repair_status_history`.
8. Creates a `conversations` thread with both participants.
9. Inserts an acceptance notification for the selected repairer.

All 9 steps succeed or roll back together in one PostgreSQL transaction.

## How to Apply Migrations

1. Open your Supabase project dashboard.
2. Navigate to **SQL Editor** → **New query**.
3. Copy the contents of `supabase/migrations/001_repairloop_schema.sql` and click **Run**.
4. Optionally run `supabase/seed.sql` to populate `repairer_profiles` and backfill `repair_status_history` for existing rows.
5. Verify in **Database → Replication** that `messages` and `notifications` are included in the `supabase_realtime` publication.
