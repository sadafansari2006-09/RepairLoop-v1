-- ============================================================================
-- RepairLoop — 000_preflight_check.sql (READ-ONLY)
-- ============================================================================
-- Execute this script in Supabase Dashboard -> SQL Editor BEFORE running
-- 001_repairloop_schema.sql. This script makes NO changes to your database.
-- Review every result set before proceeding with the migration.
-- ============================================================================

-- 1. Existing tables and RLS enabled status
SELECT
  n.nspname AS schema_name,
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS rls_forced
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
ORDER BY c.relname;

-- 2. Existing columns and data types on core tables
SELECT
  table_name,
  column_name,
  data_type,
  is_nullable,
  column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN (
    'profiles', 'repairer_profiles', 'items', 'item_images',
    'repair_requests', 'estimates', 'repair_jobs', 'repair_status_history',
    'conversations', 'conversation_participants', 'messages',
    'notifications', 'payments', 'reviews'
  )
ORDER BY table_name, ordinal_position;

-- 3. Existing constraints (PK, FK, CHECK, UNIQUE)
SELECT
  tc.table_name,
  tc.constraint_name,
  tc.constraint_type,
  pg_get_constraintdef(con.oid) AS definition
FROM information_schema.table_constraints tc
JOIN pg_constraint con ON con.conname = tc.constraint_name
JOIN pg_namespace n ON n.oid = con.connamespace AND n.nspname = tc.table_schema
WHERE tc.table_schema = 'public'
ORDER BY tc.table_name, tc.constraint_type, tc.constraint_name;

-- 4. Existing triggers (public & auth.users)
SELECT
  event_object_schema,
  event_object_table,
  trigger_name,
  action_timing,
  event_manipulation,
  action_statement
FROM information_schema.triggers
WHERE event_object_schema IN ('public', 'auth')
ORDER BY event_object_schema, event_object_table, trigger_name;

-- 5. ALL existing RLS policies (flagging permissive policies!)
SELECT
  schemaname,
  tablename,
  policyname,
  permissive,
  roles,
  cmd,
  qual,
  with_check,
  CASE
    WHEN qual ILIKE '%true%' OR with_check ILIKE '%true%' THEN 'REVIEW: POSSIBLE PERMISSIVE POLICY'
    WHEN qual ILIKE '%' || tablename || '%' THEN 'REVIEW: POSSIBLE SELF-REFERENCE'
    ELSE 'OK'
  END AS audit_flag
FROM pg_policies
WHERE schemaname IN ('public', 'storage')
ORDER BY schemaname, tablename, policyname;

-- 6. Existing table grants for anon / authenticated / public
SELECT
  table_schema,
  table_name,
  grantee,
  string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privileges
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND grantee IN ('PUBLIC', 'anon', 'authenticated')
GROUP BY table_schema, table_name, grantee
ORDER BY table_name, grantee;

-- 6b. Existing column-level grants for anon / authenticated / public on all 14 tables
SELECT
  table_schema,
  table_name,
  column_name,
  grantee,
  string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privileges
FROM information_schema.column_privileges
WHERE table_schema = 'public'
  AND grantee IN ('PUBLIC', 'anon', 'authenticated')
  AND table_name IN (
    'profiles', 'repairer_profiles', 'items', 'item_images',
    'repair_requests', 'estimates', 'repair_jobs', 'repair_status_history',
    'conversations', 'conversation_participants', 'messages',
    'notifications', 'payments', 'reviews'
  )
GROUP BY table_schema, table_name, column_name, grantee
ORDER BY table_name, column_name, grantee;

-- 7. Existing SECURITY DEFINER functions & search_path configuration
SELECT
  n.nspname AS schema_name,
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS args,
  p.prosecdef AS is_security_definer,
  p.proconfig AS function_config,
  ARRAY(
    SELECT r.rolname
    FROM pg_roles r
    WHERE has_function_privilege(r.oid, p.oid, 'EXECUTE')
      AND r.rolname IN ('anon', 'authenticated', 'service_role')
    ORDER BY r.rolname
  ) AS executable_by
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.prokind = 'f'
ORDER BY p.proname;

-- 8. Existing data integrity checks before adding unique indexes
SELECT 'items_null_owner_id' AS check_name, COUNT(*) AS issue_count
FROM public.items WHERE owner_id IS NULL
UNION ALL
SELECT 'duplicate_pending_estimates', COUNT(*)
FROM (
  SELECT request_id, repairer_id
  FROM public.estimates
  WHERE status = 'pending'
  GROUP BY request_id, repairer_id
  HAVING COUNT(*) > 1
) d
UNION ALL
SELECT 'duplicate_jobs_per_request', COUNT(*)
FROM (
  SELECT request_id
  FROM public.repair_jobs
  GROUP BY request_id
  HAVING COUNT(*) > 1
) d
UNION ALL
SELECT 'self_quotes', COUNT(*)
FROM public.estimates e
JOIN public.repair_requests r ON r.id = e.request_id
WHERE e.repairer_id = r.owner_id
UNION ALL
SELECT 'self_jobs', COUNT(*)
FROM public.repair_jobs
WHERE owner_id = repairer_id
UNION ALL
SELECT 'orphan_requests_missing_item', COUNT(*)
FROM public.repair_requests r
LEFT JOIN public.items i ON i.id = r.item_id
WHERE i.id IS NULL
UNION ALL
SELECT 'orphan_estimates_missing_request', COUNT(*)
FROM public.estimates e
LEFT JOIN public.repair_requests r ON r.id = e.request_id
WHERE r.id IS NULL
UNION ALL
SELECT 'orphan_jobs_missing_request', COUNT(*)
FROM public.repair_jobs j
LEFT JOIN public.repair_requests r ON r.id = j.request_id
WHERE r.id IS NULL;

-- 9. Existing status and role distributions
SELECT 'profiles.role' AS field, role::text AS value, COUNT(*) FROM public.profiles GROUP BY role
UNION ALL
SELECT 'items.status', status::text, COUNT(*) FROM public.items GROUP BY status
UNION ALL
SELECT 'repair_requests.status', status::text, COUNT(*) FROM public.repair_requests GROUP BY status
UNION ALL
SELECT 'estimates.status', status::text, COUNT(*) FROM public.estimates GROUP BY status
UNION ALL
SELECT 'repair_jobs.status', status::text, COUNT(*) FROM public.repair_jobs GROUP BY status
ORDER BY field, value;

-- 10. Existing Storage bucket config & Realtime publication tables
SELECT id, name, public, file_size_limit, allowed_mime_types
FROM storage.buckets
ORDER BY id;

SELECT pubname, schemaname, tablename
FROM pg_publication_tables
WHERE pubname = 'supabase_realtime'
ORDER BY schemaname, tablename;
