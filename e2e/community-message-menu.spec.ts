/**
 * R811.4: a community message's Edit and Delete menu is drawn on every
 * message the caller may edit or delete, and made transparent, so its
 * buttons stay in the tab order: a Tab onto the menu's button shows it
 * (`group-focus-within/msg:opacity-100`), and Edit, reached by Tab once the
 * menu is open, is shown too. On `main`'s `hidden group-hover:flex` the
 * button was never in the tab order.
 */

import { test, expect, type Page, type Route } from './fixtures';
import type { ChannelMessageResponse } from '../src/types/generated';
import { setupMockApi, authenticateUser, MOCK_USER } from './helpers';

const OWN: ChannelMessageResponse = {
  message_id: 'msg-own-001',
  channel_id: 'ch-001',
  author_id: MOCK_USER.user_id,
  author_display_name: MOCK_USER.display_name,
  author_removed: false,
  external_author_name: null,
  content: 'my own message',
  message_type: 'UserMessage',
  created_at: new Date().toISOString(),
  edited_at: null,
  is_edited: false,
  can_edit: true,
  can_delete: true,
  image_url: null,
  poll_data: null,
  owner_is_founding_echo: false,
};

/** The focused element's accessible label or text, and the computed opacity
 *  of the message menu's wrapper around it (or null when it is in none). */
async function focused(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    const actions = document.querySelector<HTMLElement>(
      '[aria-label="Message actions"]',
    );
    const wrapper = actions?.parentElement ?? null;
    return {
      label: el?.getAttribute('aria-label') ?? el?.textContent?.trim() ?? '',
      opacity:
        wrapper && el && wrapper.contains(el)
          ? getComputedStyle(wrapper).opacity
          : null,
    };
  });
}

/** Presses Tab until the focused element's label is `label`, at most `max`
 *  times, and answers what is then focused. */
async function tabTo(page: Page, label: string, max: number) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    const now = await focused(page);
    if (now.label === label) return now;
  }
  return focused(page);
}

test("a Tab reaches a message's menu and its Edit, and the menu is then shown", async ({
  page,
}) => {
  await setupMockApi(page);
  const answer = (route: Route) =>
    route.fulfill({
      status: 200,
      json: { data: [OWN], next_cursor: null },
    });
  await page.route('**/channels/*/messages', answer);
  await page.route('**/channels/*/messages?**', answer);
  await page.goto('/');
  await authenticateUser(page);
  await page.goto('/community');
  await expect(page.getByText('my own message')).toBeVisible();

  const onActions = await tabTo(page, 'Message actions', 80);
  expect(onActions, 'a Tab onto the menu button shows the menu').toEqual({
    label: 'Message actions',
    opacity: '1',
  });

  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Edit' })).toBeVisible();
  const onEdit = await tabTo(page, 'Edit', 3);
  expect(onEdit, 'a Tab reaches Edit, and the menu stays shown').toEqual({
    label: 'Edit',
    opacity: '1',
  });
});
