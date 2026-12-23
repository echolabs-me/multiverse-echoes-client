/**
 * WCAG 2.1 AA Accessibility Audit
 *
 * Runs axe-core against client pages, each audit named for the page it
 * reads, and against some pages in more than one state (a tab, a dialog, a
 * banner), with structural checks (skip link, tab order, image alt text,
 * the phone Oracle dialog's focus) beside them.
 * Zero critical and zero serious violations required.
 *
 * Reference: ME-ACC-001 §§8–9, ME-UXF-001 §12.
 */

import { test, expect, type Locator, type Page } from '../fixtures';
import AxeBuilder from '@axe-core/playwright';
import {
  setupMockApi,
  authenticateUser,
  authenticateAdmin,
  expectTabOrderForward,
  MOCK_ECHO,
  settleAnimations,
  markLocaleSelected,
  expectLoaded,
  openEchoDetail,
} from '../helpers';
import {
  expectEchoDetailImagesDrawn,
  mockEchoDetailImages,
} from './echo-detail-images';

// Helper to run axe-core and assert zero critical/serious violations, once
// `drawn` (an element only the page itself draws, not its spinner or error
// state, nor a heading it draws above a spinner) is visible and nothing is
// left loading, so an audit never passes on a page that did not draw. Each
// page is read twice: every rule in the dark theme, then the contrast rule
// in the light one (R840.12). None of this file's pages is a public website
// page, which is dark whatever the theme.
async function auditPage(page: Page, description: string, drawn: Locator) {
  await expect(drawn, `${description}: the page drew`).toBeVisible();
  await expectLoaded(page, description);
  await settleAnimations(page);
  expectNoViolations(
    description,
    await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze(),
  );

  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await root.evaluate((el) => el.setAttribute('data-theme', 'light'));
  await settleAnimations(page);
  expectNoViolations(
    `${description} (light theme)`,
    await new AxeBuilder({ page }).withRules(['color-contrast']).analyze(),
  );
  await root.evaluate((el) => el.setAttribute('data-theme', 'dark'));
}

type AxeResults = Awaited<ReturnType<AxeBuilder['analyze']>>;

function expectNoViolations(description: string, results: AxeResults) {
  const critical = results.violations.filter((v) => v.impact === 'critical');
  const serious = results.violations.filter((v) => v.impact === 'serious');

  if (critical.length > 0 || serious.length > 0) {
    const details = [...critical, ...serious]
      .map(
        (v) =>
          `[${v.impact}] ${v.id}: ${v.description} (${v.nodes.length} nodes)\n` +
          v.nodes
            .map((n) => `  ${n.target.join(' ')}: ${n.failureSummary ?? ''}`)
            .join('\n'),
      )
      .join('\n');
    expect
      .soft(critical.length, `${description}: critical violations\n${details}`)
      .toBe(0);
    expect
      .soft(serious.length, `${description}: serious violations\n${details}`)
      .toBe(0);
  }
}

// --- Pre-auth pages (no login needed) ---

test('a11y: Language Selection', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/language');
  await page.waitForLoadState('networkidle');
  await auditPage(
    page,
    'Language Selection',
    page.getByRole('heading', { level: 1, name: 'MULTIVERSE ECHOES' }),
  );
});

// The language subheader's rotating phrases fade every second, so an audit
// could read one part-way through its fade whenever it ran. Once
// settleAnimations has run, each phrase is only ever fully shown or fully
// transparent, read here every 20 ms across two rotations.
test('after settleAnimations, a rotating phrase is never part-way through a fade', async ({
  page,
}) => {
  await setupMockApi(page);
  await page.goto('/language');
  await page.waitForLoadState('networkidle');
  await settleAnimations(page);
  const opacities = await page.evaluate(async () => {
    const slot = document.querySelector(
      '[data-testid="adaptive-language-subheader"] [data-slot="2"]',
    );
    if (!slot) return null;
    const seen = new Set<string>();
    const until = performance.now() + 2200;
    while (performance.now() < until) {
      seen.add(getComputedStyle(slot).opacity);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return [...seen].sort();
  });
  expect(opacities).toEqual(['0', '1']);
});

test('a11y: Register', async ({ page }) => {
  await setupMockApi(page);
  // With no locale chosen, /register sends the visitor to /language.
  await markLocaleSelected(page);
  await page.goto('/register');
  await page.waitForLoadState('networkidle');
  await auditPage(
    page,
    'Register',
    page.getByRole('heading', { level: 1, name: 'Create Account' }),
  );
});

test('a11y: Log In', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await auditPage(
    page,
    'Log In',
    page.getByRole('heading', {
      level: 1,
      name: 'Sign in to Multiverse Echoes',
    }),
  );
});

test('a11y: Verify Pending', async ({ page }) => {
  await setupMockApi(page);
  // The page names the address it sent to, which the register form passes
  // it, so the audit reaches it the way a registrant does.
  await markLocaleSelected(page);
  await page.goto('/register');
  await page.getByLabel('Invite Code').fill('ME-ABC12345');
  await page.getByLabel('Email').fill('new@echolabs.me');
  await page.getByLabel('Display Name').fill('TestUser');
  await page.getByLabel('Password', { exact: true }).fill('SecurePassword123!');
  await page.getByLabel('Confirm password').fill('SecurePassword123!');
  await page
    .getByRole('checkbox', { name: 'I agree to the Terms of Service' })
    .check();
  await page
    .getByRole('checkbox', { name: 'I agree to the Privacy Policy' })
    .check();
  await page.getByRole('button', { name: 'Create Account' }).click();
  await expect(page).toHaveURL(/\/verify-pending$/);
  await page.waitForLoadState('networkidle');
  await auditPage(
    page,
    'Verify Pending',
    page.getByText('We sent a verification email to new@echolabs.me.'),
  );
});

test('a11y: Verified', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/verified');
  await page.waitForLoadState('networkidle');
  await auditPage(
    page,
    'Verified',
    page.getByRole('heading', { level: 1, name: "You're in!" }),
  );
});

// --- Onboarding pages ---

test('a11y: Onboarding Welcome', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  await page.goto('/onboarding/welcome');
  await page.waitForLoadState('networkidle');
  await auditPage(
    page,
    'Onboarding Welcome',
    page.getByRole('heading', {
      level: 1,
      name: 'Welcome to Multiverse Echoes',
    }),
  );
});

test('a11y: Onboarding Profile', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  await page.goto('/onboarding/profile');
  await page.waitForLoadState('networkidle');
  await auditPage(
    page,
    'Onboarding Profile',
    page.getByRole('heading', { level: 1, name: 'Set up your profile' }),
  );
});

test('a11y: Echo Creation', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  await page.goto('/onboarding/create-echo');
  await page.waitForLoadState('networkidle');
  await auditPage(
    page,
    'Echo Creation',
    page.getByRole('heading', { level: 1, name: 'Create Your Echo' }),
  );
});

// --- Main app pages ---

test('a11y: Dashboard', async ({ page }) => {
  await setupMockApi(page);
  // With an Echo the dashboard moves on to that Echo's page (audited as Echo
  // Detail), so the dashboard's own page is its empty state, with none.
  await page.route('**/echoes', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ status: 200, json: [] })
      : route.fallback(),
  );
  await page.goto('/');
  await authenticateUser(page);
  await page.goto('/dashboard');
  await page.waitForLoadState('networkidle');
  await expect(page).toHaveURL(/\/dashboard$/);
  await auditPage(
    page,
    'Dashboard',
    page.getByText('Your multiverse is empty'),
  );
});

test('a11y: Echo Detail', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  await page.goto(`/echoes/${MOCK_ECHO.echo_id}`);
  await page.waitForLoadState('networkidle');
  await auditPage(
    page,
    'Echo Detail',
    page.getByRole('heading', { level: 2, name: 'Diary' }),
  );
});

test('a11y: Echo Conversation', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  await page.goto(`/echoes/${MOCK_ECHO.echo_id}/talk`);
  await page.waitForLoadState('networkidle');
  await auditPage(
    page,
    'Echo Conversation',
    // The empty conversation's prompt, drawn once the conversation has
    // started (the header's name is drawn from the Echo alone, and stays
    // when starting fails).
    page.getByText(
      "Start a conversation with your Echo. They'll respond in character.",
    ),
  );
});

test('a11y: Shard View', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  const feed = page.waitForResponse((r) =>
    /\/feeds\/shard\/[^/?]+\?limit=/.test(r.url()),
  );
  await page.goto('/shards/00000000-0000-0000-0000-000000000020');
  expect((await feed).headers()['content-type']).toContain('application/json');
  await page.waitForLoadState('networkidle');
  // The page drew the mocked shard, not its error state.
  await auditPage(
    page,
    'Shard View',
    page.getByRole('heading', { level: 1, name: 'Cyber-Tokyo 2045' }),
  );
});

test('a11y: Shard Browser', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  await page.goto('/shards/browse');
  await page.waitForLoadState('networkidle');
  await auditPage(
    page,
    'Shard Browser',
    // A shard's card, drawn once the list has loaded (the heading is drawn
    // above the list's spinner).
    page.getByRole('heading', { level: 3, name: 'Cyber-Tokyo 2045' }),
  );
});

test('a11y: Personal Feed', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  await page.goto('/feeds/personal');
  await page.waitForLoadState('networkidle');
  await auditPage(
    page,
    'Personal Feed',
    // The feed's diary item, drawn once the feed has loaded (a role query
    // leaves out the copy in the item's closed dialog).
    page.getByRole('paragraph').filter({
      hasText:
        'Today I explored a beautiful coral reef near the underwater city.',
    }),
  );
});

test('a11y: Social Feed', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  // The page reads the feed with a query; the mocks answer it with JSON, so
  // the audit reads the feed's empty state and not a spinner that never stops.
  const feed = page.waitForResponse((r) =>
    /\/feeds\/social\?limit=/.test(r.url()),
  );
  await page.goto('/feeds/social');
  expect((await feed).headers()['content-type']).toContain('application/json');
  await page.waitForLoadState('networkidle');
  await auditPage(
    page,
    'Social Feed',
    page.getByText('Your social feed is quiet'),
  );
});

test('a11y: Community', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  // The page reads its channel's messages with a query; the mocks answer it
  // with JSON, so no error toast is audited in place of the page (on a
  // loaded machine the toasts' entrance fade failed the contrast check).
  const messages = page.waitForResponse((r) =>
    /\/channels\/ch-001\/messages\?limit=/.test(r.url()),
  );
  await page.goto('/community');
  expect((await messages).headers()['content-type']).toContain(
    'application/json',
  );
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await auditPage(
    page,
    'Community',
    // The channel's empty message list, drawn once the channels and the
    // first channel's messages have loaded (the "Channels" heading is drawn
    // above the list's spinner).
    page.getByText('No messages yet. Be the first to say something.'),
  );
});

test('a11y: Notifications', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  await page.goto('/notifications');
  await page.waitForLoadState('networkidle');
  await auditPage(
    page,
    'Notifications',
    // The list's empty state, drawn once the notifications have loaded.
    page.getByRole('heading', { name: 'All caught up' }),
  );
});

test('a11y: Settings', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  await page.goto('/settings');
  await page.waitForLoadState('networkidle');
  await auditPage(
    page,
    'Settings',
    page.getByRole('heading', { level: 1, name: 'Settings' }),
  );
});

test('a11y: Delete Account', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  await page.goto('/settings/delete-account');
  await page.waitForLoadState('networkidle');
  await auditPage(
    page,
    'Delete Account',
    page.getByRole('heading', { level: 1, name: 'Delete Account' }),
  );
});

test('a11y: Search', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  await page.goto('/search');
  await page.waitForLoadState('networkidle');
  await auditPage(
    page,
    'Search',
    page.getByRole('searchbox', {
      name: 'Search Echoes, diary entries, events, shards...',
    }),
  );
});

// ME-UXF-001 §8.2 — UserProfilePage. Three render branches: Public,
// FriendsOnly (gated, viewer-not-mutual), Private. The setupMockApi
// route handler reads `?visibility=` to switch the served profile_visibility
// field, so each branch is exercised against the same target user_id.
const TARGET_PROFILE_ID = '22222222-2222-2222-2222-222222222222';

test('a11y: User Profile (Public)', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  // No query string → setupMockApi defaults to Public.
  await page.goto(`/users/${TARGET_PROFILE_ID}`);
  await page.waitForLoadState('networkidle');
  await auditPage(
    page,
    'User Profile (Public)',
    page.getByRole('heading', { level: 2, name: 'Bio' }),
  );
});

test('a11y: User Profile (FriendsOnly hidden)', async ({ page }) => {
  await setupMockApi(page);
  // Override the /users/* handler to serve FriendsOnly + non-mutual.
  // Document navigations fall through to the SPA shell — see the
  // comment on the same guard inside `setupMockApi`.
  await page.route('**/users/' + TARGET_PROFILE_ID, (route) => {
    if (route.request().resourceType() === 'document') {
      return route.fallback();
    }
    return route.fulfill({
      status: 200,
      json: {
        user_id: TARGET_PROFILE_ID,
        display_name: 'A11y Bob',
        bio: null,
        avatar_url: null,
        profile_visibility: 'FriendsOnly',
        account_type: 'Standard',
        subscription_tier: 'Free',
        created_at: '2026-01-01T00:00:00Z',
        mutual_follow: false,
        is_founding_echo: false,
      },
    });
  });
  await page.goto('/');
  await authenticateUser(page);
  await page.goto(`/users/${TARGET_PROFILE_ID}`);
  await page.waitForLoadState('networkidle');
  await auditPage(
    page,
    'User Profile (FriendsOnly hidden)',
    page.getByText('Follow to see more.'),
  );
});

test('a11y: User Profile (Private)', async ({ page }) => {
  await setupMockApi(page);
  await page.route('**/users/' + TARGET_PROFILE_ID, (route) => {
    if (route.request().resourceType() === 'document') {
      return route.fallback();
    }
    return route.fulfill({
      status: 200,
      json: {
        user_id: TARGET_PROFILE_ID,
        display_name: 'A11y Bob',
        bio: null,
        avatar_url: null,
        profile_visibility: 'Private',
        account_type: 'Standard',
        subscription_tier: 'Free',
        created_at: '2026-01-01T00:00:00Z',
        mutual_follow: false,
        is_founding_echo: false,
      },
    });
  });
  await page.goto('/');
  await authenticateUser(page);
  await page.goto(`/users/${TARGET_PROFILE_ID}`);
  await page.waitForLoadState('networkidle');
  await auditPage(
    page,
    'User Profile (Private)',
    page.getByText('This profile is private.'),
  );
});

// MarketplacePage (ME-UXF-001 §8.5). Three render branches: default
// category tab, inventory tab, preview modal open. The preview modal
// case exercises the dialog's focus-trap + aria-labelledby surface
// against axe — the wider lane has zero modal a11y coverage at HEAD.
test('a11y: Marketplace page (default tab)', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  await page.goto('/marketplace');
  await page.waitForLoadState('networkidle');
  await auditPage(
    page,
    'Marketplace page (default tab)',
    // An item's card, drawn only once the catalogue has loaded (the tabs'
    // root is drawn around its error and empty states too).
    page.getByTestId('marketplace-item-preview').first(),
  );
});

test('a11y: Marketplace page (inventory tab)', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  await page.goto('/marketplace');
  await page.waitForLoadState('networkidle');
  await page.getByTestId('marketplace-tab-my-inventory').click();
  await page.waitForLoadState('networkidle');
  await auditPage(
    page,
    'Marketplace page (inventory tab)',
    page.getByText(
      'Your collection is empty. Browse the marketplace to personalise your experience.',
    ),
  );
});

test('a11y: Marketplace page (preview modal open)', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  await page.goto('/marketplace');
  await page.waitForLoadState('networkidle');
  await page.getByTestId('marketplace-item-preview').first().click();
  await auditPage(
    page,
    'Marketplace page (preview modal open)',
    page.getByTestId('marketplace-preview-modal-root'),
  );
});

test('a11y: Admin Dashboard', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateAdmin(page);
  await page.goto('/admin');
  await page.waitForLoadState('networkidle');
  await auditPage(
    page,
    'Admin Dashboard',
    // The dashboard tab's health figures, drawn once the health has loaded.
    page.getByText('Tick Duration'),
  );
});

// --- Structural accessibility checks ---

test('skip link targets main content on Echo Detail', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  await openEchoDetail(page);

  // Focus the skip link directly: its visible-on-focus styles use the CSS
  // `:focus` pseudo, so programmatic focus exercises them too. That Tab
  // reaches it, as every control, is phase4-acceptance.spec.ts's keyboard
  // test.
  // Activating it must move focus into `<main id="main-content">`, which
  // takes focus (tabIndex -1, AppLayout.tsx).
  const skipLink = page.locator('a[href="#main-content"]');
  await skipLink.focus();
  await expect(skipLink).toBeFocused();
  await skipLink.click();
  await expect(page.locator('#main-content')).toBeFocused();
});

test('Escape closes the phone Oracle dialog', async ({ page }) => {
  // The Oracle opens as a <dialog> only on a phone-narrow viewport: the
  // mobile bottom bar's Oracle button opens it (`md:hidden` keeps both off
  // wider screens, where the Oracle is always in the right pane).
  await page.setViewportSize({ width: 390, height: 844 });
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  await page.goto('/dashboard');
  await page.waitForLoadState('networkidle');

  await page
    .getByRole('navigation', { name: 'Mobile navigation' })
    .getByRole('button', { name: 'Oracle Assistant' })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Oracle Assistant' });
  await expect(dialog).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  // Focus goes back to the button that opened it (ME-ACC-001 §4.2).
  await expect(
    page
      .getByRole('navigation', { name: 'Mobile navigation' })
      .getByRole('button', { name: 'Oracle Assistant' }),
  ).toBeFocused();
});

test("the phone Oracle dialog's Close button closes it and returns focus to its opener", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  await page.goto('/dashboard');
  await page.waitForLoadState('networkidle');

  const opener = page
    .getByRole('navigation', { name: 'Mobile navigation' })
    .getByRole('button', { name: 'Oracle Assistant' });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Oracle Assistant' });
  await expect(dialog).toBeVisible();

  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);
  // As Escape does, the Close button closes the dialog natively, so focus
  // returns to the button that opened it (ME-ACC-001 §4.2), not the page.
  await expect(opener).toBeFocused();
});

test('the phone Oracle dialog closes on a route change and leaves the next page usable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  await page.goto('/dashboard');
  await page.waitForLoadState('networkidle');

  const mobileNav = page.getByRole('navigation', { name: 'Mobile navigation' });
  await mobileNav.getByRole('button', { name: 'Search' }).click();
  await expect(page).toHaveURL(/\/search$/);
  const opener = mobileNav.getByRole('button', { name: 'Oracle Assistant' });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Oracle Assistant' });
  await expect(dialog).toBeVisible();

  // The phone's back button: the route changes while the dialog is open.
  // (The dashboard with one Echo has moved on to that Echo's page.)
  await page.goBack();
  await expect(page).toHaveURL(`/echoes/${MOCK_ECHO.echo_id}`);
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  // The page behind is not left inert: its navigation still takes a click.
  await mobileNav.getByRole('button', { name: 'Search' }).click();
  await expect(page).toHaveURL(/\/search$/);
});

test('the phone Oracle dialog closes on a navigation that keeps the path, such as back from one search to the last', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  await page.goto('/dashboard');
  await page.waitForLoadState('networkidle');

  const mobileNav = page.getByRole('navigation', { name: 'Mobile navigation' });
  await mobileNav.getByRole('button', { name: 'Search' }).click();
  await expect(page).toHaveURL(/\/search$/);
  // A search puts its query in the URL: a new history entry, the same path.
  const box = page.getByRole('searchbox');
  await box.fill('coral');
  await box.press('Enter');
  await expect(page).toHaveURL(/\/search\?q=coral$/);
  await mobileNav.getByRole('button', { name: 'Oracle Assistant' }).click();
  const dialog = page.getByRole('dialog', { name: 'Oracle Assistant' });
  await expect(dialog).toBeVisible();

  // Back to /search: the path is unchanged and only the search differs.
  await page.goBack();
  await expect(page).toHaveURL(/\/search$/);
  await expect(dialog).toHaveCount(0);
  await expect(box).toBeEditable();
  await box.fill('reef');
});

test('the phone Oracle dialog closes when the viewport widens past the phone breakpoint', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  await page.goto('/dashboard');
  await page.waitForLoadState('networkidle');

  await page
    .getByRole('navigation', { name: 'Mobile navigation' })
    .getByRole('button', { name: 'Oracle Assistant' })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Oracle Assistant' });
  await expect(dialog).toBeVisible();

  // A phone turned to landscape: the desktop layout takes over, and the
  // modal dialog must not stay behind it keeping the page inert.
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(dialog).toHaveCount(0);
  // The button that opened it is hidden now, so focus goes to the page's
  // main landmark, not to the body.
  await expect(page.locator('#main-content')).toBeFocused();
  const ask = page.getByRole('textbox', { name: 'Ask the Oracle...' });
  await ask.fill('Where is Luna?');
  await expect(ask).toHaveValue('Where is Luna?');

  // Turned back to portrait, the dialog stays closed until it is opened.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole('navigation', { name: 'Mobile navigation' }),
  ).toBeVisible();
  await expect(dialog).toHaveCount(0);
});

test('Tab order is logical on Echo Detail', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  await openEchoDetail(page);

  // The first fifteen stops of the tab order run forward through the page.
  await expectTabOrderForward(page, 15);
});

test('prefers-reduced-motion sets zero durations', async ({ page }) => {
  // Emulate reduced motion preference
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await setupMockApi(page);
  await page.goto('/');
  await authenticateUser(page);
  await page.goto('/dashboard');
  await page.waitForLoadState('networkidle');

  // Check that CSS animation durations are 0
  const durationFast = await page.evaluate(() =>
    getComputedStyle(document.documentElement)
      .getPropertyValue('--duration-fast')
      .trim(),
  );
  expect(durationFast).toBe('0ms');
});

// ── Lane C Commit 7d — Admin Revenue Dashboard a11y (ME-ACC-001 §§8–9) ──

test('a11y: Admin Revenue Dashboard (billing tab)', async ({ page }) => {
  await setupMockApi(page);
  await page.goto('/');
  await authenticateAdmin(page);
  await page.goto('/admin');
  // Tabs.tsx renders each tab as `<button role="tab">`; getByRole('button')
  // matches by computed role and a button with explicit role="tab" has
  // computed role 'tab', not 'button', so the previous selector never
  // matched and timed out at 30s (Phase 2F-diag-6 §6-D-3). Lane
  // MOCK_SHARD-cleanup Cluster E3.
  await page
    .getByRole('tab', { name: /billing/i })
    .first()
    .click();
  await page.waitForLoadState('networkidle');
  // The audit reads the billing view, not its spinner.
  await auditPage(
    page,
    'Admin Revenue Dashboard (billing tab)',
    page.getByTestId('admin-billing-view-root'),
  );
});

test('a11y: BillingBanner renewal_pending variant', async ({ page }) => {
  await setupMockApi(page);
  await page.route('**/me/billing-health', (route) =>
    route.fulfill({
      status: 200,
      json: {
        crypto_states: [
          {
            user_id: '00000000-0000-0000-0000-000000000001',
            provider: 'nowpayments',
            subscription_started_at: '2026-04-01T00:00:00Z',
            current_period_end: '2026-05-01T00:00:00Z',
            phase: 'renewal_pending',
            grace_period_expires_at: null,
            last_notified_at: null,
            last_notification_phase: null,
            created_at: '2026-04-01T00:00:00Z',
            updated_at: '2026-04-29T00:00:00Z',
          },
        ],
        stripe_status: 'active',
        upcoming_renewal: '2026-05-01T00:00:00Z',
        in_grace_period: false,
        grace_period_ends_at: null,
      },
    }),
  );
  await page.goto('/');
  await authenticateUser(page);
  await page.goto('/dashboard');
  await page.waitForLoadState('networkidle');
  // The audit reads the banner it names, drawn once billing health answers.
  await auditPage(
    page,
    'BillingBanner renewal_pending',
    page.getByTestId('billing-banner-variant-renewal-pending'),
  );
});

test('all images on Echo Detail have alt text', async ({ page }) => {
  await setupMockApi(page);
  await mockEchoDetailImages(page);
  await page.goto('/');
  await authenticateUser(page);
  await openEchoDetail(page);
  // The page's own images, so the check reads more than the shell's logo.
  await expectEchoDetailImagesDrawn(page);

  // Find all img elements and verify they have alt attribute
  const imagesWithoutAlt = await page.evaluate(() => {
    const imgs = document.querySelectorAll('img');
    return Array.from(imgs)
      .filter((img) => !img.hasAttribute('alt'))
      .map((img) => img.src);
  });
  expect(imagesWithoutAlt).toEqual([]);
});
