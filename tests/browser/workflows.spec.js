const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const fs = require('node:fs');

async function login(page) {
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill('owner@demo.example');
  await page.getByLabel('Password', { exact: true }).fill('Demo-Only-2026!');
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await expect(page).not.toHaveURL(/login/);
}

test('login recovers from an unavailable API and keeps the hero text readable', async ({ page }) => {
  let checks = 0;
  await page.route('**/api/health', route => ++checks === 1
    ? route.abort('failed')
    : route.fulfill({ status: 200, json: { ok: true } }));
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Bill smarter. Grow faster.' })).toHaveCSS('color', 'rgb(248, 250, 252)');
  await expect(page.getByText('Manage plans, automate invoices, and collect payments with confidence.', { exact: false })).toHaveCSS('color', 'rgb(219, 234, 254)');
  await expect(page.getByText(/Could not reach the service/)).toBeVisible();
  await page.getByRole('button', { name: 'Retry connection' }).click();
  await expect(page.getByText('Service online', { exact: true })).toBeVisible();
  expect(checks).toBeGreaterThanOrEqual(2);
});

test('staff hotspot navigation is separate from the public captive portal', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: 'Hotspot', exact: true }).click();
  await expect(page).toHaveURL(/\/network\/hotspot$/);
  await expect(page.getByRole('heading', { name: 'Configure Hotspot Plan' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Configure Hotspot Plan' })).toBeVisible();

  const seenSites = [];
  await page.route(url => url.pathname === '/api/public/hotspot/demo/portal', route => {
    const query = new URL(route.request().url()).searchParams;
    seenSites.push({ routerId: query.get('routerId'), hotspotServer: query.get('hotspotServer') });
    return route.fulfill({ json: {
      tenant: { name: 'Demo public Wi-Fi' }, plans: [], checkoutEnabled: false, voucherEnabled: false,
    } });
  });
  await page.goto('/hotspot/demo');
  await expect(page.getByRole('heading', { name: 'Demo public Wi-Fi' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Configure Hotspot Plan' })).toHaveCount(0);
  expect(seenSites.at(-1)).toEqual({ routerId: '', hotspotServer: '' });
  await expect(page.getByRole('tab', { name: 'Buy with M-Pesa' })).toBeDisabled();
  await expect(page.getByRole('tab', { name: 'Redeem Voucher' })).toBeDisabled();
  const routerId = '111111111111111111111111';
  await page.goto(`/hotspot/demo?router=${routerId}&site=demo-site`);
  await expect(page.getByRole('heading', { name: 'Demo public Wi-Fi' })).toBeVisible();
  expect(seenSites.at(-1)).toEqual({ routerId, hotspotServer: 'demo-site' });
  await expect(page.getByRole('tab', { name: 'Buy with M-Pesa' })).toBeDisabled();
  await expect(page.getByRole('tab', { name: 'Redeem Voucher' })).toBeDisabled();
});
test('portal enrollment explains verification and requires a six-digit code', async ({ page }) => {
  await page.goto('/login?mode=customer');
  await page.getByRole('link', { name: 'Set up or reset your PIN' }).click();
  await expect(page).toHaveURL(/\/portal\/setup$/);
  // The previous customer login page has identically named fields. Wait for
  // the actual destination form rather than filling the old lazy route.
  await expect(page.getByRole('heading',{name:'Set up your portal PIN',exact:true})).toBeVisible();
  await expect(page.locator('input[name="workspaceName"]')).toBeEnabled();
  const workspace=page.locator('input[name="workspaceName"]');
  await workspace.fill('Unknown Fiber');
  await expect(workspace).toHaveValue('Unknown Fiber');
  await page.locator('input[name="billingAccount"]').fill('UNKNOWN');
  await expect(page.getByLabel('ISP workspace')).toHaveValue('Unknown Fiber');
  await expect(page.locator('input[name="billingAccount"]')).toHaveValue('UNKNOWN');
  const submitted = page.waitForResponse(response=>response.url().endsWith('/portal-api/auth/challenge') && response.request().method()==='POST');
  await page.getByRole('button', { name: 'Send verification code' }).click();
  const response=await submitted;
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({ok:true,challengeId:expect.stringMatching(/^[a-f0-9]{48}$/)});
  await expect(page.getByLabel('Verification code')).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('status')).toContainText('If this account');
});

for (const width of [360, 768, 1024, 1440, 1920]) {
  test(`customer, billing, and settings layouts at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await login(page);
    fs.mkdirSync('artifacts/ui', { recursive: true });
    for (const route of ['/customers', '/plans', '/payments', '/payment-settings', '/finance-recovery', '/settings']) {
      await page.goto(route);
      await expect(page.locator('h1, h2').first()).toBeVisible();
      await page.waitForTimeout(400);
      if (route === '/payments') await expect(page.getByRole('heading', { name: 'Billing workspace' })).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
      expect(overflow, `${route} must fit the viewport`).toBe(false);
      const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
      expect(result.violations.filter(v => ['critical', 'serious'].includes(v.impact)).map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) })), `${route} accessibility`).toEqual([]);
      await page.screenshot({ path: `artifacts/ui/${route.slice(1)}-${width}.png`, fullPage: true });
      if (route === '/payments') {
        for (const tab of ['Invoices', 'Finance', 'Reconciliation']) {
          await page.getByRole('button', { name: tab, exact: true }).click();
          await page.waitForTimeout(350);
          const audit = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
          expect(audit.violations.filter(v => ['serious', 'critical'].includes(v.impact)).map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) })), `${tab} accessibility`).toEqual([]);
          expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), `${tab} overflow`).toBe(false);
          await page.screenshot({ path: `artifacts/ui/billing-${tab.toLowerCase()}-${width}.png`, fullPage: true });
        }
      }
    }
  });
}

test('a plan can be created with labeled, compact controls', async ({ page }) => {
  await login(page); await page.goto('/plans');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByLabel('Plan Name').fill('Browser Verified Plan');
  await page.getByLabel('Price (KES)').fill('1800');
  await page.getByLabel('Duration (e.g. 30 days)').fill('30 days');
  await page.getByLabel('Speed (Mbps)').fill('10');
  await page.getByLabel('Rate Limit (e.g., 10M/10M)').fill('10M/10M');
  await page.getByRole('button', { name: 'Add Plan', exact: true }).click();
  await expect(page.getByText('Browser Verified Plan', { exact: true })).toBeVisible();
});

test('invoice settlement and adjustment use an accessible dialog with stable keyboard focus', async ({ page }) => {
  await login(page); await page.goto('/payments');
  await page.getByRole('button', { name: 'Invoices', exact: true }).click();
  await page.getByRole('button', { name: 'Settle', exact: true }).first().click();
  await expect(page.getByRole('button', { name: 'Settle', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Payments', exact: true }).click();
  await page.getByRole('button', { name: 'Refund', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Record payment adjustment' });
  await expect(dialog).toBeVisible();
  await page.getByLabel('Adjustment reason').fill('Provider refund independently confirmed');
  await expect(page.getByLabel('Adjustment reason')).toBeFocused();
  const audit = await new AxeBuilder({ page }).include('[role="dialog"]').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(audit.violations).toEqual([]);
  await page.getByRole('button', { name: 'Record adjustment', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByText('Refunded', { exact: true }).first()).toBeVisible();
});

test('provider receipt import preserves a discrepancy and its investigation', async ({ page }) => {
  await login(page); await page.goto('/finance-recovery');
  await page.getByText('Import a statement', { exact: true }).click();
  await page.getByLabel('Period start (UTC)').fill('2026-09-01');
  await page.getByLabel('Period end (UTC, exclusive)').fill('2026-10-01');
  await page.getByLabel('Receipt rows').fill('BROWSER-RECEIPT, 2500, KES, 2026-09-02T09:00:00Z');
  await page.getByRole('button', { name: 'Import and compare' }).click();
  await expect(page.getByText('missing payment', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Record investigation' }).click();
  await page.getByLabel('Investigation outcome').fill('Provider export issue logged for correction');
  await page.getByRole('button', { name: 'Save investigation' }).click();
  await expect(page.getByRole('cell', { name: 'Provider export issue logged for correction' })).toBeVisible();
});

test('dedicated login pages preserve legacy links without public realm buttons', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'ISP Workspace', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Platform Admin', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Customer Portal', exact: true })).toHaveCount(0);
  await page.goto('/login?mode=platform');
  await expect(page).toHaveURL(/\/platform\/login$/);
  await expect(page.getByRole('button', { name: 'Sign In To Platform' })).toBeVisible();
  await page.goto('/platform/overview');
  await expect(page).toHaveURL(/\/platform\/login$/);
  await page.goto('/login?mode=customer');
  await expect(page).toHaveURL(/\/portal\/login$/);
  await expect(page.getByRole('button', { name: 'Open Customer Portal' })).toBeVisible();
  await page.goto('/portal');
  await expect(page).toHaveURL(/\/portal\/login$/);
});

test('tenant dashboard shares the customer portal without switching active realms', async ({ page }) => {
  await login(page);
  const portal = page.getByRole('region', { name: 'Customer portal' });
  await expect(portal).toBeVisible();
  await expect(portal.getByRole('link', { name: /\/portal\/login/ })).toHaveAttribute('href', /\/portal\/login$/);
  await expect(portal.getByRole('button', { name: 'Copy portal link' })).toBeVisible();
  await page.goto('/portal/login');
  await expect(page.getByText(/already signed in to another workspace/i)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open Customer Portal' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Return to your workspace' }).click();
  await expect(portal).toBeVisible();
});
