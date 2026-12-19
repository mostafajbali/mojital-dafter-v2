-- ============================================================================
-- MOJITAL DAFTER — 0004_security_hardening_and_indexes.sql
-- Moves internal SECURITY DEFINER helper & trigger functions out of exposed
-- `public` schema into non-exposed `private` schema (fixes lints 0028/0029),
-- and adds covering indexes on remaining foreign keys (fixes lint 0001).
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated;

-- 1. Move is_authorized_owner() to private schema
CREATE OR REPLACE FUNCTION private.is_authorized_owner()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, private
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_owners
    WHERE user_id = (SELECT auth.uid())
  );
$$;

REVOKE ALL ON FUNCTION private.is_authorized_owner() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.is_authorized_owner() TO authenticated;

-- 2. Move trigger functions to private schema
CREATE OR REPLACE FUNCTION private.handle_updated_at_and_version()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
BEGIN
  NEW.updated_at = now();
  IF TG_OP = 'INSERT' THEN
    NEW.version = GREATEST(1, COALESCE(NEW.version, 1));
  ELSIF TG_OP = 'UPDATE' THEN
    NEW.version = GREATEST(OLD.version + 1, COALESCE(NEW.version, OLD.version + 1));
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.record_hard_delete_tombstone()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
BEGIN
  INSERT INTO public.sync_deletions (owner_id, entity_type, entity_id, deleted_at)
  VALUES (OLD.owner_id, TG_ARGV[0], OLD.id, now());
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION private.handle_updated_at_and_version() FROM PUBLIC;
REVOKE ALL ON FUNCTION private.record_hard_delete_tombstone() FROM PUBLIC;

-- 3. Re-point all RLS policies to private.is_authorized_owner()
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
    EXECUTE format('DROP POLICY IF EXISTS %I_owner_all ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY %I_owner_all ON public.%I
        FOR ALL TO authenticated
        USING (owner_id = (SELECT auth.uid()) AND private.is_authorized_owner())
        WITH CHECK (owner_id = (SELECT auth.uid()) AND private.is_authorized_owner());',
      tbl, tbl
    );
  END LOOP;
END $$;

-- 4. Re-point all triggers to private schema functions
DO $$
DECLARE
  tbl text;
  versioned_tables text[] := ARRAY[
    'suppliers',
    'customers',
    'digital_accounts',
    'purchases',
    'sales',
    'payments',
    'expenses',
    'invoices',
    'notifications'
  ];
BEGIN
  FOREACH tbl IN ARRAY versioned_tables LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_%I_updated
        BEFORE INSERT OR UPDATE ON public.%I
        FOR EACH ROW
        EXECUTE FUNCTION private.handle_updated_at_and_version();',
      tbl, tbl
    );
  END LOOP;
END $$;

DO $$
DECLARE
  rec record;
BEGIN
  FOR rec IN
    SELECT * FROM (VALUES
      ('suppliers', 'supplier'),
      ('customers', 'customer'),
      ('digital_accounts', 'account'),
      ('purchases', 'purchase'),
      ('sales', 'sale'),
      ('payments', 'payment'),
      ('expenses', 'expense'),
      ('invoices', 'invoice'),
      ('notifications', 'notification')
    ) AS t(tbl, etype)
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_tombstone ON public.%I;', rec.tbl, rec.tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_%I_tombstone
        AFTER DELETE ON public.%I
        FOR EACH ROW
        EXECUTE FUNCTION private.record_hard_delete_tombstone(%L);',
      rec.tbl, rec.tbl, rec.etype
    );
  END LOOP;
END $$;

-- 5. Drop old public SECURITY DEFINER functions
DROP FUNCTION IF EXISTS public.is_authorized_owner();
DROP FUNCTION IF EXISTS public.handle_updated_at_and_version();
DROP FUNCTION IF EXISTS public.record_hard_delete_tombstone();

-- 6. Add covering indexes on remaining foreign keys
CREATE INDEX IF NOT EXISTS idx_account_history_owner ON public.account_status_history(owner_id);
CREATE INDEX IF NOT EXISTS idx_invoices_customer ON public.invoices(customer_id);
CREATE INDEX IF NOT EXISTS idx_invoices_supplier ON public.invoices(supplier_id);
CREATE INDEX IF NOT EXISTS idx_purchases_account ON public.purchases(account_id);
CREATE INDEX IF NOT EXISTS idx_purchases_customer ON public.purchases(customer_id);
CREATE INDEX IF NOT EXISTS idx_sync_operations_owner ON public.sync_operations(owner_id);
