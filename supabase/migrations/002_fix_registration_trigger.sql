-- ============================================================================
-- RepairLoop — Migration 002: Fix Registration Trigger member_since Type
-- ============================================================================
-- ROOT CAUSE (confirmed via live Supabase PostgreSQL logs & OpenAPI schema):
--   SQLSTATE: 42804
--   Message:  column "member_since" is of type integer but expression is of type text
--
-- public.profiles.member_since is INTEGER (int32), representing the signup year
-- (e.g. 2021). Migration 001's handle_new_user() cast EXTRACT(YEAR ...) to ::text,
-- causing Supabase Auth signups (customer & repairer) to fail with:
--   "Database error saving new user"
--
-- SAFE & INCREMENTAL:
--   * Wrapped in BEGIN; ... COMMIT;
--   * Does NOT rerun 001, drop tables, delete users/data, disable RLS,
--     or weaken any policies, role protections, or column-level grants.
--   * Execute manually in Supabase Dashboard -> SQL Editor -> New query.
-- ============================================================================

BEGIN;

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
  VALUES (
    NEW.id,
    v_name,
    NEW.email,
    v_role,
    0,
    EXTRACT(YEAR FROM CURRENT_DATE)::integer
  )
  ON CONFLICT (id) DO NOTHING;

  IF v_role = 'repairer' THEN
    INSERT INTO public.repairer_profiles (id, business_name, avg_rating, review_count, completed_jobs_count)
    VALUES (
      NEW.id,
      NULLIF(pg_catalog.btrim(NEW.raw_user_meta_data->>'shop_name'), ''),
      0,
      0,
      0
    )
    ON CONFLICT (id) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- Ensure the trigger on auth.users points to the updated function (idempotent)
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

COMMIT;
