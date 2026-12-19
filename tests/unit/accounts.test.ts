import { describe, it, expect } from 'vitest';
import {
  allocateSeats,
  releaseSeats,
  deriveAccountStatus,
  getRemainingSeats,
} from '../../src/domain/accounts';
import type { DigitalAccount } from '../../src/domain/types';

const makeAccount = (overrides: Partial<DigitalAccount> = {}): DigitalAccount => ({
  id: 'acc-1',
  platform: 'Netflix',
  product_type: '4K UHD',
  supplier_id: 'sup-1',
  account_kind: 'shared',
  status: 'available',
  purchase_cost: 60,
  currency: 'ILS',
  fx_rate_to_ils: null,
  purchase_date: '2026-12-01',
  start_date: '2026-12-01',
  end_date: '2027-01-01',
  total_seats: 5,
  sold_seats: 0,
  login_email: 'acc@example.com',
  encrypted_credentials: '',
  delivery_details: '',
  notes: '',
  follow_up_log: [],
  version: 1,
  created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-01T10:00:00Z',
  ...overrides,
});

describe('Digital Accounts & Seat Lifecycle', () => {
  it('allocates seats on shared account and transitions status automatically', () => {
    const acc = makeAccount({ total_seats: 5, sold_seats: 0 });
    const afterTwo = allocateSeats(acc, 2);
    expect(afterTwo.sold_seats).toBe(2);
    expect(getRemainingSeats(afterTwo)).toBe(3);
    expect(afterTwo.status).toBe('partially_sold');

    const afterFive = allocateSeats(afterTwo, 3);
    expect(afterFive.sold_seats).toBe(5);
    expect(getRemainingSeats(afterFive)).toBe(0);
    expect(afterFive.status).toBe('sold_out');
  });

  it('prevents overselling beyond available seats', () => {
    const acc = makeAccount({ total_seats: 2, sold_seats: 1, status: 'partially_sold' });
    expect(() => allocateSeats(acc, 2)).toThrow(/المقاعد المتاحة/);
  });

  it('prevents selling from expired or suspended accounts', () => {
    const expired = makeAccount({ status: 'expired' });
    const suspended = makeAccount({ status: 'suspended' });
    expect(() => allocateSeats(expired, 1)).toThrow();
    expect(() => allocateSeats(suspended, 1)).toThrow();
  });

  it('handles personal account as single seat sold out immediately', () => {
    const personal = makeAccount({ account_kind: 'personal', total_seats: 1, sold_seats: 0 });
    const sold = allocateSeats(personal, 1);
    expect(sold.sold_seats).toBe(1);
    expect(sold.status).toBe('sold_out');
    expect(() => allocateSeats(sold, 1)).toThrow();
  });

  it('releases seats on sale reversal and restores status', () => {
    const soldOut = makeAccount({ total_seats: 4, sold_seats: 4, status: 'sold_out' });
    const restored = releaseSeats(soldOut, 2);
    expect(restored.sold_seats).toBe(2);
    expect(restored.status).toBe('partially_sold');

    const fullyAvailable = releaseSeats(restored, 2);
    expect(fullyAvailable.sold_seats).toBe(0);
    expect(fullyAvailable.status).toBe('available');
  });

  it('marks account expired when end_date is in the past', () => {
    const acc = makeAccount({ end_date: '2026-12-01' });
    expect(deriveAccountStatus(acc, '2026-12-17')).toBe('expired');
  });
});
