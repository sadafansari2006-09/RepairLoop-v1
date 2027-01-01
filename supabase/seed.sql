-- ============================================================================
-- RepairLoop — Safe Demo Reference Seed
-- ============================================================================
-- Note: Supabase Auth users cannot be safely inserted via plain SQL without
-- matching auth.users records and hashed passwords. To seed a full demo:
--   1. Create 1 customer & 2 repairer accounts via /register (or Supabase Auth).
--   2. Copy their UUIDs below and run this script to enrich their repairer
--      profiles with approximate Mumbai workshop coordinates for map discovery.
-- No real personal information is included in this file.
-- ============================================================================

-- Populate repairer_profiles rows for any existing repairer accounts that
-- don't yet have one, keeping all fields safe and clearly editable.
INSERT INTO public.repairer_profiles (
  id,
  business_name,
  bio,
  specializations,
  service_categories,
  years_experience,
  service_location,
  latitude,
  longitude,
  service_radius_km,
  is_available
)
SELECT
  p.id,
  COALESCE(p.shop_name, p.name || ' Repairs'),
  'Independent local repair specialist on RepairLoop. Profile details can be updated anytime in Profile & Settings.',
  CASE
    WHEN p.specialty IS NOT NULL AND p.specialty <> '' THEN ARRAY[p.specialty]
    ELSE ARRAY['Electronics', 'Appliances']
  END,
  ARRAY['Electronics', 'Appliances', 'Bicycle', 'Camera', 'Furniture'],
  5,
  COALESCE(p.location, 'Mumbai, Maharashtra'),
  19.0760,
  72.8777,
  15,
  TRUE
FROM public.profiles p
WHERE p.role = 'repairer'
ON CONFLICT (id) DO NOTHING;

-- Backfill initial status history for existing repair requests (idempotent)
INSERT INTO public.repair_status_history (request_id, previous_status, new_status, changed_by, notes, created_at)
SELECT rr.id, NULL, rr.status, rr.owner_id, 'Initial record backfilled during schema migration.', rr.created_at
FROM public.repair_requests rr
WHERE NOT EXISTS (
  SELECT 1 FROM public.repair_status_history h WHERE h.request_id = rr.id
);
