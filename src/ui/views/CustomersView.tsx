import React from 'react';
import { Plus, Trash2, MessageSquare } from 'lucide-react';
import type { Customer, StoreSnapshot } from '../../domain/types';
import { findDuplicateCustomers, getCustomerFinancials } from '../../domain/customers';
import { formatCurrency } from '../../domain/finance';
import { dafterRepo } from '../../data/repository';
import { ConfirmDeleteModal, CurrencyBreakdown, EmptyState, Modal } from '../components/SharedUi';

export function CustomersView({
  snapshot,
  onNotify,
  initialSelectedCustomerId,
  onConsumeInitialSelection,
}: {
  snapshot: StoreSnapshot;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
  initialSelectedCustomerId?: string | null;
  onConsumeInitialSelection?: () => void;
}) {
  const [showAdd, setShowAdd] = React.useState(false);
  const [name, setName] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const [selected, setSelected] = React.useState<Customer | null>(null);
  const [logText, setLogText] = React.useState('');
  const [logKind, setLogKind] = React.useState<'communication_log' | 'after_sales_log'>('after_sales_log');
  const [deleteTarget, setDeleteTarget] = React.useState<Customer | null>(null);

  React.useEffect(() => {
    if (!initialSelectedCustomerId) return;
    const match = snapshot.customers.find((c) => c.id === initialSelectedCustomerId);
    if (match) {
      setSelected(match);
      onConsumeInitialSelection?.();
    }
  }, [initialSelectedCustomerId, snapshot.customers, onConsumeInitialSelection]);

  const duplicates = showAdd ? findDuplicateCustomers(snapshot.customers, name, phone) : [];

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !phone.trim()) {
      onNotify('يرجى إدخال اسم العميل ورقم التواصل.', 'error');
      return;
    }
    await dafterRepo.createCustomer({ name, phone, notes });
    setShowAdd(false);
    setName('');
    setPhone('');
    setNotes('');
    onNotify('تم تسجيل العميل بنجاح.', 'success');
  };

  const liveSelected = selected ? snapshot.customers.find((c) => c.id === selected.id) ?? null : null;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">العملاء</h1>
          <p className="page-sub">تسجيل مختصر بالاسم والرقم مع كشف التكرار وملف موحد لكل عميل</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setShowAdd(true)}>
          <Plus size={16} /> إضافة عميل
        </button>
      </div>

      <div className="panel">
        <div className="panel-body" style={{ padding: 0 }}>
          {snapshot.customers.length === 0 ? (
            <EmptyState
              title="لا يوجد عملاء بعد"
              description="أضف عميلاً جديداً بالاسم ورقم التواصل فقط."
              action={
                <button type="button" className="btn btn-primary" onClick={() => setShowAdd(true)}>
                  إضافة عميل
                </button>
              }
            />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>العميل</th>
                    <th>رقم التواصل</th>
                    <th>المبيعات</th>
                    <th>المستحق / الرصيد</th>
                    <th>حالة السداد</th>
                    <th>إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.customers.map((c) => {
                    const fin = getCustomerFinancials(c.id, snapshot.sales, snapshot.payments);
                    return (
                      <tr key={c.id}>
                        <td><strong>{c.name}</strong></td>
                        <td className="ltr">{c.phone}</td>
                        <td className="num">{fin.salesCount}</td>
                        <td><CurrencyBreakdown map={fin.totalDebt} /></td>
                        <td>
                          <span className={`badge ${fin.hasDebt ? 'badge-warn' : 'badge-success'}`}>
                            {fin.hasDebt ? 'عليه رصيد' : 'مسدد'}
                          </span>
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button type="button" className="btn btn-sm" onClick={() => setSelected(c)}>
                              الملف الموحد
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-danger-outline"
                              aria-label="حذف العميل"
                              onClick={() => setDeleteTarget(c)}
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
          title="تسجيل عميل جديد (مختصر)"
          onClose={() => setShowAdd(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setShowAdd(false)}>إلغاء</button>
              <button type="submit" form="add-cust-form" className="btn btn-primary">حفظ العميل</button>
            </>
          }
        >
          <form id="add-cust-form" onSubmit={handleAdd} className="form-grid">
            <div className="form-field">
              <label>اسم العميل *</label>
              <input value={name} onChange={(e) => setName(e.target.value)} required placeholder="الاسم الكامل" />
            </div>
            <div className="form-field">
              <label>رقم التواصل *</label>
              <input className="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} required placeholder="059xxxxxxx" />
            </div>
            {duplicates.length > 0 ? (
              <div className="form-field full alert-box alert-warn">
                تنبيه تكرار: يوجد عميل مطابق بالفعل ({duplicates.map((d) => `${d.name} - ${d.phone}`).join('، ')}).
              </div>
            ) : null}
            <div className="form-field full">
              <label>ملاحظات (اختياري)</label>
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </form>
        </Modal>
      ) : null}

      {liveSelected ? (
        <Modal title={`ملف العميل: ${liveSelected.name}`} onClose={() => setSelected(null)}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="form-grid">
              <div><strong>رقم التواصل:</strong> <span className="ltr">{liveSelected.phone}</span></div>
              <div><strong>الملاحظات:</strong> {liveSelected.notes || '—'}</div>
            </div>
            {liveSelected.normalized_phone ? (
              <div>
                <a
                  href={`https://wa.me/${liveSelected.normalized_phone}?text=${encodeURIComponent(
                    `مرحباً، نود تذكيركم بقرب موعد تجديد اشتراككم لدى MOJITAL. هل ترغبون بتجديد الاشتراك؟`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-primary btn-sm"
                  style={{ display: 'inline-flex', textDecoration: 'none' }}
                >
                  <MessageSquare size={14} /> مراسلة المشترك عبر واتساب للتجديد
                </a>
              </div>
            ) : null}

            <div>
              <strong>سجل المبيعات والاشتراكات:</strong>
              {snapshot.sales.filter((s) => s.customer_id === liveSelected.id).length === 0 ? (
                <div style={{ color: 'var(--text-muted)', marginTop: 4 }}>لا توجد مبيعات مسجلة.</div>
              ) : (
                <ul style={{ margin: '6px 0 0', paddingInlineStart: 18 }}>
                  {snapshot.sales
                    .filter((s) => s.customer_id === liveSelected.id)
                    .map((s) => (
                      <li key={s.id}>
                        {s.service_name} — <span className="num">{formatCurrency(s.sale_price, s.currency)}</span> ({s.sale_date})
                        {s.delivery_details ? ` • ${s.delivery_details}` : ''}
                      </li>
                    ))}
                </ul>
              )}
            </div>

            <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: 12 }}>
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                <MessageSquare size={15} /> إضافة سجل تواصل / خدمة ما بعد البيع
              </strong>
              <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                <select value={logKind} onChange={(e) => setLogKind(e.target.value as typeof logKind)}>
                  <option value="after_sales_log">خدمة ما بعد البيع</option>
                  <option value="communication_log">سجل تواصل</option>
                </select>
                <input
                  style={{ flex: 1, border: '1px solid var(--border-strong)', borderRadius: 6, padding: '6px 10px' }}
                  value={logText}
                  onChange={(e) => setLogText(e.target.value)}
                  placeholder="أدخل تفاصيل المتابعة..."
                />
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={async () => {
                    if (!logText.trim()) return;
                    await dafterRepo.appendCustomerLog(liveSelected.id, logKind, logText);
                    setLogText('');
                    onNotify('تمت إضافة سجل المتابعة.', 'success');
                  }}
                >
                  إضافة
                </button>
              </div>
              <ul style={{ margin: 0, paddingInlineStart: 18, fontSize: 12.5 }}>
                {[...liveSelected.after_sales_log, ...liveSelected.communication_log].map((entry) => (
                  <li key={entry.id}>
                    {entry.note} <span style={{ color: 'var(--text-muted)' }}>({entry.date.slice(0, 10)})</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Modal>
      ) : null}

      {deleteTarget ? (
        <ConfirmDeleteModal
          entityLabel={deleteTarget.name}
          impactNote="يُمنع حذف العميل إذا كان مرتبطاً بمبيعات أو دفعات مسجلة."
          onConfirm={() => dafterRepo.hardDelete('customer', deleteTarget.id, deleteTarget.name)}
          onClose={() => setDeleteTarget(null)}
        />
      ) : null}
    </div>
  );
}
