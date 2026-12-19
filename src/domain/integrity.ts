import type { EntityType, StoreSnapshot } from './types';

export interface DeleteIntegrityResult {
  canDelete: boolean;
  blockers: string[];
}

/**
 * Enforces strict referential integrity for owner's Hard Delete policy:
 * Hard delete is allowed ONLY when no dependent financial or linked records would be orphaned.
 */
export function checkDeleteIntegrity(
  entityType: EntityType,
  entityId: string,
  snapshot: StoreSnapshot
): DeleteIntegrityResult {
  const blockers: string[] = [];

  if (entityType === 'customer') {
    const linkedSales = snapshot.sales.filter((s) => s.customer_id === entityId);
    const linkedPayments = snapshot.payments.filter((p) => p.customer_id === entityId);
    if (linkedSales.length > 0) {
      blockers.push(`مرتبط بعدد (${linkedSales.length}) عملية بيع مسجلة.`);
    }
    if (linkedPayments.length > 0) {
      blockers.push(`مرتبط بعدد (${linkedPayments.length}) دفعة مالية.`);
    }
  } else if (entityType === 'supplier') {
    const linkedAccounts = snapshot.accounts.filter((a) => a.supplier_id === entityId);
    const linkedPurchases = snapshot.purchases.filter((p) => p.supplier_id === entityId);
    const linkedPayments = snapshot.payments.filter((p) => p.supplier_id === entityId);
    if (linkedAccounts.length > 0) {
      blockers.push(`مرتبط بعدد (${linkedAccounts.length}) حساب رقمي.`);
    }
    if (linkedPurchases.length > 0) {
      blockers.push(`مرتبط بعدد (${linkedPurchases.length}) عملية شراء.`);
    }
    if (linkedPayments.length > 0) {
      blockers.push(`مرتبط بعدد (${linkedPayments.length}) دفعة مورد.`);
    }
  } else if (entityType === 'account') {
    const linkedSales = snapshot.sales.filter((s) => s.account_id === entityId);
    const linkedPurchases = snapshot.purchases.filter((p) => p.account_id === entityId);
    if (linkedSales.length > 0) {
      blockers.push(`مرتبط بعدد (${linkedSales.length}) عملية بيع؛ اعكس المبيعات أولاً أو أوقف الحساب.`);
    }
    if (linkedPurchases.length > 0) {
      blockers.push(`مرتبط بسجل شراء (${linkedPurchases.length}).`);
    }
  } else if (entityType === 'sale') {
    const linkedPayments = snapshot.payments.filter((p) => p.sale_id === entityId);
    const linkedInvoices = snapshot.invoices.filter((i) => i.sale_id === entityId);
    if (linkedPayments.length > 0) {
      blockers.push(
        `توجد (${linkedPayments.length}) دفعة مالية مرتبطة بهذا البيع. استخدم "عكس العملية المحاسبي" بدلاً من الحذف المباشر.`
      );
    }
    if (linkedInvoices.length > 0) {
      blockers.push(`مرتبط بفاتورة مسجلة (${linkedInvoices.length}).`);
    }
  } else if (entityType === 'purchase') {
    const linkedPayments = snapshot.payments.filter((p) => p.purchase_id === entityId);
    if (linkedPayments.length > 0) {
      blockers.push(`توجد (${linkedPayments.length}) دفعة مرتبطة بعملية الشراء هذه.`);
    }
  }

  return {
    canDelete: blockers.length === 0,
    blockers,
  };
}
