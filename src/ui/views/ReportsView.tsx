import React from 'react';
import { Download } from 'lucide-react';
import type { StoreSnapshot } from '../../domain/types';
import { calculateFinancialSummary, formatCurrency } from '../../domain/finance';
import { buildCsv } from '../../domain/csv';
import { CurrencyBreakdown } from '../components/SharedUi';

export function ReportsView({
  snapshot,
  onNotify,
}: {
  snapshot: StoreSnapshot;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [fromDate, setFromDate] = React.useState('');
  const [toDate, setToDate] = React.useState('');
  const [customerId, setCustomerId] = React.useState('');
  const [supplierId, setSupplierId] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<'all' | 'active' | 'reversed'>('all');
  const [serviceFilter, setServiceFilter] = React.useState('');

  const inRange = (d: string) => (!fromDate || d >= fromDate) && (!toDate || d <= toDate);

  const filteredSales = snapshot.sales.filter(
    (s) =>
      inRange(s.sale_date) &&
      (!customerId || s.customer_id === customerId) &&
      (statusFilter === 'all' || s.status === statusFilter) &&
      (!serviceFilter || s.service_name.toLowerCase().includes(serviceFilter.toLowerCase()))
  );
  const saleIds = new Set(filteredSales.map((s) => s.id));
  const hasSaleFilter = Boolean(customerId || serviceFilter || statusFilter !== 'all');
  const filteredPayments = snapshot.payments.filter(
    (p) =>
      inRange(p.payment_date) &&
      (!hasSaleFilter || (p.sale_id ? saleIds.has(p.sale_id) : (!serviceFilter && (!customerId || p.customer_id === customerId)))) &&
      (!supplierId || p.supplier_id === supplierId)
  );
  const filteredPurchases = snapshot.purchases.filter(
    (p) => inRange(p.purchase_date) && (!supplierId || p.supplier_id === supplierId)
  );
  const filteredExpenses = snapshot.expenses.filter((e) => inRange(e.expense_date));

  const summary = calculateFinancialSummary({
    sales: filteredSales,
    payments: filteredPayments,
    purchases: filteredPurchases,
    expenses: filteredExpenses,
    allPayments: snapshot.payments,
  });

  // Service performance aggregation
  const serviceStats = new Map<string, { count: number; totalILS: number; seats: number }>();
  for (const s of filteredSales) {
    if (s.status === 'reversed') continue;
    const prev = serviceStats.get(s.service_name) ?? { count: 0, totalILS: 0, seats: 0 };
    serviceStats.set(s.service_name, {
      count: prev.count + 1,
      seats: prev.seats + s.seats_sold,
      totalILS: prev.totalILS + (s.currency === 'ILS' ? s.sale_price : s.fx_rate_to_ils ? s.sale_price * s.fx_rate_to_ils : 0),
    });
  }

  const exportSalesCsv = () => {
    const custMap = new Map(snapshot.customers.map((c) => [c.id, c.name]));
    const csv = buildCsv(
      ['التاريخ', 'الخدمة', 'العميل', 'المقاعد', 'السعر', 'التكلفة', 'العملة', 'الحالة'],
      filteredSales.map((s) => [
        s.sale_date,
        s.service_name,
        custMap.get(s.customer_id) ?? '',
        s.seats_sold,
        s.sale_price,
        s.cost_basis,
        s.currency,
        s.status,
      ])
    );
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mojital-dafter-sales-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('تم تصدير تقرير المبيعات بصيغة CSV الآمنة.', 'success');
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">التقارير والتحليلات</h1>
          <p className="page-sub">أرقام متطابقة 100% مع لوحة التحكم باستخدام نفس المحرك المالي وتصدير CSV محمي</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={exportSalesCsv}>
          <Download size={15} /> تصدير المبيعات CSV
        </button>
      </div>

      {/* Filters */}
      <div className="panel">
        <div className="panel-body form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
          <div className="form-field">
            <label>من تاريخ</label>
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          </div>
          <div className="form-field">
            <label>إلى تاريخ</label>
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          </div>
          <div className="form-field">
            <label>العميل</label>
            <select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
              <option value="">جميع العملاء</option>
              {snapshot.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className="form-field">
            <label>المورد</label>
            <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">جميع الموردين</option>
              {snapshot.suppliers.map((s) => <option key={s.id} value={s.id}>{s.platform_name}</option>)}
            </select>
          </div>
          <div className="form-field">
            <label>الحالة</label>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}>
              <option value="all">جميع الحالات</option>
              <option value="active">نشطة</option>
              <option value="reversed">معكوسة محاسبياً</option>
            </select>
          </div>
          <div className="form-field">
            <label>الخدمة / المنتج</label>
            <input value={serviceFilter} onChange={(e) => setServiceFilter(e.target.value)} placeholder="ابحث باسم الخدمة..." />
          </div>
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="kpi-grid">
        <div className="kpi-card accent">
          <div className="kpi-label">المبيعات</div>
          <div className="kpi-value"><CurrencyBreakdown map={summary.salesTotal} /></div>
        </div>
        <div className="kpi-card accent">
          <div className="kpi-label">الأرباح المحققة نقدياً</div>
          <div className="kpi-value"><CurrencyBreakdown map={summary.realizedProfit} /></div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">الأرباح المتوقعة</div>
          <div className="kpi-value"><CurrencyBreakdown map={summary.expectedProfit} /></div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">صافي التدفق النقدي</div>
          <div className="kpi-value"><CurrencyBreakdown map={summary.netCashFlow} /></div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">المصروفات التشغيلية</div>
          <div className="kpi-value"><CurrencyBreakdown map={summary.expensesTotal} /></div>
        </div>
        <div className="kpi-card warn">
          <div className="kpi-label">ديون العملاء</div>
          <div className="kpi-value"><CurrencyBreakdown map={summary.customerDebts} /></div>
        </div>
      </div>

      {/* Service Performance */}
      <div className="panel">
        <div className="panel-header"><h2 className="panel-title">أداء الخدمات والمنتجات</h2></div>
        <div className="panel-body" style={{ padding: 0 }}>
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>الخدمة</th><th>عدد العمليات</th><th>المقاعد المباعة</th><th>الإيراد بالشيكل (ILS)</th></tr>
              </thead>
              <tbody>
                {Array.from(serviceStats.entries()).map(([name, st]) => (
                  <tr key={name}>
                    <td><strong>{name}</strong></td>
                    <td className="num">{st.count}</td>
                    <td className="num">{st.seats}</td>
                    <td className="num">{formatCurrency(st.totalILS, 'ILS')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
