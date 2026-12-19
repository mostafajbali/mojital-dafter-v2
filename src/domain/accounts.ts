import type { AccountStatus, DigitalAccount } from './types';

export const ACCOUNT_STATUS_LABELS: Record<AccountStatus, string> = {
  available: 'متاح',
  reserved: 'محجوز',
  partially_sold: 'متبقٍ به مقاعد',
  sold_out: 'مباع بالكامل',
  expired: 'منتهي',
  suspended: 'موقوف / غير صالح',
};

export function getRemainingSeats(account: DigitalAccount): number {
  return Math.max(0, account.total_seats - account.sold_seats);
}

export function deriveAccountStatus(
  account: DigitalAccount,
  todayIso: string = new Date().toISOString().slice(0, 10)
): AccountStatus {
  if (account.status === 'suspended') return 'suspended';
  if (account.end_date && account.end_date < todayIso) return 'expired';
  if (account.sold_seats >= account.total_seats) return 'sold_out';
  if (account.sold_seats > 0) return 'partially_sold';
  if (account.status === 'reserved') return 'reserved';
  return 'available';
}

export function allocateSeats(
  account: DigitalAccount,
  seatsToSell: number,
  todayIso: string = new Date().toISOString().slice(0, 10)
): DigitalAccount {
  if (!Number.isInteger(seatsToSell) || seatsToSell < 1) {
    throw new Error('عدد المقاعد يجب أن يكون رقماً صحيحاً أكبر من صفر.');
  }
  if (account.status === 'expired' || account.status === 'suspended') {
    throw new Error('لا يمكن البيع من حساب منتهٍ أو موقوف.');
  }
  if (account.end_date && account.end_date < todayIso) {
    throw new Error('انتهت صلاحية هذا الحساب ولا يمكن البيع منه.');
  }

  const remaining = getRemainingSeats(account);
  if (seatsToSell > remaining) {
    throw new Error(
      `لا يمكن بيع ${seatsToSell} مقاعد؛ عدد المقاعد المتاحة حالياً هو ${remaining} فقط.`
    );
  }

  const nextSold = account.sold_seats + seatsToSell;
  const nextStatus: AccountStatus =
    nextSold >= account.total_seats ? 'sold_out' : 'partially_sold';

  return {
    ...account,
    sold_seats: nextSold,
    status: nextStatus,
    version: account.version + 1,
    updated_at: new Date().toISOString(),
  };
}

export function releaseSeats(
  account: DigitalAccount,
  seatsToRelease: number,
  todayIso: string = new Date().toISOString().slice(0, 10)
): DigitalAccount {
  const nextSold = Math.max(0, account.sold_seats - Math.max(0, seatsToRelease));
  const draft: DigitalAccount = {
    ...account,
    sold_seats: nextSold,
    status: account.status === 'sold_out' || account.status === 'partially_sold'
      ? 'available'
      : account.status,
  };
  return {
    ...draft,
    status: deriveAccountStatus(draft, todayIso),
    version: account.version + 1,
    updated_at: new Date().toISOString(),
  };
}

export function computeSeatCostBasis(account: DigitalAccount, seats: number): number {
  if (account.total_seats <= 0) return 0;
  return Math.round(((account.purchase_cost / account.total_seats) * seats + Number.EPSILON) * 100) / 100;
}
