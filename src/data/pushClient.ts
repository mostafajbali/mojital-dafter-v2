// MOJITAL DAFTER — Web Push Client (Android Chrome, iOS Installed PWA, Desktop)
import { getSupabaseClient } from './supabaseClient';

export interface PushStatusInfo {
  supported: boolean;
  iosNeedsInstall: boolean;
  permission: NotificationPermission | 'unsupported';
  subscribed: boolean;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function bytesToBase64Url(buf: ArrayBuffer | null): string {
  if (!buf) return '';
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function isIosBrowserNotStandalone(): boolean {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') return false;
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return isIos && !standalone;
}

export async function getPushStatus(): Promise<PushStatusInfo> {
  const iosNeedsInstall = isIosBrowserNotStandalone();
  const supported =
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window;

  if (!supported) {
    return { supported: false, iosNeedsInstall, permission: 'unsupported', subscribed: false };
  }

  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    return {
      supported: true,
      iosNeedsInstall,
      permission: Notification.permission,
      subscribed: Boolean(sub),
    };
  } catch {
    return { supported: true, iosNeedsInstall, permission: Notification.permission, subscribed: false };
  }
}

export async function enableMobilePush(): Promise<{ ok: boolean; message: string }> {
  if (isIosBrowserNotStandalone()) {
    return {
      ok: false,
      message: 'على آيفون: أضف التطبيق إلى الشاشة الرئيسية أولاً (زر المشاركة ← إضافة إلى الصفحة الرئيسية) ثم افتحه وفعّل الإشعارات.',
    };
  }
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return { ok: false, message: 'المتصفح الحالي لا يدعم إشعارات Web Push.' };
  }

  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, message: 'يرجى تسجيل الدخول السحابي أولاً لتفعيل إشعارات الموبايل.' };
  }

  const { data: sessionData } = await client.auth.getSession();
  if (!sessionData.session) {
    return { ok: false, message: 'يرجى تسجيل الدخول بحسابك أولاً.' };
  }

  const perm = await Notification.requestPermission();
  if (perm !== 'granted') {
    return { ok: false, message: 'لم يتم منح إذن الإشعارات في المتصفح. يمكنك تفعيله من إعدادات الموقع.' };
  }

  // Fetch public VAPID key from Supabase
  const { data: cfg, error: cfgErr } = await client
    .from('push_public_config')
    .select('vapid_public_key')
    .eq('id', 1)
    .maybeSingle();

  if (cfgErr || !cfg?.vapid_public_key) {
    return { ok: false, message: 'تعذر جلب مفتاح الإشعارات العام من الخادم.' };
  }

  const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register('/sw.js'));
  await navigator.serviceWorker.ready;

  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(cfg.vapid_public_key),
    });
  }

  const p256dh = bytesToBase64Url(sub.getKey('p256dh'));
  const auth = bytesToBase64Url(sub.getKey('auth'));
  if (!p256dh || !auth) {
    return { ok: false, message: 'تعذر قراءة مفاتيح اشتراك الجهاز.' };
  }

  const { error: upsertErr } = await client.from('push_subscriptions').upsert(
    {
      owner_id: sessionData.session.user.id,
      endpoint: sub.endpoint,
      p256dh,
      auth,
      user_agent: navigator.userAgent.slice(0, 240),
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'owner_id,endpoint' }
  );

  if (upsertErr) {
    return { ok: false, message: `تعذر حفظ اشتراك الإشعارات: ${upsertErr.message}` };
  }

  return { ok: true, message: 'تم تفعيل إشعارات الموبايل بنجاح! ستصلك تنبيهات الاشتراكات تلقائياً.' };
}

export async function disableMobilePush(): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = reg ? await reg.pushManager.getSubscription() : null;
  const endpoint = sub?.endpoint;
  if (sub) {
    await sub.unsubscribe().catch(() => undefined);
  }
  const client = getSupabaseClient();
  if (client && endpoint) {
    await client.from('push_subscriptions').delete().eq('endpoint', endpoint);
  }
}

export async function invokePushReminders(mode: 'test' | 'check_now'): Promise<{ ok: boolean; message: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, message: 'المزامنة السحابية غير مفعّلة.' };

  const { data: sessionData } = await client.auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) return { ok: false, message: 'يرجى تسجيل الدخول أولاً.' };

  const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
  const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim();
  if (!supabaseUrl || !anonKey) return { ok: false, message: 'إعدادات Supabase غير مكتملة.' };

  const res = await fetch(`${supabaseUrl}/functions/v1/push-reminders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: anonKey,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ mode }),
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { ok: false, message: json.error || 'تعذر إرسال الإشعار.' };
  }

  if (mode === 'test') {
    return { ok: true, message: `تم إرسال إشعار تجريبي إلى ${json.sent ?? 1} جهاز.` };
  }
  return {
    ok: true,
    message:
      json.totalNotificationsSent > 0
        ? `تم إرسال ${json.totalNotificationsSent} إشعاراً للاشتراكات القريبة من الانتهاء.`
        : 'لا توجد اشتراكات جديدة متبقي لها 3 أيام أو أقل لم يُرسل تنبيهها بعد.',
  };
}
