/**
 * Phase 5 Step 16: Reduced Motion & Polish Audit
 *
 * With prefers-reduced-motion enabled, verifies:
 * - The duration tokens are 0ms and no keyframe animation runs on Echo
 *   Detail
 * - The tick pulse's animation class draws no animation
 * - Shard environments show static fallback
 * - Portrait shows 2D static fallback
 * Then, without it, re-audits the pages listed below with axe-core WCAG 2.1
 * AA (no regressions from 3D additions), and runs structural checks (skip
 * link target and image alt text on Echo Detail, tab order on Settings).
 *
 * Reference: ME-CDS-001 §7.1, ME-ACC-001 §8–9.
 */

import { test, expect, type Locator, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  setupMockApi,
  authenticateUser,
  settleAnimations,
  expectTabOrderForward,
  MOCK_ECHO,
  MOCK_SHARD,
  markLocaleSelected,
  expectLoaded,
  openEchoDetail,
} from '../helpers';
import {
  expectEchoDetailImagesDrawn,
  mockEchoDetailImages,
} from './echo-detail-images';

/** Whether the browser can make a WebGL context: the 3D components fall
 *  back to their static view without one too, so a test that a fallback
 *  shows because of reduced motion first proves WebGL is there. */
async function webglAvailable(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
  });
}

// The signed-in pages the re-audit reads, each with an element only the page
// itself draws (not its spinner or error state, nor a heading it draws above
// a spinner), which the audit waits for, with nothing left loading.
const AUTH_PAGES = [
  {
    path: '/dashboard',
    name: 'Dashboard',
    // With an Echo the dashboard moves on to that Echo's page (Echo Detail,
    // below), so the dashboard's own page is its empty state, with none.
    noEchoes: true,
    drawn: (page: Page) => page.getByText('Your multiverse is empty'),
  },
  {
    path: `/echoes/${MOCK_ECHO.echo_id}`,
    name: 'Echo Detail',
    drawn: (page: Page) =>
      page.getByRole('heading', { level: 2, name: 'Diary' }),
  },
  {
    path: '/shards/browse',
    name: 'Shard Browser',
    // A shard's card: the heading is drawn above the list's spinner.
    drawn: (page: Page) =>
      page.getByRole('heading', { level: 3, name: 'Cyber-Tokyo 2045' }),
  },
  {
    path: '/feeds/personal',
    name: 'Personal Feed',
    // The feed's diary item, drawn once the feed has loaded (a role query
    // leaves out the copy in the item's closed dialog).
    drawn: (page: Page) =>
      page.getByRole('paragraph').filter({
        hasText:
          'Today I explored a beautiful coral reef near the underwater city.',
      }),
  },
  {
    path: '/feeds/social',
    name: 'Social Feed',
    // The feed's empty state, drawn once the feed has loaded.
    drawn: (page: Page) => page.getByText('Your social feed is quiet'),
  },
  {
    path: '/community',
    name: 'Community',
    // The channel's empty message list, drawn once the channels and the
    // first channel's messages have loaded.
    drawn: (page: Page) =>
      page.getByText('No messages yet. Be the first to say something.'),
  },
  {
    path: '/notifications',
    name: 'Notifications',
    // The list's empty state, drawn once the notifications have loaded.
    drawn: (page: Page) => page.getByRole('heading', { name: 'All caught up' }),
  },
  {
    path: '/settings',
    name: 'Settings',
    drawn: (page: Page) =>
      page.getByRole('heading', { level: 1, name: 'Settings' }),
  },
  {
    path: '/search',
    name: 'Search',
    drawn: (page: Page) =>
      page.getByRole('searchbox', {
        name: 'Search Echoes, diary entries, events, shards...',
      }),
  },
];

/** The waitlist count the Waitlist page reads from the waitlist Worker
 *  (`WaitlistPage.tsx`'s `fetchWaitlistCount`), which `setupMockApi` would
 *  abort as another origin's request. */
const WAITLIST_COUNT = { total: 42, unverified: 2, waiting: 30, invited: 10 };

const PUBLIC_PAGES = [
  {
    path: '/language',
    name: 'Language Selection',
    drawn: (page: Page) =>
      page.getByRole('heading', { level: 1, name: 'MULTIVERSE ECHOES' }),
  },
  {
    path: '/register',
    name: 'Register',
    // With no locale chosen, /register sends the visitor to /language.
    localeSelected: true,
    drawn: (page: Page) =>
      page.getByRole('heading', { level: 1, name: 'Create Account' }),
  },
  {
    path: '/waitlist',
    name: 'Waitlist',
    // The count banner's number, drawn once the waitlist's count answers
    // (mocked in the audit below); before it, or when the count fails, it
    // shows "—".
    waitlistCount: true,
    drawn: (page: Page) =>
      page.getByText(String(WAITLIST_COUNT.total), { exact: true }),
  },
];

// --- Reduced Motion Tests ---

test.describe('Reduced Motion', () => {
  /* `test.use({ reducedMotion: 'reduce' })` at describe level set the
     option on the BrowserContext at creation time, but did not reliably
     propagate to the navigated page's media-query state — the parallel
     test `prefers-reduced-motion sets zero durations` in
     axe-audit.spec.ts used `await page.emulateMedia(...)` inline and PASSED
     against the same CSS files, while every test in this describe
     FAILED with the test.use approach (Phase 2F-diag-6 §6-B-5). Each
     test now calls `page.emulateMedia({ reducedMotion: 'reduce' })`
     before any navigation so the @media query fires when the page CSS
     is evaluated (Lane MOCK_SHARD-cleanup Cluster D1), except "tick pulse
     is disabled", which switches the setting after the page has loaded
     and reads the element's computed style again after each switch. */

  test('CSS duration tokens are set to 0ms', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await setupMockApi(page);
    await page.goto('/language');
    await page.waitForLoadState('networkidle');

    const durations = await page.evaluate(() => {
      const root = document.documentElement;
      const style = getComputedStyle(root);
      return {
        fast: style.getPropertyValue('--duration-fast').trim(),
        normal: style.getPropertyValue('--duration-normal').trim(),
        slow: style.getPropertyValue('--duration-slow').trim(),
      };
    });

    expect(durations.fast).toBe('0ms');
    expect(durations.normal).toBe('0ms');
    expect(durations.slow).toBe('0ms');
  });

  test('no keyframe animations running on Echo Detail', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await setupMockApi(page);
    await page.goto('/');
    await authenticateUser(page);
    await openEchoDetail(page);

    // Every animated element runs each of its animations for no longer than
    // the reduced-motion override's 0.01ms (src/styles/global.css). The
    // browser gives a computed duration in seconds ("0.00001s"), and a
    // comma-separated list when an element has more than one animation, so
    // each value is read with its unit.
    const animatedElements = await page.evaluate(() => {
      const OVERRIDE_MS = 0.01;
      const toMs = (value: string): number => {
        const v = value.trim();
        if (v.endsWith('ms')) return parseFloat(v);
        if (v.endsWith('s')) return parseFloat(v) * 1000;
        return Number.NaN;
      };
      const all = document.querySelectorAll('*');
      const animated: Array<{ tag: string; name: string; duration: string }> =
        [];
      for (const el of all) {
        const style = getComputedStyle(el);
        const name = style.animationName;
        const duration = style.animationDuration;
        if (!name || name === 'none') continue;
        const tooLong = duration.split(',').some((d) => {
          const ms = toMs(d);
          // A value with no unit this reads is reported, never let through.
          return !(ms <= OVERRIDE_MS + 1e-9);
        });
        if (tooLong) animated.push({ tag: el.tagName, name, duration });
      }
      return animated;
    });

    expect(
      animatedElements,
      `Found animated elements with reduced-motion enabled: ${JSON.stringify(animatedElements)}`,
    ).toHaveLength(0);
  });

  test('tick pulse is disabled', async ({ page }) => {
    await setupMockApi(page);
    await page.goto('/language');
    await expect(
      page.getByRole('heading', { level: 1, name: 'MULTIVERSE ECHOES' }),
    ).toBeVisible();

    // No page mounts TickPulse yet, so the test draws the element it draws
    // while pulsing (`TickPulse.tsx`, class `animate-tick-pulse`) and reads
    // the animation the page's stylesheet gives it.
    const pulseAnimation = () =>
      page.evaluate(() => {
        let el = document.getElementById('tick-pulse-probe');
        if (!el) {
          el = document.createElement('div');
          el.id = 'tick-pulse-probe';
          el.className = 'animate-tick-pulse';
          document.body.append(el);
        }
        return getComputedStyle(el).animationName;
      });

    // Without reduced motion the class draws the pulse, so the check below
    // reads a class that carries an animation.
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    expect(await pulseAnimation()).toBe('tick-pulse');

    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await pulseAnimation()).toBe('none');
  });

  test('3D portrait shows 2D static fallback', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await setupMockApi(page);
    await page.goto('/');
    await authenticateUser(page);
    await page.goto(`/echoes/${MOCK_ECHO.echo_id}`);
    expect(
      await webglAvailable(page),
      'WebGL is available, so only reduced motion can draw the fallback',
    ).toBe(true);

    // With reduced motion, EchoPortrait3D draws its StaticFallback (the
    // Echo's initial on a gradient), and no WebGL canvas inside it.
    const portrait = page.getByRole('img', {
      name: new RegExp(`^${MOCK_ECHO.name} portrait, mood: `),
    });
    await expect(portrait).toBeVisible();
    await expect(portrait).toHaveText(MOCK_ECHO.name[0]);
    await expect(portrait.locator('canvas')).toHaveCount(0);
  });

  test('Shard environment shows static fallback', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await setupMockApi(page);
    await page.goto('/');
    await authenticateUser(page);
    await page.goto(`/shards/${MOCK_SHARD.shard_id}`);
    expect(
      await webglAvailable(page),
      'WebGL is available, so only reduced motion can draw the fallback',
    ).toBe(true);

    // ShardViewPage draws ShardEnvironment3D behind the shard; with reduced
    // motion it is the StaticFallback gradient, and no WebGL canvas.
    await expect(
      page.getByRole('heading', { name: MOCK_SHARD.name }),
    ).toBeVisible();
    await expect(page.locator('.me-mood-gradient')).toHaveCount(1);
    await expect(page.locator('canvas')).toHaveCount(0);
  });
});

// --- axe-core Re-audit (Post-3D Additions) ---

test.describe('axe-core WCAG 2.1 AA re-audit (post Phase 5)', () => {
  async function auditPage(page: Page, description: string, drawn: Locator) {
    await expect(drawn, `${description}: the page drew`).toBeVisible();
    await expectLoaded(page, description);
    await settleAnimations(page);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();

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
        .soft(
          critical.length,
          `${description}: critical violations\n${details}`,
        )
        .toBe(0);
      expect
        .soft(serious.length, `${description}: serious violations\n${details}`)
        .toBe(0);
    }
  }

  for (const {
    path,
    name,
    drawn,
    localeSelected,
    waitlistCount,
  } of PUBLIC_PAGES) {
    test(`a11y re-audit: ${name}`, async ({ page }) => {
      await setupMockApi(page);
      if (localeSelected) await markLocaleSelected(page);
      if (waitlistCount) {
        await page.route('**/waitlist/count', (route) =>
          route.fulfill({ status: 200, json: WAITLIST_COUNT }),
        );
      }
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await auditPage(page, name, drawn(page));
    });
  }

  for (const { path, name, drawn, noEchoes } of AUTH_PAGES) {
    test(`a11y re-audit: ${name}`, async ({ page }) => {
      await setupMockApi(page);
      if (noEchoes) {
        await page.route('**/echoes', (route) =>
          route.request().method() === 'GET'
            ? route.fulfill({ status: 200, json: [] })
            : route.fallback(),
        );
      }
      await page.goto('/');
      await authenticateUser(page);
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await auditPage(page, name, drawn(page));
    });
  }
});

// --- Structural Checks ---

test.describe('Structural polish checks', () => {
  test('skip link target exists on Echo Detail', async ({ page }) => {
    await setupMockApi(page);
    await page.goto('/');
    await authenticateUser(page);
    await openEchoDetail(page);

    // The skip link's own target, #main-content, is on the page.
    await expect(
      page.getByRole('link', { name: 'Skip to main content' }),
    ).toHaveAttribute('href', '#main-content');
    await expect(page.locator('#main-content')).toHaveCount(1);
  });

  test('all images on Echo Detail have alt text', async ({ page }) => {
    await setupMockApi(page);
    await mockEchoDetailImages(page);
    await page.goto('/');
    await authenticateUser(page);
    await openEchoDetail(page);
    // The page's own images, so the check reads more than the shell's logo.
    await expectEchoDetailImagesDrawn(page);

    const imagesWithoutAlt = await page.evaluate(() => {
      const imgs = document.querySelectorAll('img');
      const missing: string[] = [];
      for (const img of imgs) {
        // An empty alt marks a decorative image (WCAG technique H67), as the
        // sidebar's avatar beside the Echo's name is; only a missing alt
        // leaves a screen reader to read the file name.
        if (!img.hasAttribute('alt')) {
          missing.push(img.src);
        }
      }
      return missing;
    });

    expect(imagesWithoutAlt).toHaveLength(0);
  });

  test('logical tab order on Settings', async ({ page }) => {
    await setupMockApi(page);
    await page.goto('/');
    await authenticateUser(page);
    await page.goto('/settings');
    await page.waitForLoadState('networkidle');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Settings' }),
      'Settings: the page drew',
    ).toBeVisible();
    await expectLoaded(page, 'Settings');

    // Start from the page's own content, as the skip link does, so each
    // press moves through Settings' own stops (Back, the selected tab of the
    // roving tab list, and the selected tab's panel, which Tabs.tsx makes
    // focusable), not the app shell's.
    await page.locator('#main-content').focus();
    await expectTabOrderForward(page, 3);
    await expect(
      page.locator('#main-content [data-tab-step="2"]'),
      'Settings: the last press is still inside the page',
    ).toHaveCount(1);
  });
});
