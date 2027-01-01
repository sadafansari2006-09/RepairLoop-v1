-- ============================================================================
-- RepairLoop — Migration 001 (Security-Hardened):
-- Complete Marketplace Schema, Non-Recursive RLS, Column Guards, Atomic RPC & Private Storage
-- ============================================================================
-- SAFE & NON-DESTRUCTIVE:
--   * Wrapped in a single transaction (BEGIN ... COMMIT).
--   * Preserves all existing rows (including legacy items with NULL owner_id).
--   * Never drops existing tables or resets data.
--   * Run 000_preflight_check.sql first in Supabase Dashboard -> SQL Editor.
--   * Do NOT run automatically; review preflight output before executing.
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- 0. Generic updated_at trigger helper
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = pg_catalog.now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 1. Extend existing `profiles` table
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS bio TEXT,
  ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profiles_role_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_role_check CHECK (role IN ('owner', 'customer', 'repairer'));
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 2. Create `repairer_profiles` (normalized workshop details, 1:1 with profiles)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.repairer_profiles (
  id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  business_name TEXT,
  bio TEXT,
  specializations TEXT[] NOT NULL DEFAULT '{}',
  service_categories TEXT[] NOT NULL DEFAULT '{}',
  years_experience INTEGER NOT NULL DEFAULT 0 CHECK (years_experience >= 0 AND years_experience <= 80),
  service_location TEXT,
  latitude DOUBLE PRECISION CHECK (latitude IS NULL OR (latitude >= -90 AND latitude <= 90)),
  longitude DOUBLE PRECISION CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180)),
  service_radius_km INTEGER NOT NULL DEFAULT 15 CHECK (service_radius_km > 0 AND service_radius_km <= 500),
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  avg_rating NUMERIC(3,2) NOT NULL DEFAULT 0 CHECK (avg_rating >= 0 AND avg_rating <= 5),
  review_count INTEGER NOT NULL DEFAULT 0 CHECK (review_count >= 0),
  completed_jobs_count INTEGER NOT NULL DEFAULT 0 CHECK (completed_jobs_count >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_repairer_profiles_updated_at ON public.repairer_profiles;
CREATE TRIGGER trg_repairer_profiles_updated_at
  BEFORE UPDATE ON public.repairer_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX IF NOT EXISTS idx_repairer_profiles_categories
  ON public.repairer_profiles USING GIN (service_categories);
CREATE INDEX IF NOT EXISTS idx_repairer_profiles_available
  ON public.repairer_profiles (is_available, avg_rating DESC);

-- ----------------------------------------------------------------------------
-- 3. Extend existing `items` table (owner_id left nullable for legacy rows)
-- ----------------------------------------------------------------------------
ALTER TABLE public.items
  ADD COLUMN IF NOT EXISTS brand TEXT,
  ADD COLUMN IF NOT EXISTS damage_description TEXT,
  ADD COLUMN IF NOT EXISTS estimated_value NUMERIC(12,2) CHECK (estimated_value IS NULL OR estimated_value >= 0),
  ADD COLUMN IF NOT EXISTS estimated_weight_kg NUMERIC(8,2) CHECK (estimated_weight_kg IS NULL OR estimated_weight_kg >= 0),
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DROP TRIGGER IF EXISTS trg_items_updated_at ON public.items;
CREATE TRIGGER trg_items_updated_at
  BEFORE UPDATE ON public.items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX IF NOT EXISTS idx_items_owner_id ON public.items (owner_id);
CREATE INDEX IF NOT EXISTS idx_items_category_status ON public.items (category, status);

-- ----------------------------------------------------------------------------
-- 4. Create `item_images` (multi-photo support referencing private Storage paths)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.item_images (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id UUID NOT NULL REFERENCES public.items(id) ON DELETE CASCADE,
  storage_path TEXT NOT NULL,
  public_url TEXT NOT NULL, -- legacy column retained; stores storage_path for new private uploads
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_item_images_item_id ON public.item_images (item_id, sort_order);

-- ----------------------------------------------------------------------------
-- 5. Extend existing `repair_requests` table
-- ----------------------------------------------------------------------------
ALTER TABLE public.repair_requests
  ADD COLUMN IF NOT EXISTS requirements TEXT,
  ADD COLUMN IF NOT EXISTS preferred_budget NUMERIC(12,2) CHECK (preferred_budget IS NULL OR preferred_budget >= 0),
  ADD COLUMN IF NOT EXISTS preferred_date DATE,
  ADD COLUMN IF NOT EXISTS approximate_location TEXT,
  ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION CHECK (latitude IS NULL OR (latitude >= -90 AND latitude <= 90)),
  ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180)),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DROP TRIGGER IF EXISTS trg_repair_requests_updated_at ON public.repair_requests;
CREATE TRIGGER trg_repair_requests_updated_at
  BEFORE UPDATE ON public.repair_requests
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX IF NOT EXISTS idx_repair_requests_owner_id ON public.repair_requests (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_repair_requests_status ON public.repair_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_repair_requests_item_id ON public.repair_requests (item_id);

-- ----------------------------------------------------------------------------
-- 6. Extend existing `estimates` table (serves as Quotations)
-- ----------------------------------------------------------------------------
ALTER TABLE public.estimates
  ADD COLUMN IF NOT EXISTS estimated_days INTEGER CHECK (estimated_days IS NULL OR (estimated_days > 0 AND estimated_days <= 365)),
  ADD COLUMN IF NOT EXISTS parts_cost NUMERIC(12,2) CHECK (parts_cost IS NULL OR parts_cost >= 0),
  ADD COLUMN IF NOT EXISTS labor_cost NUMERIC(12,2) CHECK (labor_cost IS NULL OR labor_cost >= 0),
  ADD COLUMN IF NOT EXISTS notes TEXT,
  ADD COLUMN IF NOT EXISTS valid_until DATE,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DROP TRIGGER IF EXISTS trg_estimates_updated_at ON public.estimates;
CREATE TRIGGER trg_estimates_updated_at
  BEFORE UPDATE ON public.estimates
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Prevent duplicate active (pending) estimates per (request_id, repairer_id)
CREATE UNIQUE INDEX IF NOT EXISTS idx_estimates_unique_pending
  ON public.estimates (request_id, repairer_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_estimates_request_id ON public.estimates (request_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_estimates_repairer_id ON public.estimates (repairer_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 7. Extend existing `repair_jobs` table
-- ----------------------------------------------------------------------------
ALTER TABLE public.repair_jobs
  ADD COLUMN IF NOT EXISTS estimate_id UUID REFERENCES public.estimates(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS agreed_amount NUMERIC(12,2) CHECK (agreed_amount IS NULL OR agreed_amount >= 0),
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE UNIQUE INDEX IF NOT EXISTS idx_repair_jobs_unique_request
  ON public.repair_jobs (request_id);

DROP TRIGGER IF EXISTS trg_repair_jobs_updated_at ON public.repair_jobs;
CREATE TRIGGER trg_repair_jobs_updated_at
  BEFORE UPDATE ON public.repair_jobs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX IF NOT EXISTS idx_repair_jobs_repairer_id ON public.repair_jobs (repairer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_repair_jobs_owner_id ON public.repair_jobs (owner_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 8. Create `repair_status_history`
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.repair_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES public.repair_requests(id) ON DELETE CASCADE,
  job_id UUID REFERENCES public.repair_jobs(id) ON DELETE SET NULL,
  previous_status TEXT,
  new_status TEXT NOT NULL,
  changed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_status_history_request_id
  ON public.repair_status_history (request_id, created_at ASC);

-- ----------------------------------------------------------------------------
-- 9. Messaging: `conversations`, `conversation_participants`, `messages`
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID REFERENCES public.repair_requests(id) ON DELETE SET NULL,
  job_id UUID REFERENCES public.repair_jobs(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_unique_job
  ON public.conversations (job_id) WHERE job_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.conversation_participants (
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  last_read_at TIMESTAMPTZ,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (conversation_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_conv_participants_user
  ON public.conversation_participants (user_id);

CREATE TABLE IF NOT EXISTS public.messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (char_length(trim(body)) > 0 AND char_length(body) <= 4000),
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation_created
  ON public.messages (conversation_id, created_at ASC);

-- ----------------------------------------------------------------------------
-- 10. Create `notifications`
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_created
  ON public.notifications (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
  ON public.notifications (user_id) WHERE is_read = FALSE;

-- ----------------------------------------------------------------------------
-- 11. Create `payments` (Razorpay TEST MODE ONLY)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES public.repair_jobs(id) ON DELETE CASCADE,
  request_id UUID NOT NULL REFERENCES public.repair_requests(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  repairer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  provider TEXT NOT NULL DEFAULT 'razorpay_test',
  provider_order_id TEXT UNIQUE,
  provider_payment_id TEXT UNIQUE,
  provider_signature TEXT,
  idempotency_key TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'created'
    CHECK (status IN ('created', 'pending', 'paid', 'failed', 'cancelled', 'refunded')),
  is_test BOOLEAN NOT NULL DEFAULT TRUE CHECK (is_test = TRUE),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_payments_updated_at ON public.payments;
CREATE TRIGGER trg_payments_updated_at
  BEFORE UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX IF NOT EXISTS idx_payments_customer ON public.payments (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_repairer ON public.payments (repairer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_job ON public.payments (job_id);

-- ----------------------------------------------------------------------------
-- 12. Create `reviews`
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL UNIQUE REFERENCES public.repair_jobs(id) ON DELETE CASCADE,
  request_id UUID NOT NULL REFERENCES public.repair_requests(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  repairer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  category TEXT,
  rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
  comment TEXT CHECK (comment IS NULL OR char_length(comment) <= 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT reviews_no_self_review CHECK (customer_id <> repairer_id)
);

CREATE INDEX IF NOT EXISTS idx_reviews_repairer ON public.reviews (repairer_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 13. Column-Protection & Integrity Triggers (Defense in Depth)
-- ----------------------------------------------------------------------------
-- Note: Triggers check `current_setting('app.trusted_trigger', true)` (only set
-- inside trusted SECURITY DEFINER triggers) and `auth.role()` so direct JWT
-- client requests ('anon' / 'authenticated') can NEVER escalate roles, forge
-- ratings, change ownership, or jump repair statuses.

CREATE OR REPLACE FUNCTION public.is_owned_storage_ref(
  p_ref TEXT,
  p_owner_id UUID,
  p_allow_external_https BOOLEAN DEFAULT TRUE
)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_trimmed TEXT;
  v_path TEXT;
  v_parts TEXT[];
BEGIN
  IF p_ref IS NULL OR pg_catalog.btrim(p_ref) = '' THEN
    RETURN TRUE;
  END IF;
  IF p_owner_id IS NULL THEN
    RETURN FALSE;
  END IF;

  v_trimmed := pg_catalog.btrim(p_ref);

  -- Block path traversal and backslashes
  IF v_trimmed LIKE '%..%' OR pg_catalog.strpos(v_trimmed, pg_catalog.chr(92)) > 0 THEN
    RETURN FALSE;
  END IF;

  -- Reject query/fragment tricks on raw storage URLs
  IF v_trimmed ~* '/storage/v1/object/(public|sign|authenticated)/repair-images/' THEN
    v_path := pg_catalog.regexp_replace(
      v_trimmed,
      '^.*?/storage/v1/object/(public|sign|authenticated)/repair-images/([^?#]+).*$',
      '\2',
      'i'
    );
  ELSIF v_trimmed ~* '^https?://' THEN
    -- Reject references to any other Supabase Storage bucket/path
    IF v_trimmed ~* '/storage/v1/object/' THEN
      RETURN FALSE;
    END IF;
    RETURN p_allow_external_https AND v_trimmed ~* '^https://';
  ELSE
    v_path := v_trimmed;
  END IF;

  IF v_path IS NULL OR v_path = '' OR v_path LIKE '/%' THEN
    RETURN FALSE;
  END IF;

  v_parts := pg_catalog.string_to_array(v_path, '/');
  -- Valid owned paths: "<owner_uuid>/<file>" or "avatars/<owner_uuid>/<file>"
  IF pg_catalog.array_length(v_parts, 1) = 2 AND v_parts[1] = p_owner_id::text AND v_parts[2] <> '' THEN
    RETURN TRUE;
  END IF;
  IF pg_catalog.array_length(v_parts, 1) = 3
     AND v_parts[1] = 'avatars'
     AND v_parts[2] = p_owner_id::text
     AND v_parts[3] <> '' THEN
    RETURN TRUE;
  END IF;

  RETURN FALSE;
END;
$$;
REVOKE ALL ON FUNCTION public.is_owned_storage_ref(TEXT, UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_owned_storage_ref(TEXT, UUID, BOOLEAN) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.protect_profile_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_trusted BOOLEAN := COALESCE(pg_catalog.current_setting('app.trusted_trigger', true), '') = 'true';
BEGIN
  IF NOT v_trusted AND auth.role() IN ('anon', 'authenticated') THEN
    IF NEW.id IS DISTINCT FROM OLD.id THEN
      RAISE EXCEPTION 'Cannot modify profile id' USING ERRCODE = '42501';
    END IF;
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Cannot modify account role directly' USING ERRCODE = '42501';
    END IF;
    IF NEW.rating IS DISTINCT FROM OLD.rating THEN
      RAISE EXCEPTION 'Cannot modify rating directly' USING ERRCODE = '42501';
    END IF;
    IF NEW.email IS DISTINCT FROM OLD.email THEN
      RAISE EXCEPTION 'Cannot modify email directly via profiles' USING ERRCODE = '42501';
    END IF;
    IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Cannot modify created_at' USING ERRCODE = '42501';
    END IF;
    IF NEW.avatar_url IS DISTINCT FROM OLD.avatar_url
       AND NOT public.is_owned_storage_ref(NEW.avatar_url, NEW.id, FALSE) THEN
      RAISE EXCEPTION 'avatar_url must reference your own storage folder' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.protect_profile_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_protect_profile_columns ON public.profiles;
CREATE TRIGGER trg_protect_profile_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_columns();

CREATE OR REPLACE FUNCTION public.protect_repairer_stats()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_trusted BOOLEAN := COALESCE(pg_catalog.current_setting('app.trusted_trigger', true), '') = 'true';
BEGIN
  IF NOT v_trusted AND auth.role() IN ('anon', 'authenticated') THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.avg_rating <> 0 OR NEW.review_count <> 0 OR NEW.completed_jobs_count <> 0 THEN
        RAISE EXCEPTION 'Repairer statistics are system-controlled' USING ERRCODE = '42501';
      END IF;
    ELSIF TG_OP = 'UPDATE' THEN
      IF NEW.id IS DISTINCT FROM OLD.id THEN
        RAISE EXCEPTION 'Cannot modify repairer profile id' USING ERRCODE = '42501';
      END IF;
      IF NEW.avg_rating IS DISTINCT FROM OLD.avg_rating
         OR NEW.review_count IS DISTINCT FROM OLD.review_count
         OR NEW.completed_jobs_count IS DISTINCT FROM OLD.completed_jobs_count THEN
        RAISE EXCEPTION 'Repairer statistics cannot be modified directly' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.protect_repairer_stats() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_protect_repairer_stats ON public.repairer_profiles;
CREATE TRIGGER trg_protect_repairer_stats
  BEFORE INSERT OR UPDATE ON public.repairer_profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_repairer_stats();

CREATE OR REPLACE FUNCTION public.protect_item_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF auth.role() IN ('anon', 'authenticated') THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.image_url IS NOT NULL
         AND NOT public.is_owned_storage_ref(NEW.image_url, NEW.owner_id, FALSE) THEN
        RAISE EXCEPTION 'image_url must reference your own storage folder' USING ERRCODE = '42501';
      END IF;
    ELSIF TG_OP = 'UPDATE' THEN
      IF NEW.id IS DISTINCT FROM OLD.id OR NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
        RAISE EXCEPTION 'Cannot modify item ownership' USING ERRCODE = '42501';
      END IF;
      IF NEW.status IS DISTINCT FROM OLD.status THEN
        RAISE EXCEPTION 'Item status is managed by the repair workflow' USING ERRCODE = '42501';
      END IF;
      IF NEW.image_url IS DISTINCT FROM OLD.image_url
         AND NOT public.is_owned_storage_ref(NEW.image_url, NEW.owner_id, FALSE) THEN
        RAISE EXCEPTION 'image_url must reference your own storage folder' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.protect_item_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_protect_item_columns ON public.items;
CREATE TRIGGER trg_protect_item_columns
  BEFORE INSERT OR UPDATE ON public.items
  FOR EACH ROW EXECUTE FUNCTION public.protect_item_columns();

CREATE OR REPLACE FUNCTION public.protect_request_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF auth.role() IN ('anon', 'authenticated') THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.owner_id IS DISTINCT FROM OLD.owner_id
       OR NEW.item_id IS DISTINCT FROM OLD.item_id THEN
      RAISE EXCEPTION 'Cannot modify request relationships' USING ERRCODE = '42501';
    END IF;
    IF OLD.status NOT IN ('draft', 'open', 'quoted') THEN
      RAISE EXCEPTION 'Cannot modify request after assignment' USING ERRCODE = '22023';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status NOT IN ('draft', 'open', 'cancelled') THEN
      RAISE EXCEPTION 'Protected status transition requires backend workflow' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.protect_request_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_protect_request_columns ON public.repair_requests;
CREATE TRIGGER trg_protect_request_columns
  BEFORE UPDATE ON public.repair_requests
  FOR EACH ROW EXECUTE FUNCTION public.protect_request_columns();

CREATE OR REPLACE FUNCTION public.validate_estimate_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_req_owner UUID;
  v_req_status TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Lock request row FOR SHARE so quotation inserts serialize cleanly with
    -- accept_estimate() and cancellations (which hold FOR UPDATE).
    SELECT owner_id, status INTO v_req_owner, v_req_status
      FROM public.repair_requests
     WHERE id = NEW.request_id
     FOR SHARE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Repair request not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_req_owner = NEW.repairer_id THEN
      RAISE EXCEPTION 'Cannot submit quotation on your own request' USING ERRCODE = '42501';
    END IF;
    IF v_req_status NOT IN ('open', 'quoted') THEN
      RAISE EXCEPTION 'Request is no longer accepting quotations' USING ERRCODE = '22023';
    END IF;
    IF NEW.valid_until IS NOT NULL AND NEW.valid_until < CURRENT_DATE THEN
      RAISE EXCEPTION 'Quotation validity date must not be in the past' USING ERRCODE = '22023';
    END IF;
    IF auth.role() IN ('anon', 'authenticated') AND NEW.status <> 'pending' THEN
      RAISE EXCEPTION 'New quotations must start with pending status' USING ERRCODE = '42501';
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF auth.role() IN ('anon', 'authenticated') THEN
      IF NEW.id IS DISTINCT FROM OLD.id
         OR NEW.request_id IS DISTINCT FROM OLD.request_id
         OR NEW.repairer_id IS DISTINCT FROM OLD.repairer_id THEN
        RAISE EXCEPTION 'Cannot change quotation relationships' USING ERRCODE = '42501';
      END IF;
      IF NEW.status IS DISTINCT FROM OLD.status THEN
        RAISE EXCEPTION 'Cannot change quotation status directly' USING ERRCODE = '42501';
      END IF;
      IF OLD.status <> 'pending' THEN
        RAISE EXCEPTION 'Only pending quotations can be updated' USING ERRCODE = '22023';
      END IF;
      -- Lock request row FOR SHARE to prevent updating a quote after assignment
      SELECT status INTO v_req_status
        FROM public.repair_requests
       WHERE id = OLD.request_id
       FOR SHARE;
      IF v_req_status NOT IN ('open', 'quoted') THEN
        RAISE EXCEPTION 'Request is no longer accepting quotation updates' USING ERRCODE = '22023';
      END IF;
      IF NEW.valid_until IS NOT NULL AND NEW.valid_until < CURRENT_DATE THEN
        RAISE EXCEPTION 'Quotation validity date must not be in the past' USING ERRCODE = '22023';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.validate_estimate_integrity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_validate_estimate_integrity ON public.estimates;
CREATE TRIGGER trg_validate_estimate_integrity
  BEFORE INSERT OR UPDATE ON public.estimates
  FOR EACH ROW EXECUTE FUNCTION public.validate_estimate_integrity();

CREATE OR REPLACE FUNCTION public.validate_review_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_job public.repair_jobs;
BEGIN
  SELECT * INTO v_job FROM public.repair_jobs WHERE id = NEW.job_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Repair job not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_job.status <> 'completed' THEN
    RAISE EXCEPTION 'Only completed repairs can be reviewed' USING ERRCODE = '22023';
  END IF;
  IF NEW.request_id IS DISTINCT FROM v_job.request_id
     OR NEW.customer_id IS DISTINCT FROM v_job.owner_id
     OR NEW.repairer_id IS DISTINCT FROM v_job.repairer_id THEN
    RAISE EXCEPTION 'Review does not match the associated completed job' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.validate_review_insert() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_validate_review_insert ON public.reviews;
CREATE TRIGGER trg_validate_review_insert
  BEFORE INSERT ON public.reviews
  FOR EACH ROW EXECUTE FUNCTION public.validate_review_insert();

CREATE OR REPLACE FUNCTION public.protect_notification_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF auth.role() IN ('anon', 'authenticated') THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.type IS DISTINCT FROM OLD.type
       OR NEW.title IS DISTINCT FROM OLD.title
       OR NEW.body IS DISTINCT FROM OLD.body
       OR NEW.link IS DISTINCT FROM OLD.link
       OR NEW.metadata IS DISTINCT FROM OLD.metadata
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Only is_read can be updated on notifications' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.protect_notification_update() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_protect_notification_update ON public.notifications;
CREATE TRIGGER trg_protect_notification_update
  BEFORE UPDATE ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.protect_notification_update();

CREATE OR REPLACE FUNCTION public.protect_conv_participant_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF auth.role() IN ('anon', 'authenticated') THEN
    IF NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
       OR NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.joined_at IS DISTINCT FROM OLD.joined_at THEN
      RAISE EXCEPTION 'Only last_read_at can be updated on conversation_participants' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.protect_conv_participant_update() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_protect_conv_participant_update ON public.conversation_participants;
CREATE TRIGGER trg_protect_conv_participant_update
  BEFORE UPDATE ON public.conversation_participants
  FOR EACH ROW EXECUTE FUNCTION public.protect_conv_participant_update();

-- ----------------------------------------------------------------------------
-- 14. System-Maintained Repairer Aggregate Triggers
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.recalculate_repairer_rating()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_repairer_id UUID;
  v_avg NUMERIC(3,2);
  v_count INTEGER;
BEGIN
  v_repairer_id := COALESCE(NEW.repairer_id, OLD.repairer_id);

  SELECT COALESCE(ROUND(AVG(rating)::numeric, 2), 0), COUNT(*)::int
    INTO v_avg, v_count
    FROM public.reviews
   WHERE repairer_id = v_repairer_id;

  PERFORM pg_catalog.set_config('app.trusted_trigger', 'true', true);

  UPDATE public.profiles
     SET rating = v_avg
   WHERE id = v_repairer_id;

  INSERT INTO public.repairer_profiles (id, avg_rating, review_count)
  VALUES (v_repairer_id, v_avg, v_count)
  ON CONFLICT (id) DO UPDATE
    SET avg_rating = EXCLUDED.avg_rating,
        review_count = EXCLUDED.review_count;

  PERFORM pg_catalog.set_config('app.trusted_trigger', 'false', true);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.recalculate_repairer_rating() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_reviews_recalc_rating ON public.reviews;
CREATE TRIGGER trg_reviews_recalc_rating
  AFTER INSERT OR UPDATE OR DELETE ON public.reviews
  FOR EACH ROW EXECUTE FUNCTION public.recalculate_repairer_rating();

CREATE OR REPLACE FUNCTION public.recalculate_repairer_completed_jobs()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_repairer_id UUID;
  v_completed INTEGER;
BEGIN
  v_repairer_id := COALESCE(NEW.repairer_id, OLD.repairer_id);

  SELECT COUNT(*)::int
    INTO v_completed
    FROM public.repair_jobs
   WHERE repairer_id = v_repairer_id
     AND status = 'completed';

  PERFORM pg_catalog.set_config('app.trusted_trigger', 'true', true);

  INSERT INTO public.repairer_profiles (id, completed_jobs_count)
  VALUES (v_repairer_id, v_completed)
  ON CONFLICT (id) DO UPDATE
    SET completed_jobs_count = EXCLUDED.completed_jobs_count;

  PERFORM pg_catalog.set_config('app.trusted_trigger', 'false', true);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.recalculate_repairer_completed_jobs() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_jobs_recalc_completed ON public.repair_jobs;
CREATE TRIGGER trg_jobs_recalc_completed
  AFTER INSERT OR UPDATE OF status OR DELETE ON public.repair_jobs
  FOR EACH ROW EXECUTE FUNCTION public.recalculate_repairer_completed_jobs();

-- ----------------------------------------------------------------------------
-- 15. Auto-create profile on Auth signup (safe even with email confirmation)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT;
  v_name TEXT;
BEGIN
  v_role := CASE
    WHEN COALESCE(NEW.raw_user_meta_data->>'role', 'owner') = 'repairer' THEN 'repairer'
    ELSE 'owner'
  END;
  v_name := COALESCE(
    NULLIF(pg_catalog.btrim(NEW.raw_user_meta_data->>'name'), ''),
    NULLIF(pg_catalog.split_part(COALESCE(NEW.email, ''), '@', 1), ''),
    'User'
  );

  INSERT INTO public.profiles (id, name, email, role, rating, member_since)
  VALUES (NEW.id, v_name, NEW.email, v_role, 0, EXTRACT(YEAR FROM CURRENT_DATE)::integer)
  ON CONFLICT (id) DO NOTHING;

  IF v_role = 'repairer' THEN
    INSERT INTO public.repairer_profiles (id, business_name, avg_rating, review_count, completed_jobs_count)
    VALUES (NEW.id, NULLIF(pg_catalog.btrim(NEW.raw_user_meta_data->>'shop_name'), ''), 0, 0, 0)
    ON CONFLICT (id) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ----------------------------------------------------------------------------
-- 16. Non-Recursive Security Definer RLS Helpers (scoped strictly to auth.uid())
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_repairer()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
     WHERE id = auth.uid() AND role = 'repairer'
  );
$$;
REVOKE ALL ON FUNCTION public.is_repairer() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_repairer() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_conversation_participant(p_conversation_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.conversation_participants
     WHERE conversation_id = p_conversation_id
       AND user_id = auth.uid()
  );
$$;
REVOKE ALL ON FUNCTION public.is_conversation_participant(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_conversation_participant(UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_request_owner(p_request_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.repair_requests
     WHERE id = p_request_id AND owner_id = auth.uid()
  );
$$;
REVOKE ALL ON FUNCTION public.is_request_owner(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_request_owner(UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.has_estimate_on_request(p_request_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.estimates
     WHERE request_id = p_request_id AND repairer_id = auth.uid()
  );
$$;
REVOKE ALL ON FUNCTION public.has_estimate_on_request(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_estimate_on_request(UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_job_participant_for_request(p_request_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.repair_jobs
     WHERE request_id = p_request_id
       AND (owner_id = auth.uid() OR repairer_id = auth.uid())
  );
$$;
REVOKE ALL ON FUNCTION public.is_job_participant_for_request(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_job_participant_for_request(UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.can_view_item(p_item_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.items i
     WHERE i.id = p_item_id
       AND (
         i.owner_id = auth.uid()
         OR EXISTS (
           SELECT 1 FROM public.repair_requests rr
            WHERE rr.item_id = i.id
              AND (
                (rr.status IN ('open', 'quoted') AND public.is_repairer())
                OR EXISTS (
                  SELECT 1 FROM public.repair_jobs j
                   WHERE j.request_id = rr.id AND j.repairer_id = auth.uid()
                )
              )
         )
       )
  );
$$;
REVOKE ALL ON FUNCTION public.can_view_item(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_view_item(UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.can_read_storage_object(p_object_name TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    -- User's own uploaded item photos or avatar
    (storage.foldername(p_object_name))[1] = auth.uid()::text
    OR (
      (storage.foldername(p_object_name))[1] = 'avatars'
      AND (storage.foldername(p_object_name))[2] = auth.uid()::text
    )
    -- Authorized repairer viewing photos linked to an open/quoted request or their assigned job.
    -- Defense in depth: require the object folder to match the item owner's UUID so a forged
    -- item_images row or legacy image_url can NEVER expose another user's private object.
    OR EXISTS (
      SELECT 1
        FROM public.item_images ii
        JOIN public.items i ON i.id = ii.item_id
       WHERE ii.storage_path = p_object_name
         AND i.owner_id IS NOT NULL
         AND (storage.foldername(p_object_name))[1] = i.owner_id::text
         AND public.can_view_item(ii.item_id)
    )
    -- Backward compatibility for existing legacy items.image_url values
    OR EXISTS (
      SELECT 1
        FROM public.items i
       WHERE i.owner_id IS NOT NULL
         AND (storage.foldername(p_object_name))[1] = i.owner_id::text
         AND (
           i.image_url = p_object_name
           OR i.image_url LIKE '%/storage/v1/object/public/repair-images/' || p_object_name
         )
         AND public.can_view_item(i.id)
    );
$$;
REVOKE ALL ON FUNCTION public.can_read_storage_object(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_storage_object(TEXT) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 17. ATOMIC QUOTATION ACCEPTANCE (service_role ONLY — caller verified in Express)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.accept_estimate(
  p_request_id UUID,
  p_estimate_id UUID,
  p_owner_id UUID
)
RETURNS public.repair_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_request public.repair_requests;
  v_estimate public.estimates;
  v_job public.repair_jobs;
  v_conv_id UUID;
BEGIN
  -- Defense in depth: verify caller is service_role
  IF auth.role() NOT IN ('service_role') AND current_user NOT IN ('postgres', 'service_role') THEN
    RAISE EXCEPTION 'accept_estimate may only be called by the trusted backend' USING ERRCODE = '42501';
  END IF;

  -- Lock the request row so concurrent acceptances serialize cleanly
  SELECT * INTO v_request
    FROM public.repair_requests
   WHERE id = p_request_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Repair request not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_request.owner_id IS DISTINCT FROM p_owner_id THEN
    RAISE EXCEPTION 'Not authorized to accept an estimate for this request' USING ERRCODE = '42501';
  END IF;

  IF v_request.status NOT IN ('open', 'quoted') THEN
    RAISE EXCEPTION 'This repair request is no longer accepting quotations' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (SELECT 1 FROM public.repair_jobs WHERE request_id = p_request_id) THEN
    RAISE EXCEPTION 'A repair job has already been assigned for this request' USING ERRCODE = '23505';
  END IF;

  SELECT * INTO v_estimate
    FROM public.estimates
   WHERE id = p_estimate_id
     AND request_id = p_request_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quotation not found for this request' USING ERRCODE = 'P0002';
  END IF;

  IF v_estimate.repairer_id = p_owner_id THEN
    RAISE EXCEPTION 'Cannot accept your own quotation' USING ERRCODE = '42501';
  END IF;

  IF v_estimate.status <> 'pending' THEN
    RAISE EXCEPTION 'Only pending quotations can be accepted' USING ERRCODE = '22023';
  END IF;

  IF v_estimate.valid_until IS NOT NULL AND v_estimate.valid_until < CURRENT_DATE THEN
    RAISE EXCEPTION 'This quotation has expired and can no longer be accepted' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.repair_jobs (
    request_id, estimate_id, repairer_id, owner_id, agreed_amount, status, notes
  )
  VALUES (
    p_request_id, p_estimate_id, v_estimate.repairer_id, p_owner_id, v_estimate.amount, 'assigned',
    'Quotation accepted by customer.'
  )
  RETURNING * INTO v_job;

  UPDATE public.estimates
     SET status = 'accepted'
   WHERE id = p_estimate_id;

  INSERT INTO public.notifications (user_id, type, title, body, link, metadata)
  SELECT e.repairer_id, 'quotation_rejected', 'Quotation not selected',
         'The customer selected another quotation for a repair request.',
         '/repairer/quotations',
         pg_catalog.jsonb_build_object('request_id', p_request_id, 'estimate_id', e.id)
    FROM public.estimates e
   WHERE e.request_id = p_request_id
     AND e.id <> p_estimate_id
     AND e.status = 'pending';

  UPDATE public.estimates
     SET status = 'rejected'
   WHERE request_id = p_request_id
     AND id <> p_estimate_id
     AND status = 'pending';

  UPDATE public.repair_requests
     SET status = 'assigned'
   WHERE id = p_request_id;

  UPDATE public.items
     SET status = 'assigned'
   WHERE id = v_request.item_id;

  INSERT INTO public.repair_status_history (request_id, job_id, previous_status, new_status, changed_by, notes)
  VALUES (p_request_id, v_job.id, v_request.status, 'assigned', p_owner_id, 'Customer accepted quotation.');

  INSERT INTO public.conversations (request_id, job_id)
  VALUES (p_request_id, v_job.id)
  ON CONFLICT (job_id) WHERE job_id IS NOT NULL DO UPDATE SET updated_at = pg_catalog.now()
  RETURNING id INTO v_conv_id;

  INSERT INTO public.conversation_participants (conversation_id, user_id)
  VALUES (v_conv_id, p_owner_id), (v_conv_id, v_estimate.repairer_id)
  ON CONFLICT DO NOTHING;

  INSERT INTO public.notifications (user_id, type, title, body, link, metadata)
  VALUES (
    v_estimate.repairer_id,
    'quotation_accepted',
    'Quotation accepted!',
    'Your quotation was accepted. A new repair job has been assigned to you.',
    '/repairer/jobs/' || v_job.id::text,
    pg_catalog.jsonb_build_object('request_id', p_request_id, 'job_id', v_job.id, 'estimate_id', p_estimate_id)
  );

  RETURN v_job;
END;
$$;

REVOKE ALL ON FUNCTION public.accept_estimate(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_estimate(UUID, UUID, UUID) TO service_role;

-- ----------------------------------------------------------------------------
-- 18. Explicit Table & Column Privileges (Least Privilege)
-- ----------------------------------------------------------------------------
REVOKE ALL ON TABLE
  public.profiles,
  public.repairer_profiles,
  public.items,
  public.item_images,
  public.repair_requests,
  public.estimates,
  public.repair_jobs,
  public.repair_status_history,
  public.conversations,
  public.conversation_participants,
  public.messages,
  public.notifications,
  public.payments,
  public.reviews
FROM PUBLIC, anon, authenticated;

-- Explicitly revoke any separately granted column-level privileges on all 14 tables
-- (PostgreSQL table-level REVOKE ALL does not remove standalone column-level grants).
DO $$
DECLARE
  v_col RECORD;
BEGIN
  FOR v_col IN
    SELECT n.nspname, c.relname, a.attname
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
     WHERE n.nspname = 'public'
       AND c.relkind = 'r'
       AND a.attnum > 0
       AND NOT a.attisdropped
       AND c.relname IN (
         'profiles',
         'repairer_profiles',
         'items',
         'item_images',
         'repair_requests',
         'estimates',
         'repair_jobs',
         'repair_status_history',
         'conversations',
         'conversation_participants',
         'messages',
         'notifications',
         'payments',
         'reviews'
       )
  LOOP
    EXECUTE pg_catalog.format(
      'REVOKE SELECT (%I), INSERT (%I), UPDATE (%I), REFERENCES (%I) ON TABLE %I.%I FROM PUBLIC, anon, authenticated',
      v_col.attname,
      v_col.attname,
      v_col.attname,
      v_col.attname,
      v_col.nspname,
      v_col.relname
    );
  END LOOP;
END $$;

-- Public read only on non-PII marketplace review columns (no customer_id UUID leaked to anon)
GRANT SELECT (id, repairer_id, category, rating, comment, created_at) ON public.reviews TO anon;
GRANT SELECT ON public.reviews TO authenticated;

-- Authenticated least-privilege grants
GRANT SELECT ON public.profiles TO authenticated;
GRANT INSERT (id, name, email, role, phone, location, bio, avatar_url, latitude, longitude, member_since) ON public.profiles TO authenticated;
GRANT UPDATE (name, phone, location, bio, avatar_url, latitude, longitude, updated_at) ON public.profiles TO authenticated;

GRANT SELECT ON public.repairer_profiles TO authenticated;
GRANT INSERT (id, business_name, bio, specializations, service_categories, years_experience, service_location, latitude, longitude, service_radius_km, is_available) ON public.repairer_profiles TO authenticated;
GRANT UPDATE (business_name, bio, specializations, service_categories, years_experience, service_location, latitude, longitude, service_radius_km, is_available, updated_at) ON public.repairer_profiles TO authenticated;

GRANT SELECT, DELETE ON public.items TO authenticated;
GRANT INSERT (owner_id, item_name, category, brand, description, damage_description, estimated_value, estimated_weight_kg, image_url, status) ON public.items TO authenticated;
GRANT UPDATE (item_name, category, brand, description, damage_description, estimated_value, estimated_weight_kg, image_url, updated_at) ON public.items TO authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.item_images TO authenticated;

-- Exclude exact latitude/longitude from direct authenticated SELECT on repair_requests
-- (owners read their own exact data via the authenticated Express API).
GRANT SELECT (id, item_id, owner_id, status, requirements, preferred_budget, preferred_date, approximate_location, created_at, updated_at) ON public.repair_requests TO authenticated;
GRANT INSERT (item_id, owner_id, status, requirements, preferred_budget, preferred_date, approximate_location, latitude, longitude) ON public.repair_requests TO authenticated;
GRANT UPDATE (requirements, preferred_budget, preferred_date, approximate_location, latitude, longitude, status, updated_at) ON public.repair_requests TO authenticated;

GRANT SELECT, DELETE ON public.estimates TO authenticated;
GRANT INSERT (request_id, repairer_id, amount, estimated_days, message, parts_cost, labor_cost, notes, valid_until, status) ON public.estimates TO authenticated;
GRANT UPDATE (amount, estimated_days, message, parts_cost, labor_cost, notes, valid_until, updated_at) ON public.estimates TO authenticated;

-- Jobs, status history, payments: read-only to authorized participants (all writes via service_role)
GRANT SELECT ON public.repair_jobs TO authenticated;
GRANT SELECT ON public.repair_status_history TO authenticated;
GRANT SELECT ON public.payments TO authenticated;

-- Messaging & notifications
GRANT SELECT ON public.conversations TO authenticated;
GRANT SELECT ON public.conversation_participants TO authenticated;
GRANT UPDATE (last_read_at) ON public.conversation_participants TO authenticated;
GRANT SELECT ON public.messages TO authenticated;
GRANT INSERT (conversation_id, sender_id, body) ON public.messages TO authenticated;
GRANT SELECT ON public.notifications TO authenticated;
GRANT UPDATE (is_read) ON public.notifications TO authenticated;

-- Reviews: insert-only by customer of completed job (no client UPDATE/DELETE)
GRANT INSERT (job_id, request_id, customer_id, repairer_id, category, rating, comment) ON public.reviews TO authenticated;

-- ----------------------------------------------------------------------------
-- 19. Enable RLS & Cleanly Drop Any Known Old Permissive Policies
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.repairer_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.item_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.repair_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.estimates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.repair_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.repair_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;

-- Drop legacy live-database policies identified during preflight audit
DROP POLICY IF EXISTS "Owners can view estimates for their requests" ON public.estimates;
DROP POLICY IF EXISTS "Repairers can create estimates" ON public.estimates;
DROP POLICY IF EXISTS "Repairers can view items for open requests" ON public.items;
DROP POLICY IF EXISTS "Users can view their own items" ON public.items;
DROP POLICY IF EXISTS "Users can create their own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can view their own profile" ON public.profiles;
DROP POLICY IF EXISTS "Owners can view their own repair requests" ON public.repair_requests;
DROP POLICY IF EXISTS "Repairers can view open repair requests" ON public.repair_requests;
DROP POLICY IF EXISTS "Users can view their own repair requests" ON public.repair_requests;

-- Drop every previously created policy from earlier versions of this migration
DROP POLICY IF EXISTS "profiles_select_self_or_repairer" ON public.profiles;
DROP POLICY IF EXISTS "profiles_select_self" ON public.profiles;
DROP POLICY IF EXISTS "profiles_insert_self" ON public.profiles;
DROP POLICY IF EXISTS "profiles_update_self" ON public.profiles;

DROP POLICY IF EXISTS "repairer_profiles_select_all" ON public.repairer_profiles;
DROP POLICY IF EXISTS "repairer_profiles_select_authenticated" ON public.repairer_profiles;
DROP POLICY IF EXISTS "repairer_profiles_select_self" ON public.repairer_profiles;
DROP POLICY IF EXISTS "repairer_profiles_upsert_self" ON public.repairer_profiles;
DROP POLICY IF EXISTS "repairer_profiles_insert_self" ON public.repairer_profiles;
DROP POLICY IF EXISTS "repairer_profiles_update_self" ON public.repairer_profiles;

DROP POLICY IF EXISTS "items_select_policy" ON public.items;
DROP POLICY IF EXISTS "items_insert_owner" ON public.items;
DROP POLICY IF EXISTS "items_update_owner" ON public.items;
DROP POLICY IF EXISTS "items_delete_owner" ON public.items;

DROP POLICY IF EXISTS "item_images_select_policy" ON public.item_images;
DROP POLICY IF EXISTS "item_images_write_owner" ON public.item_images;
DROP POLICY IF EXISTS "item_images_insert_owner" ON public.item_images;
DROP POLICY IF EXISTS "item_images_update_owner" ON public.item_images;
DROP POLICY IF EXISTS "item_images_delete_owner" ON public.item_images;

DROP POLICY IF EXISTS "repair_requests_select_policy" ON public.repair_requests;
DROP POLICY IF EXISTS "repair_requests_insert_owner" ON public.repair_requests;
DROP POLICY IF EXISTS "repair_requests_update_owner" ON public.repair_requests;

DROP POLICY IF EXISTS "estimates_select_policy" ON public.estimates;
DROP POLICY IF EXISTS "estimates_insert_repairer" ON public.estimates;
DROP POLICY IF EXISTS "estimates_update_repairer_pending" ON public.estimates;
DROP POLICY IF EXISTS "estimates_delete_repairer_pending" ON public.estimates;

DROP POLICY IF EXISTS "repair_jobs_select_participant" ON public.repair_jobs;
DROP POLICY IF EXISTS "status_history_select_participant" ON public.repair_status_history;

DROP POLICY IF EXISTS "conversations_select_participant" ON public.conversations;
DROP POLICY IF EXISTS "conv_participants_select_self_or_peer" ON public.conversation_participants;
DROP POLICY IF EXISTS "conv_participants_update_self" ON public.conversation_participants;
DROP POLICY IF EXISTS "messages_select_participant" ON public.messages;
DROP POLICY IF EXISTS "messages_insert_participant" ON public.messages;

DROP POLICY IF EXISTS "notifications_select_own" ON public.notifications;
DROP POLICY IF EXISTS "notifications_update_own" ON public.notifications;

DROP POLICY IF EXISTS "payments_select_participant" ON public.payments;

DROP POLICY IF EXISTS "reviews_select_all" ON public.reviews;
DROP POLICY IF EXISTS "reviews_insert_customer_completed" ON public.reviews;

-- ----------------------------------------------------------------------------
-- 20. Non-Recursive RLS Policies
-- ----------------------------------------------------------------------------

-- PROFILES: strictly self-access (public repairer info is served via Express backend without email/phone!)
CREATE POLICY "profiles_select_self" ON public.profiles
  FOR SELECT TO authenticated
  USING (auth.uid() = id);

CREATE POLICY "profiles_insert_self" ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = id
    AND role IN ('owner', 'customer')
    AND COALESCE(rating, 0) = 0
    AND public.is_owned_storage_ref(avatar_url, auth.uid(), FALSE)
  );

CREATE POLICY "profiles_update_self" ON public.profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (
    auth.uid() = id
    AND public.is_owned_storage_ref(avatar_url, auth.uid(), FALSE)
  );

-- REPAIRER PROFILES: direct table access strictly self-only so raw coordinates are private.
-- Public/marketplace discovery uses Express GET /api/repairers or public_repairer_profiles view (rounded coords).
CREATE POLICY "repairer_profiles_select_self" ON public.repairer_profiles
  FOR SELECT TO authenticated
  USING (auth.uid() = id);

CREATE OR REPLACE VIEW public.public_repairer_profiles
WITH (security_barrier = true) AS
SELECT
  id,
  business_name,
  bio,
  specializations,
  service_categories,
  years_experience,
  service_location,
  CASE WHEN latitude IS NOT NULL THEN pg_catalog.round(latitude::numeric, 2)::double precision ELSE NULL END AS approx_latitude,
  CASE WHEN longitude IS NOT NULL THEN pg_catalog.round(longitude::numeric, 2)::double precision ELSE NULL END AS approx_longitude,
  service_radius_km,
  is_available,
  avg_rating,
  review_count,
  completed_jobs_count,
  updated_at
FROM public.repairer_profiles;

REVOKE ALL ON public.public_repairer_profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.public_repairer_profiles TO authenticated;

CREATE POLICY "repairer_profiles_insert_self" ON public.repairer_profiles
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = id
    AND public.is_repairer()
    AND avg_rating = 0
    AND review_count = 0
    AND completed_jobs_count = 0
  );

CREATE POLICY "repairer_profiles_update_self" ON public.repairer_profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = id AND public.is_repairer())
  WITH CHECK (auth.uid() = id AND public.is_repairer());

-- ITEMS: uses can_view_item() to break any cross-table recursion
CREATE POLICY "items_select_policy" ON public.items
  FOR SELECT TO authenticated
  USING (public.can_view_item(id));

CREATE POLICY "items_insert_owner" ON public.items
  FOR INSERT TO authenticated
  WITH CHECK (
    owner_id = auth.uid()
    AND status = 'open'
    AND public.is_owned_storage_ref(image_url, auth.uid(), FALSE)
  );

CREATE POLICY "items_update_owner" ON public.items
  FOR UPDATE TO authenticated
  USING (owner_id = auth.uid())
  WITH CHECK (
    owner_id = auth.uid()
    AND public.is_owned_storage_ref(image_url, auth.uid(), FALSE)
  );

CREATE POLICY "items_delete_owner" ON public.items
  FOR DELETE TO authenticated
  USING (
    owner_id = auth.uid()
    AND NOT EXISTS (
      SELECT 1 FROM public.repair_requests rr
      JOIN public.repair_jobs j ON j.request_id = rr.id
      WHERE rr.item_id = items.id
        AND j.status IN ('assigned', 'in_progress', 'ready_for_delivery')
    )
  );

-- ITEM IMAGES: owner writes; authorized viewers read
CREATE POLICY "item_images_select_policy" ON public.item_images
  FOR SELECT TO authenticated
  USING (public.can_view_item(item_id));

CREATE POLICY "item_images_insert_owner" ON public.item_images
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.items i WHERE i.id = item_images.item_id AND i.owner_id = auth.uid())
    AND public.is_owned_storage_ref(storage_path, auth.uid(), FALSE)
    AND public.is_owned_storage_ref(public_url, auth.uid(), FALSE)
  );

CREATE POLICY "item_images_update_owner" ON public.item_images
  FOR UPDATE TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.items i WHERE i.id = item_images.item_id AND i.owner_id = auth.uid())
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.items i WHERE i.id = item_images.item_id AND i.owner_id = auth.uid())
    AND public.is_owned_storage_ref(storage_path, auth.uid(), FALSE)
    AND public.is_owned_storage_ref(public_url, auth.uid(), FALSE)
  );

CREATE POLICY "item_images_delete_owner" ON public.item_images
  FOR DELETE TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.items i WHERE i.id = item_images.item_id AND i.owner_id = auth.uid())
  );

-- REPAIR REQUESTS: breaks cycle with estimates via has_estimate_on_request() & is_job_participant_for_request()
CREATE POLICY "repair_requests_select_policy" ON public.repair_requests
  FOR SELECT TO authenticated
  USING (
    owner_id = auth.uid()
    OR (status IN ('open', 'quoted') AND public.is_repairer())
    OR public.is_job_participant_for_request(id)
    OR public.has_estimate_on_request(id)
  );

CREATE POLICY "repair_requests_insert_owner" ON public.repair_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    owner_id = auth.uid()
    AND status IN ('draft', 'open')
    AND EXISTS (SELECT 1 FROM public.items i WHERE i.id = repair_requests.item_id AND i.owner_id = auth.uid())
  );

CREATE POLICY "repair_requests_update_owner" ON public.repair_requests
  FOR UPDATE TO authenticated
  USING (owner_id = auth.uid() AND status IN ('draft', 'open', 'quoted'))
  WITH CHECK (owner_id = auth.uid());

-- ESTIMATES (QUOTATIONS): breaks cycle with repair_requests via is_request_owner()
CREATE POLICY "estimates_select_policy" ON public.estimates
  FOR SELECT TO authenticated
  USING (
    repairer_id = auth.uid()
    OR public.is_request_owner(request_id)
  );

CREATE POLICY "estimates_insert_repairer" ON public.estimates
  FOR INSERT TO authenticated
  WITH CHECK (
    repairer_id = auth.uid()
    AND public.is_repairer()
    AND status = 'pending'
    AND NOT public.is_request_owner(request_id)
    AND (valid_until IS NULL OR valid_until >= CURRENT_DATE)
  );

CREATE POLICY "estimates_update_repairer_pending" ON public.estimates
  FOR UPDATE TO authenticated
  USING (repairer_id = auth.uid() AND status = 'pending')
  WITH CHECK (repairer_id = auth.uid() AND status = 'pending');

CREATE POLICY "estimates_delete_repairer_pending" ON public.estimates
  FOR DELETE TO authenticated
  USING (repairer_id = auth.uid() AND status = 'pending');

-- REPAIR JOBS (read-only to participants)
CREATE POLICY "repair_jobs_select_participant" ON public.repair_jobs
  FOR SELECT TO authenticated
  USING (owner_id = auth.uid() OR repairer_id = auth.uid());

-- STATUS HISTORY
CREATE POLICY "status_history_select_participant" ON public.repair_status_history
  FOR SELECT TO authenticated
  USING (
    public.is_request_owner(request_id)
    OR public.is_job_participant_for_request(request_id)
  );

-- CONVERSATIONS, PARTICIPANTS & MESSAGES (non-recursive via is_conversation_participant())
CREATE POLICY "conversations_select_participant" ON public.conversations
  FOR SELECT TO authenticated
  USING (public.is_conversation_participant(id));

CREATE POLICY "conv_participants_select_self_or_peer" ON public.conversation_participants
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR public.is_conversation_participant(conversation_id)
  );

CREATE POLICY "conv_participants_update_self" ON public.conversation_participants
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "messages_select_participant" ON public.messages
  FOR SELECT TO authenticated
  USING (public.is_conversation_participant(conversation_id));

CREATE POLICY "messages_insert_participant" ON public.messages
  FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = auth.uid()
    AND public.is_conversation_participant(conversation_id)
  );

-- NOTIFICATIONS
CREATE POLICY "notifications_select_own" ON public.notifications
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY "notifications_update_own" ON public.notifications
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- PAYMENTS (read-only to participants)
CREATE POLICY "payments_select_participant" ON public.payments
  FOR SELECT TO authenticated
  USING (customer_id = auth.uid() OR repairer_id = auth.uid());

-- REVIEWS (public read; strictly verified insert on completed job)
CREATE POLICY "reviews_select_all" ON public.reviews
  FOR SELECT TO anon, authenticated
  USING (TRUE);

CREATE POLICY "reviews_insert_customer_completed" ON public.reviews
  FOR INSERT TO authenticated
  WITH CHECK (
    customer_id = auth.uid()
    AND customer_id <> repairer_id
    AND EXISTS (
      SELECT 1 FROM public.repair_jobs j
      WHERE j.id = reviews.job_id
        AND j.request_id = reviews.request_id
        AND j.owner_id = auth.uid()
        AND j.repairer_id = reviews.repairer_id
        AND j.status = 'completed'
    )
  );

-- ----------------------------------------------------------------------------
-- 21. Private Storage (`repair-images` bucket — preserves existing objects!)
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'repair-images',
  'repair-images',
  FALSE, -- PRIVATE: accessed exclusively via authorized signed URLs or owner policy
  5242880, -- 5 MB
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
ON CONFLICT (id) DO UPDATE
  SET public = FALSE,
      file_size_limit = 5242880,
      allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

-- Drop legacy permissive storage policies identified during preflight audit
DROP POLICY IF EXISTS "Anyone can view repair images" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can upload repair images" ON storage.objects;

DROP POLICY IF EXISTS "repair_images_public_read" ON storage.objects;
DROP POLICY IF EXISTS "repair_images_authorized_read" ON storage.objects;
DROP POLICY IF EXISTS "repair_images_auth_upload_own_folder" ON storage.objects;
DROP POLICY IF EXISTS "repair_images_auth_delete_own_folder" ON storage.objects;

CREATE POLICY "repair_images_authorized_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'repair-images'
    AND public.can_read_storage_object(name)
  );

CREATE POLICY "repair_images_auth_upload_own_folder" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'repair-images'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR (
        (storage.foldername(name))[1] = 'avatars'
        AND (storage.foldername(name))[2] = auth.uid()::text
      )
    )
  );

CREATE POLICY "repair_images_auth_delete_own_folder" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'repair-images'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR (
        (storage.foldername(name))[1] = 'avatars'
        AND (storage.foldername(name))[2] = auth.uid()::text
      )
    )
  );

-- ----------------------------------------------------------------------------
-- 22. Enable Realtime on messages & notifications
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;

COMMIT;
