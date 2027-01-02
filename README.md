# RepairLoop

**Repair More. Replace Less.**

RepairLoop is a full-stack local repair marketplace connecting item owners with skilled repair professionals. It replaces the friction of searching for trustworthy technicians and tracking informal repairs with a transparent, role-based workflow from damage reporting and quotation comparison to real-time chat, repair tracking, reviews, and sustainability insights.

## Live Deployment

- **Frontend (Render Static Site):** [https://repairloop-frontend.onrender.com](https://repairloop-frontend.onrender.com)
- **Backend API (Render Web Service):** [https://repairloop-v1.onrender.com](https://repairloop-v1.onrender.com)
- **Health Check:** [https://repairloop-v1.onrender.com/api/health](https://repairloop-v1.onrender.com/api/health)
- **Database Connectivity Check:** [https://repairloop-v1.onrender.com/api/test-supabase](https://repairloop-v1.onrender.com/api/test-supabase)

> **Payment Disclaimer — Test Mode Only:** Razorpay integration runs strictly in **TEST MODE** (`rzp_test_*` keys only; live keys are blocked in both backend code and database constraints). No real money is charged, and this deployment is **not** intended for real-money transactions.

---

## Problem Statement

Repairing electronics, appliances, bicycles, cameras, furniture, and clothing is often harder than replacing them. Item owners struggle to find nearby repairers, compare fair estimates, and track repair progress, while local repairers lack structured job requests and customer communication tools. RepairLoop provides a unified platform that encourages circular consumption and reduces avoidable waste.

---

## Workflows

### Customer (Item Owner) Workflow
1. Register or log in via Supabase Auth (with password reset support).
2. Add broken items with category, brand, description, optional estimated replacement value/weight, and up to multiple photos uploaded to private Supabase Storage.
3. Publish a repair request with budget, preferred date, and optional approximate location.
4. Discover nearby repairers via interactive map/list search (Leaflet + OpenStreetMap + Haversine distance).
5. Compare incoming quotations (price, parts/labor breakdown, turnaround days, expiry date) and accept or decline.
6. Communicate in real time with the assigned repairer, receive status notifications, and track the repair timeline.
7. Optionally complete **test-mode** Razorpay checkout, confirm job completion, leave a rating/review, and view spending & estimated sustainability impact.

### Repairer Workflow
1. Register as a repairer and configure business profile, service categories, specializations, location/coordinates, service radius, and availability.
2. Browse open repair requests matching service scope.
3. Submit quotations with price, parts/labor breakdown, turnaround estimate, notes, and validity date (duplicate active quotes and self-quotes are blocked).
4. Manage assigned repair jobs through a strict state machine: `assigned` → `in_progress` → `ready_for_delivery` → `completed`.
5. Chat with customers in real time, receive notifications, and track completed jobs, earnings, and reviews.

---

## Features

- **Authentication & Role-Based Access:** Supabase Auth with JWT verification, owner/repairer role separation, protected frontend routes, and password reset flow.
- **Item & Photo Management:** Full CRUD for items with private Supabase Storage uploads (5 MB limit; JPG, PNG, WebP, GIF) and short-lived signed URLs.
- **Repair Requests & Quotations:** Request lifecycle management, cancellation guards, quotation comparison, expiry validation, and atomic estimate acceptance (`accept_estimate` RPC with guarded fallback).
- **Repair Job Tracking:** Enforced status transition state machine with persistent `repair_status_history` timeline.
- **Real-Time Messaging & Notifications:** Two-pane chat and notification bell powered by Supabase Realtime.
- **Repairer Discovery:** Interactive Leaflet + OpenStreetMap map with Haversine distance filtering, rounded public coordinates (~1.1 km privacy rounding), and manual location fallback.
- **Payments (Razorpay TEST MODE ONLY):** Server-derived amounts, `rzp_test_*` enforcement, HMAC-SHA256 signature verification (`crypto.timingSafeEqual`), idempotency keys, atomic DB reservation before creating external orders, and transaction history.
- **Ratings & Reviews:** Post-completion 1–5 star reviews with DB-enforced single review per job and no self-reviews.
- **Sustainability Analytics:** Recharts dashboard computed strictly from real completed repair records with transparent methodology disclosure (explicit vs. category-reference weight estimates; no fabricated CO₂ claims).
- **Optional AI Repair Assistant:** Backend-proxied preliminary triage via Google Gemini API (`503 CONFIG_MISSING` gracefully returned when `AI_API_KEY` is unset).

---

## Technology Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, Vite 8, React Router 7, Bootstrap 5, Bootstrap Icons, Leaflet, Recharts |
| **Backend** | Node.js 22, Express 5, Helmet, CORS, `express-rate-limit`, Zod, Razorpay SDK |
| **Database & Platform** | Supabase PostgreSQL, Supabase Auth, Supabase Storage (private bucket), Supabase Realtime |
| **Testing & CI** | Vitest + Testing Library (`happy-dom`), Node built-in test runner + Supertest, ESLint, GitHub Actions |
| **Deployment** | Render (Static Site + Web Service), Docker (`server/Dockerfile`) |

---

## System Architecture

```mermaid
flowchart TB
    Browser["Browser / React 19 SPA (Render Static Site)"]
    API["Express 5 REST API (Render Web Service)"]
    SupaAuth["Supabase Auth (JWT)"]
    SupaDB["Supabase PostgreSQL (RLS + Triggers + RPC)"]
    SupaStorage["Supabase Storage (Private: repair-images)"]
    SupaRT["Supabase Realtime (messages, notifications)"]
    RZP["Razorpay API (TEST MODE ONLY)"]
    Gemini["Google Gemini API (Optional AI Triage)"]

    Browser -->|"HTTPS + Bearer JWT"| API
    Browser -->|"Auth session / password reset"| SupaAuth
    Browser -->|"Signed uploads & downloads"| SupaStorage
    Browser -->|"WebSocket subscriptions"| SupaRT
    API -->|"Token verification & admin queries"| SupaAuth
    API -->|"Service-role DB access"| SupaDB
    API -->|"Signed URL generation"| SupaStorage
    API -->|"Test orders & HMAC verification"| RZP
    API -->|"Preliminary triage (optional)"| Gemini
```

---

## Database Architecture

The schema is managed via sequential, transactional SQL migrations in `supabase/migrations/`:

- **`001_repairloop_schema.sql`** — Core tables, RLS policies, column-protection & integrity triggers, atomic `accept_estimate` RPC, private `repair-images` storage policies, and Realtime publication:
  - Core entities: `profiles`, `repairer_profiles`, `items`, `item_images`, `repair_requests`, `estimates`, `repair_jobs`, `repair_status_history`
  - Collaboration & trust: `conversations`, `conversation_participants`, `messages`, `notifications`, `reviews`
  - Payments: `payments` (`is_test = TRUE` check constraint, unique `provider_order_id`, `provider_payment_id`, and `idempotency_key`)
  - Public privacy view: `public_repairer_profiles` (rounded coordinates)
- **`002_fix_registration_trigger.sql`** — Fixes `profiles.member_since` integer cast inside `handle_new_user()`.
- **`003_payment_duplicate_protection.sql`** *(executed & verified)* — Adds two partial `UNIQUE` indexes on `public.payments`:
  - `idx_payments_one_paid_per_job`: `UNIQUE (job_id) WHERE status = 'paid'`
  - `idx_payments_active_per_job`: `UNIQUE (job_id) WHERE status IN ('created', 'pending')`

All three migrations have been applied manually in Supabase and preflight checks returned zero issues.

---

## Local Installation

### Prerequisites
- Node.js 22+
- A Supabase project with migrations `001`–`003` applied

### 1. Clone the repository
```bash
git clone https://github.com/sadafansari2006-09/RepairLoop-v1.git
cd RepairLoop-v1
```

### 2. Frontend setup
```bash
npm install
cp .env.example .env.local
# Populate VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, VITE_API_BASE_URL
npm run dev
# Runs at http://localhost:5173
```

### 3. Backend setup
```bash
cd server
npm install
cp .env.example .env
# Populate SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY), FRONTEND_URL
npm run dev
# Runs at http://localhost:5000
```

### Optional Docker run (backend)
```bash
docker build -t repairloop-api ./server
docker run -p 5000:5000 --env-file ./server/.env repairloop-api
```

---

## Environment Variables

### Backend (`server/.env` / Render Web Service)
| Variable | Required | Description |
| --- | --- | --- |
| `SUPABASE_URL` | Yes | Supabase Project URL (`https://...`) |
| `SUPABASE_SERVICE_ROLE_KEY` or `SUPABASE_SECRET_KEY` | Yes *(either)* | Server-side privileged Supabase key (never expose to frontend) |
| `NODE_ENV` | Recommended | Set to `production` in deployment (enforces strict CORS, error redaction, and startup validation) |
| `FRONTEND_URL` | Recommended | Comma-separated allowed CORS origins (e.g., `https://repairloop-frontend.onrender.com`) |
| `PORT` | Optional | Defaults to `5000`; Render injects automatically |
| `RAZORPAY_KEY_ID` | Optional | Razorpay **test-mode** key ID (`rzp_test_*` only) |
| `RAZORPAY_KEY_SECRET` | Optional | Razorpay **test-mode** key secret |
| `AI_API_KEY` | Optional | Google Gemini API key for AI Repair Assistant |
| `AI_MODEL` | Optional | Defaults to `gemini-2.5-flash` |
| `SUPABASE_ANON_KEY` | Unused | Accepted in `.env.example` but not referenced by backend code |

### Frontend (`.env.local` / Render Static Site)
Production builds fail fast via `vite.config.js` (`src/lib/envValidation.js`) if required variables are missing, use `http://`, point to `localhost`, contain placeholder strings, pass `sb_secret_*` or legacy `service_role` JWT keys, or specify `rzp_live_*`.

| Variable | Required | Description |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | Yes | Supabase Project URL (`https://...`) |
| `VITE_SUPABASE_ANON_KEY` | Yes | Public Supabase anon/publishable key only |
| `VITE_API_BASE_URL` | Yes | Backend API URL (`https://repairloop-v1.onrender.com`) |
| `VITE_RAZORPAY_KEY_ID` | Unused | Public test `keyId` is delivered dynamically by backend payment endpoints |

> For full Render deployment notes (including SPA rewrite rule `/*` → `/index.html`), see [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

---

## Security Implementation

- **Zero secret fallbacks:** Frontend and backend reject missing, placeholder, and loopback production configuration at build/startup time.
- **Public key safety:** Frontend validator blocks `sb_secret_*` keys and legacy JWTs whose `role` claim is not `"anon"`.
- **Strict CORS allowlist:** Production excludes `localhost` defaults and returns `403 CORS_FORBIDDEN` for disallowed origins.
- **HTTP hardening & validation:** Helmet headers, JSON body limit (`1mb`), `express-rate-limit` (global + stricter AI limiter), Zod schema validation, and redacted 5xx errors in production.
- **Authorization & storage isolation:** Bearer JWT verification, role checks, ownership checks on items/requests/conversations, private `repair-images` bucket with short-lived signed URLs, and path-traversal rejection.
- **Database defense in depth:** Row Level Security across tables, column-level `GRANT`/`REVOKE`, `SECURITY DEFINER` helpers with pinned `search_path = ''`, and integrity triggers preventing role escalation, rating tampering, and self-quoting.
- **Payment safety (test mode):** Server-derived amounts, `rzp_live_*` refusal, `crypto.timingSafeEqual` HMAC-SHA256 verification, atomic DB reservation before calling Razorpay orders API, conditional `verify` update to prevent duplicate notifications, and partial `UNIQUE` indexes.

---

## Testing Results

| Suite | Result | Scope |
| --- | --- | --- |
| `npm run lint` | **0 errors, 0 warnings** | ESLint static analysis |
| `npm test` (Vitest) | **16/16 passed** | Frontend components, route guards, env validation (unit / mocked) |
| `cd server && npm test` (Node test runner) | **46/46 passed** | API auth, validation, RBAC, storage security, CORS, env validation, Razorpay duplicate/race/verify guards, static SQL checks (mocked Supabase & Razorpay) |
| `npm run build` | **Passed** | Vite production build with strict build-time env validation |
| Supabase Migrations `001`–`003` | **Applied & verified** | Executed manually in Supabase SQL Editor; preflight checks returned zero issues |

*Note: Automated backend/frontend suites use mocked Supabase and Razorpay clients. End-to-end live Razorpay webhook/settlement testing is intentionally out of scope for this test-mode portfolio release.*

---

## Known Limitations

- **Razorpay TEST MODE only:** Live payments (`rzp_live_*`) are explicitly blocked in both backend code and database constraints. This project is not intended for real-money transactions.
- **No Razorpay webhooks or reconciliation job:** There is no webhook handler (`payment.captured` / `order.paid`) or automated polling endpoint. If a user's browser closes after Razorpay captures payment but before `POST /api/payments/verify` runs, the `payments` row remains `'created'` until reconciled manually using the Razorpay order notes (`paymentId`, `jobId`, `requestId`).
- **Prior cancelled orders cannot be voided on Razorpay:** Marking a payment `cancelled` updates PostgreSQL only; Razorpay's standard Orders API does not void an already-created order. Retrying creates a new order, so duplicate external charges remain theoretically possible if an old checkout tab pays a previously cancelled order. (`idx_payments_one_paid_per_job` prevents duplicate `paid` database rows, not duplicate external charges.)
- **Mid-flight crash reservation window:** If the server crashes between inserting the DB reservation (`status = 'created', provider_order_id = NULL`) and persisting the Razorpay `order.id`, that job remains blocked until the stale row is marked `'failed'` manually.
- **No live automated PostgreSQL integration suite in CI:** CI runs lint, mocked unit/API tests, production build verification, and Docker image build validation.
- **Render free-tier cold starts:** The backend service may take a brief moment to wake after inactivity.

---

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- [`docs/API.md`](docs/API.md)
- [`docs/DATABASE.md`](docs/DATABASE.md)
- [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)
- [`docs/SECURITY.md`](docs/SECURITY.md)
- [`docs/TESTING.md`](docs/TESTING.md)
- [`docs/PROGRESS.md`](docs/PROGRESS.md)

---

Built as a full-stack web development project to explore authentication, REST APIs, database integration, file storage, role-based workflows, and deployment.
