/**
 * The admin dashboard's Analytics, Feedback, Reports and Share Tokens tabs:
 * their text comes from the locale files (SR52), their controls have
 * accessible names, focus never falls to the page's body when an action or
 * a reload removes the control that held it (ME-ACC-001 §4.2), the
 * share-token revoke dialog is a modal dialog that returns focus to the
 * button that opened it, a report's resolve sends the action and note
 * chosen and leaves every other report's form alone, a resolved report
 * stays out of the queue after a reload, and of overlapping loads only the
 * newest answer is shown.
 */

import { readFileSync } from 'node:fs';
import { test, expect, type Page } from './fixtures';
import AxeBuilder from '@axe-core/playwright';
import type {
  AdminRevokeShareTokenResponse,
  AdminShareTokenListResponse,
  FeedbackEntryView,
  FeedbackPriority,
} from '../src/types/generated';
import {
  setupMockApi,
  authenticateAdmin,
  settleAnimations,
  apiError,
  mockReportResolve,
  afterPageTasks,
  trackAnswers,
} from './helpers';

// The keys these tabs read, each answered with its English text marked, so a
// label typed into the page instead of read from the locale shows unmarked.
const MARKED_KEYS = [
  'analyticsDau',
  'analyticsRegistrations7d',
  'analyticsEchoCreations7d',
  'analyticsDiaryViewsToday',
  'analyticsContentFlagged7d',
  'feedbackFilterType',
  'feedbackFilterStatus',
  'feedbackPriority',
  'feedbackTypeBug',
  'feedbackStatusAcknowledged',
  'reportTargetEcho',
] as const;

const EN = JSON.parse(
  readFileSync(new URL('../src/locales/en.json', import.meta.url), 'utf-8'),
) as {
  admin: Record<string, string>;
};
const marked = (key: (typeof MARKED_KEYS)[number]) => `«${EN.admin[key]}»`;

/** Serve `en.json`, which `src/i18n.ts` imports, with the marked values. */
async function markAdminKeys(page: Page) {
  const admin = { ...EN.admin };
  for (const key of MARKED_KEYS) admin[key] = marked(key);
  await page.route('**/src/locales/en.json*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/javascript',
      body: `export default ${JSON.stringify({ ...EN, admin })};`,
    }),
  );
}

async function mockAdminTabs(page: Page) {
  await page.route('**/admin/analytics/summary', (route) =>
    route.fulfill({
      status: 200,
      json: {
        dau: 12,
        registrations_7d: 7,
        echo_creations_7d: 5,
        diary_views_today: 40,
        safety_flagged_7d: 0,
        mrr: 0,
        subscriber_count: { free: 10, core: 2, creator: 0, godmode: 0 },
        churn_rate: 0,
      },
    }),
  );
  await page.route('**/admin/feedback', (route) =>
    route.fulfill({
      status: 200,
      json: [
        {
          feedback_id: 'fb-001',
          user_id: '00000000-0000-0000-0000-000000000001',
          feedback_type: 'Bug',
          user_message: 'The diary did not load.',
          structured_summary: 'Diary load failure',
          context: {
            screen: 'echo_detail',
            echo_id: null,
            shard_id: null,
            recent_events: [],
          },
          status: 'Acknowledged',
          priority: null,
          github_issue_url: null,
          resolution_notes: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ] satisfies FeedbackEntryView[],
    }),
  );
  await page.route('**/admin/share/tokens?**', (route) =>
    route.fulfill({
      status: 200,
      json: {
        items: [
          {
            token: 'share-token-001',
            item_kind: 'feed_item',
            item_id: 'feed-001',
            created_by_user_id: '00000000-0000-0000-0000-000000000001',
            include_display_name: false,
            created_at: new Date().toISOString(),
            expires_at: null,
            revoked_at: null,
            revoked_by_user_id: null,
            revocation_reason: null,
          },
        ],
        total: 1,
        limit: 25,
        offset: 0,
      } satisfies AdminShareTokenListResponse,
    }),
  );
}

/** `AdminRevokeShareTokenResponse`'s shape for an admin's revoke. */
function revokeResponse() {
  return {
    token: 'share-token-001',
    revoked_at: new Date().toISOString(),
    revoked_by_user_id: '00000000-0000-0000-0000-00000000ad01',
    revocation_reason: 'Leaked link',
  } satisfies AdminRevokeShareTokenResponse;
}

/** The revoke route for share-token-001, as the server answers it: it keeps
 *  each body it is sent and answers with that reason, and from then on the
 *  token list answers the token revoked, as the server would for the reload
 *  the revoke starts. With `held`, the revoke answers only once it settles. */
async function mockRevokeKept(page: Page, held?: Promise<void>) {
  const bodies: unknown[] = [];
  let revoked: AdminRevokeShareTokenResponse | null = null;
  await page.route(
    '**/admin/share/tokens/share-token-001/revoke',
    async (route) => {
      const body = route.request().postDataJSON() as { reason: string };
      bodies.push(body);
      await held;
      revoked = { ...revokeResponse(), revocation_reason: body.reason };
      await route.fulfill({ status: 200, json: revoked });
    },
  );
  await page.route('**/admin/share/tokens?**', (route) =>
    route.fulfill({
      status: 200,
      json: {
        items: [
          {
            token: 'share-token-001',
            item_kind: 'feed_item',
            item_id: 'feed-001',
            created_by_user_id: '00000000-0000-0000-0000-000000000001',
            include_display_name: false,
            created_at: new Date().toISOString(),
            expires_at: null,
            revoked_at: revoked?.revoked_at ?? null,
            revoked_by_user_id: revoked?.revoked_by_user_id ?? null,
            revocation_reason: revoked?.revocation_reason ?? null,
          },
        ],
        total: 1,
        limit: 25,
        offset: 0,
      } satisfies AdminShareTokenListResponse,
    }),
  );
  return bodies;
}

async function openAdminTab(page: Page, tab: string) {
  await page.goto('/');
  await authenticateAdmin(page);
  await page.goto('/admin');
  await page.waitForLoadState('networkidle');
  await page.getByRole('tab', { name: tab }).click();
  return page.getByRole('tabpanel', { name: tab });
}

/** Reload the admin page and check that its Reports tab lists only rpt-001:
 *  rpt-002, resolved, is still in the server's answer but not in the queue
 *  (R713.6). */
async function expectOnlyRpt001AfterReload(page: Page) {
  await page.reload();
  await page.waitForLoadState('networkidle');
  await page.getByRole('tab', { name: 'Reports' }).click();
  const reports = page.getByRole('tabpanel', { name: 'Reports' });
  await expect(
    reports.getByRole('heading', { name: 'Report Queue (1)' }),
  ).toBeVisible();
  await expect(
    reports.getByText('Inappropriate content', { exact: true }),
  ).toBeVisible();
  await expect(reports.getByText('Spam', { exact: true })).toHaveCount(0);
}

test("the Analytics and Feedback tabs' labels come from the locale files", async ({
  page,
}) => {
  await setupMockApi(page);
  await mockAdminTabs(page);
  await markAdminKeys(page);

  const analytics = await openAdminTab(page, 'Analytics');
  for (const key of MARKED_KEYS.filter((k) => k.startsWith('analytics'))) {
    await expect(
      analytics.getByText(marked(key), { exact: true }),
    ).toBeVisible();
  }

  await page.getByRole('tab', { name: 'Feedback' }).click();
  const feedback = page.getByRole('tabpanel', { name: 'Feedback' });
  await expect(feedback.getByText('The diary did not load.')).toBeVisible();
  for (const key of [
    'feedbackFilterType',
    'feedbackFilterStatus',
    'feedbackPriority',
  ] as const) {
    await expect(
      feedback.getByRole('combobox', { name: marked(key), exact: true }),
    ).toBeVisible();
  }
  // The entry's type and status badges read the same keys as the filters'
  // options (a closed select's options are not visible, so a visible match
  // is the badge).
  for (const key of [
    'feedbackTypeBug',
    'feedbackStatusAcknowledged',
  ] as const) {
    await expect(
      feedback
        .getByText(marked(key), { exact: true })
        .filter({ visible: true }),
    ).toHaveCount(1);
  }
});

test('the Feedback tab has no serious or critical axe violations, colour contrast included', async ({
  page,
}) => {
  await setupMockApi(page);
  await mockAdminTabs(page);
  const feedback = await openAdminTab(page, 'Feedback');
  await expect(feedback.getByText('The diary did not load.')).toBeVisible();
  await settleAnimations(page);
  // Colour contrast is checked too: every Badge variant's text measures at
  // least 4.5:1 on its own background over a card (R783), the danger "Bug"
  // badge here among them.
  const results = await new AxeBuilder({ page })
    .include('[role="tabpanel"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const blocking = results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map(
      (v) =>
        `${v.id}: ${v.nodes.map((n) => `${n.target.join(' ')} ${n.html} ${n.failureSummary ?? ''}`).join(', ')}`,
    );
  expect(blocking).toEqual([]);
});

test('the share-token revoke dialog is modal and returns focus to its Revoke button', async ({
  page,
}) => {
  await setupMockApi(page);
  await mockAdminTabs(page);
  const tokens = await openAdminTab(page, 'Share Tokens');
  const revoke = tokens.getByRole('button', { name: 'Revoke', exact: true });

  // Escape closes it, and focus goes back to the button that opened it.
  await revoke.click();
  const dialog = page.getByRole('dialog', { name: 'Revoke share token' });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole('textbox', { name: 'Revocation reason' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(revoke).toBeFocused();

  // So does Cancel.
  await revoke.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(revoke).toBeFocused();
});

test('a revoke that succeeds closes the dialog and moves focus to the tab heading, not the page body', async ({
  page,
}) => {
  await setupMockApi(page);
  await mockAdminTabs(page);
  const bodies = await mockRevokeKept(page);
  const tokens = await openAdminTab(page, 'Share Tokens');
  await tokens.getByRole('button', { name: 'Revoke', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Revoke share token' });
  await dialog
    .getByRole('textbox', { name: 'Revocation reason' })
    .fill('Leaked link');
  await dialog.getByRole('button', { name: 'Confirm revoke' }).click();
  await expect(dialog).toHaveCount(0);
  // The toast and the reload's spinner are both status regions until the list
  // answers; the toast is the one that reads the success text.
  await expect(
    tokens.getByRole('status').filter({ hasText: 'Share token revoked.' }),
  ).toBeVisible();
  await expect(
    tokens.getByRole('heading', { name: 'Share Tokens' }),
  ).toBeFocused();
  expect(bodies).toEqual([{ reason: 'Leaked link' }]);
  // The reload shows the token revoked, with no Revoke button left.
  await expect(
    tokens.getByText('Already revoked', { exact: true }),
  ).toBeVisible();
  await expect(
    tokens.getByRole('button', { name: 'Revoke', exact: true }),
  ).toHaveCount(0);
});

test('a revoke that fails shows its error inside the dialog, which stays open', async ({
  page,
}) => {
  await setupMockApi(page);
  await mockAdminTabs(page);
  await page.route('**/admin/share/tokens/share-token-001/revoke', (route) =>
    route.fulfill({
      status: 500,
      json: apiError(500, 'INTERNAL_ERROR', 'An internal error occurred.'),
    }),
  );
  const tokens = await openAdminTab(page, 'Share Tokens');
  await tokens.getByRole('button', { name: 'Revoke', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Revoke share token' });
  await dialog
    .getByRole('textbox', { name: 'Revocation reason' })
    .fill('Leaked link');
  await dialog.getByRole('button', { name: 'Confirm revoke' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog).toBeVisible();
  // The dialog, closed and opened again, shows no error.
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await tokens.getByRole('button', { name: 'Revoke', exact: true }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
});

test('while a revoke is in flight the dialog cannot be cancelled', async ({
  page,
}) => {
  await setupMockApi(page);
  await mockAdminTabs(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const bodies = await mockRevokeKept(page, held);
  const tokens = await openAdminTab(page, 'Share Tokens');
  await tokens.getByRole('button', { name: 'Revoke', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Revoke share token' });
  await dialog
    .getByRole('textbox', { name: 'Revocation reason' })
    .fill('Leaked link');
  await dialog.getByRole('button', { name: 'Confirm revoke' }).click();
  // Marked, never disabled, so it keeps focus; a press is refused (R797.1).
  // Playwright counts `aria-disabled` as disabled, so the attribute is read
  // and the press is a key.
  const cancel = dialog.getByRole('button', { name: 'Cancel' });
  await expect(cancel).toHaveAttribute('aria-disabled', 'true');
  await expect(cancel).not.toHaveAttribute('disabled');
  await cancel.focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  release();
  await expect(dialog).toHaveCount(0);
  expect(bodies).toEqual([{ reason: 'Leaked link' }]);
  // The reload shows the token revoked, with no Revoke button left.
  await expect(
    tokens.getByText('Already revoked', { exact: true }),
  ).toBeVisible();
  await expect(
    tokens.getByRole('button', { name: 'Revoke', exact: true }),
  ).toHaveCount(0);
});

test('a token list reload while the revoke dialog is open still returns focus to that token’s Revoke button', async ({
  page,
}) => {
  await setupMockApi(page);
  await mockAdminTabs(page);
  const tokens = await openAdminTab(page, 'Share Tokens');
  const revoke = tokens.getByRole('button', { name: 'Revoke', exact: true });
  await revoke.click();
  const dialog = page.getByRole('dialog', { name: 'Revoke share token' });
  await expect(dialog).toBeVisible();
  const opener = await revoke.elementHandle();

  // Another revoke elsewhere (the dashboard's ShareTokenRevoked event)
  // reloads the list behind the dialog, which draws its rows again.
  const reloaded = page.waitForResponse((resp) =>
    resp.url().includes('/admin/share/tokens?'),
  );
  await page.evaluate(() =>
    window.dispatchEvent(new Event('me:share-token-revoked')),
  );
  await reloaded;
  await expect(revoke).toBeVisible();
  expect(await opener?.evaluate((el) => el.isConnected)).toBe(false);

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(revoke).toBeFocused();
});

test('a token list reload after the revoke dialog closed keeps focus on that token’s Revoke button, not the page body', async ({
  page,
}) => {
  await setupMockApi(page);
  await mockAdminTabs(page);
  const tokens = await openAdminTab(page, 'Share Tokens');
  const revoke = tokens.getByRole('button', { name: 'Revoke', exact: true });
  await revoke.click();
  const dialog = page.getByRole('dialog', { name: 'Revoke share token' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(revoke).toBeFocused();
  const opener = await revoke.elementHandle();

  // A revoke elsewhere reloads the list, which shows a spinner in the
  // table's place and so takes the focused button out of the page.
  const reloaded = page.waitForResponse((resp) =>
    resp.url().includes('/admin/share/tokens?'),
  );
  await page.evaluate(() =>
    window.dispatchEvent(new Event('me:share-token-revoked')),
  );
  await reloaded;
  await expect(revoke).toBeVisible();
  expect(await opener?.evaluate((el) => el.isConnected)).toBe(false);
  await expect(revoke).toBeFocused();
});

test('a reload that revokes the focused button’s token moves focus to the tab heading, not the page body', async ({
  page,
}) => {
  await setupMockApi(page);
  await mockAdminTabs(page);
  const tokens = await openAdminTab(page, 'Share Tokens');
  const revoke = tokens.getByRole('button', { name: 'Revoke', exact: true });
  await revoke.focus();
  await expect(revoke).toBeFocused();

  // The token was revoked elsewhere: the reload answers it revoked, so its
  // row has no Revoke button any more.
  await page.route('**/admin/share/tokens?**', (route) =>
    route.fulfill({
      status: 200,
      json: {
        items: [
          {
            ...revokeResponse(),
            item_kind: 'feed_item',
            item_id: 'feed-001',
            created_by_user_id: '00000000-0000-0000-0000-000000000001',
            include_display_name: false,
            created_at: new Date().toISOString(),
            expires_at: null,
          },
        ],
        total: 1,
        limit: 25,
        offset: 0,
      } satisfies AdminShareTokenListResponse,
    }),
  );
  const reloaded = page.waitForResponse((resp) =>
    resp.url().includes('/admin/share/tokens?'),
  );
  await page.evaluate(() =>
    window.dispatchEvent(new Event('me:share-token-revoked')),
  );
  await reloaded;
  await expect(tokens.getByText('Already revoked')).toBeVisible();
  await expect(revoke).toHaveCount(0);
  await expect(
    tokens.getByRole('heading', { name: 'Share Tokens' }),
  ).toBeFocused();
});

test('the Reports tab moves focus into a report’s resolve form and back, never to the page body', async ({
  page,
}) => {
  await setupMockApi(page);
  const bodies = await mockReportResolve(page);
  const reports = await openAdminTab(page, 'Reports');
  // rpt-002 is the P0 report, listed first.
  const resolve = reports
    .getByRole('button', { name: 'Resolve', exact: true })
    .first();

  // The Resolve button gives way to its form: focus goes to its first field.
  await resolve.click();
  const action = reports.getByRole('combobox', { name: 'Select action' });
  await expect(action).toBeFocused();

  // Cancel takes the form away: focus goes back to that report's Resolve.
  await reports.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(action).toHaveCount(0);
  await expect(resolve).toBeFocused();

  // A resolve removes the report: focus goes to the queue's heading. The
  // request carries the action chosen and the note typed, nothing else.
  await resolve.click();
  await action.selectOption('Warn');
  await reports
    .getByRole('textbox', { name: 'Resolution notes (required)' })
    .fill('Spam removed');
  await reports.getByRole('button', { name: 'Confirm', exact: true }).click();
  const heading = reports.getByRole('heading', { name: 'Report Queue (1)' });
  await expect(heading).toBeVisible();
  await expect(heading).toBeFocused();
  expect(bodies).toEqual([{ action: 'Warn', resolution: 'Spam removed' }]);
  await expectOnlyRpt001AfterReload(page);
});

test('an action that takes its button off a feedback card moves focus to the card’s priority, not the page body', async ({
  page,
}) => {
  await setupMockApi(page);
  await mockAdminTabs(page);
  let status: 'New' | 'Acknowledged' = 'New';
  const entry = () =>
    ({
      feedback_id: 'fb-001',
      user_id: '00000000-0000-0000-0000-000000000001',
      feedback_type: 'Bug',
      user_message: 'The diary did not load.',
      structured_summary: 'Diary load failure',
      context: {
        screen: 'echo_detail',
        echo_id: null,
        shard_id: null,
        recent_events: [],
      },
      status,
      priority: null,
      github_issue_url: null,
      resolution_notes: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }) satisfies FeedbackEntryView;
  await page.route('**/admin/feedback', (route) =>
    route.fulfill({ status: 200, json: [entry()] }),
  );
  // The status route answers the status the request sends, as the server
  // does, and keeps each body for the check below.
  const bodies: unknown[] = [];
  await page.route('**/admin/feedback/fb-001/status', (route) => {
    const body = route.request().postDataJSON() as { status: typeof status };
    bodies.push(body);
    status = body.status;
    return route.fulfill({ status: 200, json: entry() });
  });
  const feedback = await openAdminTab(page, 'Feedback');
  const acknowledge = feedback.getByRole('button', {
    name: 'Acknowledge',
    exact: true,
  });
  await acknowledge.click();
  await expect(acknowledge).toHaveCount(0);
  await expect(
    feedback.getByRole('combobox', { name: 'Priority', exact: true }),
  ).toBeFocused();
  expect(bodies).toEqual([{ status: 'Acknowledged' }]);
});

test('a priority change, whose select is marked while it runs, leaves focus on that select, not the page body', async ({
  page,
}) => {
  await setupMockApi(page);
  await mockAdminTabs(page);
  let priority: FeedbackPriority | null = null;
  const entry = () =>
    ({
      feedback_id: 'fb-001',
      user_id: '00000000-0000-0000-0000-000000000001',
      feedback_type: 'Bug',
      user_message: 'The diary did not load.',
      structured_summary: 'Diary load failure',
      context: {
        screen: 'echo_detail',
        echo_id: null,
        shard_id: null,
        recent_events: [],
      },
      status: 'New',
      priority,
      github_issue_url: null,
      resolution_notes: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }) satisfies FeedbackEntryView;
  await page.route('**/admin/feedback', (route) =>
    route.fulfill({ status: 200, json: [entry()] }),
  );
  // The priority route answers only once the select has been seen marked,
  // as the server does, the priority the request sends, and keeps each body.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const bodies: unknown[] = [];
  await page.route('**/admin/feedback/fb-001/priority', async (route) => {
    const body = route.request().postDataJSON() as {
      priority: FeedbackPriority;
    };
    bodies.push(body);
    await held;
    priority = body.priority;
    return route.fulfill({ status: 200, json: entry() });
  });
  const feedback = await openAdminTab(page, 'Feedback');
  const select = feedback.getByRole('combobox', {
    name: 'Priority',
    exact: true,
  });
  await select.focus();
  await select.selectOption('P1');
  // Marked, never disabled, so it keeps focus (R797.1). Playwright counts
  // `aria-disabled` as disabled, so the attribute is read.
  await expect(select).toHaveAttribute('aria-disabled', 'true');
  await expect(select).not.toHaveAttribute('disabled');
  await expect(select).toBeFocused();
  release();
  await expect(select).toHaveValue('P1');
  await expect(select).not.toHaveAttribute('aria-disabled');
  await expect(select).toBeFocused();
  expect(bodies).toEqual([{ priority: 'P1' }]);
});

test('while a report’s resolve is in flight its form cannot be cancelled', async ({
  page,
}) => {
  await setupMockApi(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const bodies = await mockReportResolve(page, { held });
  const reports = await openAdminTab(page, 'Reports');
  await reports
    .getByRole('button', { name: 'Resolve', exact: true })
    .first()
    .click();
  await reports
    .getByRole('textbox', { name: 'Resolution notes (required)' })
    .fill('Spam removed');
  await reports.getByRole('button', { name: 'Confirm', exact: true }).click();
  // Marked, never disabled, so it keeps focus; a press is refused and the
  // form stays open (R797.1).
  // Playwright counts `aria-disabled` as disabled, so the attribute is read
  // and the press is a key.
  const cancel = reports.getByRole('button', { name: 'Cancel', exact: true });
  await expect(cancel).toHaveAttribute('aria-disabled', 'true');
  await expect(cancel).not.toHaveAttribute('disabled');
  await cancel.focus();
  await page.keyboard.press('Enter');
  await expect(
    reports.getByRole('textbox', { name: 'Resolution notes (required)' }),
  ).toHaveValue('Spam removed');
  release();
  const heading = reports.getByRole('heading', { name: 'Report Queue (1)' });
  await expect(heading).toBeVisible();
  await expect(heading).toBeFocused();
  // The form opens on Dismiss, which every target allows.
  expect(bodies).toEqual([{ action: 'Dismiss', resolution: 'Spam removed' }]);
  await expectOnlyRpt001AfterReload(page);
});

for (const order of ['oldest first', 'newest first'] as const) {
  test(`two feedback actions whose reloads overlap, landing ${order}, still move focus off the body when the second card’s button goes`, async ({
    page,
  }) => {
    await setupMockApi(page);
    await mockAdminTabs(page);
    const status: Record<string, 'New' | 'Acknowledged'> = {
      'fb-001': 'New',
      'fb-002': 'New',
    };
    const entry = (id: string) =>
      ({
        feedback_id: id,
        user_id: '00000000-0000-0000-0000-000000000001',
        feedback_type: 'Bug',
        user_message: `Report ${id}`,
        structured_summary: 'Diary load failure',
        context: {
          screen: 'echo_detail',
          echo_id: null,
          shard_id: null,
          recent_events: [],
        },
        status: status[id] ?? 'New',
        priority: null,
        github_issue_url: null,
        resolution_notes: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }) satisfies FeedbackEntryView;
    // The mount's loads answer at once; the two reloads the actions start are
    // each held, and each answers the statuses as they were when it was asked.
    const releases: Array<() => void> = [];
    await page.route('**/admin/feedback', async (route) => {
      const body = [entry('fb-001'), entry('fb-002')];
      if (Object.values(status).includes('Acknowledged')) {
        await new Promise<void>((resolve) => releases.push(resolve));
      }
      await route.fulfill({ status: 200, json: body });
    });
    // The status route answers the status the request sends, as the server
    // does, and keeps each request's id and body for the check at the end.
    const sent: Array<{ id: string; body: unknown }> = [];
    await page.route('**/admin/feedback/*/status', (route) => {
      const id =
        new URL(route.request().url()).pathname.split('/').at(-2) ?? '';
      const body = route.request().postDataJSON() as {
        status: 'New' | 'Acknowledged';
      };
      sent.push({ id, body });
      status[id] = body.status;
      return route.fulfill({ status: 200, json: entry(id) });
    });
    const feedback = await openAdminTab(page, 'Feedback');
    const acknowledge = feedback.getByRole('button', {
      name: 'Acknowledge',
      exact: true,
    });
    await expect(acknowledge).toHaveCount(2);
    await acknowledge.first().click();
    await expect.poll(() => releases.length).toBe(1);
    const second = acknowledge.nth(1);
    await second.click();
    await expect.poll(() => releases.length).toBe(2);
    // Its request done, the second card's button is enabled again while its
    // reload is held, and the admin's focus is back on it.
    await expect(second).toBeEnabled();
    await second.focus();
    await expect(second).toBeFocused();
    const secondButton = await second.elementHandle();
    const hasFocus = () =>
      secondButton?.evaluate(
        (el) => el === document.activeElement && el.isConnected,
      );

    const priority = feedback.locator('[data-feedback-priority="fb-002"]');
    // Each held answer is read and handled by the page before the checks
    // after it, so a check that something is not shown reads the page after
    // that answer.
    const land = async (index: number) => {
      const answer = page.waitForResponse((resp) =>
        resp.url().endsWith('/admin/feedback'),
      );
      releases[index]?.();
      await (await answer).finished();
      await afterPageTasks(page);
    };
    if (order === 'oldest first') {
      // The first reload lands first: a later one is out, so its answer is not
      // shown, and the second card's button is still there with its focus.
      await land(0);
      await expect.poll(hasFocus).toBe(true);
      // The second reload takes that button away: focus goes to its card's
      // priority select, not to the page's body.
      await land(1);
      await expect(acknowledge).toHaveCount(0);
      await expect(priority).toBeFocused();
    } else {
      // The newest reload lands first and takes the button away; the older
      // answer, landing last, still shows fb-002 as New, and is not shown, so
      // the button does not come back and focus stays on the priority select.
      await land(1);
      await expect(acknowledge).toHaveCount(0);
      await expect(priority).toBeFocused();
      await land(0);
      await expect(acknowledge).toHaveCount(0);
      await expect(priority).toBeFocused();
    }
    expect(sent).toEqual([
      { id: 'fb-001', body: { status: 'Acknowledged' } },
      { id: 'fb-002', body: { status: 'Acknowledged' } },
    ]);
  });
}

test('the feedback queue keeps its spinner until the newest load answers, when an older one settles first', async ({
  page,
}) => {
  await setupMockApi(page);
  await mockAdminTabs(page);
  // The dev build mounts under StrictMode, so the queue starts two loads. The
  // first answers at once with an empty queue, which is discarded; the
  // second is held.
  let asked = 0;
  let release: (() => void) | undefined;
  await page.route('**/admin/feedback', async (route) => {
    asked += 1;
    if (asked === 1) {
      await route.fulfill({
        status: 200,
        json: [] satisfies FeedbackEntryView[],
      });
      return;
    }
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    await route.fulfill({
      status: 200,
      json: [
        {
          feedback_id: 'fb-001',
          user_id: '00000000-0000-0000-0000-000000000001',
          feedback_type: 'Bug',
          user_message: 'The diary did not load.',
          structured_summary: 'Diary load failure',
          context: {
            screen: 'echo_detail',
            echo_id: null,
            shard_id: null,
            recent_events: [],
          },
          status: 'New',
          priority: null,
          github_issue_url: null,
          resolution_notes: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ] satisfies FeedbackEntryView[],
    });
  });
  const answers = trackAnswers(page, (url) => url.endsWith('/admin/feedback'));
  await page.goto('/');
  await authenticateAdmin(page);
  await page.goto('/admin');
  await page.getByRole('tab', { name: 'Feedback' }).click();
  const feedback = page.getByRole('tabpanel', { name: 'Feedback' });
  await expect.poll(() => release !== undefined).toBe(true);
  expect(asked).toBe(2);
  // The older, discarded answer has been read and handled by the page; the
  // newest is still held.
  await answers.answered(0);
  await expect(feedback.getByRole('status')).toBeVisible();
  await expect(feedback.getByText('No feedback submitted yet.')).toHaveCount(0);
  release?.();
  await expect(feedback.getByText('The diary did not load.')).toBeVisible();
  await expect(feedback.getByRole('status')).toHaveCount(0);
});

test('an older token list load that lands after an Apply does not replace the applied filter’s rows', async ({
  page,
}) => {
  await setupMockApi(page);
  await mockAdminTabs(page);
  // The mount's load (status any) is held; the Apply's load (status revoked)
  // answers at once with no rows; then the mount's answer lands, last.
  let releaseMount!: () => void;
  const mountHeld = new Promise<void>((resolve) => {
    releaseMount = resolve;
  });
  await page.route('**/admin/share/tokens?**', async (route) => {
    const filter = new URL(route.request().url()).searchParams.get('status');
    if (filter === 'revoked') {
      await route.fulfill({
        status: 200,
        json: {
          items: [],
          total: 0,
          limit: 25,
          offset: 0,
        } satisfies AdminShareTokenListResponse,
      });
      return;
    }
    await mountHeld;
    await route.fulfill({
      status: 200,
      json: {
        items: [
          {
            token: 'share-token-001',
            item_kind: 'feed_item',
            item_id: 'feed-001',
            created_by_user_id: '00000000-0000-0000-0000-000000000001',
            include_display_name: false,
            created_at: new Date().toISOString(),
            expires_at: null,
            revoked_at: null,
            revoked_by_user_id: null,
            revocation_reason: null,
          },
        ],
        total: 1,
        limit: 25,
        offset: 0,
      } satisfies AdminShareTokenListResponse,
    });
  });
  // StrictMode mounts the view twice, so the mount makes two held loads.
  const mountLoads = trackAnswers(
    page,
    (url) => url.includes('/admin/share/tokens?') && url.includes('status=any'),
  );
  await page.goto('/');
  await authenticateAdmin(page);
  await page.goto('/admin');
  await page.getByRole('tab', { name: 'Share Tokens' }).click();
  const tokens = page.getByRole('tabpanel', { name: 'Share Tokens' });
  await tokens
    .getByRole('combobox', { name: 'Status', exact: true })
    .selectOption('revoked');
  const applied = page.waitForResponse((resp) =>
    resp.url().includes('status=revoked'),
  );
  await tokens.getByRole('button', { name: 'Apply filters' }).click();
  await applied;
  expect(mountLoads.count()).toBeGreaterThan(0);
  releaseMount();
  // Every mount load's answer is read and handled before the checks.
  await mountLoads.drain();
  await expect(
    tokens.getByText('No share tokens match the current filters.'),
  ).toBeVisible();
  await expect(
    tokens.getByRole('button', { name: 'Revoke', exact: true }),
  ).toHaveCount(0);
});

test("the Reports tab's target type comes from the locale files", async ({
  page,
}) => {
  await setupMockApi(page);
  await markAdminKeys(page);
  const reports = await openAdminTab(page, 'Reports');
  // Both mocked reports are about an Echo. The card draws the target as
  // `admin.reportTargetValue`, so the text before its id is read from it.
  const beforeId = EN.admin.reportTargetValue
    .split('{{id}}')[0]
    .replace('{{label}}', marked('reportTargetEcho'))
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  await expect(reports.getByText(new RegExp(`^${beforeId}`))).toHaveCount(2);
});

test('a Quarantine leaves the Echo quarantined on every report about it, so after a reload the other report offers Restore', async ({
  page,
}) => {
  await setupMockApi(page);
  const bodies = await mockReportResolve(page);
  const reports = await openAdminTab(page, 'Reports');
  await reports
    .getByRole('button', { name: 'Resolve', exact: true })
    .first()
    .click();
  const action = reports.getByRole('combobox', { name: 'Select action' });
  // An Echo that is Active is offered no Restore.
  await expect(action.getByRole('option', { name: 'Restore' })).toHaveCount(0);
  await action.selectOption('Quarantine');
  await reports
    .getByRole('textbox', { name: 'Resolution notes (required)' })
    .fill('Harmful persona');
  await reports.getByRole('button', { name: 'Confirm', exact: true }).click();
  // The queue's heading counts one report once the resolve's answer is in.
  await expect(
    reports.getByRole('heading', { name: 'Report Queue (1)' }),
  ).toBeVisible();
  expect(bodies).toEqual([
    { action: 'Quarantine', resolution: 'Harmful persona' },
  ]);
  await expectOnlyRpt001AfterReload(page);
  const again = page.getByRole('tabpanel', { name: 'Reports' });
  await again.getByRole('button', { name: 'Resolve', exact: true }).click();
  await expect(
    again
      .getByRole('combobox', { name: 'Select action' })
      .getByRole('option', { name: 'Restore' }),
  ).toHaveCount(1);
});

test('the resolve mock answers a second resolve of the same report 409 REPORT_RESOLVED, as the route does', async ({
  page,
}) => {
  await setupMockApi(page);
  const bodies = await mockReportResolve(page);
  await openAdminTab(page, 'Reports');
  const statuses = await page.evaluate(async () => {
    const send = () =>
      fetch('/admin/reports/rpt-002', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'Dismiss', resolution: 'Not spam' }),
      });
    const first = await send();
    const second = await send();
    return {
      first: first.status,
      second: second.status,
      body: (await second.json()) as unknown,
    };
  });
  expect(statuses).toMatchObject({
    first: 200,
    second: 409,
    body: { error: { code: 'REPORT_RESOLVED' } },
  });
  expect(bodies).toEqual([
    { action: 'Dismiss', resolution: 'Not spam' },
    { action: 'Dismiss', resolution: 'Not spam' },
  ]);
  await expectOnlyRpt001AfterReload(page);
});

test('the resolve mock answers a Restore of an Echo that is not quarantined 409 ECHO_NOT_QUARANTINED and keeps the report open, as the route does', async ({
  page,
}) => {
  await setupMockApi(page);
  const bodies = await mockReportResolve(page);
  await openAdminTab(page, 'Reports');
  const answer = await page.evaluate(async () => {
    const res = await fetch('/admin/reports/rpt-002', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'Restore', resolution: 'Not harmful' }),
    });
    return { status: res.status, body: (await res.json()) as unknown };
  });
  expect(answer).toMatchObject({
    status: 409,
    body: { error: { code: 'ECHO_NOT_QUARANTINED' } },
  });
  expect(bodies).toHaveLength(1);
  // Loaded again, the queue still holds both reports.
  const again = await openAdminTab(page, 'Reports');
  await expect(
    again.getByRole('heading', { name: 'Report Queue (2)' }),
  ).toBeVisible();
});

test('the resolve mock answers a Suspend with the Echo Hibernated on every report about it, as the route does', async ({
  page,
}) => {
  await setupMockApi(page);
  const bodies = await mockReportResolve(page);
  await openAdminTab(page, 'Reports');
  const answers = await page.evaluate(async () => {
    const res = await fetch('/admin/reports/rpt-002', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'Suspend', resolution: 'Repeat spam' }),
    });
    const resolved = (await res.json()) as unknown;
    const queue = (await (await fetch('/admin/reports')).json()) as unknown;
    return { status: res.status, resolved, queue };
  });
  // suspend_account hibernates the owner's Active Echoes, and the route
  // reads each report's Echo status after the action.
  expect(answers).toMatchObject({
    status: 200,
    resolved: {
      report_id: 'rpt-002',
      status: 'Resolved',
      target_echo_status: 'Hibernated',
    },
    queue: [
      { report_id: 'rpt-001', target_echo_status: 'Hibernated' },
      { report_id: 'rpt-002', target_echo_status: 'Hibernated' },
    ],
  });
  expect(bodies).toEqual([{ action: 'Suspend', resolution: 'Repeat spam' }]);
  await expectOnlyRpt001AfterReload(page);
});

test('a resolve that ends while another report’s form is open and removes the Resolve button that held focus moves focus to the queue’s heading', async ({
  page,
}) => {
  await setupMockApi(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const bodies = await mockReportResolve(page, { held });
  const reports = await openAdminTab(page, 'Reports');
  // rpt-002, the P0 report, is listed first: its resolve is held.
  await reports
    .getByRole('button', { name: 'Resolve', exact: true })
    .first()
    .click();
  await reports
    .getByRole('textbox', { name: 'Resolution notes (required)' })
    .fill('Spam removed');
  await reports.getByRole('button', { name: 'Confirm', exact: true }).click();
  // While it runs, rpt-001's form opens, and rpt-002's card shows its
  // Resolve button again; focus moves back to that button.
  await reports.getByRole('button', { name: 'Resolve', exact: true }).click();
  const rpt002Resolve = page.locator('[data-resolve-report="rpt-002"]');
  await rpt002Resolve.focus();
  await expect(rpt002Resolve).toBeFocused();
  release();
  const heading = reports.getByRole('heading', { name: 'Report Queue (1)' });
  await expect(heading).toBeVisible();
  await expect(heading).toBeFocused();
  expect(bodies).toEqual([{ action: 'Dismiss', resolution: 'Spam removed' }]);
  await expectOnlyRpt001AfterReload(page);
});

test('a resolve that ends while another report’s form is open leaves that form and its notes', async ({
  page,
}) => {
  await setupMockApi(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const bodies = await mockReportResolve(page, { held });
  const reports = await openAdminTab(page, 'Reports');
  const notes = reports.getByRole('textbox', {
    name: 'Resolution notes (required)',
  });
  // rpt-002, the P0 report, is listed first: its resolve is held.
  await reports
    .getByRole('button', { name: 'Resolve', exact: true })
    .first()
    .click();
  await notes.fill('Spam removed');
  await reports.getByRole('button', { name: 'Confirm', exact: true }).click();
  // While it runs, the other report's form opens empty, not with rpt-002's
  // notes, and takes notes of its own.
  await reports.getByRole('button', { name: 'Resolve', exact: true }).click();
  await expect(notes).toHaveValue('');
  await notes.fill('Checked, not inappropriate');
  release();
  await expect(
    reports.getByRole('heading', { name: 'Report Queue (1)' }),
  ).toBeVisible();
  await expect(notes).toHaveValue('Checked, not inappropriate');
  // Only rpt-002's resolve was sent.
  expect(bodies).toEqual([{ action: 'Dismiss', resolution: 'Spam removed' }]);
  await expectOnlyRpt001AfterReload(page);
});
