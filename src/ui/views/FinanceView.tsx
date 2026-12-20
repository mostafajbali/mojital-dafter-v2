import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { Currency, Expense, PaymentMethod, StoreSnapshot } from '../../domain/types';
import {
  calculateFinancialSummary,
  calculateWalletBalances,
  CURRENCIES,
  formatCurrency,
  getPaymentMethodLabel,
  getPurchasePaymentStatus,
  getSalePaymentStatus,
  PAYMENT_METHOD_LABELS,
} from '../../domain/finance';
import { dafterRepo } from '../../data/repository';
import { ConfirmDeleteModal, CurrencyBreakdown, EmptyState, Modal } from '../components/SharedUi';

export function FinanceView({
  snapshot,
  onNotify,
}: {
  snapshot: StoreSnapshot;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [tab, setTab] = React.useState<'debts' | 'expenses' | 'payments' | 'invoices'>('debts');
  const [showAddExp, setShowAddExp] = React.useState(false);
  const [deleteExp, setDeleteExp] = React.useState<Expense | null>(null);

  // Expense form
  const [category, setCategory] = React.useState('تسويق وإعلانات');
  const [description, setDescription] = React.useState('');
  const [amount, setAmount] = React.useState('');
  const [currency, setCurrency] = React.useState<Currency>('ILS');
  const [fxRate, setFxRate] = React.useState('');
  const [payMethod, setPayMethod] = React.useState<PaymentMethod>('bank_transfer');
  const [receiptRef, setReceiptRef] = React.useState('');

  const summary = calculateFinancialSummary({
    sales: snapshot.sales,
    payments: snapshot.payments,
    purchases: snapshot.purchases,
    expenses: snapshot.expenses,
  });

  const walletBalances = calculateWalletBalances(snapshot.payments, snapshot.expenses);

  const customerMap = new Map(snapshot.customers.map((c) => [c.id, c.name]));
  const supplierMap = new Map(snapshot.suppliers.map((s) => [s.id, s.platform_name]));

  const unpaidSales = snapshot.sales
    .filter((s) => s.status === 'active')
    .map((s) => ({ sale: s, status: getSalePaymentStatus(s, snapshot.payments) }))
    .filter((x) => x.status.remaining > 0);

  const unpaidPurchases = snapshot.purchases
    .map((p) => ({ purchase: p, status: getPurchasePaymentStatus(p, snapshot.payments) }))
    .filter((x) => x.status.remaining > 0);

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    await dafterRepo.createExpense({
      category,
      description,
      amount: Number(amount),
      currency,
      fx_rate_to_ils: fxRate ? Number(fxRate) : null,
      payment_method: payMethod,
      receipt_ref: receiptRef,
    });
    setShowAddExp(false);
    setDescription('');
    setAmount('');
    setReceiptRef('');
    onNotify('تم تسجيل المصروف التشغيلي بنجاح.', 'success');
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">المالية والديون والمصروفات</h1>
          <p className="page-sub">رصيد مالي إجمالي موحد حسب العملة دون خلط، وفصل المصروفات عن تكلفة المخزون</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setShowAddExp(true)}>
          <Plus size={16} /> تسجيل مصروف تشغيلي
        </button>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card accent">
          <div className="kpi-label">إجمالي الرصيد المالي (التدفق الصافي)</div>
          <div className="kpi-value"><CurrencyBreakdown map={summary.netCashFlow} /></div>
          <div className="kpi-sub">مكافئ ILS موثّق: <span className="num">{formatCurrency(summary.ilsEquivalent.netBalance, 'ILS')}</span></div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">رصيد محفظة البنك (تحويل بنكي)</div>
          <div className="kpi-value"><CurrencyBreakdown map={walletBalances.bank_transfer} /></div>
          <div className="kpi-sub">محفظة إلكترونية: <CurrencyBreakdown map={walletBalances.e_wallet} /></div>
        </div>
        <div className="kpi-card warn">
          <div className="kpi-label">ديون العملاء</div>
          <div className="kpi-value"><CurrencyBreakdown map={summary.customerDebts} /></div>
        </div>
        <div className="kpi-card danger">
          <div className="kpi-label">مستحقات الموردين</div>
          <div className="kpi-value"><CurrencyBreakdown map={summary.supplierPayables} /></div>
        </div>
      </div>

      <div className="tabs">
        <button type="button" className={`tab-btn ${tab === 'debts' ? 'active' : ''}`} onClick={() => setTab('debts')}>
          الديون والمستحقات ({unpaidSales.length + unpaidPurchases.length})
        </button>
        <button type="button" className={`tab-btn ${tab === 'expenses' ? 'active' : ''}`} onClick={() => setTab('expenses')}>
          المصروفات التشغيلية ({snapshot.expenses.length})
        </button>
        <button type="button" className={`tab-btn ${tab === 'payments' ? 'active' : ''}`} onClick={() => setTab('payments')}>
          سجل الدفعات ({snapshot.payments.length})
        </button>
        <button type="button" className={`tab-btn ${tab === 'invoices' ? 'active' : ''}`} onClick={() => setTab('invoices')}>
          الفواتير الاختيارية ({snapshot.invoices.length})
        </button>
      </div>

      {tab === 'debts' ? (
        <div className="grid-2">
          <div className="panel">
            <div className="panel-header"><h2 className="panel-title">ديون العملاء ({unpaidSales.length})</h2></div>
            <div className="panel-body" style={{ padding: 0 }}>
              {unpaidSales.length === 0 ? (
                <EmptyState title="لا توجد ديون على العملاء" description="جميع المبيعات المسجلة محصّلة بالكامل." />
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr><th>العميل / الخدمة</th><th>المتبقي</th><th>إجراء</th></tr>
                    </thead>
                    <tbody>
                      {unpaidSales.map(({ sale, status }) => (
                        <tr key={sale.id}>
                          <td>
                            <strong>{customerMap.get(sale.customer_id) ?? 'عميل'}</strong>
                            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{sale.service_name}</div>
                          </td>
                          <td className="num" style={{ color: 'var(--danger)' }}>
                            {formatCurrency(status.remaining, sale.currency)}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={async () => {
                                await dafterRepo.recordPayment({
                                  direction: 'incoming',
                                  target_type: 'sale',
                                  sale_id: sale.id,
                                  customer_id: sale.customer_id,
                                  amount: status.remaining,
                                  currency: sale.currency,
                                  fx_rate_to_ils: sale.fx_rate_to_ils,
                                  payment_method: 'bank_transfer',
                                  notes: `تحصيل متبقي دين: ${sale.service_name}`,
                                });
                                onNotify('تم تحصيل الدين بالكامل.', 'success');
                              }}
                            >
                              تحصيل كامل
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          <div className="panel">
            <div className="panel-header"><h2 className="panel-title">مستحقات الموردين ({unpaidPurchases.length})</h2></div>
            <div className="panel-body" style={{ padding: 0 }}>
              {unpaidPurchases.length === 0 ? (
                <EmptyState title="لا توجد مستحقات للموردين" description="جميع المشتريات مسددة بالكامل." />
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr><th>المورد / الصنف</th><th>المتبقي</th><th>إجراء</th></tr>
                    </thead>
                    <tbody>
                      {unpaidPurchases.map(({ purchase, status }) => (
                        <tr key={purchase.id}>
                          <td>
                            <strong>{supplierMap.get(purchase.supplier_id) ?? 'مورد'}</strong>
                            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{purchase.item_name}</div>
                          </td>
                          <td className="num" style={{ color: 'var(--danger)' }}>
                            {formatCurrency(status.remaining, purchase.currency)}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={async () => {
                                await dafterRepo.recordPayment({
                                  direction: 'outgoing',
                                  target_type: 'purchase',
                                  purchase_id: purchase.id,
                                  supplier_id: purchase.supplier_id,
                                  amount: status.remaining,
                                  currency: purchase.currency,
                                  fx_rate_to_ils: purchase.fx_rate_to_ils,
                                  payment_method: 'bank_transfer',
                                  notes: `سداد مستحق مورد: ${purchase.item_name}`,
                                });
                                onNotify('تم سداد مستحق المورد.', 'success');
                              }}
                            >
                              سداد كامل
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {tab === 'expenses' ? (
        <div className="panel">
          <div className="panel-body" style={{ padding: 0 }}>
            {snapshot.expenses.length === 0 ? (
              <EmptyState title="لا توجد مصروفات تشغيلية" description="سجّل المصروفات العامة كالإعلانات والاشتراكات التشغيلية هنا." />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr><th>الوصف</th><th>التصنيف</th><th>المبلغ</th><th>طريقة الدفع</th><th>التاريخ</th><th>إجراء</th></tr>
                  </thead>
                  <tbody>
                    {snapshot.expenses.map((e) => (
                      <tr key={e.id}>
                        <td><strong>{e.description}</strong></td>
                        <td><span className="badge badge-neutral">{e.category}</span></td>
                        <td className="num">{formatCurrency(e.amount, e.currency)}</td>
                        <td>{getPaymentMethodLabel(e.payment_method)}</td>
                        <td className="num">{e.expense_date}</td>
                        <td>
                          <button type="button" className="btn btn-sm btn-danger-outline" onClick={() => setDeleteExp(e)}>
                            <Trash2 size={13} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {tab === 'payments' ? (
        <div className="panel">
          <div className="panel-body" style={{ padding: 0 }}>
            {snapshot.payments.length === 0 ? (
              <EmptyState title="لا توجد دفعات بعد" description="تظهر جميع التحصيلات والمدفوعات هنا تلقائياً." />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr><th>الاتجاه</th><th>المبلغ</th><th>طريقة الدفع</th><th>التاريخ</th><th>البيان</th></tr>
                  </thead>
                  <tbody>
                    {snapshot.payments.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <span className={`badge ${p.direction === 'incoming' ? 'badge-success' : 'badge-danger'}`}>
                            {p.direction === 'incoming' ? 'تحصيل وارد' : 'دفعة صادرة'}
                          </span>
                        </td>
                        <td className="num">{formatCurrency(p.amount, p.currency)}</td>
                        <td>{getPaymentMethodLabel(p.payment_method)}</td>
                        <td className="num">{p.payment_date}</td>
                        <td>{p.notes || p.target_type}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {tab === 'invoices' ? (
        <div className="panel">
          <div className="panel-body" style={{ padding: 0 }}>
            {snapshot.invoices.length === 0 ? (
              <EmptyState title="لا توجد فواتير اختيارية" description="يمكنك تفعيل خيار إصدار فاتورة عند تسجيل أي عملية بيع عند الحاجة." />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr><th>رقم الفاتورة</th><th>النوع</th><th>المبلغ</th><th>التاريخ</th><th>ملاحظات</th></tr>
                  </thead>
                  <tbody>
                    {snapshot.invoices.map((inv) => (
                      <tr key={inv.id}>
                        <td className="ltr"><strong>{inv.invoice_number}</strong></td>
                        <td>{inv.invoice_type === 'sale' ? 'بيع' : 'شراء'}</td>
                        <td className="num">{formatCurrency(inv.amount, inv.currency)}</td>
                        <td className="num">{inv.issued_date}</td>
                        <td>{inv.notes || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {showAddExp ? (
        <Modal
          title="تسجيل مصروف تشغيلي"
          onClose={() => setShowAddExp(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setShowAddExp(false)}>إلغاء</button>
              <button type="submit" form="add-exp-form" className="btn btn-primary">حفظ المصروف</button>
            </>
          }
        >
          <form id="add-exp-form" onSubmit={handleAddExpense} className="form-grid">
            <div className="form-field">
              <label>التصنيف</label>
              <select value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="تسويق وإعلانات">تسويق وإعلانات</option>
                <option value="أدوات واشتراكات تشغيلية">أدوات واشتراكات تشغيلية</option>
                <option value="عمولات تحويل">عمولات تحويل</option>
                <option value="مصروفات عامة">مصروفات عامة</option>
              </select>
            </div>
            <div className="form-field">
              <label>الوصف *</label>
              <input value={description} onChange={(e) => setDescription(e.target.value)} required placeholder="مثال: حملة إعلانية" />
            </div>
            <div className="form-field">
              <label>المبلغ *</label>
              <input type="number" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required />
            </div>
            <div className="form-field">
              <label>العملة</label>
              <select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
                {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="form-field">
              <label>طريقة الدفع</label>
              <select value={payMethod} onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}>
                {Object.entries(PAYMENT_METHOD_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            {currency !== 'ILS' ? (
              <div className="form-field">
                <label>سعر الصرف للشيكل (اختياري)</label>
                <input type="number" step="0.0001" value={fxRate} onChange={(e) => setFxRate(e.target.value)} />
              </div>
            ) : null}
            <div className="form-field full">
              <label>مرجع الفاتورة / الإيصال (اختياري)</label>
              <input value={receiptRef} onChange={(e) => setReceiptRef(e.target.value)} />
            </div>
          </form>
        </Modal>
      ) : null}

      {deleteExp ? (
        <ConfirmDeleteModal
          entityLabel={deleteExp.description}
          onConfirm={() => dafterRepo.hardDelete('expense', deleteExp.id, deleteExp.description)}
          onClose={() => setDeleteExp(null)}
        />
      ) : null}
    </div>
  );
}
