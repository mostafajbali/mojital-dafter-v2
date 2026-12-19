import React from 'react';
import { X, AlertTriangle } from 'lucide-react';
import type { CurrencyMap } from '../../domain/types';
import { CURRENCIES, formatCurrency } from '../../domain/finance';

export function Modal({
  title,
  onClose,
  children,
  footer,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <h3 className="panel-title">{title}</h3>
          <button type="button" className="btn btn-icon" onClick={onClose} aria-label="إغلاق">
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-footer">{footer}</div> : null}
      </div>
    </div>
  );
}

export function ConfirmDeleteModal({
  entityLabel,
  impactNote,
  onConfirm,
  onClose,
}: {
  entityLabel: string;
  impactNote?: string;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const handleConfirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذر إتمام الحذف.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="تأكيد الحذف النهائي"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            إلغاء
          </button>
          <button type="button" className="btn btn-danger" onClick={handleConfirm} disabled={busy}>
            {busy ? 'جارٍ الحذف...' : 'حذف نهائي'}
          </button>
        </>
      }
    >
      <div className="alert-box alert-danger" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
        <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
        <div>
          <strong>تنبيه:</strong> سيتم حذف السجل <strong>{entityLabel}</strong> نهائياً ولا يمكن التراجع عن ذلك
          إلا من نسخة احتياطية.
          {impactNote ? <div style={{ marginTop: 6 }}>{impactNote}</div> : null}
        </div>
      </div>
      {error ? (
        <div className="alert-box alert-warn" style={{ whiteSpace: 'pre-line' }}>
          {error}
        </div>
      ) : null}
    </Modal>
  );
}

export function CurrencyBreakdown({ map }: { map: CurrencyMap }) {
  const nonZero = CURRENCIES.filter((c) => Math.abs(map[c]) > 0.004);
  if (nonZero.length === 0) {
    return <span className="num">{formatCurrency(0, 'ILS')}</span>;
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <span className="num">{formatCurrency(map[nonZero[0]], nonZero[0])}</span>
      {nonZero.length > 1 ? (
        <div className="kpi-sub">
          {nonZero.slice(1).map((c) => (
            <span key={c} className="num">
              {formatCurrency(map[c], c)}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div style={{ textAlign: 'center', padding: '32px 16px', color: 'var(--text-secondary)' }}>
      <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--text-primary)', marginBottom: 4 }}>
        {title}
      </div>
      <div style={{ fontSize: 13, marginBottom: action ? 14 : 0 }}>{description}</div>
      {action}
    </div>
  );
}
