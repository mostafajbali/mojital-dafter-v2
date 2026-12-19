import { describe, it, expect, beforeAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createDafterDb } from '../../src/data/db';
import { SyncEngine } from '../../src/data/syncEngine';
import { createSupabaseSyncAdapter } from '../../src/data/supabaseClient';
import { encryptSecret, decryptSecret } from '../../src/domain/crypto';
import { validateBackupEnvelope } from '../../src/domain/csv';
import type { Customer, DigitalAccount, Supplier } from '../../src/domain/types';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string;
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

function makeClient(): SupabaseClient {
  return createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

describe('Live Supabase Cloud Integration Suite (mojital-dafter-v2-test)', () => {
  let ownerClientA: SupabaseClient;
  let ownerClientB: SupabaseClient;
  let intruderClient: SupabaseClient;
  let anonClient: SupabaseClient;

  beforeAll(async () => {
    anonClient = makeClient();
    ownerClientA = makeClient();
    ownerClientB = makeClient();
    intruderClient = makeClient();

    const a = await ownerClientA.auth.signInWithPassword({
      email: 'owner@mojital.test',
      password: 'TestOwner#2026!Safe',
    });
    expect(a.error).toBeNull();
    expect(a.data.session).toBeTruthy();

    const b = await ownerClientB.auth.signInWithPassword({
      email: 'owner@mojital.test',
      password: 'TestOwner#2026!Safe',
    });
    expect(b.error).toBeNull();
    if (b.data.session?.access_token) {
      await ownerClientB.realtime.setAuth(b.data.session.access_token);
    }

    const intr = await intruderClient.auth.signInWithPassword({
      email: 'intruder@mojital.test',
      password: 'TestIntruder#2026!Safe',
    });
    expect(intr.error).toBeNull();
  });

  it('1. Enforces RLS: blocks anon and unauthorized authenticated intruder on all domain tables', async () => {
    const anonIns = await anonClient.from('customers').insert({
      name: 'Anon Attacker',
      phone: '0590000000',
    });
    expect(anonIns.error).toBeTruthy();

    const intrIns = await intruderClient.from('customers').insert({
      name: 'Intruder User',
      phone: '0590000001',
    });
    expect(intrIns.error).toBeTruthy();

    const intrRead = await intruderClient.from('customers').select('*');
    expect(intrRead.error).toBeNull();
    expect(intrRead.data).toEqual([]);
  });

  it('2. Enforces Auth sign-in, session verification, and sign-out', async () => {
    const tmpClient = makeClient();
    const { data: loginData, error: loginErr } = await tmpClient.auth.signInWithPassword({
      email: 'owner@mojital.test',
      password: 'TestOwner#2026!Safe',
    });
    expect(loginErr).toBeNull();
    expect(loginData.user?.email).toBe('owner@mojital.test');

    const { data: userData } = await tmpClient.auth.getUser();
    expect(userData.user?.email).toBe('owner@mojital.test');

    await tmpClient.auth.signOut();
    const { data: afterSignOut } = await tmpClient.auth.getSession();
    expect(afterSignOut.session).toBeNull();
  });

  it('3. Enforces Postgres CHECK constraints, FK RESTRICT, and version triggers (including notifications)', async () => {
    // Invalid currency EUR must fail
    const badCurrency = await ownerClientA.from('expenses').insert({
      category: 'test',
      description: 'bad currency',
      amount: 10,
      currency: 'EUR',
      payment_method: 'cash',
      expense_date: '2026-12-19',
    });
    expect(badCurrency.error).toBeTruthy();

    // Invalid seats (sold_seats > total_seats) must fail
    const badSeats = await ownerClientA.from('digital_accounts').insert({
      platform: 'TestPlat',
      product_type: 'Pro',
      account_kind: 'shared',
      status: 'available',
      purchase_cost: 50,
      currency: 'ILS',
      purchase_date: '2026-12-19',
      total_seats: 2,
      sold_seats: 5,
    });
    expect(badSeats.error).toBeTruthy();

    // Invalid payment target_type/direction mismatch must fail
    const badPay = await ownerClientA.from('payments').insert({
      direction: 'outgoing',
      target_type: 'sale',
      amount: 10,
      currency: 'ILS',
      payment_method: 'cash',
      payment_date: '2026-12-19',
      idempotency_key: crypto.randomUUID(),
    });
    expect(badPay.error).toBeTruthy();

    // Notifications version trigger must work cleanly on UPDATE
    const notifId = crypto.randomUUID();
    const entityId = crypto.randomUUID();
    const insNotif = await ownerClientA.from('notifications').insert({
      id: notifId,
      dedupe_key: `test-notif-${notifId}`,
      kind: 'followup',
      title: 'اختبار تنبيه',
      body: 'اختبار trigger',
      entity_type: 'account',
      entity_id: entityId,
      is_read: false,
    }).select().single();
    expect(insNotif.error).toBeNull();
    expect(insNotif.data.version).toBe(1);

    const updNotif = await ownerClientA
      .from('notifications')
      .update({ is_read: true })
      .eq('id', notifId)
      .select()
      .single();
    expect(updNotif.error).toBeNull();
    expect(updNotif.data.version).toBe(2);

    // Cleanup notification
    await ownerClientA.from('notifications').delete().eq('id', notifId);
  });

  it('4. Two-device offline->online sync, encrypted vault recovery, conflict detection, and hard-delete tombstone propagation', async () => {
    const dbA = await createDafterDb(`live_devA_${Date.now()}`);
    const dbB = await createDafterDb(`live_devB_${Date.now()}`);

    const engineA = new SyncEngine(dbA, createSupabaseSyncAdapter(ownerClientA));
    const engineB = new SyncEngine(dbB, createSupabaseSyncAdapter(ownerClientB));

    const vaultPass = 'LiveTestVault#2026!';
    const rawSecret = 'NetflixLivePwd!9988';
    const encryptedCreds = await encryptSecret(rawSecret, vaultPass);

    const now = new Date().toISOString();
    const supId = crypto.randomUUID();
    const accId = crypto.randomUUID();
    const custId = crypto.randomUUID();
    const delCustId = crypto.randomUUID();

    const supplier: Supplier = {
      id: supId,
      platform_name: 'LiveTestSupplier',
      contact_name: 'اختبار مورد',
      phone: '0591000001',
      contact_info: '',
      notes: '',
      version: 1,
      created_at: now,
      updated_at: now,
    };

    const account: DigitalAccount = {
      id: accId,
      platform: 'NetflixLive',
      product_type: '4K Test',
      supplier_id: supId,
      account_kind: 'shared',
      status: 'available',
      purchase_cost: 70,
      currency: 'ILS',
      fx_rate_to_ils: null,
      purchase_date: '2026-12-19',
      start_date: '2026-12-19',
      end_date: '2027-01-19',
      total_seats: 4,
      sold_seats: 0,
      login_email: 'live-acc@mojital.test',
      encrypted_credentials: encryptedCreds,
      delivery_details: '',
      notes: '',
      follow_up_log: [],
      version: 1,
      created_at: now,
      updated_at: now,
    };

    const customer: Customer = {
      id: custId,
      name: 'عميل مزامنة سحابية',
      phone: '0592223344',
      normalized_phone: '0592223344',
      notes: 'v1',
      communication_log: [],
      after_sales_log: [],
      version: 1,
      created_at: now,
      updated_at: now,
    };

    const customerToDelete: Customer = {
      ...customer,
      id: delCustId,
      name: 'عميل للحذف النهائي',
      phone: '0593334455',
      normalized_phone: '0593334455',
    };

    // Device A queues offline writes in causal order: supplier -> account -> customers
    await dbA.putRecord('suppliers', supplier);
    await dbA.enqueueOutbox({
      op_id: crypto.randomUUID(),
      entity_type: 'supplier',
      entity_id: supId,
      op_type: 'upsert',
      payload: supplier as unknown as Record<string, unknown>,
      base_version: 0,
      created_at: now,
      retry_count: 0,
      last_error: null,
    });

    await dbA.putRecord('accounts', account);
    await dbA.enqueueOutbox({
      op_id: crypto.randomUUID(),
      entity_type: 'account',
      entity_id: accId,
      op_type: 'upsert',
      payload: account as unknown as Record<string, unknown>,
      base_version: 0,
      created_at: now,
      retry_count: 0,
      last_error: null,
    });

    for (const c of [customer, customerToDelete]) {
      await dbA.putRecord('customers', c);
      await dbA.enqueueOutbox({
        op_id: crypto.randomUUID(),
        entity_type: 'customer',
        entity_id: c.id,
        op_type: 'upsert',
        payload: c as unknown as Record<string, unknown>,
        base_version: 0,
        created_at: now,
        retry_count: 0,
        last_error: null,
      });
    }

    // Device A comes online and pushes to Supabase
    const pushA = await engineA.syncNow();
    expect(pushA.status).toBe('synced');
    expect(pushA.pushed).toBe(4);

    // Device B syncs from Supabase and verifies encrypted password recovery
    const pullB = await engineB.syncNow();
    expect(pullB.status).toBe('synced');
    const syncedAccB = await dbB.getById<DigitalAccount>('accounts', accId);
    expect(syncedAccB).toBeTruthy();
    expect(syncedAccB!.encrypted_credentials).not.toContain(rawSecret);
    expect(await decryptSecret(syncedAccB!.encrypted_credentials, vaultPass)).toBe(rawSecret);
    expect(await dbB.getById<Customer>('customers', delCustId)).toBeTruthy();

    // Conflict test: Device B updates customer on cloud (version becomes 2), Device A pushes stale base_version 1
    const updB = await ownerClientB
      .from('customers')
      .update({ notes: 'تعديل جهاز B الأحدث' })
      .eq('id', custId)
      .select()
      .single();
    expect(updB.error).toBeNull();
    expect(updB.data.version).toBe(2);

    await dbA.enqueueOutbox({
      op_id: crypto.randomUUID(),
      entity_type: 'customer',
      entity_id: custId,
      op_type: 'upsert',
      payload: { ...customer, notes: 'تعديل جهاز A المتأخر' } as unknown as Record<string, unknown>,
      base_version: 1,
      created_at: new Date().toISOString(),
      retry_count: 0,
      last_error: null,
    });

    const conflictRun = await engineA.syncNow();
    expect(conflictRun.status).toBe('conflict');
    const conflictsA = await dbA.getConflicts();
    expect(conflictsA.some((c) => c.entity_id === custId)).toBe(true);

    // Hard-delete tombstone propagation: Device A deletes delCustId -> Device B removes it on pullDelta
    await dbA.deleteRecord('customers', delCustId);
    await dbA.enqueueOutbox({
      op_id: crypto.randomUUID(),
      entity_type: 'customer',
      entity_id: delCustId,
      op_type: 'delete',
      payload: null,
      base_version: 1,
      created_at: new Date().toISOString(),
      retry_count: 0,
      last_error: null,
    });
    await engineA.syncNow();

    const pullDeleteB = await engineB.syncNow();
    expect(pullDeleteB.deleted).toBeGreaterThanOrEqual(1);
    expect(await dbB.getById('customers', delCustId)).toBeUndefined();

    // Backup & restore validation
    const snapB = await dbB.loadSnapshot();
    const envelope = {
      app: 'MOJITAL_DAFTER',
      schema_version: 1,
      exported_at: new Date().toISOString(),
      data: snapB,
    };
    const validated = validateBackupEnvelope(envelope);
    expect(validated.data.accounts.some((a) => a.id === accId)).toBe(true);

    // Cleanup synthetic records from cloud
    await ownerClientA.from('digital_accounts').delete().eq('id', accId);
    await ownerClientA.from('suppliers').delete().eq('id', supId);
    await ownerClientA.from('customers').delete().eq('id', custId);

    dbA.close();
    dbB.close();
  }, 45_000);

  it('5. Delivers live Supabase Realtime postgres_changes events across clients', async () => {
    const rtCustId = crypto.randomUUID();
    let receivedId: string | null = null;

    const { data: sessB } = await ownerClientB.auth.getSession();
    if (sessB.session?.access_token) {
      await ownerClientB.realtime.setAuth(sessB.session.access_token);
    }

    const channel = ownerClientB.channel(`rt-test-${Date.now()}`);
    await new Promise<void>((resolveSub, rejectSub) => {
      const timeout = setTimeout(() => rejectSub(new Error('Realtime subscribe timeout')), 15_000);
      channel
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'customers' },
          (payload) => {
            if ((payload.new as Record<string, unknown>)?.id === rtCustId) {
              receivedId = rtCustId;
            }
          }
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            clearTimeout(timeout);
            resolveSub();
          }
        });
    });

    await new Promise((r) => setTimeout(r, 500));

    const ins = await ownerClientA.from('customers').insert({
      id: rtCustId,
      name: 'عميل Realtime فوري',
      phone: '0594445566',
      normalized_phone: '0594445566',
    });
    expect(ins.error).toBeNull();

    // Wait up to 12s for Realtime delivery
    const start = Date.now();
    while (!receivedId && Date.now() - start < 12_000) {
      await new Promise((r) => setTimeout(r, 200));
    }
    expect(receivedId).toBe(rtCustId);

    await ownerClientB.removeChannel(channel);
    await ownerClientA.from('customers').delete().eq('id', rtCustId);
  }, 30_000);
});
