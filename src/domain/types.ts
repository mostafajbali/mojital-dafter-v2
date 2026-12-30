// MOJITAL DAFTER — Core Domain Types
// Strict single-owner system, Arabic RTL, currencies limited to ILS, USD, USDT.
// No discounts/coupons, no multi-role employee system.

export type Currency = 'ILS' | 'USD' | 'USDT';

export type PaymentMethod =
  | 'cash'
  | 'e_wallet'
  | 'bank_transfer'
  | 'binance_usdt'
  | 'jawwal_pay'
  | 'other';

export type AccountKind = 'personal' | 'shared';

export type AccountStatus =
  | 'available'
  | 'reserved'
  | 'partially_sold'
  | 'sold_out'
  | 'expired'
  | 'suspended';

export type SaleSourceType = 'inventory' | 'on_demand_purchase';
export type SaleDepartment = 'subscriptions' | 'media' | 'marketing' | 'software';
export type ActivationType = 'personal_email' | 'ready_email';
export type DurationType = 'monthly' | 'multi_month' | 'yearly';
export type MediaStage = 'planning' | 'filmed' | 'editing' | 'delivered';
export type MarketingStage = 'setup' | 'active' | 'paused' | 'completed';
export type SoftwareStage = 'analysis' | 'development' | 'testing' | 'delivered' | 'maintenance';

export interface SaleDepartmentMeta {
  // Subscriptions (Unified)
  activation_type?: ActivationType;
  duration_type?: DurationType;
  duration_months?: number;
  platform_source?: string;
  seller_name?: string;
  order_number?: string;
  login_email?: string;
  login_password?: string;
  two_factor_key?: string;
  activation_link?: string;
  warranty?: string;
  cost_currency?: Currency;
  cost_original?: number;
  cost_fx_rate?: number;
  payment_method?: PaymentMethod;
  // Media (Photography & Editing)
  project_type?: string;
  media_stage?: MediaStage;
  delivery_date?: string;
  files_url?: string;
  // Digital Marketing
  marketing_platform?: string;
  service_kind?: string;
  marketing_stage?: MarketingStage;
  start_date?: string;
  end_date?: string;
  ad_budget?: number;
  agency_fee?: number;
  campaign_results?: string;
  // Software Services
  software_type?: string;
  software_stage?: SoftwareStage;
  repo_url?: string;
  live_url?: string;
}

export type SaleStatus = 'active' | 'reversed';
export type PaymentStatus = 'paid' | 'partial' | 'unpaid';
export type PurchasePurpose = 'stock' | 'customer_order';
export type PaymentDirection = 'incoming' | 'outgoing';
export type PaymentTargetType = 'sale' | 'purchase' | 'customer_debt' | 'supplier_debt' | 'sale_refund';

export type NotificationKind =
  | 'expiry_7d'
  | 'expiry_3d'
  | 'expiry_1d'
  | 'expired'
  | 'debt_due'
  | 'followup';

export type EntityType =
  | 'supplier'
  | 'customer'
  | 'account'
  | 'account_history'
  | 'purchase'
  | 'sale'
  | 'payment'
  | 'expense'
  | 'invoice'
  | 'notification'
  | 'activity';

export interface LogEntry {
  id: string;
  date: string;
  note: string;
}

export interface Supplier {
  id: string;
  platform_name: string;
  contact_name: string;
  phone: string;
  contact_info: string;
  notes: string;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  normalized_phone: string;
  notes: string;
  communication_log: LogEntry[];
  after_sales_log: LogEntry[];
  version: number;
  created_at: string;
  updated_at: string;
}

export interface AccountStatusHistoryEntry {
  id: string;
  account_id: string;
  previous_status: AccountStatus | null;
  new_status: AccountStatus;
  reason: string;
  changed_at: string;
}

export interface DigitalAccount {
  id: string;
  platform: string;
  product_type: string;
  supplier_id: string | null;
  account_kind: AccountKind;
  status: AccountStatus;
  purchase_cost: number;
  currency: Currency;
  fx_rate_to_ils: number | null;
  purchase_date: string;
  start_date: string | null;
  end_date: string | null;
  total_seats: number;
  sold_seats: number;
  login_email: string;
  /** AES-GCM encrypted JSON envelope (or masked placeholder if vault locked) */
  encrypted_credentials: string;
  delivery_details: string;
  notes: string;
  follow_up_log: LogEntry[];
  version: number;
  created_at: string;
  updated_at: string;
}

export interface Purchase {
  id: string;
  supplier_id: string;
  account_id: string | null;
  customer_id: string | null;
  purpose: PurchasePurpose;
  item_name: string;
  quantity: number;
  total_cost: number;
  currency: Currency;
  fx_rate_to_ils: number | null;
  purchase_date: string;
  invoice_number: string;
  notes: string;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface Sale {
  id: string;
  customer_id: string;
  account_id: string | null;
  source_type: SaleSourceType;
  department?: SaleDepartment;
  meta?: SaleDepartmentMeta;
  service_name: string;
  seats_sold: number;
  sale_price: number;
  cost_basis: number;
  currency: Currency;
  fx_rate_to_ils: number | null;
  sale_date: string;
  delivery_details: string;
  status: SaleStatus;
  reversed_reason: string;
  notes: string;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface Payment {
  id: string;
  direction: PaymentDirection;
  target_type: PaymentTargetType;
  sale_id: string | null;
  purchase_id: string | null;
  customer_id: string | null;
  supplier_id: string | null;
  amount: number;
  currency: Currency;
  fx_rate_to_ils: number | null;
  payment_method: PaymentMethod;
  payment_date: string;
  idempotency_key: string;
  notes: string;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface Expense {
  id: string;
  category: string;
  description: string;
  amount: number;
  currency: Currency;
  fx_rate_to_ils: number | null;
  payment_method: PaymentMethod;
  expense_date: string;
  receipt_ref: string;
  notes: string;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface Invoice {
  id: string;
  invoice_number: string;
  invoice_type: 'sale' | 'purchase';
  sale_id: string | null;
  purchase_id: string | null;
  customer_id: string | null;
  supplier_id: string | null;
  amount: number;
  currency: Currency;
  issued_date: string;
  notes: string;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface AppNotification {
  id: string;
  dedupe_key: string;
  kind: NotificationKind;
  title: string;
  body: string;
  entity_type: EntityType;
  entity_id: string;
  is_read: boolean;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface ActivityLog {
  id: string;
  action: string;
  entity_type: EntityType;
  entity_id: string | null;
  summary: string;
  before_data: Record<string, unknown> | null;
  after_data: Record<string, unknown> | null;
  created_at: string;
}

export interface StoreSnapshot {
  suppliers: Supplier[];
  customers: Customer[];
  accounts: DigitalAccount[];
  accountHistory: AccountStatusHistoryEntry[];
  purchases: Purchase[];
  sales: Sale[];
  payments: Payment[];
  expenses: Expense[];
  invoices: Invoice[];
  notifications: AppNotification[];
  activityLogs: ActivityLog[];
}

export type CurrencyMap = Record<Currency, number>;

export interface FinancialSummary {
  salesTotal: CurrencyMap;
  revenueRecorded: CurrencyMap;
  expectedProfit: CurrencyMap;
  realizedProfit: CurrencyMap;
  expensesTotal: CurrencyMap;
  cashIn: CurrencyMap;
  cashOut: CurrencyMap;
  netCashFlow: CurrencyMap;
  customerDebts: CurrencyMap;
  supplierPayables: CurrencyMap;
  /** Consolidated ILS equivalent ONLY from records with ILS or recorded fx_rate_to_ils */
  ilsEquivalent: {
    netBalance: number;
    realizedProfit: number;
    unconvertedCurrencies: Currency[];
  };
}

export type SyncStatus = 'online' | 'offline' | 'syncing' | 'synced' | 'conflict' | 'error';

export interface OutboxOperation {
  op_id: string;
  seq?: number;
  entity_type: EntityType;
  entity_id: string;
  op_type: 'upsert' | 'delete';
  payload: Record<string, unknown> | null;
  base_version: number;
  created_at: string;
  retry_count: number;
  last_error: string | null;
}

export interface SyncConflict {
  id: string;
  entity_type: EntityType;
  entity_id: string;
  local_record: Record<string, unknown>;
  remote_record: Record<string, unknown>;
  detected_at: string;
}
