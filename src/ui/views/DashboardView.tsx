import React from 'react';
import {
  Plus,
  AlertCircle,
  Users,
  Wallet,
  TrendingUp,
  Clock,
  MessageSquare,
  CheckCircle2,
  Receipt,
  Sparkles,
  Clapperboard,
  Megaphone,
  KeyRound,
  Code2,
} from 'lucide-react';
import type { CurrencyMap, StoreSnapshot } from '../../domain/types';
import {
  calculateDepartmentBreakdown,
  calculateFinancialSummary,
  calculateWalletBalances,
  CURRENCIES,
  emptyCurrencyMap,
  formatCurrency,
  getLocalTodayIso,
  getSalePaymentStatus,
  roundMoney,
} from '../../domain/finance';
import { dafterRepo } from '../../data/repository';
import { CurrencyBreakdown, EmptyState } from '../components/SharedUi';
import { AddCustomerSubscriptionModal } from '../components/AddCustomerSubscriptionModal';

function daysBetween(fromIso: string, toIso: string): number {
  const a = new Date(`${fromIso}T00:00:00`).getTime();
  const b = new Date(`${toIso}T00:00:00`).getTime();
  return Math.round((b - a) / 86400000);
}

function buildWhatsAppUrl(normalizedPhone: string, message: string): string {
  const digits = normalizedPhone.replace(/[^\d]/g, '');
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export function DashboardView({
  snapshot,
  onNavigate,
  onOpenCustomer,
  onNotify,
}: {
  snapshot: StoreSnapshot;
  onNavigate: (route: string) => void;
  onOpenCustomer?: (customerId: string) => void;
  onNotify?: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [showUnifiedAdd, setShowUnifiedAdd] = React.useState(false);
  const [collectingId, setCollectingId] = React.useState<string | null>(null);
  const todayIso = getLocalTodayIso();

  // Overall financial summary (all time)
  const overallSummary = calculateFinancialSummary({
    sales: snapshot.sales,
    payments: snapshot.payments,
    purchases: snapshot.purchases,
    expenses: snapshot.expenses,
  });

  // Today's financial summary (daily profit)
  const todaySales = snapshot.sales.filter((s) => s.sale_date === todayIso);
  const todayPayments = snapshot.payments.filter((p) => p.payment_date === todayIso);
  const todayExpenses = snapshot.expenses.filter((e) => e.expense_date === todayIso);
  const todaySummary = calculateFinancialSummary({
    sales: todaySales,
    payments: todayPayments,
    purchases: snapshot.purchases.filter((p) => p.purchase_date === todayIso),
    expenses: todayExpenses,
    allPayments: snapshot.payments,
  });

  const walletBalances = calculateWalletBalances(snapshot.payments, snapshot.expenses);
  const deptBreakdown = calculateDepartmentBreakdown(snapshot.sales, snapshot.payments);

  // Total net profit after operating expenses (ads, etc.) & subscription purchase costs
  const netProfitTotal: CurrencyMap = emptyCurrencyMap();
  const dailyNetProfit: CurrencyMap = emptyCurrencyMap();
  const subscriptionCostTotal: CurrencyMap = emptyCurrencyMap();

  for (const s of snapshot.sales) {
    if (s.status !== 'active') continue;
    subscriptionCostTotal[s.currency] = roundMoney(subscriptionCostTotal[s.currency] + s.cost_basis);
  }
  for (const c of CURRENCIES) {
    netProfitTotal[c] = roundMoney(overallSummary.realizedProfit[c] - overallSummary.expensesTotal[c]);
    dailyNetProfit[c] = roundMoney(todaySummary.realizedProfit[c] - todaySummary.expensesTotal[c]);
  }

  // Latest transaction / activity date across sales, payments, expenses
  const allDates = [
    ...snapshot.sales.map((s) => s.sale_date),
    ...snapshot.payments.map((p) => p.payment_date),
    ...snapshot.expenses.map((e) => e.expense_date),
  ].filter(Boolean);
  const latestDate = allDates.length > 0 ? allDates.sort().at(-1)! : todayIso;

  // Map customers and active sales -> accounts
  const customerMap = new Map(snapshot.customers.map((c) => [c.id, c]));
  const accountMap = new Map(snapshot.accounts.map((a) => [a.id, a]));

  // Active subscriptions (auto-hides expired subscriptions where end_date < todayIso)
  const activeSubscriptions = snapshot.sales
    .filter((s) => s.status === 'active' && (!s.department || s.department === 'subscriptions'))
    .map((sale) => {
      const acc = sale.account_id ? accountMap.get(sale.account_id) : undefined;
      const customer = customerMap.get(sale.customer_id);
      const endDate = acc?.end_date ?? null;
      const daysLeft = endDate ? daysBetween(todayIso, endDate) : null;
      return {
        sale,
        account: acc,
        customer,
        endDate,
        daysLeft,
      };
    })
    .filter((item) => {
      if (item.account?.status === 'suspended') return false;
      // Automatically remove expired subscriptions from active & expiring lists
      if (item.daysLeft !== null && item.daysLeft < 0) return false;
      return true;
    });

  // Expiring within 2 days (0, 1, or 2 days remaining)
  const expiringWithin2Days = activeSubscriptions
    .filter((item) => item.daysLeft !== null && item.daysLeft >= 0 && item.daysLeft <= 2)
    .sort((a, b) => (a.daysLeft ?? 999) - (b.daysLeft ?? 999));

  // Expiring soon list (within 7 days, auto-removes expired < 0)
  const expiringSoonList = activeSubscriptions
    .filter((item) => item.daysLeft !== null && item.daysLeft >= 0 && item.daysLeft <= 7)
    .sort((a, b) => (a.daysLeft ?? 999) - (b.daysLeft ?? 999));

  // Customers with remaining unpaid balances (debts)
  const debtorsList = snapshot.sales
    .filter((s) => s.status === 'active')
    .map((sale) => ({
      sale,
      customer: customerMap.get(sale.customer_id),
      payStatus: getSalePaymentStatus(sale, snapshot.payments),
    }))
    .filter((x) => x.payStatus.remaining > 0)
    .sort((a, b) => b.payStatus.remaining - a.payStatus.remaining);

  const uniqueDebtorCount = new Set(debtorsList.map((d) => d.sale.customer_id)).size;

  const handleQuickCollect = async (item: (typeof debtorsList)[number]) => {
    if (collectingId) return;
    setCollectingId(item.sale.id);
    try {
      await dafterRepo.recordPayment({
        direction: 'incoming',
        target_type: 'sale',
        sale_id: item.sale.id,
        customer_id: item.sale.customer_id,
        amount: item.payStatus.remaining,
        currency: item.sale.currency,
        fx_rate_to_ils: item.sale.fx_rate_to_ils,
        payment_method: 'bank_transfer',
        notes: `تحصيل متبقي: ${item.sale.service_name}`,
      });
      onNotify?.(
        `تم تحصيل ${formatCurrency(item.payStatus.remaining, item.sale.currency)} وإضافتها لمحفظة البنك.`,
        'success'
      );
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'تعذر تسجيل التحصيل.', 'error');
    } finally {
      setCollectingId(null);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">لوحة التحكم</h1>
          <p className="page-sub">
            اليوم: <strong className="num">{todayIso}</strong> • آخر حركة مالية بتاريخ:{' '}
            <strong className="num">{latestDate}</strong>
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-primary" onClick={() => setShowUnifiedAdd(true)}>
            <Plus size={16} /> إضافة عميل واشتراك
          </button>
        </div>
      </div>

      {/* Primary KPI Grid — All Linked Automatically */}
      <div className="kpi-grid">
        <div className="kpi-card accent">
          <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Wallet size={14} /> الرصيد الكلي
          </div>
          <div className="kpi-value">
            <CurrencyBreakdown map={overallSummary.netCashFlow} />
          </div>
          <div className="kpi-sub">
            آخر تاريخ: <span className="num">{latestDate}</span> • محفظة البنك:{' '}
            <CurrencyBreakdown map={walletBalances.bank_transfer} />
          </div>
        </div>

        <div className="kpi-card accent">
          <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <TrendingUp size={14} /> الربح الإجمالي الصافي
          </div>
          <div className="kpi-value">
            <CurrencyBreakdown map={netProfitTotal} />
          </div>
          <div className="kpi-sub">
            ربح الاشتراكات قبل الإعلانات: <CurrencyBreakdown map={overallSummary.realizedProfit} />
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Sparkles size={14} /> الربح اليومي ({todayIso})
          </div>
          <div className="kpi-value">
            <CurrencyBreakdown map={dailyNetProfit} />
          </div>
          <div className="kpi-sub">
            مبيعات اليوم: <CurrencyBreakdown map={todaySummary.salesTotal} />
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Receipt size={14} /> التكاليف والإعلانات
          </div>
          <div className="kpi-value">
            <CurrencyBreakdown map={overallSummary.expensesTotal} />
          </div>
          <div className="kpi-sub">
            إعلانات ومصاريف • تكلفة شراء الاشتراكات: <CurrencyBreakdown map={subscriptionCostTotal} />
          </div>
        </div>

        <div className="kpi-card" style={{ cursor: 'pointer' }} onClick={() => onNavigate('customers')}>
          <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Users size={14} /> إجمالي العملاء
          </div>
          <div className="kpi-value">
            <span className="num">{snapshot.customers.length}</span> عميل
          </div>
          <div className="kpi-sub">اضغط لعرض قائمة العملاء الكاملة</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <CheckCircle2 size={14} /> الاشتراكات النشطة
          </div>
          <div className="kpi-value">
            <span className="num">{activeSubscriptions.length}</span> اشتراك نشط
          </div>
          <div className="kpi-sub">تُحذف المنتهية تلقائياً من القائمة النشطة</div>
        </div>

        <div className={`kpi-card ${expiringWithin2Days.length > 0 ? 'danger' : ''}`}>
          <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Clock size={14} /> تنتهي خلال يومين
          </div>
          <div className="kpi-value">
            <span className="num">{expiringWithin2Days.length}</span> اشتراك
          </div>
          <div className="kpi-sub">تنتهي اليوم أو خلال يومين (تُزال تلقائياً بعد الانتهاء)</div>
        </div>

        <div className={`kpi-card ${debtorsList.length > 0 ? 'warn' : ''}`}>
          <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <AlertCircle size={14} /> أشخاص عليهم دفعات
          </div>
          <div className="kpi-value">
            <CurrencyBreakdown map={overallSummary.customerDebts} />
          </div>
          <div className="kpi-sub">
            عدد الأشخاص: <strong className="num">{uniqueDebtorCount}</strong>
          </div>
        </div>
      </div>

      {/* Department Breakdown Card (Subscriptions vs Media vs Digital Marketing) */}
      <div className="panel" style={{ marginBottom: 16 }}>
        <div className="panel-header">
          <h2 className="panel-title">تفصيل المبيعات والأرباح حسب القسم</h2>
        </div>
        <div
          className="panel-body"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
            gap: 12,
          }}
        >
          <button
            type="button"
            onClick={() => onNavigate('accounts')}
            style={{
              textAlign: 'right',
              padding: 14,
              borderRadius: 12,
              border: '1px solid var(--border-color)',
              background: 'rgba(224, 168, 46, 0.06)',
              color: 'inherit',
              cursor: 'pointer',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <KeyRound size={15} /> الاشتراكات الرقمية
              </strong>
              <span className="badge badge-neutral">{deptBreakdown.subscriptions.count} عملية</span>
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
              المبيعات: <CurrencyBreakdown map={deptBreakdown.subscriptions.salesTotal} />
            </div>
            <div style={{ fontSize: 13, marginTop: 4, color: 'var(--success)', fontWeight: 700 }}>
              الربح المحصّل: <CurrencyBreakdown map={deptBreakdown.subscriptions.realizedProfit} />
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('media')}
            style={{
              textAlign: 'right',
              padding: 14,
              borderRadius: 12,
              border: '1px solid var(--border-color)',
              background: 'rgba(224, 168, 46, 0.06)',
              color: 'inherit',
              cursor: 'pointer',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Clapperboard size={15} /> التصوير والمونتاج
              </strong>
              <span className="badge badge-neutral">{deptBreakdown.media.count} مشروع</span>
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
              المبيعات: <CurrencyBreakdown map={deptBreakdown.media.salesTotal} />
            </div>
            <div style={{ fontSize: 13, marginTop: 4, color: 'var(--success)', fontWeight: 700 }}>
              الربح المحصّل: <CurrencyBreakdown map={deptBreakdown.media.realizedProfit} />
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('marketing')}
            style={{
              textAlign: 'right',
              padding: 14,
              borderRadius: 12,
              border: '1px solid var(--border-color)',
              background: 'rgba(224, 168, 46, 0.06)',
              color: 'inherit',
              cursor: 'pointer',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Megaphone size={15} /> التسويق الرقمي
              </strong>
              <span className="badge badge-neutral">{deptBreakdown.marketing.count} حملة</span>
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
              المبيعات: <CurrencyBreakdown map={deptBreakdown.marketing.salesTotal} />
            </div>
            <div style={{ fontSize: 13, marginTop: 4, color: 'var(--success)', fontWeight: 700 }}>
              الأتعاب والربح: <CurrencyBreakdown map={deptBreakdown.marketing.realizedProfit} />
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('software')}
            style={{
              textAlign: 'right',
              padding: 14,
              borderRadius: 12,
              border: '1px solid var(--border-color)',
              background: 'rgba(224, 168, 46, 0.06)',
              color: 'inherit',
              cursor: 'pointer',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Code2 size={15} /> الخدمات البرمجية
              </strong>
              <span className="badge badge-neutral">{deptBreakdown.software.count} مشروع</span>
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
              المبيعات: <CurrencyBreakdown map={deptBreakdown.software.salesTotal} />
            </div>
            <div style={{ fontSize: 13, marginTop: 4, color: 'var(--success)', fontWeight: 700 }}>
              الربح المحصّل: <CurrencyBreakdown map={deptBreakdown.software.realizedProfit} />
            </div>
          </button>
        </div>
      </div>

      {/* Actionable Tables: Expiring Soon (with Phone + WhatsApp) & Unpaid Balances */}
      <div className="grid-2">
        {/* Expiring Within Days (auto-excludes expired) */}
        <div className="panel">
          <div className="panel-header">
            <h2 className="panel-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Clock size={16} /> اشتراكات تنتهي خلال أيام ({expiringSoonList.length})
            </h2>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>تُزال المنتهية تلقائياً</span>
          </div>
          <div className="panel-body" style={{ padding: 0 }}>
            {expiringSoonList.length === 0 ? (
              <EmptyState
                title="لا توجد اشتراكات قريبة من الانتهاء"
                description="كل الاشتراكات النشطة أمامها أكثر من 7 أيام، والمنتهية أُزيلت تلقائياً."
              />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>المشترك / الرقم</th>
                      <th>الاشتراك</th>
                      <th>المتبقي</th>
                      <th>تواصل</th>
                    </tr>
                  </thead>
                  <tbody>
                    {expiringSoonList.map((item) => {
                      const days = item.daysLeft ?? 0;
                      const isUrgent = days <= 2;
                      const phoneDisplay = item.customer?.phone || '—';
                      const waUrl = item.customer?.normalized_phone
                        ? buildWhatsAppUrl(
                            item.customer.normalized_phone,
                            `مرحباً، نود تذكيركم بأن اشتراككم (${item.sale.service_name}) ينتهي بتاريخ ${item.endDate}. هل ترغبون بتجديد الاشتراك؟`
                          )
                        : null;
                      return (
                        <tr key={item.sale.id}>
                          <td>
                            <button
                              type="button"
                              style={{
                                background: 'none',
                                border: 0,
                                padding: 0,
                                color: 'inherit',
                                cursor: 'pointer',
                                textAlign: 'right',
                              }}
                              onClick={() => item.customer && onOpenCustomer?.(item.customer.id)}
                            >
                              <strong>{item.customer?.name ?? 'عميل'}</strong>
                            </button>
                            <div className="ltr" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                              {phoneDisplay}
                            </div>
                          </td>
                          <td>
                            <div>{item.sale.service_name}</div>
                            <div className="num" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                              ينتهي: {item.endDate}
                            </div>
                          </td>
                          <td>
                            <span className={`badge ${isUrgent ? 'badge-danger' : 'badge-warn'}`}>
                              {days === 0 ? 'ينتهي اليوم' : days === 1 ? 'متبقي يوم' : `متبقي ${days} أيام`}
                            </span>
                          </td>
                          <td>
                            {waUrl ? (
                              <a
                                href={waUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="btn btn-sm btn-primary"
                                style={{ textDecoration: 'none' }}
                              >
                                <MessageSquare size={13} /> واتساب
                              </a>
                            ) : (
                              '—'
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

        {/* People With Remaining Payments / Debts */}
        <div className="panel">
          <div className="panel-header">
            <h2 className="panel-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <AlertCircle size={16} /> الأشخاص الذين عليهم دفعات ({debtorsList.length})
            </h2>
            <button type="button" className="btn btn-sm" onClick={() => onNavigate('finance')}>
              المالية
            </button>
          </div>
          <div className="panel-body" style={{ padding: 0 }}>
            {debtorsList.length === 0 ? (
              <EmptyState
                title="لا توجد دفعات متبقية على العملاء"
                description="جميع الاشتراكات المسجلة مسددة بالكامل."
              />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>العميل / الرقم</th>
                      <th>المتبقي</th>
                      <th>إجراء سريع</th>
                    </tr>
                  </thead>
                  <tbody>
                    {debtorsList.map((item) => {
                      const waUrl = item.customer?.normalized_phone
                        ? buildWhatsAppUrl(
                            item.customer.normalized_phone,
                            `مرحباً، نود تذكيركم بوجود رصيد متبقٍ بقيمة ${formatCurrency(item.payStatus.remaining, item.sale.currency)} لاشتراك (${item.sale.service_name}).`
                          )
                        : null;
                      return (
                        <tr key={item.sale.id}>
                          <td>
                            <strong>{item.customer?.name ?? 'عميل'}</strong>
                            <div className="ltr" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                              {item.customer?.phone || '—'}
                            </div>
                            <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                              {item.sale.service_name}
                            </div>
                          </td>
                          <td className="num" style={{ color: 'var(--danger)', fontWeight: 700 }}>
                            {formatCurrency(item.payStatus.remaining, item.sale.currency)}
                          </td>
                          <td>
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                disabled={collectingId === item.sale.id}
                                onClick={() => void handleQuickCollect(item)}
                              >
                                {collectingId === item.sale.id ? '...' : 'تحصيل'}
                              </button>
                              {waUrl ? (
                                <a
                                  href={waUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="btn btn-sm"
                                  style={{ textDecoration: 'none' }}
                                >
                                  <MessageSquare size={13} />
                                </a>
                              ) : null}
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
      </div>

      {showUnifiedAdd ? (
        <AddCustomerSubscriptionModal
          snapshot={snapshot}
          onClose={() => setShowUnifiedAdd(false)}
          onNotify={(msg, type) => onNotify?.(msg, type)}
        />
      ) : null}
    </div>
  );
}
