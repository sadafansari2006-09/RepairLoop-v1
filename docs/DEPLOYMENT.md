# RepairLoop — Deployment Guide

> **Note:** No production infrastructure was created or modified automatically during development. Follow the steps below to deploy safely.

## 1. Apply Database Migration (Supabase)
1. Open your Supabase project → **SQL Editor**.
2. Paste and run `supabase/migrations/001_repairloop_schema.sql`.
3. Optionally run `supabase/seed.sql` to create `repairer_profiles` rows and backfill `repair_status_history` for existing rows.
4. Confirm in **Database → Replication** that `messages` and `notifications` are enabled for `supabase_realtime`.

## 2. Deploy Backend (Render / Railway / Fly.io / Docker)
Using **Docker**:
```bash
docker build -t repairloop-api ./server
docker run -p 5000:5000 --env-file ./server/.env repairloop-api
```
Or with **Render** (existing setup):
- Root Directory: `server`
- Build Command: `npm ci`
- Start Command: `npm start` (runs `node server.js`, which boots `src/index.js`)
- Health Check Path: `/api/health`

Required backend environment variables:
- `PORT=5000`
- `NODE_ENV=production`
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY` (or existing `SUPABASE_SECRET_KEY`)
- `FRONTEND_URL` (comma-separated allowed origins, e.g. `https://your-app.vercel.app`)
- Optional test payments: `RAZORPAY_KEY_ID` (`rzp_test_*` ONLY), `RAZORPAY_KEY_SECRET`
- Optional AI assistant: `AI_API_KEY`, `AI_MODEL`

## 3. Deploy Frontend (Vercel)
`vercel.json` is pre-configured with SPA rewrites and security headers.
1. Import the GitHub repository into Vercel.
2. Build command: `npm run build`, Output directory: `dist`.
3. Set environment variables:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `VITE_API_BASE_URL` (your deployed backend URL)
   - Optional: `VITE_RAZORPAY_KEY_ID` (`rzp_test_*`)

## 4. CI/CD (GitHub Actions)
`.github/workflows/ci.yml` automatically runs on pushes and pull requests:
- Frontend: `npm ci`, `npm run lint`, `npm test`, `npm run build`
- Backend: `npm ci`, `npm test`, `docker build -t repairloop-api:ci ./server`

No deployment secrets are required for CI verification.
