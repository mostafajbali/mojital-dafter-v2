import React from 'react';
import { Calculator, Calendar, UserPlus, Wallet } from 'lucide-react';
import type { AccountKind, Currency, PaymentMethod, StoreSnapshot } from '../../domain/types';
import { CURRENCIES, formatCurrency, getLocalTodayIso, PAYMENT_METHOD_LABELS, roundMoney } from '../../domain/finance';
import { findDuplicateCustomers } from '../../domain/customers';
import { dafterRepo } from '../../data/repository';
import { Modal } from './SharedUi';

const QUICK_PLATFORMS = [
  { platform: 'ChatGPT', product: 'اشتراك شات جي بي تي بلس' },
  { platform: 'Netflix', product: 'اشتراك نتفلكس' },
  { platform: 'Canva', product: 'تفعيل كانفا برو' },
  { platform: 'Grok', product: 'اشتراك جروك بريميوم' },
  { platform: 'إعلانات ممولة', product: 'حملة إعلان ممول' },
  { platform: 'iTunes', product: 'شحن بطاقة iTunes' },
];

function addMonthsIso(startIso: string, months: number): string {
  const parts = startIso.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return startIso;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d.toISOString().slice(0, 10);
}

export function AddCustomerSubscriptionModal({
  snapshot,
  onClose,
  onNotify,
}: {
  snapshot: StoreSnapshot;
  onClose: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const today = getLocalTodayIso();
  const [customerMode, setCustomerMode] = React.useState<'new' | 'existing'>('new');
  const [existingCustomerId, setExistingCustomerId] = React.useState('');
  const [name, setName] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [notes, setNotes] = React.useState('');

  const [includeSubscription, setIncludeSubscription] = React.useState(true);
  const [platform, setPlatform] = React.useState('ChatGPT');
  const [productType, setProductType] = React.useState('اشتراك شات جي بي تي بلس');
  const [accountKind, setAccountKind] = React.useState<AccountKind>('shared');
  const [startDate, setStartDate] = React.useState(today);
  const [endDate, setEndDate] = React.useState(addMonthsIso(today, 1));
  const [currency, setCurrency] = React.useState<Currency>('ILS');
  const [costPrice, setCostPrice] = React.useState('');
  const [salePrice, setSalePrice] = React.useState('');
  const [paidAmount, setPaidAmount] = React.useState('');
  const [paymentMethod, setPaymentMethod] = React.useState<PaymentMethod>('bank_transfer');
  const [busy, setBusy] = React.useState(false);

  const duplicates =
    customerMode === 'new' && (name.trim() || phone.trim())
      ? findDuplicateCustomers(snapshot.customers, name, phone)
      : [];

  const parsedCost = Number(costPrice) || 0;
  const parsedSale = Number(salePrice) || 0;
  const parsedPaid = paidAmount === '' ? parsedSale : Math.max(0, Number(paidAmount) || 0);
  const estimatedProfit = roundMoney(parsedSale - parsedCost);
  const remainingDebt = roundMoney(Math.max(0, parsedSale - parsedPaid));

  const handleStartDateChange = (nextStart: string) => {
    setStartDate(nextStart);
    if (nextStart) {
      setEndDate(addMonthsIso(nextStart, 1));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      let customerId = existingCustomerId;
      if (customerMode === 'new') {
        if (!phone.trim()) {
          onNotify('يرجى إدخال رقم التواصل (واتساب).', 'error');
          return;
        }
        const resolvedName = name.trim() || phone.trim();
        const created = await dafterRepo.createCustomer({
          name: resolvedName,
          phone: phone.trim(),
          notes: notes.trim(),
        });
        customerId = created.id;
      } else if (!customerId) {
        onNotify('يرجى اختيار العميل من القائمة.', 'error');
        return;
      }

      if (includeSubscription) {
        if (!platform.trim() || !productType.trim()) {
          onNotify('يرجى تحديد نوع الاشتراك والمنصة.', 'error');
          return;
        }
        if (parsedSale < 0 || parsedCost < 0) {
          onNotify('يرجى إدخال أسعار صحيحة.', 'error');
          return;
        }
        if (parsedPaid > parsedSale) {
          onNotify('المبلغ المدفوع لا يمكن أن يتجاوز سعر الاشتراك.', 'error');
          return;
        }
        if (endDate && startDate && endDate < startDate) {
          onNotify('تاريخ الانتهاء يجب أن يكون بعد تاريخ الشراء.', 'error');
          return;
        }

        const acc = await dafterRepo.createAccount({
          platform: platform.trim(),
          product_type: productType.trim(),
          supplier_id: null,
          account_kind: accountKind,
          purchase_cost: parsedCost,
          currency,
          purchase_date: startDate,
          start_date: startDate,
          end_date: endDate || null,
          total_seats: 1,
          notes: notes.trim(),
        });

        await dafterRepo.createSale({
          customer_id: customerId,
          account_id: acc.id,
          source_type: 'inventory',
          service_name: productType.trim(),
          seats_sold: 1,
          sale_price: parsedSale,
          cost_basis: parsedCost,
          currency,
          sale_date: startDate,
          delivery_details: `${accountKind === 'shared' ? 'اشتراك مشترك' : 'اشتراك خاص'} (${startDate} ← ${endDate || 'مفتوح'})`,
          initial_paid: parsedPaid,
          payment_method: paymentMethod,
          notes: notes.trim(),
        });

        onNotify(
          remainingDebt > 0
            ? `تم حفظ العميل والاشتراك بنجاح (متبقي على العميل ${formatCurrency(remainingDebt, currency)}).`
            : 'تم حفظ العميل والاشتراك وتحديث الرصيد والأرباح تلقائياً.',
          'success'
        );
      } else {
        onNotify('تم تسجيل العميل بنجاح.', 'success');
      }

      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حفظ البيانات.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="إضافة عميل واشتراك (خطوة واحدة مترابطة)"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            إلغاء
          </button>
          <button type="submit" form="unified-customer-sub-form" className="btn btn-primary" disabled={busy}>
            <UserPlus size={15} /> {busy ? 'جارٍ الحفظ...' : includeSubscription ? 'حفظ العميل والاشتراك' : 'حفظ العميل فقط'}
          </button>
        </>
      }
    >
      <form id="unified-customer-sub-form" onSubmit={handleSubmit} className="form-grid">
        {/* Customer Mode Switch */}
        {snapshot.customers.length > 0 ? (
          <div className="form-field full">
            <div className="tabs" style={{ margin: 0 }}>
              <button
                type="button"
                className={`tab-btn ${customerMode === 'new' ? 'active' : ''}`}
                onClick={() => setCustomerMode('new')}
              >
                عميل جديد
              </button>
              <button
                type="button"
                className={`tab-btn ${customerMode === 'existing' ? 'active' : ''}`}
                onClick={() => setCustomerMode('existing')}
              >
                عميل موجود مسبقاً (تجديد / اشتراك إضافي)
              </button>
            </div>
          </div>
        ) : null}

        {customerMode === 'existing' ? (
          <div className="form-field full">
            <label>اختر العميل *</label>
            <select
              value={existingCustomerId}
              onChange={(e) => setExistingCustomerId(e.target.value)}
              required
            >
              <option value="">-- اختر العميل --</option>
              {snapshot.customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} — {c.phone}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <>
            <div className="form-field">
              <label>رقم التواصل (واتساب) *</label>
              <input
                className="ltr"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
                placeholder="+972 59-xxxxxxx"
              />
            </div>
            <div className="form-field">
              <label>اسم العميل (اختياري)</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="اتركه فارغاً ليُحفظ برقم الهاتف"
              />
            </div>
            {duplicates.length > 0 ? (
              <div className="form-field full alert-box alert-warn">
                تنبيه: يوجد عميل مطابق ({duplicates.map((d) => `${d.name} - ${d.phone}`).join('، ')}). يمكنك اختياره من تبويب "عميل موجود مسبقاً".
              </div>
            ) : null}
          </>
        )}

        {/* Toggle Subscription section */}
        <div className="form-field full" style={{ marginTop: 4 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={includeSubscription}
              onChange={(e) => setIncludeSubscription(e.target.checked)}
              style={{ width: 16, height: 16 }}
            />
            <span>تسجيل بيانات الاشتراك والمبلغ تلقائياً مع العميل</span>
          </label>
        </div>

        {includeSubscription ? (
          <>
            {/* Quick service presets */}
            <div className="form-field full">
              <label>اختيار سريع لنوع الاشتراك</label>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {QUICK_PLATFORMS.map((preset) => (
                  <button
                    key={preset.platform}
                    type="button"
                    className={`btn btn-sm ${platform === preset.platform ? 'btn-primary' : ''}`}
                    onClick={() => {
                      setPlatform(preset.platform);
                      setProductType(preset.product);
                    }}
                  >
                    {preset.platform}
                  </button>
                ))}
              </div>
            </div>

            <div className="form-field">
              <label>المنصة *</label>
              <input
                value={platform}
                onChange={(e) => setPlatform(e.target.value)}
                required
                placeholder="ChatGPT / Netflix / Canva..."
              />
            </div>
            <div className="form-field">
              <label>نوع الاشتراك *</label>
              <input
                value={productType}
                onChange={(e) => setProductType(e.target.value)}
                required
                placeholder="اشتراك شات جي بي تي بلس"
              />
            </div>

            <div className="form-field">
              <label>تاريخ الشراء (البداية) *</label>
              <input
                type="date"
                className="ltr"
                value={startDate}
                onChange={(e) => handleStartDateChange(e.target.value)}
                required
              />
            </div>
            <div className="form-field">
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>تاريخ الانتهاء *</span>
                <span style={{ display: 'flex', gap: 4 }}>
                  <button type="button" className="btn btn-sm" style={{ padding: '2px 6px', fontSize: 11 }} onClick={() => setEndDate(addMonthsIso(startDate, 1))}>
                    +شهر
                  </button>
                  <button type="button" className="btn btn-sm" style={{ padding: '2px 6px', fontSize: 11 }} onClick={() => setEndDate(addMonthsIso(startDate, 3))}>
                    +3أشهر
                  </button>
                  <button type="button" className="btn btn-sm" style={{ padding: '2px 6px', fontSize: 11 }} onClick={() => setEndDate(addMonthsIso(startDate, 12))}>
                    +سنة
                  </button>
                </span>
              </label>
              <input
                type="date"
                className="ltr"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                required
              />
            </div>

            <div className="form-field">
              <label>طبيعة الاشتراك</label>
              <select value={accountKind} onChange={(e) => setAccountKind(e.target.value as AccountKind)}>
                <option value="shared">اشتراك مشترك</option>
                <option value="personal">اشتراك خاص</option>
              </select>
            </div>
            <div className="form-field">
              <label>العملة وطريقة الدفع</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)} style={{ width: 95 }}>
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                  style={{ flex: 1 }}
                >
                  {Object.entries(PAYMENT_METHOD_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="form-field">
              <label>تكلفة شراء الاشتراك (عليك) *</label>
              <input
                type="number"
                step="0.01"
                min="0"
                className="ltr"
                value={costPrice}
                onChange={(e) => setCostPrice(e.target.value)}
                required
                placeholder="مثال: 10"
              />
            </div>
            <div className="form-field">
              <label>سعر الاشتراك للعميل (البيع) *</label>
              <input
                type="number"
                step="0.01"
                min="0"
                className="ltr"
                value={salePrice}
                onChange={(e) => setSalePrice(e.target.value)}
                required
                placeholder="مثال: 20"
              />
            </div>

            <div className="form-field full">
              <label>المبلغ المدفوع من العميل الآن (اتركه فارغاً إذا دفع المبلغ كاملاً)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                max={salePrice || undefined}
                className="ltr"
                value={paidAmount}
                onChange={(e) => setPaidAmount(e.target.value)}
                placeholder={salePrice ? `كامل المبلغ: ${salePrice}` : '0 للآجل أو أدخل الدفعة'}
              />
            </div>

            {/* Live Automatic Calculation Preview */}
            <div
              className="form-field full"
              style={{
                padding: 12,
                borderRadius: 10,
                border: '1px solid rgba(224, 168, 46, 0.35)',
                background: 'rgba(224, 168, 46, 0.08)',
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
                gap: 10,
              }}
            >
              <div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Calculator size={12} /> ربحك من الاشتراك
                </div>
                <strong
                  className="num"
                  style={{ fontSize: 15, color: estimatedProfit >= 0 ? 'var(--success)' : 'var(--danger)' }}
                >
                  {formatCurrency(estimatedProfit, currency)}
                </strong>
              </div>
              <div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Wallet size={12} /> سيُضاف للمحفظة الآن
                </div>
                <strong className="num" style={{ fontSize: 15 }}>
                  {formatCurrency(parsedPaid, currency)}
                </strong>
              </div>
              <div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Calendar size={12} /> المتبقي على العميل (دين)
                </div>
                <strong
                  className="num"
                  style={{ fontSize: 15, color: remainingDebt > 0 ? 'var(--danger)' : 'var(--success)' }}
                >
                  {formatCurrency(remainingDebt, currency)}
                </strong>
              </div>
            </div>
          </>
        ) : null}

        <div className="form-field full">
          <label>ملاحظات (اختياري)</label>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="أي تفاصيل إضافية..." />
        </div>
      </form>
    </Modal>
  );
}
