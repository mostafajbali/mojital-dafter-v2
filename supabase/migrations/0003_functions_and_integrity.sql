-- ============================================================================
-- MOJITAL DAFTER — 0003_functions_and_integrity.sql
-- Server-side timestamps on INSERT & UPDATE (prevents client clock skew),
-- automatic version bumps, hard-delete tombstone triggers, and Realtime.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.handle_updated_at_and_version()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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

CREATE OR REPLACE FUNCTION public.record_hard_delete_tombstone()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.sync_deletions (owner_id, entity_type, entity_id, deleted_at)
  VALUES (OLD.owner_id, TG_ARGV[0], OLD.id, now());
  RETURN OLD;
END;
$$;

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
        EXECUTE FUNCTION public.handle_updated_at_and_version();',
      tbl, tbl
    );
  END LOOP;
END $$;

-- Attach hard-delete tombstone triggers so secondary devices remove deleted rows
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
        EXECUTE FUNCTION public.record_hard_delete_tombstone(%L);',
      rec.tbl, rec.tbl, rec.etype
    );
    EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL;', rec.tbl);
  END LOOP;
END $$;

-- Enable Supabase Realtime for automatic multi-device sync
DO $$
DECLARE
  tbl text;
  rt_tables text[] := ARRAY[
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
    'sync_deletions'
  ];
BEGIN
  FOREACH tbl IN ARRAY rt_tables LOOP
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', tbl);
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
  END LOOP;
END $$;
