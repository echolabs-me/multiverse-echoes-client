/**
 * R797: the admin dashboard's controls that cannot act keep a keyboard
 * user's focus. A control that is disabled loses focus in Chromium, so each
 * is marked `aria-disabled="true"` instead and its handler refuses the
 * press (ME-ACC-001 §4.2). Here, on the mocked server, a report's Confirm
 * whose resolve fails, and the share-token list's Next pressed onto the
 * last page, each keep focus on the pressed control.
 */

import { test, expect, type Page } from './fixtures';
import type { AdminShareTokenListResponse } from '../src/types/generated';
import { setupMockApi, authenticateAdmin, apiError } from './helpers';

async function openAdminTab(page: Page, tab: string) {
  await page.goto('/');
  await authenticateAdmin(page);
  await page.goto('/admin');
  await page.waitForLoadState('networkidle');
  await page.getByRole('tab', { name: tab }).click();
  return page.getByRole('tabpanel', { name: tab });
}

const TOTAL = 30;
const PAGE = 25;

function token(n: number) {
  return {
    token: `share-token-${String(n).padStart(3, '0')}`,
    item_kind: 'feed_item' as const,
    item_id: 'feed-001',
    created_by_user_id: '00000000-0000-0000-0000-000000000001',
    include_display_name: false,
    created_at: '2026-12-01T00:00:00Z',
    expires_at: null,
    revoked_at: null,
    revoked_by_user_id: null,
    revocation_reason: null,
  };
}

test("a report's Confirm whose resolve fails keeps focus", async ({ page }) => {
  await setupMockApi(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/admin/reports/*', async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    await held;
    return route.fulfill({
      status: 500,
      json: apiError(500, 'INTERNAL_ERROR', 'Something went wrong'),
    });
  });
  const reports = await openAdminTab(page, 'Reports');
  await reports
    .getByRole('button', { name: 'Resolve', exact: true })
    .first()
    .click();
  await reports
    .getByRole('textbox', { name: 'Resolution notes (required)' })
    .fill('Spam removed');
  const confirm = reports.getByRole('button', { name: 'Confirm', exact: true });
  await confirm.focus();
  await page.keyboard.press('Enter');
  await expect(confirm).toHaveAttribute('aria-disabled', 'true');
  await expect(confirm).toBeFocused();
  release();
  await expect(confirm).not.toHaveAttribute('aria-disabled');
  await expect(confirm).toBeFocused();
});

test('Next pressed onto the last page of share tokens keeps focus', async ({
  page,
}) => {
  await setupMockApi(page);
  await page.route('**/admin/share/tokens?**', (route) => {
    const offset = Number(
      new URL(route.request().url()).searchParams.get('offset') ?? '0',
    );
    const count = Math.max(0, Math.min(PAGE, TOTAL - offset));
    return route.fulfill({
      status: 200,
      json: {
        items: Array.from({ length: count }, (_, i) => token(offset + i + 1)),
        total: TOTAL,
        limit: PAGE,
        offset,
      } satisfies AdminShareTokenListResponse,
    });
  });
  const tokens = await openAdminTab(page, 'Share Tokens');
  const next = tokens.getByRole('button', { name: 'Next', exact: true });
  await expect(next).not.toHaveAttribute('aria-disabled');
  await next.focus();
  await page.keyboard.press('Enter');
  await expect(tokens.getByText('Showing 26–30 of 30')).toBeVisible();
  await expect(next).toHaveAttribute('aria-disabled', 'true');
  await expect(next).toBeFocused();
  // A second press on the last page is refused and focus stays.
  await page.keyboard.press('Enter');
  await expect(next).toBeFocused();
});
