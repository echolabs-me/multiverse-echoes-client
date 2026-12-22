/**
 * Billing banner end-to-end tests.
 *
 * Drives the BillingBanner component through the three variants a phase
 * selects (renewal_pending / renewal_imminent / grace_period) and the
 * three states it draws nothing for (the phases active and lapsed, and no
 * phase). Its fourth variant, payment_failed, comes from a `PaymentFailed`
 * WebSocket event, not from the fetch these specs mock, and is not driven
 * here. The banner reads
 * from `useBillingHealth` which seeds from `GET /me/billing-health` on
 * AppLayout mount. Variant selection logic lives in
 * `client/src/components/BillingBanner.tsx`.
 *
 * Lane C Commit 7d. Reference: ME-MIS-001 §5.4.7.3, ME-UXF-001 §14.5.
 */

import { test, expect, type Page } from './fixtures';
import { setupMockApi, authenticateUser, trackAnswers } from './helpers';

/** Open the app shell, where `AppLayout` mounts the banner and fetches
 *  `GET /me/billing-health`, and wait until the app has drawn what that
 *  fetch answered. `main.tsx` mounts the app in `StrictMode`, so under the
 *  dev server the effect runs twice and the first fetch's answer is thrown
 *  away: the helper therefore waits for every billing-health fetch the page
 *  makes, not the first. It records each one as it starts, waits for the
 *  first answer and then for the network to go quiet (so the second has
 *  started too), and awaits each response's body. Then the page runs a
 *  task (the app's `fetch` and JSON parse settle and the banner store is
 *  set) and two animation frames (React commits the update before the next
 *  frame paints). A "no banner" assertion then reads the drawn state, not
 *  the state before the kept answer. `/` is the language page (no
 *  `locale_selected` in storage), which mounts no `AppLayout`, so neither
 *  the banner nor the fetch is there. */
async function gotoAppShell(page: Page) {
  const billing = trackAnswers(page, (url) =>
    url.endsWith('/me/billing-health'),
  );
  const first = page.waitForResponse((resp) =>
    resp.url().endsWith('/me/billing-health'),
  );
  await page.goto('/dashboard');
  await first;
  await page.waitForLoadState('networkidle');
  await billing.drain();
}

const USER_ID = '00000000-0000-0000-0000-000000000001';

function billingHealthFixture(opts: {
  phase: string | null;
  in_grace_period?: boolean;
  grace_period_ends_at?: string | null;
}) {
  return {
    crypto_states: opts.phase
      ? [
          {
            user_id: USER_ID,
            provider: 'nowpayments',
            subscription_started_at: '2026-04-01T00:00:00Z',
            current_period_end: '2026-05-01T00:00:00Z',
            phase: opts.phase,
            grace_period_expires_at: opts.grace_period_ends_at ?? null,
            last_notified_at: null,
            last_notification_phase: null,
            created_at: '2026-04-01T00:00:00Z',
            updated_at: '2026-04-29T00:00:00Z',
          },
        ]
      : [],
    stripe_status: 'active',
    upcoming_renewal: '2026-05-01T00:00:00Z',
    in_grace_period: opts.in_grace_period ?? false,
    grace_period_ends_at: opts.grace_period_ends_at ?? null,
  };
}

test('billing banner unmounts when phase is null', async ({ page }) => {
  await setupMockApi(page);
  // Default mock returns empty crypto_states + active stripe — banner unmounts.
  await page.goto('/');
  await authenticateUser(page);
  await gotoAppShell(page);
  await expect(page.getByTestId('billing-banner-root')).toHaveCount(0);
});

test('billing banner renders renewal_pending variant', async ({ page }) => {
  await setupMockApi(page);
  await page.route('**/me/billing-health', (route) =>
    route.fulfill({
      status: 200,
      json: billingHealthFixture({ phase: 'renewal_pending' }),
    }),
  );
  await page.goto('/');
  await authenticateUser(page);
  await gotoAppShell(page);
  const banner = page.getByTestId('billing-banner-root');
  await expect(banner).toBeVisible();
  await expect(
    page.getByTestId('billing-banner-variant-renewal-pending'),
  ).toBeVisible();
});

test('billing banner renders renewal_imminent variant', async ({ page }) => {
  await setupMockApi(page);
  await page.route('**/me/billing-health', (route) =>
    route.fulfill({
      status: 200,
      json: billingHealthFixture({ phase: 'renewal_imminent' }),
    }),
  );
  await page.goto('/');
  await authenticateUser(page);
  await gotoAppShell(page);
  await expect(
    page.getByTestId('billing-banner-variant-renewal-imminent'),
  ).toBeVisible();
});

test('billing banner renders grace_period variant with error severity', async ({
  page,
}) => {
  await setupMockApi(page);
  await page.route('**/me/billing-health', (route) =>
    route.fulfill({
      status: 200,
      json: billingHealthFixture({
        phase: 'grace_period',
        in_grace_period: true,
        grace_period_ends_at: '2026-05-08T00:00:00Z',
      }),
    }),
  );
  await page.goto('/');
  await authenticateUser(page);
  await gotoAppShell(page);
  const banner = page.getByTestId('billing-banner-root');
  await expect(banner).toBeVisible();
  await expect(
    page.getByTestId('billing-banner-variant-grace-period'),
  ).toBeVisible();
  // An `error` severity draws the banner in the danger pair, not the
  // warning one (BillingBanner.tsx).
  await expect(banner).toHaveClass(/(^|\s)bg-danger\/15(\s|$)/);
  await expect(banner).toHaveClass(/(^|\s)text-danger-on-tint(\s|$)/);
  await expect(banner).not.toHaveClass(/(^|\s)bg-warning\/10(\s|$)/);
});

test('billing banner unmounts when phase is active', async ({ page }) => {
  await setupMockApi(page);
  await page.route('**/me/billing-health', (route) =>
    route.fulfill({
      status: 200,
      json: billingHealthFixture({ phase: 'active' }),
    }),
  );
  await page.goto('/');
  await authenticateUser(page);
  await gotoAppShell(page);
  await expect(page.getByTestId('billing-banner-root')).toHaveCount(0);
});

test('billing banner unmounts when phase is lapsed', async ({ page }) => {
  await setupMockApi(page);
  await page.route('**/me/billing-health', (route) =>
    route.fulfill({
      status: 200,
      json: billingHealthFixture({ phase: 'lapsed' }),
    }),
  );
  await page.goto('/');
  await authenticateUser(page);
  await gotoAppShell(page);
  await expect(page.getByTestId('billing-banner-root')).toHaveCount(0);
});

test('billing banner update-payment link points to /plans', async ({
  page,
}) => {
  await setupMockApi(page);
  await page.route('**/me/billing-health', (route) =>
    route.fulfill({
      status: 200,
      json: billingHealthFixture({ phase: 'renewal_pending' }),
    }),
  );
  await page.goto('/');
  await authenticateUser(page);
  await gotoAppShell(page);
  const link = page.getByTestId('billing-banner-update-payment-link');
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', '/plans');
});
