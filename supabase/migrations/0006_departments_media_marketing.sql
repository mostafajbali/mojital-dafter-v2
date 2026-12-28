-- ============================================================================
-- MOJITAL DAFTER — 0006_departments_media_marketing.sql
-- Adds department classification ('subscriptions' | 'media' | 'marketing')
-- and structured JSONB metadata to public.sales so Photography/Editing and
-- Digital Marketing integrate seamlessly with unified finances, RLS, and sync.
-- ============================================================================

ALTER TABLE public.sales
  ADD COLUMN IF NOT EXISTS department text NOT NULL DEFAULT 'subscriptions'
    CHECK (department IN ('subscriptions', 'media', 'marketing')),
  ADD COLUMN IF NOT EXISTS meta jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_sales_owner_department ON public.sales(owner_id, department);
