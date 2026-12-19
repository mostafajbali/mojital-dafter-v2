import { test, expect } from '@playwright/test';

test('Desktop RTL UI, full workflow, reload persistence, global search, and offline resilience', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  // If cloud login gate is shown after splash, enter local/offline mode for this offline E2E test
  const offlineBtn = page.getByRole('button', { name: /الدخول بالوضع المحلي/ });
  if (await offlineBtn.waitFor({ state: 'visible', timeout: 5000 }).then(() => true).catch(() => false)) {
    await offlineBtn.click();
  }

  // Verify RTL direction & Arabic brand
  expect(await page.locator('html').getAttribute('dir')).toBe('rtl');
  await expect(page.getByText('MOJITAL DAFTER')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'لوحة التحكم' })).toBeVisible();

  // Navigate to Accounts and create a shared account
  await page.getByRole('button', { name: 'الحسابات والاشتراكات' }).click();
  await page.getByRole('button', { name: 'إضافة حساب جديد' }).first().click();
  await page.getByPlaceholder('مثال: Netflix، ChatGPT').fill('Netflix');
  await page.getByPlaceholder('مثال: 4K UHD شهري').fill('4K UHD');
  await page.locator('#add-account-form input[type="number"]').nth(1).fill('60');
  await page.getByRole('button', { name: 'حفظ الحساب' }).click();
  await expect(page.getByText('Netflix')).toBeVisible();

  // Sell from account with quick customer creation & partial payment
  await page.getByRole('button', { name: 'بيع', exact: true }).first().click();
  await page.getByPlaceholder('الاسم').fill('أحمد التميمي');
  await page.getByPlaceholder('059xxxxxxx').fill('0591234567');
  await page.locator('#create-sale-form input[type="number"]').nth(1).fill('90');
  await page.locator('#create-sale-form input[type="number"]').nth(2).fill('50');
  await page.getByRole('button', { name: 'حفظ عملية البيع' }).click();
  await expect(page.getByRole('table').getByText('أحمد التميمي')).toBeVisible();

  // Go offline, create a customer offline, verify offline indicator, reload online, confirm persistence
  await context.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await expect(page.getByText(/غير متصل/)).toBeVisible();

  await page.getByRole('button', { name: 'سجل العملاء' }).click();
  await page.getByRole('button', { name: 'إضافة عميل' }).first().click();
  await page.getByPlaceholder('الاسم الكامل').fill('سعيد أوفلاين');
  await page.getByPlaceholder('059xxxxxxx').fill('0598881122');
  await page.getByRole('button', { name: 'حفظ العميل' }).click();
  await expect(page.getByText('سعيد أوفلاين')).toBeVisible();

  await context.setOffline(false);
  await page.reload();
  const offlineBtn2 = page.getByRole('button', { name: /الدخول بالوضع المحلي/ });
  if (await offlineBtn2.waitFor({ state: 'visible', timeout: 5000 }).then(() => true).catch(() => false)) {
    await offlineBtn2.click();
  }
  await page.getByRole('button', { name: 'سجل العملاء' }).click();
  await expect(page.getByText('أحمد التميمي')).toBeVisible();
  await expect(page.getByText('سعيد أوفلاين')).toBeVisible();

  // Verify Theme Switcher toggles between obsidian-gold and ledger-light
  expect(await page.locator('html').getAttribute('data-theme')).toBe('obsidian-gold');
  await page.getByRole('button', { name: 'تغيير مظهر وألوان المتصفح' }).click();
  expect(await page.locator('html').getAttribute('data-theme')).toBe('ledger-light');
  await page.getByRole('button', { name: 'تغيير مظهر وألوان المتصفح' }).click();
  expect(await page.locator('html').getAttribute('data-theme')).toBe('obsidian-gold');

  // Verify Unified Global Search
  const search = page.getByPlaceholder(/بحث شامل/);
  await search.fill('التميمي');
  await expect(page.getByRole('listbox')).toContainText('أحمد التميمي');
});

test('Mobile (375x812) RTL layout: no horizontal overflow, sidebar opens & closes cleanly', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  const offlineBtnM = page.getByRole('button', { name: /الدخول بالوضع المحلي/ });
  if (await offlineBtnM.waitFor({ state: 'visible', timeout: 5000 }).then(() => true).catch(() => false)) {
    await offlineBtnM.click();
  }

  // Zero horizontal overflow
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(2);

  // Open mobile sidebar & close via close button (verifies no mobile drawer trap)
  await page.getByRole('button', { name: 'فتح القائمة' }).click();
  await expect(page.getByRole('button', { name: 'إغلاق القائمة' })).toBeVisible();
  await page.getByRole('button', { name: 'إغلاق القائمة' }).click();

  // Verify unified search input is comfortably wide on mobile (>= 250px)
  const searchBoxWidth = await page.getByPlaceholder(/بحث شامل/).evaluate((el) => el.getBoundingClientRect().width);
  expect(searchBoxWidth).toBeGreaterThan(250);
});
