// MOJITAL DAFTER — Supabase Edge Function: push-reminders
// Sends real RFC 8291/8292 Web Push notifications to Android Chrome, iOS PWA, and Desktop
// for subscriptions expiring within 3 days / 1 day / today / expired, including subscriber name & direct deep-link.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';
import webpush from 'npm:web-push@3.6.7';

const ALLOWED_ORIGINS = new Set([
  'https://mojital-dafter-v2.vercel.app',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') ?? '';
  const allowOrigin = ALLOWED_ORIGINS.has(origin) ? origin : 'https://mojital-dafter-v2.vercel.app';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-push-secret',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Type': 'application/json',
  };
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function daysBetween(fromIso: string, toIso: string): number {
  const a = new Date(`${fromIso}T00:00:00Z`);
  const b = new Date(`${toIso}T00:00:00Z`);
  return Math.round((b.getTime() - a.getTime()) / (1000 * 60 * 60 * 24));
}

function getTodayIso(): string {
  // Asia/Jerusalem / Palestine local date
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

interface PushSubRow {
  id: string;
  owner_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

async function sendToSubscriptions(
  admin: ReturnType<typeof createClient>,
  subs: PushSubRow[],
  payload: { title: string; body: string; url: string; tag: string }
): Promise<{ sent: number; removed: number }> {
  let sent = 0;
  let removed = 0;
  const bodyStr = JSON.stringify(payload);

  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        bodyStr,
        { TTL: 60 * 60 * 12 }
      );
      sent += 1;
    } catch (err: unknown) {
      const statusCode = (err as { statusCode?: number })?.statusCode;
      if (statusCode === 404 || statusCode === 410) {
        await admin.from('push_subscriptions').delete().eq('id', sub.id);
        removed += 1;
      }
    }
  }
  return { sent, removed };
}

Deno.serve(async (req) => {
  const headers = corsHeaders(req);
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers });
  }
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405, headers });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) {
    return new Response(JSON.stringify({ error: 'Server not configured' }), { status: 500, headers });
  }

  const admin = createClient(supabaseUrl, serviceKey);

  // Load server-only VAPID keys + cron secret via service_role RPC
  const { data: cfgRows, error: cfgErr } = await admin.rpc('get_push_config_service');
  const cfg = Array.isArray(cfgRows) ? cfgRows[0] : cfgRows;
  if (cfgErr || !cfg?.vapid_public_key || !cfg?.vapid_private_key || !cfg?.cron_secret) {
    return new Response(JSON.stringify({ error: 'Push VAPID configuration missing' }), { status: 500, headers });
  }

  webpush.setVapidDetails(cfg.vapid_subject, cfg.vapid_public_key, cfg.vapid_private_key);

  let reqBody: { mode?: 'cron' | 'test' | 'check_now' } = {};
  try {
    reqBody = await req.json();
  } catch {
    reqBody = {};
  }

  // Authenticate either via internal cron secret OR via verified owner JWT
  const providedCronSecret = req.headers.get('x-push-secret') ?? '';
  let authorizedOwnerId: string | null = null;
  let isCron = false;

  if (providedCronSecret && constantTimeEqual(providedCronSecret, cfg.cron_secret)) {
    isCron = true;
  } else {
    const authHeader = req.headers.get('authorization') ?? '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers });
    }
    const { data: userData, error: userErr } = await admin.auth.getUser(token);
    if (userErr || !userData?.user) {
      return new Response(JSON.stringify({ error: 'Invalid session' }), { status: 401, headers });
    }
    const { data: ownerRow } = await admin
      .from('app_owners')
      .select('user_id')
      .eq('user_id', userData.user.id)
      .maybeSingle();
    if (!ownerRow) {
      return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403, headers });
    }
    authorizedOwnerId = ownerRow.user_id;
  }

  // Mode: Owner test push
  if (!isCron && reqBody.mode === 'test' && authorizedOwnerId) {
    const { data: subs } = await admin
      .from('push_subscriptions')
      .select('id, owner_id, endpoint, p256dh, auth')
      .eq('owner_id', authorizedOwnerId);

    if (!subs?.length) {
      return new Response(
        JSON.stringify({ ok: false, error: 'لا يوجد جهاز مسجّل للإشعارات بعد. فعّل الإشعارات أولاً.' }),
        { status: 400, headers }
      );
    }

    const res = await sendToSubscriptions(admin, subs as PushSubRow[], {
      title: 'MOJITAL DAFTER • دفتر موجيتال',
      body: 'تم تفعيل الإشعارات بنجاح ✅ ستصلك تنبيهات الاشتراكات المتبقي لها 3 أيام أو يوم واحد مع اسم المشترك تلقائياً.',
      url: '/',
      tag: 'mojital-test-push',
    });

    return new Response(JSON.stringify({ ok: true, mode: 'test', ...res }), { status: 200, headers });
  }

  // Mode: Scheduled cron OR owner check_now — check all accounts expiring within <= 3 days
  const ownerFilter = isCron ? null : authorizedOwnerId;
  const { data: owners } = ownerFilter
    ? await admin.from('app_owners').select('user_id').eq('user_id', ownerFilter)
    : await admin.from('app_owners').select('user_id');

  const todayIso = getTodayIso();
  let totalNotificationsSent = 0;
  let totalAlertsMatched = 0;

  for (const owner of owners ?? []) {
    const ownerId = owner.user_id as string;
    const [{ data: subs }, { data: accounts }, { data: sales }, { data: customers }, { data: sentRows }] =
      await Promise.all([
        admin.from('push_subscriptions').select('id, owner_id, endpoint, p256dh, auth').eq('owner_id', ownerId),
        admin
          .from('digital_accounts')
          .select('id, platform, product_type, status, end_date')
          .eq('owner_id', ownerId)
          .neq('status', 'suspended')
          .not('end_date', 'is', null),
        admin
          .from('sales')
          .select('id, account_id, customer_id, service_name, status')
          .eq('owner_id', ownerId)
          .eq('status', 'active'),
        admin.from('customers').select('id, name, phone').eq('owner_id', ownerId),
        admin.from('push_sent_log').select('dedupe_key').eq('owner_id', ownerId),
      ]);

    if (!subs?.length) continue;

    const alreadySent = new Set((sentRows ?? []).map((r: { dedupe_key: string }) => r.dedupe_key));
    const customerById = new Map(
      (customers ?? []).map((c: { id: string; name: string; phone: string }) => [c.id, c])
    );
    const subscriberByAccount = new Map<string, { id: string; name: string; phone: string }>();
    for (const s of sales ?? []) {
      if (!s.account_id || subscriberByAccount.has(s.account_id)) continue;
      const c = customerById.get(s.customer_id);
      if (c) subscriberByAccount.set(s.account_id, c);
    }

    for (const acc of accounts ?? []) {
      const endDate = acc.end_date as string;
      const diff = daysBetween(todayIso, endDate);
      if (diff > 3 || diff < -1) continue; // Only push for 3d, 2d, 1d, today, or just expired yesterday

      const bucket = diff < 0 ? 'expired' : diff <= 1 ? '1d' : '3d';
      const dedupeKey = `push:${bucket}:${acc.id}:${endDate}`;
      if (alreadySent.has(dedupeKey)) continue;

      totalAlertsMatched += 1;
      const sub = subscriberByAccount.get(acc.id);
      const subLabel = sub
        ? sub.phone && !sub.name.includes(sub.phone)
          ? `${sub.name} (${sub.phone})`
          : sub.name
        : acc.product_type;

      const statusLine =
        diff < 0
          ? `انتهى اشتراك ${subLabel}`
          : diff === 0
            ? `ينتهي اليوم اشتراك ${subLabel}`
            : diff === 1
              ? `متبقي يوم واحد لاشتراك ${subLabel}`
              : `متبقي ${diff} أيام لاشتراك ${subLabel}`;

      const title = 'MOJITAL DAFTER • دفتر موجيتال';
      const body = `${statusLine}\nالخدمة: ${acc.platform} (${acc.product_type}) • ينتهي ${endDate}`;
      const url = sub ? `/?openCustomer=${encodeURIComponent(sub.id)}` : '/';

      const sendRes = await sendToSubscriptions(admin, subs as PushSubRow[], {
        title,
        body,
        url,
        tag: dedupeKey,
      });

      if (sendRes.sent > 0) {
        totalNotificationsSent += sendRes.sent;
        alreadySent.add(dedupeKey);
        await admin.from('push_sent_log').upsert(
          { owner_id: ownerId, dedupe_key: dedupeKey, sent_at: new Date().toISOString() },
          { onConflict: 'owner_id,dedupe_key' }
        );
      }
    }
  }

  return new Response(
    JSON.stringify({ ok: true, todayIso, totalAlertsMatched, totalNotificationsSent }),
    { status: 200, headers }
  );
});
