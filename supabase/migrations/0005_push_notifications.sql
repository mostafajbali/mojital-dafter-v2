-- ============================================================================
-- MOJITAL DAFTER — 0005_push_notifications.sql
-- Web Push subscriptions (strict owner RLS), deduplication log, and private
-- VAPID/cron configuration isolated inside non-exposed `private` schema.
-- ============================================================================

-- 1. Registered Web Push devices (Android Chrome, iOS PWA, Desktop)
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.app_owners(user_id) ON DELETE CASCADE,
  endpoint text NOT NULL,
  p256dh text NOT NULL,
  auth text NOT NULL,
  user_agent text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, endpoint)
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_owner ON public.push_subscriptions(owner_id);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS push_subscriptions_owner_all ON public.push_subscriptions;
CREATE POLICY push_subscriptions_owner_all ON public.push_subscriptions
  FOR ALL TO authenticated
  USING (owner_id = (SELECT auth.uid()) AND private.is_authorized_owner())
  WITH CHECK (owner_id = (SELECT auth.uid()) AND private.is_authorized_owner());

-- 2. Deduplication log for sent push reminders (never spams the same 3d/1d/expired alert twice)
CREATE TABLE IF NOT EXISTS public.push_sent_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES public.app_owners(user_id) ON DELETE CASCADE,
  dedupe_key text NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, dedupe_key)
);

CREATE INDEX IF NOT EXISTS idx_push_sent_log_owner ON public.push_sent_log(owner_id);

ALTER TABLE public.push_sent_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_sent_log FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS push_sent_log_owner_all ON public.push_sent_log;
CREATE POLICY push_sent_log_owner_all ON public.push_sent_log
  FOR ALL TO authenticated
  USING (owner_id = (SELECT auth.uid()) AND private.is_authorized_owner())
  WITH CHECK (owner_id = (SELECT auth.uid()) AND private.is_authorized_owner());

-- 3. Server-only VAPID & internal cron config inside non-exposed `private` schema
CREATE TABLE IF NOT EXISTS private.push_config (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  vapid_public_key text NOT NULL,
  vapid_private_key text NOT NULL,
  vapid_subject text NOT NULL,
  cron_secret text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE private.push_config FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE private.push_config TO service_role;

-- 4. Public VAPID key table (public key only; read-only for authorized owner)
CREATE TABLE IF NOT EXISTS public.push_public_config (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  vapid_public_key text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.push_public_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_public_config FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS push_public_config_owner_read ON public.push_public_config;
CREATE POLICY push_public_config_owner_read ON public.push_public_config
  FOR SELECT TO authenticated
  USING (private.is_authorized_owner());

-- 5. Server-only RPC for Edge Function (service_role ONLY)
CREATE OR REPLACE FUNCTION private.get_push_config()
RETURNS TABLE (
  vapid_public_key text,
  vapid_private_key text,
  vapid_subject text,
  cron_secret text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = private
AS $$
  SELECT vapid_public_key, vapid_private_key, vapid_subject, cron_secret
  FROM private.push_config
  WHERE id = 1;
$$;

REVOKE ALL ON FUNCTION private.get_push_config() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.get_push_config() TO service_role;
