import type { EntityType, OutboxOperation, SyncConflict, SyncStatus } from '../domain/types';
import type { DafterDb, StoreName } from './db';

export type PushResult =
  | { status: 'applied'; serverVersion: number }
  | { status: 'duplicate' }
  | { status: 'conflict'; remoteRecord: Record<string, unknown> }
  | { status: 'error'; message: string };

export interface DeltaChange {
  entity_type: EntityType;
  record: Record<string, unknown> & { id: string };
}

export interface DeltaDeletion {
  entity_type: EntityType;
  entity_id: string;
}

export interface RemoteSyncAdapter {
  pushOperation(op: OutboxOperation): Promise<PushResult>;
  pullDelta(sinceCursor: string | null): Promise<{
    changes: DeltaChange[];
    deletions?: DeltaDeletion[];
    serverCursor: string | null;
  }>;
}

const ENTITY_TO_STORE: Record<EntityType, StoreName> = {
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

export interface SyncRunResult {
  status: SyncStatus;
  pushed: number;
  pulled: number;
  deleted: number;
  conflicts: number;
  error?: string;
}

export class SyncEngine {
  private isSyncing = false;
  private pendingResync = false;
  private listeners = new Set<(status: SyncStatus) => void>();

  constructor(
    private readonly db: DafterDb,
    private readonly adapter: RemoteSyncAdapter | null
  ) {}

  onStatusChange(cb: (status: SyncStatus) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(status: SyncStatus): void {
    for (const cb of this.listeners) cb(status);
  }

  async syncNow(): Promise<SyncRunResult> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.emit('offline');
      return { status: 'offline', pushed: 0, pulled: 0, deleted: 0, conflicts: 0 };
    }
    if (!this.adapter) {
      this.emit('online');
      return { status: 'online', pushed: 0, pulled: 0, deleted: 0, conflicts: 0 };
    }

    const execute = () => this.runSyncInternal();

    if (typeof navigator !== 'undefined' && 'locks' in navigator && navigator.locks) {
      const result = await navigator.locks.request(
        'mojital_dafter_sync_lock',
        { ifAvailable: true },
        async (lock) => {
          if (!lock) {
            this.pendingResync = true;
            return { status: 'syncing' as SyncStatus, pushed: 0, pulled: 0, deleted: 0, conflicts: 0 };
          }
          return execute();
        }
      );
      if (this.pendingResync && result.status !== 'syncing') {
        this.pendingResync = false;
        return this.syncNow();
      }
      return result;
    }

    const result = await execute();
    if (this.pendingResync) {
      this.pendingResync = false;
      return this.syncNow();
    }
    return result;
  }

  private async runSyncInternal(): Promise<SyncRunResult> {
    if (!this.adapter) {
      return { status: 'online', pushed: 0, pulled: 0, deleted: 0, conflicts: 0 };
    }
    if (this.isSyncing) {
      this.pendingResync = true;
      return { status: 'syncing', pushed: 0, pulled: 0, deleted: 0, conflicts: 0 };
    }

    this.isSyncing = true;
    this.emit('syncing');

    let pushed = 0;
    let pulled = 0;
    let deleted = 0;
    let conflicts = 0;
    let pushError: string | undefined;

    try {
      // 1. Flush outbox in strict monotonic causal order
      const queue = await this.db.getOutbox();
      for (const op of queue) {
        const res = await this.adapter.pushOperation(op);
        if (res.status === 'applied' || res.status === 'duplicate') {
          await this.db.removeOutbox(op.op_id);
          pushed++;
        } else if (res.status === 'conflict') {
          const conflict: SyncConflict = {
            id: `${op.entity_type}:${op.entity_id}`,
            entity_type: op.entity_type,
            entity_id: op.entity_id,
            local_record: op.payload ?? {},
            remote_record: res.remoteRecord,
            detected_at: new Date().toISOString(),
          };
          await this.db.saveConflict(conflict);
          await this.db.removeOutbox(op.op_id);
          conflicts++;
        } else {
          // Never allow non-critical derived notifications or activity logs to head-of-line block
          // core business writes (customers, sales, payments, accounts, expenses).
          if (op.entity_type === 'notification' || op.entity_type === 'activity') {
            if (op.retry_count >= 1) {
              await this.db.removeOutbox(op.op_id);
            } else {
              await this.db.enqueueOutbox({
                ...op,
                retry_count: op.retry_count + 1,
                last_error: res.message,
              });
            }
            continue;
          }

          await this.db.enqueueOutbox({
            ...op,
            retry_count: op.retry_count + 1,
            last_error: res.message,
          });
          pushError = res.message;
          // Stop pushing dependent ops to preserve causal FK order, but still pull remote delta!
          break;
        }
      }

      // 2. Pull delta changes & hard-delete tombstones from cloud
      const cursor = (await this.db.getMeta<string>('last_sync_cursor')) ?? null;
      const delta = await this.adapter.pullDelta(cursor);

      for (const change of delta.changes) {
        const store = ENTITY_TO_STORE[change.entity_type];
        if (!store) continue;
        await this.db.putRecord(store, change.record);
        pulled++;
      }

      for (const del of delta.deletions ?? []) {
        const store = ENTITY_TO_STORE[del.entity_type];
        if (!store) continue;
        await this.db.deleteRecord(store, del.entity_id);
        deleted++;
      }

      if (delta.serverCursor) {
        await this.db.setMeta('last_sync_cursor', delta.serverCursor);
      }
      await this.db.setMeta('last_sync_at', new Date().toISOString());

      const existingConflicts = await this.db.getConflicts();
      const finalStatus: SyncStatus = pushError
        ? 'error'
        : existingConflicts.length > 0
          ? 'conflict'
          : 'synced';
      this.emit(finalStatus);
      return {
        status: finalStatus,
        pushed,
        pulled,
        deleted,
        conflicts: existingConflicts.length,
        error: pushError,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'خطأ غير متوقع في المزامنة';
      this.emit('error');
      return { status: 'error', pushed, pulled, deleted, conflicts, error: message };
    } finally {
      this.isSyncing = false;
    }
  }
}
