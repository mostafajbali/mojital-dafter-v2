import React from 'react';
import { Plus, Wallet, Trash2 } from 'lucide-react';
import type { Currency, PaymentMethod, Purchase, PurchasePurpose, StoreSnapshot, Supplier } from '../../domain/types';
import { CURRENCIES, formatCurrency, getPurchasePaymentStatus, PAYMENT_METHOD_LABELS } from '../../domain/finance';
import { dafterRepo } from '../../data/repository';
import { ConfirmDeleteModal, EmptyState, Modal } from '../components/SharedUi';

export function SuppliersView({
  snapshot,
  onNotify,
}: {
  snapshot: StoreSnapshot;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [tab, setTab] = React.useState<'suppliers' | 'purchases'>('suppliers');
  const [showAddSup, setShowAddSup] = React.useState(false);
  const [showAddPur, setShowAddPur] = React.useState(false);
  const [payPurchase, setPayPurchase] = React.useState<Purchase | null>(null);
  const [deleteSup, setDeleteSup] = React.useState<Supplier | null>(null);

  // Supplier form
  const [platformName, setPlatformName] = React.useState('');
  const [contactName, setContactName] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [contactInfo, setContactInfo] = React.useState('');

  // Purchase form
  const [supId, setSupId] = React.useState('');
  const [purpose, setPurpose] = React.useState<PurchasePurpose>('stock');
  const [custId, setCustId] = React.useState('');
  const [itemName, setItemName] = React.useState('');
  const [qty, setQty] = React.useState('1');
  const [totalCost, setTotalCost] = React.useState('');
  const [currency, setCurrency] = React.useState<Currency>('USD');
  const [fxRate, setFxRate] = React.useState('');
  const [initialPaid, setInitialPaid] = React.useState('');
  const [payMethod, setPayMethod] = React.useState<PaymentMethod>('binance_usdt');
  const [invoiceNo, setInvoiceNo] = React.useState('');

  // Pay supplier modal
  const [payAmount, setPayAmount] = React.useState('');
  const [payTargetMethod, setPayTargetMethod] = React.useState<PaymentMethod>('bank_transfer');

  const supMap = new Map(snapshot.suppliers.map((s) => [s.id, s.platform_name]));

  const handleAddSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    await dafterRepo.createSupplier({
      platform_name: platformName,
      contact_name: contactName,
      phone,
      contact_info: contactInfo,
    });
    setShowAddSup(false);
    setPlatformName('');
    setContactName('');
    setPhone('');
    setContactInfo('');
    onNotify('تمت إضافة المورد بنجاح.', 'success');
  };

  const handleAddPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supId) {
      onNotify('يرجى اختيار المورد أولاً.', 'error');
      return;
    }
    const cost = Number(totalCost);
    await dafterRepo.createPurchase({
      supplier_id: supId,
      customer_id: purpose === 'customer_order' && custId ? custId : null,
      purpose,
      item_name: itemName,
      quantity: Number(qty || 1),
      total_cost: cost,
      currency,
      fx_rate_to_ils: fxRate ? Number(fxRate) : null,
      purchase_date: new Date().toISOString().slice(0, 10),
      invoice_number: invoiceNo,
      initial_paid: initialPaid === '' ? cost : Number(initialPaid),
      payment_method: payMethod,
    });
    setShowAddPur(false);
    setItemName('');
    setTotalCost('');
    setInitialPaid('');
    setInvoiceNo('');
    onNotify('تم تسجيل عملية الشراء بنجاح.', 'success');
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">الموردون والمشتريات</h1>
          <p className="page-sub">إدارة مصادر الشراء، مشتريات المخزون أو العملاء، ومستحقات الموردين</p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn" onClick={() => setShowAddSup(true)}>
            <Plus size={15} /> إضافة مورد
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setShowAddPur(true)}>
            <Plus size={15} /> تسجيل شراء
          </button>
        </div>
      </div>

      <div className="tabs">
        <button type="button" className={`tab-btn ${tab === 'suppliers' ? 'active' : ''}`} onClick={() => setTab('suppliers')}>
          الموردون ({snapshot.suppliers.length})
        </button>
        <button type="button" className={`tab-btn ${tab === 'purchases' ? 'active' : ''}`} onClick={() => setTab('purchases')}>
          سجل المشتريات ({snapshot.purchases.length})
        </button>
      </div>

      {tab === 'suppliers' ? (
        <div className="panel">
          <div className="panel-body" style={{ padding: 0 }}>
            {snapshot.suppliers.length === 0 ? (
              <EmptyState title="لا يوجد موردون بعد" description="أضف مورداً أو منصة شراء لربط المشتريات والحسابات بها." />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>المنصة / المورد</th>
                      <th>جهة التواصل</th>
                      <th>الرقم</th>
                      <th>عدد المشتريات</th>
                      <th>إجراءات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.suppliers.map((s) => (
                      <tr key={s.id}>
                        <td><strong>{s.platform_name}</strong></td>
                        <td>{s.contact_name || s.contact_info || '—'}</td>
                        <td className="ltr">{s.phone || '—'}</td>
                        <td className="num">{snapshot.purchases.filter((p) => p.supplier_id === s.id).length}</td>
                        <td>
                          <button type="button" className="btn btn-sm btn-danger-outline" onClick={() => setDeleteSup(s)}>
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
      ) : (
        <div className="panel">
          <div className="panel-body" style={{ padding: 0 }}>
            {snapshot.purchases.length === 0 ? (
              <EmptyState title="لا توجد مشتريات مسجلة" description="سجّل مشتريات المخزون أو الطلبات الخاصة بالعملاء." />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>الصنف والمورد</th>
                      <th>الغرض</th>
                      <th>التكلفة</th>
                      <th>المدفوع / المتبقي</th>
                      <th>التاريخ</th>
                      <th>إجراءات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.purchases.map((p) => {
                      const { paid, remaining } = getPurchasePaymentStatus(p, snapshot.payments);
                      return (
                        <tr key={p.id}>
                          <td>
                            <strong>{p.item_name}</strong>
                            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{supMap.get(p.supplier_id) ?? 'مورد'}</div>
                          </td>
                          <td>{p.purpose === 'stock' ? 'إضافة مخزون' : 'لعميل محدد'}</td>
                          <td className="num">{formatCurrency(p.total_cost, p.currency)}</td>
                          <td>
                            <div className="num">مدفوع: {formatCurrency(paid, p.currency)}</div>
                            {remaining > 0 ? (
                              <div className="num" style={{ color: 'var(--danger)', fontSize: 12 }}>
                                متبقٍ للمورد: {formatCurrency(remaining, p.currency)}
                              </div>
                            ) : null}
                          </td>
                          <td className="num">{p.purchase_date}</td>
                          <td>
                            {remaining > 0 ? (
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                onClick={() => {
                                  setPayPurchase(p);
                                  setPayAmount(String(remaining));
                                }}
                              >
                                <Wallet size={13} /> سداد
                              </button>
                            ) : (
                              <span className="badge badge-success">مسددة</span>
                            )}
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
      )}

      {showAddSup ? (
        <Modal
          title="إضافة مورد جديد"
          onClose={() => setShowAddSup(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setShowAddSup(false)}>إلغاء</button>
              <button type="submit" form="add-sup-form" className="btn btn-primary">حفظ المورد</button>
            </>
          }
        >
          <form id="add-sup-form" onSubmit={handleAddSupplier} className="form-grid">
            <div className="form-field">
              <label>اسم المنصة / المورد *</label>
              <input value={platformName} onChange={(e) => setPlatformName(e.target.value)} required />
            </div>
            <div className="form-field">
              <label>اسم جهة التواصل</label>
              <input value={contactName} onChange={(e) => setContactName(e.target.value)} />
            </div>
            <div className="form-field">
              <label>رقم المورد</label>
              <input className="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </div>
            <div className="form-field">
              <label>وسيلة تواصل أخرى</label>
              <input value={contactInfo} onChange={(e) => setContactInfo(e.target.value)} placeholder="تيليجرام / بريد" />
            </div>
          </form>
        </Modal>
      ) : null}

      {showAddPur ? (
        <Modal
          title="تسجيل عملية شراء"
          onClose={() => setShowAddPur(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setShowAddPur(false)}>إلغاء</button>
              <button type="submit" form="add-pur-form" className="btn btn-primary">حفظ الشراء</button>
            </>
          }
        >
          <form id="add-pur-form" onSubmit={handleAddPurchase} className="form-grid">
            <div className="form-field">
              <label>المورد *</label>
              <select value={supId} onChange={(e) => setSupId(e.target.value)} required>
                <option value="">اختر مورداً</option>
                {snapshot.suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.platform_name}</option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label>الغرض</label>
              <select value={purpose} onChange={(e) => setPurpose(e.target.value as PurchasePurpose)}>
                <option value="stock">إضافة مخزون</option>
                <option value="customer_order">شراء لعميل محدد</option>
              </select>
            </div>
            {purpose === 'customer_order' ? (
              <div className="form-field full">
                <label>العميل المرتبط</label>
                <select value={custId} onChange={(e) => setCustId(e.target.value)}>
                  <option value="">اختر عميلاً</option>
                  {snapshot.customers.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
            ) : null}
            <div className="form-field">
              <label>الصنف / الحساب *</label>
              <input value={itemName} onChange={(e) => setItemName(e.target.value)} required />
            </div>
            <div className="form-field">
              <label>الكمية</label>
              <input type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} />
            </div>
            <div className="form-field">
              <label>إجمالي التكلفة *</label>
              <input type="number" step="0.01" min="0" value={totalCost} onChange={(e) => setTotalCost(e.target.value)} required />
            </div>
            <div className="form-field">
              <label>العملة</label>
              <select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
                {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="form-field">
              <label>المدفوع للمورد الآن</label>
              <input type="number" step="0.01" min="0" value={initialPaid} onChange={(e) => setInitialPaid(e.target.value)} placeholder={totalCost || '0'} />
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
            <div className="form-field">
              <label>رقم الفاتورة (اختياري)</label>
              <input value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} />
            </div>
          </form>
        </Modal>
      ) : null}

      {payPurchase ? (
        <Modal
          title={`سداد مستحق للمورد: ${payPurchase.item_name}`}
          onClose={() => setPayPurchase(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setPayPurchase(null)}>إلغاء</button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  await dafterRepo.recordPayment({
                    direction: 'outgoing',
                    target_type: 'purchase',
                    purchase_id: payPurchase.id,
                    supplier_id: payPurchase.supplier_id,
                    amount: Number(payAmount),
                    currency: payPurchase.currency,
                    fx_rate_to_ils: payPurchase.fx_rate_to_ils,
                    payment_method: payTargetMethod,
                    notes: `سداد مستحق شراء: ${payPurchase.item_name}`,
                  });
                  setPayPurchase(null);
                  onNotify('تم تسجيل دفعة المورد.', 'success');
                }}
              >
                تأكيد السداد
              </button>
            </>
          }
        >
          <div className="form-grid">
            <div className="form-field">
              <label>المبلغ ({payPurchase.currency})</label>
              <input type="number" step="0.01" min="0.01" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
            </div>
            <div className="form-field">
              <label>طريقة الدفع</label>
              <select value={payTargetMethod} onChange={(e) => setPayTargetMethod(e.target.value as PaymentMethod)}>
                {Object.entries(PAYMENT_METHOD_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
          </div>
        </Modal>
      ) : null}

      {deleteSup ? (
        <ConfirmDeleteModal
          entityLabel={deleteSup.platform_name}
          onConfirm={() => dafterRepo.hardDelete('supplier', deleteSup.id, deleteSup.platform_name)}
          onClose={() => setDeleteSup(null)}
        />
      ) : null}
    </div>
  );
}
