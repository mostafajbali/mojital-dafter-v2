import React from 'react';
import { Plus, Wallet, RotateCcw, Trash2 } from 'lucide-react';
import type { Currency, DigitalAccount, PaymentMethod, Sale, SaleSourceType, StoreSnapshot } from '../../domain/types';
import { CURRENCIES, formatCurrency, getSalePaymentStatus, PAYMENT_METHOD_LABELS } from '../../domain/finance';
import { deriveAccountStatus, getRemainingSeats } from '../../domain/accounts';
import { findDuplicateCustomers } from '../../domain/customers';
import { dafterRepo } from '../../data/repository';
import { ConfirmDeleteModal, EmptyState, Modal } from '../components/SharedUi';

export function SalesView({
  snapshot,
  onNotify,
  preselectedAccount,
  openCreateModal,
  onOpenCreateModal,
  onCloseCreateModal,
}: {
  snapshot: StoreSnapshot;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
  preselectedAccount: DigitalAccount | null;
  openCreateModal: boolean;
  onOpenCreateModal: () => void;
  onCloseCreateModal: () => void;
}) {
  const [statusFilter, setStatusFilter] = React.useState<'all' | 'paid' | 'partial' | 'unpaid' | 'reversed'>('all');
  const [payTarget, setPayTarget] = React.useState<Sale | null>(null);
  const [reverseTarget, setReverseTarget] = React.useState<Sale | null>(null);
  const [reverseReason, setReverseReason] = React.useState('');
  const [reverseRefund, setReverseRefund] = React.useState(true);
  const [deleteTarget, setDeleteTarget] = React.useState<Sale | null>(null);
  const [busy, setBusy] = React.useState(false);

  // New Sale form state
  const [sourceType, setSourceType] = React.useState<SaleSourceType>('inventory');
  const [accountId, setAccountId] = React.useState('');
  const [serviceName, setServiceName] = React.useState('');
  const [seatsSold, setSeatsSold] = React.useState('1');
  const [customerId, setCustomerId] = React.useState('');
  const [quickCustName, setQuickCustName] = React.useState('');
  const [quickCustPhone, setQuickCustPhone] = React.useState('');
  const [salePrice, setSalePrice] = React.useState('');
  const [costBasis, setCostBasis] = React.useState('');
  const [currency, setCurrency] = React.useState<Currency>('ILS');
  const [fxRate, setFxRate] = React.useState('');
  const [initialPaid, setInitialPaid] = React.useState('');
  const [paymentMethod, setPaymentMethod] = React.useState<PaymentMethod>('bank_transfer');
  const [saleDate, setSaleDate] = React.useState(new Date().toISOString().slice(0, 10));
  const [deliveryDetails, setDeliveryDetails] = React.useState('');
  const [createInvoice, setCreateInvoice] = React.useState(false);

  // Add payment modal state
  const [addPayAmount, setAddPayAmount] = React.useState('');
  const [addPayMethod, setAddPayMethod] = React.useState<PaymentMethod>('bank_transfer');
  const [addPayNotes, setAddPayNotes] = React.useState('');

  React.useEffect(() => {
    if (preselectedAccount) {
      setSourceType('inventory');
      setAccountId(preselectedAccount.id);
      setServiceName(`${preselectedAccount.platform} — ${preselectedAccount.product_type}`);
      setCurrency(preselectedAccount.currency);
      setSeatsSold('1');
    } else if (openCreateModal) {
      setAccountId('');
      setServiceName('');
      setSeatsSold('1');
    }
  }, [preselectedAccount, openCreateModal]);

  const todayIso = new Date().toISOString().slice(0, 10);
  const availableAccounts = snapshot.accounts.filter((a) => {
    const st = deriveAccountStatus(a, todayIso);
    return (st === 'available' || st === 'partially_sold') && getRemainingSeats(a) > 0;
  });

  const customerMap = new Map(snapshot.customers.map((c) => [c.id, c]));
  const dupMatches = !customerId && (quickCustName || quickCustPhone)
    ? findDuplicateCustomers(snapshot.customers, quickCustName, quickCustPhone)
    : [];

  const filteredSales = snapshot.sales.filter((s) => {
    if (statusFilter === 'all') return true;
    if (statusFilter === 'reversed') return s.status === 'reversed';
    if (s.status === 'reversed') return false;
    return getSalePaymentStatus(s, snapshot.payments).status === statusFilter;
  });

  const handleCreateSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      let resolvedCustomerId = customerId;
      if (!resolvedCustomerId) {
        if (!quickCustPhone.trim()) {
          onNotify('اختر عميلاً حالياً أو أدخل رقم التواصل.', 'error');
          return;
        }
        const created = await dafterRepo.createCustomer({
          name: quickCustName.trim() || quickCustPhone.trim(),
          phone: quickCustPhone.trim(),
        });
        resolvedCustomerId = created.id;
      }

      const price = Number(salePrice);
      const paid = initialPaid === '' ? price : Number(initialPaid);

      await dafterRepo.createSale({
        customer_id: resolvedCustomerId,
        account_id: sourceType === 'inventory' && accountId ? accountId : null,
        source_type: sourceType,
        service_name: serviceName,
        seats_sold: Number(seatsSold || 1),
        sale_price: price,
        cost_basis: costBasis ? Number(costBasis) : undefined,
        currency,
        fx_rate_to_ils: fxRate ? Number(fxRate) : null,
        sale_date: saleDate,
        delivery_details: deliveryDetails,
        initial_paid: paid,
        payment_method: paymentMethod,
        create_invoice: createInvoice,
      });

      onCloseCreateModal();
      setServiceName('');
      setSalePrice('');
      setCostBasis('');
      setInitialPaid('');
      setQuickCustName('');
      setQuickCustPhone('');
      setDeliveryDetails('');
      setCreateInvoice(false);
      onNotify('تم تسجيل عملية البيع وتحديث المقاعد والأرصدة بنجاح.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تسجيل البيع.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    try {
      await dafterRepo.recordPayment({
        direction: 'incoming',
        target_type: 'sale',
        sale_id: payTarget.id,
        customer_id: payTarget.customer_id,
        amount: Number(addPayAmount),
        currency: payTarget.currency,
        fx_rate_to_ils: payTarget.fx_rate_to_ils,
        payment_method: addPayMethod,
        notes: addPayNotes || `تحصيل دفعة لعملية ${payTarget.service_name}`,
      });
      setPayTarget(null);
      setAddPayAmount('');
      setAddPayNotes('');
      onNotify('تم تسجيل الدفعة وتحديث الرصيد بنجاح.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تسجيل الدفعة.', 'error');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">المبيعات والتسليم</h1>
          <p className="page-sub">تسجيل سريع للمبيعات، الدفع الكامل أو الجزئي، وربط المقاعد والتسليم</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={onOpenCreateModal}>
          <Plus size={16} /> تسجيل بيع جديد
        </button>
      </div>

      <div className="tabs">
        {(
          [
            ['all', 'الكل'],
            ['paid', 'مدفوعة'],
            ['partial', 'مدفوعة جزئياً'],
            ['unpaid', 'غير مدفوعة'],
            ['reversed', 'معكوسة محاسبياً'],
          ] as const
        ).map(([val, label]) => (
          <button
            key={val}
            type="button"
            className={`tab-btn ${statusFilter === val ? 'active' : ''}`}
            onClick={() => setStatusFilter(val)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="panel">
        <div className="panel-body" style={{ padding: 0 }}>
          {filteredSales.length === 0 ? (
            <EmptyState title="لا توجد مبيعات في هذا التصنيف" description="سجّل أول عملية بيع من المخزون أو حسب الطلب." />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>الخدمة والعميل</th>
                    <th>المقاعد</th>
                    <th>السعر</th>
                    <th>المدفوع / المتبقي</th>
                    <th>التاريخ</th>
                    <th>الحالة</th>
                    <th>إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSales.map((s) => {
                    const cust = customerMap.get(s.customer_id);
                    const { paid, remaining, status } = getSalePaymentStatus(s, snapshot.payments);
                    return (
                      <tr key={s.id} style={s.status === 'reversed' ? { opacity: 0.65 } : undefined}>
                        <td>
                          <strong>{s.service_name}</strong>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            {cust ? `${cust.name} (${cust.phone})` : 'عميل'}
                          </div>
                        </td>
                        <td className="num">{s.seats_sold}</td>
                        <td className="num">{formatCurrency(s.sale_price, s.currency)}</td>
                        <td>
                          <div className="num" style={{ color: 'var(--success)' }}>
                            مدفوع: {formatCurrency(paid, s.currency)}
                          </div>
                          {remaining > 0 ? (
                            <div className="num" style={{ color: 'var(--danger)', fontSize: 12 }}>
                              متبقٍ: {formatCurrency(remaining, s.currency)}
                            </div>
                          ) : null}
                        </td>
                        <td className="num">{s.sale_date}</td>
                        <td>
                          {s.status === 'reversed' ? (
                            <span className="badge badge-neutral">معكوسة</span>
                          ) : status === 'paid' ? (
                            <span className="badge badge-success">مدفوعة</span>
                          ) : status === 'partial' ? (
                            <span className="badge badge-warn">جزئية</span>
                          ) : (
                            <span className="badge badge-danger">غير مدفوعة</span>
                          )}
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 6 }}>
                            {s.status === 'active' && remaining > 0 ? (
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                onClick={() => {
                                  setPayTarget(s);
                                  setAddPayAmount(String(remaining));
                                }}
                              >
                                <Wallet size={13} /> تحصيل
                              </button>
                            ) : null}
                            {s.status === 'active' ? (
                              <button
                                type="button"
                                className="btn btn-sm"
                                title="عكس محاسبي وإرجاع المقعد"
                                onClick={() => {
                                  setReverseTarget(s);
                                  setReverseReason('');
                                  setReverseRefund(true);
                                }}
                              >
                                <RotateCcw size={13} /> عكس
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="btn btn-sm btn-danger-outline"
                              aria-label="حذف البيع"
                              onClick={() => setDeleteTarget(s)}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Create Sale Modal */}
      {openCreateModal ? (
        <Modal
          title="تسجيل عملية بيع جديدة"
          onClose={onCloseCreateModal}
          footer={
            <>
              <button type="button" className="btn" onClick={onCloseCreateModal}>
                إلغاء
              </button>
              <button type="submit" form="create-sale-form" className="btn btn-primary" disabled={busy}>
                {busy ? 'جارٍ الحفظ...' : 'حفظ عملية البيع'}
              </button>
            </>
          }
        >
          <form id="create-sale-form" onSubmit={handleCreateSale} className="form-grid">
            <div className="form-field">
              <label>مصدر البيع</label>
              <select value={sourceType} onChange={(e) => setSourceType(e.target.value as SaleSourceType)}>
                <option value="inventory">من المخزون المتاح</option>
                <option value="on_demand_purchase">شراء لعميل محدد</option>
              </select>
            </div>

            {sourceType === 'inventory' ? (
              <div className="form-field">
                <label>الحساب الرقمي</label>
                <select
                  value={accountId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setAccountId(id);
                    const acc = availableAccounts.find((a) => a.id === id);
                    if (acc) {
                      setServiceName(`${acc.platform} — ${acc.product_type}`);
                      setCurrency(acc.currency);
                    }
                  }}
                >
                  <option value="">اختر حساباً متاحاً</option>
                  {availableAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.platform} ({a.product_type}) — متبقٍ {getRemainingSeats(a)} مقعد
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div className="form-field">
              <label>اسم الخدمة / المنتج *</label>
              <input value={serviceName} onChange={(e) => setServiceName(e.target.value)} required placeholder="مثال: Netflix 4K — مقعد" />
            </div>

            <div className="form-field">
              <label>عدد المقاعد</label>
              <input type="number" min="1" value={seatsSold} onChange={(e) => setSeatsSold(e.target.value)} required />
            </div>

            <div className="form-field full">
              <label>العميل (اختر عميلاً حالياً أو أضف سريعاً بالاسم والرقم)</label>
              <select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                <option value="">+ تسجيل عميل جديد سريعاً</option>
                {snapshot.customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} — {c.phone}
                  </option>
                ))}
              </select>
            </div>

            {!customerId ? (
              <>
                <div className="form-field">
                  <label>اسم العميل الجديد *</label>
                  <input value={quickCustName} onChange={(e) => setQuickCustName(e.target.value)} placeholder="الاسم" />
                </div>
                <div className="form-field">
                  <label>رقم التواصل *</label>
                  <input className="ltr" value={quickCustPhone} onChange={(e) => setQuickCustPhone(e.target.value)} placeholder="059xxxxxxx" />
                </div>
                {dupMatches.length > 0 ? (
                  <div className="form-field full alert-box alert-warn">
                    توجد تطابقات محتملة لعميل مسجل مسبقاً:{' '}
                    {dupMatches.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className="btn btn-sm"
                        style={{ marginInlineStart: 6 }}
                        onClick={() => setCustomerId(m.id)}
                      >
                        استخدام {m.name} ({m.phone})
                      </button>
                    ))}
                  </div>
                ) : null}
              </>
            ) : null}

            <div className="form-field">
              <label>سعر البيع *</label>
              <input type="number" step="0.01" min="0" value={salePrice} onChange={(e) => setSalePrice(e.target.value)} required />
            </div>
            <div className="form-field">
              <label>العملة</label>
              <select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label>المبلغ المحصّل الآن (اتركه فارغاً للدفع الكامل)</label>
              <input type="number" step="0.01" min="0" value={initialPaid} onChange={(e) => setInitialPaid(e.target.value)} placeholder={salePrice || '0'} />
            </div>
            <div className="form-field">
              <label>طريقة الدفع</label>
              <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}>
                {Object.entries(PAYMENT_METHOD_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label>التكلفة (تُحسب تلقائياً من الحساب عند الربط)</label>
              <input type="number" step="0.01" min="0" value={costBasis} onChange={(e) => setCostBasis(e.target.value)} placeholder="تلقائي" />
            </div>
            <div className="form-field">
              <label>تاريخ العملية</label>
              <input type="date" value={saleDate} onChange={(e) => setSaleDate(e.target.value)} />
            </div>
            {currency !== 'ILS' ? (
              <div className="form-field">
                <label>سعر الصرف للشيكل (اختياري)</label>
                <input type="number" step="0.0001" value={fxRate} onChange={(e) => setFxRate(e.target.value)} />
              </div>
            ) : null}
            <div className="form-field full">
              <label>تفاصيل التسليم للعميل</label>
              <input value={deliveryDetails} onChange={(e) => setDeliveryDetails(e.target.value)} placeholder="مثال: تم التسليم عبر واتساب — بروفايل #2" />
            </div>
            <div className="form-field full">
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input type="checkbox" checked={createInvoice} onChange={(e) => setCreateInvoice(e.target.checked)} />
                إصدار فاتورة اختيارية لهذه العملية
              </label>
            </div>
          </form>
        </Modal>
      ) : null}

      {/* Collect Payment Modal */}
      {payTarget ? (
        <Modal
          title={`تحصيل دفعة لعملية: ${payTarget.service_name}`}
          onClose={() => setPayTarget(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setPayTarget(null)}>إلغاء</button>
              <button type="submit" form="collect-payment-form" className="btn btn-primary">تأكيد التحصيل</button>
            </>
          }
        >
          <form id="collect-payment-form" onSubmit={handleAddPayment} className="form-grid">
            <div className="form-field">
              <label>المبلغ ({payTarget.currency}) *</label>
              <input type="number" step="0.01" min="0.01" value={addPayAmount} onChange={(e) => setAddPayAmount(e.target.value)} required />
            </div>
            <div className="form-field">
              <label>طريقة الدفع</label>
              <select value={addPayMethod} onChange={(e) => setAddPayMethod(e.target.value as PaymentMethod)}>
                {Object.entries(PAYMENT_METHOD_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>
            <div className="form-field full">
              <label>ملاحظات</label>
              <input value={addPayNotes} onChange={(e) => setAddPayNotes(e.target.value)} />
            </div>
          </form>
        </Modal>
      ) : null}

      {reverseTarget ? (
        <Modal
          title={`تأكيد العكس المحاسبي: ${reverseTarget.service_name}`}
          onClose={() => setReverseTarget(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setReverseTarget(null)}>إلغاء</button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={async () => {
                  try {
                    await dafterRepo.reverseSale(reverseTarget.id, reverseReason || 'عكس محاسبي بطلب المالك', {
                      refundCollected: reverseRefund,
                    });
                    setReverseTarget(null);
                    onNotify('تم عكس العملية محاسبياً وتحديث المقاعد والتدفق المالي.', 'success');
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'تعذر عكس العملية.', 'error');
                  }
                }}
              >
                تأكيد العكس المحاسبي
              </button>
            </>
          }
        >
          <div className="form-grid">
            <div className="form-field full">
              <label>سبب العكس المحاسبي *</label>
              <input value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} placeholder="مثال: إلغاء العميل أو خطأ في الإدخال" />
            </div>
            <div className="form-field full">
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input type="checkbox" checked={reverseRefund} onChange={(e) => setReverseRefund(e.target.checked)} />
                تسجيل استرداد مالي للمبلغ المحصّل (لتصحيح التدفق المالي تلقائياً)
              </label>
            </div>
          </div>
        </Modal>
      ) : null}

      {deleteTarget ? (
        <ConfirmDeleteModal
          entityLabel={deleteTarget.service_name}
          impactNote="يُمنع حذف أي بيع مرتبط بدفعات أو فواتير؛ استخدم خيار (عكس) للتصحيح المحاسبي."
          onConfirm={() => dafterRepo.hardDelete('sale', deleteTarget.id, deleteTarget.service_name)}
          onClose={() => setDeleteTarget(null)}
        />
      ) : null}
    </div>
  );
}
