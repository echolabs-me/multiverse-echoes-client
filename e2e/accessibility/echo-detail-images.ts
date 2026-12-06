import { expect, type Page } from '@playwright/test';
import type { DiaryEntry } from '../../src/types/api';
import { MOCK_ECHO } from '../helpers';

/** A diary entry with a scene image, in the client's `DiaryEntry` shape,
 *  which the server's diary page sends. */
const DIARY_WITH_SCENE = {
  diary_id: '00000000-0000-0000-0000-0000000000d1',
  echo_id: MOCK_ECHO.echo_id,
  tick_id: 42,
  simulated_date: 'Day 1 Hour 1',
  content: 'The tide brought lanterns to the market today.',
  content_locale: 'en',
  mood: 'Curious',
  location_name: 'The Market',
  shard_id: MOCK_ECHO.current_shard_id,
  nudge_source: null,
  image_url: '/e2e-diary-scene.png',
  created_at: '2026-04-01T00:00:00Z',
} satisfies DiaryEntry;

const PORTRAIT_URL = '/e2e-portrait.png';

/** Make Echo Detail draw every image of its own, before the page opens:
 *  the default mocks give the Echo no portrait and an empty diary, so an
 *  image check would read only the app shell's logo. The Echo gets a
 *  portrait and the diary one entry with a scene image (both local paths;
 *  an image that does not load still keeps its element and its alt). These
 *  routes are added after `setupMockApi`'s and so answer first. */
export async function mockEchoDetailImages(page: Page) {
  await page.route('**/echoes/*', (route) => {
    if (route.request().resourceType() === 'document') {
      return route.fallback();
    }
    return route.fulfill({
      status: 200,
      json: { ...MOCK_ECHO, avatar_url: PORTRAIT_URL },
    });
  });
  await page.route('**/echoes/*/diary?**', (route) =>
    route.fulfill({
      status: 200,
      json: { data: [DIARY_WITH_SCENE], next_cursor: null },
    }),
  );
}

/** On an open Echo Detail with `mockEchoDetailImages`, wait until each
 *  image the page draws is there: the header's portrait (inside the button
 *  that opens it full size), the full-size portrait that button opens, and
 *  the diary scene, with the entry's date read as the server sends it. */
export async function expectEchoDetailImagesDrawn(page: Page) {
  const portraitButton = page.getByRole('button', {
    name: 'View full-size portrait',
  });
  await expect(
    portraitButton.locator(`img[src="${PORTRAIT_URL}"]`),
    'Echo Detail: the header portrait drew',
  ).toBeVisible();
  await portraitButton.click();
  await expect(
    page.locator(
      `img[src="${PORTRAIT_URL}"][alt="${MOCK_ECHO.name} portrait, full size"]`,
    ),
    'Echo Detail: the full-size portrait drew',
  ).toBeVisible();
  await expect(
    page.locator(`img[src="${DIARY_WITH_SCENE.image_url}"]`),
    'Echo Detail: the diary scene drew',
  ).toHaveCount(1);
  // The entry's date is the server's "Day N Hour H", so the page draws it
  // through diary.dayHour rather than its raw-string fallback.
  await expect(
    page.getByText(/^Day 1 Hour 1 — /),
    "Echo Detail: the diary entry's date drew as Day 1 Hour 1",
  ).toBeVisible();
}
