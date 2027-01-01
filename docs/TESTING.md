# RepairLoop — Testing Strategy & Results

## How to Run Automated Tests

```bash
# Backend unit & API security tests (Node built-in test runner + Supertest)
cd server && npm test

# Frontend component & helper tests (Vitest + React Testing Library)
npm test

# Linting & Production build
npm run lint
npm run build
```

## Coverage Summary

### Backend (`server/src/tests/api.test.js`)
- Role normalization (`owner`/`customer` vs `repairer`)
- Repair job state-machine transitions (blocks invalid jumps like `completed → assigned`)
- Haversine great-circle distance calculation (including `null` input edge case caught & fixed!)
- Razorpay HMAC-SHA256 signature verification (valid, tampered, wrong length)
- `GET /api/health` integration status & Helmet security headers
- `GET /api/test-supabase` does not leak PII
- `401 Unauthorized` on protected endpoints without Bearer JWT
- `403 Forbidden` when owner attempts repairer-only actions
- `400 Validation Error` on malformed item/quotation payloads
- `409 Conflict` preventing duplicate active quotations from same repairer
- `409 Conflict` blocking deletion of items with active repair jobs
- `503 CONFIG_MISSING` honest reporting when `AI_API_KEY` or Razorpay keys are absent
- `404 JSON` for unknown routes

### Frontend (`src/test/components.test.jsx`) — 8/8 passing (`vitest` + `happy-dom`)
- `StatusBadge` lifecycle & payment labels
- `Button` variants & disabled state
- `ConfirmModal` open/close dialog accessibility
- `validateImageFile` MIME allowlist & 5 MB limit
- `formatCurrency` INR formatting
- `ProtectedRoute` redirect when unauthenticated, redirect on role mismatch, & render when authorized

### Verified Results
- Backend (`cd server && npm test`): **14/14 passed** (Node test runner + Supertest)
- Frontend (`npm test`): **8/8 passed** (Vitest + React Testing Library + `happy-dom`)
- Lint (`npm run lint`): **0 errors, 0 warnings**
- Production build (`npm run build`): **Succeeded** (route-based code splitting enabled)

## Manual End-to-End Verification Checklist (After Applying Migration 001)
1. Register 1 customer account and 2 repairer accounts.
2. Customer creates a damaged item with multiple photos and publishes a repair request.
3. Both repairers browse Available Requests and submit competing quotations.
4. Customer compares quotations, accepts one (verify second becomes `rejected`, job becomes `assigned`, chat opens, notifications arrive).
5. Repairer progresses job: `in_progress` → `ready_for_delivery` → `completed`.
6. Exchange real-time chat messages between customer and repairer.
7. Customer confirms completion and submits a 1–5 star review; verify repairer's average rating updates.
8. Verify Sustainability Dashboard displays the completed repair with honest methodology notes.
9. Verify browser refresh preserves all state.
