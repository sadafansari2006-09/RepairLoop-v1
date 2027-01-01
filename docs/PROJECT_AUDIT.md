# RepairLoop — Initial Codebase Audit

**Date:** 2027-01-01  
**Branch:** `feat/full-stack-completion` (branched from `main` at `a86ef2f`)  
**Existing uncommitted changes preserved:** `README.md` (minor unstaged edits kept intact)

## 1. Repository Structure

```text
repairloop/
├── public/                 # Static assets (favicon.svg, icons.svg)
├── server/                 # Node.js / Express 5 backend (CommonJS)
│   ├── .env                # Local env vars (SUPABASE_URL, SUPABASE_SECRET_KEY, PORT) — excluded from Git
│   ├── .gitignore
│   ├── package.json
│   └── server.js           # Single-file Express API (718 lines)
├── src/                    # React 19 / Vite 8 frontend (ESM)
│   ├── assets/images/      # Local stock images (hero, laptop, bicycle, camera, workshop)
│   ├── components/         # Button, Footer, ItemCard, Navbar, Photo, Sidebar, StatusBadge
│   ├── context/            # AppContext.jsx (legacy mock-data + localStorage state)
│   ├── data/               # mockData.js (sample items/requests/repairers)
│   ├── layouts/            # AuthLayout, DashboardLayout, MainLayout
│   ├── lib/                # supabase.js (hardcoded URL + publishable key)
│   ├── pages/              # 20 page components (public, auth, customer, repairer)
│   ├── App.css             # Custom design system CSS (1409 lines)
│   ├── App.jsx             # React Router v7 routes
│   ├── index.css           # Global CSS tokens & reset
│   └── main.jsx            # Entry point (loads Bootstrap Icons)
├── eslint.config.js
├── index.html
├── package.json
├── README.md
└── vite.config.js
```

### Stack Verification (Preserved)
- **Frontend:** React 19.2.8, Vite 8.3.0, React Router DOM 7.18.4, Bootstrap 5.3.8, Bootstrap Icons 1.13.1, custom CSS design tokens (`--cream`, `--linen`, `--bark`, `--clay`, `--forest`, `--sage`, `--denim`). *Note: the codebase uses Bootstrap 5 + custom CSS, not Tailwind CSS. Preserved as-is per non-destructive policy.*
- **Backend:** Node.js v24.14.0, Express 5.2.1 (CommonJS), `@supabase/supabase-js` 2.117.2, `cors`, `dotenv`.
- **Database & Services:** Supabase PostgreSQL, Supabase Auth, Supabase Storage (`repair-images` public bucket).
- **Local Tooling:** Node v24.14.0, npm 11.9.0. Docker is **not installed** in this environment.

## 2. Live Supabase Schema Verification

Read-only metadata inspection confirmed the following existing tables and bucket:

| Entity | Status | Rows | Existing Columns |
| --- | --- | --- | --- |
| `profiles` | Exists | 3 | `id` (uuid), `name`, `email`, `role` (`owner`/`repairer`), `phone`, `location`, `shop_name`, `specialty`, `member_since`, `avatar_url`, `rating` |
| `items` | Exists | 9 | `id` (uuid), `owner_id` (uuid, nullable in sample row), `item_name`, `category`, `description`, `image_url`, `status` (`open`) |
| `repair_requests` | Exists | 6 | `id` (uuid), `item_id` (uuid), `owner_id` (uuid), `status` (`open`/`in_progress`/`completed`), `created_at` |
| `estimates` | Exists | 4 | `id` (uuid), `request_id` (uuid), `repairer_id` (uuid), `amount` (numeric), `message`, `status` (`accepted`/`rejected`), `created_at` |
| `repair_jobs` | Exists | 3 | `id` (uuid), `request_id` (uuid), `repairer_id` (uuid), `owner_id` (uuid), `status` (`assigned`/`completed`), `notes`, `created_at` |
| `repair-images` (bucket) | Exists | — | Public storage bucket |
| `repairer_profiles` | Missing | — | Will add via SQL migration |
| `item_images` | Missing | — | Will add via SQL migration |
| `repair_status_history` | Missing | — | Will add via SQL migration |
| `conversations` / `conversation_participants` / `messages` | Missing | — | Will add via SQL migration |
| `notifications` | Missing | — | Will add via SQL migration |
| `payments` | Missing | — | Will add via SQL migration |
| `reviews` | Missing | — | Will add via SQL migration |

## 3. Existing Feature Classification

| Feature | Classification | Notes |
| --- | --- | --- |
| Public Landing (`Home.jsx`), `About.jsx`, `HowItWorks.jsx`, `RepairCategory.jsx` | Working | Clean design; `Home.jsx` has hardcoded sample testimonials labeled as sample text; needs explicit repairer CTA and links to Terms/Privacy. |
| Auth: Login & Register | Partially implemented | Supabase Auth works, but `Register.jsx` ignores email-confirmation flow and inserts profile directly; no Forgot/Reset password; no route protection; `AppContext.jsx` stores fake `rl_role` in `localStorage` and holds unused mock data. |
| Route Protection & RBAC | Broken | `DashboardLayout` accepts `role` prop from `App.jsx` with **zero auth/session/role check**. Any unauthenticated user can navigate to `/dashboard` or `/repairer/dashboard` directly. |
| Customer Dashboard (`Dashboard.jsx`) | Working | Reads real data from Supabase (`profiles`, `items`, `repair_requests`, `estimates`). Missing pending quotations breakdown, notifications, recent activity, empty/skeleton polish. |
| My Items & Create Item | Partially implemented | Single-image upload to `repair-images` works (50 MB limit is overly permissive). Missing: multi-image upload, image removal, edit item, delete item (with active-job guard), search/filter, brand, damage details, estimated replacement value. |
| Item Details (`ItemDetails.jsx`) | Partially implemented | Displays item and allows creating a repair request; uses `.maybeSingle()` on `repair_requests` (breaks if multiple requests exist for one item); no edit/delete actions. |
| Repair Requests & Request Details | Partially implemented | Lists requests and lets owner accept an estimate. Missing: repairer name/profile info on estimates, side-by-side comparison, turnaround days column, cancel request, preferred budget/date/location, visual timeline from `repair_status_history`. |
| Repairer Dashboard, Available Requests, My Jobs, Job Details | Partially implemented | Works against Supabase & Express. Missing: average rating (shows `—`), search/filter/expertise filter, duplicate estimate prevention, structured turnaround/validity/breakdown, status notes input, earnings analytics. |
| Repairer Profile (`RepairerProfile.jsx`) | Partially implemented | Read-only view; "Change photo" button is disabled; no edit profile form; no public view for customers. |
| Customer Profile (`Profile.jsx`) | Partially implemented | Photo upload works (50 MB limit too high); cannot edit name/phone/location. ESLint `react-hooks/immutability` error on `loadProfile` declared after `useEffect`. |
| Backend Endpoints (`server/server.js`) | Partially implemented | Has `GET /api/health`, `GET /api/test-supabase`, `POST /api/items`, `POST /api/repair-requests`, `POST /api/estimates`, `POST /api/repair-jobs`, `GET /api/repairer/jobs`, `GET /api/repairer/jobs/:id`, `PATCH /api/repairer/jobs/:id/status`. All in one file; no role checks, no validation, non-atomic job creation, no status-transition validation. |
| Real-time Chat | Not implemented | Requires new tables + Supabase Realtime + UI. |
| Notifications | Not implemented | Requires new table + backend triggers/inserts + UI bell/dropdown/page. |
| Location & Map Discovery | Not implemented | Needs Leaflet + OpenStreetMap + Haversine distance filtering. |
| Payments (Razorpay Test Mode) | Not implemented | Requires `payments` table, backend order/verify endpoints, and Razorpay test credentials. |
| Ratings & Reviews | Not implemented | Requires `reviews` table, API endpoints, and UI. |
| Sustainability Analytics | Not implemented | Requires Recharts + real data queries + documented estimation methodology. |
| AI Repair Assistant (Optional) | Not implemented | Requires `AI_API_KEY` (external config). Will implement gracefully if feasible. |
| Tests, Docker, CI/CD, Docs | Not implemented | `server/package.json` has placeholder test script; no Dockerfile, no GitHub Actions, no `vercel.json`, no `.env.example`. |

## 4. Security Findings

1. **Critical — Missing Frontend Route Guards:** Protected routes render without verifying Supabase session or role.
2. **High — Missing Backend Role Authorization:**
   - `POST /api/estimates` allows any authenticated user (even an `owner` or the request owner themselves!) to submit an estimate on any request.
   - `POST /api/estimates` does not prevent duplicate pending estimates from the same repairer.
   - `POST /api/repair-jobs` is **non-atomic** (insert job -> update accepted -> update rejected -> update request status as separate calls with no rollback or transaction, allowing race conditions / double acceptance).
   - `PATCH /api/repairer/jobs/:id/status` allows arbitrary status jumps (e.g., `completed` -> `assigned`).
3. **High — Unrestricted CORS & Missing Security Hardening:** `app.use(cors())` allows all origins; no `helmet`, no rate limiting, no request validation, raw `error.message` leaked in 500 responses.
4. **High — Overly Permissive Upload Validation:** Both `CreateItem.jsx` and `Profile.jsx` accept any `image/*` up to 50 MB without extension allowlist or content validation.
5. **Medium — Hardcoded Backend & Supabase URLs:** Frontend pages hardcode `https://repairloop-v1.onrender.com` and `src/lib/supabase.js` hardcodes the Supabase URL & publishable key instead of using `VITE_*` environment variables.
6. **Medium — `GET /api/test-supabase` exposes `profiles` row** (`select('*')` without auth). Should return minimal health info only without leaking user PII.
7. **Low — `server/.env` uses `SUPABASE_SECRET_KEY`** instead of standard `SUPABASE_SERVICE_ROLE_KEY` (backend will support `SUPABASE_SERVICE_ROLE_KEY || SUPABASE_SECRET_KEY` for full backward compatibility).
8. **Note — RLS Policies:** Live RLS policies cannot be inspected through the PostgREST REST client; comprehensive, least-privilege RLS policies are included in the version-controlled SQL migration (`supabase/migrations/001_repairloop_schema.sql`).

## 5. Build, Lint & Test Baseline

- **`npm run build`:** Passed (`dist/` built in 964ms; bundle warning: `index-*.js` is 546 kB > 500 kB due to single chunk).
- **`npm run lint`:** 9 errors (7 `no-undef` errors in `server/server.js` because ESLint scans `server/` with browser globals; 1 `react-refresh/only-export-components` in `AppContext.jsx`; 1 `react-hooks/immutability` in `Profile.jsx`).
- **Tests:** None present.

## 6. External Configuration Dependencies

- **Supabase SQL DDL Execution:** Direct PostgreSQL URL / Supabase CLI is not configured in this workspace. SQL migrations will be written to `supabase/migrations/` with exact instructions to apply via Supabase SQL Editor.
- **Razorpay Test Credentials:** `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` (and `VITE_RAZORPAY_KEY_ID`) are not configured. Integration will be implemented with honest configuration checks.
- **AI Provider API Key (Optional):** `AI_API_KEY` is not configured. Optional assistant endpoint will handle missing credentials gracefully.
- **Docker Daemon:** Docker is not installed locally; `Dockerfile`, `.dockerignore`, and `docker-compose.yml` will be authored following production best practices and noted as unbuilt locally.
- **Remote Hosting / Secrets:** Vercel / Render / GitHub Actions secrets are external and will not be modified without authorization.
