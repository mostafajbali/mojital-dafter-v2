import type { EntityType, StoreSnapshot } from './types';
import { formatCurrency, getSalePaymentStatus } from './finance';

export interface SearchResultItem {
  entityType: EntityType;
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  route: string;
}

export function globalSearch(snapshot: StoreSnapshot, query: string): SearchResultItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const results: SearchResultItem[] = [];

  for (const c of snapshot.customers) {
    if (c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q) || c.notes.toLowerCase().includes(q)) {
      results.push({
        entityType: 'customer',
        id: c.id,
        title: c.name,
        subtitle: c.phone,
        badge: 'عميل',
        route: 'customers',
      });
    }
  }

  for (const a of snapshot.accounts) {
    if (
      a.platform.toLowerCase().includes(q) ||
      a.product_type.toLowerCase().includes(q) ||
      a.login_email.toLowerCase().includes(q) ||
      a.notes.toLowerCase().includes(q)
    ) {
      results.push({
        entityType: 'account',
        id: a.id,
        title: `${a.platform} — ${a.product_type}`,
        subtitle: `${a.login_email || 'بدون بريد'} • مقاعد: ${a.sold_seats}/${a.total_seats}`,
        badge: 'حساب رقمي',
        route: 'accounts',
      });
    }
  }

  const customerMap = new Map(snapshot.customers.map((c) => [c.id, c.name]));
  for (const s of snapshot.sales) {
    const custName = customerMap.get(s.customer_id) ?? '';
    if (
      s.service_name.toLowerCase().includes(q) ||
      custName.toLowerCase().includes(q) ||
      s.delivery_details.toLowerCase().includes(q) ||
      s.notes.toLowerCase().includes(q)
    ) {
      const { remaining } = getSalePaymentStatus(s, snapshot.payments);
      results.push({
        entityType: 'sale',
        id: s.id,
        title: `${s.service_name} (${custName || 'عميل'})`,
        subtitle: `${formatCurrency(s.sale_price, s.currency)} • ${remaining > 0 ? `متبقٍ ${formatCurrency(remaining, s.currency)}` : 'مدفوعة'}`,
        badge: 'عملية بيع',
        route: 'sales',
      });
    }
  }

  for (const sup of snapshot.suppliers) {
    if (
      sup.platform_name.toLowerCase().includes(q) ||
      sup.contact_name.toLowerCase().includes(q) ||
      sup.phone.toLowerCase().includes(q)
    ) {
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

  for (const p of snapshot.purchases) {
    if (p.item_name.toLowerCase().includes(q) || p.invoice_number.toLowerCase().includes(q)) {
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

  for (const e of snapshot.expenses) {
    if (e.description.toLowerCase().includes(q) || e.category.toLowerCase().includes(q)) {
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

  for (const pay of snapshot.payments) {
    if (pay.notes.toLowerCase().includes(q) || pay.payment_method.toLowerCase().includes(q)) {
      results.push({
        entityType: 'payment',
        id: pay.id,
        title: `دفعة ${formatCurrency(pay.amount, pay.currency)}`,
        subtitle: `${pay.payment_date} • ${pay.notes || pay.target_type}`,
        badge: 'دفعة',
        route: 'finance',
      });
    }
  }

  return results.slice(0, 40);
}
