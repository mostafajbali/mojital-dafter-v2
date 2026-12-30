import React from 'react';
import {
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  MessageCircle,
  Plus,
  Search,
  ShieldCheck,
  Store,
  TrendingUp,
} from 'lucide-react';
import type { DigitalAccount, Sale, StoreSnapshot } from '../../domain/types';
import {
  formatCurrency,
  getLocalTodayIso,
  getPaymentMethodLabel,
  getSalePaymentStatus,
  roundMoney,
} from '../../domain/finance';
import { AddCustomerSubscriptionModal } from '../components/AddCustomerSubscriptionModal';
import { EmptyState, Modal } from '../components/SharedUi';

function daysUntil(targetIso: string, todayIso: string): number {
  const t1 = Date.parse(`${targetIso}T00:00:00Z`);
  const t2 = Date.parse(`${todayIso}T00:00:00Z`);
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return 0;
  return Math.round((t1 - t2) / 86_400_000);
}

function buildWhatsAppUrl(phone: string, text: string): string {
  const digits = phone.replace(/[^\d]/g, '');
  if (!digits) return '';
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

export function AccountsView({
  snapshot,
  onNotify,
}: {
  snapshot: StoreSnapshot;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
  onSellFromAccount?: (account: DigitalAccount) => void;
}) {
  const [filterTab, setFilterTab] = React.useState<'all' | 'active' | 'expiring' | 'expired' | 'debt'>('all');
  const [sortBy, setSortBy] = React.useState<'added_desc' | 'expiry_asc' | 'profit_desc'>('added_desc');
  const [query, setQuery] = React.useState('');
  const [showAdd, setShowAdd] = React.useState(false);
  const [selectedSale, setSelectedSale] = React.useState<Sale | null>(null);
  const [showPwd, setShowPwd] = React.useState(false);

  const todayIso = getLocalTodayIso();
  const customerById = React.useMemo(
    () => new Map(snapshot.customers.map((c) => [c.id, c])),
    [snapshot.customers]
  );
  const accountById = React.useMemo(
    () => new Map(snapshot.accounts.map((a) => [a.id, a])),
    [snapshot.accounts]
  );
  const supplierById = React.useMemo(
    () => new Map(snapshot.suppliers.map((s) => [s.id, s])),
    [snapshot.suppliers]
  );

  // All subscription sales (excluding media/marketing/software)
  const subscriptionSales = React.useMemo(() => {
    return snapshot.sales.filter(
      (s) =>
        s.status === 'active' &&
        (!s.department || s.department === 'subscriptions')
    );
  }, [snapshot.sales]);

  const enriched = React.useMemo(() => {
    return subscriptionSales.map((sale) => {
      const cust = customerById.get(sale.customer_id);
      const acc = sale.account_id ? accountById.get(sale.account_id) : undefined;
      const sup = acc?.supplier_id ? supplierById.get(acc.supplier_id) : undefined;
      const pay = getSalePaymentStatus(sale, snapshot.payments);
      const latestPay = snapshot.payments.find(
        (p) => p.direction === 'incoming' && p.sale_id === sale.id
      );
      const paymentMethod = sale.meta?.payment_method || latestPay?.payment_method || 'bank_transfer';
      const endDate = acc?.end_date || null;
      const startDate = acc?.start_date || sale.sale_date;
      const remDays = endDate ? daysUntil(endDate, todayIso) : null;
      const isExpired = remDays !== null && remDays < 0;
      const isExpiringSoon = remDays !== null && remDays >= 0 && remDays <= 3;
      const profit = roundMoney(sale.sale_price - sale.cost_basis);
      const profitPct =
        sale.sale_price > 0 ? roundMoney((profit / sale.sale_price) * 100) : 0;
      const platformSource = sale.meta?.platform_source || sup?.platform_name || '';
      const sellerName = sale.meta?.seller_name || sup?.contact_name || '';

      return {
        sale,
        cust,
        acc,
        sup,
        pay,
        paymentMethod,
        startDate,
        endDate,
        remDays,
        isExpired,
        isExpiringSoon,
        profit,
        profitPct,
        platformSource,
        sellerName,
      };
    });
  }, [subscriptionSales, customerById, accountById, supplierById, snapshot.payments, todayIso]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return enriched
      .filter((row) => {
        if (filterTab === 'active' && row.isExpired) return false;
        if (filterTab === 'expiring' && !row.isExpiringSoon) return false;
        if (filterTab === 'expired' && !row.isExpired) return false;
        if (filterTab === 'debt' && row.pay.remaining <= 0) return false;

        if (q) {
          const hay = [
            row.sale.service_name,
            row.cust?.name ?? '',
            row.cust?.phone ?? '',
            row.platformSource,
            row.sellerName,
            row.sale.meta?.order_number ?? '',
            row.sale.meta?.login_email ?? row.acc?.login_email ?? '',
            row.sale.meta?.warranty ?? '',
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'expiry_asc') {
          const endA = a.endDate || '9999-12-31';
          const endB = b.endDate || '9999-12-31';
          return endA.localeCompare(endB);
        }
        if (sortBy === 'profit_desc') {
          return b.profit - a.profit;
        }
        return (
          b.sale.sale_date.localeCompare(a.sale.sale_date) ||
          b.sale.created_at.localeCompare(a.sale.created_at)
        );
      });
  }, [enriched, filterTab, query, sortBy]);

  const activeCount = enriched.filter((r) => !r.isExpired).length;
  const expiringCount = enriched.filter((r) => r.isExpiringSoon).length;
  const totalSalesIls = roundMoney(
    enriched.filter((r) => r.sale.currency === 'ILS').reduce((s, r) => s + r.sale.sale_price, 0)
  );
  const totalProfitIls = roundMoney(
    enriched.filter((r) => r.sale.currency === 'ILS').reduce((s, r) => s + r.profit, 0)
  );

  const copyText = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      onNotify(`تم نسخ ${label} ✅`, 'success');
    } catch {
      onNotify('تعذر النسخ التلقائي.', 'error');
    }
  };

  const liveSelected = selectedSale
    ? enriched.find((r) => r.sale.id === selectedSale.id) ?? null
    : null;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">الاشتراكات الرقمية</h1>
          <p className="page-sub">
            واجهة واحدة موحّدة: أضف العميل والاشتراك والمنصة والضمان وبيانات الدخول في خطوة واحدة
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setShowAdd(true)}>
          <Plus size={16} /> إضافة اشتراك جديد
        </button>
      </div>

      {/* KPI Strip */}
      <div className="kpi-grid" style={{ marginBottom: 18 }}>
        <div className="kpi-card">
          <div className="kpi-label">الاشتراكات النشطة</div>
          <div className="kpi-value">{activeCount}</div>
          <div className="kpi-sub">من أصل {enriched.length} اشتراك مسجّل</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">تنتهي خلال 3 أيام</div>
          <div className="kpi-value" style={{ color: expiringCount > 0 ? 'var(--warning)' : 'var(--success)' }}>
            {expiringCount}
          </div>
          <div className="kpi-sub">تحتاج تذكير تجديد عبر واتساب</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">إجمالي مبيعات الاشتراكات</div>
          <div className="kpi-value num">{formatCurrency(totalSalesIls, 'ILS')}</div>
          <div className="kpi-sub">بالشيكل (ILS)</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">صافي ربح الاشتراكات</div>
          <div className="kpi-value num" style={{ color: 'var(--success)' }}>
            {formatCurrency(totalProfitIls, 'ILS')}
          </div>
          <div className="kpi-sub">
            <TrendingUp size={12} style={{ verticalAlign: 'middle', marginLeft: 3 }} />
            محسوب تلقائياً بعد خصم التكلفة
          </div>
        </div>
      </div>

      {/* Filters + Quick Search */}
      <div className="tabs" style={{ flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        {[
          ['all', `الكل (${enriched.length})`],
          ['active', `نشط (${activeCount})`],
          ['expiring', `ينتهي قريباً (${expiringCount})`],
          ['expired', 'منتهي'],
          ['debt', 'عليه متبقي'],
        ].map(([val, label]) => (
          <button
            key={val}
            type="button"
            className={`tab-btn ${filterTab === val ? 'active' : ''}`}
            onClick={() => setFilterTab(val as typeof filterTab)}
          >
            {label}
          </button>
        ))}

        <div style={{ display: 'flex', gap: 8, marginInlineStart: 'auto', flexWrap: 'wrap' }}>
          <div style={{ position: 'relative' }}>
            <Search
              size={14}
              style={{
                position: 'absolute',
                right: 10,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--text-muted)',
              }}
            />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ابحث بالعميل، الخدمة، المنصة، رقم الطلب..."
              style={{
                padding: '6px 30px 6px 10px',
                borderRadius: 8,
                border: '1px solid var(--border-color)',
                background: 'var(--bg-surface-solid)',
                color: 'var(--text-primary)',
                fontSize: 12.5,
                minWidth: 210,
              }}
            />
          </div>
          <select
            aria-label="ترتيب الاشتراكات"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            style={{
              borderRadius: 8,
              border: '1px solid var(--border-color)',
              padding: '6px 10px',
              background: 'var(--bg-surface-solid)',
              color: 'var(--text-primary)',
              fontSize: 12.5,
            }}
          >
            <option value="added_desc">الأحدث إضافة</option>
            <option value="expiry_asc">الأقرب للانتهاء</option>
            <option value="profit_desc">الأعلى ربحاً</option>
          </select>
        </div>
      </div>

      {/* Subscriptions Table */}
      <div className="panel">
        <div className="table-wrap">
          {filtered.length === 0 ? (
            <EmptyState
              title="لا توجد اشتراكات مطابقة"
              description="اضغط على «إضافة اشتراك جديد» لإدخال العميل والخدمة والمنصة والبيانات دفعة واحدة."
              action={
                <button type="button" className="btn btn-primary" onClick={() => setShowAdd(true)}>
                  <Plus size={15} /> إضافة اشتراك جديد
                </button>
              }
            />
          ) : (
            <table>
              <thead>
                <tr>
                  <th>العميل</th>
                  <th>الخدمة والمصدر</th>
                  <th>التفعيل والضمان</th>
                  <th>المدة والانتهاء</th>
                  <th>التكلفة / البيع / الربح</th>
                  <th>الدفع والتحويل</th>
                  <th>إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => {
                  const meta = row.sale.meta;
                  const durationText =
                    meta?.duration_type === 'yearly'
                      ? 'سنوي'
                      : meta?.duration_type === 'multi_month'
                        ? `${meta.duration_months || 2} شهور`
                        : 'شهري';
                  const activationText =
                    meta?.activation_type === 'personal_email'
                      ? 'إيميل شخصي'
                      : meta?.activation_type === 'ready_email'
                        ? 'إيميل جاهز'
                        : '';
                  const waUrl = row.cust?.phone
                    ? buildWhatsAppUrl(
                        row.cust.phone,
                        `مرحباً ${row.cust.name}، بخصوص اشتراكك (${row.sale.service_name}) من MOJITAL${
                          row.endDate ? ` — ينتهي بتاريخ ${row.endDate}` : ''
                        }`
                      )
                    : '';

                  return (
                    <tr key={row.sale.id}>
                      <td>
                        <strong>{row.cust?.name || 'عميل'}</strong>
                        {row.cust?.phone && (
                          <div className="ltr" style={{ fontSize: 12, color: 'var(--brand-primary)' }}>
                            {row.cust.phone}
                          </div>
                        )}
                      </td>
                      <td>
                        <strong>{row.sale.service_name}</strong>
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                          {row.platformSource ? (
                            <span>
                              <Store size={11} style={{ verticalAlign: 'middle', marginLeft: 3 }} />
                              {row.platformSource}
                              {row.sellerName ? ` (${row.sellerName})` : ''}
                            </span>
                          ) : null}
                          {meta?.order_number ? (
                            <span className="ltr" style={{ marginInlineStart: 6 }}>
                              #{meta.order_number}
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          {activationText && (
                            <span className="badge badge-info" style={{ width: 'fit-content' }}>
                              {activationText}
                            </span>
                          )}
                          {meta?.warranty && (
                            <span className="badge badge-neutral" style={{ width: 'fit-content' }}>
                              <ShieldCheck size={11} style={{ marginLeft: 3 }} />
                              {meta.warranty}
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <div style={{ fontSize: 12 }}>
                          <span className="badge badge-neutral" style={{ marginLeft: 4 }}>
                            {durationText}
                          </span>
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 3 }}>
                          {row.startDate} ← {row.endDate || 'مفتوح'}
                        </div>
                        {row.remDays !== null && (
                          <span
                            className={`badge ${
                              row.isExpired
                                ? 'badge-danger'
                                : row.isExpiringSoon
                                  ? 'badge-warning'
                                  : 'badge-success'
                            }`}
                            style={{ marginTop: 3, display: 'inline-block' }}
                          >
                            {row.isExpired
                              ? `منتهي منذ ${Math.abs(row.remDays)} يوم`
                              : row.remDays === 0
                                ? 'ينتهي اليوم'
                                : `متبقي ${row.remDays} يوم`}
                          </span>
                        )}
                      </td>
                      <td className="num">
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          التكلفة:{' '}
                          {meta?.cost_currency && meta.cost_currency !== row.sale.currency && meta.cost_original
                            ? `${formatCurrency(meta.cost_original, meta.cost_currency)} (${formatCurrency(
                                row.sale.cost_basis,
                                row.sale.currency
                              )})`
                            : formatCurrency(row.sale.cost_basis, row.sale.currency)}
                        </div>
                        <div style={{ fontWeight: 700 }}>
                          البيع: {formatCurrency(row.sale.sale_price, row.sale.currency)}
                        </div>
                        <div
                          style={{
                            fontSize: 12,
                            fontWeight: 700,
                            color: row.profit >= 0 ? 'var(--success)' : 'var(--danger)',
                          }}
                        >
                          الربح: {formatCurrency(row.profit, row.sale.currency)} ({row.profitPct >= 0 ? '+' : ''}
                          {row.profitPct}%)
                        </div>
                      </td>
                      <td>
                        <span className="badge badge-info">
                          {getPaymentMethodLabel(row.paymentMethod)}
                        </span>
                        <div style={{ fontSize: 11.5, marginTop: 4 }}>
                          {row.pay.remaining > 0 ? (
                            <span style={{ color: 'var(--warning)', fontWeight: 600 }}>
                              متبقي {formatCurrency(row.pay.remaining, row.sale.currency)}
                            </span>
                          ) : (
                            <span style={{ color: 'var(--success)' }}>مسدّد بالكامل</span>
                          )}
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              setSelectedSale(row.sale);
                              setShowPwd(false);
                            }}
                          >
                            <KeyRound size={13} /> البيانات
                          </button>
                          {waUrl && (
                            <a
                              href={waUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="btn btn-sm btn-success"
                              title="مراسلة العميل عبر واتساب"
                            >
                              <MessageCircle size={13} />
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Unified Add Subscription Modal */}
      {showAdd && (
        <AddCustomerSubscriptionModal
          snapshot={snapshot}
          onClose={() => setShowAdd(false)}
          onNotify={onNotify}
        />
      )}

      {/* Subscription Details & Credentials Modal (Direct Show/Copy — No Vault Passphrase) */}
      {liveSelected && (
        <Modal
          title={`تفاصيل الاشتراك: ${liveSelected.sale.service_name}`}
          onClose={() => {
            setSelectedSale(null);
            setShowPwd(false);
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="form-grid-2">
              <div className="info-box">
                <div className="muted">العميل</div>
                <strong>{liveSelected.cust?.name || 'عميل'}</strong>
                {liveSelected.cust?.phone && (
                  <div className="ltr" style={{ fontSize: 12.5, color: 'var(--brand-primary)' }}>
                    {liveSelected.cust.phone}
                  </div>
                )}
              </div>
              <div className="info-box">
                <div className="muted">المنصة والمورد</div>
                <strong>{liveSelected.platformSource || 'غير محدد'}</strong>
                {liveSelected.sellerName && (
                  <div style={{ fontSize: 12 }}>البائع: {liveSelected.sellerName}</div>
                )}
                {liveSelected.sale.meta?.order_number && (
                  <div className="ltr" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    Order: #{liveSelected.sale.meta.order_number}
                  </div>
                )}
              </div>
            </div>

            <div className="form-grid-2">
              <div className="info-box">
                <div className="muted">الفترة والضمان</div>
                <div>
                  {liveSelected.startDate} ← {liveSelected.endDate || 'مفتوح'}
                </div>
                {liveSelected.sale.meta?.warranty && (
                  <div style={{ fontSize: 12, color: 'var(--brand-primary)', marginTop: 2 }}>
                    الضمان: {liveSelected.sale.meta.warranty}
                  </div>
                )}
              </div>
              <div className="info-box">
                <div className="muted">الملخص المالي ({getPaymentMethodLabel(liveSelected.paymentMethod)})</div>
                <div>
                  البيع: <strong>{formatCurrency(liveSelected.sale.sale_price, liveSelected.sale.currency)}</strong> •
                  التكلفة: {formatCurrency(liveSelected.sale.cost_basis, liveSelected.sale.currency)}
                </div>
                <div style={{ color: 'var(--success)', fontWeight: 700, fontSize: 13 }}>
                  الربح: {formatCurrency(liveSelected.profit, liveSelected.sale.currency)} (
                  {liveSelected.profitPct >= 0 ? '+' : ''}
                  {liveSelected.profitPct}%)
                </div>
              </div>
            </div>

            {/* Credentials Section (Direct access — no vault prompt) */}
            <div
              style={{
                border: '1px solid var(--border-strong)',
                borderRadius: 10,
                padding: 12,
                background: 'rgba(255,255,255,0.02)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <strong style={{ fontSize: 13 }}>
                <KeyRound size={14} style={{ verticalAlign: 'middle', marginLeft: 5 }} />
                بيانات الدخول والتفعيل
                {liveSelected.sale.meta?.activation_type && (
                  <span className="badge badge-info" style={{ marginInlineStart: 8 }}>
                    {liveSelected.sale.meta.activation_type === 'personal_email'
                      ? 'تفعيل على الإيميل الشخصي'
                      : 'إيميل جاهز'}
                  </span>
                )}
              </strong>

              {(liveSelected.sale.meta?.login_email || liveSelected.acc?.login_email) ? (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div>
                    <span className="muted" style={{ fontSize: 12 }}>الإيميل: </span>
                    <span className="ltr" style={{ fontWeight: 600 }}>
                      {liveSelected.sale.meta?.login_email || liveSelected.acc?.login_email}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      void copyText(
                        'الإيميل',
                        liveSelected.sale.meta?.login_email || liveSelected.acc?.login_email || ''
                      )
                    }
                  >
                    <Copy size={13} /> نسخ
                  </button>
                </div>
              ) : null}

              {liveSelected.sale.meta?.login_password ? (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div>
                    <span className="muted" style={{ fontSize: 12 }}>كلمة السر: </span>
                    <span className="ltr" style={{ fontWeight: 600 }}>
                      {showPwd ? liveSelected.sale.meta.login_password : '••••••••••'}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setShowPwd((v) => !v)}
                    >
                      {showPwd ? <EyeOff size={13} /> : <Eye size={13} />}
                      {showPwd ? 'إخفاء' : 'إظهار'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        void copyText('كلمة السر', liveSelected.sale.meta?.login_password || '')
                      }
                    >
                      <Copy size={13} /> نسخ
                    </button>
                  </div>
                </div>
              ) : null}

              {liveSelected.sale.meta?.two_factor_key ? (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div>
                    <span className="muted" style={{ fontSize: 12 }}>مفتاح المصادقة 2FA: </span>
                    <span className="ltr" style={{ fontWeight: 600 }}>
                      {liveSelected.sale.meta.two_factor_key}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      void copyText('مفتاح 2FA', liveSelected.sale.meta?.two_factor_key || '')
                    }
                  >
                    <Copy size={13} /> نسخ
                  </button>
                </div>
              ) : null}

              {liveSelected.sale.meta?.activation_link ? (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    <span className="muted" style={{ fontSize: 12 }}>رابط التفعيل: </span>
                    <a
                      href={liveSelected.sale.meta.activation_link}
                      target="_blank"
                      rel="noreferrer"
                      className="ltr"
                      style={{ color: 'var(--brand-primary)' }}
                    >
                      {liveSelected.sale.meta.activation_link}
                    </a>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      void copyText('رابط التفعيل', liveSelected.sale.meta?.activation_link || '')
                    }
                  >
                    <Copy size={13} /> نسخ
                  </button>
                </div>
              ) : null}

              {!liveSelected.sale.meta?.login_email &&
                !liveSelected.acc?.login_email &&
                !liveSelected.sale.meta?.login_password &&
                !liveSelected.sale.meta?.two_factor_key &&
                !liveSelected.sale.meta?.activation_link && (
                  <span className="muted" style={{ fontSize: 12 }}>
                    لم يتم تسجيل بيانات دخول لهذا الاشتراك.
                  </span>
                )}
            </div>

            {liveSelected.sale.notes && (
              <div className="info-box">
                <div className="muted">ملاحظات</div>
                <div style={{ fontSize: 13 }}>{liveSelected.sale.notes}</div>
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
