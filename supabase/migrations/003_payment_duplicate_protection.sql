-- ============================================================================
-- RepairLoop Migration 003: Duplicate Payment Protection (NOT YET EXECUTED)
-- ----------------------------------------------------------------------------
-- Enforces at the database level:
--   1. At most ONE 'paid' payment row per repair job.
--   2. At most ONE active ('created'/'pending') payment row per repair job,
--      used as an atomic reservation lock BEFORE calling Razorpay orders API.
--
-- IMPORTANT LIMITATION:
--   Database indexes prevent duplicate internal rows and concurrent order
--   creation races. They do NOT void/cancel an earlier external Razorpay order
--   once created; duplicate external charges remain possible if a user still
--   pays a previously cancelled order outside the app's retry flow.
--
-- Run read-only preflight checks FIRST to confirm zero conflicts exist, then
-- execute this script manually in Supabase SQL Editor.
-- ============================================================================

BEGIN;

CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_one_paid_per_job
  ON public.payments (job_id)
  WHERE status = 'paid';

CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_active_per_job
  ON public.payments (job_id)
  WHERE status IN ('created', 'pending');

COMMIT;
