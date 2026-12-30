-- ============================================================================
-- MOJITAL DAFTER — 0008_jawwal_pay_payment_method.sql
-- Adds 'jawwal_pay' (جوال باي) to allowed payment_method values on payments and expenses.
-- ============================================================================

DO $$
DECLARE
  c_name text;
BEGIN
  -- Update payments.payment_method check constraint
  SELECT conname INTO c_name
  FROM pg_constraint
  WHERE conrelid = 'public.payments'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%payment_method%';

  IF c_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.payments DROP CONSTRAINT %I', c_name);
  END IF;

  ALTER TABLE public.payments
    ADD CONSTRAINT payments_payment_method_check
    CHECK (payment_method IN ('cash', 'e_wallet', 'bank_transfer', 'binance_usdt', 'jawwal_pay', 'other'));

  -- Update expenses.payment_method check constraint
  c_name := NULL;
  SELECT conname INTO c_name
  FROM pg_constraint
  WHERE conrelid = 'public.expenses'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%payment_method%';

  IF c_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.expenses DROP CONSTRAINT %I', c_name);
  END IF;

  ALTER TABLE public.expenses
    ADD CONSTRAINT expenses_payment_method_check
    CHECK (payment_method IN ('cash', 'e_wallet', 'bank_transfer', 'binance_usdt', 'jawwal_pay', 'other'));
END $$;
