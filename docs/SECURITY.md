# RepairLoop — Security Measures

## Implemented Protections
1. **Authentication & Session Verification:** Every protected API endpoint verifies the Supabase Bearer JWT via `supabase.auth.getUser(token)` and resolves the user's role from the database `profiles` table. Client-supplied user IDs are never trusted for ownership.
2. **Role-Based Authorization:** `requireRole("repairer")` blocks customers from accessing repairer job lists or submitting quotations. Frontend `ProtectedRoute` also enforces auth & role checks at the router layer.
3. **Atomic Quotation Acceptance:** `public.accept_estimate` uses `FOR UPDATE` row locking inside a PostgreSQL transaction to prevent race conditions and double-assignment.
4. **Least-Privilege RLS Policies:** Every table in `001_repairloop_schema.sql` enables Row-Level Security with owner/participant-scoped policies. Private tables (`payments`, `repair_jobs`, `repair_status_history`) cannot be directly mutated by clients.
5. **Upload Security:** Both frontend validation and Supabase Storage bucket policies restrict uploads to JPG/PNG/WebP/GIF images up to 5 MB and scope folders by `auth.uid()`.
6. **HTTP & API Hardening:** `helmet` security headers, explicit CORS origin allowlist, `express-rate-limit` (global + stricter AI limiter), `1mb` JSON payload cap, Zod schema validation on inputs, and sanitized error responses in production.
7. **Payment Integrity:** Razorpay integration strictly refuses `rzp_live_*` keys, derives amounts solely from database records (`repair_jobs.agreed_amount` / accepted `estimates.amount`), supports idempotency keys, and verifies signatures using HMAC-SHA256 + `crypto.timingSafeEqual`.
8. **Privacy:** Public repairer listings never expose email addresses or phone numbers. Customer exact addresses are never stored or broadcast publicly. `/api/test-supabase` no longer returns user rows.
9. **AI Safety:** API key stays server-side, rate-limited (15 req/hr), output clearly marked as non-guaranteed preliminary advice, prompts forbid hazardous repair instructions.

## Secrets Handling
- `.env` and `server/.env` are excluded via `.gitignore`.
- `server/.env.example` and `.env.example` contain placeholders only.
- Service-role keys, Razorpay secrets, and AI API keys are never bundled in frontend code.
