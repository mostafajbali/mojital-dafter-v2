// MOJITAL DAFTER — Supabase Edge Function: scheduled-backup
// Fail-closed authentication: REQUIRES BACKUP_CRON_SECRET to be configured and matched.
// Aborts on any query/insert error so partial/corrupted snapshots are never written.
// Exports canonical MOJITAL_DAFTER StoreSnapshot schema so backups are directly restorable.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const cronSecret = Deno.env.get('BACKUP_CRON_SECRET');

  // Fail closed if required secrets are missing
  if (!supabaseUrl || !serviceKey || !cronSecret) {
    return new Response(JSON.stringify({ error: 'Backup service not properly configured' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const providedSecret = req.headers.get('x-backup-secret') ?? '';
  if (!constantTimeEqual(providedSecret, cronSecret)) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const client = createClient(supabaseUrl, serviceKey);
  const { data: owners, error: ownerErr } = await client.from('app_owners').select('user_id');
  if (ownerErr) {
    return new Response(JSON.stringify({ error: 'Failed to load owners' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  if (!owners?.length) {
    return new Response(JSON.stringify({ error: 'No owner configured' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Map Postgres table names to canonical MOJITAL_DAFTER StoreSnapshot keys
  const tableMap: Array<[string, string]> = [
    ['suppliers', 'suppliers'],
    ['customers', 'customers'],
    ['digital_accounts', 'accounts'],
    ['account_status_history', 'accountHistory'],
    ['purchases', 'purchases'],
    ['sales', 'sales'],
    ['payments', 'payments'],
    ['expenses', 'expenses'],
    ['invoices', 'invoices'],
    ['notifications', 'notifications'],
    ['activity_logs', 'activityLogs'],
  ];

  const results: Array<{ owner_id: string; backup_id: string }> = [];

  for (const owner of owners) {
    const snapshot: Record<string, unknown[]> = {};
    const counts: Record<string, number> = {};

    for (const [sqlTable, snapKey] of tableMap) {
      const { data, error } = await client.from(sqlTable).select('*').eq('owner_id', owner.user_id);
      if (error) {
        return new Response(
          JSON.stringify({ error: `Backup aborted: failed reading ${sqlTable}` }),
          { status: 500, headers: { 'Content-Type': 'application/json' } }
        );
      }
      snapshot[snapKey] = data ?? [];
      counts[snapKey] = snapshot[snapKey].length;
    }

    const envelope = {
      app: 'MOJITAL_DAFTER',
      schema_version: 1,
      exported_at: new Date().toISOString(),
      data: snapshot,
    };

    const { data: inserted, error: insErr } = await client
      .from('cloud_backups')
      .insert({
        owner_id: owner.user_id,
        schema_version: 1,
        backup_kind: 'scheduled',
        payload_json: JSON.stringify(envelope),
        record_counts: counts,
      })
      .select('id')
      .single();

    if (insErr || !inserted) {
      return new Response(JSON.stringify({ error: 'Failed to persist backup snapshot' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    results.push({ owner_id: owner.user_id, backup_id: inserted.id });
  }

  return new Response(JSON.stringify({ ok: true, backups: results }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});
