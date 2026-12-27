/**
 * Phase 4 Acceptance E2E Tests
 *
 * Tests covering the Phase 4 acceptance criteria from ME-RMP-001, with
 * one more for the phone's Oracle dialog (test 2b).
 * All tests run against a mock API (no live engine needed).
 *
 * Reference: ME-RMP-001 Phase 4 acceptance tests, ME-DXG-001 §13.3.
 */

import { readFile } from 'node:fs/promises';
import { test, expect } from './fixtures';
import {
  setupMockApi,
  authenticateUser,
  authenticateAdmin,
  MOCK_ECHO,
  MOCK_LEGACY_EXPORT,
  tabSnapshot,
  describeTabPress,
} from './helpers';

// --- Test 1: Registration ---
test('registration posts what was typed and goes to the verify-pending page', async ({
  page,
}) => {
  await setupMockApi(page);

  // Start at language selection. Its tiles float unless the reader asks
  // for reduced motion, and a tile that keeps moving never passes the
  // click's stability check, so the page is opened with reduced motion.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/language');
  await page.getByRole('option', { name: 'Select English' }).click();

  // Navigate to register
  await page.goto('/register');

  // Fill registration form: the closed beta asks for an invite code, and
  // the password is typed twice
  await page.getByLabel('Invite Code').fill('ME-ABC12345');
  await page.getByLabel('Email').fill('new@echolabs.me');
  await page.getByLabel('Display Name').fill('TestUser');
  await page.getByLabel('Password', { exact: true }).fill('SecurePassword123!');
  await page.getByLabel('Confirm password').fill('SecurePassword123!');

  // Accept the Terms of Service and the Privacy Policy, each its own box
  await page
    .getByRole('checkbox', { name: 'I agree to the Terms of Service' })
    .check();
  await page
    .getByRole('checkbox', { name: 'I agree to the Privacy Policy' })
    .check();

  // Submit: the form posts what was typed
  const registered = page.waitForRequest('**/auth/register');
  await page.click('button[type="submit"]');
  expect((await registered).postDataJSON()).toMatchObject({
    email: 'new@echolabs.me',
    display_name: 'TestUser',
    invite_code: 'ME-ABC12345',
    tos_accepted: true,
    privacy_accepted: true,
  });

  // The register mock's account is not verified yet (`email_verified:
  // false`), so the page sends it to verify its email.
  await expect(page).toHaveURL(/\/verify-pending$/);
});

// --- Test 2: Oracle context-aware ---
test('Oracle responds with context about current Echo', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);

  // On the Echo's page, the question carries that Echo as its context.
  await page.goto(`/echoes/${MOCK_ECHO.echo_id}`);
  await page.waitForLoadState('networkidle');

  // The Oracle sidebar is open beside every app page
  await page
    .getByRole('textbox', { name: 'Ask the Oracle...' })
    .fill('Why is she curious?');
  const asked = page.waitForRequest('**/oracle/ask');
  await page.getByRole('button', { name: 'Send to Oracle' }).click();
  expect((await asked).postDataJSON()).toMatchObject({
    question: 'Why is she curious?',
    context: {
      echo_id: MOCK_ECHO.echo_id,
      screen: `/echoes/${MOCK_ECHO.echo_id}`,
    },
  });

  // The Oracle's answer names the Echo
  await expect(page.getByText(/Luna is feeling curious/)).toBeVisible();
});

// --- Test 2b: the phone's Oracle dialog keeps its newest answer in reach ---
test("on a phone, the Oracle dialog's list scrolls so the newest answer and the input stay on screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  await page.goto(`/echoes/${MOCK_ECHO.echo_id}`);
  await page.waitForLoadState('networkidle');

  await page
    .getByRole('navigation', { name: 'Mobile navigation' })
    .getByRole('button', { name: 'Oracle Assistant' })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Oracle Assistant' });
  const input = dialog.getByRole('textbox', { name: 'Ask the Oracle...' });

  // Six questions and answers are taller than the phone's screen.
  for (let i = 1; i <= 6; i++) {
    await input.fill(`Question number ${i}?`);
    await dialog.getByRole('button', { name: 'Send to Oracle' }).click();
    await expect(dialog.getByText(`Question number ${i}?`)).toBeVisible();
    await expect(dialog.getByText(/Luna is feeling curious/)).toHaveCount(i);
  }
  // The list itself scrolls: it is held to the dialog's height, so its
  // content overflows it, and scrollToEnd has something to scroll.
  const list = dialog.getByLabel('Oracle conversation');
  await expect
    .poll(() => list.evaluate((el) => el.scrollHeight > el.clientHeight), {
      message: 'the Oracle list overflows its own box on a phone',
    })
    .toBe(true);
  await expect(dialog.getByText('Question number 6?')).toBeInViewport();
  await expect(
    dialog.getByText(/Luna is feeling curious/).last(),
  ).toBeInViewport();
  await expect(input).toBeInViewport();
});

// --- Test 3: Search returns results ---
test('search returns results with highlighted snippet', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);

  await page.goto('/search');
  await page.waitForLoadState('networkidle');

  const searchInput = page.getByRole('searchbox', {
    name: 'Search Echoes, diary entries, events, shards...',
  });
  await expect(searchInput).toBeVisible();
  // Each search request the page makes, by the query it carries.
  const queries: (string | null)[] = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.pathname.startsWith('/search/')) {
      queries.push(url.searchParams.get('q'));
    }
  });
  await searchInput.fill('coral reef');
  await searchInput.press('Enter');

  // The one result appears, once, with the query highlighted.
  await expect(page.locator('mark', { hasText: 'coral reef' })).toHaveCount(1);
  // The mock answers whatever is asked, so the query is checked here.
  expect(queries.length).toBeGreaterThan(0);
  expect(new Set(queries)).toEqual(new Set(['coral reef']));
  await expect(
    page.getByRole('button', { name: /Explored a beautiful coral reef/ }),
  ).toHaveCount(1);
});

// --- Test 4: Language selection ---
test('language selection persists locale', async ({ page }) => {
  // Mocks the API and aborts every other HTTP request to another origin (SR51).
  await setupMockApi(page);
  // Clear localStorage to simulate first launch
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());

  // The tiles float unless reduced motion is asked for (see test 1).
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/language');
  await page.getByRole('option', { name: 'Select English' }).click();

  // Locale should be persisted
  const locale = await page.evaluate(() => localStorage.getItem('locale'));
  expect(locale).toBe('en');
});

// --- Test 5: Language change in Settings ---
test('language section visible in Settings appearance', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);

  await page.goto('/settings');
  await page.waitForLoadState('networkidle');

  // Click Appearance tab
  await page.getByRole('tab', { name: 'Appearance' }).click();

  // Its language select shows the user's locale
  await expect(page.getByRole('combobox', { name: 'Language' })).toHaveValue(
    'en',
  );
});

// --- Test 6: Keyboard navigation ---
test('all interactive elements reachable via keyboard', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);

  await page.goto('/dashboard');
  await page.waitForLoadState('networkidle');

  // Tab once round the page, from the top until focus leaves it, marking
  // each element Tab reaches and keeping its outline and box-shadow as Tab
  // left them, with whether it matched :focus-visible. A failure's message
  // lists, in order, each element Tab reached, and the page's tab state
  // before and after the press that left the page (R752.2).
  const reached: string[] = [];
  let lastPress = '';
  for (let i = 0; i < 80; i++) {
    const before = await tabSnapshot(page, 'before');
    await page.keyboard.press('Tab');
    const step = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const styles = window.getComputedStyle(el);
      el.dataset.e2eReached = 'true';
      el.dataset.e2eFocused = JSON.stringify({
        visible: el.matches(':focus-visible'),
        outline:
          styles.outlineStyle !== 'none' && styles.outlineWidth !== '0px'
            ? styles.outline
            : 'none',
        shadow: styles.boxShadow,
      });
      const testId = el.getAttribute('data-testid');
      const label =
        el.getAttribute('aria-label') ??
        (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
      const href = el.getAttribute('href');
      return `${el.tagName}${testId ? `[data-testid=${testId}]` : ''} "${label}"${href ? ` href=${href}` : ''}`;
    });
    if (step === null) {
      lastPress = describeTabPress(before, await tabSnapshot(page, 'after'));
      break;
    }
    reached.push(step);
  }
  expect(
    reached.length,
    `Tab reached ${reached.length}: ${reached.map((r, i) => `${i + 1}. ${r}`).join('; ')}; then focus left the page at press ${reached.length + 1}: ${lastPress}`,
  ).toBeGreaterThan(10);

  // Every element Tab reached shows where focus is: focused, it matched
  // :focus-visible and had an outline or a box-shadow it does not have now,
  // with focus gone from it. A resting shadow is not a focus indicator.
  const noIndicator = await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    return [...document.querySelectorAll<HTMLElement>('[data-e2e-reached]')]
      .filter((el) => {
        const focused = JSON.parse(el.dataset.e2eFocused ?? '{}') as {
          visible: boolean;
          outline: string;
          shadow: string;
        };
        const rest = window.getComputedStyle(el);
        const restOutline =
          rest.outlineStyle !== 'none' && rest.outlineWidth !== '0px'
            ? rest.outline
            : 'none';
        const outlineShows =
          focused.outline !== 'none' && focused.outline !== restOutline;
        const shadowShows =
          focused.shadow !== 'none' && focused.shadow !== rest.boxShadow;
        return !(focused.visible && (outlineShows || shadowShows));
      })
      .map(
        (el) =>
          `${el.tagName}: ${(el.getAttribute('aria-label') || el.textContent || '').trim()}`,
      );
  });
  expect(noIndicator).toEqual([]);

  // Every control on the page that a person can use was reached: each
  // visible, enabled link, button and field, and each other element in the
  // tab order. A `tabindex="-1"` on one counts as missed (a mouse reaches it,
  // Tab does not) unless it is a roving-tabindex member, one whose
  // composite widget (tablist, radiogroup, menu, menubar, toolbar, listbox,
  // grid, tree) Tab reached through another member. A native radio counts
  // as reached when Tab reached any radio of its group, as the browser
  // tabs to one radio of a group (ARIA Authoring Practices, keyboard
  // navigation inside components).
  const missed = await page.evaluate(() => {
    const isReached = (el: Element) =>
      (el as HTMLElement).dataset.e2eReached === 'true';
    const composite =
      '[role="tablist"], [role="radiogroup"], [role="menu"], [role="menubar"], [role="toolbar"], [role="listbox"], [role="grid"], [role="tree"]';
    return [
      ...document.querySelectorAll<HTMLElement>(
        'a[href], button, input, select, textarea, [tabindex]',
      ),
    ]
      .filter((el) => {
        if (isReached(el)) return false;
        if ((el as HTMLButtonElement).disabled) return false;
        if (!el.checkVisibility({ visibilityProperty: true })) return false;
        if (el.closest('[inert], [aria-hidden="true"]')) return false;
        const native = el.matches('a[href], button, input, select, textarea');
        if (el.getAttribute('tabindex') === '-1') {
          if (!native) return false;
          const widget = el.closest(composite);
          if (
            widget &&
            [...widget.querySelectorAll('[data-e2e-reached]')].length > 0
          )
            return false;
        }
        if (el instanceof HTMLInputElement && el.type === 'radio' && el.name) {
          const scope = el.form ?? document;
          const group = [
            ...scope.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
          ].filter((r) => r.name === el.name && r.form === el.form);
          if (group.some(isReached)) return false;
        }
        return true;
      })
      .map(
        (el) =>
          `${el.tagName}: ${(el.getAttribute('aria-label') || el.textContent || '').trim()}`,
      );
  });
  expect(missed).toEqual([]);
});

// --- Test 7: Admin report queue ---
test('admin sees report queue with actions', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateAdmin(page);

  await page.goto('/admin');
  await page.waitForLoadState('networkidle');

  // The Reports tab lists both mocked reports, the P0 one first though it is
  // the older, and each with its Resolve action.
  await page.getByRole('tab', { name: 'Reports' }).click();
  const panel = page.getByRole('tabpanel', { name: 'Reports' });
  await expect(panel.getByText('Report Queue (2)')).toBeVisible();
  await expect(panel.getByText(/^(Spam|Inappropriate content)$/)).toHaveText([
    'Spam',
    'Inappropriate content',
  ]);
  await expect(panel.getByRole('button', { name: 'Resolve' })).toHaveCount(2);
});

// --- Test 8: Theme toggle ---
test('theme toggle switches between dark and light', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);

  await page.goto('/settings');
  await page.waitForLoadState('networkidle');

  await page.getByRole('tab', { name: 'Appearance' }).click();

  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await expect(root).toHaveAttribute('data-theme', 'light');
});

// --- Test 9: Direct Echo Conversation ---
test('can send message in Echo conversation', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);

  // The mock user is on Core, so the conversation is open
  await page.goto(`/echoes/${MOCK_ECHO.echo_id}/talk`);
  await page.waitForLoadState('networkidle');

  await page
    .getByRole('textbox', { name: 'Say something to your Echo...' })
    .fill('How are you feeling today?');
  const sent = page.waitForRequest(
    (r) =>
      r.method() === 'POST' &&
      /\/conversations\/[^/]+\/messages$/.test(r.url()),
  );
  await page.getByRole('button', { name: 'Send to Echo' }).click();
  // The mock answers whatever is sent, so the message is checked here.
  expect((await sent).postDataJSON()).toEqual({
    content: 'How are you feeling today?',
  });

  // The Echo's answer appears
  await expect(page.getByText(/ocean currents/)).toBeVisible();
});

// --- Test 10: Story export ---
test('story export modal opens with format selection', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);

  await page.goto(`/echoes/${MOCK_ECHO.echo_id}`);
  await page.waitForLoadState('networkidle');

  // Export lives in the Echo's "More actions" menu
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'Export Story' }).click();

  // The modal offers the formats and carries the AI disclaimer
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Plain Text', { exact: true })).toBeVisible();
  await expect(
    dialog.getByText(/autonomously generated by an AI simulation/),
  ).toBeVisible();
});

// --- Test 11: Data export request ---
test('data export downloads the account data', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);

  await page.goto('/settings');
  await page.waitForLoadState('networkidle');

  await page.getByRole('tab', { name: 'Privacy' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export My Data' }).click();

  // The account data downloads as one JSON file, whole, and the page says so
  const file = await download;
  expect(file.suggestedFilename()).toBe('multiverse-echoes-export.json');
  const saved = await file.path();
  expect(JSON.parse(await readFile(saved, 'utf-8'))).toEqual(
    MOCK_LEGACY_EXPORT,
  );
  await expect(page.getByText('Data exported successfully')).toBeVisible();
});

// --- Test 12: API key management (coming in a future update) ---
test('API key section says management is coming and its create button is off', async ({
  page,
}) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);

  await page.goto('/settings');
  await page.waitForLoadState('networkidle');

  // Navigate to API Keys tab
  await page.getByRole('tab', { name: 'API Keys' }).click();

  // The section says key management is coming, and its create button is off
  const panel = page.getByRole('tabpanel');
  await expect(panel.getByRole('heading', { name: 'API Keys' })).toBeVisible();
  await expect(
    panel.getByText('API key management is coming in a future update.'),
  ).toBeVisible();
  await expect(
    panel.getByRole('button', { name: 'Create API Key' }),
  ).toBeDisabled();
});

// --- Test 13: Share flow ---
test('share modal opens with copy and share options', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);

  await page.goto('/feeds/personal');
  await page.waitForLoadState('networkidle');

  // The feed's one item has a Share button
  await page
    .getByRole('main')
    .getByRole('button', { name: 'Share', exact: true })
    .click();

  // The share modal carries the AI disclaimer
  const dialog = page.getByRole('dialog');
  await expect(
    dialog.getByText(
      'AI-generated content — does not represent real events or people.',
    ),
  ).toBeVisible();
  // Its copy and share options are usable once the share link is made.
  await expect(dialog.getByRole('button', { name: 'Copy link' })).toBeEnabled();
  await expect(
    dialog.getByRole('button', { name: 'Download as image' }),
  ).toBeEnabled();
});

// --- Test 14: the dashboard leads to the Echo's page; the Echoes list ---
test("the dashboard leads to the Echo's page, and the Echoes list renders Echo data from the API", async ({
  page,
}) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);

  // With one Echo the dashboard moves on to that Echo's page.
  await page.goto('/dashboard');
  await expect(page).toHaveURL(`/echoes/${MOCK_ECHO.echo_id}`);
  await page.waitForLoadState('networkidle');

  // Luna's card in the Echoes list shows her data
  const card = page
    .getByRole('complementary', { name: 'Echoes' })
    .getByRole('button', { name: /^Contemplative Luna Contemplative Tick 42/ });
  await expect(card).toBeVisible();

  // The mood dot is named by the mood's label
  await expect(card.getByLabel('Contemplative')).toBeVisible({ timeout: 3000 });
});
