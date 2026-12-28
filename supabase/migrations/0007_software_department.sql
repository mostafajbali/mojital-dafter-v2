-- ============================================================================
-- MOJITAL DAFTER — 0007_software_department.sql
-- Adds 'software' (الخدمات البرمجية) to public.sales.department CHECK constraint.
-- ============================================================================

ALTER TABLE public.sales DROP CONSTRAINT IF EXISTS sales_department_check;
ALTER TABLE public.sales
  ADD CONSTRAINT sales_department_check
  CHECK (department IN ('subscriptions', 'media', 'marketing', 'software'));
