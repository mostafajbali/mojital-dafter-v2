import { describe, it, expect } from 'vitest';
import { encryptSecret, decryptSecret, createVaultCanary, verifyVaultCanary } from '../../src/domain/crypto';
import { escapeCsvCell, buildCsv, validateBackupEnvelope } from '../../src/domain/csv';
import { generateNotifications } from '../../src/domain/alerts';
import { findDuplicateCustomers, normalizePhone } from '../../src/domain/customers';
import { checkDeleteIntegrity } from '../../src/domain/integrity';
import { globalSearch } from '../../src/domain/search';
import type { StoreSnapshot } from '../../src/domain/types';

const emptySnapshot = (): StoreSnapshot => ({
  suppliers: [],
  customers: [],
  accounts: [],
  accountHistory: [],
  purchases: [],
  sales: [],
  payments: [],
  expenses: [],
  invoices: [],
  notifications: [],
  activityLogs: [],
});

describe('Security, Encryption, CSV, Alerts, Duplicate Detection & Integrity', () => {
  it('encrypts and decrypts digital account credentials with AES-GCM', async () => {
    const secret = 'P@ssw0rd-Super-Secret-99!';
    const passphrase = 'OwnerVaultPassphrase2026!';
    const encrypted = await encryptSecret(secret, passphrase);

    expect(encrypted).not.toContain(secret);
    const decrypted = await decryptSecret(encrypted, passphrase);
    expect(decrypted).toBe(secret);

    await expect(decryptSecret(encrypted, 'WrongPassphrase')).rejects.toThrow();
  });

  it('protects CSV export against Formula Injection (=, +, -, @, tab)', () => {
    expect(escapeCsvCell('=CMD()')).toBe(`"'=CMD()"`);
    expect(escapeCsvCell('+1234')).toBe(`"'+1234"`);
    expect(escapeCsvCell('-100')).toBe(`"'-100"`);
    expect(escapeCsvCell('@SUM(A1:A2)')).toBe(`"'@SUM(A1:A2)"`);
    const csv = buildCsv(['الاسم', 'القيمة'], [['=HYPERLINK("http://evil")', '50']]);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
  });

  it('generates deduplicated 7d, 3d, 1d, expired, and debt alerts', () => {
    const snap = emptySnapshot();
    snap.accounts.push(
      {
        id: 'a7',
        platform: 'Netflix',
        product_type: '4K',
        supplier_id: null,
        account_kind: 'shared',
        status: 'partially_sold',
        purchase_cost: 50,
        currency: 'ILS',
        fx_rate_to_ils: null,
        purchase_date: '2026-11-17',
        start_date: '2026-11-17',
        end_date: '2026-12-24', // +7 days from 2026-12-17
        total_seats: 4,
        sold_seats: 2,
        login_email: 'a7@example.com',
        encrypted_credentials: '',
        delivery_details: '',
        notes: '',
        follow_up_log: [],
        version: 1,
        created_at: '2026-11-17T00:00:00Z',
        updated_at: '2026-11-17T00:00:00Z',
      },
      {
        id: 'a1',
        platform: 'Spotify',
        product_type: 'Family',
        supplier_id: null,
        account_kind: 'shared',
        status: 'sold_out',
        purchase_cost: 30,
        currency: 'ILS',
        fx_rate_to_ils: null,
        purchase_date: '2026-11-17',
        start_date: '2026-11-17',
        end_date: '2026-12-18', // +1 day
        total_seats: 5,
        sold_seats: 5,
        login_email: 'a1@example.com',
        encrypted_credentials: '',
        delivery_details: '',
        notes: '',
        follow_up_log: [],
        version: 1,
        created_at: '2026-11-17T00:00:00Z',
        updated_at: '2026-11-17T00:00:00Z',
      }
    );

    const first = generateNotifications(snap, '2026-12-17');
    expect(first.some((n) => n.kind === 'expiry_7d' && n.entity_id === 'a7')).toBe(true);
    expect(first.some((n) => n.kind === 'expiry_1d' && n.entity_id === 'a1')).toBe(true);

    // Re-running with existing notifications does not duplicate
    snap.notifications = first;
    const second = generateNotifications(snap, '2026-12-17');
    expect(second.length).toBe(first.length);
  });

  it('detects duplicate customers by normalized phone or name', () => {
    expect(normalizePhone('+972 59-123 4567')).toBe('972591234567');
    const existing = [
      {
        id: 'c1',
        name: 'أحمد خليل',
        phone: '059-123-4567',
        normalized_phone: '0591234567',
        notes: '',
        communication_log: [],
        after_sales_log: [],
        version: 1,
        created_at: '',
        updated_at: '',
      },
    ];
    expect(findDuplicateCustomers(existing, 'أحمد', '059 123 4567')).toHaveLength(1);
    expect(findDuplicateCustomers(existing, 'أحمد خليل', '0599999999')).toHaveLength(1);
  });

  it('blocks hard delete when financial or linked records depend on entity', () => {
    const snap = emptySnapshot();
    snap.customers.push({
      id: 'c1',
      name: 'خالد',
      phone: '0590000000',
      normalized_phone: '0590000000',
      notes: '',
      communication_log: [],
      after_sales_log: [],
      version: 1,
      created_at: '',
      updated_at: '',
    });
    snap.sales.push({
      id: 's1',
      customer_id: 'c1',
      account_id: null,
      source_type: 'inventory',
      service_name: 'Canva Pro',
      seats_sold: 1,
      sale_price: 50,
      cost_basis: 20,
      currency: 'ILS',
      fx_rate_to_ils: null,
      sale_date: '2026-12-10',
      delivery_details: '',
      status: 'active',
      reversed_reason: '',
      notes: '',
      version: 1,
      created_at: '',
      updated_at: '',
    });

    const check = checkDeleteIntegrity('customer', 'c1', snap);
    expect(check.canDelete).toBe(false);
    expect(check.blockers.length).toBeGreaterThan(0);
  });

  it('performs unified search across multiple entity types', () => {
    const snap = emptySnapshot();
    snap.customers.push({
      id: 'c1',
      name: 'محمد سالم',
      phone: '0598887766',
      normalized_phone: '0598887766',
      notes: '',
      communication_log: [],
      after_sales_log: [],
      version: 1,
      created_at: '',
      updated_at: '',
    });
    snap.accounts.push({
      id: 'a1',
      platform: 'Netflix',
      product_type: 'Premium 4K',
      supplier_id: null,
      account_kind: 'shared',
      status: 'available',
      purchase_cost: 40,
      currency: 'ILS',
      fx_rate_to_ils: null,
      purchase_date: '2026-12-01',
      start_date: null,
      end_date: null,
      total_seats: 4,
      sold_seats: 0,
      login_email: 'netflix@mojital.com',
      encrypted_credentials: '',
      delivery_details: '',
      notes: '',
      follow_up_log: [],
      version: 1,
      created_at: '',
      updated_at: '',
    });

    expect(globalSearch(snap, 'سالم').some((r) => r.entityType === 'customer')).toBe(true);
    expect(globalSearch(snap, 'Netflix').some((r) => r.entityType === 'account')).toBe(true);
  });

  it('matches Arabic subscription synonyms (e.g. كلود -> Claude) and returns customer phone & profile link', () => {
    const snap = emptySnapshot();
    snap.customers.push({
      id: 'c-claude',
      name: 'أحمد العلي',
      phone: '+972 59-555-1234',
      normalized_phone: '972595551234',
      notes: '',
      communication_log: [],
      after_sales_log: [],
      version: 1,
      created_at: '',
      updated_at: '',
    });
    snap.sales.push({
      id: 's-claude',
      customer_id: 'c-claude',
      account_id: null,
      source_type: 'inventory',
      service_name: 'Claude Pro — شهري',
      seats_sold: 1,
      sale_price: 80,
      cost_basis: 50,
      currency: 'ILS',
      fx_rate_to_ils: null,
      sale_date: '2026-12-20',
      delivery_details: '',
      status: 'active',
      reversed_reason: '',
      notes: '',
      version: 1,
      created_at: '',
      updated_at: '',
    });
    snap.payments.push({
      id: 'p-claude',
      direction: 'incoming',
      target_type: 'sale',
      sale_id: 's-claude',
      purchase_id: null,
      customer_id: 'c-claude',
      supplier_id: null,
      amount: 50,
      currency: 'ILS',
      fx_rate_to_ils: null,
      payment_method: 'bank_transfer',
      payment_date: '2026-12-20',
      idempotency_key: 'idem-p-claude',
      notes: '',
      version: 1,
      created_at: '',
      updated_at: '',
    });

    const results = globalSearch(snap, 'كلود');
    const saleHit = results.find((r) => r.entityType === 'sale' && r.id === 's-claude');
    expect(saleHit).toBeDefined();
    expect(saleHit?.customerId).toBe('c-claude');
    expect(saleHit?.customerPhone).toBe('+972 59-555-1234');
    expect(saleHit?.title).toContain('أحمد العلي');
    expect(saleHit?.subtitle).toContain('50.00');
    expect(saleHit?.subtitle).toContain('30.00');
  });

  it('rejects plaintext credentials in decryptSecret and verifies vault canary', async () => {
    await expect(decryptSecret('plain-unencrypted-pwd', 'Pass1234!')).rejects.toThrow();
    const canary = await createVaultCanary('OwnerSecret2026!');
    expect(await verifyVaultCanary(canary, 'OwnerSecret2026!')).toBe(true);
    expect(await verifyVaultCanary(canary, 'WrongTypo2026!')).toBe(false);
  });

  it('neutralizes leading-space and newline CSV formula injection and validates backup schema', () => {
    expect(escapeCsvCell('  =1+1')).toBe(`"'  =1+1"`);
    expect(escapeCsvCell('\n+CMD()')).toBe(`"'\n+CMD()"`);
    expect(() => validateBackupEnvelope({ app: 'MOJITAL_DAFTER', schema_version: 99, data: {} })).toThrow();
    expect(() =>
      validateBackupEnvelope({
        app: 'MOJITAL_DAFTER',
        schema_version: 1,
        data: {
          suppliers: [],
          customers: [],
          accounts: [{ id: 'a1', currency: 'EUR' }],
          accountHistory: [],
          purchases: [],
          sales: [],
          payments: [],
          expenses: [],
          invoices: [],
          notifications: [],
          activityLogs: [],
        },
      })
    ).toThrow(/عملة غير مدعومة/);
  });
});
