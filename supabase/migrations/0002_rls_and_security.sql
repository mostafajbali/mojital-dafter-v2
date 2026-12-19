-- ============================================================================
-- MOJITAL DAFTER — 0002_rls_and_security.sql
-- Strict single-owner Row-Level Security (RLS) on every table.
-- Uses (select auth.uid()) for Postgres initPlan caching per Supabase best practices.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.is_authorized_owner()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_owners
    WHERE user_id = (SELECT auth.uid())
  );
$$;

REVOKE ALL ON FUNCTION public.is_authorized_owner() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_authorized_owner() TO authenticated;

ALTER TABLE public.app_owners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_owners FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS app_owners_select_self ON public.app_owners;
CREATE POLICY app_owners_select_self ON public.app_owners
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

DO $$
DECLARE
  tbl text;
  domain_tables text[] := ARRAY[
    'suppliers',
    'customers',
    'digital_accounts',
    'account_status_history',
    'purchases',
    'sales',
    'payments',
    'expenses',
    'invoices',
    'notifications',
    'activity_logs',
    'sync_operations',
    'sync_deletions',
    'cloud_backups'
  ];
BEGIN
  FOREACH tbl IN ARRAY domain_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY;', tbl);

    EXECUTE format('DROP POLICY IF EXISTS %I_owner_all ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY %I_owner_all ON public.%I
        FOR ALL TO authenticated
        USING (owner_id = (SELECT auth.uid()) AND public.is_authorized_owner())
        WITH CHECK (owner_id = (SELECT auth.uid()) AND public.is_authorized_owner());',
      tbl, tbl
    );
  END LOOP;
END $$;
