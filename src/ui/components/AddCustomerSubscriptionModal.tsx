import React from 'react';
import {
  Calculator,
  Calendar,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  ShieldCheck,
  Store,
  UserPlus,
  Wallet,
} from 'lucide-react';
import type {
  ActivationType,
  Currency,
  DurationType,
  PaymentMethod,
  StoreSnapshot,
} from '../../domain/types';
import {
  CURRENCIES,
  formatCurrency,
  getLocalTodayIso,
  PAYMENT_METHOD_LABELS,
  roundMoney,
} from '../../domain/finance';
import { findDuplicateCustomers } from '../../domain/customers';
import { dafterRepo } from '../../data/repository';
import { Modal } from './SharedUi';

const FX_STORAGE_KEY = 'mojital_dafter_last_usd_ils_fx';

const QUICK_SERVICES = [
  'Claude Pro',
  'ChatGPT Plus',
  'Netflix 4K',
  'Canva Pro',
  'Grok Premium',
  'YouTube Premium',
  'CapCut Pro',
  'Spotify',
];

const WARRANTY_PRESETS = [
  'ضمان كامل المدة',
  'ضمان شهر',
  'ضمان أسبوع',
  'بدون ضمان',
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

function loadSavedFx(): string {
  try {
    const val = window.localStorage.getItem(FX_STORAGE_KEY);
    if (val && Number(val) > 0) return val;
  } catch {
    // ignore storage errors
  }
  return '3.65';
}

function convertAmount(
  amount: number,
  from: Currency,
  to: Currency,
  usdToIlsRate: number
): number {
  if (amount <= 0) return 0;
  if (from === to) return roundMoney(amount);
  const isFromUsd = from === 'USD' || from === 'USDT';
  const isToUsd = to === 'USD' || to === 'USDT';
  if (isFromUsd && isToUsd) return roundMoney(amount);
  const safeRate = usdToIlsRate > 0 ? usdToIlsRate : 3.65;
  if (isFromUsd && to === 'ILS') return roundMoney(amount * safeRate);
  if (from === 'ILS' && isToUsd) return roundMoney(amount / safeRate);
  return roundMoney(amount);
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

  // 1. Customer (all optional)
  const [customerMode, setCustomerMode] = React.useState<'new' | 'existing'>('new');
  const [existingCustomerId, setExistingCustomerId] = React.useState('');
  const [name, setName] = React.useState('');
  const [phone, setPhone] = React.useState('');

  // 2. Service & Supplier Source (auto-saved to Suppliers)
  const [serviceName, setServiceName] = React.useState('');
  const [supplierChoice, setSupplierChoice] = React.useState(''); // '' | '__new__' | supplier.id
  const [newPlatformName, setNewPlatformName] = React.useState('');
  const [sellerName, setSellerName] = React.useState('');
  const [orderNumber, setOrderNumber] = React.useState('');

  // 3. Activation & Credentials (no vault passphrase required)
  const [activationType, setActivationType] = React.useState<ActivationType>('ready_email');
  const [loginEmail, setLoginEmail] = React.useState('');
  const [loginPassword, setLoginPassword] = React.useState('');
  const [showPwd, setShowPwd] = React.useState(false);
  const [twoFactorKey, setTwoFactorKey] = React.useState('');
  const [activationLink, setActivationLink] = React.useState('');

  // 4. Duration, Dates & Warranty
  const [durationType, setDurationType] = React.useState<DurationType>('monthly');
  const [customMonths, setCustomMonths] = React.useState('3');
  const [startDate, setStartDate] = React.useState(today);
  const [endDate, setEndDate] = React.useState(addMonthsIso(today, 1));
  const [warranty, setWarranty] = React.useState('ضمان كامل المدة');

  // 5. Financial, Multi-currency & Payment Method
  const [costCurrency, setCostCurrency] = React.useState<Currency>('USD');
  const [costPrice, setCostPrice] = React.useState('');
  const [saleCurrency, setSaleCurrency] = React.useState<Currency>('ILS');
  const [salePrice, setSalePrice] = React.useState('');
  const [fxRateInput, setFxRateInput] = React.useState(loadSavedFx);
  const [paidAmount, setPaidAmount] = React.useState('');
  const [paymentMethod, setPaymentMethod] = React.useState<PaymentMethod>('bank_transfer');
  const [notes, setNotes] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  const duplicates =
    customerMode === 'new' && (name.trim() || phone.trim())
      ? findDuplicateCustomers(snapshot.customers, name, phone)
      : [];

  const resolvedMonths =
    durationType === 'monthly'
      ? 1
      : durationType === 'yearly'
        ? 12
        : Math.max(1, Number(customMonths) || 1);

  const handleDurationChange = (nextType: DurationType, nextMonths?: string) => {
    setDurationType(nextType);
    if (nextMonths !== undefined) setCustomMonths(nextMonths);
    const m =
      nextType === 'monthly'
        ? 1
        : nextType === 'yearly'
          ? 12
          : Math.max(1, Number(nextMonths ?? customMonths) || 1);
    if (startDate) {
      setEndDate(addMonthsIso(startDate, m));
    }
  };

  const handleStartDateChange = (nextStart: string) => {
    setStartDate(nextStart);
    if (nextStart) {
      setEndDate(addMonthsIso(nextStart, resolvedMonths));
    }
  };

  const handleSupplierChoiceChange = (val: string) => {
    setSupplierChoice(val);
    if (val && val !== '__new__') {
      const sup = snapshot.suppliers.find((s) => s.id === val);
      if (sup?.contact_name && !sellerName.trim()) {
        setSellerName(sup.contact_name);
      }
    }
  };

  const needsFx =
    costCurrency !== saleCurrency &&
    !((costCurrency === 'USD' || costCurrency === 'USDT') && (saleCurrency === 'USD' || saleCurrency === 'USDT'));
  const parsedFx = Number(fxRateInput) > 0 ? Number(fxRateInput) : 3.65;
  const parsedCostOriginal = Math.max(0, Number(costPrice) || 0);
  const convertedCostInSaleCurrency = convertAmount(
    parsedCostOriginal,
    costCurrency,
    saleCurrency,
    parsedFx
  );
  const parsedSale = Math.max(0, Number(salePrice) || 0);
  const parsedPaid = paidAmount === '' ? parsedSale : Math.max(0, Number(paidAmount) || 0);
  const estimatedProfit = roundMoney(parsedSale - convertedCostInSaleCurrency);
  const profitPercent =
    parsedSale > 0
      ? roundMoney((estimatedProfit / parsedSale) * 100)
      : convertedCostInSaleCurrency > 0
        ? roundMoney((estimatedProfit / convertedCostInSaleCurrency) * 100)
        : 0;
  const remainingDebt = roundMoney(Math.max(0, parsedSale - parsedPaid));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      if (parsedPaid > parsedSale + 0.005) {
        onNotify('المبلغ المدفوع لا يمكن أن يتجاوز إجمالي البيع.', 'error');
        return;
      }
      if (endDate && startDate && endDate < startDate) {
        onNotify('تاريخ نهاية الاشتراك يجب أن يكون بعد تاريخ البداية.', 'error');
        return;
      }

      // Persist last FX rate for convenience
      if (needsFx && parsedFx > 0) {
        try {
          window.localStorage.setItem(FX_STORAGE_KEY, String(parsedFx));
        } catch {
          // ignore
        }
      }

      // 1. Resolve or create customer (all fields optional)
      let customerId = existingCustomerId;
      if (customerMode === 'new' || !customerId) {
        const created = await dafterRepo.createCustomer({
          name: name.trim(),
          phone: phone.trim(),
          notes: '',
        });
        customerId = created.id;
      }

      // 2. Resolve or auto-save supplier (platform + seller) to Suppliers section
      let resolvedSupplierId: string | null = null;
      let resolvedPlatformSource = '';
      const typedPlatform = newPlatformName.trim();
      const typedSeller = sellerName.trim();

      if (supplierChoice && supplierChoice !== '__new__') {
        const sup = snapshot.suppliers.find((s) => s.id === supplierChoice);
        if (sup) {
          resolvedSupplierId = sup.id;
          resolvedPlatformSource = sup.platform_name;
        }
      } else if (typedPlatform) {
        resolvedPlatformSource = typedPlatform;
        const existingSup = snapshot.suppliers.find(
          (s) => s.platform_name.trim().toLowerCase() === typedPlatform.toLowerCase()
        );
        if (existingSup) {
          resolvedSupplierId = existingSup.id;
        } else {
          const createdSup = await dafterRepo.createSupplier({
            platform_name: typedPlatform,
            contact_name: typedSeller,
          });
          resolvedSupplierId = createdSup.id;
        }
      }

      const resolvedService = serviceName.trim() || 'اشتراك رقمي';
      const durationLabel =
        durationType === 'monthly'
          ? 'شهري'
          : durationType === 'yearly'
            ? 'سنوي'
            : `${resolvedMonths} شهور`;
      const activationLabel =
        activationType === 'personal_email' ? 'تفعيل على الإيميل الشخصي' : 'إيميل جاهز';

      const deliveryParts = [
        `${activationLabel} • ${durationLabel}`,
        startDate && endDate ? `(${startDate} ← ${endDate})` : '',
        resolvedPlatformSource ? `المنصة: ${resolvedPlatformSource}` : '',
        typedSeller ? `البائع: ${typedSeller}` : '',
        orderNumber.trim() ? `طلب #${orderNumber.trim()}` : '',
        warranty.trim() ? `الضمان: ${warranty.trim()}` : '',
        activationLink.trim() ? `رابط التفعيل: ${activationLink.trim()}` : '',
      ].filter(Boolean);

      // 3. Create linked digital account record for expiry tracking & push reminders
      const acc = await dafterRepo.createAccount({
        platform: resolvedService,
        product_type: `${durationLabel} — ${activationLabel}`,
        supplier_id: resolvedSupplierId,
        account_kind: activationType === 'personal_email' ? 'personal' : 'shared',
        purchase_cost: convertedCostInSaleCurrency,
        currency: saleCurrency,
        fx_rate_to_ils: saleCurrency === 'ILS' ? null : parsedFx,
        purchase_date: startDate || today,
        start_date: startDate || today,
        end_date: endDate || null,
        total_seats: 1,
        login_email: loginEmail.trim(),
        plaintext_password: '', // Stored directly in sale.meta per owner preference (no vault gate)
        delivery_details: deliveryParts.join(' • '),
        notes: notes.trim(),
      });

      // 4. Create the unified subscription sale + automatic payment & profit ledger entry
      await dafterRepo.createSale({
        customer_id: customerId,
        account_id: acc.id,
        source_type: 'inventory',
        department: 'subscriptions',
        service_name: resolvedService,
        seats_sold: 1,
        sale_price: parsedSale,
        cost_basis: convertedCostInSaleCurrency,
        currency: saleCurrency,
        fx_rate_to_ils: saleCurrency === 'ILS' ? null : parsedFx,
        sale_date: startDate || today,
        delivery_details: deliveryParts.join(' • '),
        notes: notes.trim(),
        initial_paid: parsedPaid,
        payment_method: paymentMethod,
        meta: {
          activation_type: activationType,
          duration_type: durationType,
          duration_months: resolvedMonths,
          platform_source: resolvedPlatformSource,
          seller_name: typedSeller,
          order_number: orderNumber.trim(),
          login_email: loginEmail.trim(),
          login_password: loginPassword.trim(),
          two_factor_key: twoFactorKey.trim(),
          activation_link: activationLink.trim(),
          warranty: warranty.trim(),
          cost_currency: costCurrency,
          cost_original: parsedCostOriginal,
          cost_fx_rate: needsFx ? parsedFx : undefined,
          payment_method: paymentMethod,
        },
      });

      onNotify('تم حفظ الاشتراك والعميل والمورد وتحديث الأرباح بنجاح ✅', 'success');
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر الحفظ، يرجى التحقق من البيانات.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="إضافة اشتراك وعميل جديد (نموذج موحّد)" onClose={onClose}>
      <form onSubmit={handleSubmit} className="unified-form">
        {/* 1. Customer Section */}
        <div className="unified-section">
          <div className="unified-section-head">
            <span className="unified-section-title">
              <UserPlus size={16} /> 1. بيانات العميل (كل الحقول اختيارية)
            </span>
            <div className="seg-toggle">
              <button
                type="button"
                className={customerMode === 'new' ? 'active' : ''}
                onClick={() => setCustomerMode('new')}
              >
                عميل جديد
              </button>
              <button
                type="button"
                className={customerMode === 'existing' ? 'active' : ''}
                onClick={() => setCustomerMode('existing')}
              >
                عميل مسجّل ({snapshot.customers.length})
              </button>
            </div>
          </div>

          {customerMode === 'new' ? (
            <div className="form-grid-2">
              <div className="form-group">
                <label>اسم العميل</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="مثال: أحمد خليل"
                />
              </div>
              <div className="form-group">
                <label>رقم الجوال (واتساب)</label>
                <input
                  className="ltr"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+972 59..."
                />
              </div>
            </div>
          ) : (
            <div className="form-group">
              <label>اختر العميل المسجّل</label>
              <select
                value={existingCustomerId}
                onChange={(e) => setExistingCustomerId(e.target.value)}
              >
                <option value="">-- اختر العميل --</option>
                {snapshot.customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.phone ? `— ${c.phone}` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {duplicates.length > 0 && (
            <div className="duplicate-hint">
              تنبيه: يوجد عميل مشابه مسبقاً ({duplicates.map((d) => d.name).join('، ')}) — يمكنك اختياره من تبويب «عميل مسجّل» أو المتابعة.
            </div>
          )}
        </div>

        {/* 2. Service & Supplier Source */}
        <div className="unified-section">
          <div className="unified-section-head">
            <span className="unified-section-title">
              <Store size={16} /> 2. الخدمة ومنصة الشراء (تُحفظ تلقائياً في الموردين)
            </span>
          </div>

          <div className="quick-chip-row">
            {QUICK_SERVICES.map((srv) => (
              <button
                key={srv}
                type="button"
                className={`quick-chip ${serviceName === srv ? 'active' : ''}`}
                onClick={() => setServiceName(srv)}
              >
                {srv}
              </button>
            ))}
          </div>

          <div className="form-grid-2">
            <div className="form-group">
              <label>اسم الخدمة / الاشتراك</label>
              <input
                value={serviceName}
                onChange={(e) => setServiceName(e.target.value)}
                placeholder="مثال: Claude Pro، ChatGPT Plus، Netflix..."
              />
            </div>
            <div className="form-group">
              <label>من أي منصة تم شراؤها؟</label>
              <select
                value={supplierChoice}
                onChange={(e) => handleSupplierChoiceChange(e.target.value)}
              >
                <option value="">-- اختر منصة أو أضف جديدة --</option>
                <option value="__new__">+ كتابة منصة جديدة (تُحفظ في الموردين)</option>
                {snapshot.suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.platform_name}
                    {s.contact_name ? ` (${s.contact_name})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {supplierChoice === '__new__' && (
            <div className="form-group">
              <label>اسم المنصة الجديدة</label>
              <input
                value={newPlatformName}
                onChange={(e) => setNewPlatformName(e.target.value)}
                placeholder="مثال: G2G، Eldorado، Plati، الموقع الرسمي..."
              />
            </div>
          )}

          <div className="form-grid-2">
            <div className="form-group">
              <label>اسم البائع داخل المنصة (إن توفر)</label>
              <input
                value={sellerName}
                onChange={(e) => setSellerName(e.target.value)}
                placeholder="مثال: ProKeysStore"
              />
            </div>
            <div className="form-group">
              <label>رقم الطلب / Order ID (إن توفر)</label>
              <input
                className="ltr"
                value={orderNumber}
                onChange={(e) => setOrderNumber(e.target.value)}
                placeholder="#ORD-123456"
              />
            </div>
          </div>
        </div>

        {/* 3. Activation Type & Credentials (No Vault Gate) */}
        <div className="unified-section">
          <div className="unified-section-head">
            <span className="unified-section-title">
              <KeyRound size={16} /> 3. نوع التفعيل وبيانات الاشتراك
            </span>
            <div className="seg-toggle">
              <button
                type="button"
                className={activationType === 'ready_email' ? 'active' : ''}
                onClick={() => setActivationType('ready_email')}
              >
                إيميل جاهز
              </button>
              <button
                type="button"
                className={activationType === 'personal_email' ? 'active' : ''}
                onClick={() => setActivationType('personal_email')}
              >
                تفعيل على الإيميل الشخصي
              </button>
            </div>
          </div>

          <div className="form-grid-2">
            <div className="form-group">
              <label>
                {activationType === 'personal_email' ? 'الإيميل الشخصي للعميل' : 'إيميل الاشتراك الجاهز'}
              </label>
              <input
                className="ltr"
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                placeholder="account@email.com"
              />
            </div>
            <div className="form-group">
              <label>كلمة السر (اختياري)</label>
              <div className="password-input-wrap">
                <input
                  type={showPwd ? 'text' : 'password'}
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="••••••••"
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  className="password-eye-btn"
                  onClick={() => setShowPwd((v) => !v)}
                  aria-label={showPwd ? 'إخفاء كلمة السر' : 'إظهار كلمة السر'}
                >
                  {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>
          </div>

          <div className="form-grid-2">
            <div className="form-group">
              <label>مفتاح المصادقة الثنائية 2FA (إن توفر)</label>
              <input
                className="ltr"
                value={twoFactorKey}
                onChange={(e) => setTwoFactorKey(e.target.value)}
                placeholder="JBSW Y3DP EHPK 3PXP"
              />
            </div>
            <div className="form-group">
              <label>
                <Link2 size={13} style={{ verticalAlign: 'middle', marginLeft: 4 }} />
                رابط التفعيل / الدعوة (إن توفر)
              </label>
              <input
                className="ltr"
                value={activationLink}
                onChange={(e) => setActivationLink(e.target.value)}
                placeholder="https://..."
              />
            </div>
          </div>
        </div>

        {/* 4. Duration, Dates & Warranty */}
        <div className="unified-section">
          <div className="unified-section-head">
            <span className="unified-section-title">
              <Calendar size={16} /> 4. مدة الاشتراك والضمان
            </span>
            <div className="seg-toggle">
              <button
                type="button"
                className={durationType === 'monthly' ? 'active' : ''}
                onClick={() => handleDurationChange('monthly')}
              >
                شهري
              </button>
              <button
                type="button"
                className={durationType === 'multi_month' ? 'active' : ''}
                onClick={() => handleDurationChange('multi_month')}
              >
                عدة شهور
              </button>
              <button
                type="button"
                className={durationType === 'yearly' ? 'active' : ''}
                onClick={() => handleDurationChange('yearly')}
              >
                سنوي
              </button>
            </div>
          </div>

          {durationType === 'multi_month' && (
            <div className="form-group" style={{ maxWidth: 220 }}>
              <label>عدد الشهور</label>
              <input
                type="number"
                min="2"
                max="36"
                value={customMonths}
                onChange={(e) => handleDurationChange('multi_month', e.target.value)}
              />
            </div>
          )}

          <div className="form-grid-2">
            <div className="form-group">
              <label>بداية الاشتراك</label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => handleStartDateChange(e.target.value)}
              />
            </div>
            <div className="form-group">
              <label>نهاية الاشتراك (تُحسب تلقائياً)</label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>
          </div>

          <div className="form-group">
            <label>
              <ShieldCheck size={14} style={{ verticalAlign: 'middle', marginLeft: 4 }} />
              الضمان (اختياري)
            </label>
            <div className="quick-chip-row" style={{ marginBottom: 6 }}>
              {WARRANTY_PRESETS.map((w) => (
                <button
                  key={w}
                  type="button"
                  className={`quick-chip ${warranty === w ? 'active' : ''}`}
                  onClick={() => setWarranty(w)}
                >
                  {w}
                </button>
              ))}
            </div>
            <input
              value={warranty}
              onChange={(e) => setWarranty(e.target.value)}
              placeholder="مثال: ضمان كامل المدة / ضمان أسبوع / بدون ضمان"
            />
          </div>
        </div>

        {/* 5. Pricing, Multi-currency & Payment Method */}
        <div className="unified-section">
          <div className="unified-section-head">
            <span className="unified-section-title">
              <Wallet size={16} /> 5. التكلفة، البيع، الربح، وطريقة التحويل
            </span>
          </div>

          <div className="form-grid-2">
            <div className="form-group">
              <label>التكلفة من المنصة</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={costPrice}
                  onChange={(e) => setCostPrice(e.target.value)}
                  placeholder="0.00"
                  style={{ flex: 1 }}
                />
                <select
                  aria-label="عملة التكلفة"
                  value={costCurrency}
                  onChange={(e) => setCostCurrency(e.target.value as Currency)}
                  style={{ width: 92 }}
                >
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="form-group">
              <label>إجمالي البيع للعميل</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={salePrice}
                  onChange={(e) => setSalePrice(e.target.value)}
                  placeholder="0.00"
                  style={{ flex: 1 }}
                />
                <select
                  aria-label="عملة البيع"
                  value={saleCurrency}
                  onChange={(e) => setSaleCurrency(e.target.value as Currency)}
                  style={{ width: 92 }}
                >
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {needsFx && (
            <div
              className="form-group"
              style={{
                background: 'rgba(212, 169, 64, 0.08)',
                border: '1px solid rgba(212, 169, 64, 0.3)',
                borderRadius: 10,
                padding: '10px 12px',
              }}
            >
              <label>
                سعر صرف الدولار مقابل الشيكل (1 USD = ؟ ILS) — التكلفة المحوّلة:{' '}
                <strong>{formatCurrency(convertedCostInSaleCurrency, saleCurrency)}</strong>
              </label>
              <input
                type="number"
                step="0.01"
                min="0.1"
                value={fxRateInput}
                onChange={(e) => setFxRateInput(e.target.value)}
                style={{ maxWidth: 160, marginTop: 4 }}
              />
            </div>
          )}

          <div className="form-grid-2">
            <div className="form-group">
              <label>المبلغ المدفوع الآن (اتركه فارغاً للدفع الكامل)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={paidAmount}
                onChange={(e) => setPaidAmount(e.target.value)}
                placeholder={parsedSale ? String(parsedSale) : 'مدفوع بالكامل'}
              />
            </div>
            <div className="form-group">
              <label>أين تم التحويل؟ (وسيلة الدفع)</label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
              >
                <option value="bank_transfer">{PAYMENT_METHOD_LABELS.bank_transfer}</option>
                <option value="e_wallet">{PAYMENT_METHOD_LABELS.e_wallet}</option>
                <option value="jawwal_pay">{PAYMENT_METHOD_LABELS.jawwal_pay}</option>
                <option value="binance_usdt">{PAYMENT_METHOD_LABELS.binance_usdt}</option>
                <option value="other">{PAYMENT_METHOD_LABELS.other}</option>
              </select>
            </div>
          </div>

          {/* Live Profit & Margin Summary */}
          <div className="live-calc-box">
            <div className="live-calc-item">
              <span className="muted">
                <Calculator size={13} /> صافي الربح
              </span>
              <strong style={{ color: estimatedProfit >= 0 ? 'var(--success)' : 'var(--danger)' }}>
                {formatCurrency(estimatedProfit, saleCurrency)}
              </strong>
            </div>
            <div className="live-calc-item">
              <span className="muted">نسبة الربح</span>
              <strong style={{ color: profitPercent >= 0 ? 'var(--brand-primary)' : 'var(--danger)' }}>
                {profitPercent >= 0 ? '+' : ''}
                {profitPercent}%
              </strong>
            </div>
            <div className="live-calc-item">
              <span className="muted">المدفوع الآن</span>
              <strong style={{ color: 'var(--brand-accent)' }}>
                {formatCurrency(parsedPaid, saleCurrency)}
              </strong>
            </div>
            <div className="live-calc-item">
              <span className="muted">المتبقي على العميل</span>
              <strong style={{ color: remainingDebt > 0 ? 'var(--warning)' : 'var(--success)' }}>
                {formatCurrency(remainingDebt, saleCurrency)}
              </strong>
            </div>
          </div>

          <div className="form-group" style={{ marginTop: 10 }}>
            <label>ملاحظات إضافية (اختياري)</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="أي تفاصيل أو ملاحظات إضافية عن الاشتراك أو العميل..."
            />
          </div>
        </div>

        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            إلغاء
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'جاري الحفظ...' : 'حفظ الاشتراك والعميل'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
