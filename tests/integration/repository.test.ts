import { describe, it, expect } from 'vitest';
import { DafterRepository } from '../../src/data/repository';
import { calculateFinancialSummary } from '../../src/domain/finance';

describe('DafterRepository — Full End-to-End Business Flow', () => {
  it('runs complete lifecycle: supplier -> encrypted account -> partial sale -> oversell block -> debt collection -> reversal -> backup/restore', async () => {
    const repo = new DafterRepository();
    await repo.init(`mojital_e2e_${Date.now()}`, { offlineOnly: true });
    repo.setVaultPassphrase('StrongOwnerVault2026!');

    // 1. Create supplier
    const supplier = await repo.createSupplier({
      platform_name: 'DigitalWholesale',
      contact_name: 'أبو عمر',
      phone: '0591234567',
    });

    // 2. Create shared account with encrypted password & linked purchase
    const secretPassword = 'MySuperSecretNetflixPwd!';
    const account = await repo.createAccount({
      platform: 'Netflix',
      product_type: '4K UHD شهري',
      supplier_id: supplier.id,
      account_kind: 'shared',
      purchase_cost: 60,
      currency: 'ILS',
      purchase_date: '2026-12-10',
      start_date: '2026-12-10',
      end_date: '2027-01-10',
      total_seats: 3,
      login_email: 'nf1@mojital.com',
      plaintext_password: secretPassword,
      create_purchase_record: true,
      paid_to_supplier: 40,
      payment_method: 'cash',
    });

    expect(account.encrypted_credentials).not.toContain(secretPassword);
    expect(await repo.revealAccountPassword(account)).toBe(secretPassword);

    // 3. Create customer (name + phone only)
    const customer = await repo.createCustomer({ name: 'يوسف محمود', phone: '0597778899' });

    // 4. Sell 2 seats with partial payment (50 of 80 ILS) + optional invoice
    const sale = await repo.createSale({
      customer_id: customer.id,
      account_id: account.id,
      source_type: 'inventory',
      service_name: 'Netflix 4K — مقعدان',
      seats_sold: 2,
      sale_price: 80,
      currency: 'ILS',
      sale_date: '2026-12-11',
      initial_paid: 50,
      payment_method: 'e_wallet',
      create_invoice: true,
    });

    // 5. Attempting to sell 2 more seats on 3-seat account must fail
    await expect(
      repo.createSale({
        customer_id: customer.id,
        account_id: account.id,
        source_type: 'inventory',
        service_name: 'Netflix 4K — تجاوز',
        seats_sold: 2,
        sale_price: 80,
        currency: 'ILS',
        sale_date: '2026-12-11',
        initial_paid: 80,
        payment_method: 'cash',
      })
    ).rejects.toThrow(/المقاعد المتاحة/);

    // 6. Hard delete of customer with linked sale must be blocked
    await expect(repo.hardDelete('customer', customer.id, customer.name)).rejects.toThrow(/سلامة البيانات/);

    // 7. Record operating expense
    await repo.createExpense({
      category: 'تسويق',
      description: 'حملة فيسبوك',
      amount: 15,
      currency: 'ILS',
      payment_method: 'cash',
    });

    // 8. Verify financial summary accuracy
    let snap = await repo.loadSnapshot();
    let summary = calculateFinancialSummary({
      sales: snap.sales,
      payments: snap.payments,
      purchases: snap.purchases,
      expenses: snap.expenses,
    });

    expect(summary.salesTotal.ILS).toBe(80);
    expect(summary.expectedProfit.ILS).toBe(40); // 80 - (60/3 * 2 = 40)
    expect(summary.realizedProfit.ILS).toBe(25); // 40 * (50/80)
    expect(summary.customerDebts.ILS).toBe(30);
    expect(summary.supplierPayables.ILS).toBe(20);
    expect(summary.expensesTotal.ILS).toBe(15);
    expect(snap.invoices).toHaveLength(1);

    // 9. Verify activity log never leaks plaintext password
    expect(JSON.stringify(snap.activityLogs)).not.toContain(secretPassword);

    // 10. Collect remaining 30 ILS debt
    await repo.recordPayment({
      direction: 'incoming',
      target_type: 'sale',
      sale_id: sale.id,
      customer_id: customer.id,
      amount: 30,
      currency: 'ILS',
      payment_method: 'bank_transfer',
    });

    snap = await repo.loadSnapshot();
    summary = calculateFinancialSummary({
      sales: snap.sales,
      payments: snap.payments,
      purchases: snap.purchases,
      expenses: snap.expenses,
    });
    expect(summary.customerDebts.ILS).toBe(0);
    expect(summary.realizedProfit.ILS).toBe(40);

    // 11. Export & restore encrypted backup
    const backupJson = await repo.exportBackupJson();
    expect(backupJson).not.toContain(secretPassword);
    const restored = await repo.importBackupJson(backupJson);
    expect(restored.counts.sales).toBe(1);

    // 12. Reverse sale with refund and confirm seats restored AND phantom cash-in eliminated
    await repo.reverseSale(sale.id, 'اختبار العكس المحاسبي', { refundCollected: true });
    snap = await repo.loadSnapshot();
    const updatedAcc = snap.accounts.find((a) => a.id === account.id)!;
    expect(updatedAcc.sold_seats).toBe(0);
    expect(updatedAcc.status).toBe('available');

    summary = calculateFinancialSummary({
      sales: snap.sales,
      payments: snap.payments,
      purchases: snap.purchases,
      expenses: snap.expenses,
    });
    // Cash in was 80, refund out was 80, supplier paid 40, expense 15 => netCashFlow = 80 - (80+40+15) = -55
    expect(summary.netCashFlow.ILS).toBe(-55);
    expect(summary.realizedProfit.ILS).toBe(0);

    // 13. Vault canary verification & passphrase rotation
    await repo.unlockVault('StrongOwnerVault2026!');
    await expect(repo.unlockVault('TypoPassphrase999')).rejects.toThrow();
    const rotatedCount = await repo.changeVaultPassphrase('StrongOwnerVault2026!', 'RotatedVaultPass2027!');
    expect(rotatedCount).toBe(1);
    snap = await repo.loadSnapshot();
    const rotatedAcc = snap.accounts.find((a) => a.id === account.id)!;
    expect(await repo.revealAccountPassword(rotatedAcc)).toBe(secretPassword);

    // 14. Overpayment guard
    const sale2 = await repo.createSale({
      customer_id: customer.id,
      account_id: account.id,
      source_type: 'inventory',
      service_name: 'Netflix 4K — اختبار تجاوز الدفع',
      seats_sold: 1,
      sale_price: 50,
      currency: 'ILS',
      sale_date: '2026-12-12',
      initial_paid: 20,
      payment_method: 'cash',
    });
    await expect(
      repo.recordPayment({
        direction: 'incoming',
        target_type: 'sale',
        sale_id: sale2.id,
        customer_id: customer.id,
        amount: 40, // remaining is only 30
        currency: 'ILS',
        payment_method: 'cash',
      })
    ).rejects.toThrow(/يتجاوز المتبقي/);
  });
});
