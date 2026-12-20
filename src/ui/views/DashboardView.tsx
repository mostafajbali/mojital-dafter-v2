import React from 'react';
import { Plus, AlertCircle, TrendingUp } from 'lucide-react';
import type { StoreSnapshot } from '../../domain/types';
import { calculateFinancialSummary, ENTITY_TYPE_LABELS, formatCurrency, getLocalTodayIso } from '../../domain/finance';
import { deriveAccountStatus, getRemainingSeats } from '../../domain/accounts';
import { CurrencyBreakdown, EmptyState } from '../components/SharedUi';

type PeriodKey = 'all' | 'today' | '7d' | '30d' | 'month';

function filterByPeriod<T>(items: T[], getDate: (item: T) => string, period: PeriodKey): T[] {
  if (period === 'all') return items;
  const now = new Date();
  const todayStr = getLocalTodayIso(now);
  if (period === 'today') return items.filter((i) => getDate(i) === todayStr);
  if (period === 'month') {
    const ym = todayStr.slice(0, 7);
    return items.filter((i) => getDate(i).startsWith(ym));
  }
  const days = period === '7d' ? 7 : 30;
  const cutoff = getLocalTodayIso(new Date(now.getTime() - days * 86400000));
  return items.filter((i) => getDate(i) >= cutoff);
}

export function DashboardView({
  snapshot,
  onNavigate,
  onOpenQuickSale,
}: {
  snapshot: StoreSnapshot;
  onNavigate: (route: string) => void;
  onOpenQuickSale: () => void;
}) {
  const [period, setPeriod] = React.useState<PeriodKey>('all');
  const todayIso = getLocalTodayIso();

  const filteredSales = filterByPeriod(snapshot.sales, (s) => s.sale_date, period);
  const filteredPayments = filterByPeriod(snapshot.payments, (p) => p.payment_date, period);
  const filteredPurchases = filterByPeriod(snapshot.purchases, (p) => p.purchase_date, period);
  const filteredExpenses = filterByPeriod(snapshot.expenses, (e) => e.expense_date, period);

  const summary = calculateFinancialSummary({
    sales: filteredSales,
    payments: filteredPayments,
    purchases: filteredPurchases,
    expenses: filteredExpenses,
    allPayments: snapshot.payments,
  });

  // Inventory & seats summary
  const availableAccounts = snapshot.accounts.filter((a) => {
    const st = deriveAccountStatus(a, todayIso);
    return st === 'available' || st === 'partially_sold';
  });
  const soldOutAccounts = snapshot.accounts.filter((a) => deriveAccountStatus(a, todayIso) === 'sold_out');
  const remainingSeatsTotal = snapshot.accounts.reduce(
    (sum, a) => (deriveAccountStatus(a, todayIso) === 'expired' || a.status === 'suspended' ? sum : sum + getRemainingSeats(a)),
    0
  );

  // Expiring soon & expired accounts
  const expiringAccounts = snapshot.accounts.filter((a) => {
    if (!a.end_date || a.status === 'suspended') return false;
    const diff = Math.round(
      (new Date(`${a.end_date}T00:00:00`).getTime() - new Date(`${todayIso}T00:00:00`).getTime()) /
        86400000
    );
    return diff <= 7;
  });

  // Mini 7-day sales bar chart (ILS)
  const last7Days = Array.from({ length: 7 }, (_, idx) => {
    const d = new Date(Date.now() - (6 - idx) * 86400000).toISOString().slice(0, 10);
    const total = snapshot.sales
      .filter((s) => s.status === 'active' && s.sale_date === d && s.currency === 'ILS')
      .reduce((sum, s) => sum + s.sale_price, 0);
    return { date: d.slice(5), total };
  });
  const maxBar = Math.max(1, ...last7Days.map((d) => d.total));

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">لوحة التحكم</h1>
          <p className="page-sub">ملخص الوضع المالي والتشغيلي الفعلي لمتجر MOJITAL</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <div className="tabs" style={{ margin: 0 }}>
            {(
              [
                ['all', 'الكل'],
                ['today', 'اليوم'],
                ['7d', '7 أيام'],
                ['30d', '30 يوماً'],
                ['month', 'هذا الشهر'],
              ] as Array<[PeriodKey, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`tab-btn ${period === key ? 'active' : ''}`}
                onClick={() => setPeriod(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <button type="button" className="btn btn-primary" onClick={onOpenQuickSale}>
            <Plus size={16} /> تسجيل بيع سريع
          </button>
        </div>
      </div>

      {/* Primary Financial KPIs — Strictly Separated */}
      <div className="kpi-grid">
        <div className="kpi-card accent">
          <div className="kpi-label">إجمالي المبيعات (والإيراد المسجل)</div>
          <div className="kpi-value">
            <CurrencyBreakdown map={summary.salesTotal} />
          </div>
          <div className="kpi-sub">عمليات نشطة: {filteredSales.filter((s) => s.status === 'active').length}</div>
        </div>

        <div className="kpi-card accent">
          <div className="kpi-label">الأرباح المحققة فعلياً (المحصّلة)</div>
          <div className="kpi-value">
            <CurrencyBreakdown map={summary.realizedProfit} />
          </div>
          <div className="kpi-sub">تُحتسب بنسبة التحصيل الفعلي فقط</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">الأرباح المتوقعة (منفصلة)</div>
          <div className="kpi-value">
            <CurrencyBreakdown map={summary.expectedProfit} />
          </div>
          <div className="kpi-sub">سعر البيع − التكلفة قبل التحصيل الكامل</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">التدفق المالي الصافي (الرصيد الإجمالي)</div>
          <div className="kpi-value">
            <CurrencyBreakdown map={summary.netCashFlow} />
          </div>
          <div className="kpi-sub">
            مكافئ شيكل موثّق: <span className="num">{formatCurrency(summary.ilsEquivalent.netBalance, 'ILS')}</span>
          </div>
        </div>

        <div className="kpi-card warn">
          <div className="kpi-label">ديون العملاء المستحقة</div>
          <div className="kpi-value">
            <CurrencyBreakdown map={summary.customerDebts} />
          </div>
          <div className="kpi-sub">
            <button type="button" className="btn btn-sm" onClick={() => onNavigate('finance')}>
              تحصيل الديون
            </button>
          </div>
        </div>

        <div className="kpi-card danger">
          <div className="kpi-label">مستحقات الموردين</div>
          <div className="kpi-value">
            <CurrencyBreakdown map={summary.supplierPayables} />
          </div>
          <div className="kpi-sub">التزامات مشتريات غير مسددة بالكامل</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">المصروفات التشغيلية</div>
          <div className="kpi-value">
            <CurrencyBreakdown map={summary.expensesTotal} />
          </div>
          <div className="kpi-sub">منفصلة عن تكلفة شراء المخزون</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">الحسابات والمقاعد المتاحة</div>
          <div className="kpi-value">
            <span className="num">{availableAccounts.length}</span> حساب متاح
          </div>
          <div className="kpi-sub">
            مباعة بالكامل: {soldOutAccounts.length} • مقاعد متبقية: {remainingSeatsTotal}
          </div>
        </div>
      </div>

      {summary.ilsEquivalent.unconvertedCurrencies.length > 0 ? (
        <div className="alert-box alert-info">
          توجد معاملات بعملات ({summary.ilsEquivalent.unconvertedCurrencies.join('، ')}) بدون سعر صرف مسجل؛ لذلك
          تُعرض منفصلة بحسب عملتها دون خلط حسابي مع الشيكل.
        </div>
      ) : null}

      <div className="grid-2">
        {/* 7-day Trend Chart */}
        <div className="panel">
          <div className="panel-header">
            <h2 className="panel-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <TrendingUp size={16} /> اتجاه المبيعات (آخر 7 أيام — ILS)
            </h2>
          </div>
          <div className="panel-body">
            <svg viewBox="0 0 360 120" style={{ width: '100%', height: 135 }} role="img" aria-label="رسم بياني لمبيعات آخر 7 أيام">
              <defs>
                <linearGradient id="mojitalGoldBar" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#FCE38A" />
                  <stop offset="55%" stopColor="#E0A82E" />
                  <stop offset="100%" stopColor="#9A660D" />
                </linearGradient>
              </defs>
              {last7Days.map((d, idx) => {
                const barH = Math.max(5, Math.round((d.total / maxBar) * 78));
                const x = 14 + idx * 50;
                const y = 92 - barH;
                return (
                  <g key={d.date}>
                    <rect x={x} y={y} width={30} height={barH} rx={6} fill="url(#mojitalGoldBar)" opacity={d.total > 0 ? 0.96 : 0.22} />
                    <text x={x + 15} y={110} textAnchor="middle" fontSize="10" fill="#8FA3B8">
                      {d.date}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </div>

        {/* Expiring & Expired Subscriptions */}
        <div className="panel">
          <div className="panel-header">
            <h2 className="panel-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <AlertCircle size={16} /> اشتراكات قريبة من الانتهاء أو منتهية ({expiringAccounts.length})
            </h2>
            <button type="button" className="btn btn-sm" onClick={() => onNavigate('accounts')}>
              إدارة الحسابات
            </button>
          </div>
          <div className="panel-body">
            {expiringAccounts.length === 0 ? (
              <EmptyState title="لا توجد اشتراكات حرجة" description="جميع الحسابات المسجلة ضمن فترة الصلاحية." />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>المنصة</th>
                      <th>تاريخ الانتهاء</th>
                      <th>الحالة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {expiringAccounts.slice(0, 6).map((acc) => {
                      const isExpired = acc.end_date! < todayIso;
                      return (
                        <tr key={acc.id}>
                          <td>
                            <strong>{acc.platform}</strong> — {acc.product_type}
                          </td>
                          <td className="num">{acc.end_date}</td>
                          <td>
                            <span className={`badge ${isExpired ? 'badge-danger' : 'badge-warn'}`}>
                              {isExpired ? 'منتهي' : 'قريب الانتهاء'}
                            </span>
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

      {/* Recent Activity */}
      <div className="panel">
        <div className="panel-header">
          <h2 className="panel-title">أحدث النشاطات</h2>
          <button type="button" className="btn btn-sm" onClick={() => onNavigate('settings')}>
            السجل الكامل
          </button>
        </div>
        <div className="panel-body">
          {snapshot.activityLogs.length === 0 ? (
            <EmptyState
              title="لا توجد عمليات مسجلة بعد"
              description="ابدأ بإضافة حساب رقمي أو تسجيل أول عملية بيع ليظهر سجل النشاط هنا."
            />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>العملية</th>
                    <th>النوع</th>
                    <th>التوقيت</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.activityLogs.slice(0, 6).map((log) => (
                    <tr key={log.id}>
                      <td>{log.summary}</td>
                      <td>
                        <span className="badge badge-neutral">{ENTITY_TYPE_LABELS[log.entity_type] ?? log.entity_type}</span>
                      </td>
                      <td className="num">{log.created_at.slice(0, 16).replace('T', ' ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
