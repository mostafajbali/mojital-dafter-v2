import React from 'react';
import {
  Code2,
  Plus,
  ExternalLink,
  MessageSquare,
  Trash2,
  Calculator,
  Wallet,
  Calendar,
} from 'lucide-react';
import type { Currency, PaymentMethod, Sale, SoftwareStage, StoreSnapshot } from '../../domain/types';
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

const SOFTWARE_STAGE_LABELS: Record<SoftwareStage, string> = {
  analysis: 'تحليل وتخطيط',
  development: 'قيد البرمجة',
  testing: 'اختبار ومراجعة',
  delivered: 'تم التسليم',
  maintenance: 'صيانة ودعم',
};

const SOFTWARE_TYPE_PRESETS = [
  'موقع إلكتروني / متجر',
  'تطبيق ويب / لوحة تحكم',
  'بوت تليجرام / واتساب',
  'تطبيق موبايل',
  'أتمتة وربط API',
  'صيانة وتطوير برمجي',
];

function buildWhatsAppUrl(normalizedPhone: string, msg: string): string {
  return `https://wa.me/${normalizedPhone.replace(/[^\d]/g, '')}?text=${encodeURIComponent(msg)}`;
}

export function SoftwareServicesView({
  snapshot,
  onNotify,
}: {
  snapshot: StoreSnapshot;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const today = getLocalTodayIso();
  const [stageFilter, setStageFilter] = React.useState<'all' | SoftwareStage>('all');
  const [showAdd, setShowAdd] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<Sale | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  // Unified Add Modal State
  const [customerMode, setCustomerMode] = React.useState<'new' | 'existing'>('new');
  const [existingCustomerId, setExistingCustomerId] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [name, setName] = React.useState('');
  const [softwareType, setSoftwareType] = React.useState('موقع إلكتروني / متجر');
  const [projectTitle, setProjectTitle] = React.useState('');
  const [stage, setStage] = React.useState<SoftwareStage>('analysis');
  const [saleDate, setSaleDate] = React.useState(today);
  const [deliveryDate, setDeliveryDate] = React.useState('');
  const [currency, setCurrency] = React.useState<Currency>('ILS');
  const [costBasis, setCostBasis] = React.useState('');
  const [salePrice, setSalePrice] = React.useState('');
  const [paidAmount, setPaidAmount] = React.useState('');
  const [paymentMethod, setPaymentMethod] = React.useState<PaymentMethod>('bank_transfer');
  const [liveUrl, setLiveUrl] = React.useState('');
  const [repoUrl, setRepoUrl] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);

  const customerMap = new Map(snapshot.customers.map((c) => [c.id, c]));
  const softwareSales = snapshot.sales.filter((s) => s.status === 'active' && s.department === 'software');
  const filtered = softwareSales.filter((s) => {
    if (stageFilter === 'all') return true;
    return (s.meta?.software_stage ?? 'analysis') === stageFilter;
  });

  const deptMetrics = calculateDepartmentBreakdown(snapshot.sales, snapshot.payments).software;
  const activeCount = softwareSales.filter((s) => {
    const st = s.meta?.software_stage ?? 'analysis';
    return st !== 'delivered';
  }).length;
  const deliveredCount = softwareSales.filter((s) => s.meta?.software_stage === 'delivered').length;

  const parsedCost = Number(costBasis) || 0;
  const parsedSale = Number(salePrice) || 0;
  const parsedPaid = paidAmount === '' ? parsedSale : Math.max(0, Number(paidAmount) || 0);
  const estimatedProfit = roundMoney(parsedSale - parsedCost);
  const remainingDebt = roundMoney(Math.max(0, parsedSale - parsedPaid));

  const resetForm = () => {
    setPhone('');
    setName('');
    setExistingCustomerId('');
    setProjectTitle('');
    setDeliveryDate('');
    setCostBasis('');
    setSalePrice('');
    setPaidAmount('');
    setLiveUrl('');
    setRepoUrl('');
    setNotes('');
    setStage('analysis');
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

      if (parsedPaid > parsedSale) {
        onNotify('المبلغ المدفوع لا يمكن أن يتجاوز قيمة المشروع.', 'error');
        return;
      }

      const fullTitle = projectTitle.trim() ? `${softwareType} — ${projectTitle.trim()}` : softwareType;
      const deliveryParts: string[] = [];
      if (liveUrl.trim()) deliveryParts.push(`رابط الموقع: ${liveUrl.trim()}`);
      if (repoUrl.trim()) deliveryParts.push(`المستودع/الملفات: ${repoUrl.trim()}`);

      await dafterRepo.createSale({
        customer_id: customerId,
        account_id: null,
        source_type: 'on_demand_purchase',
        department: 'software',
        service_name: fullTitle,
        seats_sold: 1,
        sale_price: parsedSale,
        cost_basis: parsedCost,
        currency,
        sale_date: saleDate,
        delivery_details: deliveryParts.join(' • '),
        initial_paid: parsedPaid,
        payment_method: paymentMethod,
        notes: notes.trim(),
        meta: {
          software_type: softwareType,
          software_stage: stage,
          delivery_date: deliveryDate || undefined,
          live_url: liveUrl.trim() || undefined,
          repo_url: repoUrl.trim() || undefined,
        },
      });

      resetForm();
      setShowAdd(false);
      onNotify('تم تسجيل المشروع البرمجي وتحديث الأرباح والرصيد تلقائياً.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تسجيل المشروع.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStageChange = async (sale: Sale, nextStage: SoftwareStage) => {
    setBusyId(sale.id);
    try {
      await dafterRepo.updateSaleMeta(
        sale.id,
        { software_stage: nextStage },
        `تغيير حالة المشروع البرمجي "${sale.service_name}" إلى: ${SOFTWARE_STAGE_LABELS[nextStage]}`
      );
      onNotify(`تم تحديث الحالة إلى "${SOFTWARE_STAGE_LABELS[nextStage]}".`, 'success');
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
        notes: `تحصيل متبقي مشروع برمجي: ${sale.service_name}`,
      });
      onNotify('تم تحصيل الدفعة المتبقية وإضافتها لمحفظة البنك.', 'success');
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
            <Code2 size={22} /> قسم الخدمات البرمجية
          </h1>
          <p className="page-sub">إدارة مشاريع المواقع، التطبيقات، البوتات، والأتمتة بمراحل التنفيذ والدفعات والأرباح</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setShowAdd(true)}>
          <Plus size={16} /> إضافة مشروع برمجي
        </button>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card accent">
          <div className="kpi-label">إجمالي مبيعات الخدمات البرمجية</div>
          <div className="kpi-value"><CurrencyBreakdown map={deptMetrics.salesTotal} /></div>
          <div className="kpi-sub">عدد المشاريع: <strong className="num">{deptMetrics.count}</strong></div>
        </div>
        <div className="kpi-card accent">
          <div className="kpi-label">صافي ربح القسم (المحصّل)</div>
          <div className="kpi-value"><CurrencyBreakdown map={deptMetrics.realizedProfit} /></div>
          <div className="kpi-sub">مدمج تلقائياً في الربح الإجمالي</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">مشاريع قيد العمل / الدعم</div>
          <div className="kpi-value"><span className="num">{activeCount}</span> مشروع</div>
          <div className="kpi-sub">تم تسليمها: <strong className="num">{deliveredCount}</strong></div>
        </div>
        <div className="kpi-card warn">
          <div className="kpi-label">دفعات متبقية على العملاء</div>
          <div className="kpi-value"><CurrencyBreakdown map={deptMetrics.remainingDebt} /></div>
          <div className="kpi-sub">تظهر أيضاً في قائمة الذمم بالرئيسية</div>
        </div>
      </div>

      <div className="tabs">
        {(
          [
            ['all', 'كل المشاريع'],
            ['analysis', 'تحليل وتخطيط'],
            ['development', 'قيد البرمجة'],
            ['testing', 'اختبار ومراجعة'],
            ['delivered', 'تم التسليم'],
            ['maintenance', 'صيانة ودعم'],
          ] as Array<['all' | SoftwareStage, string]>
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
              title="لا توجد مشاريع برمجية بعد"
              description="أضف أول مشروع برمجي (موقع، متجر، بوت تليجرام، تطبيق، أتمتة) لمتابعة مراحله ودفعاته وأرباحه."
              action={
                <button type="button" className="btn btn-primary" onClick={() => setShowAdd(true)}>
                  <Plus size={15} /> إضافة مشروع برمجي
                </button>
              }
            />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>العميل</th>
                    <th>المشروع والروابط</th>
                    <th>الحالة</th>
                    <th>موعد التسليم</th>
                    <th>السعر / المتبقي</th>
                    <th>إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((sale) => {
                    const cust = customerMap.get(sale.customer_id);
                    const payStatus = getSalePaymentStatus(sale, snapshot.payments);
                    const currentStage: SoftwareStage = sale.meta?.software_stage ?? 'analysis';
                    const waUrl = cust?.normalized_phone
                      ? buildWhatsAppUrl(
                          cust.normalized_phone,
                          `مرحباً، تحديث بخصوص مشروعكم البرمجي (${sale.service_name}): الحالة الحالية "${SOFTWARE_STAGE_LABELS[currentStage]}".`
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
                            تاريخ الاتفاق: {sale.sale_date}
                            {sale.cost_basis > 0 ? ` • التكلفة: ${formatCurrency(sale.cost_basis, sale.currency)}` : ''}
                          </div>
                          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 3 }}>
                            {sale.meta?.live_url ? (
                              <a
                                href={sale.meta.live_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{ fontSize: 12, color: 'var(--gold-light)', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                              >
                                <ExternalLink size={12} /> رابط الموقع / المعاينة
                              </a>
                            ) : null}
                            {sale.meta?.repo_url ? (
                              <a
                                href={sale.meta.repo_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                              >
                                <ExternalLink size={12} /> GitHub / الملفات
                              </a>
                            ) : null}
                          </div>
                        </td>
                        <td>
                          <select
                            aria-label="تغيير حالة المشروع البرمجي"
                            value={currentStage}
                            disabled={busyId === sale.id}
                            onChange={(e) => void handleStageChange(sale, e.target.value as SoftwareStage)}
                            style={{
                              borderRadius: 6,
                              border: '1px solid var(--border-strong)',
                              padding: '5px 8px',
                              background: 'var(--bg-surface-solid)',
                              color: 'var(--text-primary)',
                              fontSize: 12.5,
                            }}
                          >
                            {Object.entries(SOFTWARE_STAGE_LABELS).map(([k, lbl]) => (
                              <option key={k} value={k}>{lbl}</option>
                            ))}
                          </select>
                        </td>
                        <td className="num">{sale.meta?.delivery_date || '—'}</td>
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
                              aria-label="حذف المشروع"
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
          title="إضافة مشروع برمجي جديد"
          onClose={() => setShowAdd(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setShowAdd(false)}>إلغاء</button>
              <button type="submit" form="add-software-form" className="btn btn-primary" disabled={submitting}>
                {submitting ? 'جارٍ الحفظ...' : 'حفظ المشروع'}
              </button>
            </>
          }
        >
          <form id="add-software-form" onSubmit={handleCreate} className="form-grid">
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
              <label>نوع الخدمة البرمجية</label>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {SOFTWARE_TYPE_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={`btn btn-sm ${softwareType === preset ? 'btn-primary' : ''}`}
                    onClick={() => setSoftwareType(preset)}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="form-field">
              <label>اسم المشروع / التفاصيل (اختياري)</label>
              <input value={projectTitle} onChange={(e) => setProjectTitle(e.target.value)} placeholder="مثال: متجر إلكتروني + ربط دفع" />
            </div>
            <div className="form-field">
              <label>مرحلة التنفيذ</label>
              <select value={stage} onChange={(e) => setStage(e.target.value as SoftwareStage)}>
                {Object.entries(SOFTWARE_STAGE_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>{lbl}</option>
                ))}
              </select>
            </div>

            <div className="form-field">
              <label>تاريخ الاتفاق</label>
              <input type="date" className="ltr" value={saleDate} onChange={(e) => setSaleDate(e.target.value)} required />
            </div>
            <div className="form-field">
              <label>موعد التسليم المتوقع (اختياري)</label>
              <input type="date" className="ltr" value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} />
            </div>

            <div className="form-field">
              <label>تكاليف المشروع عليك (دومين/سيرفر/مطور)</label>
              <input type="number" step="0.01" min="0" className="ltr" value={costBasis} onChange={(e) => setCostBasis(e.target.value)} placeholder="0" />
            </div>
            <div className="form-field">
              <label>قيمة المشروع للعميل *</label>
              <input type="number" step="0.01" min="0" className="ltr" value={salePrice} onChange={(e) => setSalePrice(e.target.value)} required placeholder="مثال: 1500" />
            </div>

            <div className="form-field">
              <label>المبلغ المدفوع الآن (دفعة أولى / كامل)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                max={salePrice || undefined}
                className="ltr"
                value={paidAmount}
                onChange={(e) => setPaidAmount(e.target.value)}
                placeholder={salePrice ? `كامل المبلغ: ${salePrice}` : '0 أو الدفعة الأولى'}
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
                gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
                gap: 10,
              }}
            >
              <div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Calculator size={12} /> ربحك الصافي
                </div>
                <strong className="num" style={{ fontSize: 15, color: estimatedProfit >= 0 ? 'var(--success)' : 'var(--danger)' }}>
                  {formatCurrency(estimatedProfit, currency)}
                </strong>
              </div>
              <div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Wallet size={12} /> يدخل المحفظة الآن
                </div>
                <strong className="num" style={{ fontSize: 15 }}>{formatCurrency(parsedPaid, currency)}</strong>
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

            <div className="form-field">
              <label>رابط الموقع / المعاينة (اختياري)</label>
              <input className="ltr" value={liveUrl} onChange={(e) => setLiveUrl(e.target.value)} placeholder="https://..." />
            </div>
            <div className="form-field">
              <label>رابط GitHub / الملفات (اختياري)</label>
              <input className="ltr" value={repoUrl} onChange={(e) => setRepoUrl(e.target.value)} placeholder="https://github.com/..." />
            </div>

            <div className="form-field full">
              <label>ملاحظات ومتطلبات المشروع (اختياري)</label>
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="الميزات المطلوبة، الدومين، الاستضافة، جدول الدفعات..." />
            </div>
          </form>
        </Modal>
      ) : null}

      {deleteTarget ? (
        <ConfirmDeleteModal
          entityLabel={deleteTarget.service_name}
          impactNote="يُمنع حذف المشروع إذا كانت عليه دفعات مرتبطة؛ يمكنك عكس العملية من قسم المبيعات إن لزم."
          onConfirm={() => dafterRepo.hardDelete('sale', deleteTarget.id, deleteTarget.service_name)}
          onClose={() => setDeleteTarget(null)}
        />
      ) : null}
    </div>
  );
}
