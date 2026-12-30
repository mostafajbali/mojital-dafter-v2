import type {
  Currency,
  CurrencyMap,
  Expense,
  FinancialSummary,
  Payment,
  PaymentMethod,
  PaymentStatus,
  Purchase,
  Sale,
  SaleDepartment,
} from './types';

export const CURRENCIES: readonly Currency[] = ['ILS', 'USD', 'USDT'] as const;

export function getLocalTodayIso(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function emptyCurrencyMap(): CurrencyMap {
  return { ILS: 0, USD: 0, USDT: 0 };
}

export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const sign = value < 0 ? -1 : 1;
  return (sign * Math.round((Math.abs(value) + Number.EPSILON) * 100)) / 100;
}

export function formatCurrency(amount: number, currency: Currency): string {
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(roundMoney(amount));
  const symbol = currency === 'ILS' ? '₪' : currency === 'USD' ? '$' : 'USDT';
  return currency === 'USDT' ? `${formatted} ${symbol}` : `${symbol}${formatted}`;
}

/**
 * Net cash collected for a sale in its currency (incoming sale payments minus outgoing sale_refund payments).
 */
export function getSalePaidAmount(sale: Sale, payments: Payment[]): number {
  const incoming = payments
    .filter(
      (p) =>
        p.direction === 'incoming' &&
        p.sale_id === sale.id &&
        p.currency === sale.currency
    )
    .reduce((sum, p) => sum + p.amount, 0);

  const refunded = payments
    .filter(
      (p) =>
        p.direction === 'outgoing' &&
        p.target_type === 'sale_refund' &&
        p.sale_id === sale.id &&
        p.currency === sale.currency
    )
    .reduce((sum, p) => sum + p.amount, 0);

  return roundMoney(Math.max(0, incoming - refunded));
}

export function getSalePaymentStatus(
  sale: Sale,
  payments: Payment[]
): { paid: number; remaining: number; status: PaymentStatus } {
  const paid = getSalePaidAmount(sale, payments);
  if (sale.status === 'reversed') {
    return { paid, remaining: 0, status: 'paid' };
  }
  const remaining = roundMoney(Math.max(0, sale.sale_price - paid));
  const status: PaymentStatus =
    paid <= 0 ? 'unpaid' : remaining <= 0.005 ? 'paid' : 'partial';
  return { paid, remaining, status };
}

export function getPurchasePaidAmount(purchase: Purchase, payments: Payment[]): number {
  return roundMoney(
    payments
      .filter(
        (p) =>
          p.direction === 'outgoing' &&
          p.purchase_id === purchase.id &&
          p.currency === purchase.currency
      )
      .reduce((sum, p) => sum + p.amount, 0)
  );
}

export function getPurchasePaymentStatus(
  purchase: Purchase,
  payments: Payment[]
): { paid: number; remaining: number; status: PaymentStatus } {
  const paid = getPurchasePaidAmount(purchase, payments);
  const remaining = roundMoney(Math.max(0, purchase.total_cost - paid));
  const status: PaymentStatus =
    paid <= 0 ? 'unpaid' : remaining <= 0.005 ? 'paid' : 'partial';
  return { paid, remaining, status };
}

/**
 * Cash-realized profit per owner policy:
 * Realized profit is recognized proportionally to net cash collected on the sale.
 * Unpaid or reversed sales have 0 realized profit.
 */
export function computeSaleRealizedProfit(sale: Sale, payments: Payment[]): number {
  if (sale.status === 'reversed' || sale.sale_price <= 0) return 0;
  const expected = sale.sale_price - sale.cost_basis;
  const paid = Math.min(sale.sale_price, getSalePaidAmount(sale, payments));
  if (paid <= 0) return 0;
  const ratio = paid / sale.sale_price;
  return roundMoney(expected * ratio);
}

export interface FinancialInput {
  sales: Sale[];
  payments: Payment[];
  purchases: Purchase[];
  expenses: Expense[];
  /** Optional full payment ledger used for accurate sale/purchase debt & realized-profit ratios when period filtering */
  allPayments?: Payment[];
}

export function calculateFinancialSummary(input: FinancialInput): FinancialSummary {
  const salesTotal = emptyCurrencyMap();
  const revenueRecorded = emptyCurrencyMap();
  const expectedProfit = emptyCurrencyMap();
  const realizedProfit = emptyCurrencyMap();
  const expensesTotal = emptyCurrencyMap();
  const cashIn = emptyCurrencyMap();
  const cashOut = emptyCurrencyMap();
  const netCashFlow = emptyCurrencyMap();
  const customerDebts = emptyCurrencyMap();
  const supplierPayables = emptyCurrencyMap();

  const paymentLedger = input.allPayments ?? input.payments;

  const unconverted = new Set<Currency>();
  let ilsNetBalance = 0;
  let ilsRealizedProfit = 0;

  const toIlsIfKnown = (amount: number, currency: Currency, fx: number | null): number | null => {
    if (currency === 'ILS') return amount;
    if (fx && fx > 0) return amount * fx;
    unconverted.add(currency);
    return null;
  };

  for (const sale of input.sales) {
    if (sale.status === 'reversed') continue;
    salesTotal[sale.currency] = roundMoney(salesTotal[sale.currency] + sale.sale_price);
    revenueRecorded[sale.currency] = roundMoney(revenueRecorded[sale.currency] + sale.sale_price);

    const expProfit = roundMoney(sale.sale_price - sale.cost_basis);
    expectedProfit[sale.currency] = roundMoney(expectedProfit[sale.currency] + expProfit);

    const realProfit = computeSaleRealizedProfit(sale, paymentLedger);
    realizedProfit[sale.currency] = roundMoney(realizedProfit[sale.currency] + realProfit);
    const ilsProfit = toIlsIfKnown(realProfit, sale.currency, sale.fx_rate_to_ils);
    if (ilsProfit !== null) ilsRealizedProfit += ilsProfit;

    const { remaining } = getSalePaymentStatus(sale, paymentLedger);
    if (remaining > 0) {
      customerDebts[sale.currency] = roundMoney(customerDebts[sale.currency] + remaining);
    }
  }

  for (const purchase of input.purchases) {
    const { remaining } = getPurchasePaymentStatus(purchase, paymentLedger);
    if (remaining > 0) {
      supplierPayables[purchase.currency] = roundMoney(
        supplierPayables[purchase.currency] + remaining
      );
    }
  }

  for (const payment of input.payments) {
    if (payment.direction === 'incoming') {
      cashIn[payment.currency] = roundMoney(cashIn[payment.currency] + payment.amount);
      const ils = toIlsIfKnown(payment.amount, payment.currency, payment.fx_rate_to_ils);
      if (ils !== null) ilsNetBalance += ils;
    } else {
      cashOut[payment.currency] = roundMoney(cashOut[payment.currency] + payment.amount);
      const ils = toIlsIfKnown(payment.amount, payment.currency, payment.fx_rate_to_ils);
      if (ils !== null) ilsNetBalance -= ils;
    }
  }

  for (const expense of input.expenses) {
    expensesTotal[expense.currency] = roundMoney(expensesTotal[expense.currency] + expense.amount);
    cashOut[expense.currency] = roundMoney(cashOut[expense.currency] + expense.amount);
    const ils = toIlsIfKnown(expense.amount, expense.currency, expense.fx_rate_to_ils);
    if (ils !== null) ilsNetBalance -= ils;
  }

  for (const c of CURRENCIES) {
    netCashFlow[c] = roundMoney(cashIn[c] - cashOut[c]);
  }

  return {
    salesTotal,
    revenueRecorded,
    expectedProfit,
    realizedProfit,
    expensesTotal,
    cashIn,
    cashOut,
    netCashFlow,
    customerDebts,
    supplierPayables,
    ilsEquivalent: {
      netBalance: roundMoney(ilsNetBalance),
      realizedProfit: roundMoney(ilsRealizedProfit),
      unconvertedCurrencies: Array.from(unconverted),
    },
  };
}

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  bank_transfer: 'تحويل بنكي',
  e_wallet: 'محفظة إلكترونية',
  jawwal_pay: 'جوال باي',
  binance_usdt: 'Binance / USDT',
  other: 'طريقة أخرى',
};

export function normalizePaymentMethod(method: string): Exclude<PaymentMethod, 'cash'> {
  if (method === 'cash') return 'bank_transfer';
  if (
    method === 'e_wallet' ||
    method === 'bank_transfer' ||
    method === 'jawwal_pay' ||
    method === 'binance_usdt' ||
    method === 'other'
  ) {
    return method;
  }
  return 'bank_transfer';
}

export function getPaymentMethodLabel(method: string): string {
  const normalized = normalizePaymentMethod(method);
  return PAYMENT_METHOD_LABELS[normalized] ?? normalized;
}

export function calculateWalletBalances(
  payments: Payment[],
  expenses: Expense[]
): Record<Exclude<PaymentMethod, 'cash'>, CurrencyMap> {
  const wallets: Record<Exclude<PaymentMethod, 'cash'>, CurrencyMap> = {
    bank_transfer: emptyCurrencyMap(),
    e_wallet: emptyCurrencyMap(),
    jawwal_pay: emptyCurrencyMap(),
    binance_usdt: emptyCurrencyMap(),
    other: emptyCurrencyMap(),
  };

  for (const p of payments) {
    const bucket = normalizePaymentMethod(p.payment_method);
    const delta = p.direction === 'incoming' ? p.amount : -p.amount;
    wallets[bucket][p.currency] = roundMoney(wallets[bucket][p.currency] + delta);
  }

  for (const e of expenses) {
    const bucket = normalizePaymentMethod(e.payment_method);
    wallets[bucket][e.currency] = roundMoney(wallets[bucket][e.currency] - e.amount);
  }

  return wallets;
}

export const DEPARTMENT_LABELS: Record<SaleDepartment, string> = {
  subscriptions: 'الاشتراكات الرقمية',
  media: 'التصوير والمونتاج',
  marketing: 'التسويق الرقمي',
  software: 'الخدمات البرمجية',
};

export interface DepartmentMetrics {
  count: number;
  salesTotal: CurrencyMap;
  realizedProfit: CurrencyMap;
  remainingDebt: CurrencyMap;
}

export function calculateDepartmentBreakdown(
  sales: Sale[],
  payments: Payment[]
): Record<SaleDepartment, DepartmentMetrics> {
  const result: Record<SaleDepartment, DepartmentMetrics> = {
    subscriptions: {
      count: 0,
      salesTotal: emptyCurrencyMap(),
      realizedProfit: emptyCurrencyMap(),
      remainingDebt: emptyCurrencyMap(),
    },
    media: {
      count: 0,
      salesTotal: emptyCurrencyMap(),
      realizedProfit: emptyCurrencyMap(),
      remainingDebt: emptyCurrencyMap(),
    },
    marketing: {
      count: 0,
      salesTotal: emptyCurrencyMap(),
      realizedProfit: emptyCurrencyMap(),
      remainingDebt: emptyCurrencyMap(),
    },
    software: {
      count: 0,
      salesTotal: emptyCurrencyMap(),
      realizedProfit: emptyCurrencyMap(),
      remainingDebt: emptyCurrencyMap(),
    },
  };

  for (const sale of sales) {
    if (sale.status !== 'active') continue;
    const dept: SaleDepartment =
      sale.department === 'media' || sale.department === 'marketing' || sale.department === 'software'
        ? sale.department
        : 'subscriptions';
    const bucket = result[dept];
    const payStatus = getSalePaymentStatus(sale, payments);
    const realized = computeSaleRealizedProfit(sale, payments);

    bucket.count += 1;
    bucket.salesTotal[sale.currency] = roundMoney(bucket.salesTotal[sale.currency] + sale.sale_price);
    bucket.realizedProfit[sale.currency] = roundMoney(bucket.realizedProfit[sale.currency] + realized);
    bucket.remainingDebt[sale.currency] = roundMoney(bucket.remainingDebt[sale.currency] + payStatus.remaining);
  }

  return result;
}

export const ENTITY_TYPE_LABELS: Record<string, string> = {
  supplier: 'مورد',
  customer: 'عميل',
  account: 'حساب رقمي',
  account_history: 'سجل حالة حساب',
  purchase: 'عملية شراء',
  sale: 'عملية بيع',
  payment: 'دفعة مالية',
  expense: 'مصروف تشغيلي',
  invoice: 'فاتورة',
  notification: 'تنبيه',
  activity: 'النظام',
};

export const ACTION_LABELS: Record<string, string> = {
  create: 'إنشاء',
  update: 'تحديث',
  delete: 'حذف نهائي',
  reverse: 'عكس محاسبي',
  payment: 'دفعة مالية',
  status_change: 'تغيير حالة',
  restore: 'استعادة نسخة',
  vault_rotate: 'تغيير عبارة الخزينة',
};
