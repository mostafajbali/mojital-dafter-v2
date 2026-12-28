import React from 'react';
import {
  Clapperboard,
  Plus,
  ExternalLink,
  MessageSquare,
  Trash2,
  Calculator,
  Wallet,
  Calendar,
} from 'lucide-react';
import type { Currency, MediaStage, PaymentMethod, Sale, StoreSnapshot } from '../../domain/types';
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

const MEDIA_STAGE_LABELS: Record<MediaStage, string> = {
  planning: 'قيد التخطيط',
  filmed: 'تم التصوير',
  editing: 'قيد المونتاج',
  delivered: 'تم التسليم',
};

const MEDIA_PROJECT_PRESETS = [
  'فيديو ريلز (Reels)',
  'فيديو إعلاني تجاري',
  'جلسة تصوير منتجات',
  'مونتاج احترافي',
  'تصميم وموشن جرافيك',
];

function buildWhatsAppUrl(normalizedPhone: string, msg: string): string {
  return `https://wa.me/${normalizedPhone.replace(/[^\d]/g, '')}?text=${encodeURIComponent(msg)}`;
}

export function MediaProductionView({
  snapshot,
  onNotify,
}: {
  snapshot: StoreSnapshot;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const today = getLocalTodayIso();
  const [stageFilter, setStageFilter] = React.useState<'all' | MediaStage>('all');
  const [showAdd, setShowAdd] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<Sale | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  // Unified Add Modal State
  const [customerMode, setCustomerMode] = React.useState<'new' | 'existing'>('new');
  const [existingCustomerId, setExistingCustomerId] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [name, setName] = React.useState('');
  const [projectType, setProjectType] = React.useState('فيديو ريلز (Reels)');
  const [projectTitle, setProjectTitle] = React.useState('');
  const [stage, setStage] = React.useState<MediaStage>('planning');
  const [saleDate, setSaleDate] = React.useState(today);
  const [deliveryDate, setDeliveryDate] = React.useState('');
  const [currency, setCurrency] = React.useState<Currency>('ILS');
  const [costBasis, setCostBasis] = React.useState('');
  const [salePrice, setSalePrice] = React.useState('');
  const [paidAmount, setPaidAmount] = React.useState('');
  const [paymentMethod, setPaymentMethod] = React.useState<PaymentMethod>('bank_transfer');
  const [filesUrl, setFilesUrl] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);

  const customerMap = new Map(snapshot.customers.map((c) => [c.id, c]));
  const mediaSales = snapshot.sales.filter((s) => s.status === 'active' && s.department === 'media');
  const filtered = mediaSales.filter((s) => {
    if (stageFilter === 'all') return true;
    return (s.meta?.media_stage ?? 'planning') === stageFilter;
  });

  const deptMetrics = calculateDepartmentBreakdown(snapshot.sales, snapshot.payments).media;
  const inProgressCount = mediaSales.filter((s) => (s.meta?.media_stage ?? 'planning') !== 'delivered').length;
  const deliveredCount = mediaSales.filter((s) => s.meta?.media_stage === 'delivered').length;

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
    setFilesUrl('');
    setNotes('');
    setStage('planning');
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
        onNotify('المبلغ المدفوع لا يمكن أن يتجاوز سعر المشروع.', 'error');
        return;
      }

      const fullTitle = projectTitle.trim() ? `${projectType} — ${projectTitle.trim()}` : projectType;

      await dafterRepo.createSale({
        customer_id: customerId,
        account_id: null,
        source_type: 'on_demand_purchase',
        department: 'media',
        service_name: fullTitle,
        seats_sold: 1,
        sale_price: parsedSale,
        cost_basis: parsedCost,
        currency,
        sale_date: saleDate,
        delivery_details: filesUrl.trim() ? `رابط الملفات: ${filesUrl.trim()}` : '',
        initial_paid: parsedPaid,
        payment_method: paymentMethod,
        notes: notes.trim(),
        meta: {
          project_type: projectType,
          media_stage: stage,
          delivery_date: deliveryDate || undefined,
          files_url: filesUrl.trim() || undefined,
        },
      });

      resetForm();
      setShowAdd(false);
      onNotify('تم تسجيل مشروع التصوير والمونتاج وتحديث الأرباح والرصيد تلقائياً.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تسجيل المشروع.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStageChange = async (sale: Sale, nextStage: MediaStage) => {
    setBusyId(sale.id);
    try {
      await dafterRepo.updateSaleMeta(
        sale.id,
        { media_stage: nextStage },
        `تغيير حالة مشروع المونتاج "${sale.service_name}" إلى: ${MEDIA_STAGE_LABELS[nextStage]}`
      );
      onNotify(`تم تحديث الحالة إلى "${MEDIA_STAGE_LABELS[nextStage]}".`, 'success');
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
        notes: `تحصيل متبقي مشروع تصوير/مونتاج: ${sale.service_name}`,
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
            <Clapperboard size={22} /> قسم التصوير والمونتاج
          </h1>
          <p className="page-sub">إدارة مشاريع التصوير، الريلز، المونتاج، مواعيد التسليم والأرباح المربوطة بالرصيد الكلي</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setShowAdd(true)}>
          <Plus size={16} /> إضافة مشروع تصوير / مونتاج
        </button>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card accent">
          <div className="kpi-label">إجمالي مبيعات التصوير والمونتاج</div>
          <div className="kpi-value"><CurrencyBreakdown map={deptMetrics.salesTotal} /></div>
          <div className="kpi-sub">عدد المشاريع: <strong className="num">{deptMetrics.count}</strong></div>
        </div>
        <div className="kpi-card accent">
          <div className="kpi-label">صافي ربح القسم (المحصّل)</div>
          <div className="kpi-value"><CurrencyBreakdown map={deptMetrics.realizedProfit} /></div>
          <div className="kpi-sub">مدمج تلقائياً في الربح الإجمالي</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">مشاريع قيد التنفيذ</div>
          <div className="kpi-value"><span className="num">{inProgressCount}</span> مشروع</div>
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
            ['planning', 'قيد التخطيط'],
            ['filmed', 'تم التصوير'],
            ['editing', 'قيد المونتاج'],
            ['delivered', 'تم التسليم'],
          ] as Array<['all' | MediaStage, string]>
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
              title="لا توجد مشاريع تصوير أو مونتاج بعد"
              description="أضف أول مشروع (ريلز، فيديو إعلاني، جلسة تصوير، مونتاج) لمتابعة حالته وموعد تسليمه وأرباحه."
              action={
                <button type="button" className="btn btn-primary" onClick={() => setShowAdd(true)}>
                  <Plus size={15} /> إضافة مشروع جديد
                </button>
              }
            />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>العميل</th>
                    <th>المشروع والملفات</th>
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
                    const currentStage: MediaStage = sale.meta?.media_stage ?? 'planning';
                    const waUrl = cust?.normalized_phone
                      ? buildWhatsAppUrl(
                          cust.normalized_phone,
                          `مرحباً، تحديث بخصوص مشروعكم (${sale.service_name}): الحالة الحالية "${MEDIA_STAGE_LABELS[currentStage]}".`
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
                            تاريخ الطلب: {sale.sale_date}
                            {sale.cost_basis > 0 ? ` • التكلفة: ${formatCurrency(sale.cost_basis, sale.currency)}` : ''}
                          </div>
                          {sale.meta?.files_url ? (
                            <a
                              href={sale.meta.files_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{ fontSize: 12, color: 'var(--gold-light)', display: 'inline-flex', alignItems: 'center', gap: 4, marginTop: 3 }}
                            >
                              <ExternalLink size={12} /> رابط الملفات / التسليم
                            </a>
                          ) : null}
                        </td>
                        <td>
                          <select
                            aria-label="تغيير حالة المشروع"
                            value={currentStage}
                            disabled={busyId === sale.id}
                            onChange={(e) => void handleStageChange(sale, e.target.value as MediaStage)}
                            style={{
                              borderRadius: 6,
                              border: '1px solid var(--border-strong)',
                              padding: '5px 8px',
                              background: 'var(--bg-surface-solid)',
                              color: 'var(--text-primary)',
                              fontSize: 12.5,
                            }}
                          >
                            {Object.entries(MEDIA_STAGE_LABELS).map(([k, lbl]) => (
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
          title="إضافة مشروع تصوير / مونتاج"
          onClose={() => setShowAdd(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setShowAdd(false)}>إلغاء</button>
              <button type="submit" form="add-media-form" className="btn btn-primary" disabled={submitting}>
                {submitting ? 'جارٍ الحفظ...' : 'حفظ المشروع'}
              </button>
            </>
          }
        >
          <form id="add-media-form" onSubmit={handleCreate} className="form-grid">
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
              <label>نوع المشروع</label>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {MEDIA_PROJECT_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={`btn btn-sm ${projectType === preset ? 'btn-primary' : ''}`}
                    onClick={() => setProjectType(preset)}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="form-field">
              <label>عنوان / وصف مختصر للمشروع (اختياري)</label>
              <input value={projectTitle} onChange={(e) => setProjectTitle(e.target.value)} placeholder="مثال: 3 ريلز لمتجر عطور" />
            </div>
            <div className="form-field">
              <label>حالة التنفيذ</label>
              <select value={stage} onChange={(e) => setStage(e.target.value as MediaStage)}>
                {Object.entries(MEDIA_STAGE_LABELS).map(([k, lbl]) => (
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
              <label>تكلفة الإنتاج عليك (مصور/معدات/موسيقى)</label>
              <input type="number" step="0.01" min="0" className="ltr" value={costBasis} onChange={(e) => setCostBasis(e.target.value)} placeholder="0" />
            </div>
            <div className="form-field">
              <label>سعر المشروع للعميل *</label>
              <input type="number" step="0.01" min="0" className="ltr" value={salePrice} onChange={(e) => setSalePrice(e.target.value)} required placeholder="مثال: 300" />
            </div>

            <div className="form-field">
              <label>المبلغ المدفوع الآن (عربون / كامل)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                max={salePrice || undefined}
                className="ltr"
                value={paidAmount}
                onChange={(e) => setPaidAmount(e.target.value)}
                placeholder={salePrice ? `كامل المبلغ: ${salePrice}` : '0 أو العربون'}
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

            <div className="form-field full">
              <label>رابط ملفات المشروع / Google Drive (اختياري)</label>
              <input className="ltr" value={filesUrl} onChange={(e) => setFilesUrl(e.target.value)} placeholder="https://drive.google.com/..." />
            </div>

            <div className="form-field full">
              <label>ملاحظات المشروع (اختياري)</label>
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="تفاصيل التصوير، التعديلات، المقاسات..." />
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
