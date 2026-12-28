import React from 'react';
import { Plus, Eye, EyeOff, Trash2, ShoppingBag, ShieldAlert } from 'lucide-react';
import type { AccountKind, AccountStatus, Currency, DigitalAccount, PaymentMethod, StoreSnapshot } from '../../domain/types';
import { ACCOUNT_STATUS_LABELS, deriveAccountStatus, getRemainingSeats } from '../../domain/accounts';
import { CURRENCIES, formatCurrency, PAYMENT_METHOD_LABELS } from '../../domain/finance';
import { dafterRepo } from '../../data/repository';
import { ConfirmDeleteModal, EmptyState, Modal } from '../components/SharedUi';

export function AccountsView({
  snapshot,
  onNotify,
  onSellFromAccount,
}: {
  snapshot: StoreSnapshot;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
  onSellFromAccount: (account: DigitalAccount) => void;
}) {
  const [statusFilter, setStatusFilter] = React.useState<string>('all');
  const [kindFilter, setKindFilter] = React.useState<string>('all');
  const [sortBy, setSortBy] = React.useState<'added_desc' | 'expiry_asc' | 'expiry_desc' | 'added_asc'>('added_desc');
  const [showAdd, setShowAdd] = React.useState(false);
  const [selectedAcc, setSelectedAcc] = React.useState<DigitalAccount | null>(null);
  const [revealedPwd, setRevealedPwd] = React.useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<DigitalAccount | null>(null);

  // Form state
  const [platform, setPlatform] = React.useState('');
  const [productType, setProductType] = React.useState('');
  const [supplierId, setSupplierId] = React.useState('');
  const [accountKind, setAccountKind] = React.useState<AccountKind>('shared');
  const [totalSeats, setTotalSeats] = React.useState('5');
  const [purchaseCost, setPurchaseCost] = React.useState('');
  const [currency, setCurrency] = React.useState<Currency>('ILS');
  const [fxRate, setFxRate] = React.useState('');
  const [purchaseDate, setPurchaseDate] = React.useState(new Date().toISOString().slice(0, 10));
  const [startDate, setStartDate] = React.useState(new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = React.useState('');
  const [loginEmail, setLoginEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [deliveryDetails, setDeliveryDetails] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const [createPurchase, setCreatePurchase] = React.useState(false);
  const [paidToSupplier, setPaidToSupplier] = React.useState('');
  const [payMethod, setPayMethod] = React.useState<PaymentMethod>('bank_transfer');

  const todayIso = new Date().toISOString().slice(0, 10);
  const liveSelectedAcc = selectedAcc
    ? snapshot.accounts.find((a) => a.id === selectedAcc.id) ?? null
    : null;
  const supplierMap = new Map(snapshot.suppliers.map((s) => [s.id, s.platform_name]));
  const customerMap = new Map(snapshot.customers.map((c) => [c.id, c.name]));

  const filtered = snapshot.accounts
    .filter((a) => {
      const st = deriveAccountStatus(a, todayIso);
      if (statusFilter !== 'all' && st !== statusFilter) return false;
      if (kindFilter !== 'all' && a.account_kind !== kindFilter) return false;
      return true;
    })
    .sort((a, b) => {
      if (sortBy === 'expiry_asc') {
        const endA = a.end_date || '9999-12-31';
        const endB = b.end_date || '9999-12-31';
        return endA.localeCompare(endB) || b.purchase_date.localeCompare(a.purchase_date);
      }
      if (sortBy === 'expiry_desc') {
        const endA = a.end_date || '0000-01-01';
        const endB = b.end_date || '0000-01-01';
        return endB.localeCompare(endA) || b.purchase_date.localeCompare(a.purchase_date);
      }
      if (sortBy === 'added_asc') {
        return a.purchase_date.localeCompare(b.purchase_date) || a.created_at.localeCompare(b.created_at);
      }
      // added_desc (default: newest added first, then soonest expiry)
      return (
        b.purchase_date.localeCompare(a.purchase_date) ||
        b.created_at.localeCompare(a.created_at) ||
        (a.end_date || '9999-12-31').localeCompare(b.end_date || '9999-12-31')
      );
    });

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!platform.trim() || !productType.trim()) {
      onNotify('يرجى إدخال اسم المنصة ونوع المنتج.', 'error');
      return;
    }
    try {
      await dafterRepo.createAccount({
        platform,
        product_type: productType,
        supplier_id: supplierId || null,
        account_kind: accountKind,
        purchase_cost: Number(purchaseCost || 0),
        currency,
        fx_rate_to_ils: fxRate ? Number(fxRate) : null,
        purchase_date: purchaseDate,
        start_date: startDate || null,
        end_date: endDate || null,
        total_seats: accountKind === 'personal' ? 1 : Number(totalSeats || 1),
        login_email: loginEmail,
        plaintext_password: password,
        delivery_details: deliveryDetails,
        notes,
        create_purchase_record: createPurchase && Boolean(supplierId),
        paid_to_supplier: paidToSupplier ? Number(paidToSupplier) : Number(purchaseCost || 0),
        payment_method: payMethod,
      });
      setShowAdd(false);
      setPlatform('');
      setProductType('');
      setPurchaseCost('');
      setLoginEmail('');
      setPassword('');
      setNotes('');
      onNotify('تمت إضافة الحساب الرقمي بنجاح.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حفظ الحساب.', 'error');
    }
  };

  const handleReveal = async (acc: DigitalAccount) => {
    if (revealedPwd !== null) {
      setRevealedPwd(null);
      return;
    }
    try {
      const plain = await dafterRepo.revealAccountPassword(acc);
      setRevealedPwd(plain || 'لا توجد كلمة مرور مسجلة');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر فك التشفير.', 'error');
    }
  };

  const badgeClass = (st: AccountStatus) => {
    if (st === 'available') return 'badge-success';
    if (st === 'partially_sold' || st === 'reserved') return 'badge-info';
    if (st === 'sold_out') return 'badge-neutral';
    return 'badge-danger';
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">الحسابات الرقمية والاشتراكات</h1>
          <p className="page-sub">كل حساب أصل مستقل بتكلفته ومقاعده ودورة حياته وبياناته المحمية</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setShowAdd(true)}>
          <Plus size={16} /> إضافة حساب جديد
        </button>
      </div>

      <div className="tabs">
        {[
          ['all', 'كل الحالات'],
          ['available', 'متاح'],
          ['partially_sold', 'متبقٍ به مقاعد'],
          ['sold_out', 'مباع بالكامل'],
          ['expired', 'منتهي'],
          ['suspended', 'موقوف'],
        ].map(([val, label]) => (
          <button
            key={val}
            type="button"
            className={`tab-btn ${statusFilter === val ? 'active' : ''}`}
            onClick={() => setStatusFilter(val)}
          >
            {label}
          </button>
        ))}
        <select
          aria-label="تصفية حسب نوع الحساب"
          value={kindFilter}
          onChange={(e) => setKindFilter(e.target.value)}
          style={{ borderRadius: 6, border: '1px solid var(--border-color)', padding: '6px 10px', background: 'var(--bg-surface-solid)', color: 'var(--text-primary)' }}
        >
          <option value="all">كل الأنواع</option>
          <option value="personal">شخصي كامل</option>
          <option value="shared">مشترك / موزع</option>
        </select>
        <select
          aria-label="ترتيب الحسابات"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
          style={{ borderRadius: 6, border: '1px solid var(--border-strong)', padding: '6px 10px', background: 'var(--bg-surface-solid)', color: 'var(--text-primary)' }}
        >
          <option value="added_desc">ترتيب: الأحدث إضافة</option>
          <option value="expiry_asc">ترتيب: الأقرب انتهاءً</option>
          <option value="expiry_desc">ترتيب: الأبعد انتهاءً</option>
          <option value="added_asc">ترتيب: الأقدم إضافة</option>
        </select>
      </div>

      <div className="panel">
        <div className="panel-body" style={{ padding: 0 }}>
          {filtered.length === 0 ? (
            <EmptyState
              title="لا توجد حسابات مطابقة"
              description="أضف أول حساب رقمي لتتبع تكلفته ومقاعده ومواعيد انتهائه."
              action={
                <button type="button" className="btn btn-primary" onClick={() => setShowAdd(true)}>
                  إضافة حساب جديد
                </button>
              }
            />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>المنصة والمنتج</th>
                    <th>النوع</th>
                    <th>المقاعد</th>
                    <th>التكلفة</th>
                    <th>تاريخ الإضافة / الانتهاء</th>
                    <th>الحالة</th>
                    <th>إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((acc) => {
                    const st = deriveAccountStatus(acc, todayIso);
                    const remaining = getRemainingSeats(acc);
                    const pct = Math.min(100, Math.round((acc.sold_seats / Math.max(1, acc.total_seats)) * 100));
                    return (
                      <tr key={acc.id}>
                        <td>
                          <strong>{acc.platform}</strong> — {acc.product_type}
                          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                            {acc.login_email ? <span className="ltr">{acc.login_email}</span> : 'بدون بريد'}
                            {acc.supplier_id ? ` • ${supplierMap.get(acc.supplier_id) ?? ''}` : ''}
                          </div>
                        </td>
                        <td>{acc.account_kind === 'personal' ? 'شخصي كامل' : 'مشترك'}</td>
                        <td>
                          <div className="num" style={{ fontSize: 12, marginBottom: 4 }}>
                            {acc.sold_seats} / {acc.total_seats} (متبقٍ {remaining})
                          </div>
                          <div className="seat-bar">
                            <div className="seat-bar-fill" style={{ width: `${pct}%` }} />
                          </div>
                        </td>
                        <td className="num">{formatCurrency(acc.purchase_cost, acc.currency)}</td>
                        <td className="num">
                          <div style={{ fontSize: 12 }}>إضافة: {acc.purchase_date}</div>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>انتهاء: {acc.end_date || '—'}</div>
                        </td>
                        <td>
                          <span className={`badge ${badgeClass(st)}`}>{ACCOUNT_STATUS_LABELS[st]}</span>
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 6 }}>
                            {remaining > 0 && st !== 'expired' && st !== 'suspended' ? (
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                onClick={() => onSellFromAccount(acc)}
                              >
                                <ShoppingBag size={13} /> بيع
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                setSelectedAcc(acc);
                                setRevealedPwd(null);
                              }}
                            >
                              التفاصيل
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-danger-outline"
                              aria-label="حذف الحساب"
                              onClick={() => setDeleteTarget(acc)}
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

      {/* Add Account Modal */}
      {showAdd ? (
        <Modal
          title="إضافة حساب رقمي جديد"
          onClose={() => setShowAdd(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setShowAdd(false)}>
                إلغاء
              </button>
              <button type="submit" form="add-account-form" className="btn btn-primary">
                حفظ الحساب
              </button>
            </>
          }
        >
          <form id="add-account-form" onSubmit={handleAdd} className="form-grid">
            <div className="form-field">
              <label>المنصة / الخدمة *</label>
              <input value={platform} onChange={(e) => setPlatform(e.target.value)} placeholder="مثال: Netflix، ChatGPT" required />
            </div>
            <div className="form-field">
              <label>نوع المنتج / الباقة *</label>
              <input value={productType} onChange={(e) => setProductType(e.target.value)} placeholder="مثال: 4K UHD شهري" required />
            </div>
            <div className="form-field">
              <label>نوع الحساب</label>
              <select value={accountKind} onChange={(e) => setAccountKind(e.target.value as AccountKind)}>
                <option value="shared">حساب مشترك / موزع (عدة مقاعد)</option>
                <option value="personal">حساب شخصي كامل (عميل واحد)</option>
              </select>
            </div>
            {accountKind === 'shared' ? (
              <div className="form-field">
                <label>إجمالي المقاعد *</label>
                <input type="number" min="2" max="50" value={totalSeats} onChange={(e) => setTotalSeats(e.target.value)} required />
              </div>
            ) : (
              <div className="form-field">
                <label>إجمالي المقاعد</label>
                <input value="1 (حساب شخصي)" disabled />
              </div>
            )}
            <div className="form-field">
              <label>المورد (اختياري)</label>
              <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                <option value="">بدون مورد محدد</option>
                {snapshot.suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.platform_name}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label>تكلفة الشراء *</label>
              <input type="number" step="0.01" min="0" value={purchaseCost} onChange={(e) => setPurchaseCost(e.target.value)} required />
            </div>
            <div className="form-field">
              <label>العملة</label>
              <select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            {currency !== 'ILS' ? (
              <div className="form-field">
                <label>سعر الصرف للشيكل (اختياري)</label>
                <input type="number" step="0.0001" value={fxRate} onChange={(e) => setFxRate(e.target.value)} placeholder="مثال: 3.70" />
              </div>
            ) : null}
            <div className="form-field">
              <label>تاريخ الشراء</label>
              <input type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} />
            </div>
            <div className="form-field">
              <label>تاريخ بداية الاشتراك</label>
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </div>
            <div className="form-field">
              <label>تاريخ انتهاء الاشتراك</label>
              <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </div>
            <div className="form-field">
              <label>بريد تسجيل الدخول</label>
              <input className="ltr" value={loginEmail} onChange={(e) => setLoginEmail(e.target.value)} placeholder="email@example.com" />
            </div>
            <div className="form-field full">
              <label>كلمة مرور الحساب (تُشفر بـ AES-GCM عند فتح الخزينة)</label>
              <input
                type="password"
                className="ltr"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={dafterRepo.isVaultUnlocked() ? 'أدخل كلمة المرور لحفظها مشفرة' : 'افتح خزينة كلمات المرور من الإعدادات أولاً'}
              />
            </div>
            <div className="form-field full">
              <label>تفاصيل التسليم والملاحظات</label>
              <textarea value={deliveryDetails} onChange={(e) => setDeliveryDetails(e.target.value)} placeholder="تعليمات التسليم أو رقم الملف الشخصي" />
            </div>
            {supplierId ? (
              <div className="form-field full" style={{ background: 'var(--bg-canvas)', padding: 10, borderRadius: 8 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input type="checkbox" checked={createPurchase} onChange={(e) => setCreatePurchase(e.target.checked)} />
                  تسجيل عملية شراء مرتبطة بالمورد تلقائياً
                </label>
                {createPurchase ? (
                  <div className="form-grid" style={{ marginTop: 8 }}>
                    <div className="form-field">
                      <label>المبلغ المدفوع للمورد الآن</label>
                      <input type="number" step="0.01" min="0" value={paidToSupplier} onChange={(e) => setPaidToSupplier(e.target.value)} placeholder={purchaseCost || '0'} />
                    </div>
                    <div className="form-field">
                      <label>طريقة الدفع</label>
                      <select value={payMethod} onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}>
                        {Object.entries(PAYMENT_METHOD_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>{v}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </form>
        </Modal>
      ) : null}

      {/* Account Details Modal */}
      {liveSelectedAcc ? (
        <Modal
          title={`تفاصيل الحساب: ${liveSelectedAcc.platform} — ${liveSelectedAcc.product_type}`}
          onClose={() => {
            setSelectedAcc(null);
            setRevealedPwd(null);
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="form-grid">
              <div>
                <strong>البريد الإلكتروني:</strong>{' '}
                <span className="ltr">{liveSelectedAcc.login_email || '—'}</span>
              </div>
              <div>
                <strong>المقاعد:</strong>{' '}
                <span className="num">
                  {liveSelectedAcc.sold_seats} / {liveSelectedAcc.total_seats}
                </span>
              </div>
              <div>
                <strong>تكلفة الشراء:</strong>{' '}
                <span className="num">{formatCurrency(liveSelectedAcc.purchase_cost, liveSelectedAcc.currency)}</span>
              </div>
              <div>
                <strong>تاريخ الانتهاء:</strong> <span className="num">{liveSelectedAcc.end_date || '—'}</span>
              </div>
            </div>

            {/* Protected Credentials Box */}
            <div style={{ padding: 12, borderRadius: 8, border: '1px solid var(--border-color)', background: 'var(--bg-canvas)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div>
                  <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <ShieldAlert size={15} /> كلمة المرور المحمية
                  </strong>
                  <div className="ltr" style={{ marginTop: 4, fontFamily: 'monospace' }}>
                    {revealedPwd !== null ? revealedPwd : liveSelectedAcc.encrypted_credentials ? '•••••••••••• (مشفرة)' : 'غير مسجلة'}
                  </div>
                </div>
                {liveSelectedAcc.encrypted_credentials ? (
                  <button type="button" className="btn btn-sm" onClick={() => handleReveal(liveSelectedAcc)}>
                    {revealedPwd !== null ? <EyeOff size={14} /> : <Eye size={14} />}
                    {revealedPwd !== null ? 'إخفاء' : 'إظهار'}
                  </button>
                ) : null}
              </div>
            </div>

            {/* Status Update */}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <strong>تغيير الحالة:</strong>
              {(['available', 'reserved', 'suspended'] as AccountStatus[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  className="btn btn-sm"
                  onClick={async () => {
                    try {
                      await dafterRepo.updateAccountStatus(liveSelectedAcc.id, st, 'تغيير يدوي من تفاصيل الحساب');
                      onNotify('تم تحديث حالة الحساب.', 'success');
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'تعذر تحديث الحالة.', 'error');
                    }
                  }}
                >
                  {ACCOUNT_STATUS_LABELS[st]}
                </button>
              ))}
            </div>

            {/* Linked Customers */}
            <div>
              <strong>العملاء المرتبطون بهذا الحساب:</strong>
              {snapshot.sales.filter((s) => s.account_id === liveSelectedAcc.id && s.status === 'active').length === 0 ? (
                <div style={{ color: 'var(--text-muted)', marginTop: 4 }}>لا توجد مبيعات مرتبطة بعد.</div>
              ) : (
                <ul style={{ margin: '6px 0 0', paddingInlineStart: 18 }}>
                  {snapshot.sales
                    .filter((s) => s.account_id === liveSelectedAcc.id && s.status === 'active')
                    .map((s) => (
                      <li key={s.id}>
                        {customerMap.get(s.customer_id) ?? 'عميل'} — {s.seats_sold} مقعد (
                        <span className="num">{formatCurrency(s.sale_price, s.currency)}</span>)
                      </li>
                    ))}
                </ul>
              )}
            </div>

            {/* Status History */}
            <div>
              <strong>سجل تغييرات الحالة:</strong>
              <ul style={{ margin: '6px 0 0', paddingInlineStart: 18, fontSize: 12.5 }}>
                {snapshot.accountHistory
                  .filter((h) => h.account_id === liveSelectedAcc.id)
                  .map((h) => (
                    <li key={h.id}>
                      {ACCOUNT_STATUS_LABELS[h.new_status]} — {h.reason} ({h.changed_at.slice(0, 10)})
                    </li>
                  ))}
              </ul>
            </div>
          </div>
        </Modal>
      ) : null}

      {deleteTarget ? (
        <ConfirmDeleteModal
          entityLabel={`${deleteTarget.platform} — ${deleteTarget.product_type}`}
          impactNote="يُمنع الحذف إذا كانت هناك مبيعات أو مشتريات مرتبطة بهذا الحساب."
          onConfirm={() => dafterRepo.hardDelete('account', deleteTarget.id, `${deleteTarget.platform} ${deleteTarget.product_type}`)}
          onClose={() => setDeleteTarget(null)}
        />
      ) : null}
    </div>
  );
}
