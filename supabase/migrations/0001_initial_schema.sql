-- ============================================================================
-- MOJITAL DAFTER — 0001_initial_schema.sql
-- Brand-new independent Supabase PostgreSQL schema (single-owner store system)
-- Currencies strictly limited to: ILS (base), USD, USDT
-- No discounts/coupons, no multi-role employee system.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Single-owner allowlist (enforced at RLS layer on every table)
CREATE TABLE IF NOT EXISTS public.app_owners (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Suppliers
CREATE TABLE IF NOT EXISTS public.suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.app_owners(user_id) ON DELETE CASCADE,
  platform_name text NOT NULL,
  contact_name text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  contact_info text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3. Customers (minimal quick-entry: name + phone)
CREATE TABLE IF NOT EXISTS public.customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.app_owners(user_id) ON DELETE CASCADE,
  name text NOT NULL,
  phone text NOT NULL,
  normalized_phone text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  communication_log jsonb NOT NULL DEFAULT '[]'::jsonb,
  after_sales_log jsonb NOT NULL DEFAULT '[]'::jsonb,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 4. Digital Accounts / Subscriptions (every purchased account is an independent asset)
CREATE TABLE IF NOT EXISTS public.digital_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.app_owners(user_id) ON DELETE CASCADE,
  platform text NOT NULL,
  product_type text NOT NULL,
  supplier_id uuid REFERENCES public.suppliers(id) ON DELETE RESTRICT,
  account_kind text NOT NULL CHECK (account_kind IN ('personal', 'shared')),
  status text NOT NULL CHECK (status IN ('available', 'reserved', 'partially_sold', 'sold_out', 'expired', 'suspended')),
  purchase_cost numeric(14, 2) NOT NULL CHECK (purchase_cost >= 0),
  currency text NOT NULL CHECK (currency IN ('ILS', 'USD', 'USDT')),
  fx_rate_to_ils numeric(14, 6) CHECK (fx_rate_to_ils IS NULL OR fx_rate_to_ils > 0),
  purchase_date date NOT NULL,
  start_date date,
  end_date date,
  total_seats integer NOT NULL DEFAULT 1 CHECK (total_seats >= 1),
  sold_seats integer NOT NULL DEFAULT 0 CHECK (sold_seats >= 0 AND sold_seats <= total_seats),
  login_email text NOT NULL DEFAULT '',
  encrypted_credentials text NOT NULL DEFAULT '',
  delivery_details text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  follow_up_log jsonb NOT NULL DEFAULT '[]'::jsonb,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date)
);

-- 5. Account Status History
CREATE TABLE IF NOT EXISTS public.account_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.app_owners(user_id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.digital_accounts(id) ON DELETE CASCADE,
  previous_status text,
  new_status text NOT NULL,
  reason text NOT NULL DEFAULT '',
  changed_at timestamptz NOT NULL DEFAULT now()
);

-- 6. Purchases (stock or customer-specific)
CREATE TABLE IF NOT EXISTS public.purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.app_owners(user_id) ON DELETE CASCADE,
  supplier_id uuid NOT NULL REFERENCES public.suppliers(id) ON DELETE RESTRICT,
  account_id uuid REFERENCES public.digital_accounts(id) ON DELETE RESTRICT,
  customer_id uuid REFERENCES public.customers(id) ON DELETE RESTRICT,
  purpose text NOT NULL CHECK (purpose IN ('stock', 'customer_order')),
  item_name text NOT NULL,
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  total_cost numeric(14, 2) NOT NULL CHECK (total_cost >= 0),
  currency text NOT NULL CHECK (currency IN ('ILS', 'USD', 'USDT')),
  fx_rate_to_ils numeric(14, 6) CHECK (fx_rate_to_ils IS NULL OR fx_rate_to_ils > 0),
  purchase_date date NOT NULL,
  invoice_number text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 7. Sales & Delivery (no discounts/coupons by owner decision)
CREATE TABLE IF NOT EXISTS public.sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.app_owners(user_id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  account_id uuid REFERENCES public.digital_accounts(id) ON DELETE RESTRICT,
  source_type text NOT NULL CHECK (source_type IN ('inventory', 'on_demand_purchase')),
  service_name text NOT NULL,
  seats_sold integer NOT NULL DEFAULT 1 CHECK (seats_sold >= 1),
  sale_price numeric(14, 2) NOT NULL CHECK (sale_price >= 0),
  cost_basis numeric(14, 2) NOT NULL DEFAULT 0 CHECK (cost_basis >= 0),
  currency text NOT NULL CHECK (currency IN ('ILS', 'USD', 'USDT')),
  fx_rate_to_ils numeric(14, 6) CHECK (fx_rate_to_ils IS NULL OR fx_rate_to_ils > 0),
  sale_date date NOT NULL,
  delivery_details text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reversed')),
  reversed_reason text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 8. Payments (supports partial/full payments & sale reversal refunds)
CREATE TABLE IF NOT EXISTS public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.app_owners(user_id) ON DELETE CASCADE,
  direction text NOT NULL CHECK (direction IN ('incoming', 'outgoing')),
  target_type text NOT NULL CHECK (target_type IN ('sale', 'purchase', 'customer_debt', 'supplier_debt', 'sale_refund')),
  sale_id uuid REFERENCES public.sales(id) ON DELETE RESTRICT,
  purchase_id uuid REFERENCES public.purchases(id) ON DELETE RESTRICT,
  customer_id uuid REFERENCES public.customers(id) ON DELETE RESTRICT,
  supplier_id uuid REFERENCES public.suppliers(id) ON DELETE RESTRICT,
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  currency text NOT NULL CHECK (currency IN ('ILS', 'USD', 'USDT')),
  fx_rate_to_ils numeric(14, 6) CHECK (fx_rate_to_ils IS NULL OR fx_rate_to_ils > 0),
  payment_method text NOT NULL CHECK (payment_method IN ('cash', 'e_wallet', 'bank_transfer', 'binance_usdt', 'other')),
  payment_date date NOT NULL,
  idempotency_key text NOT NULL,
  notes text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, idempotency_key),
  CHECK (
    (target_type = 'sale' AND direction = 'incoming' AND sale_id IS NOT NULL) OR
    (target_type = 'sale_refund' AND direction = 'outgoing' AND sale_id IS NOT NULL) OR
    (target_type = 'purchase' AND direction = 'outgoing' AND purchase_id IS NOT NULL) OR
    (target_type = 'customer_debt' AND direction = 'incoming' AND customer_id IS NOT NULL) OR
    (target_type = 'supplier_debt' AND direction = 'outgoing' AND supplier_id IS NOT NULL)
  )
);

-- 9. Operating Expenses (strictly separate from inventory purchase cost)
CREATE TABLE IF NOT EXISTS public.expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.app_owners(user_id) ON DELETE CASCADE,
  category text NOT NULL,
  description text NOT NULL,
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  currency text NOT NULL CHECK (currency IN ('ILS', 'USD', 'USDT')),
  fx_rate_to_ils numeric(14, 6) CHECK (fx_rate_to_ils IS NULL OR fx_rate_to_ils > 0),
  payment_method text NOT NULL CHECK (payment_method IN ('cash', 'e_wallet', 'bank_transfer', 'binance_usdt', 'other')),
  expense_date date NOT NULL,
  receipt_ref text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 10. Optional Invoices
CREATE TABLE IF NOT EXISTS public.invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.app_owners(user_id) ON DELETE CASCADE,
  invoice_number text NOT NULL,
  invoice_type text NOT NULL CHECK (invoice_type IN ('sale', 'purchase')),
  sale_id uuid REFERENCES public.sales(id) ON DELETE RESTRICT,
  purchase_id uuid REFERENCES public.purchases(id) ON DELETE RESTRICT,
  customer_id uuid REFERENCES public.customers(id) ON DELETE RESTRICT,
  supplier_id uuid REFERENCES public.suppliers(id) ON DELETE RESTRICT,
  amount numeric(14, 2) NOT NULL CHECK (amount >= 0),
  currency text NOT NULL CHECK (currency IN ('ILS', 'USD', 'USDT')),
  issued_date date NOT NULL,
  notes text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, invoice_number)
);

-- 11. Notifications (deduplicated via dedupe_key; versioned for trigger & sync parity)
CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.app_owners(user_id) ON DELETE CASCADE,
  dedupe_key text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('expiry_7d', 'expiry_3d', 'expiry_1d', 'expired', 'debt_due', 'followup')),
  title text NOT NULL,
  body text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  is_read boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, dedupe_key)
);

-- 12. Activity / Audit Logs (NEVER stores passwords or credentials)
CREATE TABLE IF NOT EXISTS public.activity_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.app_owners(user_id) ON DELETE CASCADE,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  summary text NOT NULL,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 13. Server-side Sync Operations Idempotency Log
CREATE TABLE IF NOT EXISTS public.sync_operations (
  op_id uuid PRIMARY KEY,
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.app_owners(user_id) ON DELETE CASCADE,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  op_type text NOT NULL CHECK (op_type IN ('upsert', 'delete')),
  processed_at timestamptz NOT NULL DEFAULT now()
);

-- 14. Hard-Delete Tombstone Ledger (propagates hard deletes across devices without soft-delete UI)
CREATE TABLE IF NOT EXISTS public.sync_deletions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.app_owners(user_id) ON DELETE CASCADE,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT now()
);

-- 15. Cloud Backups
CREATE TABLE IF NOT EXISTS public.cloud_backups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.app_owners(user_id) ON DELETE CASCADE,
  schema_version integer NOT NULL DEFAULT 1,
  backup_kind text NOT NULL CHECK (backup_kind IN ('scheduled', 'manual')),
  payload_json text NOT NULL,
  record_counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================================
-- Indexes (FK columns + hot delta-sync and query filters)
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_suppliers_owner_updated ON public.suppliers(owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_customers_owner_phone ON public.customers(owner_id, normalized_phone);
CREATE INDEX IF NOT EXISTS idx_customers_owner_updated ON public.customers(owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_accounts_owner_status ON public.digital_accounts(owner_id, status);
CREATE INDEX IF NOT EXISTS idx_accounts_owner_end_date ON public.digital_accounts(owner_id, end_date) WHERE end_date IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_accounts_supplier ON public.digital_accounts(supplier_id);
CREATE INDEX IF NOT EXISTS idx_account_history_account ON public.account_status_history(account_id, changed_at DESC);
CREATE INDEX IF NOT EXISTS idx_purchases_supplier ON public.purchases(supplier_id);
CREATE INDEX IF NOT EXISTS idx_purchases_owner_date ON public.purchases(owner_id, purchase_date DESC);
CREATE INDEX IF NOT EXISTS idx_sales_customer ON public.sales(customer_id);
CREATE INDEX IF NOT EXISTS idx_sales_account ON public.sales(account_id);
CREATE INDEX IF NOT EXISTS idx_sales_owner_date ON public.sales(owner_id, sale_date DESC);
CREATE INDEX IF NOT EXISTS idx_payments_sale ON public.payments(sale_id);
CREATE INDEX IF NOT EXISTS idx_payments_purchase ON public.payments(purchase_id);
CREATE INDEX IF NOT EXISTS idx_payments_customer ON public.payments(customer_id);
CREATE INDEX IF NOT EXISTS idx_payments_supplier ON public.payments(supplier_id);
CREATE INDEX IF NOT EXISTS idx_payments_owner_date ON public.payments(owner_id, payment_date DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_owner_date ON public.expenses(owner_id, expense_date DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_sale ON public.invoices(sale_id);
CREATE INDEX IF NOT EXISTS idx_invoices_purchase ON public.invoices(purchase_id);
CREATE INDEX IF NOT EXISTS idx_notifications_owner_unread ON public.notifications(owner_id, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_owner_created ON public.activity_logs(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sync_deletions_owner_deleted ON public.sync_deletions(owner_id, deleted_at DESC);
CREATE INDEX IF NOT EXISTS idx_cloud_backups_owner_created ON public.cloud_backups(owner_id, created_at DESC);
