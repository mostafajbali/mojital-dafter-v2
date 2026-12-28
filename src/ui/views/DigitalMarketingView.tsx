import React from 'react';
import {
  Megaphone,
  Plus,
  MessageSquare,
  Trash2,
  Calculator,
  Wallet,
  Calendar,
} from 'lucide-react';
import type { Currency, MarketingStage, PaymentMethod, Sale, StoreSnapshot } from '../../domain/types';
import {
  calculateDepartmentBreakdown,
  CURRENCIES,
  formatCurrency,
  getLocalTodayIso,
  getSalePaymentStatus,
  PAYMENT_METHOD_LABELS,
  roundMoney,
} from '../../domain/finance';
import { dafterRepo } from '../../data/repository';
import { ConfirmDeleteModal, CurrencyBreakdown, EmptyState, Modal } from '../components/SharedUi';

const MARKETING_STAGE_LABELS: Record<MarketingStage, string> = {
  setup: 'قيد الإعداد',
  active: 'نشطة',
  paused: 'متوقفة مؤقتاً',
  completed: 'مكتملة',
};

const MARKETING_PLATFORMS = [
  'ميتا (فيسبوك / إنستغرام)',
  'تيك توك',
  'سناب شات',
  'جوجل',
  'متعدد المنصات',
];

const MARKETING_SERVICES = [
  'إعلان ممول',
  'إدارة حسابات شهرية',
  'تصميم ومحتوى إعلاني',
  'باقة تسويق متكاملة',
];

function buildWhatsAppUrl(normalizedPhone: string, msg: string): string {
  return `https://wa.me/${normalizedPhone.replace(/[^\d]/g, '')}?text=${encodeURIComponent(msg)}`;
}

export function DigitalMarketingView({
  snapshot,
  onNotify,
}: {
  snapshot: StoreSnapshot;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const today = getLocalTodayIso();
  const [stageFilter, setStageFilter] = React.useState<'all' | MarketingStage>('all');
  const [showAdd, setShowAdd] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<Sale | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  // Unified Add Modal State
  const [customerMode, setCustomerMode] = React.useState<'new' | 'existing'>('new');
  const [existingCustomerId, setExistingCustomerId] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [name, setName] = React.useState('');
  const [platform, setPlatform] = React.useState('ميتا (فيسبوك / إنستغرام)');
  const [serviceKind, setServiceKind] = React.useState('إعلان ممول');
  const [campaignTitle, setCampaignTitle] = React.useState('');
  const [stage, setStage] = React.useState<MarketingStage>('active');
  const [startDate, setStartDate] = React.useState(today);
  const [endDate, setEndDate] = React.useState('');
  const [currency, setCurrency] = React.useState<Currency>('ILS');
  const [adBudget, setAdBudget] = React.useState('');
  const [agencyFee, setAgencyFee] = React.useState('');
  const [paidAmount, setPaidAmount] = React.useState('');
  const [paymentMethod, setPaymentMethod] = React.useState<PaymentMethod>('bank_transfer');
  const [notes, setNotes] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);

  const customerMap = new Map(snapshot.customers.map((c) => [c.id, c]));
  const marketingSales = snapshot.sales.filter((s) => s.status === 'active' && s.department === 'marketing');
  const filtered = marketingSales.filter((s) => {
    if (stageFilter === 'all') return true;
    return (s.meta?.marketing_stage ?? 'active') === stageFilter;
  });

  const deptMetrics = calculateDepartmentBreakdown(snapshot.sales, snapshot.payments).marketing;
  const activeCount = marketingSales.filter((s) => (s.meta?.marketing_stage ?? 'active') === 'active').length;
  const completedCount = marketingSales.filter((s) => s.meta?.marketing_stage === 'completed').length;

  const parsedBudget = Number(adBudget) || 0;
  const parsedFee = Number(agencyFee) || 0;
  const totalClientPrice = roundMoney(parsedBudget + parsedFee);
  const parsedPaid = paidAmount === '' ? totalClientPrice : Math.max(0, Number(paidAmount) || 0);
  const remainingDebt = roundMoney(Math.max(0, totalClientPrice - parsedPaid));

  const resetForm = () => {
    setPhone('');
    setName('');
    setExistingCustomerId('');
    setCampaignTitle('');
    setEndDate('');
    setAdBudget('');
    setAgencyFee('');
    setPaidAmount('');
    setNotes('');
    setStage('active');
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      let customerId = existingCustomerId;
      if (customerMode === 'new') {
        if (!phone.trim()) {
          onNotify('يرجى إدخال رقم التواصل (واتساب).', 'error');
          return;
        }
        const created = await dafterRepo.createCustomer({
          name: name.trim() || phone.trim(),
          phone: phone.trim(),
        });
        customerId = created.id;
      } else if (!customerId) {
        onNotify('يرجى اختيار العميل.', 'error');
        return;
      }

      if (totalClientPrice <= 0) {
        onNotify('يرجى إدخال ميزانية الإعلان أو أتعاب موجيتال.', 'error');
        return;
      }
      if (parsedPaid > totalClientPrice) {
        onNotify('المبلغ المدفوع لا يمكن أن يتجاوز الإجمالي المطلوب من العميل.', 'error');
        return;
      }
      if (endDate && startDate && endDate < startDate) {
        onNotify('تاريخ انتهاء الحملة يجب أن يكون بعد تاريخ البداية.', 'error');
        return;
      }

      const fullTitle = campaignTitle.trim()
        ? `${serviceKind} (${platform}) — ${campaignTitle.trim()}`
        : `${serviceKind} — ${platform}`;

      await dafterRepo.createSale({
        customer_id: customerId,
        account_id: null,
        source_type: 'on_demand_purchase',
        department: 'marketing',
        service_name: fullTitle,
        seats_sold: 1,
        sale_price: totalClientPrice,
        cost_basis: parsedBudget,
        currency,
        sale_date: startDate,
        delivery_details: `ميزانية إعلان: ${formatCurrency(parsedBudget, currency)} • أتعاب موجيتال: ${formatCurrency(parsedFee, currency)}${endDate ? ` • حتى ${endDate}` : ''}`,
        initial_paid: parsedPaid,
        payment_method: paymentMethod,
        notes: notes.trim(),
        meta: {
          marketing_platform: platform,
          service_kind: serviceKind,
          marketing_stage: stage,
          start_date: startDate,
          end_date: endDate || undefined,
          ad_budget: parsedBudget,
          agency_fee: parsedFee,
        },
      });

      resetForm();
      setShowAdd(false);
      onNotify('تم تسجيل حملة التسويق الرقمي وتحديث الأرباح والرصيد تلقائياً.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تسجيل الحملة.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStageChange = async (sale: Sale, nextStage: MarketingStage) => {
    setBusyId(sale.id);
    try {
      await dafterRepo.updateSaleMeta(
        sale.id,
        { marketing_stage: nextStage },
        `تغيير حالة حملة التسويق "${sale.service_name}" إلى: ${MARKETING_STAGE_LABELS[nextStage]}`
      );
      onNotify(`تم تحديث حالة الحملة إلى "${MARKETING_STAGE_LABELS[nextStage]}".`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحديث الحالة.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleCollectRemaining = async (sale: Sale, remaining: number) => {
    setBusyId(sale.id);
    try {
      await dafterRepo.recordPayment({
        direction: 'incoming',
        target_type: 'sale',
        sale_id: sale.id,
        customer_id: sale.customer_id,
        amount: remaining,
        currency: sale.currency,
        fx_rate_to_ils: sale.fx_rate_to_ils,
        payment_method: 'bank_transfer',
        notes: `تحصيل متبقي حملة تسويق: ${sale.service_name}`,
      });
      onNotify('تم تحصيل المبلغ المتبقي وإضافته لمحفظة البنك.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحصيل الدفعة.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Megaphone size={22} /> قسم التسويق الرقمي
          </h1>
          <p className="page-sub">إدارة الحملات الممولة وإدارة الحسابات مع فصل ميزانية الإعلان عن أتعاب وربح موجيتال تلقائياً</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setShowAdd(true)}>
          <Plus size={16} /> إضافة حملة / خدمة تسويق
        </button>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card accent">
          <div className="kpi-label">إجمالي مبيعات التسويق الرقمي</div>
          <div className="kpi-value"><CurrencyBreakdown map={deptMetrics.salesTotal} /></div>
          <div className="kpi-sub">عدد الحملات والباقات: <strong className="num">{deptMetrics.count}</strong></div>
        </div>
        <div className="kpi-card accent">
          <div className="kpi-label">صافي أتعاب وربح القسم (المحصّل)</div>
          <div className="kpi-value"><CurrencyBreakdown map={deptMetrics.realizedProfit} /></div>
          <div className="kpi-sub">بعد فصل ميزانية الإعلان (مدمج في الربح الكلي)</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">الحملات النشطة حالياً</div>
          <div className="kpi-value"><span className="num">{activeCount}</span> حملة</div>
          <div className="kpi-sub">المكتملة: <strong className="num">{completedCount}</strong></div>
        </div>
        <div className="kpi-card warn">
          <div className="kpi-label">دفعات متبقية على العملاء</div>
          <div className="kpi-value"><CurrencyBreakdown map={deptMetrics.remainingDebt} /></div>
          <div className="kpi-sub">تظهر تلقائياً في قائمة الذمم بالرئيسية</div>
        </div>
      </div>

      <div className="tabs">
        {(
          [
            ['all', 'كل الحملات'],
            ['setup', 'قيد الإعداد'],
            ['active', 'نشطة'],
            ['paused', 'متوقفة مؤقتاً'],
            ['completed', 'مكتملة'],
          ] as Array<['all' | MarketingStage, string]>
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            className={`tab-btn ${stageFilter === k ? 'active' : ''}`}
            onClick={() => setStageFilter(k)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="panel">
        <div className="panel-body" style={{ padding: 0 }}>
          {filtered.length === 0 ? (
            <EmptyState
              title="لا توجد حملات تسويق رقمي بعد"
              description="أضف أول حملة ممولة أو باقة إدارة حسابات لتتبع ميزانية الإعلان وأتعاب موجيتال والمدفوعات."
              action={
                <button type="button" className="btn btn-primary" onClick={() => setShowAdd(true)}>
                  <Plus size={15} /> إضافة حملة جديدة
                </button>
              }
            />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>العميل</th>
                    <th>المنصة والخدمة</th>
                    <th>الحالة</th>
                    <th>الميزانية / الأتعاب</th>
                    <th>الإجمالي / المتبقي</th>
                    <th>إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((sale) => {
                    const cust = customerMap.get(sale.customer_id);
                    const payStatus = getSalePaymentStatus(sale, snapshot.payments);
                    const currentStage: MarketingStage = sale.meta?.marketing_stage ?? 'active';
                    const budget = sale.meta?.ad_budget ?? sale.cost_basis;
                    const fee = sale.meta?.agency_fee ?? roundMoney(sale.sale_price - sale.cost_basis);
                    const waUrl = cust?.normalized_phone
                      ? buildWhatsAppUrl(
                          cust.normalized_phone,
                          `مرحباً، تحديث بخصوص حملتكم (${sale.service_name}): الحالة الحالية "${MARKETING_STAGE_LABELS[currentStage]}".`
                        )
                      : null;

                    return (
                      <tr key={sale.id}>
                        <td>
                          <strong>{cust?.name ?? 'عميل'}</strong>
                          <div className="ltr" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            {cust?.phone || '—'}
                          </div>
                        </td>
                        <td>
                          <strong>{sale.service_name}</strong>
                          <div className="num" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                            بداية: {sale.meta?.start_date || sale.sale_date}
                            {sale.meta?.end_date ? ` • انتهاء: ${sale.meta.end_date}` : ''}
                          </div>
                        </td>
                        <td>
                          <select
                            aria-label="تغيير حالة الحملة"
                            value={currentStage}
                            disabled={busyId === sale.id}
                            onChange={(e) => void handleStageChange(sale, e.target.value as MarketingStage)}
                            style={{
                              borderRadius: 6,
                              border: '1px solid var(--border-strong)',
                              padding: '5px 8px',
                              background: 'var(--bg-surface-solid)',
                              color: 'var(--text-primary)',
                              fontSize: 12.5,
                            }}
                          >
                            {Object.entries(MARKETING_STAGE_LABELS).map(([k, lbl]) => (
                              <option key={k} value={k}>{lbl}</option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <div className="num" style={{ fontSize: 12 }}>إعلان: {formatCurrency(budget, sale.currency)}</div>
                          <div className="num" style={{ fontSize: 12, color: 'var(--success)' }}>
                            أتعاب: {formatCurrency(fee, sale.currency)}
                          </div>
                        </td>
                        <td>
                          <div className="num"><strong>{formatCurrency(sale.sale_price, sale.currency)}</strong></div>
                          {payStatus.remaining > 0 ? (
                            <div className="num" style={{ fontSize: 12, color: 'var(--danger)' }}>
                              متبقي: {formatCurrency(payStatus.remaining, sale.currency)}
                            </div>
                          ) : (
                            <span className="badge badge-success" style={{ marginTop: 2 }}>مسدد</span>
                          )}
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            {payStatus.remaining > 0 ? (
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                disabled={busyId === sale.id}
                                onClick={() => void handleCollectRemaining(sale, payStatus.remaining)}
                              >
                                تحصيل
                              </button>
                            ) : null}
                            {waUrl ? (
                              <a
                                href={waUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="btn btn-sm"
                                style={{ textDecoration: 'none' }}
                                aria-label="واتساب"
                              >
                                <MessageSquare size={13} />
                              </a>
                            ) : null}
                            <button
                              type="button"
                              className="btn btn-sm btn-danger-outline"
                              aria-label="حذف الحملة"
                              onClick={() => setDeleteTarget(sale)}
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

      {showAdd ? (
        <Modal
          title="إضافة حملة / خدمة تسويق رقمي"
          onClose={() => setShowAdd(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setShowAdd(false)}>إلغاء</button>
              <button type="submit" form="add-marketing-form" className="btn btn-primary" disabled={submitting}>
                {submitting ? 'جارٍ الحفظ...' : 'حفظ الحملة'}
              </button>
            </>
          }
        >
          <form id="add-marketing-form" onSubmit={handleCreate} className="form-grid">
            {snapshot.customers.length > 0 ? (
              <div className="form-field full">
                <div className="tabs" style={{ margin: 0 }}>
                  <button type="button" className={`tab-btn ${customerMode === 'new' ? 'active' : ''}`} onClick={() => setCustomerMode('new')}>
                    عميل جديد
                  </button>
                  <button type="button" className={`tab-btn ${customerMode === 'existing' ? 'active' : ''}`} onClick={() => setCustomerMode('existing')}>
                    عميل موجود مسبقاً
                  </button>
                </div>
              </div>
            ) : null}

            {customerMode === 'existing' ? (
              <div className="form-field full">
                <label>اختر العميل *</label>
                <select value={existingCustomerId} onChange={(e) => setExistingCustomerId(e.target.value)} required>
                  <option value="">-- اختر العميل --</option>
                  {snapshot.customers.map((c) => (
                    <option key={c.id} value={c.id}>{c.name} — {c.phone}</option>
                  ))}
                </select>
              </div>
            ) : (
              <>
                <div className="form-field">
                  <label>رقم التواصل (واتساب) *</label>
                  <input className="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} required placeholder="+972 59-xxxxxxx" />
                </div>
                <div className="form-field">
                  <label>اسم العميل (اختياري)</label>
                  <input value={name} onChange={(e) => setName(e.target.value)} placeholder="اتركه فارغاً ليُحفظ بالرقم" />
                </div>
              </>
            )}

            <div className="form-field full">
              <label>المنصة الإعلانية</label>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {MARKETING_PLATFORMS.map((p) => (
                  <button key={p} type="button" className={`btn btn-sm ${platform === p ? 'btn-primary' : ''}`} onClick={() => setPlatform(p)}>
                    {p}
                  </button>
                ))}
              </div>
            </div>

            <div className="form-field full">
              <label>نوع الخدمة</label>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {MARKETING_SERVICES.map((srv) => (
                  <button key={srv} type="button" className={`btn btn-sm ${serviceKind === srv ? 'btn-primary' : ''}`} onClick={() => setServiceKind(srv)}>
                    {srv}
                  </button>
                ))}
              </div>
            </div>

            <div className="form-field">
              <label>اسم الحملة / النشاط (اختياري)</label>
              <input value={campaignTitle} onChange={(e) => setCampaignTitle(e.target.value)} placeholder="مثال: حملة عروض الشتاء" />
            </div>
            <div className="form-field">
              <label>حالة الحملة</label>
              <select value={stage} onChange={(e) => setStage(e.target.value as MarketingStage)}>
                {Object.entries(MARKETING_STAGE_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>{lbl}</option>
                ))}
              </select>
            </div>

            <div className="form-field">
              <label>تاريخ البداية *</label>
              <input type="date" className="ltr" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
            </div>
            <div className="form-field">
              <label>تاريخ الانتهاء (اختياري)</label>
              <input type="date" className="ltr" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </div>

            <div className="form-field">
              <label>ميزانية الإعلان (تكلفة المنصة)</label>
              <input type="number" step="0.01" min="0" className="ltr" value={adBudget} onChange={(e) => setAdBudget(e.target.value)} placeholder="مثال: 100" />
            </div>
            <div className="form-field">
              <label>أتعاب / ربح موجيتال</label>
              <input type="number" step="0.01" min="0" className="ltr" value={agencyFee} onChange={(e) => setAgencyFee(e.target.value)} placeholder="مثال: 50" />
            </div>

            <div className="form-field">
              <label>المبلغ المدفوع من العميل الآن</label>
              <input
                type="number"
                step="0.01"
                min="0"
                max={totalClientPrice || undefined}
                className="ltr"
                value={paidAmount}
                onChange={(e) => setPaidAmount(e.target.value)}
                placeholder={totalClientPrice ? `الإجمالي: ${totalClientPrice}` : '0 أو الدفعة'}
              />
            </div>
            <div className="form-field">
              <label>العملة وطريقة الدفع</label>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)} style={{ width: 96, flex: '0 0 auto' }}>
                  {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)} style={{ flex: '1 1 150px', minWidth: 0 }}>
                  {Object.entries(PAYMENT_METHOD_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
            </div>

            <div
              className="form-field full"
              style={{
                padding: 12,
                borderRadius: 10,
                border: '1px solid rgba(224, 168, 46, 0.35)',
                background: 'rgba(224, 168, 46, 0.08)',
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(115px, 1fr))',
                gap: 10,
              }}
            >
              <div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Wallet size={12} /> الإجمالي على العميل
                </div>
                <strong className="num" style={{ fontSize: 15 }}>{formatCurrency(totalClientPrice, currency)}</strong>
              </div>
              <div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Calculator size={12} /> ربح موجيتال
                </div>
                <strong className="num" style={{ fontSize: 15, color: 'var(--success)' }}>
                  {formatCurrency(parsedFee, currency)}
                </strong>
              </div>
              <div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Calendar size={12} /> متبقي على العميل
                </div>
                <strong className="num" style={{ fontSize: 15, color: remainingDebt > 0 ? 'var(--danger)' : 'var(--success)' }}>
                  {formatCurrency(remainingDebt, currency)}
                </strong>
              </div>
            </div>

            <div className="form-field full">
              <label>ملاحظات / نتائج الحملة (اختياري)</label>
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="الجمهور المستهدف، عدد الرسائل، الملاحظات..." />
            </div>
          </form>
        </Modal>
      ) : null}

      {deleteTarget ? (
        <ConfirmDeleteModal
          entityLabel={deleteTarget.service_name}
          impactNote="يُمنع حذف الحملة إذا كانت عليها دفعات مرتبطة؛ يمكنك عكس العملية من قسم المبيعات إن لزم."
          onConfirm={() => dafterRepo.hardDelete('sale', deleteTarget.id, deleteTarget.service_name)}
          onClose={() => setDeleteTarget(null)}
        />
      ) : null}
    </div>
  );
}
