import { describe, it, expect, beforeEach } from 'vitest';
import { createDafterDb } from '../../src/data/db';
import { SyncEngine, type RemoteSyncAdapter } from '../../src/data/syncEngine';
import type { Customer, OutboxOperation } from '../../src/domain/types';

function makeCustomer(id: string, name: string, version = 1): Customer {
  return {
    id,
    name,
    phone: '0591112222',
    normalized_phone: '0591112222',
    notes: '',
    communication_log: [],
    after_sales_log: [],
    version,
    created_at: '2026-12-17T10:00:00Z',
    updated_at: '2026-12-17T10:00:00Z',
  };
}

describe('Offline-First IndexedDB & Auto-Sync Engine', () => {
  let dbName: string;

  beforeEach(() => {
    dbName = `mojital_test_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  });

  it('queues operations offline, persists across DB reopen, and flushes idempotently online', async () => {
    const db1 = await createDafterDb(dbName);
    const customer = makeCustomer('c-offline-1', 'طارق العلي');

    await db1.putRecord('customers', customer);
    await db1.enqueueOutbox({
      op_id: 'op-1',
      entity_type: 'customer',
      entity_id: customer.id,
      op_type: 'upsert',
      payload: customer as unknown as Record<string, unknown>,
      base_version: 0,
      created_at: '2026-12-17T10:00:00Z',
      retry_count: 0,
      last_error: null,
    });
    db1.close();

    // Simulate reload: reopen same IndexedDB
    const db2 = await createDafterDb(dbName);
    const persisted = await db2.getAll('customers');
    const queued = await db2.getOutbox();
    expect(persisted).toHaveLength(1);
    expect(queued).toHaveLength(1);

    const appliedOps = new Set<string>();
    const adapter: RemoteSyncAdapter = {
      async pushOperation(op: OutboxOperation) {
        if (appliedOps.has(op.op_id)) {
          return { status: 'duplicate' };
        }
        appliedOps.add(op.op_id);
        return { status: 'applied', serverVersion: 1 };
      },
      async pullDelta() {
        return { changes: [], serverCursor: '2026-12-17T10:05:00Z' };
      },
    };

    const engine = new SyncEngine(db2, adapter);
    const result = await engine.syncNow();
    expect(result.status).toBe('synced');
    expect(await db2.getOutbox()).toHaveLength(0);
    expect(appliedOps.size).toBe(1);
    db2.close();
  });

  it('detects version conflicts without silently overwriting newer remote data', async () => {
    const db = await createDafterDb(dbName);
    const localCust = makeCustomer('c-conflict', 'النسخة المحلية', 1);
    const remoteCust = makeCustomer('c-conflict', 'النسخة الأحدث على السحابة', 2);

    await db.putRecord('customers', localCust);
    await db.enqueueOutbox({
      op_id: 'op-conflict',
      entity_type: 'customer',
      entity_id: localCust.id,
      op_type: 'upsert',
      payload: localCust as unknown as Record<string, unknown>,
      base_version: 1,
      created_at: '2026-12-17T10:00:00Z',
      retry_count: 0,
      last_error: null,
    });

    const adapter: RemoteSyncAdapter = {
      async pushOperation() {
        return {
          status: 'conflict',
          remoteRecord: remoteCust as unknown as Record<string, unknown>,
        };
      },
      async pullDelta() {
        return { changes: [], serverCursor: '2026-12-17T10:05:00Z' };
      },
    };

    const engine = new SyncEngine(db, adapter);
    const result = await engine.syncNow();
    expect(result.status).toBe('conflict');

    const conflicts = await db.getConflicts();
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].entity_id).toBe('c-conflict');
    db.close();
  });

  it('propagates remote hard-delete tombstones and preserves causal outbox seq ordering', async () => {
    const db = await createDafterDb(dbName);
    const cust = makeCustomer('c-del', 'عميل سيُحذف عن بُعد');
    await db.putRecord('customers', cust);

    // Queue 3 ops in the exact same millisecond
    const sameTs = '2026-12-17T12:00:00.000Z';
    const order: string[] = [];
    for (const id of ['op-a', 'op-b', 'op-c']) {
      await db.enqueueOutbox({
        op_id: id,
        entity_type: 'customer',
        entity_id: id,
        op_type: 'upsert',
        payload: makeCustomer(id, id) as unknown as Record<string, unknown>,
        base_version: 0,
        created_at: sameTs,
        retry_count: 0,
        last_error: null,
      });
    }

    const adapter: RemoteSyncAdapter = {
      async pushOperation(op) {
        order.push(op.op_id);
        return { status: 'applied', serverVersion: 1 };
      },
      async pullDelta() {
        return {
          changes: [],
          deletions: [{ entity_type: 'customer', entity_id: 'c-del' }],
          serverCursor: '2026-12-17T12:05:00Z',
        };
      },
    };

    const engine = new SyncEngine(db, adapter);
    const res = await engine.syncNow();
    expect(res.status).toBe('synced');
    expect(order).toEqual(['op-a', 'op-b', 'op-c']);
    expect(res.deleted).toBe(1);
    expect(await db.getById('customers', 'c-del')).toBeUndefined();
    db.close();
  });

  it('never allows a failing notification op to head-of-line block queued customer writes', async () => {
    const db = await createDafterDb(dbName);
    const cust = makeCustomer('c-after-notif', 'عميل من الهاتف بعد إشعار متعثر');
    await db.putRecord('customers', cust);

    // Put a failing notification BEFORE the customer in the outbox (reproduces multi-device dedupe_key collision)
    await db.enqueueOutbox({
      op_id: 'op-notif-fail',
      entity_type: 'notification',
      entity_id: 'notif-1',
      op_type: 'upsert',
      payload: { id: 'notif-1', dedupe_key: 'v2:acc-3d:dup' },
      base_version: 0,
      created_at: '2026-12-23T08:00:00Z',
      retry_count: 0,
      last_error: null,
    });
    await db.enqueueOutbox({
      op_id: 'op-cust-ok',
      entity_type: 'customer',
      entity_id: cust.id,
      op_type: 'upsert',
      payload: cust as unknown as Record<string, unknown>,
      base_version: 0,
      created_at: '2026-12-28T08:00:00Z',
      retry_count: 0,
      last_error: null,
    });

    const pushedIds: string[] = [];
    const adapter: RemoteSyncAdapter = {
      async pushOperation(op) {
        if (op.entity_type === 'notification') {
          return { status: 'error', message: 'duplicate key value violates unique constraint' };
        }
        pushedIds.push(op.entity_id);
        return { status: 'applied', serverVersion: 1 };
      },
      async pullDelta() {
        return { changes: [], serverCursor: '2026-12-28T08:01:00Z' };
      },
    };

    const engine = new SyncEngine(db, adapter);
    const res = await engine.syncNow();
    expect(res.status).toBe('synced');
    expect(pushedIds).toEqual(['c-after-notif']);
    db.close();
  });
});
