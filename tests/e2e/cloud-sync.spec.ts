import { test, expect } from '@playwright/test';

test('Bidirectional Phone <-> Laptop automatic sync, zero data loss, session restore, and AES-GCM Vault recovery', async ({
  browser,
}) => {
  // Context A = Mobile Phone (390x844), Context B = Laptop (1280x800)
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const laptopCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const phone = await phoneCtx.newPage();
  const laptop = await laptopCtx.newPage();

  const tag = Date.now().toString().slice(-5);
  const phoneCustomer = `عميل من الجوال ${tag}`;
  const laptopCustomer = `عميل من اللابتوب ${tag}`;
  const vaultPass = 'TwoBrowserVault#2026!';
  const secretPwd = `CloudSecret!${tag}`;

  // 1. Phone signs in on Login Gate & verifies session restore on reload
  await phone.goto('/');
  await phone.locator('#login-email').fill('owner@mojital.test');
  await phone.locator('#login-password').fill('TestOwner#2026!Safe');
  await phone.getByRole('button', { name: 'تسجيل الدخول إلى لوحة التحكم' }).click();
  await expect(phone.getByRole('heading', { name: 'لوحة التحكم' })).toBeVisible({ timeout: 15_000 });

  await phone.reload();
  await expect(phone.getByRole('heading', { name: 'لوحة التحكم' })).toBeVisible({ timeout: 15_000 });

  // Phone unlocks Vault via mobile drawer -> Settings
  await phone.getByRole('button', { name: 'فتح القائمة' }).click();
  await phone.getByRole('button', { name: 'الأمان والنشاط والنسخ' }).click();
  await phone.getByPlaceholder(/عبارة مرور الخزينة/).fill(vaultPass);
  await phone.getByRole('button', { name: 'فتح الخزينة' }).click();
  await expect(phone.getByRole('button', { name: 'قفل' })).toBeVisible();

  // Phone adds a customer + encrypted account (NO manual sync click!)
  await phone.getByRole('button', { name: 'فتح القائمة' }).click();
  await phone.getByRole('button', { name: 'سجل العملاء' }).click();
  await phone.getByRole('button', { name: 'إضافة عميل' }).first().click();
  await phone.getByPlaceholder('الاسم الكامل').fill(phoneCustomer);
  await phone.getByPlaceholder('059xxxxxxx').fill(`05971${tag}`);
  await phone.getByRole('button', { name: 'حفظ العميل' }).click();
  await expect(phone.getByRole('table').getByText(phoneCustomer)).toBeVisible();

  await phone.getByRole('button', { name: 'الحسابات', exact: true }).click();
  await phone.getByRole('button', { name: 'إضافة حساب جديد' }).first().click();
  await phone.getByPlaceholder('مثال: Netflix، ChatGPT').fill(`PhoneAcc-${tag}`);
  await phone.getByPlaceholder('مثال: 4K UHD شهري').fill('Pro');
  await phone.locator('#add-account-form input[type="number"]').nth(1).fill('55');
  await phone.locator('#add-account-form input[type="password"]').fill(secretPwd);
  await phone.getByRole('button', { name: 'حفظ الحساب' }).click();
  await expect(phone.getByText(`PhoneAcc-${tag}`)).toBeVisible();

  // Wait briefly for automatic background push
  await phone.waitForTimeout(2500);

  // 2. Laptop logs in — must AUTOMATICALLY receive Phone's customer & encrypted account (NO manual sync button!)
  await laptop.goto('/');
  await laptop.locator('#login-email').fill('owner@mojital.test');
  await laptop.locator('#login-password').fill('TestOwner#2026!Safe');
  await laptop.getByRole('button', { name: 'تسجيل الدخول إلى لوحة التحكم' }).click();
  await expect(laptop.getByRole('heading', { name: 'لوحة التحكم' })).toBeVisible({ timeout: 15_000 });

  await laptop.getByRole('button', { name: 'سجل العملاء' }).click();
  await expect(laptop.getByRole('table').getByText(phoneCustomer)).toBeVisible({ timeout: 15_000 });

  // Laptop unlocks Vault & decrypts the account added from Phone
  await laptop.getByRole('button', { name: 'الأمان والنشاط والنسخ' }).click();
  await laptop.getByPlaceholder(/عبارة مرور الخزينة/).fill(vaultPass);
  await laptop.getByRole('button', { name: 'فتح الخزينة' }).click();

  await laptop.getByRole('button', { name: 'الحسابات والاشتراكات' }).click();
  const rowLaptop = laptop.locator('tr', { hasText: `PhoneAcc-${tag}` });
  await expect(rowLaptop).toBeVisible({ timeout: 15_000 });
  await rowLaptop.getByRole('button', { name: 'التفاصيل' }).click();
  await laptop.getByRole('button', { name: 'إظهار' }).click();
  await expect(laptop.getByText(secretPwd)).toBeVisible({ timeout: 10_000 });
  await laptop.getByRole('button', { name: 'إغلاق' }).click();

  // 3. Laptop adds a NEW customer -> Phone (already open!) must AUTOMATICALLY receive it via Realtime without losing Phone's customer!
  await laptop.getByRole('button', { name: 'سجل العملاء' }).click();
  await laptop.getByRole('button', { name: 'إضافة عميل' }).first().click();
  await laptop.getByPlaceholder('الاسم الكامل').fill(laptopCustomer);
  await laptop.getByPlaceholder('059xxxxxxx').fill(`05972${tag}`);
  await laptop.getByRole('button', { name: 'حفظ العميل' }).click();
  await expect(laptop.getByRole('table').getByText(laptopCustomer)).toBeVisible();

  // Switch Phone back to Customers list — BOTH customers must appear automatically!
  await phone.getByRole('button', { name: 'فتح القائمة' }).click();
  await phone.getByRole('button', { name: 'سجل العملاء' }).click();
  await expect(phone.getByRole('table').getByText(phoneCustomer)).toBeVisible({ timeout: 15_000 });
  await expect(phone.getByRole('table').getByText(laptopCustomer)).toBeVisible({ timeout: 15_000 });

  // 4. Reload BOTH devices — zero data loss on either device!
  await Promise.all([phone.reload(), laptop.reload()]);
  await laptop.getByRole('button', { name: 'سجل العملاء' }).click();
  await expect(laptop.getByRole('table').getByText(phoneCustomer)).toBeVisible({ timeout: 15_000 });
  await expect(laptop.getByRole('table').getByText(laptopCustomer)).toBeVisible({ timeout: 15_000 });

  await phoneCtx.close();
  await laptopCtx.close();
});
