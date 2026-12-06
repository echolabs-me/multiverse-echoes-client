/**
 * Admin Revenue Dashboard end-to-end tests.
 *
 * Exercises the `'billing'` tab of `AdminDashboardPage`: KPI cards,
 * 3 recharts time-series, snapshot history table, CSV export button,
 * the manual snapshot trigger, and the dunning queue with its override
 * dialog (where focus goes when an override's reload removes a row, and
 * that only the newest of overlapping reloads is shown). Reference:
 * ME-UXF-001 §10.4, ME-MIS-001 §5.4.6 / §5.4.7.3.
 *
 * Lane C Commit 7d. The dashboard's tests select by data-testid; the
 * dunning queue's select by the English role names `en.json` gives under
 * the locale `authenticateAdmin` sets ('Override', 'Dunning Queue',
 * 'Phase', 'Apply override').
 */

import { test, expect, type Route } from '@playwright/test';
import type {
  AdminOverrideDunningStateRequest,
  AdminOverrideDunningStateResponse,
  BillingHealthDunningState,
  DunningPhase,
} from '../src/types/generated';
import {
  setupMockApi,
  authenticateAdmin,
  apiError,
  afterPageTasks,
} from './helpers';

/** The override route's answer to `body`, `AdminOverrideDunningStateResponse`'s
 *  shape: the phase and reason it was sent. */
function overrideResponse(body: AdminOverrideDunningStateRequest) {
  return {
    user_id: '00000000-0000-0000-0000-000000000001',
    provider: 'nowpayments',
    from_phase: 'grace_period',
    to_phase: body.target_phase,
    transition_id: '00000000-0000-0000-0000-0000000000a1',
    occurred_at: new Date().toISOString(),
    override_reason: body.override_reason,
  } satisfies AdminOverrideDunningStateResponse;
}

/** An override request's body, as the route reads it. */
function overrideBody(route: Route) {
  return route.request().postDataJSON() as AdminOverrideDunningStateRequest;
}

/** The body every override in these specs sends: the dialog opens on the
 *  first phase other than the row's (`active`), with the reason typed. */
const OVERRIDE_SENT = {
  target_phase: 'active',
  override_reason: 'Paid by bank transfer',
} satisfies AdminOverrideDunningStateRequest;

function snapshotsFixture(count: number) {
  return Array.from({ length: count }).map((_, i) => ({
    snapshot_id: `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`,
    period_start: `2026-04-${String(29 - i).padStart(2, '0')}T00:00:00Z`,
    period_end: `2026-04-${String(30 - i).padStart(2, '0')}T00:00:00Z`,
    mrr_usd_cents: 100_000 + i * 1000,
    paid_subscribers_total: 100 - i,
    paid_subscribers_by_tier: {
      starter: 30,
      core: 40,
      creator: 20,
      god_mode: 10 - i,
    },
    new_subscribers_count: 5,
    churned_subscribers_count: i,
    dunning_active_count: 2,
    created_at: `2026-04-${String(29 - i).padStart(2, '0')}T01:00:00Z`,
  }));
}

test('admin billing tab renders KPI cards from latest snapshot', async ({
  page,
}) => {
  await setupMockApi(page);
  await page.route('**/admin/billing/revenue-snapshots*', (route) =>
    route.fulfill({
      status: 200,
      json: { items: snapshotsFixture(3), total: 3, limit: 50, offset: 0 },
    }),
  );
  await page.goto('/');
  await authenticateAdmin(page);
  await page.goto('/admin');
  // Switch to billing tab.
  await page.getByRole('tab', { name: /billing/i }).click();
  await expect(page.getByTestId('admin-billing-view-root')).toBeVisible();
  await expect(page.getByTestId('admin-billing-kpi-churn-delta')).toBeVisible();
  // Each card shows the latest snapshot's value (the fixture's first, the
  // one ending last), not the 0 an empty list draws: $1,000.00 of MRR,
  // 100 paid subscribers (the next snapshot has 99), 5 new and 2 in dunning.
  const kpi = (id: string, value: string) =>
    expect(
      page.getByTestId(`admin-billing-kpi-${id}`).getByText(value, {
        exact: true,
      }),
    ).toBeVisible();
  await kpi('mrr', '$1,000.00');
  await kpi('total-subscribers', '100');
  await kpi('new-subs', '5');
  await kpi('dunning-active', '2');
});

test('admin billing tab draws 3 charts, each an svg surface with one line', async ({
  page,
}) => {
  await setupMockApi(page);
  await page.route('**/admin/billing/revenue-snapshots*', (route) =>
    route.fulfill({
      status: 200,
      json: { items: snapshotsFixture(5), total: 5, limit: 50, offset: 0 },
    }),
  );
  await page.goto('/');
  await authenticateAdmin(page);
  await page.goto('/admin');
  await page.getByRole('tab', { name: /billing/i }).click();
  for (const id of ['chart-mrr', 'chart-subscribers', 'chart-churn']) {
    const chart = page.getByTestId(id);
    await expect(chart).toBeVisible();
    // recharts draws into an svg.recharts-surface once ResponsiveContainer
    // has measured a size, and each chart has one <Line> (one curve path).
    await expect(chart.locator('svg.recharts-surface').first()).toBeVisible();
    await expect(chart.locator('path.recharts-line-curve')).toHaveCount(1);
  }
});

test('admin billing tab CSV export button is enabled when snapshots present', async ({
  page,
}) => {
  await setupMockApi(page);
  await page.route('**/admin/billing/revenue-snapshots*', (route) =>
    route.fulfill({
      status: 200,
      json: { items: snapshotsFixture(2), total: 2, limit: 50, offset: 0 },
    }),
  );
  await page.goto('/');
  await authenticateAdmin(page);
  await page.goto('/admin');
  await page.getByRole('tab', { name: /billing/i }).click();
  const exportBtn = page.getByTestId('admin-billing-export-csv-button');
  await expect(exportBtn).toBeVisible();
  await expect(exportBtn).toBeEnabled();
});

test('admin billing tab CSV export button is disabled when snapshots empty', async ({
  page,
}) => {
  await setupMockApi(page);
  // Default mock returns empty list — the snapshot count = 0 should
  // render the export button disabled per BillingView's `disabled={...0}` predicate.
  await page.goto('/');
  await authenticateAdmin(page);
  await page.goto('/admin');
  await page.getByRole('tab', { name: /billing/i }).click();
  const exportBtn = page.getByTestId('admin-billing-export-csv-button');
  await expect(exportBtn).toBeVisible();
  await expect(exportBtn).toBeDisabled();
});

test('admin billing tab trigger-snapshot button is rendered and enabled', async ({
  page,
}) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateAdmin(page);
  await page.goto('/admin');
  await page.getByRole('tab', { name: /billing/i }).click();
  const triggerBtn = page.getByTestId('admin-billing-trigger-snapshot-button');
  await expect(triggerBtn).toBeVisible();
  await expect(triggerBtn).toBeEnabled();
});

test('admin billing tab dunning queue empty state renders', async ({
  page,
}) => {
  // setupMockApi answers the dunning states with an empty page, so the
  // queue shows its empty text (admin.billing.dunning.empty) and no row's
  // Override button.
  await setupMockApi(page);
  await page.goto('/');
  await authenticateAdmin(page);
  await page.goto('/admin');
  await page.getByRole('tab', { name: /billing/i }).click();
  const view = page.getByTestId('admin-billing-view-root');
  await expect(view).toBeVisible();
  await expect(
    view.getByText('No dunning rows.', { exact: true }),
  ).toBeVisible();
  await expect(
    view.getByRole('button', { name: 'Override', exact: true }),
  ).toHaveCount(0);
});

test('the dunning override dialog returns focus to its Override button on each close', async ({
  page,
}) => {
  await setupMockApi(page);
  // The row's phase is kept: an override changes it for every later load, as
  // the route does.
  let phase: DunningPhase = 'grace_period';
  await page.route('**/admin/billing/dunning-states*', (route) =>
    route.fulfill({
      status: 200,
      // `AdminDunningStatesResponse`'s wire shape, one `BillingHealthDunningState`.
      json: {
        items: [dunningRow(phase)],
        total: 1,
        limit: 500,
        offset: 0,
      },
    }),
  );
  const sent: AdminOverrideDunningStateRequest[] = [];
  await page.route('**/admin/billing/dunning-states/*/*/override', (route) => {
    const body = overrideBody(route);
    sent.push(body);
    phase = body.target_phase;
    return route.fulfill({ status: 200, json: overrideResponse(body) });
  });
  await page.goto('/');
  await authenticateAdmin(page);
  await page.goto('/admin');
  await page.getByRole('tab', { name: /billing/i }).click();
  const override = page.getByRole('button', { name: 'Override', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Override dunning phase' });

  // Escape.
  await override.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(override).toBeFocused();

  // Cancel; the reopened dialog starts with an empty reason.
  await override.click();
  await dialog
    .getByTestId('override-reason-textarea')
    .fill('Paid by bank transfer');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(override).toBeFocused();
  await override.click();
  await expect(dialog.getByTestId('override-reason-textarea')).toHaveValue('');

  // An override that succeeds; the queue shows every phase, so its reload
  // keeps the row, now Active, and its button keeps focus.
  await expect(
    page.getByRole('row').filter({ hasText: 'Grace Period' }),
  ).toHaveCount(1);
  const reloaded = page.waitForResponse((resp) =>
    resp.url().includes('/admin/billing/dunning-states?'),
  );
  await dialog
    .getByTestId('override-reason-textarea')
    .fill('Paid by bank transfer');
  await dialog.getByRole('button', { name: 'Apply override' }).click();
  await reloaded;
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: 'Active' })).toHaveCount(
    1,
  );
  await expect(
    page.getByRole('row').filter({ hasText: 'Grace Period' }),
  ).toHaveCount(0);
  await expect(override).toBeFocused();
  // Only the override that was applied was sent, with what was chosen.
  expect(sent).toEqual([OVERRIDE_SENT]);
});

test('an override that moves its row out of the filtered queue leaves focus on the queue heading', async ({
  page,
}) => {
  await setupMockApi(page);
  let phase: DunningPhase = 'grace_period';
  await page.route('**/admin/billing/dunning-states*', (route) =>
    route.fulfill({
      status: 200,
      json: {
        items: [dunningRow(phase)],
        total: 1,
        limit: 500,
        offset: 0,
      },
    }),
  );
  const sent: AdminOverrideDunningStateRequest[] = [];
  await page.route('**/admin/billing/dunning-states/*/*/override', (route) => {
    const body = overrideBody(route);
    sent.push(body);
    phase = body.target_phase;
    return route.fulfill({
      status: 200,
      json: overrideResponse(body),
    });
  });
  await page.goto('/');
  await authenticateAdmin(page);
  await page.goto('/admin');
  await page.getByRole('tab', { name: /billing/i }).click();
  await page
    .getByRole('combobox', { name: 'Phase' })
    .selectOption('grace_period');
  const override = page.getByRole('button', { name: 'Override', exact: true });
  await override.click();
  const dialog = page.getByRole('dialog', { name: 'Override dunning phase' });
  await dialog
    .getByTestId('override-reason-textarea')
    .fill('Paid by bank transfer');
  const reloaded = page.waitForResponse((resp) =>
    resp.url().includes('/admin/billing/dunning-states?'),
  );
  await dialog.getByRole('button', { name: 'Apply override' }).click();
  await reloaded;
  await expect(dialog).toHaveCount(0);
  expect(sent).toEqual([OVERRIDE_SENT]);
  // The row's new phase is filtered out, and its button with it.
  await expect(override).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Dunning Queue' }),
  ).toBeFocused();
});

/** A row of the dunning queue in `phase`, `BillingHealthDunningState`'s shape. */
function dunningRow(phase: DunningPhase) {
  const now = new Date().toISOString();
  return {
    user_id: '00000000-0000-0000-0000-000000000001',
    provider: 'nowpayments',
    subscription_started_at: '2026-04-01T00:00:00Z',
    current_period_end: '2026-05-01T00:00:00Z',
    phase,
    grace_period_expires_at: null,
    last_notified_at: null,
    last_notification_phase: null,
    created_at: now,
    updated_at: now,
  } satisfies BillingHealthDunningState;
}

test('a reload that removes the row while its dialog is open again leaves focus on the queue heading at the close', async ({
  page,
}) => {
  await setupMockApi(page);
  let phase: DunningPhase = 'grace_period';
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let overridden = false;
  await page.route('**/admin/billing/dunning-states*', async (route) => {
    // Loads before the override answer at once (a development build loads
    // twice); the reload after it waits.
    if (overridden) await held;
    await route.fulfill({
      status: 200,
      json: { items: [dunningRow(phase)], total: 1, limit: 500, offset: 0 },
    });
  });
  const sent: AdminOverrideDunningStateRequest[] = [];
  await page.route('**/admin/billing/dunning-states/*/*/override', (route) => {
    const body = overrideBody(route);
    sent.push(body);
    phase = body.target_phase;
    overridden = true;
    return route.fulfill({
      status: 200,
      json: overrideResponse(body),
    });
  });
  await page.goto('/');
  await authenticateAdmin(page);
  await page.goto('/admin');
  await page.getByRole('tab', { name: /billing/i }).click();
  await page
    .getByRole('combobox', { name: 'Phase' })
    .selectOption('grace_period');
  const override = page.getByRole('button', { name: 'Override', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Override dunning phase' });
  await override.click();
  await dialog
    .getByTestId('override-reason-textarea')
    .fill('Paid by bank transfer');
  await dialog.getByRole('button', { name: 'Apply override' }).click();
  await expect(dialog).toHaveCount(0);
  expect(sent).toEqual([OVERRIDE_SENT]);
  // The reload has not landed: the row and its button are still there.
  await expect(override).toBeFocused();
  await override.click();
  await expect(dialog).toBeVisible();
  // The reload lands behind the open dialog and filters the row out.
  const reloaded = page.waitForResponse((resp) =>
    resp.url().includes('/admin/billing/dunning-states?'),
  );
  release();
  await reloaded;
  await expect(override).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Dunning Queue' }),
  ).toBeFocused();
});

test('a reload that removes the row after its dialog was opened again and closed leaves focus on the queue heading', async ({
  page,
}) => {
  await setupMockApi(page);
  let phase: DunningPhase = 'grace_period';
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let overridden = false;
  await page.route('**/admin/billing/dunning-states*', async (route) => {
    // Loads before the override answer at once (a development build loads
    // twice); the reload after it waits.
    if (overridden) await held;
    await route.fulfill({
      status: 200,
      json: { items: [dunningRow(phase)], total: 1, limit: 500, offset: 0 },
    });
  });
  const sent: AdminOverrideDunningStateRequest[] = [];
  await page.route('**/admin/billing/dunning-states/*/*/override', (route) => {
    const body = overrideBody(route);
    sent.push(body);
    phase = body.target_phase;
    overridden = true;
    return route.fulfill({
      status: 200,
      json: overrideResponse(body),
    });
  });
  await page.goto('/');
  await authenticateAdmin(page);
  await page.goto('/admin');
  await page.getByRole('tab', { name: /billing/i }).click();
  await page
    .getByRole('combobox', { name: 'Phase' })
    .selectOption('grace_period');
  const override = page.getByRole('button', { name: 'Override', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Override dunning phase' });
  await override.click();
  await dialog
    .getByTestId('override-reason-textarea')
    .fill('Paid by bank transfer');
  await dialog.getByRole('button', { name: 'Apply override' }).click();
  await expect(dialog).toHaveCount(0);
  expect(sent).toEqual([OVERRIDE_SENT]);
  // The reload has not landed: the row and its button are still there.
  await expect(override).toBeFocused();
  await override.click();
  await expect(dialog).toBeVisible();
  // The dialog closes before the reload lands: focus is back on the row's
  // button, and the override's focus is still owed to the reload.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(override).toBeFocused();
  const reloaded = page.waitForResponse((resp) =>
    resp.url().includes('/admin/billing/dunning-states?'),
  );
  release();
  await reloaded;
  await expect(override).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Dunning Queue' }),
  ).toBeFocused();
});

test('a reload that fails after an override moves focus to its error, not the page body', async ({
  page,
}) => {
  await setupMockApi(page);
  // Loads before the override answer; the reload after it fails. The
  // override's answer is setupMockApi's.
  let overridden = false;
  const sent: AdminOverrideDunningStateRequest[] = [];
  await page.route('**/admin/billing/dunning-states/*/*/override', (route) => {
    sent.push(overrideBody(route));
    overridden = true;
    return route.fallback();
  });
  await page.route('**/admin/billing/dunning-states*', (route) =>
    overridden
      ? route.fulfill({
          status: 500,
          json: apiError(500, 'INTERNAL_ERROR', 'An internal error occurred.'),
        })
      : route.fulfill({
          status: 200,
          json: {
            items: [dunningRow('grace_period')],
            total: 1,
            limit: 500,
            offset: 0,
          },
        }),
  );
  await page.goto('/');
  await authenticateAdmin(page);
  await page.goto('/admin');
  await page.getByRole('tab', { name: /billing/i }).click();
  const override = page.getByRole('button', { name: 'Override', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Override dunning phase' });
  await override.click();
  await dialog
    .getByTestId('override-reason-textarea')
    .fill('Paid by bank transfer');
  await dialog.getByRole('button', { name: 'Apply override' }).click();
  await expect(override).toHaveCount(0);
  await expect(page.locator('p[role="alert"]')).toBeFocused();
  expect(sent).toEqual([OVERRIDE_SENT]);
});

for (const order of ['oldest first', 'newest first'] as const) {
  test(`two overrides whose reloads overlap, landing ${order}, still leave focus on the queue heading when the second row leaves`, async ({
    page,
  }) => {
    await setupMockApi(page);
    const ids = [
      '00000000-0000-0000-0000-000000000001',
      '00000000-0000-0000-0000-000000000002',
    ];
    const phase: Record<string, DunningPhase> = {
      [ids[0]]: 'grace_period',
      [ids[1]]: 'grace_period',
    };
    // The mount's loads answer at once; the reload each override starts is
    // held, and answers the phases as they were when it was asked.
    const releases: Array<() => void> = [];
    const sent: AdminOverrideDunningStateRequest[] = [];
    await page.route('**/admin/billing/dunning-states*', async (route) => {
      const items = ids.map((id) => ({
        ...dunningRow(phase[id] ?? 'grace_period'),
        user_id: id,
      }));
      if (Object.values(phase).includes('active')) {
        await new Promise<void>((resolve) => releases.push(resolve));
      }
      await route.fulfill({
        status: 200,
        json: { items, total: items.length, limit: 500, offset: 0 },
      });
    });
    await page.route(
      '**/admin/billing/dunning-states/*/*/override',
      (route) => {
        const id =
          new URL(route.request().url()).pathname.split('/').at(-3) ?? '';
        const body = overrideBody(route);
        sent.push(body);
        phase[id] = body.target_phase;
        return route.fulfill({
          status: 200,
          json: { ...overrideResponse(body), user_id: id },
        });
      },
    );
    await page.goto('/');
    await authenticateAdmin(page);
    await page.goto('/admin');
    await page.getByRole('tab', { name: /billing/i }).click();
    await page
      .getByRole('combobox', { name: 'Phase' })
      .selectOption('grace_period');
    const dialog = page.getByRole('dialog', { name: 'Override dunning phase' });
    const overrideRow = async (id: string) => {
      await page.locator(`[data-override-key="${id}-nowpayments"]`).click();
      await dialog
        .getByTestId('override-reason-textarea')
        .fill('Paid by bank transfer');
      await dialog.getByRole('button', { name: 'Apply override' }).click();
      await expect(dialog).toHaveCount(0);
    };
    await overrideRow(ids[0] ?? '');
    await expect.poll(() => releases.length).toBe(1);
    await overrideRow(ids[1] ?? '');
    await expect.poll(() => releases.length).toBe(2);
    expect(sent).toEqual([OVERRIDE_SENT, OVERRIDE_SENT]);
    // The dialog gave focus back to the second row's Override button.
    const second = page.locator(`[data-override-key="${ids[1]}-nowpayments"]`);
    await expect(second).toBeFocused();

    const overrides = page.getByRole('button', {
      name: 'Override',
      exact: true,
    });
    const heading = page.getByRole('heading', { name: 'Dunning Queue' });
    // Each held answer is read and handled by the page before the checks
    // after it, so a check that something is not shown reads the page after
    // that answer.
    const land = async (index: number) => {
      const answer = page.waitForResponse((resp) =>
        resp.url().includes('/admin/billing/dunning-states?'),
      );
      releases[index]?.();
      await (await answer).finished();
      await afterPageTasks(page);
    };
    if (order === 'oldest first') {
      // The first reload lands first: a later one is out, so its answer is not
      // shown, and the second row's button keeps its focus.
      await land(0);
      await expect(second).toBeFocused();
      // The second reload filters the second row out: focus goes to the
      // queue's heading, not to the page's body.
      await land(1);
      await expect(overrides).toHaveCount(0);
      await expect(heading).toBeFocused();
    } else {
      // The newest reload lands first and filters both rows out; the older
      // answer, landing last, still lists the second row in grace_period and
      // is not shown, so no row comes back and focus stays on the heading.
      await land(1);
      await expect(overrides).toHaveCount(0);
      await expect(heading).toBeFocused();
      await land(0);
      await expect(overrides).toHaveCount(0);
      await expect(heading).toBeFocused();
    }
  });
}
