import type {
  AccountStatusHistoryEntry,
  ActivityLog,
  AppNotification,
  Customer,
  DigitalAccount,
  Expense,
  Invoice,
  OutboxOperation,
  Payment,
  Purchase,
  Sale,
  StoreSnapshot,
  Supplier,
  SyncConflict,
} from '../domain/types';

export type StoreName =
  | 'suppliers'
  | 'customers'
  | 'accounts'
  | 'accountHistory'
  | 'purchases'
  | 'sales'
  | 'payments'
  | 'expenses'
  | 'invoices'
  | 'notifications'
  | 'activityLogs';

const DOMAIN_STORES: StoreName[] = [
  'suppliers',
  'customers',
  'accounts',
  'accountHistory',
  'purchases',
  'sales',
  'payments',
  'expenses',
  'invoices',
  'notifications',
  'activityLogs',
];

export interface DafterDb {
  getAll<T = Record<string, unknown>>(store: StoreName): Promise<T[]>;
  getById<T = Record<string, unknown>>(store: StoreName, id: string): Promise<T | undefined>;
  putRecord<T extends { id: string }>(store: StoreName, record: T): Promise<void>;
  deleteRecord(store: StoreName, id: string): Promise<void>;
  clearAllDomainStores(): Promise<void>;
  clearSyncState(): Promise<void>;
  loadSnapshot(): Promise<StoreSnapshot>;
  restoreSnapshot(snapshot: StoreSnapshot): Promise<void>;
  enqueueOutbox(op: OutboxOperation): Promise<void>;
  getOutbox(): Promise<OutboxOperation[]>;
  removeOutbox(opId: string): Promise<void>;
  saveConflict(conflict: SyncConflict): Promise<void>;
  getConflicts(): Promise<SyncConflict[]>;
  removeConflict(id: string): Promise<void>;
  getMeta<T = unknown>(key: string): Promise<T | undefined>;
  setMeta(key: string, value: unknown): Promise<void>;
  close(): void;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function createDafterDb(dbName = 'mojital_dafter_v1'): Promise<DafterDb> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      const database = req.result;
      for (const store of DOMAIN_STORES) {
        if (!database.objectStoreNames.contains(store)) {
          database.createObjectStore(store, { keyPath: 'id' });
        }
      }
      if (!database.objectStoreNames.contains('outbox')) {
        database.createObjectStore('outbox', { keyPath: 'op_id' });
      }
      if (!database.objectStoreNames.contains('conflicts')) {
        database.createObjectStore('conflicts', { keyPath: 'id' });
      }
      if (!database.objectStoreNames.contains('sync_meta')) {
        database.createObjectStore('sync_meta', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  let localSeq = 0;

  const api: DafterDb = {
    async getAll<T>(store: StoreName): Promise<T[]> {
      const tx = db.transaction(store, 'readonly');
      return reqToPromise<T[]>(tx.objectStore(store).getAll());
    },
    async getById<T>(store: StoreName, id: string): Promise<T | undefined> {
      const tx = db.transaction(store, 'readonly');
      return reqToPromise<T | undefined>(tx.objectStore(store).get(id));
    },
    async putRecord<T extends { id: string }>(store: StoreName, record: T): Promise<void> {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).put(record);
      await txDone(tx);
    },
    async deleteRecord(store: StoreName, id: string): Promise<void> {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).delete(id);
      await txDone(tx);
    },
    async clearAllDomainStores(): Promise<void> {
      const tx = db.transaction(DOMAIN_STORES, 'readwrite');
      for (const store of DOMAIN_STORES) {
        tx.objectStore(store).clear();
      }
      await txDone(tx);
    },
    async clearSyncState(): Promise<void> {
      const tx = db.transaction(['outbox', 'conflicts', 'sync_meta'], 'readwrite');
      tx.objectStore('outbox').clear();
      tx.objectStore('conflicts').clear();
      tx.objectStore('sync_meta').delete('last_sync_cursor');
      await txDone(tx);
    },
    async loadSnapshot(): Promise<StoreSnapshot> {
      const [
        suppliers,
        customers,
        accounts,
        accountHistory,
        purchases,
        sales,
        payments,
        expenses,
        invoices,
        notifications,
        activityLogs,
      ] = await Promise.all([
        api.getAll<Supplier>('suppliers'),
        api.getAll<Customer>('customers'),
        api.getAll<DigitalAccount>('accounts'),
        api.getAll<AccountStatusHistoryEntry>('accountHistory'),
        api.getAll<Purchase>('purchases'),
        api.getAll<Sale>('sales'),
        api.getAll<Payment>('payments'),
        api.getAll<Expense>('expenses'),
        api.getAll<Invoice>('invoices'),
        api.getAll<AppNotification>('notifications'),
        api.getAll<ActivityLog>('activityLogs'),
      ]);

      // Deduplicate notifications by dedupe_key (preserving read state) & sort strictly newest-first
      const notifByKey = new Map<string, AppNotification>();
      for (const n of notifications) {
        const key = n.dedupe_key || n.id;
        const prev = notifByKey.get(key);
        if (!prev) {
          notifByKey.set(key, n);
        } else {
          const isRead = prev.is_read || n.is_read;
          const newer = n.created_at > prev.created_at ? n : prev;
          notifByKey.set(key, { ...newer, is_read: isRead });
        }
      }
      const sortedNotifications = Array.from(notifByKey.values()).sort((a, b) =>
        b.created_at.localeCompare(a.created_at)
      );

      const byDateDesc = (primaryA: string, primaryB: string, fallbackA: string, fallbackB: string) =>
        primaryB.localeCompare(primaryA) || fallbackB.localeCompare(fallbackA);

      return {
        suppliers: [...suppliers].sort((a, b) => b.created_at.localeCompare(a.created_at)),
        customers: [...customers].sort((a, b) => b.created_at.localeCompare(a.created_at)),
        accounts: [...accounts].sort((a, b) =>
          byDateDesc(a.purchase_date, b.purchase_date, a.created_at, b.created_at)
        ),
        accountHistory: [...accountHistory].sort((a, b) => b.changed_at.localeCompare(a.changed_at)),
        purchases: [...purchases].sort((a, b) =>
          byDateDesc(a.purchase_date, b.purchase_date, a.created_at, b.created_at)
        ),
        sales: [...sales].sort((a, b) =>
          byDateDesc(a.sale_date, b.sale_date, a.created_at, b.created_at)
        ),
        payments: [...payments].sort((a, b) =>
          byDateDesc(a.payment_date, b.payment_date, a.created_at, b.created_at)
        ),
        expenses: [...expenses].sort((a, b) =>
          byDateDesc(a.expense_date, b.expense_date, a.created_at, b.created_at)
        ),
        invoices: [...invoices].sort((a, b) =>
          byDateDesc(a.issued_date, b.issued_date, a.created_at, b.created_at)
        ),
        notifications: sortedNotifications,
        activityLogs: [...activityLogs].sort((a, b) => b.created_at.localeCompare(a.created_at)),
      };
    },
    async restoreSnapshot(snapshot: StoreSnapshot): Promise<void> {
      const tx = db.transaction(DOMAIN_STORES, 'readwrite');
      for (const store of DOMAIN_STORES) {
        tx.objectStore(store).clear();
      }
      const entries: Array<[StoreName, Array<{ id: string }>]> = [
        ['suppliers', snapshot.suppliers ?? []],
        ['customers', snapshot.customers ?? []],
        ['accounts', snapshot.accounts ?? []],
        ['accountHistory', snapshot.accountHistory ?? []],
        ['purchases', snapshot.purchases ?? []],
        ['sales', snapshot.sales ?? []],
        ['payments', snapshot.payments ?? []],
        ['expenses', snapshot.expenses ?? []],
        ['invoices', snapshot.invoices ?? []],
        ['notifications', snapshot.notifications ?? []],
        ['activityLogs', snapshot.activityLogs ?? []],
      ];
      for (const [store, items] of entries) {
        const obj = tx.objectStore(store);
        for (const item of items) obj.put(item);
      }
      await txDone(tx);
    },
    async enqueueOutbox(op: OutboxOperation): Promise<void> {
      const seq = op.seq ?? (Date.now() * 1000 + (++localSeq % 1000));
      const tx = db.transaction('outbox', 'readwrite');
      tx.objectStore('outbox').put({ ...op, seq });
      await txDone(tx);
    },
    async getOutbox(): Promise<OutboxOperation[]> {
      const tx = db.transaction('outbox', 'readonly');
      const items = await reqToPromise<OutboxOperation[]>(tx.objectStore('outbox').getAll());
      return items.sort((a, b) => {
        const seqDiff = (a.seq ?? 0) - (b.seq ?? 0);
        if (seqDiff !== 0) return seqDiff;
        return a.created_at.localeCompare(b.created_at);
      });
    },
    async removeOutbox(opId: string): Promise<void> {
      const tx = db.transaction('outbox', 'readwrite');
      tx.objectStore('outbox').delete(opId);
      await txDone(tx);
    },
    async saveConflict(conflict: SyncConflict): Promise<void> {
      const tx = db.transaction('conflicts', 'readwrite');
      tx.objectStore('conflicts').put(conflict);
      await txDone(tx);
    },
    async getConflicts(): Promise<SyncConflict[]> {
      const tx = db.transaction('conflicts', 'readonly');
      return reqToPromise<SyncConflict[]>(tx.objectStore('conflicts').getAll());
    },
    async removeConflict(id: string): Promise<void> {
      const tx = db.transaction('conflicts', 'readwrite');
      tx.objectStore('conflicts').delete(id);
      await txDone(tx);
    },
    async getMeta<T>(key: string): Promise<T | undefined> {
      const tx = db.transaction('sync_meta', 'readonly');
      const row = await reqToPromise<{ key: string; value: T } | undefined>(
        tx.objectStore('sync_meta').get(key)
      );
      return row?.value;
    },
    async setMeta(key: string, value: unknown): Promise<void> {
      const tx = db.transaction('sync_meta', 'readwrite');
      tx.objectStore('sync_meta').put({ key, value });
      await txDone(tx);
    },
    close(): void {
      db.close();
    },
  };
  return api;
}
