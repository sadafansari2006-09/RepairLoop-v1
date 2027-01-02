# RepairLoop — Deployment Guide

> **Note:** No production infrastructure was created, deployed, or modified automatically during development. No live SQL was executed automatically.

## Deployed Services (Render)
- **Backend (Render Web Service):** `https://repairloop-v1.onrender.com`
- **Frontend (Render Static Site):** `https://repairloop-frontend.onrender.com`

## 1. Apply Database Migrations (Supabase SQL Editor — manual)
1. Open your Supabase project → **SQL Editor**.
2. Run `supabase/migrations/001_repairloop_schema.sql` (if setting up fresh).
3. Run `supabase/migrations/002_fix_registration_trigger.sql` (incremental fix for `member_since` integer cast).
4. **Before enabling Razorpay checkout in production**, review and run `supabase/migrations/003_payment_duplicate_protection.sql` after confirming zero duplicate `paid` rows exist per `job_id`. *(Not yet executed.)*
5. Confirm in **Database → Replication** that `messages` and `notifications` are enabled for `supabase_realtime`.
6. Under **Authentication → URL Configuration**, set:
   - **Site URL:** `https://repairloop-frontend.onrender.com`
   - **Redirect URLs:** `https://repairloop-frontend.onrender.com/reset-password` (and any preview/custom origins)

## 2. Backend Deployment (Render Web Service / Docker)
Using **Render**:
- Root Directory: `server`
- Build Command: `npm ci`
- Start Command: `npm start` (runs `node server.js`, which boots `src/index.js`)
- Health Check Path: `/api/health` (secondary DB check: `/api/test-supabase`)

Using **Docker**:
```bash
docker build -t repairloop-api ./server
docker run -p 5000:5000 --env-file ./server/.env repairloop-api
```

### Backend Environment Variables
| Variable | Required? | Notes |
| --- | --- | --- |
| `SUPABASE_URL` | **Required** | Supabase Project URL (`https://...`); validated at startup in production |
| `SUPABASE_SERVICE_ROLE_KEY` or `SUPABASE_SECRET_KEY` | **Required** *(one of the two)* | Server-side only; never expose to frontend |
| `NODE_ENV` | **Recommended** | Set to `production` (gates `localhost` CORS defaults, error redaction, and strict startup env checks) |
| `FRONTEND_URL` | **Conditional / Recommended** | Comma-separated allowed frontend origins (e.g. `https://repairloop-frontend.onrender.com`); `localhost` entries are ignored when `NODE_ENV=production` |
| `PORT` | Optional on Render | Render injects `PORT` automatically (defaults to `5000` locally/Docker) |
| `RAZORPAY_KEY_ID` | Optional *(test mode only)* | Must start with `rzp_test_*`; `rzp_live_*` is rejected |
| `RAZORPAY_KEY_SECRET` | Optional *(test mode only)* | Paired with `RAZORPAY_KEY_ID` |
| `AI_API_KEY` | Optional | Google Gemini API key for `/api/ai/diagnose` (`503 CONFIG_MISSING` when unset) |
| `AI_MODEL` | Optional | Defaults to `gemini-2.5-flash` |
| `SUPABASE_ANON_KEY` | Optional / Unused | Parsed into `env.supabaseAnonKey` but not referenced elsewhere in `server/src/` |

## 3. Frontend Deployment (Render Static Site / Vercel)
- Build Command: `npm run build`
- Publish Directory: `dist`
- **SPA Rewrite Rule (Render Static Site):** `/*` → `/index.html` (Action: **Rewrite**) so direct route loads/refreshes do not return `404`.
  *(Vercel uses the pre-configured `vercel.json` rewrites and security headers.)*

### Frontend Environment Variables (Build-Time)
Production builds **fail fast** via `vite.config.js` (`src/lib/envValidation.js`) if any required variable is missing, uses `http://`, points to `localhost`/`127.0.0.1`, contains placeholder values (e.g. `your-project-ref.supabase.co`), passes an `sb_secret_` key to the browser, or sets an `rzp_live_` key.

| Variable | Required? | Notes |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | **Required** | Supabase Project URL (`https://...`) |
| `VITE_SUPABASE_ANON_KEY` | **Required** | Public Supabase anon/publishable key only |
| `VITE_API_BASE_URL` | **Required** | `https://repairloop-v1.onrender.com` (no silent production fallback) |
| `VITE_RAZORPAY_KEY_ID` | Optional / Unused | Frontend receives the test-mode public `keyId` dynamically from backend `/api/payments/orders` and `/api/payments/config` |

> Changing any `VITE_*` variable on Render requires rebuilding and redeploying the Static Site because Vite embeds them at build time.

## 4. CI/CD (GitHub Actions)
`.github/workflows/ci.yml` automatically runs on pushes and pull requests:
- Frontend: `npm ci`, `npm run lint`, `npm test`, `npm run build` (with synthetic non-placeholder `VITE_*` build-check values)
- Backend: `npm ci`, `npm test`, `docker build -t repairloop-api:ci ./server`

No production secrets are required for CI verification.
