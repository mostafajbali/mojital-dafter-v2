import type { EntityType, StoreSnapshot } from './types';
import { formatCurrency, getSalePaymentStatus } from './finance';

export interface SearchResultItem {
  entityType: EntityType;
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  route: string;
  customerId?: string;
  customerPhone?: string;
}

const SERVICE_SYNONYMS: Array<[string, string[]]> = [
  ['كلود', ['claude', 'كلود']],
  ['claude', ['claude', 'كلود']],
  ['شات', ['chatgpt', 'gpt', 'شات']],
  ['chatgpt', ['chatgpt', 'gpt', 'شات']],
  ['نتفلكس', ['netflix', 'نتفلكس', 'نت فلكس']],
  ['نت فلكس', ['netflix', 'نتفلكس', 'نت فلكس']],
  ['netflix', ['netflix', 'نتفلكس', 'نت فلكس']],
  ['كانفا', ['canva', 'كانفا']],
  ['canva', ['canva', 'كانفا']],
  ['جروك', ['grok', 'جروك']],
  ['grok', ['grok', 'جروك']],
];

function normalizeSearchText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .trim();
}

function expandQueryTerms(rawQuery: string): string[] {
  const norm = normalizeSearchText(rawQuery);
  const terms = new Set<string>([norm]);
  for (const [key, aliases] of SERVICE_SYNONYMS) {
    if (norm.includes(normalizeSearchText(key))) {
      for (const alias of aliases) terms.add(normalizeSearchText(alias));
    }
  }
  return Array.from(terms);
}

function matchesAny(haystack: string, terms: string[]): boolean {
  const normHay = normalizeSearchText(haystack);
  return terms.some((t) => normHay.includes(t));
}

export function globalSearch(snapshot: StoreSnapshot, query: string): SearchResultItem[] {
  const q = query.trim();
  if (!q) return [];

  const terms = expandQueryTerms(q);
  const results: SearchResultItem[] = [];

  const customerById = new Map(snapshot.customers.map((c) => [c.id, c]));
  const accountById = new Map(snapshot.accounts.map((a) => [a.id, a]));
  const saleByAccountId = new Map<string, (typeof snapshot.sales)[number]>();
  for (const s of snapshot.sales) {
    if (s.status === 'active' && s.account_id && !saleByAccountId.has(s.account_id)) {
      saleByAccountId.set(s.account_id, s);
    }
  }

  // 1. Subscriptions & Sales FIRST — always show customer phone, paid/remaining, and link directly to customer profile
  const matchedSaleAccountIds = new Set<string>();
  for (const s of snapshot.sales) {
    const cust = customerById.get(s.customer_id);
    const acc = s.account_id ? accountById.get(s.account_id) : undefined;
    const searchable = [
      s.service_name,
      acc?.platform ?? '',
      acc?.product_type ?? '',
      acc?.login_email ?? '',
      s.meta?.platform_source ?? '',
      s.meta?.seller_name ?? '',
      s.meta?.order_number ?? '',
      s.meta?.login_email ?? '',
      s.meta?.warranty ?? '',
      cust?.name ?? '',
      cust?.phone ?? '',
      cust?.normalized_phone ?? '',
      s.delivery_details,
      s.notes,
    ].join(' ');

    if (matchesAny(searchable, terms)) {
      if (s.account_id) matchedSaleAccountIds.add(s.account_id);
      const { paid, remaining } = getSalePaymentStatus(s, snapshot.payments);
      const payText =
        remaining > 0
          ? `دفع ${formatCurrency(paid, s.currency)} • متبقي ${formatCurrency(remaining, s.currency)}`
          : `مدفوع بالكامل (${formatCurrency(paid, s.currency)})`;
      const expiryText = acc?.end_date ? ` • ينتهي ${acc.end_date}` : '';
      results.push({
        entityType: 'sale',
        id: s.id,
        title: `${s.service_name} — ${cust?.name || 'عميل'}`,
        subtitle: `${payText}${expiryText}`,
        badge: 'اشتراك / عميل',
        route: 'customers',
        customerId: cust?.id,
        customerPhone: cust?.phone,
      });
    }
  }

  // 2. Customers (direct search by name, phone, or notes)
  for (const c of snapshot.customers) {
    const searchable = `${c.name} ${c.phone} ${c.normalized_phone} ${c.notes}`;
    if (matchesAny(searchable, terms)) {
      results.push({
        entityType: 'customer',
        id: c.id,
        title: c.name,
        subtitle: c.notes ? `${c.notes}` : 'اضغط لفتح سجل العميل والتفاصيل والمدفوعات',
        badge: 'عميل',
        route: 'customers',
        customerId: c.id,
        customerPhone: c.phone,
      });
    }
  }

  // 3. Digital Accounts (unsold stock or accounts not already shown via active sale)
  for (const a of snapshot.accounts) {
    if (matchedSaleAccountIds.has(a.id)) continue;
    const linkedSale = saleByAccountId.get(a.id);
    const linkedCust = linkedSale ? customerById.get(linkedSale.customer_id) : undefined;
    const searchable = `${a.platform} ${a.product_type} ${a.login_email} ${a.notes} ${linkedCust?.name ?? ''} ${linkedCust?.phone ?? ''}`;
    if (matchesAny(searchable, terms)) {
      results.push({
        entityType: 'account',
        id: a.id,
        title: `${a.platform} — ${a.product_type}`,
        subtitle: `${a.login_email || 'بدون بريد'} • مقاعد: ${a.sold_seats}/${a.total_seats}${a.end_date ? ` • ينتهي ${a.end_date}` : ''}`,
        badge: linkedCust ? 'اشتراك' : 'حساب مخزون',
        route: linkedCust ? 'customers' : 'accounts',
        customerId: linkedCust?.id,
        customerPhone: linkedCust?.phone,
      });
    }
  }

  // 4. Suppliers
  for (const sup of snapshot.suppliers) {
    const searchable = `${sup.platform_name} ${sup.contact_name} ${sup.phone}`;
    if (matchesAny(searchable, terms)) {
      results.push({
        entityType: 'supplier',
        id: sup.id,
        title: sup.platform_name,
        subtitle: sup.contact_name || sup.phone || 'مورد',
        badge: 'مورد',
        route: 'suppliers',
      });
    }
  }

  // 5. Purchases
  for (const p of snapshot.purchases) {
    if (matchesAny(`${p.item_name} ${p.invoice_number}`, terms)) {
      results.push({
        entityType: 'purchase',
        id: p.id,
        title: p.item_name,
        subtitle: `${formatCurrency(p.total_cost, p.currency)} • ${p.purchase_date}`,
        badge: 'شراء',
        route: 'suppliers',
      });
    }
  }

  // 6. Expenses
  for (const e of snapshot.expenses) {
    if (matchesAny(`${e.description} ${e.category}`, terms)) {
      results.push({
        entityType: 'expense',
        id: e.id,
        title: e.description,
        subtitle: `${e.category} • ${formatCurrency(e.amount, e.currency)}`,
        badge: 'مصروف',
        route: 'finance',
      });
    }
  }

  // 7. Payments
  for (const pay of snapshot.payments) {
    if (matchesAny(`${pay.notes} ${pay.payment_method}`, terms)) {
      const cust = pay.customer_id ? customerById.get(pay.customer_id) : undefined;
      results.push({
        entityType: 'payment',
        id: pay.id,
        title: `دفعة ${formatCurrency(pay.amount, pay.currency)}${cust ? ` — ${cust.name}` : ''}`,
        subtitle: `${pay.payment_date} • ${pay.notes || pay.target_type}`,
        badge: 'دفعة',
        route: cust ? 'customers' : 'finance',
        customerId: cust?.id,
        customerPhone: cust?.phone,
      });
    }
  }

  return results.slice(0, 40);
}
