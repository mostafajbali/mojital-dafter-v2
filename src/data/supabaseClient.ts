import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { EntityType, OutboxOperation } from '../domain/types';
import type { DeltaChange, DeltaDeletion, PushResult, RemoteSyncAdapter } from './syncEngine';

const TABLE_BY_ENTITY: Record<EntityType, string> = {
  supplier: 'suppliers',
  customer: 'customers',
  account: 'digital_accounts',
  account_history: 'account_status_history',
  purchase: 'purchases',
  sale: 'sales',
  payment: 'payments',
  expense: 'expenses',
  invoice: 'invoices',
  notification: 'notifications',
  activity: 'activity_logs',
};

const SYNCED_ENTITIES: Array<{ entity: EntityType; tsCol: string }> = [
  { entity: 'supplier', tsCol: 'updated_at' },
  { entity: 'customer', tsCol: 'updated_at' },
  { entity: 'account', tsCol: 'updated_at' },
  { entity: 'account_history', tsCol: 'changed_at' },
  { entity: 'purchase', tsCol: 'updated_at' },
  { entity: 'sale', tsCol: 'updated_at' },
  { entity: 'payment', tsCol: 'updated_at' },
  { entity: 'expense', tsCol: 'updated_at' },
  { entity: 'invoice', tsCol: 'updated_at' },
  { entity: 'notification', tsCol: 'updated_at' },
  { entity: 'activity', tsCol: 'created_at' },
];

export function isSupabaseConfigured(): boolean {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  return Boolean(
    url &&
      key &&
      !url.includes('YOUR_NEW_PROJECT_REF') &&
      !key.includes('YOUR_NEW_SUPABASE_ANON_KEY')
  );
}

let cachedClient: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (!cachedClient) {
    cachedClient = createClient(
      import.meta.env.VITE_SUPABASE_URL as string,
      import.meta.env.VITE_SUPABASE_ANON_KEY as string,
      {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
        },
      }
    );
  }
  return cachedClient;
}

export function createSupabaseSyncAdapter(client: SupabaseClient): RemoteSyncAdapter {
  return {
    async pushOperation(op: OutboxOperation): Promise<PushResult> {
      const { data: sess } = await client.auth.getSession();
      if (!sess.session) {
        return { status: 'error', message: 'بانتظار تسجيل الدخول للمزامنة السحابية' };
      }

      const table = TABLE_BY_ENTITY[op.entity_type];
      if (!table) return { status: 'error', message: `كيان غير معروف: ${op.entity_type}` };

      // 1. Check idempotency ledger
      const { data: existingOp, error: idemErr } = await client
        .from('sync_operations')
        .select('op_id')
        .eq('op_id', op.op_id)
        .maybeSingle();

      if (idemErr) return { status: 'error', message: idemErr.message };
      if (existingOp) return { status: 'duplicate' };

      if (op.op_type === 'delete') {
        const { error } = await client.from(table).delete().eq('id', op.entity_id);
        if (error) return { status: 'error', message: error.message };
      } else if (op.payload) {
        // Optimistic concurrency check on versioned updates
        if (op.base_version > 0) {
          const { data: remoteRow, error: fetchErr } = await client
            .from(table)
            .select('*')
            .eq('id', op.entity_id)
            .maybeSingle();

          if (fetchErr) return { status: 'error', message: fetchErr.message };
          if (remoteRow && typeof remoteRow.version === 'number' && remoteRow.version > op.base_version) {
            return { status: 'conflict', remoteRecord: remoteRow as Record<string, unknown> };
          }
        }

        if (op.entity_type === 'notification' && typeof op.payload.dedupe_key === 'string') {
          const { data: dupNotif } = await client
            .from('notifications')
            .select('id, is_read')
            .eq('dedupe_key', op.payload.dedupe_key)
            .maybeSingle();
          if (dupNotif && dupNotif.id !== op.entity_id) {
            if (op.payload.is_read === true && !dupNotif.is_read) {
              await client
                .from('notifications')
                .update({ is_read: true })
                .eq('id', dupNotif.id);
            }
            return { status: 'duplicate' };
          }
        }

        const { error } = await client.from(table).upsert(op.payload, { onConflict: 'id' });
        if (error) {
          // Treat unique constraint duplicates on idempotent tables (notifications dedupe_key,
          // payments idempotency_key, invoices invoice_number) as already-synced duplicates
          // instead of head-of-line blocking the entire device outbox.
          if (
            error.code === '23505' &&
            (op.entity_type === 'notification' || op.entity_type === 'payment' || op.entity_type === 'invoice')
          ) {
            return { status: 'duplicate' };
          }
          return { status: 'error', message: error.message };
        }
      }

      const { error: opInsErr } = await client.from('sync_operations').insert({
        op_id: op.op_id,
        entity_type: op.entity_type,
        entity_id: op.entity_id,
        op_type: op.op_type,
      });
      if (opInsErr && opInsErr.code !== '23505') {
        return { status: 'error', message: opInsErr.message };
      }

      return { status: 'applied', serverVersion: op.base_version + 1 };
    },

    async pullDelta(sinceCursor: string | null) {
      const { data: sess } = await client.auth.getSession();
      if (!sess.session) {
        return { changes: [], deletions: [], serverCursor: sinceCursor };
      }

      const changes: DeltaChange[] = [];
      const deletions: DeltaDeletion[] = [];
      let maxServerTs: string | null = sinceCursor;

      const trackTs = (ts: unknown) => {
        if (typeof ts === 'string' && (!maxServerTs || ts > maxServerTs)) {
          maxServerTs = ts;
        }
      };

      // Parallelized delta pulls with strict error propagation
      await Promise.all(
        SYNCED_ENTITIES.map(async ({ entity, tsCol }) => {
          const table = TABLE_BY_ENTITY[entity];
          let query = client.from(table).select('*');
          if (sinceCursor) {
            query = query.gt(tsCol, sinceCursor);
          }
          const { data, error } = await query;
          if (error) {
            throw new Error(`فشل سحب التحديثات من ${table}: ${error.message}`);
          }
          if (data) {
            for (const row of data) {
              trackTs((row as Record<string, unknown>)[tsCol]);
              changes.push({
                entity_type: entity,
                record: row as Record<string, unknown> & { id: string },
              });
            }
          }
        })
      );

      // Pull hard-delete tombstones so deleted rows are removed on all devices
      let delQuery = client.from('sync_deletions').select('entity_type, entity_id, deleted_at');
      if (sinceCursor) {
        delQuery = delQuery.gt('deleted_at', sinceCursor);
      }
      const { data: delRows, error: delErr } = await delQuery;
      if (delErr) {
        throw new Error(`فشل سحب سجل المحذوفات: ${delErr.message}`);
      }
      if (delRows) {
        for (const d of delRows) {
          trackTs(d.deleted_at);
          deletions.push({
            entity_type: d.entity_type as EntityType,
            entity_id: d.entity_id as string,
          });
        }
      }

      return { changes, deletions, serverCursor: maxServerTs };
    },
  };
}
