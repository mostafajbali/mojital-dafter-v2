import type { AppNotification, NotificationKind, StoreSnapshot } from './types';
import { getSalePaymentStatus, getPurchasePaymentStatus, formatCurrency } from './finance';

function daysBetween(fromIso: string, toIso: string): number {
  const a = new Date(`${fromIso}T00:00:00`);
  const b = new Date(`${toIso}T00:00:00`);
  return Math.round((b.getTime() - a.getTime()) / (1000 * 60 * 60 * 24));
}

export function generateNotifications(
  snapshot: StoreSnapshot,
  todayIso: string = new Date().toISOString().slice(0, 10)
): AppNotification[] {
  const existingByKey = new Map<string, AppNotification>(
    snapshot.notifications.map((n) => [n.dedupe_key, n])
  );
  const result = new Map<string, AppNotification>(existingByKey);

  const upsertAlert = (
    dedupeKey: string,
    kind: NotificationKind,
    title: string,
    body: string,
    entityType: AppNotification['entity_type'],
    entityId: string
  ) => {
    if (result.has(dedupeKey)) return;
    const now = new Date().toISOString();
    result.set(dedupeKey, {
      id: crypto.randomUUID(),
      dedupe_key: dedupeKey,
      kind,
      title,
      body,
      entity_type: entityType,
      entity_id: entityId,
      is_read: false,
      version: 1,
      created_at: now,
      updated_at: now,
    });
  };

  // Map active sales & customers by account_id so expiry alerts name the exact subscriber
  const customerMap = new Map(snapshot.customers.map((c) => [c.id, c]));
  const subscribersByAccount = new Map<string, Array<{ id: string; name: string; phone: string }>>();
  for (const sale of snapshot.sales) {
    if (sale.status !== 'active' || !sale.account_id) continue;
    const cust = customerMap.get(sale.customer_id);
    if (!cust) continue;
    const list = subscribersByAccount.get(sale.account_id) ?? [];
    if (!list.some((x) => x.id === cust.id)) {
      list.push({ id: cust.id, name: cust.name, phone: cust.phone });
    }
    subscribersByAccount.set(sale.account_id, list);
  }

  // 1. Subscription expiry alerts (7d, 3d, 1d, expired) — linked directly to the subscriber
  for (const acc of snapshot.accounts) {
    if (!acc.end_date || acc.status === 'suspended') continue;
    const diff = daysBetween(todayIso, acc.end_date);
    const subs = subscribersByAccount.get(acc.id) ?? [];
    const primarySub = subs[0] ?? null;
    const subSummary = subs.length
      ? subs.map((s) => (s.phone && !s.name.includes(s.phone) ? `${s.name} (${s.phone})` : s.name)).join('، ')
      : null;
    const targetType: AppNotification['entity_type'] = primarySub ? 'customer' : 'account';
    const targetId = primarySub ? primarySub.id : acc.id;
    const subTag = subSummary ? ` — المشترك: ${subSummary}` : '';
    const subBodyPrefix = subSummary ? `المشترك: ${subSummary} • ` : '';

    if (diff < 0) {
      upsertAlert(
        `v2:acc-expired:${acc.id}:${acc.end_date}`,
        'expired',
        `اشتراك منتهٍ: ${acc.platform}${subTag}`,
        `${subBodyPrefix}انتهى اشتراك ${acc.platform} (${acc.product_type}) بتاريخ ${acc.end_date}. اضغط لفتح ملف المشترك.`,
        targetType,
        targetId
      );
    } else if (diff <= 1) {
      upsertAlert(
        `v2:acc-1d:${acc.id}:${acc.end_date}`,
        'expiry_1d',
        `ينتهي خلال ${diff === 0 ? 'اليوم' : 'يوم'}: ${acc.platform}${subTag}`,
        `${subBodyPrefix}اشتراك ${acc.platform} (${acc.product_type}) ينتهي بتاريخ ${acc.end_date}. اضغط لفتح ملف المشترك.`,
        targetType,
        targetId
      );
    } else if (diff <= 3) {
      upsertAlert(
        `v2:acc-3d:${acc.id}:${acc.end_date}`,
        'expiry_3d',
        `متبقي ${diff} أيام: ${acc.platform}${subTag}`,
        `${subBodyPrefix}اشتراك ${acc.platform} (${acc.product_type}) ينتهي بتاريخ ${acc.end_date}. اضغط لفتح ملف المشترك.`,
        targetType,
        targetId
      );
    } else if (diff <= 7) {
      upsertAlert(
        `v2:acc-7d:${acc.id}:${acc.end_date}`,
        'expiry_7d',
        `متبقي ${diff} أيام: ${acc.platform}${subTag}`,
        `${subBodyPrefix}اشتراك ${acc.platform} (${acc.product_type}) ينتهي بتاريخ ${acc.end_date}. اضغط لفتح ملف المشترك.`,
        targetType,
        targetId
      );
    }
  }

  // 2. Customer debt alerts
  for (const sale of snapshot.sales) {
    if (sale.status === 'reversed') continue;
    const { remaining } = getSalePaymentStatus(sale, snapshot.payments);
    if (remaining > 0) {
      const cust = customerMap.get(sale.customer_id);
      upsertAlert(
        `debt-sale:${sale.id}`,
        'debt_due',
        `دين عميل غير مسدد: ${cust?.name ?? 'عميل'}`,
        `متبقٍ ${formatCurrency(remaining, sale.currency)} من عملية "${sale.service_name}".`,
        'sale',
        sale.id
      );
    }
  }

  // 3. Supplier payable alerts
  const supplierMap = new Map(snapshot.suppliers.map((s) => [s.id, s]));
  for (const purchase of snapshot.purchases) {
    const { remaining } = getPurchasePaymentStatus(purchase, snapshot.payments);
    if (remaining > 0) {
      const sup = supplierMap.get(purchase.supplier_id);
      upsertAlert(
        `debt-purchase:${purchase.id}`,
        'debt_due',
        `مستحق لمورد: ${sup?.platform_name ?? 'مورد'}`,
        `متبقٍ ${formatCurrency(remaining, purchase.currency)} لشراء "${purchase.item_name}".`,
        'purchase',
        purchase.id
      );
    }
  }

  return Array.from(result.values()).sort((a, b) => b.created_at.localeCompare(a.created_at));
}
