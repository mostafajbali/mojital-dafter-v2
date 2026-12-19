import { describe, it, expect } from 'vitest';
import {
  calculateFinancialSummary,
  getSalePaymentStatus,
  getPurchasePaymentStatus,
  computeSaleRealizedProfit,
} from '../../src/domain/finance';
import type { Sale, Payment, Purchase, Expense } from '../../src/domain/types';

const baseSale = (overrides: Partial<Sale> = {}): Sale => ({
  id: 'sale-1',
  customer_id: 'cust-1',
  account_id: 'acc-1',
  source_type: 'inventory',
  service_name: 'Netflix 4K',
  seats_sold: 1,
  sale_price: 100,
  cost_basis: 40,
  currency: 'ILS',
  fx_rate_to_ils: null,
  sale_date: '2026-12-10',
  delivery_details: '',
  status: 'active',
  reversed_reason: '',
  notes: '',
  version: 1,
  created_at: '2026-12-10T10:00:00Z',
  updated_at: '2026-12-10T10:00:00Z',
  ...overrides,
});

const basePayment = (overrides: Partial<Payment> = {}): Payment => ({
  id: 'pay-1',
  direction: 'incoming',
  target_type: 'sale',
  sale_id: 'sale-1',
  purchase_id: null,
  customer_id: 'cust-1',
  supplier_id: null,
  amount: 100,
  currency: 'ILS',
  fx_rate_to_ils: null,
  payment_method: 'cash',
  payment_date: '2026-12-10',
  idempotency_key: 'idem-1',
  notes: '',
  version: 1,
  created_at: '2026-12-10T10:00:00Z',
  updated_at: '2026-12-10T10:00:00Z',
  ...overrides,
});

describe('Financial Engine — strict accounting separation', () => {
  it('separates expected profit from cash-realized profit on partial payment', () => {
    const sale = baseSale({ sale_price: 100, cost_basis: 40 }); // expected profit = 60
    const partialPayment = basePayment({ amount: 50 }); // 50% collected => realized profit = 30

    const realized = computeSaleRealizedProfit(sale, [partialPayment]);
    expect(realized).toBe(30);

    const summary = calculateFinancialSummary({
      sales: [sale],
      payments: [partialPayment],
      purchases: [],
      expenses: [],
    });

    expect(summary.salesTotal.ILS).toBe(100);
    expect(summary.expectedProfit.ILS).toBe(60);
    expect(summary.realizedProfit.ILS).toBe(30);
    expect(summary.cashIn.ILS).toBe(50);
    expect(summary.customerDebts.ILS).toBe(50);
  });

  it('shows zero realized profit when sale is completely unpaid', () => {
    const sale = baseSale({ sale_price: 120, cost_basis: 50 });
    const summary = calculateFinancialSummary({
      sales: [sale],
      payments: [],
      purchases: [],
      expenses: [],
    });
    expect(summary.expectedProfit.ILS).toBe(70);
    expect(summary.realizedProfit.ILS).toBe(0);
    expect(summary.customerDebts.ILS).toBe(120);
  });

  it('never mixes ILS, USD, and USDT without a recorded FX rate', () => {
    const saleIls = baseSale({ id: 's1', sale_price: 100, cost_basis: 40, currency: 'ILS' });
    const saleUsd = baseSale({ id: 's2', sale_price: 20, cost_basis: 10, currency: 'USD', fx_rate_to_ils: null });
    const payIls = basePayment({ id: 'p1', sale_id: 's1', amount: 100, currency: 'ILS' });
    const payUsd = basePayment({ id: 'p2', sale_id: 's2', amount: 20, currency: 'USD', idempotency_key: 'i2' });

    const summary = calculateFinancialSummary({
      sales: [saleIls, saleUsd],
      payments: [payIls, payUsd],
      purchases: [],
      expenses: [],
    });

    expect(summary.salesTotal.ILS).toBe(100);
    expect(summary.salesTotal.USD).toBe(20);
    expect(summary.salesTotal.USDT).toBe(0);
    expect(summary.ilsEquivalent.netBalance).toBe(100);
    expect(summary.ilsEquivalent.unconvertedCurrencies).toContain('USD');
  });

  it('includes USD/USDT in ILS equivalent ONLY when fx_rate_to_ils is explicitly recorded', () => {
    const payUsd = basePayment({
      id: 'p1',
      amount: 10,
      currency: 'USD',
      fx_rate_to_ils: 3.7,
      idempotency_key: 'i-fx',
    });
    const saleUsd = baseSale({
      id: 'sale-1',
      sale_price: 10,
      cost_basis: 5,
      currency: 'USD',
      fx_rate_to_ils: 3.7,
    });

    const summary = calculateFinancialSummary({
      sales: [saleUsd],
      payments: [payUsd],
      purchases: [],
      expenses: [],
    });

    expect(summary.ilsEquivalent.netBalance).toBeCloseTo(37, 2);
    expect(summary.ilsEquivalent.unconvertedCurrencies).toHaveLength(0);
  });

  it('tracks supplier payables and operating expenses separately from inventory cost', () => {
    const purchase: Purchase = {
      id: 'pur-1',
      supplier_id: 'sup-1',
      account_id: 'acc-1',
      customer_id: null,
      purpose: 'stock',
      item_name: 'ChatGPT Plus',
      quantity: 1,
      total_cost: 80,
      currency: 'USDT',
      fx_rate_to_ils: null,
      purchase_date: '2026-12-09',
      invoice_number: '',
      notes: '',
      version: 1,
      created_at: '2026-12-09T10:00:00Z',
      updated_at: '2026-12-09T10:00:00Z',
    };
    const supplierPay = basePayment({
      id: 'p-sup',
      direction: 'outgoing',
      target_type: 'purchase',
      sale_id: null,
      purchase_id: 'pur-1',
      customer_id: null,
      supplier_id: 'sup-1',
      amount: 30,
      currency: 'USDT',
      payment_method: 'binance_usdt',
      idempotency_key: 'i-sup',
    });
    const expense: Expense = {
      id: 'exp-1',
      category: 'تسويق',
      description: 'إعلان ممول',
      amount: 45,
      currency: 'ILS',
      fx_rate_to_ils: null,
      payment_method: 'cash',
      expense_date: '2026-12-10',
      receipt_ref: '',
      notes: '',
      version: 1,
      created_at: '2026-12-10T10:00:00Z',
      updated_at: '2026-12-10T10:00:00Z',
    };

    const summary = calculateFinancialSummary({
      sales: [],
      payments: [supplierPay],
      purchases: [purchase],
      expenses: [expense],
    });

    expect(summary.supplierPayables.USDT).toBe(50);
    expect(summary.expensesTotal.ILS).toBe(45);
    expect(summary.cashOut.USDT).toBe(30);
    expect(summary.cashOut.ILS).toBe(45);
    expect(getPurchasePaymentStatus(purchase, [supplierPay]).status).toBe('partial');
  });

  it('excludes reversed sales from revenue, expected profit, and debts', () => {
    const reversed = baseSale({ status: 'reversed', reversed_reason: 'خطأ إدخال' });
    const summary = calculateFinancialSummary({
      sales: [reversed],
      payments: [],
      purchases: [],
      expenses: [],
    });
    expect(summary.salesTotal.ILS).toBe(0);
    expect(summary.customerDebts.ILS).toBe(0);
  });

  it('derives accurate sale payment status for unpaid, partial, and paid', () => {
    const sale = baseSale({ sale_price: 100 });
    expect(getSalePaymentStatus(sale, []).status).toBe('unpaid');
    expect(getSalePaymentStatus(sale, [basePayment({ amount: 40 })]).status).toBe('partial');
    expect(
      getSalePaymentStatus(sale, [
        basePayment({ id: 'p1', amount: 40 }),
        basePayment({ id: 'p2', amount: 60, idempotency_key: 'i2' }),
      ]).status
    ).toBe('paid');
  });
});
