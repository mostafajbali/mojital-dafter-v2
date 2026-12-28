import React from 'react';
import { motion } from 'motion/react';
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
  ArrowLeft,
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
import { AnimatedNumber, staggerContainer, staggerItem } from '../components/MotionPrimitives';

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
      {/* Executive Hero Command Banner */}
      <motion.section
        className="hero-command-card"
        initial={{ opacity: 0, y: 16, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: 'spring', stiffness: 260, damping: 24 }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <div className="icon-medallion gold" style={{ width: 52, height: 52, borderRadius: 16 }}>
            <Wallet size={24} />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: '#cbd5e1' }}>
              <span className="live-pulse-dot" />
              <span>الرصيد الكلي الموحّد • آخر حركة: <strong className="num">{latestDate}</strong></span>
            </div>
            <div className="hero-balance-val">
              <CurrencyBreakdown map={overallSummary.netCashFlow} />
            </div>
            <div style={{ fontSize: 12.5, color: '#94a3b8' }}>
              محفظة البنك: <strong style={{ color: '#fce38a' }}><CurrencyBreakdown map={walletBalances.bank_transfer} /></strong>
              {' • '}اليوم: <span className="num">{todayIso}</span>
            </div>
          </div>
        </div>

        <motion.button
          type="button"
          className="btn btn-primary btn-shimmer"
          whileHover={{ scale: 1.03 }}
          whileTap={{ scale: 0.97 }}
          style={{ height: 44, padding: '0 20px', fontSize: 14 }}
          onClick={() => setShowUnifiedAdd(true)}
        >
          <Plus size={18} /> إضافة عميل واشتراك
        </motion.button>
      </motion.section>

      {/* Primary KPI Grid — Orchestrated Spring Stagger + Glowing Icon Medallions */}
      <motion.div
        className="kpi-grid"
        variants={staggerContainer}
        initial="hidden"
        animate="show"
      >
        <motion.div className="kpi-card accent" variants={staggerItem} whileHover={{ y: -4 }}>
          <div className="kpi-top-row">
            <div className="kpi-label">الربح الإجمالي الصافي</div>
            <span className="icon-medallion emerald"><TrendingUp size={18} /></span>
          </div>
          <div className="kpi-value">
            <CurrencyBreakdown map={netProfitTotal} />
          </div>
          <div className="kpi-sub">
            قبل الإعلانات: <CurrencyBreakdown map={overallSummary.realizedProfit} />
          </div>
        </motion.div>

        <motion.div className="kpi-card" variants={staggerItem} whileHover={{ y: -4 }}>
          <div className="kpi-top-row">
            <div className="kpi-label">الربح اليومي</div>
            <span className="icon-medallion gold"><Sparkles size={18} /></span>
          </div>
          <div className="kpi-value">
            <CurrencyBreakdown map={dailyNetProfit} />
          </div>
          <div className="kpi-sub">
            مبيعات اليوم: <CurrencyBreakdown map={todaySummary.salesTotal} />
          </div>
        </motion.div>

        <motion.div className="kpi-card" variants={staggerItem} whileHover={{ y: -4 }}>
          <div className="kpi-top-row">
            <div className="kpi-label">التكاليف والإعلانات</div>
            <span className="icon-medallion rose"><Receipt size={18} /></span>
          </div>
          <div className="kpi-value">
            <CurrencyBreakdown map={overallSummary.expensesTotal} />
          </div>
          <div className="kpi-sub">
            تكلفة الاشتراكات: <CurrencyBreakdown map={subscriptionCostTotal} />
          </div>
        </motion.div>

        <motion.div
          className="kpi-card"
          variants={staggerItem}
          whileHover={{ y: -4 }}
          whileTap={{ scale: 0.98 }}
          style={{ cursor: 'pointer' }}
          onClick={() => onNavigate('customers')}
        >
          <div className="kpi-top-row">
            <div className="kpi-label">إجمالي العملاء</div>
            <span className="icon-medallion cyan"><Users size={18} /></span>
          </div>
          <div className="kpi-value">
            <AnimatedNumber value={snapshot.customers.length} /> عميل
          </div>
          <div className="kpi-sub">اضغط لعرض قائمة العملاء الكاملة</div>
        </motion.div>

        <motion.div className="kpi-card" variants={staggerItem} whileHover={{ y: -4 }}>
          <div className="kpi-top-row">
            <div className="kpi-label">الاشتراكات النشطة</div>
            <span className="icon-medallion emerald"><CheckCircle2 size={18} /></span>
          </div>
          <div className="kpi-value">
            <AnimatedNumber value={activeSubscriptions.length} /> اشتراك
          </div>
          <div className="kpi-sub">تُزال المنتهية تلقائياً</div>
        </motion.div>

        <motion.div
          className={`kpi-card ${expiringWithin2Days.length > 0 ? 'danger' : ''}`}
          variants={staggerItem}
          whileHover={{ y: -4 }}
        >
          <div className="kpi-top-row">
            <div className="kpi-label">تنتهي خلال يومين</div>
            <span className={`icon-medallion rose ${expiringWithin2Days.length > 0 ? 'urgent-pulse' : ''}`}>
              <Clock size={18} />
            </span>
          </div>
          <div className="kpi-value">
            <AnimatedNumber value={expiringWithin2Days.length} /> اشتراك
          </div>
          <div className="kpi-sub">تُحذف تلقائياً بعد الانتهاء</div>
        </motion.div>

        <motion.div
          className={`kpi-card ${debtorsList.length > 0 ? 'warn' : ''}`}
          variants={staggerItem}
          whileHover={{ y: -4 }}
        >
          <div className="kpi-top-row">
            <div className="kpi-label">أشخاص عليهم دفعات</div>
            <span className="icon-medallion amber"><AlertCircle size={18} /></span>
          </div>
          <div className="kpi-value">
            <CurrencyBreakdown map={overallSummary.customerDebts} />
          </div>
          <div className="kpi-sub">
            عدد الأشخاص: <strong className="num">{uniqueDebtorCount}</strong>
          </div>
        </motion.div>
      </motion.div>

      {/* Department Showcase Cards (Subscriptions • Media • Marketing • Software) */}
      <motion.div
        className="panel"
        style={{ marginBottom: 16 }}
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.14, duration: 0.3 }}
      >
        <div className="panel-header">
          <h2 className="panel-title">أقسام موجيتال — تفصيل المبيعات والأرباح</h2>
        </div>
        <div className="panel-body">
          <div className="dept-grid">
            <motion.button
              type="button"
              className="dept-card"
              whileTap={{ scale: 0.98 }}
              onClick={() => onNavigate('accounts')}
            >
              <div className="kpi-top-row">
                <span className="icon-medallion gold"><KeyRound size={18} /></span>
                <span className="badge badge-neutral">{deptBreakdown.subscriptions.count} عملية</span>
              </div>
              <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 4 }}>الاشتراكات الرقمية</div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                المبيعات: <CurrencyBreakdown map={deptBreakdown.subscriptions.salesTotal} />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 }}>
                <span style={{ fontSize: 13, color: 'var(--success)', fontWeight: 700 }}>
                  الربح: <CurrencyBreakdown map={deptBreakdown.subscriptions.realizedProfit} />
                </span>
                <ArrowLeft size={15} className="dept-card-arrow" style={{ color: 'var(--gold-light)' }} />
              </div>
            </motion.button>

            <motion.button
              type="button"
              className="dept-card"
              whileTap={{ scale: 0.98 }}
              onClick={() => onNavigate('media')}
            >
              <div className="kpi-top-row">
                <span className="icon-medallion violet"><Clapperboard size={18} /></span>
                <span className="badge badge-neutral">{deptBreakdown.media.count} مشروع</span>
              </div>
              <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 4 }}>التصوير والمونتاج</div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                المبيعات: <CurrencyBreakdown map={deptBreakdown.media.salesTotal} />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 }}>
                <span style={{ fontSize: 13, color: 'var(--success)', fontWeight: 700 }}>
                  الربح: <CurrencyBreakdown map={deptBreakdown.media.realizedProfit} />
                </span>
                <ArrowLeft size={15} className="dept-card-arrow" style={{ color: '#c084fc' }} />
              </div>
            </motion.button>

            <motion.button
              type="button"
              className="dept-card"
              whileTap={{ scale: 0.98 }}
              onClick={() => onNavigate('marketing')}
            >
              <div className="kpi-top-row">
                <span className="icon-medallion cyan"><Megaphone size={18} /></span>
                <span className="badge badge-neutral">{deptBreakdown.marketing.count} حملة</span>
              </div>
              <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 4 }}>التسويق الرقمي</div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                المبيعات: <CurrencyBreakdown map={deptBreakdown.marketing.salesTotal} />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 }}>
                <span style={{ fontSize: 13, color: 'var(--success)', fontWeight: 700 }}>
                  الأتعاب: <CurrencyBreakdown map={deptBreakdown.marketing.realizedProfit} />
                </span>
                <ArrowLeft size={15} className="dept-card-arrow" style={{ color: '#22d3ee' }} />
              </div>
            </motion.button>

            <motion.button
              type="button"
              className="dept-card"
              whileTap={{ scale: 0.98 }}
              onClick={() => onNavigate('software')}
            >
              <div className="kpi-top-row">
                <span className="icon-medallion emerald"><Code2 size={18} /></span>
                <span className="badge badge-neutral">{deptBreakdown.software.count} مشروع</span>
              </div>
              <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 4 }}>الخدمات البرمجية</div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                المبيعات: <CurrencyBreakdown map={deptBreakdown.software.salesTotal} />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 }}>
                <span style={{ fontSize: 13, color: 'var(--success)', fontWeight: 700 }}>
                  الربح: <CurrencyBreakdown map={deptBreakdown.software.realizedProfit} />
                </span>
                <ArrowLeft size={15} className="dept-card-arrow" style={{ color: '#34d399' }} />
              </div>
            </motion.button>
          </div>
        </div>
      </motion.div>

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
