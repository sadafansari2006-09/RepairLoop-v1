# RepairLoop — Implementation Plan

This plan extends the existing RepairLoop codebase in small, verified milestones without rebuilding or breaking working features.

## Milestones

| Milestone | Scope | Status |
| --- | --- | --- |
| **M1** | Codebase audit, live Supabase schema metadata check, git branch `feat/full-stack-completion`, audit & plan docs | Completed |
| **M2** | Database migrations (`supabase/migrations/001_repairloop_schema.sql`), safe demo seed (`supabase/seed.sql`), ER diagram & `docs/DATABASE.md` | Pending |
| **M3** | Phase 1 verification & fixes: real Supabase auth context + protected routes + role guards, Forgot/Reset password, Privacy/Terms/404 pages, mobile sidebar drawer, ESLint clean, centralized `src/lib/api.js` & `src/lib/supabase.js`, `.env.example` files | Pending |
| **M4** | Modular Express backend (`server/src/`): security middleware (`helmet`, CORS allowlist, `express-rate-limit`), `zod` validation, auth/role middleware, error handler, structured logger, health check, all REST APIs (profiles, items, repair requests, repairers, estimates/quotations with atomic acceptance, jobs with state machine + history, conversations/messages, notifications, Razorpay test payments, reviews, analytics/sustainability, optional AI assistant) | Pending |
| **M5** | Phase 2 frontend marketplace: Item CRUD (multi-image upload/preview/remove, edit, delete guard, search/filter), Repair Requests (create with budget/date/location, cancel, filter), Repairer profiles & editing (no fake verified badge), Quotations comparison + acceptance, Repair lifecycle timeline + customer confirm completion, dynamic Customer & Repairer dashboards with empty/loading states & toast notifications | Pending |
| **M6** | Phase 3 advanced features: Real-time Chat (Supabase Realtime), In-app Notifications (bell, dropdown, page), Leaflet + OpenStreetMap Discovery (Haversine distance, manual location fallback), Razorpay Test-Mode Payments + Payment History, Ratings & Reviews, Sustainability Impact Dashboard (Recharts, documented methodology), Optional AI Repair Assistant (graceful missing-key handling) | Pending |
| **M7** | Phase 4 production readiness: Backend tests (`node --test` + `supertest`), Frontend tests (`vitest` + Testing Library), `server/Dockerfile`, `.dockerignore`, `docker-compose.yml`, `.github/workflows/ci.yml`, `vercel.json`, complete documentation (`ARCHITECTURE.md`, `API.md`, `DEPLOYMENT.md`, `TESTING.md`, `SECURITY.md`, updated `README.md`), final lint/build/test verification | Pending |

## Compatibility Strategy

- **Preserve existing tables:** Extend `profiles`, `items`, `repair_requests`, `estimates`, and `repair_jobs` using `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` instead of dropping or duplicating tables (e.g., extend `estimates` instead of creating a duplicate `quotations` table; expose clean API aliases where helpful).
- **Preserve existing status conventions:** Existing rows use lowercase values (`open`, `assigned`, `in_progress`, `completed`, `accepted`, `rejected`). New lifecycle states will follow the exact same lowercase convention (`draft`, `open`, `quoted`, `assigned`, `in_progress`, `ready_for_delivery`, `completed`, `cancelled`).
- **Preserve existing styling stack:** Continue using Bootstrap 5 + Bootstrap Icons + custom CSS tokens in `src/index.css` and `src/App.css`. Do not rewrite to Tailwind CSS.
- **Backward-compatible env vars:** Backend accepts `SUPABASE_SERVICE_ROLE_KEY || SUPABASE_SECRET_KEY`. Frontend reads `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_API_BASE_URL`, `VITE_RAZORPAY_KEY_ID`.
