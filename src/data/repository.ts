import type {
  AccountKind,
  AccountStatus,
  AccountStatusHistoryEntry,
  ActivityLog,
  AppNotification,
  Currency,
  Customer,
  DigitalAccount,
  EntityType,
  Expense,
  Invoice,
  Payment,
  PaymentDirection,
  PaymentMethod,
  PaymentTargetType,
  Purchase,
  PurchasePurpose,
  Sale,
  SaleDepartment,
  SaleDepartmentMeta,
  SaleSourceType,
  StoreSnapshot,
  Supplier,
  SyncConflict,
  SyncStatus,
} from '../domain/types';
import { allocateSeats, computeSeatCostBasis, deriveAccountStatus, releaseSeats } from '../domain/accounts';
import { normalizePhone } from '../domain/customers';
import { generateNotifications } from '../domain/alerts';
import { checkDeleteIntegrity } from '../domain/integrity';
import {
  createVaultCanary,
  decryptSecret,
  encryptSecret,
  isEncryptedValue,
  verifyVaultCanary,
} from '../domain/crypto';
import { validateBackupEnvelope } from '../domain/csv';
import { getLocalTodayIso, getPurchasePaymentStatus, getSalePaidAmount, getSalePaymentStatus } from '../domain/finance';
import { createDafterDb, type DafterDb, type StoreName } from './db';
import { SyncEngine } from './syncEngine';
import { createSupabaseSyncAdapter, getSupabaseClient } from './supabaseClient';

const BROADCAST_CHANNEL = 'mojital_dafter_sync_bus';
const SENSITIVE_KEYS = new Set(['encrypted_credentials', 'password', 'plaintext_password', 'passphrase']);

function nowIso(): string {
  return new Date().toISOString();
}

function todayIso(): string {
  return getLocalTodayIso();
}

function assertFiniteNonNegative(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`قيمة "${label}" غير صالحة؛ يجب أن تكون رقماً غير سالب.`);
  }
}

function assertFinitePositive(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`قيمة "${label}" غير صالحة؛ يجب أن تكون رقماً أكبر من صفر.`);
  }
}

function assertOptionalFx(fx: number | null | undefined): number | null {
  if (fx === null || fx === undefined) return null;
  if (!Number.isFinite(fx) || fx <= 0) {
    throw new Error('سعر الصرف يجب أن يكون رقماً موجباً أكبر من صفر.');
  }
  return fx;
}

/** Recursively strips sensitive credentials before writing to activity log */
function sanitizeForLog(value: unknown): unknown {
  if (value === null || value === undefined || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(sanitizeForLog);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SENSITIVE_KEYS.has(k.toLowerCase()) ? '[محمي]' : sanitizeForLog(v);
  }
  return out;
}

export class DafterRepository {
  private db!: DafterDb;
  private syncEngine!: SyncEngine;
  private channel: BroadcastChannel | null = null;
  private listeners = new Set<() => void>();
  private statusListeners = new Set<(status: SyncStatus) => void>();
  private currentSyncStatus: SyncStatus = 'online';
  private vaultPassphrase: string | null = null;

  async init(dbName?: string, options: { offlineOnly?: boolean } = {}): Promise<void> {
    this.db = await createDafterDb(dbName);
    const client = options.offlineOnly ? null : getSupabaseClient();
    const adapter = client ? createSupabaseSyncAdapter(client) : null;
    this.syncEngine = new SyncEngine(this.db, adapter);
    this.syncEngine.onStatusChange((status) => {
      this.currentSyncStatus = status;
      for (const cb of this.statusListeners) cb(status);
    });

    if (typeof window !== 'undefined') {
      this.currentSyncStatus = navigator.onLine ? 'online' : 'offline';
      window.addEventListener('online', () => {
        void this.syncNow();
      });
      window.addEventListener('offline', () => {
        this.currentSyncStatus = 'offline';
        for (const cb of this.statusListeners) cb('offline');
      });
      // Automatically re-sync when returning to the app on phone/laptop (after screen lock or tab switch)
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && navigator.onLine) {
          void this.syncNow();
        }
      });
      window.addEventListener('focus', () => {
        if (navigator.onLine) void this.syncNow();
      });
      // Gentle 25s background auto-sync heartbeat while active & online (resilient fallback if mobile WebSocket sleeps)
      if (client) {
        window.setInterval(() => {
          if (document.visibilityState === 'visible' && navigator.onLine) {
            void this.syncNow();
          }
        }, 25_000);
      }
      if ('BroadcastChannel' in window) {
        this.channel = new BroadcastChannel(BROADCAST_CHANNEL);
        this.channel.onmessage = () => this.notifyChange();
      }
    }

    if (client) {
      let rtChannel: ReturnType<typeof client.channel> | null = null;

      const attachRealtime = async (accessToken?: string) => {
        if (accessToken) {
          await client.realtime.setAuth(accessToken);
        }
        if (rtChannel) {
          await client.removeChannel(rtChannel);
        }
        rtChannel = client
          .channel('mojital-dafter-realtime')
          .on('postgres_changes', { event: '*', schema: 'public' }, () => {
            void this.syncNow();
          })
          .subscribe();
      };

      const { data: sessData } = await client.auth.getSession();
      if (sessData.session?.access_token) {
        await attachRealtime(sessData.session.access_token);
        await this.syncNow();
      }

      client.auth.onAuthStateChange((event, session) => {
        if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && session?.access_token) {
          void attachRealtime(session.access_token).then(() => this.syncNow());
        } else if (event === 'SIGNED_OUT') {
          if (rtChannel) {
            void client.removeChannel(rtChannel);
            rtChannel = null;
          }
          void this.clearLocalDataOnSignOut();
        }
      });
    }

    await this.refreshNotifications();
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  subscribeSyncStatus(cb: (status: SyncStatus) => void): () => void {
    this.statusListeners.add(cb);
    cb(this.currentSyncStatus);
    return () => this.statusListeners.delete(cb);
  }

  getSyncStatus(): SyncStatus {
    return this.currentSyncStatus;
  }

  // ---- AES-GCM Vault with Canary Verifier & Passphrase Rotation ----
  async hasVaultConfigured(): Promise<boolean> {
    const canary = await this.db.getMeta<string>('vault_canary');
    return Boolean(canary);
  }

  async unlockVault(passphrase: string): Promise<void> {
    if (!passphrase || passphrase.length < 6) {
      throw new Error('يجب أن تكون عبارة مرور الخزينة 6 أحرف على الأقل.');
    }
    const existingCanary = await this.db.getMeta<string>('vault_canary');
    if (existingCanary) {
      const ok = await verifyVaultCanary(existingCanary, passphrase);
      if (!ok) {
        throw new Error('عبارة مرور الخزينة غير صحيحة. لم يتم فتح الخزينة حمايةً لبياناتك المشفرة.');
      }
    } else {
      const canary = await createVaultCanary(passphrase);
      await this.db.setMeta('vault_canary', canary);
    }
    this.vaultPassphrase = passphrase;
    this.notifyChange();
  }

  lockVault(): void {
    this.vaultPassphrase = null;
    this.notifyChange();
  }

  /** Wipes all cached IndexedDB domain & sync data on sign-out so no residual data stays on the browser */
  async clearLocalDataOnSignOut(): Promise<void> {
    this.vaultPassphrase = null;
    await this.db.clearAllDomainStores();
    await this.db.clearSyncState();
    this.broadcastLocalChange();
  }

  /** Backward-compatible synchronous helper for tests/callers */
  setVaultPassphrase(passphrase: string | null): void {
    this.vaultPassphrase = passphrase && passphrase.length >= 6 ? passphrase : null;
    this.notifyChange();
  }

  async changeVaultPassphrase(oldPassphrase: string, newPassphrase: string): Promise<number> {
    if (!newPassphrase || newPassphrase.length < 6) {
      throw new Error('عبارة المرور الجديدة يجب أن تكون 6 أحرف على الأقل.');
    }
    const existingCanary = await this.db.getMeta<string>('vault_canary');
    if (existingCanary) {
      const ok = await verifyVaultCanary(existingCanary, oldPassphrase);
      if (!ok) throw new Error('عبارة المرور الحالية غير صحيحة.');
    }

    const accounts = await this.db.getAll<DigitalAccount>('accounts');
    const reencrypted: DigitalAccount[] = [];

    for (const acc of accounts) {
      if (acc.encrypted_credentials && isEncryptedValue(acc.encrypted_credentials)) {
        const plain = await decryptSecret(acc.encrypted_credentials, oldPassphrase);
        const nextEnc = await encryptSecret(plain, newPassphrase);
        reencrypted.push({
          ...acc,
          encrypted_credentials: nextEnc,
          version: acc.version + 1,
          updated_at: nowIso(),
        });
      }
    }

    for (const acc of reencrypted) {
      await this.saveAndQueue('accounts', 'account', acc, acc.version - 1);
    }

    const newCanary = await createVaultCanary(newPassphrase);
    await this.db.setMeta('vault_canary', newCanary);
    this.vaultPassphrase = newPassphrase;
    await this.logActivity('vault_rotate', 'activity', null, `تغيير عبارة مرور الخزينة وإعادة تشفير ${reencrypted.length} حساباً`);
    this.broadcastLocalChange();
    void this.syncNow();
    return reencrypted.length;
  }

  isVaultUnlocked(): boolean {
    return Boolean(this.vaultPassphrase);
  }

  async revealAccountPassword(account: DigitalAccount): Promise<string> {
    if (!account.encrypted_credentials) return '';
    if (!this.vaultPassphrase) {
      throw new Error('يرجى فتح خزينة كلمات المرور أولاً بعبارة المرور الخاصة بك.');
    }
    return decryptSecret(account.encrypted_credentials, this.vaultPassphrase);
  }

  private notifyChange(): void {
    for (const cb of this.listeners) cb();
  }

  private broadcastLocalChange(): void {
    this.notifyChange();
    this.channel?.postMessage({ type: 'refresh', at: nowIso() });
  }

  async loadSnapshot(): Promise<StoreSnapshot> {
    return this.db.loadSnapshot();
  }

  async getPendingOutboxCount(): Promise<number> {
    return (await this.db.getOutbox()).length;
  }

  async getConflicts(): Promise<SyncConflict[]> {
    return this.db.getConflicts();
  }

  async resolveConflict(conflictId: string, strategy: 'keep_local' | 'keep_remote'): Promise<void> {
    const conflicts = await this.db.getConflicts();
    const conflict = conflicts.find((c) => c.id === conflictId);
    if (!conflict) return;

    const storeMap: Record<EntityType, StoreName> = {
      supplier: 'suppliers',
      customer: 'customers',
      account: 'accounts',
      account_history: 'accountHistory',
      purchase: 'purchases',
      sale: 'sales',
      payment: 'payments',
      expense: 'expenses',
      invoice: 'invoices',
      notification: 'notifications',
      activity: 'activityLogs',
    };

    const store = storeMap[conflict.entity_type];
    const isLocalDelete = Object.keys(conflict.local_record).length === 0;

    if (strategy === 'keep_local' && isLocalDelete) {
      await this.db.deleteRecord(store, conflict.entity_id);
      await this.db.enqueueOutbox({
        op_id: crypto.randomUUID(),
        entity_type: conflict.entity_type,
        entity_id: conflict.entity_id,
        op_type: 'delete',
        payload: null,
        base_version: Number(conflict.remote_record.version ?? 1),
        created_at: nowIso(),
        retry_count: 0,
        last_error: null,
      });
    } else {
      const chosen = strategy === 'keep_local' ? conflict.local_record : conflict.remote_record;
      const remoteVer = Number(conflict.remote_record.version ?? 1);
      const updated = {
        ...chosen,
        id: conflict.entity_id,
        version: strategy === 'keep_local' ? remoteVer + 1 : remoteVer,
        updated_at: nowIso(),
      };
      await this.db.putRecord(store, updated);
      if (strategy === 'keep_local') {
        await this.db.enqueueOutbox({
          op_id: crypto.randomUUID(),
          entity_type: conflict.entity_type,
          entity_id: conflict.entity_id,
          op_type: 'upsert',
          payload: updated,
          base_version: remoteVer,
          created_at: nowIso(),
          retry_count: 0,
          last_error: null,
        });
      }
    }

    await this.db.removeConflict(conflictId);
    this.broadcastLocalChange();
    void this.syncNow();
  }

  async syncNow() {
    const res = await this.syncEngine.syncNow();
    this.notifyChange();
    return res;
  }

  private async logActivity(
    action: string,
    entityType: EntityType,
    entityId: string | null,
    summary: string,
    beforeData: Record<string, unknown> | null = null,
    afterData: Record<string, unknown> | null = null
  ): Promise<void> {
    const log: ActivityLog = {
      id: crypto.randomUUID(),
      action,
      entity_type: entityType,
      entity_id: entityId,
      summary,
      before_data: sanitizeForLog(beforeData) as Record<string, unknown> | null,
      after_data: sanitizeForLog(afterData) as Record<string, unknown> | null,
      created_at: nowIso(),
    };
    await this.db.putRecord('activityLogs', log);
    await this.db.enqueueOutbox({
      op_id: crypto.randomUUID(),
      entity_type: 'activity',
      entity_id: log.id,
      op_type: 'upsert',
      payload: log as unknown as Record<string, unknown>,
      base_version: 0,
      created_at: nowIso(),
      retry_count: 0,
      last_error: null,
    });
  }

  private async appendAccountHistory(entry: AccountStatusHistoryEntry): Promise<void> {
    await this.db.putRecord('accountHistory', entry);
    await this.db.enqueueOutbox({
      op_id: crypto.randomUUID(),
      entity_type: 'account_history',
      entity_id: entry.id,
      op_type: 'upsert',
      payload: entry as unknown as Record<string, unknown>,
      base_version: 0,
      created_at: nowIso(),
      retry_count: 0,
      last_error: null,
    });
  }

  private async saveAndQueue<T extends { id: string; version: number }>(
    store: StoreName,
    entityType: EntityType,
    record: T,
    baseVersion: number
  ): Promise<T> {
    await this.db.putRecord(store, record);
    await this.db.enqueueOutbox({
      op_id: crypto.randomUUID(),
      entity_type: entityType,
      entity_id: record.id,
      op_type: 'upsert',
      payload: record as unknown as Record<string, unknown>,
      base_version: baseVersion,
      created_at: nowIso(),
      retry_count: 0,
      last_error: null,
    });
    return record;
  }

  // ---- Suppliers ----
  async createSupplier(input: {
    platform_name: string;
    contact_name?: string;
    phone?: string;
    contact_info?: string;
    notes?: string;
  }): Promise<Supplier> {
    if (!input.platform_name.trim()) throw new Error('يرجى إدخال اسم المنصة أو المورد.');
    const now = nowIso();
    const supplier: Supplier = {
      id: crypto.randomUUID(),
      platform_name: input.platform_name.trim(),
      contact_name: (input.contact_name ?? '').trim(),
      phone: (input.phone ?? '').trim(),
      contact_info: (input.contact_info ?? '').trim(),
      notes: (input.notes ?? '').trim(),
      version: 1,
      created_at: now,
      updated_at: now,
    };
    await this.saveAndQueue('suppliers', 'supplier', supplier, 0);
    await this.logActivity('create', 'supplier', supplier.id, `إضافة مورد: ${supplier.platform_name}`, null, supplier as unknown as Record<string, unknown>);
    this.broadcastLocalChange();
    void this.syncNow();
    return supplier;
  }

  // ---- Customers ----
  async createCustomer(input: { name?: string; phone?: string; notes?: string }): Promise<Customer> {
    const rawName = (input.name ?? '').trim();
    const rawPhone = (input.phone ?? '').trim();
    const resolvedName = rawName || rawPhone || 'عميل جديد';
    const now = nowIso();
    const customer: Customer = {
      id: crypto.randomUUID(),
      name: resolvedName,
      phone: rawPhone,
      normalized_phone: normalizePhone(rawPhone),
      notes: (input.notes ?? '').trim(),
      communication_log: [],
      after_sales_log: [],
      version: 1,
      created_at: now,
      updated_at: now,
    };
    await this.saveAndQueue('customers', 'customer', customer, 0);
    await this.logActivity('create', 'customer', customer.id, `تسجيل عميل جديد: ${customer.name}`, null, customer as unknown as Record<string, unknown>);
    this.broadcastLocalChange();
    void this.syncNow();
    return customer;
  }

  async appendCustomerLog(
    customerId: string,
    logType: 'communication_log' | 'after_sales_log',
    note: string
  ): Promise<void> {
    const customer = await this.db.getById<Customer>('customers', customerId);
    if (!customer) throw new Error('العميل غير موجود.');
    const entry = { id: crypto.randomUUID(), date: nowIso(), note: note.trim() };
    const updated: Customer = {
      ...customer,
      [logType]: [entry, ...customer[logType]],
      version: customer.version + 1,
      updated_at: nowIso(),
    };
    await this.saveAndQueue('customers', 'customer', updated, customer.version);
    await this.logActivity('update', 'customer', customer.id, `إضافة ملاحظة متابعة للعميل: ${customer.name}`);
    this.broadcastLocalChange();
    void this.syncNow();
  }

  // ---- Digital Accounts ----
  async createAccount(input: {
    platform: string;
    product_type: string;
    supplier_id: string | null;
    account_kind: AccountKind;
    purchase_cost: number;
    currency: Currency;
    fx_rate_to_ils?: number | null;
    purchase_date: string;
    start_date?: string | null;
    end_date?: string | null;
    total_seats: number;
    login_email?: string;
    plaintext_password?: string;
    delivery_details?: string;
    notes?: string;
    create_purchase_record?: boolean;
    paid_to_supplier?: number;
    payment_method?: PaymentMethod;
  }): Promise<DigitalAccount> {
    assertFiniteNonNegative(Number(input.purchase_cost), 'تكلفة الشراء');
    const validFx = assertOptionalFx(input.fx_rate_to_ils);
    if (input.start_date && input.end_date && input.end_date < input.start_date) {
      throw new Error('تاريخ انتهاء الاشتراك لا يمكن أن يكون قبل تاريخ البداية.');
    }

    const now = nowIso();
    const totalSeats = input.account_kind === 'personal' ? 1 : Math.max(1, Math.floor(input.total_seats));

    let encryptedCreds = '';
    if (input.plaintext_password && input.plaintext_password.trim()) {
      if (!this.vaultPassphrase) {
        throw new Error('لحفظ كلمة مرور الحساب بشكل مشفر، يرجى تعيين/فتح عبارة مرور الخزينة أولاً.');
      }
      encryptedCreds = await encryptSecret(input.plaintext_password.trim(), this.vaultPassphrase);
    }

    const draft: DigitalAccount = {
      id: crypto.randomUUID(),
      platform: input.platform.trim(),
      product_type: input.product_type.trim(),
      supplier_id: input.supplier_id || null,
      account_kind: input.account_kind,
      status: 'available',
      purchase_cost: Number(input.purchase_cost),
      currency: input.currency,
      fx_rate_to_ils: validFx,
      purchase_date: input.purchase_date || todayIso(),
      start_date: input.start_date || null,
      end_date: input.end_date || null,
      total_seats: totalSeats,
      sold_seats: 0,
      login_email: (input.login_email ?? '').trim(),
      encrypted_credentials: encryptedCreds,
      delivery_details: (input.delivery_details ?? '').trim(),
      notes: (input.notes ?? '').trim(),
      follow_up_log: [],
      version: 1,
      created_at: now,
      updated_at: now,
    };
    draft.status = deriveAccountStatus(draft, todayIso());

    await this.saveAndQueue('accounts', 'account', draft, 0);
    await this.appendAccountHistory({
      id: crypto.randomUUID(),
      account_id: draft.id,
      previous_status: null,
      new_status: draft.status,
      reason: 'إنشاء الحساب في المخزون',
      changed_at: now,
    });
    await this.logActivity(
      'create',
      'account',
      draft.id,
      `إضافة حساب رقمي: ${draft.platform} (${draft.product_type})`,
      null,
      draft as unknown as Record<string, unknown>
    );

    if (input.create_purchase_record && draft.supplier_id) {
      await this.createPurchase({
        supplier_id: draft.supplier_id,
        account_id: draft.id,
        customer_id: null,
        purpose: 'stock',
        item_name: `${draft.platform} — ${draft.product_type}`,
        quantity: 1,
        total_cost: draft.purchase_cost,
        currency: draft.currency,
        fx_rate_to_ils: draft.fx_rate_to_ils,
        purchase_date: draft.purchase_date,
        initial_paid: input.paid_to_supplier ?? draft.purchase_cost,
        payment_method: input.payment_method ?? 'bank_transfer',
      });
    }

    await this.refreshNotifications();
    this.broadcastLocalChange();
    void this.syncNow();
    return draft;
  }

  async updateAccountStatus(accountId: string, newStatus: AccountStatus, reason: string): Promise<void> {
    const acc = await this.db.getById<DigitalAccount>('accounts', accountId);
    if (!acc) throw new Error('الحساب غير موجود.');
    const updated: DigitalAccount = {
      ...acc,
      status: newStatus,
      version: acc.version + 1,
      updated_at: nowIso(),
    };
    await this.saveAndQueue('accounts', 'account', updated, acc.version);
    await this.appendAccountHistory({
      id: crypto.randomUUID(),
      account_id: acc.id,
      previous_status: acc.status,
      new_status: newStatus,
      reason: reason.trim() || 'تحديث حالة الحساب',
      changed_at: nowIso(),
    });
    await this.logActivity(
      'status_change',
      'account',
      acc.id,
      `تغيير حالة الحساب ${acc.platform} من ${acc.status} إلى ${newStatus}`,
      { status: acc.status },
      { status: newStatus, reason }
    );
    await this.refreshNotifications();
    this.broadcastLocalChange();
    void this.syncNow();
  }

  // ---- Purchases ----
  async createPurchase(input: {
    supplier_id: string;
    account_id?: string | null;
    customer_id?: string | null;
    purpose: PurchasePurpose;
    item_name: string;
    quantity: number;
    total_cost: number;
    currency: Currency;
    fx_rate_to_ils?: number | null;
    purchase_date: string;
    invoice_number?: string;
    notes?: string;
    initial_paid?: number;
    payment_method?: PaymentMethod;
  }): Promise<Purchase> {
    assertFiniteNonNegative(Number(input.total_cost), 'تكلفة الشراء');
    const validFx = assertOptionalFx(input.fx_rate_to_ils);
    if (input.initial_paid !== undefined) {
      assertFiniteNonNegative(Number(input.initial_paid), 'المبلغ المدفوع للمورد');
      if (Number(input.initial_paid) > Number(input.total_cost) + 0.005) {
        throw new Error('المبلغ المدفوع للمورد لا يمكن أن يتجاوز إجمالي التكلفة.');
      }
    }

    const now = nowIso();
    const purchase: Purchase = {
      id: crypto.randomUUID(),
      supplier_id: input.supplier_id,
      account_id: input.account_id ?? null,
      customer_id: input.customer_id ?? null,
      purpose: input.purpose,
      item_name: input.item_name.trim(),
      quantity: Math.max(1, Math.floor(input.quantity)),
      total_cost: Number(input.total_cost),
      currency: input.currency,
      fx_rate_to_ils: validFx,
      purchase_date: input.purchase_date || todayIso(),
      invoice_number: (input.invoice_number ?? '').trim(),
      notes: (input.notes ?? '').trim(),
      version: 1,
      created_at: now,
      updated_at: now,
    };
    await this.saveAndQueue('purchases', 'purchase', purchase, 0);
    await this.logActivity('create', 'purchase', purchase.id, `تسجيل شراء: ${purchase.item_name}`, null, purchase as unknown as Record<string, unknown>);

    if (input.initial_paid && input.initial_paid > 0) {
      await this.recordPayment({
        direction: 'outgoing',
        target_type: 'purchase',
        purchase_id: purchase.id,
        supplier_id: purchase.supplier_id,
        amount: input.initial_paid,
        currency: purchase.currency,
        fx_rate_to_ils: purchase.fx_rate_to_ils,
        payment_method: input.payment_method ?? 'bank_transfer',
        payment_date: purchase.purchase_date,
        notes: `دفعة عند الشراء: ${purchase.item_name}`,
      });
    }

    await this.refreshNotifications();
    this.broadcastLocalChange();
    void this.syncNow();
    return purchase;
  }

  // ---- Sales & Delivery ----
  async createSale(input: {
    customer_id: string;
    account_id: string | null;
    source_type: SaleSourceType;
    department?: SaleDepartment;
    meta?: SaleDepartmentMeta;
    service_name: string;
    seats_sold: number;
    sale_price: number;
    cost_basis?: number;
    currency: Currency;
    fx_rate_to_ils?: number | null;
    sale_date: string;
    delivery_details?: string;
    notes?: string;
    initial_paid: number;
    payment_method: PaymentMethod;
    create_invoice?: boolean;
  }): Promise<Sale> {
    const salePrice = Number(input.sale_price);
    const initialPaid = Number(input.initial_paid);
    assertFiniteNonNegative(salePrice, 'سعر البيع');
    assertFiniteNonNegative(initialPaid, 'المبلغ المحصّل');
    if (initialPaid > salePrice + 0.005) {
      throw new Error('المبلغ المحصّل لا يمكن أن يتجاوز سعر البيع.');
    }
    const validFx = assertOptionalFx(input.fx_rate_to_ils);

    let costBasis = input.cost_basis !== undefined ? Number(input.cost_basis) : 0;
    assertFiniteNonNegative(costBasis, 'التكلفة');

    if (input.account_id) {
      const account = await this.db.getById<DigitalAccount>('accounts', input.account_id);
      if (!account) throw new Error('الحساب المحدد غير موجود.');
      const updatedAccount = allocateSeats(account, input.seats_sold, todayIso());

      if (input.cost_basis === undefined) {
        const seatCostInAccCurrency = computeSeatCostBasis(account, input.seats_sold);
        if (account.currency === input.currency) {
          costBasis = seatCostInAccCurrency;
        } else if (input.currency === 'ILS' && account.fx_rate_to_ils && account.fx_rate_to_ils > 0) {
          costBasis = Math.round((seatCostInAccCurrency * account.fx_rate_to_ils + Number.EPSILON) * 100) / 100;
        } else {
          throw new Error(
            `عملة البيع (${input.currency}) تختلف عن عملة الحساب (${account.currency}). يرجى إدخال التكلفة بعملة البيع أو تسجيل سعر صرف الحساب أولاً.`
          );
        }
      }

      await this.saveAndQueue('accounts', 'account', updatedAccount, account.version);
      if (updatedAccount.status !== account.status) {
        await this.appendAccountHistory({
          id: crypto.randomUUID(),
          account_id: account.id,
          previous_status: account.status,
          new_status: updatedAccount.status,
          reason: `بيع ${input.seats_sold} مقعد للعميل`,
          changed_at: nowIso(),
        });
      }
    }

    const now = nowIso();
    const sale: Sale = {
      id: crypto.randomUUID(),
      customer_id: input.customer_id,
      account_id: input.account_id,
      source_type: input.source_type,
      department: input.department ?? 'subscriptions',
      meta: input.meta ?? {},
      service_name: input.service_name.trim(),
      seats_sold: Math.max(1, Math.floor(input.seats_sold)),
      sale_price: salePrice,
      cost_basis: costBasis,
      currency: input.currency,
      fx_rate_to_ils: validFx,
      sale_date: input.sale_date || todayIso(),
      delivery_details: (input.delivery_details ?? '').trim(),
      status: 'active',
      reversed_reason: '',
      notes: (input.notes ?? '').trim(),
      version: 1,
      created_at: now,
      updated_at: now,
    };

    await this.saveAndQueue('sales', 'sale', sale, 0);
    await this.logActivity('create', 'sale', sale.id, `تسجيل بيع: ${sale.service_name} بقيمة ${sale.sale_price} ${sale.currency}`, null, sale as unknown as Record<string, unknown>);

    if (initialPaid > 0) {
      await this.recordPayment({
        direction: 'incoming',
        target_type: 'sale',
        sale_id: sale.id,
        customer_id: sale.customer_id,
        amount: initialPaid,
        currency: sale.currency,
        fx_rate_to_ils: sale.fx_rate_to_ils,
        payment_method: input.payment_method,
        payment_date: sale.sale_date,
        notes: `دفعة لعملية بيع: ${sale.service_name}`,
      });
    }

    if (input.create_invoice) {
      await this.createInvoice({
        invoice_type: 'sale',
        sale_id: sale.id,
        customer_id: sale.customer_id,
        amount: sale.sale_price,
        currency: sale.currency,
        issued_date: sale.sale_date,
        notes: sale.service_name,
      });
    }

    await this.refreshNotifications();
    this.broadcastLocalChange();
    void this.syncNow();
    return sale;
  }

  async updateSaleMeta(
    saleId: string,
    patch: Partial<SaleDepartmentMeta>,
    summaryText?: string
  ): Promise<Sale> {
    const existing = await this.db.getById<Sale>('sales', saleId);
    if (!existing) throw new Error('العملية غير موجودة.');
    const updated: Sale = {
      ...existing,
      meta: { ...(existing.meta ?? {}), ...patch },
      version: existing.version + 1,
      updated_at: nowIso(),
    };
    await this.saveAndQueue('sales', 'sale', updated, existing.version);
    await this.logActivity(
      'update',
      'sale',
      updated.id,
      summaryText || `تحديث حالة المشروع/الحملة: ${updated.service_name}`
    );
    this.broadcastLocalChange();
    void this.syncNow();
    return updated;
  }

  /**
   * Reverses a sale atomically: marks reversed, restores account seats + history,
   * and records an offsetting outgoing `sale_refund` payment for collected cash by default
   * so cash flow never retains phantom income.
   */
  async reverseSale(
    saleId: string,
    reason: string,
    options: { refundCollected?: boolean; paymentMethod?: PaymentMethod } = {}
  ): Promise<void> {
    const sale = await this.db.getById<Sale>('sales', saleId);
    if (!sale || sale.status === 'reversed') return;

    const { refundCollected = true, paymentMethod = 'bank_transfer' } = options;
    const allPayments = await this.db.getAll<Payment>('payments');
    const netCollected = getSalePaidAmount(sale, allPayments);

    const updated: Sale = {
      ...sale,
      status: 'reversed',
      reversed_reason: reason.trim() || 'عكس محاسبي',
      version: sale.version + 1,
      updated_at: nowIso(),
    };
    await this.saveAndQueue('sales', 'sale', updated, sale.version);

    if (refundCollected && netCollected > 0) {
      await this.recordPayment({
        direction: 'outgoing',
        target_type: 'sale_refund',
        sale_id: sale.id,
        customer_id: sale.customer_id,
        amount: netCollected,
        currency: sale.currency,
        fx_rate_to_ils: sale.fx_rate_to_ils,
        payment_method: paymentMethod,
        payment_date: todayIso(),
        idempotency_key: `refund:${sale.id}:${updated.version}`,
        notes: `استرداد عكس بيع: ${sale.service_name} (${updated.reversed_reason})`,
      });
    }

    if (sale.account_id) {
      const acc = await this.db.getById<DigitalAccount>('accounts', sale.account_id);
      if (acc) {
        const restored = releaseSeats(acc, sale.seats_sold, todayIso());
        await this.saveAndQueue('accounts', 'account', restored, acc.version);
        await this.appendAccountHistory({
          id: crypto.randomUUID(),
          account_id: acc.id,
          previous_status: acc.status,
          new_status: restored.status,
          reason: `إرجاع ${sale.seats_sold} مقعد بعد عكس البيع (${updated.reversed_reason})`,
          changed_at: nowIso(),
        });
      }
    }

    await this.logActivity(
      'reverse',
      'sale',
      sale.id,
      `عكس محاسبي لعملية البيع: ${sale.service_name}`,
      { status: 'active', collected: netCollected },
      { status: 'reversed', reason: updated.reversed_reason, refunded: refundCollected ? netCollected : 0 }
    );
    await this.refreshNotifications();
    this.broadcastLocalChange();
    void this.syncNow();
  }

  // ---- Payments (Idempotent + Overpayment & Currency Guards) ----
  async recordPayment(input: {
    direction: PaymentDirection;
    target_type: PaymentTargetType;
    sale_id?: string | null;
    purchase_id?: string | null;
    customer_id?: string | null;
    supplier_id?: string | null;
    amount: number;
    currency: Currency;
    fx_rate_to_ils?: number | null;
    payment_method: PaymentMethod;
    payment_date?: string;
    idempotency_key?: string;
    notes?: string;
  }): Promise<Payment> {
    const amount = Number(input.amount);
    assertFinitePositive(amount, 'مبلغ الدفعة');
    const validFx = assertOptionalFx(input.fx_rate_to_ils);

    const idemKey = input.idempotency_key || crypto.randomUUID();
    const allPayments = await this.db.getAll<Payment>('payments');
    const existing = allPayments.find((p) => p.idempotency_key === idemKey);
    if (existing) return existing;

    // Guard against currency mismatch and overpayment on linked sales/purchases
    if (input.target_type === 'sale' && input.sale_id) {
      const sale = await this.db.getById<Sale>('sales', input.sale_id);
      if (!sale) throw new Error('عملية البيع غير موجودة.');
      if (sale.status === 'reversed') throw new Error('لا يمكن تسجيل تحصيل على عملية بيع معكوسة.');
      if (sale.currency !== input.currency) {
        throw new Error(`عملة الدفعة (${input.currency}) يجب أن تطابق عملة البيع (${sale.currency}).`);
      }
      const { remaining } = getSalePaymentStatus(sale, allPayments);
      if (amount > remaining + 0.005) {
        throw new Error(`مبلغ الدفعة (${amount}) يتجاوز المتبقي على عملية البيع (${remaining}).`);
      }
    }

    if (input.target_type === 'purchase' && input.purchase_id) {
      const purchase = await this.db.getById<Purchase>('purchases', input.purchase_id);
      if (!purchase) throw new Error('عملية الشراء غير موجودة.');
      if (purchase.currency !== input.currency) {
        throw new Error(`عملة السداد (${input.currency}) يجب أن تطابق عملة الشراء (${purchase.currency}).`);
      }
      const { remaining } = getPurchasePaymentStatus(purchase, allPayments);
      if (amount > remaining + 0.005) {
        throw new Error(`مبلغ السداد (${amount}) يتجاوز المتبقي للمورد (${remaining}).`);
      }
    }

    const now = nowIso();
    const payment: Payment = {
      id: crypto.randomUUID(),
      direction: input.direction,
      target_type: input.target_type,
      sale_id: input.sale_id ?? null,
      purchase_id: input.purchase_id ?? null,
      customer_id: input.customer_id ?? null,
      supplier_id: input.supplier_id ?? null,
      amount,
      currency: input.currency,
      fx_rate_to_ils: validFx,
      payment_method: input.payment_method,
      payment_date: input.payment_date || todayIso(),
      idempotency_key: idemKey,
      notes: (input.notes ?? '').trim(),
      version: 1,
      created_at: now,
      updated_at: now,
    };

    await this.saveAndQueue('payments', 'payment', payment, 0);
    await this.logActivity(
      'payment',
      'payment',
      payment.id,
      `${payment.direction === 'incoming' ? 'تحصيل دفعة' : 'دفع مبلغ'} ${payment.amount} ${payment.currency}`,
      null,
      payment as unknown as Record<string, unknown>
    );
    await this.refreshNotifications();
    this.broadcastLocalChange();
    void this.syncNow();
    return payment;
  }

  // ---- Expenses ----
  async createExpense(input: {
    category: string;
    description: string;
    amount: number;
    currency: Currency;
    fx_rate_to_ils?: number | null;
    payment_method: PaymentMethod;
    expense_date?: string;
    receipt_ref?: string;
    notes?: string;
  }): Promise<Expense> {
    const amount = Number(input.amount);
    assertFinitePositive(amount, 'مبلغ المصروف');
    const validFx = assertOptionalFx(input.fx_rate_to_ils);

    const now = nowIso();
    const expense: Expense = {
      id: crypto.randomUUID(),
      category: input.category.trim(),
      description: input.description.trim(),
      amount,
      currency: input.currency,
      fx_rate_to_ils: validFx,
      payment_method: input.payment_method,
      expense_date: input.expense_date || todayIso(),
      receipt_ref: (input.receipt_ref ?? '').trim(),
      notes: (input.notes ?? '').trim(),
      version: 1,
      created_at: now,
      updated_at: now,
    };
    await this.saveAndQueue('expenses', 'expense', expense, 0);
    await this.logActivity('create', 'expense', expense.id, `تسجيل مصروف: ${expense.description} (${expense.amount} ${expense.currency})`, null, expense as unknown as Record<string, unknown>);
    this.broadcastLocalChange();
    void this.syncNow();
    return expense;
  }

  // ---- Optional Invoices (Collision-free numbering across offline devices) ----
  async createInvoice(input: {
    invoice_type: 'sale' | 'purchase';
    sale_id?: string | null;
    purchase_id?: string | null;
    customer_id?: string | null;
    supplier_id?: string | null;
    amount: number;
    currency: Currency;
    issued_date?: string;
    notes?: string;
  }): Promise<Invoice> {
    assertFiniteNonNegative(Number(input.amount), 'قيمة الفاتورة');
    const now = nowIso();
    const count = (await this.db.getAll<Invoice>('invoices')).length + 1;
    const uniqueSuffix = crypto.randomUUID().slice(0, 4).toUpperCase();
    const invoice: Invoice = {
      id: crypto.randomUUID(),
      invoice_number: `INV-${new Date().getFullYear()}-${String(count).padStart(4, '0')}-${uniqueSuffix}`,
      invoice_type: input.invoice_type,
      sale_id: input.sale_id ?? null,
      purchase_id: input.purchase_id ?? null,
      customer_id: input.customer_id ?? null,
      supplier_id: input.supplier_id ?? null,
      amount: Number(input.amount),
      currency: input.currency,
      issued_date: input.issued_date || todayIso(),
      notes: (input.notes ?? '').trim(),
      version: 1,
      created_at: now,
      updated_at: now,
    };
    await this.saveAndQueue('invoices', 'invoice', invoice, 0);
    await this.logActivity('create', 'invoice', invoice.id, `إصدار فاتورة اختيارية ${invoice.invoice_number}`);
    this.broadcastLocalChange();
    void this.syncNow();
    return invoice;
  }

  // ---- Hard Delete with Referential Integrity ----
  async hardDelete(entityType: EntityType, entityId: string, displayName: string): Promise<void> {
    const snapshot = await this.db.loadSnapshot();
    const check = checkDeleteIntegrity(entityType, entityId, snapshot);
    if (!check.canDelete) {
      throw new Error(`لا يمكن الحذف النهائي لسلامة البيانات:\n- ${check.blockers.join('\n- ')}`);
    }

    const storeMap: Record<EntityType, StoreName> = {
      supplier: 'suppliers',
      customer: 'customers',
      account: 'accounts',
      account_history: 'accountHistory',
      purchase: 'purchases',
      sale: 'sales',
      payment: 'payments',
      expense: 'expenses',
      invoice: 'invoices',
      notification: 'notifications',
      activity: 'activityLogs',
    };

    const store = storeMap[entityType];
    const existing = await this.db.getById<Record<string, unknown>>(store, entityId);
    await this.db.deleteRecord(store, entityId);

    // Clean up orphaned local accountHistory rows when deleting an account
    if (entityType === 'account') {
      const historyRows = snapshot.accountHistory.filter((h) => h.account_id === entityId);
      for (const h of historyRows) {
        await this.db.deleteRecord('accountHistory', h.id);
      }
    }

    await this.db.enqueueOutbox({
      op_id: crypto.randomUUID(),
      entity_type: entityType,
      entity_id: entityId,
      op_type: 'delete',
      payload: null,
      base_version: Number(existing?.version ?? 1),
      created_at: nowIso(),
      retry_count: 0,
      last_error: null,
    });
    await this.logActivity('delete', entityType, entityId, `حذف نهائي: ${displayName}`, existing ?? null, null);
    await this.refreshNotifications();
    this.broadcastLocalChange();
    void this.syncNow();
  }

  // ---- Notifications (Synced to Cloud) ----
  async refreshNotifications(): Promise<void> {
    const snapshot = await this.db.loadSnapshot();
    const generated = generateNotifications(snapshot, todayIso());
    const existingIds = new Set(snapshot.notifications.map((n) => n.id));
    for (const notif of generated) {
      if (!existingIds.has(notif.id)) {
        await this.saveAndQueue('notifications', 'notification', notif, 0);
      }
    }
  }

  async markNotificationRead(id: string): Promise<void> {
    const notif = await this.db.getById<AppNotification>('notifications', id);
    if (!notif || notif.is_read) return;
    const updated: AppNotification = {
      ...notif,
      is_read: true,
      version: (notif.version ?? 1) + 1,
      updated_at: nowIso(),
    };
    await this.saveAndQueue('notifications', 'notification', updated, notif.version ?? 1);
    this.broadcastLocalChange();
    void this.syncNow();
  }

  async markAllNotificationsRead(): Promise<void> {
    const all = await this.db.getAll<AppNotification>('notifications');
    for (const n of all) {
      if (!n.is_read) {
        const updated: AppNotification = {
          ...n,
          is_read: true,
          version: (n.version ?? 1) + 1,
          updated_at: nowIso(),
        };
        await this.saveAndQueue('notifications', 'notification', updated, n.version ?? 1);
      }
    }
    this.broadcastLocalChange();
    void this.syncNow();
  }

  // ---- Encrypted Backup & Validated Restore ----
  async exportBackupJson(): Promise<string> {
    const snapshot = await this.db.loadSnapshot();
    return JSON.stringify(
      {
        app: 'MOJITAL_DAFTER',
        schema_version: 1,
        exported_at: nowIso(),
        data: snapshot,
      },
      null,
      2
    );
  }

  async importBackupJson(rawJson: string): Promise<{ counts: Record<string, number> }> {
    const parsed = JSON.parse(rawJson);
    const { data } = validateBackupEnvelope(parsed);
    await this.db.clearSyncState();
    await this.db.restoreSnapshot(data);
    await this.logActivity('restore', 'activity', null, 'استعادة نسخة احتياطية كاملة للنظام (مع تصفير طابور المزامنة القديم)');
    this.broadcastLocalChange();
    return {
      counts: {
        customers: data.customers.length,
        accounts: data.accounts.length,
        sales: data.sales.length,
        payments: data.payments.length,
      },
    };
  }
}

export const dafterRepo = new DafterRepository();
