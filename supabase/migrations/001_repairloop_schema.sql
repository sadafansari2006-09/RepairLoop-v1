-- ============================================================================
-- RepairLoop — Migration 001: Complete Marketplace Schema, Atomic RPC & RLS
-- ============================================================================
-- SAFE & NON-DESTRUCTIVE: Extends existing tables (profiles, items,
-- repair_requests, estimates, repair_jobs) without dropping or resetting data.
-- Run this script once in the Supabase Dashboard -> SQL Editor.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- Helper: auto-update updated_at column
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 1. Extend existing `profiles` table
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS bio TEXT,
  ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Ensure role is restricted to known roles (existing data uses 'owner' / 'repairer')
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
-- 2. Create `repairer_profiles` (normalized professional details, 1:1 with profiles)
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
-- 3. Extend existing `items` table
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
-- 4. Create `item_images` (multi-photo support stored in Supabase Storage)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.item_images (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id UUID NOT NULL REFERENCES public.items(id) ON DELETE CASCADE,
  storage_path TEXT NOT NULL,
  public_url TEXT NOT NULL,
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
-- 6. Extend existing `estimates` table (serves as Quotations — no duplicate table)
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

-- Prevent duplicate active (pending) estimates from the same repairer per request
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

-- Ensure at most one job per repair request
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

-- Auto-recalculate repairer average rating from actual reviews
CREATE OR REPLACE FUNCTION public.recalculate_repairer_rating()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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

  UPDATE public.profiles
     SET rating = v_avg
   WHERE id = v_repairer_id;

  INSERT INTO public.repairer_profiles (id, avg_rating, review_count)
  VALUES (v_repairer_id, v_avg, v_count)
  ON CONFLICT (id) DO UPDATE
    SET avg_rating = EXCLUDED.avg_rating,
        review_count = EXCLUDED.review_count;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_reviews_recalc_rating ON public.reviews;
CREATE TRIGGER trg_reviews_recalc_rating
  AFTER INSERT OR UPDATE OR DELETE ON public.reviews
  FOR EACH ROW EXECUTE FUNCTION public.recalculate_repairer_rating();

-- ----------------------------------------------------------------------------
-- 13. Auto-create profile on Auth signup (safe even with email confirmation)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
  v_name TEXT;
BEGIN
  v_role := CASE
    WHEN COALESCE(NEW.raw_user_meta_data->>'role', 'owner') = 'repairer' THEN 'repairer'
    ELSE 'owner'
  END;
  v_name := COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data->>'name'), ''), SPLIT_PART(NEW.email, '@', 1));

  INSERT INTO public.profiles (id, name, email, role, member_since)
  VALUES (NEW.id, v_name, NEW.email, v_role, EXTRACT(YEAR FROM NOW())::text)
  ON CONFLICT (id) DO NOTHING;

  IF v_role = 'repairer' THEN
    INSERT INTO public.repairer_profiles (id, business_name)
    VALUES (NEW.id, NULLIF(TRIM(NEW.raw_user_meta_data->>'shop_name'), ''))
    ON CONFLICT (id) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ----------------------------------------------------------------------------
-- 14. ATOMIC QUOTATION ACCEPTANCE (prevents race conditions & double-accept)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.accept_estimate(
  p_request_id UUID,
  p_estimate_id UUID,
  p_owner_id UUID
)
RETURNS public.repair_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_request public.repair_requests;
  v_estimate public.estimates;
  v_job public.repair_jobs;
  v_conv_id UUID;
BEGIN
  -- Lock the request row so concurrent acceptances serialize cleanly
  SELECT * INTO v_request
    FROM public.repair_requests
   WHERE id = p_request_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Repair request not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_request.owner_id <> p_owner_id THEN
    RAISE EXCEPTION 'Not authorized to accept an estimate for this request' USING ERRCODE = '42501';
  END IF;

  IF v_request.status NOT IN ('open', 'quoted') THEN
    RAISE EXCEPTION 'This repair request is no longer accepting quotations' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_estimate
    FROM public.estimates
   WHERE id = p_estimate_id
     AND request_id = p_request_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quotation not found for this request' USING ERRCODE = 'P0002';
  END IF;

  IF v_estimate.status <> 'pending' THEN
    RAISE EXCEPTION 'Only pending quotations can be accepted' USING ERRCODE = '22023';
  END IF;

  -- Create the repair job
  INSERT INTO public.repair_jobs (
    request_id, estimate_id, repairer_id, owner_id, agreed_amount, status, notes
  )
  VALUES (
    p_request_id, p_estimate_id, v_estimate.repairer_id, p_owner_id, v_estimate.amount, 'assigned',
    'Quotation accepted by customer.'
  )
  RETURNING * INTO v_job;

  -- Accept selected quotation and reject all others
  UPDATE public.estimates
     SET status = 'accepted'
   WHERE id = p_estimate_id;

  INSERT INTO public.notifications (user_id, type, title, body, link, metadata)
  SELECT e.repairer_id, 'quotation_rejected', 'Quotation not selected',
         'The customer selected another quotation for a repair request.',
         '/repairer/quotations',
         jsonb_build_object('request_id', p_request_id, 'estimate_id', e.id)
    FROM public.estimates e
   WHERE e.request_id = p_request_id
     AND e.id <> p_estimate_id
     AND e.status = 'pending';

  UPDATE public.estimates
     SET status = 'rejected'
   WHERE request_id = p_request_id
     AND id <> p_estimate_id
     AND status = 'pending';

  -- Update request & item statuses
  UPDATE public.repair_requests
     SET status = 'assigned'
   WHERE id = p_request_id;

  UPDATE public.items
     SET status = 'assigned'
   WHERE id = v_request.item_id;

  -- Record status history
  INSERT INTO public.repair_status_history (request_id, job_id, previous_status, new_status, changed_by, notes)
  VALUES (p_request_id, v_job.id, v_request.status, 'assigned', p_owner_id, 'Customer accepted quotation.');

  -- Create conversation between owner & assigned repairer
  INSERT INTO public.conversations (request_id, job_id)
  VALUES (p_request_id, v_job.id)
  ON CONFLICT (job_id) WHERE job_id IS NOT NULL DO UPDATE SET updated_at = NOW()
  RETURNING id INTO v_conv_id;

  INSERT INTO public.conversation_participants (conversation_id, user_id)
  VALUES (v_conv_id, p_owner_id), (v_conv_id, v_estimate.repairer_id)
  ON CONFLICT DO NOTHING;

  -- Notify selected repairer
  INSERT INTO public.notifications (user_id, type, title, body, link, metadata)
  VALUES (
    v_estimate.repairer_id,
    'quotation_accepted',
    'Quotation accepted!',
    'Your quotation was accepted. A new repair job has been assigned to you.',
    '/repairer/jobs/' || v_job.id::text,
    jsonb_build_object('request_id', p_request_id, 'job_id', v_job.id, 'estimate_id', p_estimate_id)
  );

  RETURN v_job;
END;
$$;

REVOKE ALL ON FUNCTION public.accept_estimate(UUID, UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.accept_estimate(UUID, UUID, UUID) TO service_role;

-- ----------------------------------------------------------------------------
-- 15. Row-Level Security (RLS) — Least-Privilege Policies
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

-- PROFILES
DROP POLICY IF EXISTS "profiles_select_self_or_repairer" ON public.profiles;
CREATE POLICY "profiles_select_self_or_repairer" ON public.profiles
  FOR SELECT TO authenticated
  USING (
    auth.uid() = id
    OR role = 'repairer'
    OR EXISTS (
      SELECT 1 FROM public.repair_jobs j
      WHERE (j.owner_id = auth.uid() AND j.repairer_id = profiles.id)
         OR (j.repairer_id = auth.uid() AND j.owner_id = profiles.id)
    )
  );

DROP POLICY IF EXISTS "profiles_insert_self" ON public.profiles;
CREATE POLICY "profiles_insert_self" ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "profiles_update_self" ON public.profiles;
CREATE POLICY "profiles_update_self" ON public.profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- REPAIRER PROFILES (discoverable by signed-in users & public landing)
DROP POLICY IF EXISTS "repairer_profiles_select_all" ON public.repairer_profiles;
CREATE POLICY "repairer_profiles_select_all" ON public.repairer_profiles
  FOR SELECT TO anon, authenticated
  USING (TRUE);

DROP POLICY IF EXISTS "repairer_profiles_upsert_self" ON public.repairer_profiles;
CREATE POLICY "repairer_profiles_upsert_self" ON public.repairer_profiles
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "repairer_profiles_update_self" ON public.repairer_profiles;
CREATE POLICY "repairer_profiles_update_self" ON public.repairer_profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- ITEMS (owner full access; repairers can view items linked to open/quoted requests or their assigned jobs)
DROP POLICY IF EXISTS "items_select_policy" ON public.items;
CREATE POLICY "items_select_policy" ON public.items
  FOR SELECT TO authenticated
  USING (
    owner_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.repair_requests rr
      WHERE rr.item_id = items.id
        AND (
          rr.status IN ('open', 'quoted')
          OR EXISTS (
            SELECT 1 FROM public.repair_jobs j
            WHERE j.request_id = rr.id AND j.repairer_id = auth.uid()
          )
        )
    )
  );

DROP POLICY IF EXISTS "items_insert_owner" ON public.items;
CREATE POLICY "items_insert_owner" ON public.items
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS "items_update_owner" ON public.items;
CREATE POLICY "items_update_owner" ON public.items
  FOR UPDATE TO authenticated
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS "items_delete_owner" ON public.items;
CREATE POLICY "items_delete_owner" ON public.items
  FOR DELETE TO authenticated
  USING (owner_id = auth.uid());

-- ITEM IMAGES
DROP POLICY IF EXISTS "item_images_select_policy" ON public.item_images;
CREATE POLICY "item_images_select_policy" ON public.item_images
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.items i
      WHERE i.id = item_images.item_id
        AND (
          i.owner_id = auth.uid()
          OR EXISTS (
            SELECT 1 FROM public.repair_requests rr
            WHERE rr.item_id = i.id AND rr.status IN ('open', 'quoted')
          )
          OR EXISTS (
            SELECT 1 FROM public.repair_requests rr
            JOIN public.repair_jobs j ON j.request_id = rr.id
            WHERE rr.item_id = i.id AND j.repairer_id = auth.uid()
          )
        )
    )
  );

DROP POLICY IF EXISTS "item_images_write_owner" ON public.item_images;
CREATE POLICY "item_images_write_owner" ON public.item_images
  FOR ALL TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.items i WHERE i.id = item_images.item_id AND i.owner_id = auth.uid())
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.items i WHERE i.id = item_images.item_id AND i.owner_id = auth.uid())
  );

-- REPAIR REQUESTS
DROP POLICY IF EXISTS "repair_requests_select_policy" ON public.repair_requests;
CREATE POLICY "repair_requests_select_policy" ON public.repair_requests
  FOR SELECT TO authenticated
  USING (
    owner_id = auth.uid()
    OR (
      status IN ('open', 'quoted')
      AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'repairer')
    )
    OR EXISTS (
      SELECT 1 FROM public.repair_jobs j WHERE j.request_id = repair_requests.id AND j.repairer_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.estimates e WHERE e.request_id = repair_requests.id AND e.repairer_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "repair_requests_insert_owner" ON public.repair_requests;
CREATE POLICY "repair_requests_insert_owner" ON public.repair_requests
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS "repair_requests_update_owner" ON public.repair_requests;
CREATE POLICY "repair_requests_update_owner" ON public.repair_requests
  FOR UPDATE TO authenticated
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

-- ESTIMATES (QUOTATIONS)
DROP POLICY IF EXISTS "estimates_select_policy" ON public.estimates;
CREATE POLICY "estimates_select_policy" ON public.estimates
  FOR SELECT TO authenticated
  USING (
    repairer_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.repair_requests rr
      WHERE rr.id = estimates.request_id AND rr.owner_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "estimates_insert_repairer" ON public.estimates;
CREATE POLICY "estimates_insert_repairer" ON public.estimates
  FOR INSERT TO authenticated
  WITH CHECK (
    repairer_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'repairer')
  );

DROP POLICY IF EXISTS "estimates_update_repairer_pending" ON public.estimates;
CREATE POLICY "estimates_update_repairer_pending" ON public.estimates
  FOR UPDATE TO authenticated
  USING (repairer_id = auth.uid() AND status = 'pending')
  WITH CHECK (repairer_id = auth.uid());

-- REPAIR JOBS (mutations happen through backend service_role / atomic RPC)
DROP POLICY IF EXISTS "repair_jobs_select_participant" ON public.repair_jobs;
CREATE POLICY "repair_jobs_select_participant" ON public.repair_jobs
  FOR SELECT TO authenticated
  USING (owner_id = auth.uid() OR repairer_id = auth.uid());

-- STATUS HISTORY
DROP POLICY IF EXISTS "status_history_select_participant" ON public.repair_status_history;
CREATE POLICY "status_history_select_participant" ON public.repair_status_history
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.repair_requests rr
      WHERE rr.id = repair_status_history.request_id AND rr.owner_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.repair_jobs j
      WHERE j.request_id = repair_status_history.request_id AND j.repairer_id = auth.uid()
    )
  );

-- CONVERSATIONS & PARTICIPANTS & MESSAGES
DROP POLICY IF EXISTS "conversations_select_participant" ON public.conversations;
CREATE POLICY "conversations_select_participant" ON public.conversations
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.conversation_participants cp
      WHERE cp.conversation_id = conversations.id AND cp.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "conv_participants_select_self_or_peer" ON public.conversation_participants;
CREATE POLICY "conv_participants_select_self_or_peer" ON public.conversation_participants
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.conversation_participants cp
      WHERE cp.conversation_id = conversation_participants.conversation_id
        AND cp.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "conv_participants_update_self" ON public.conversation_participants;
CREATE POLICY "conv_participants_update_self" ON public.conversation_participants
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "messages_select_participant" ON public.messages;
CREATE POLICY "messages_select_participant" ON public.messages
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.conversation_participants cp
      WHERE cp.conversation_id = messages.conversation_id AND cp.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "messages_insert_participant" ON public.messages;
CREATE POLICY "messages_insert_participant" ON public.messages
  FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.conversation_participants cp
      WHERE cp.conversation_id = messages.conversation_id AND cp.user_id = auth.uid()
    )
  );

-- NOTIFICATIONS
DROP POLICY IF EXISTS "notifications_select_own" ON public.notifications;
CREATE POLICY "notifications_select_own" ON public.notifications
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "notifications_update_own" ON public.notifications;
CREATE POLICY "notifications_update_own" ON public.notifications
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- PAYMENTS (read-only to participants; writes happen exclusively via verified backend)
DROP POLICY IF EXISTS "payments_select_participant" ON public.payments;
CREATE POLICY "payments_select_participant" ON public.payments
  FOR SELECT TO authenticated
  USING (customer_id = auth.uid() OR repairer_id = auth.uid());

-- REVIEWS (publicly readable; insert only by customer of completed job)
DROP POLICY IF EXISTS "reviews_select_all" ON public.reviews;
CREATE POLICY "reviews_select_all" ON public.reviews
  FOR SELECT TO anon, authenticated
  USING (TRUE);

DROP POLICY IF EXISTS "reviews_insert_customer_completed" ON public.reviews;
CREATE POLICY "reviews_insert_customer_completed" ON public.reviews
  FOR INSERT TO authenticated
  WITH CHECK (
    customer_id = auth.uid()
    AND customer_id <> repairer_id
    AND EXISTS (
      SELECT 1 FROM public.repair_jobs j
      WHERE j.id = reviews.job_id
        AND j.owner_id = auth.uid()
        AND j.repairer_id = reviews.repairer_id
        AND j.status = 'completed'
    )
  );

-- ----------------------------------------------------------------------------
-- 16. Storage Policies for `repair-images` bucket
-- ----------------------------------------------------------------------------
-- Ensure bucket exists (idempotent)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'repair-images',
  'repair-images',
  TRUE,
  5242880, -- 5 MB
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
ON CONFLICT (id) DO UPDATE
  SET file_size_limit = 5242880,
      allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

DROP POLICY IF EXISTS "repair_images_public_read" ON storage.objects;
CREATE POLICY "repair_images_public_read" ON storage.objects
  FOR SELECT TO public
  USING (bucket_id = 'repair-images');

DROP POLICY IF EXISTS "repair_images_auth_upload_own_folder" ON storage.objects;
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

DROP POLICY IF EXISTS "repair_images_auth_delete_own_folder" ON storage.objects;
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
-- 17. Enable Realtime on messages & notifications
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
