import type { Customer, Payment, Sale } from './types';
import { getSalePaymentStatus, emptyCurrencyMap, roundMoney } from './finance';

export function normalizePhone(phone: string): string {
  return phone.replace(/[^\d]/g, '').trim();
}

export function findDuplicateCustomers(
  existing: Customer[],
  name: string,
  phone: string
): Customer[] {
  const cleanName = name.trim().toLowerCase();
  const cleanPhone = normalizePhone(phone);

  return existing.filter((c) => {
    const phoneMatch = cleanPhone.length >= 6 && c.normalized_phone === cleanPhone;
    const nameMatch = cleanName.length >= 2 && c.name.trim().toLowerCase() === cleanName;
    return phoneMatch || nameMatch;
  });
}

export function getCustomerFinancials(
  customerId: string,
  sales: Sale[],
  payments: Payment[]
) {
  const customerSales = sales.filter((s) => s.customer_id === customerId && s.status === 'active');
  const totalPurchased = emptyCurrencyMap();
  const totalPaid = emptyCurrencyMap();
  const totalDebt = emptyCurrencyMap();

  for (const sale of customerSales) {
    const { paid, remaining } = getSalePaymentStatus(sale, payments);
    totalPurchased[sale.currency] = roundMoney(totalPurchased[sale.currency] + sale.sale_price);
    totalPaid[sale.currency] = roundMoney(totalPaid[sale.currency] + paid);
    totalDebt[sale.currency] = roundMoney(totalDebt[sale.currency] + remaining);
  }

  return {
    salesCount: customerSales.length,
    totalPurchased,
    totalPaid,
    totalDebt,
    hasDebt: Object.values(totalDebt).some((v) => v > 0),
  };
}
