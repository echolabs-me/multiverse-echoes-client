/**
 * Shared test helpers for E2E tests.
 * Sets up mock API routes so tests don't need a live engine.
 */

import { test, expect, type Page, type Route } from '@playwright/test';
import type {
  AdminOverrideDunningStateRequest,
  AdminOverrideDunningStateResponse,
  ChannelResponse,
  InfluenceBalanceResponse,
  ReportAction,
  ReportResponse,
  ReportStatus,
  ResolveReportRequest,
  SearchResult,
} from '../src/types/generated';
import type {
  ApiError,
  LoginResponse,
  PrivacySettings,
  RegisterResponse,
} from '../src/types/api';

const MOCK_USER = {
  user_id: '00000000-0000-0000-0000-000000000001',
  email: 'test@echolabs.me',
  display_name: 'TestUser',
  subscription_tier: 'Core',
  account_type: 'Standard',
  account_status: 'Active',
  locale: 'en',
  onboarding_complete: true,
};

const MOCK_ECHO = {
  echo_id: '00000000-0000-0000-0000-000000000010',
  name: 'Luna',
  persona_text: 'A curious marine biologist',
  what_if_prompt: 'What if I lived in an underwater city?',
  status: 'Active',
  current_mood: 'Curious',
  current_tick: 42,
  current_shard_id: '00000000-0000-0000-0000-000000000020',
  // The rest of `EchoResponse`'s fields, which the Echo page reads.
  birth_hash: '0'.repeat(64),
  created_at: '2026-04-01T00:00:00Z',
  avatar_url: null,
  physical_description: null,
  hibernated_at: null,
  age_at_creation: 28,
};

// `GET /account/me/export`'s body, `LegacyDataExportResponse`: the user,
// their Echoes and the rest of their data, inline.
const MOCK_LEGACY_EXPORT = {
  exported_at: '2026-04-30T00:00:00Z',
  user: {
    user_id: MOCK_USER.user_id,
    email: MOCK_USER.email,
    display_name: MOCK_USER.display_name,
    subscription_tier: MOCK_USER.subscription_tier,
    account_type: MOCK_USER.account_type,
    created_at: '2026-04-01T00:00:00Z',
    locale: MOCK_USER.locale,
    timezone: null,
    do_not_sell: false,
    analytics_opt_out: false,
  },
  echoes: [
    {
      echo_id: MOCK_ECHO.echo_id,
      name: MOCK_ECHO.name,
      persona_text: MOCK_ECHO.persona_text,
      what_if_prompt: MOCK_ECHO.what_if_prompt,
      status: MOCK_ECHO.status,
      current_mood: MOCK_ECHO.current_mood,
      current_tick: MOCK_ECHO.current_tick,
      birth_hash: MOCK_ECHO.birth_hash,
      created_at: MOCK_ECHO.created_at,
    },
  ],
  diary_entries: [],
  conversations: [],
  notifications: [],
};

// Wire-shape (narrower) for /shards/{id}/echoes — matches the canonical
// `ShardEchoSummary` Specta type. Distinct from MOCK_ECHO's `EchoResponse`
// shape which carries persona/what_if/birth_hash/etc. that the
// /shards/{id}/echoes server route does NOT return.
const MOCK_SHARD_ECHO_SUMMARY = {
  echo_id: '00000000-0000-0000-0000-000000000010',
  name: 'Luna',
  status: 'Active',
  current_mood: 'Curious',
  current_location_id: '00000000-0000-0000-0000-000000000030',
  current_tick: 42,
};

// Wire-shape (canonical 15-field) for /shards — matches the canonical
// `ShardSummary` Specta type. Active/Included fixture: a tier-included
// Public shard in normal operation. Pairs with MOCK_SHARD_ARCHIVED below
// which exercises the archived-card render path (chip + Badge variant
// flip gated on `provisioning_type === 'Archived'`).
const MOCK_SHARD = {
  shard_id: '00000000-0000-0000-0000-000000000020',
  name: 'Cyber-Tokyo 2045',
  shard_type: 'Public',
  status: 'Active',
  description: 'A neon-lit megacity where AI mediates every street corner.',
  current_active_count: 5,
  current_hibernated_count: 0,
  max_active_echoes: 50,
  banner_image: null,
  created_at: '2026-01-15T00:00:00Z',
  content_locale: 'en',
  provisioning_type: 'Included',
  archived_at: null,
  archive_expires_at: null,
  admin_flag: null,
};

// Wire-shape for /shards/{id} — the `ShardDetail` Specta type: MOCK_SHARD's
// fields and the six only the detail carries. The Shard View page reads it.
const MOCK_SHARD_DETAIL = {
  ...MOCK_SHARD,
  era: '2045',
  region: 'Neo-Shinjuku',
  tags: ['cyberpunk'],
  max_hibernated_echoes: 100,
  allows_travel: true,
  tick_rate_modifier: 1,
};

// Wire-shape (canonical 15-field) for /shards — archived counterpart to
// MOCK_SHARD. Exercises the ShardBrowserPage archived-card render path:
// chip rendered (gated on `archived && archiveDeletion`) + Badge variant
// flip to 'warning' (gated on `isShardArchived(shard) === true`).
// `archive_expires_at` is `archived_at + 90d` per
// `me_api::data_lifecycle::GRACE_PERIOD_DAYS` (ME-MIS-001 §5.2) — the
// server populates it; clients display it via `shardDeletionDate()`.
const MOCK_SHARD_ARCHIVED = {
  shard_id: '00000000-0000-0000-0000-000000000021',
  name: 'Lost Atlantis',
  shard_type: 'Public',
  status: 'Archived',
  description: 'A sunken story — the city beneath the waves stopped ticking.',
  current_active_count: 0,
  current_hibernated_count: 3,
  max_active_echoes: 50,
  banner_image: null,
  created_at: '2025-10-01T00:00:00Z',
  content_locale: 'en',
  provisioning_type: 'Archived',
  archived_at: '2026-02-01T00:00:00Z',
  archive_expires_at: '2026-05-02T00:00:00Z',
  admin_flag: null,
};

const MOCK_TOKENS = {
  access_token: 'mock-access-token',
  refresh_token: 'mock-refresh-token',
  expires_in: 3600,
};

/** Each page's admin report queue, which `setupMockApi`'s
 *  `GET /admin/reports` answers and `mockReportResolve` changes, so a
 *  resolve's status is kept for the page's later reads (R740.3). */
const reportQueues = new WeakMap<Page, ReportResponse[]>();

/** The queue's two open Echo reports. The P0 report is the older one, so a
 *  page that sorted by time alone would list it second. */
function mockReportQueue(): ReportResponse[] {
  return [
    {
      report_id: 'rpt-001',
      reporter_user_id: MOCK_USER.user_id,
      target_type: 'Echo',
      target_id: MOCK_ECHO.echo_id,
      reason: 'Inappropriate content',
      details: '',
      status: 'Pending',
      priority: 2,
      created_at: new Date().toISOString(),
      resolved_at: null,
      resolution: null,
      target_echo_status: 'Active',
    },
    {
      report_id: 'rpt-002',
      reporter_user_id: MOCK_USER.user_id,
      target_type: 'Echo',
      target_id: MOCK_ECHO.echo_id,
      reason: 'Spam',
      details: '',
      status: 'Pending',
      priority: 0,
      created_at: new Date(Date.now() - 3600000).toISOString(),
      resolved_at: null,
      resolution: null,
      target_echo_status: 'Active',
    },
  ] satisfies ReportResponse[];
}

/** The status a resolve writes, as `ReportAction::resolved_status` gives it
 *  (`crates/api/src/routes/reports.rs`). */
const RESOLVED_STATUS = {
  Quarantine: 'Resolved',
  Warn: 'Resolved',
  Suspend: 'Resolved',
  Dismiss: 'Dismissed',
  Restore: 'Dismissed',
} satisfies Record<ReportAction, ReportStatus>;

/** Mock `PATCH /admin/reports/{id}` (call after `setupMockApi`): it records
 *  each request's body, in the returned array, and answers the report with
 *  the status the route writes for its action and the note it was sent,
 *  kept in the page's queue so a later `GET /admin/reports` answers it. A
 *  Quarantine leaves the Echo `Quarantined`, a Restore leaves it `Active`
 *  and a Suspend leaves an `Active` Echo `Hibernated`, on every report
 *  about that Echo, since the route reads each report's Echo status from
 *  the Echo. A report that is no longer open is
 *  answered 409 `REPORT_RESOLVED`, and a Restore of an Echo that is not
 *  `Quarantined` 409 `ECHO_NOT_QUARANTINED`, as the route answers them,
 *  writing nothing. With `held`,
 *  the answer waits until that promise settles. */
export async function mockReportResolve(
  page: Page,
  opts: { held?: Promise<void> } = {},
): Promise<ResolveReportRequest[]> {
  const bodies: ResolveReportRequest[] = [];
  await page.route('**/admin/reports/*', async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    const body = route.request().postDataJSON() as ResolveReportRequest;
    bodies.push(body);
    if (opts.held) await opts.held;
    const id = new URL(route.request().url()).pathname.split('/').pop();
    const queue = reportQueues.get(page) ?? [];
    const at = queue.findIndex((r) => r.report_id === id);
    if (at < 0) {
      return route.fulfill({
        status: 404,
        json: apiError(404, 'NOT_FOUND', 'Report not found'),
      });
    }
    const before = queue[at];
    if (before.status !== 'Pending' && before.status !== 'Reviewing') {
      return route.fulfill({
        status: 409,
        json: apiError(
          409,
          'REPORT_RESOLVED',
          'This report has already been resolved',
        ),
      });
    }
    if (
      body.action === 'Restore' &&
      before.target_type === 'Echo' &&
      before.target_echo_status !== 'Quarantined'
    ) {
      // The route restores only a Quarantined Echo, and writes nothing
      // otherwise (`not_quarantined` in routes/admin.rs).
      return route.fulfill({
        status: 409,
        json: apiError(
          409,
          'ECHO_NOT_QUARANTINED',
          `echo ${before.target_id} is in status ${String(before.target_echo_status)}; only Quarantined echoes can be restored`,
        ),
      });
    }
    // Quarantine and Restore set the Echo's status; Suspend hibernates the
    // owner's Active Echoes (`suspend_account` in routes/admin.rs), and the
    // route reads the status after the action, so an Active Echo answers
    // Hibernated from then on.
    const echoStatus =
      body.action === 'Quarantine'
        ? 'Quarantined'
        : body.action === 'Restore'
          ? 'Active'
          : body.action === 'Suspend' && before.target_echo_status === 'Active'
            ? 'Hibernated'
            : before.target_echo_status;
    if (before.target_type === 'Echo') {
      queue.forEach((r, i) => {
        if (r.target_type === 'Echo' && r.target_id === before.target_id) {
          queue[i] = { ...r, target_echo_status: echoStatus };
        }
      });
    }
    const resolved = {
      ...queue[at],
      status: RESOLVED_STATUS[body.action],
      resolved_at: new Date().toISOString(),
      resolution: body.resolution,
    } satisfies ReportResponse;
    queue[at] = resolved;
    return route.fulfill({ status: 200, json: resolved });
  });
  return bodies;
}

/** The resource types a page asks the dev server for as files Vite serves,
 *  beside a document navigation: `setupMockApi`'s unanswered-request route
 *  lets each fall back to the dev server, and answers every other type (a
 *  fetch, an XHR, an event source, a beacon) 404 and records it (R767). */
const SERVED_BY_DEV_SERVER = new Set([
  'document',
  'script',
  'stylesheet',
  'image',
  'font',
  'media',
  'manifest',
  'texttrack',
]);

/** A request no route answered, as `setupMockApi` recorded it. */
export type UnansweredRequest = { page: Page; method: string; path: string };

/** A request a spec makes on purpose with no route to answer it. */
type Allowance = { page: Page; method: string; pathPattern: RegExp };

// What the pages the current test set up recorded, and what it named. The
// fixture in `e2e/fixtures.ts` starts a new log before each test and reads it
// after (a worker runs one test at a time), and `setupMockApi` holds the log
// that was current when it ran: every page the test sets up, in any browser
// context, records into the test's log, and a page left open by an earlier
// test records into that test's log, which nothing reads again.
type UnansweredLog = {
  requests: UnansweredRequest[];
  allowances: Allowance[];
};
let currentLog: UnansweredLog = { requests: [], allowances: [] };

/** Names a request the spec makes on purpose that no route answers: on
 *  `page`, `method` equal, and `pathPattern` matching the path (the URL's
 *  pathname, with no query). The fixture in `e2e/fixtures.ts` fails the test
 *  on every recorded request this does not name (R767.4). */
export function expectUnanswered(
  page: Page,
  method: string,
  pathPattern: RegExp,
) {
  // A global or sticky pattern's test() moves its lastIndex, so a second
  // request on the same path would not match; the flags are dropped.
  const stateless = new RegExp(
    pathPattern.source,
    pathPattern.flags.replace(/[gy]/g, ''),
  );
  currentLog.allowances.push({ page, method, pathPattern: stateless });
}

/** Starts a new log of requests and allowances, for the fixture before each
 *  test. */
export function resetUnanswered() {
  currentLog = { requests: [], allowances: [] };
}

/** Every request in the current log that no allowance names: the requests of
 *  pages set up since the last reset. A page set up before it records into the
 *  log that was current then, so its requests are not returned. */
export function unnamedUnanswered(): UnansweredRequest[] {
  const log = currentLog;
  return log.requests.filter(
    (request) =>
      !log.allowances.some(
        (allowance) =>
          allowance.page === request.page &&
          allowance.method === request.method &&
          allowance.pathPattern.test(request.path),
      ),
  );
}

export type SetupMockApiOpts = {
  /** Which shard fixtures to fulfill at GET /shards.
   *  - 'active' (default): returns `[MOCK_SHARD]` — preserves the
   *    pre-Lane behaviour for all existing positional call sites.
   *  - 'archived': returns `[MOCK_SHARD_ARCHIVED]` — exercises the
   *    ShardBrowserPage archived-card render path in isolation.
   *  - 'both': returns `[MOCK_SHARD, MOCK_SHARD_ARCHIVED]` — for tests
   *    asserting active vs archived gating side-by-side. */
  shards?: 'active' | 'archived' | 'both';
};

/** Set up mock API routes for authenticated flows. */
export async function setupMockApi(page: Page, opts: SetupMockApiOpts = {}) {
  // No HTTP request leaves the machine (SR51): a request no route below
  // answers is aborted when its origin is not the dev server's (the
  // config's baseURL), index.html's Google Fonts stylesheet among them.
  // Registered first, so it is checked last (routes are matched
  // last-registered first): every mock below, and every spec's own route
  // added after this call, answers its requests on any origin first, so the
  // mocks still answer when VITE_API_BASE_URL points the client's API base
  // at another origin (src/lib/api/client.ts resolveBaseUrl). No route below
  // continues a request to another origin to the network: the mocks
  // fulfil, a route.fallback() reaches this one, and the bypass at the end
  // continues only the dev server's own requests. A `<link rel="preconnect">`
  // opens a connection, not a request, and no route sees it.
  const devServerOrigin = new URL(String(test.info().project.use.baseURL))
    .origin;
  await page.route(
    (url) => url.origin !== devServerOrigin,
    (route) => route.abort(),
  );
  // page.route never sees a WebSocket, so every WebSocket to another host
  // (the client's own sockets when VITE_API_BASE_URL names another origin)
  // is closed without connecting; the dev server's own, Vite's among them,
  // is left alone.
  const devServerHost = new URL(devServerOrigin).host;
  await page.routeWebSocket(
    (url) => url.host !== devServerHost,
    (ws) => ws.close(),
  );
  // A request to the dev server that no route below answers would go on to
  // Vite, whose page fallback answers it with index.html and status 200, so
  // the page would show its error or loading state and the spec would still
  // pass (R767). Registered second, so every mock, every spec's own route and
  // the bypass at the end are checked before it: a document navigation and a
  // file Vite serves (a script, stylesheet, image, font, media file, manifest
  // or text track) fall back to the dev server, and every other request, a
  // fetch or XHR no route answered, is answered as the server answers an
  // unknown route (404 with an empty body) and recorded, where
  // `e2e/fixtures.ts` fails the test that made it unless `expectUnanswered`
  // names it.
  const log = currentLog;
  await page.route(
    (url) => url.origin === devServerOrigin,
    (route) => {
      const request = route.request();
      if (SERVED_BY_DEV_SERVER.has(request.resourceType())) {
        return route.fallback();
      }
      log.requests.push({
        page,
        method: request.method(),
        path: new URL(request.url()).pathname,
      });
      return route.fulfill({ status: 404, body: '' });
    },
  );

  // Auth
  // Each answer below that names a type is held to it by the e2e
  // typecheck (`tsconfig.e2e.json`), so a mock cannot drift from the
  // server's shape unseen.
  await page.route('**/auth/register', (route) =>
    route.fulfill({
      status: 200,
      json: {
        user_id: MOCK_USER.user_id,
        display_name: MOCK_USER.display_name,
        message: 'Account created',
        email_verified: false,
        ...MOCK_TOKENS,
      } satisfies RegisterResponse,
    }),
  );
  await page.route('**/auth/login', (route) =>
    route.fulfill({
      status: 200,
      json: {
        ...MOCK_TOKENS,
        current_tos_version: '1.0',
        requires_tos_reacceptance: false,
      } satisfies LoginResponse,
    }),
  );
  await page.route('**/auth/refresh', (route) =>
    route.fulfill({ status: 200, json: MOCK_TOKENS }),
  );
  await page.route('**/auth/logout', (route) =>
    route.fulfill({
      status: 200,
      json: { message: 'Logged out successfully' },
    }),
  );

  // Account: the client reads it (GET) and schedules its deletion (DELETE,
  // `DeletionScheduledResponse` in crates/api/src/routes/account.rs).
  await page.route('**/account/me', (route) => {
    const method = route.request().method();
    if (method === 'GET')
      return route.fulfill({ status: 200, json: MOCK_USER });
    if (method === 'DELETE') {
      return route.fulfill({
        status: 200,
        json: {
          message: 'Account marked for deletion. You have 30 days to cancel.',
          deletion_scheduled_at: new Date(
            Date.now() + 30 * 86_400_000,
          ).toISOString(),
        },
      });
    }
    return route.fallback();
  });
  await page.route('**/account/me/privacy', (route) =>
    route.fulfill({
      status: 200,
      json: {
        solo_mode: false,
        do_not_sell: false,
        analytics_opt_out: false,
        community_opt_out: false,
        community_opt_out_cleanup_pending: false,
        shared_shard_notice_acknowledged_at: '2026-04-01T00:00:00Z',
        profile_visibility: 'Public',
      } satisfies PrivacySettings,
    }),
  );
  await page.route('**/account/me/sessions', (route) =>
    route.fulfill({ status: 200, json: [] }),
  );
  // GET answers the inline export Settings downloads; POST answers the
  // export job. The two share a path and differ in shape, as the server's do
  // (`crates/api/src/routes/account.rs`, `LegacyDataExportResponse`).
  await page.route('**/account/me/export', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ status: 200, json: MOCK_LEGACY_EXPORT })
      : route.fulfill({
          status: 200,
          json: {
            export_id: 'export-001',
            status: 'Processing',
            format: 'text',
            created_at: new Date().toISOString(),
          },
        }),
  );
  await page.route('**/account/me/export/*', (route) =>
    route.fulfill({
      status: 200,
      json: {
        export_id: 'export-001',
        status: 'Processing',
        format: 'text',
        created_at: new Date().toISOString(),
      },
    }),
  );
  await page.route('**/account/me/discord', (route) =>
    route.fulfill({ status: 200, json: { linked: false } }),
  );
  await page.route('**/account/me/password', (route) =>
    route.fulfill({ status: 200, json: { message: 'Password updated' } }),
  );

  // Echoes
  await page.route('**/echoes', (route) => {
    if (route.request().method() === 'POST') {
      return route.fulfill({ status: 201, json: MOCK_ECHO });
    }
    return route.fulfill({ status: 200, json: [MOCK_ECHO] });
  });
  // One Echo, by id. `/echoes/<id>` is also a page, so a document
  // navigation falls through to Vite's index.html (as the feeds' routes do).
  await page.route('**/echoes/*', (route) => {
    if (route.request().resourceType() === 'document') {
      return route.fallback();
    }
    return route.fulfill({ status: 200, json: MOCK_ECHO });
  });
  await page.route('**/echoes/*/diary?**', (route) =>
    route.fulfill({ status: 200, json: { data: [], next_cursor: null } }),
  );
  await page.route('**/echoes/*/conversations/active', (route) =>
    route.fulfill({
      status: 200,
      json: {
        conversation_id: 'conv-001',
        echo_id: MOCK_ECHO.echo_id,
        created_at: new Date().toISOString(),
        saved: false,
        resumed: false,
        messages: [],
      },
    }),
  );
  await page.route('**/echoes/*/relationships', (route) =>
    route.fulfill({ status: 200, json: [] }),
  );
  await page.route('**/echoes/*/memories', (route) =>
    route.fulfill({ status: 200, json: [] }),
  );
  await page.route('**/echoes/*/influence', (route) =>
    route.fulfill({
      status: 200,
      json: {
        echo_id: MOCK_ECHO.echo_id,
        daily_limit: 5,
        remaining: 3,
        used_today: 2,
      } satisfies InfluenceBalanceResponse,
    }),
  );
  await page.route('**/echoes/*/conversations', (route) => {
    if (route.request().method() === 'POST') {
      return route.fulfill({
        status: 201,
        json: {
          conversation_id: 'conv-001',
          echo_id: MOCK_ECHO.echo_id,
          created_at: new Date().toISOString(),
        },
      });
    }
    return route.fulfill({ status: 200, json: [] });
  });

  // Conversations
  await page.route('**/conversations/*/messages', (route) => {
    if (route.request().method() === 'POST') {
      return route.fulfill({
        status: 200,
        json: {
          message_id: 'msg-002',
          role: 'echo',
          content:
            'The ocean currents have been particularly strong today near the coral formations.',
          created_at: new Date().toISOString(),
        },
      });
    }
    return route.fulfill({ status: 200, json: [] });
  });
  await page.route('**/conversations/*/save', (route) =>
    route.fulfill({ status: 200, json: { diary_id: 'diary-saved' } }),
  );

  // Shards
  const shardsFixture =
    opts.shards === 'archived'
      ? [MOCK_SHARD_ARCHIVED]
      : opts.shards === 'both'
        ? [MOCK_SHARD, MOCK_SHARD_ARCHIVED]
        : [MOCK_SHARD];
  await page.route('**/shards', (route) =>
    route.fulfill({ status: 200, json: shardsFixture }),
  );
  await page.route('**/shards/*', (route) => {
    if (route.request().resourceType() === 'document') {
      return route.fallback();
    }
    return route.fulfill({ status: 200, json: MOCK_SHARD_DETAIL });
  });
  await page.route('**/shards/*/echoes', (route) =>
    route.fulfill({ status: 200, json: [MOCK_SHARD_ECHO_SUMMARY] }),
  );

  // Feeds — both routes guard `resourceType === 'document'` so Playwright
  // `page.goto('/feeds/personal')` document navigations fall through to
  // Vite's index.html (SPA shell) instead of being intercepted and
  // returned as JSON. Mirrors the `**/users/*` guard below. Without this,
  // axe-audit on /feeds/* sees a JSON-as-document body — no React app, no
  // <title>, no <html lang> — and surfaces document-title + html-has-lang
  // violations as test artefacts rather than real production bugs.
  // The feed page asks for `/feeds/personal?limit=20`, which a glob with no
  // query does not match, so one handler answers both spellings.
  const personalFeed = (route: Route) => {
    if (route.request().resourceType() === 'document') {
      return route.fallback();
    }
    return route.fulfill({
      status: 200,
      json: {
        data: [
          {
            item_id: 'feed-001',
            item_type: 'diary_entry',
            echo_id: MOCK_ECHO.echo_id,
            shard_id: MOCK_SHARD.shard_id,
            title: 'Coral reef',
            body: 'Today I explored a beautiful coral reef near the underwater city.',
            significance: 80,
            tick_id: 42,
            created_at: new Date().toISOString(),
            is_public: true,
          },
        ],
        next_cursor: null,
      },
    });
  };
  await page.route('**/feeds/personal', personalFeed);
  await page.route('**/feeds/personal?**', personalFeed);
  const socialFeed = (route: Route) => {
    if (route.request().resourceType() === 'document') {
      return route.fallback();
    }
    return route.fulfill({
      status: 200,
      json: { data: [], next_cursor: null },
    });
  };
  await page.route('**/feeds/social', socialFeed);
  await page.route('**/feeds/social?**', socialFeed);
  // The Shard View page's feed, read with a query.
  await page.route('**/feeds/shard/*?**', (route) =>
    route.fulfill({ status: 200, json: { data: [], next_cursor: null } }),
  );
  // A feed item's share link (`ShareFeedItemResponse`).
  await page.route('**/feeds/*/share', (route) =>
    route.fulfill({
      status: 200,
      json: {
        item_id: 'feed-001',
        token: 'share-token-001',
        share_url: 'https://echolabsme.com/share/share-token-001',
        include_display_name: false,
        is_public: true,
        expires_at: null,
      },
    }),
  );
  // The client's analytics batches (src/lib/analytics.ts), which it sends
  // and forgets.
  // `IngestEventsResponse`'s shape (crates/api/src/routes/analytics.rs).
  await page.route('**/analytics/events', (route) =>
    route.fulfill({ status: 200, json: { accepted: 0, opted_out: false } }),
  );

  // Notifications
  await page.route('**/account/me/notifications', (route) =>
    route.fulfill({ status: 200, json: [] }),
  );
  await page.route('**/account/me/notifications/preferences', (route) =>
    route.fulfill({
      status: 200,
      json: {
        user_id: MOCK_USER.user_id,
        echo_life_events: 'Off',
        daily_digest: 'Off',
        social: 'Off',
        community: 'Off',
        shard_activity: 'Off',
        platform: 'Off',
        marketplace: 'Off',
        billing: 'Off',
        moderation: 'Off',
        account: 'Off',
        quiet_hours_start: null,
        quiet_hours_end: null,
        updated_at: '2026-04-30T00:00:00Z',
      },
    }),
  );

  // Oracle
  await page.route('**/oracle/ask', (route) =>
    route.fulfill({
      status: 200,
      // `OracleAskResponse`'s wire shape.
      json: {
        answer:
          'Luna is feeling curious because she just discovered an unusual species near the thermal vents in the underwater city.',
        context_type: null,
        context_id: null,
      },
    }),
  );

  // Search: the page asks each kind's endpoint (echoes, diary, events,
  // shards, messages) and lists their answers together, so only the diary's
  // endpoint answers the diary entry; the others answer none, or the page
  // would list it five times.
  await page.route('**/search/**', (route) =>
    route.fulfill({
      status: 200,
      json: {
        data: new URL(route.request().url()).pathname.endsWith('/search/diary')
          ? ([
              {
                item_type: 'diary',
                feed_item_type: null,
                item_id: 'sr-001',
                echo_id: MOCK_ECHO.echo_id,
                snippet:
                  'Explored a beautiful coral reef near the underwater city.',
                created_at: new Date().toISOString(),
                owner_is_founding_echo: false,
              },
            ] satisfies SearchResult[])
          : [],
        next_cursor: null,
      },
    }),
  );

  // API Keys
  await page.route('**/account/me/api-keys', (route) => {
    if (route.request().method() === 'POST') {
      return route.fulfill({
        status: 201,
        json: {
          key_id: 'key-001',
          key: 'me_live_abc123xyz',
          name: 'Test Key',
          created_at: new Date().toISOString(),
        },
      });
    }
    return route.fulfill({ status: 200, json: [] });
  });
  await page.route('**/account/me/api-keys/*', (route) =>
    route.fulfill({ status: 200, json: { revoked: true } }),
  );

  // Reports
  await page.route('**/reports', (route) =>
    route.fulfill({ status: 201, json: { report_id: 'rpt-001' } }),
  );

  // Admin
  await page.route('**/admin/**', (route) =>
    route.fulfill({
      status: 200,
      json: {
        health: {
          tick_number: 1042,
          tick_duration_ms: 850,
          ram_usage_mb: 512,
          vram_usage_mb: 2048,
          active_echoes: 24,
          hibernated_echoes: 156,
          total_users: 50,
          total_shards: 3,
        },
        alerts: [],
        users: [],
        shards: [],
      },
    }),
  );

  // GET /admin/reports — the moderation queue, `ReportResponse[]` (every
  // report, whatever its status: the page lists only the open ones).
  // Priority is the server's u8, 0 the most urgent. Registered after
  // `**/admin/**` so it answers first (Playwright tries the last registered
  // route first). It answers this page's queue, which `mockReportResolve`
  // changes, so a resolved report keeps its status for a later read.
  const queue = mockReportQueue();
  reportQueues.set(page, queue);
  await page.route('**/admin/reports', (route) =>
    route.fulfill({ status: 200, json: queue }),
  );

  // Channels
  await page.route('**/channels', (route) =>
    route.fulfill({
      status: 200,
      json: [
        {
          channel_id: 'ch-001',
          name: 'general',
          channel_type: 'Global',
          scope_id: null,
          status: 'Active',
          description: 'General chat',
          is_read_only: false,
          slow_mode_seconds: 0,
          created_at: '2026-01-15T00:00:00Z',
          can_post: true,
        },
        {
          channel_id: 'ch-002',
          name: 'feedback',
          channel_type: 'Global',
          scope_id: null,
          status: 'Active',
          description: 'Feedback',
          is_read_only: false,
          slow_mode_seconds: 0,
          created_at: '2026-01-15T00:00:00Z',
          can_post: true,
        },
      ] satisfies ChannelResponse[],
    }),
  );
  // The client reads a channel's messages with a query (`?limit=`), which
  // `**/channels/*/messages` alone does not match: the request went on to
  // the dev server, whose page fallback answered it with index.html, and the
  // Community page showed an error toast for each channel it read.
  const channelMessages = (route: Route) =>
    route.fulfill({ status: 200, json: { data: [], next_cursor: null } });
  await page.route('**/channels/*/messages', channelMessages);
  await page.route('**/channels/*/messages?**', channelMessages);

  // Health
  await page.route('**/health', (route) =>
    route.fulfill({ status: 200, json: { status: 'ok' } }),
  );

  // System
  await page.route('**/system/**', (route) =>
    route.fulfill({
      status: 200,
      json: { status: 'running', tick_number: 1042 },
    }),
  );

  // ME-UXF-001 §8.5 — Marketplace.
  //
  // Stateful in-memory catalog + inventory keyed per `Page` so each
  // test sees an isolated marketplace world. The catalog is seeded
  // with three items per category so the tab tests can assert non-
  // empty grids; the inventory starts empty and grows on purchase.
  // `equip` flips the row's `equipped` flag and auto-unequips any
  // sibling already equipped in the same category — mirroring the
  // server-side rule the real `marketplace.equip` invariant
  // documents in `crates/api/src/routes/marketplace.rs`.
  type MockItem = {
    item_id: string;
    name: string;
    description: string;
    item_type: 'EchoSkin' | 'ShardTheme' | 'DiaryStyle' | 'Badge';
    category:
      | 'DashboardTheme'
      | 'PortraitStyle'
      | 'ExportTemplate'
      | 'ShardAesthetic'
      | 'ScenarioPack'
      | 'SeasonalCosmetic'
      | 'SoundPack';
    rarity: 'Common' | 'Rare' | 'Epic' | 'Legendary';
    price_tier_required: 'Free' | 'Starter' | 'Core' | 'Creator' | 'GodMode';
    price_coins: number;
    image_url: string | null;
    is_available: boolean;
    is_limited_time: boolean;
    available_until: string | null;
    creator_id: string | null;
    created_at: string;
  };
  type MockInvRow = {
    inventory_id: string;
    item_id: string;
    acquired_at: string;
    equipped: boolean;
    price_paid_coins: number;
    item: MockItem | null;
  };
  const CATEGORIES: MockItem['category'][] = [
    'DashboardTheme',
    'PortraitStyle',
    'ExportTemplate',
    'ShardAesthetic',
    'ScenarioPack',
    'SeasonalCosmetic',
    'SoundPack',
  ];
  const catalog: MockItem[] = [];
  for (const cat of CATEGORIES) {
    for (let i = 0; i < 3; i++) {
      const idx = catalog.length + 1;
      catalog.push({
        item_id: `item-${cat}-${i}`,
        name: `${cat} Item ${i}`,
        description: `Mock item ${idx}`,
        item_type: 'EchoSkin',
        category: cat,
        rarity: 'Common',
        price_tier_required: i === 2 ? 'Creator' : 'Free',
        price_coins: 100 * (i + 1),
        image_url: null,
        is_available: true,
        is_limited_time: false,
        available_until: null,
        creator_id: null,
        created_at: '2026-04-01T00:00:00Z',
      });
    }
  }
  const inventory: MockInvRow[] = [];

  // Glob matching note: Playwright's glob does NOT strip the query
  // string before matching, so `**/marketplace/items` only matches the
  // bare path. The endpoints helper appends `?category=...` for
  // category-filtered requests, so we register a companion glob that
  // captures the query-string variant: in Playwright's glob `?` matches
  // itself, a literal question mark, and the `**` after it takes the
  // query string (docs/src/network.md in microsoft/playwright).
  const respondMarketplaceItems = (route: import('@playwright/test').Route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const url = new URL(route.request().url());
    const category = url.searchParams.get('category');
    const filtered = category
      ? catalog.filter((i) => i.category === category)
      : catalog;
    return route.fulfill({
      status: 200,
      json: { data: filtered, next_cursor: null },
    });
  };
  await page.route('**/marketplace/items', respondMarketplaceItems);
  await page.route('**/marketplace/items?**', respondMarketplaceItems);
  await page.route('**/marketplace/items/*/preview', (route) => {
    const url = new URL(route.request().url());
    const segments = url.pathname.split('/');
    const itemId = segments[segments.length - 2]!;
    // 1×1 transparent PNG data URL — gives the modal-content div
    // non-zero rendered dimensions so playwright's `toBeVisible()`
    // assertion can resolve.
    return route.fulfill({
      status: 200,
      json: {
        item_id: itemId,
        preview_image_url:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNgAAIAAAUAAen63NgAAAAASUVORK5CYII=',
        preview_demo_url: null,
      },
    });
  });
  await page.route('**/marketplace/purchase', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const body = JSON.parse(route.request().postData() ?? '{}');
    const item = catalog.find((i) => i.item_id === body.item_id);
    if (!item) {
      return route.fulfill({
        status: 404,
        json: apiError(404, 'NOT_FOUND', 'Marketplace item not found'),
      });
    }
    const row: MockInvRow = {
      inventory_id: `inv-${item.item_id}`,
      item_id: item.item_id,
      acquired_at: new Date().toISOString(),
      equipped: false,
      price_paid_coins: item.price_coins,
      item,
    };
    const idx = inventory.findIndex((r) => r.item_id === item.item_id);
    if (idx >= 0) inventory[idx] = row;
    else inventory.unshift(row);
    return route.fulfill({ status: 200, json: row });
  });
  const respondInventory = (route: import('@playwright/test').Route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return route.fulfill({
      status: 200,
      json: { data: inventory, next_cursor: null },
    });
  };
  await page.route('**/marketplace/inventory', respondInventory);
  await page.route('**/marketplace/inventory?**', respondInventory);
  await page.route('**/marketplace/inventory/*/equip', async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    const url = new URL(route.request().url());
    const segments = url.pathname.split('/');
    const itemId = segments[segments.length - 2]!;
    const body = JSON.parse(route.request().postData() ?? '{}');
    const targetRow = inventory.find((r) => r.item_id === itemId);
    if (!targetRow) {
      return route.fulfill({
        status: 400,
        json: apiError(400, 'NOT_OWNED', 'You do not own this item'),
      });
    }
    if (body.equipped === true && targetRow.item) {
      const cat = targetRow.item.category;
      for (const r of inventory) {
        if (r.item_id !== itemId && r.item?.category === cat) {
          r.equipped = false;
        }
      }
    }
    targetRow.equipped = !!body.equipped;
    return route.fulfill({ status: 200, json: targetRow });
  });

  // ME-UXF-001 §8.2 — Public user profile.
  // The handler maps `?visibility=` → server visibility for the three
  // a11y test scenarios; ignored otherwise (tests not interested in
  // gating just call /users/<id> with no query string).
  await page.route('**/users/*/echoes-in-common', (route) =>
    route.fulfill({ status: 200, json: [] }),
  );
  await page.route('**/users/*/echoes', (route) =>
    route.fulfill({ status: 200, json: [] }),
  );
  await page.route('**/users/*', (route) => {
    // The SPA route `/users/{user_id}` (UserProfilePage) shares its
    // pathname with the API endpoint of the same shape. Document
    // navigations must pass through to the Vite dev server's
    // history-fallback (which serves the SPA shell); only XHR/fetch
    // calls from the mounted page should be intercepted here. Without
    // this guard, `page.goto('/users/{id}')` would render the mock
    // JSON body in the browser as plain text — the SPA never mounts,
    // and every selector on the page fails.
    if (route.request().resourceType() === 'document') {
      return route.fallback();
    }
    const url = new URL(route.request().url());
    const visibility = url.searchParams.get('visibility') ?? 'Public';
    const isMutual =
      url.searchParams.get('mutual') === 'true' || visibility === 'Public';
    return route.fulfill({
      status: 200,
      json: {
        user_id: '22222222-2222-2222-2222-222222222222',
        display_name: 'A11y Bob',
        bio: visibility === 'Public' ? 'Profile bio.' : null,
        avatar_url: null,
        profile_visibility: visibility,
        account_type: 'Standard',
        subscription_tier: 'Free',
        created_at: '2026-01-01T00:00:00Z',
        mutual_follow: isMutual,
        is_founding_echo: false,
      },
    });
  });

  // ME-UXF-001 §8.2 — viewer-scoped relationship lookups.
  await page.route('**/social/following', (route) =>
    route.fulfill({ status: 200, json: [] }),
  );
  await page.route('**/social/blocked', (route) =>
    route.fulfill({ status: 200, json: [] }),
  );
  await page.route('**/social/muted', (route) =>
    route.fulfill({ status: 200, json: [] }),
  );
  // Action endpoints — answer happily so optimistic UI doesn't revert
  // mid-test.
  await page.route('**/social/follow/*', (route) =>
    route.fulfill({
      status: 200,
      json: {
        relationship_id: 'r1',
        source_user_id: '00000000-0000-0000-0000-000000000001',
        target_user_id: '22222222-2222-2222-2222-222222222222',
        relationship_type: 'Follow',
        created_at: new Date().toISOString(),
      },
    }),
  );
  await page.route('**/social/block/*', (route) =>
    route.fulfill({ status: 200, json: { status: 'removed' } }),
  );
  await page.route('**/social/mute/*', (route) =>
    route.fulfill({ status: 200, json: { status: 'removed' } }),
  );

  // ── Lane C billing-health surfaces (Lane C Commit 7d E2E) ──────────
  // /me/billing-health — self-service summary. Default returns `null`
  // phase + Active stripe so BillingBanner unmounts.
  await page.route('**/me/billing-health', (route) =>
    route.fulfill({
      status: 200,
      json: {
        crypto_states: [],
        stripe_status: 'active',
        upcoming_renewal: null,
        in_grace_period: false,
        grace_period_ends_at: null,
      },
    }),
  );
  // /admin/billing/dunning-states — empty paginated envelope.
  await page.route('**/admin/billing/dunning-states*', (route) =>
    route.fulfill({
      status: 200,
      json: { items: [], total: 0, limit: 50, offset: 0 },
    }),
  );
  // /admin/billing/revenue-snapshots — empty list.
  await page.route('**/admin/billing/revenue-snapshots*', (route) =>
    route.fulfill({
      status: 200,
      json: { items: [], total: 0, limit: 50, offset: 0 },
    }),
  );
  // /admin/billing/dunning-states/{user_id}/{provider}/override — happy
  // path, `AdminOverrideDunningStateResponse`'s shape.
  await page.route('**/admin/billing/dunning-states/*/*/override', (route) => {
    // It answers the user, provider, phase and reason it was sent, as the
    // route does.
    const body = route
      .request()
      .postDataJSON() as AdminOverrideDunningStateRequest;
    const [userId, provider] = new URL(route.request().url()).pathname
      .split('/')
      .slice(-3, -1)
      .map(decodeURIComponent);
    return route.fulfill({
      status: 200,
      json: {
        user_id: userId ?? '',
        provider: (provider ??
          '') as AdminOverrideDunningStateResponse['provider'],
        from_phase: 'grace_period',
        to_phase: body.target_phase,
        transition_id: '00000000-0000-0000-0000-0000000000a1',
        occurred_at: new Date().toISOString(),
        override_reason: body.override_reason,
      } satisfies AdminOverrideDunningStateResponse,
    });
  });
  // /admin/billing/revenue-snapshots/trigger — happy path: already_exists.
  await page.route('**/admin/billing/revenue-snapshots/trigger', (route) =>
    route.fulfill({
      status: 200,
      json: { outcome: 'already_exists', period_start: '2026-04-29T00:00:00Z' },
    }),
  );
  // /admin/billing/dunning-pass-reports — empty buffer.
  await page.route('**/admin/billing/dunning-pass-reports', (route) =>
    route.fulfill({ status: 200, json: [] }),
  );
  // /admin/billing/notification-dead-letters — empty queue.
  await page.route('**/admin/billing/notification-dead-letters', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ status: 200, json: [] })
      : route.fallback(),
  );
  // /admin/billing/notification-dead-letters/{user_id}/{kind}/{period_anchor}/redrive — happy path.
  await page.route(
    '**/admin/billing/notification-dead-letters/*/*/*/redrive',
    (route) =>
      route.fulfill({ status: 200, json: { outcome: 'redriven_success' } }),
  );

  // Vite asset bypass — registered LAST so per LIFO ordering it is
  // checked FIRST. Any URL inside Vite's served-from-source surfaces
  // (`/src/...`, `/@vite/...`, `/@id/...`, `/@fs/...`, `/node_modules/...`)
  // forwards directly to the dev server. Without this guard, broader
  // glob patterns above (e.g. `**/admin/**`, intended for API routes
  // like `/admin/users`) silently swallow Vite-served TS modules whose
  // paths happen to contain the same segment (e.g.
  // `/src/components/admin/billing/X.tsx`), returning JSON for what
  // the browser parses as a JS module — the script-tag fails its MIME
  // check, the SPA never mounts, and tests run against an empty
  // `<div id="root">`. The previously-shipped axe-core suite under
  // `e2e/accessibility/` was silently passing against blank pages
  // because an empty body has zero a11y violations; the new
  // data-testid-keyed suites Lane E Commit 7 introduces surfaced the
  // load failure through their selector assertions, leading to this
  // sibling-fix per Rule #14 in the same edit surface. Note: the Lane
  // C billing-mock additions immediately above are registered BEFORE
  // these bypass routes so the bypass remains the last-registered
  // (and therefore first-checked per LIFO) route handler set.
  // The bypass continues only the dev server's own module requests; another
  // origin's request falls back to the routes before it, and so to the abort
  // registered first (SR51).
  const continueDevServer = (route: Route) =>
    new URL(route.request().url()).origin === devServerOrigin
      ? route.continue()
      : route.fallback();
  await page.route('**/src/**', continueDevServer);
  await page.route('**/@vite/**', continueDevServer);
  await page.route('**/@id/**', continueDevServer);
  await page.route('**/@fs/**', continueDevServer);
  await page.route('**/node_modules/**', continueDevServer);
}

/** Mark the English locale as chosen before the next navigation, as the
 *  language page does, so a page that sends a visitor without a choice to
 *  `/language` (the registration page) draws itself. */
export async function markLocaleSelected(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('locale_selected', 'true');
    window.localStorage.setItem('locale', 'en');
  });
}

/** Simulate an authenticated session by setting localStorage tokens. */
export async function authenticateUser(page: Page) {
  await page.evaluate(() => {
    localStorage.setItem('access_token', 'mock-access-token');
    localStorage.setItem('refresh_token', 'mock-refresh-token');
    localStorage.setItem('locale', 'en');
    localStorage.setItem('theme', 'dark');
  });
}

/** Set the user as admin in localStorage AND override `/account/me` so the
 *  auth store's `getProfile()` (called from `useAuthStore.initialize()` on
 *  every App mount) populates `user.account_type='Admin'`. Without the
 *  route override, the `setupMockApi` `/account/me` mock returns
 *  `MOCK_USER` whose `account_type` is `'Standard'`, AdminDashboardPage's
 *  auth gate (`user.account_type !== 'Admin'`) fires, and the page
 *  renders an Access-Denied state — every admin tab button never mounts
 *  and tests targeting the tab strip time out at 30 s. Phase 2F-diag-6
 *  Cluster E3 surfaced this on the axe-audit "Admin Revenue Dashboard
 *  (billing tab)" test. Every admin test takes its admin profile from this
 *  one override. Lane MOCK_SHARD-cleanup. */
export async function authenticateAdmin(page: Page) {
  await authenticateUser(page);
  await page.evaluate(() => {
    localStorage.setItem('account_type', 'Admin');
  });
  await page.route('**/account/me', (route) => {
    // GET /account/me — admin profile fetch from `useAuthStore.initialize()`
    // (the only path AdminDashboardPage's auth gate actually
    // exercises). Other verbs (PATCH for profile saves, etc.) fall
    // through to the underlying `setupMockApi` handler so an admin test
    // that mutates the account doesn't silently receive a stale Admin
    // payload as the mutation response. Copilot review on PR #53 flagged
    // the previous identical-branches pattern as dead code that risked
    // masking PATCH/POST behaviour. Lane MOCK_SHARD-cleanup follow-up.
    if (route.request().method() === 'GET') {
      return route.fulfill({
        status: 200,
        json: { ...MOCK_USER, account_type: 'Admin' },
      });
    }
    return route.fallback();
  });
}

export {
  MOCK_USER,
  MOCK_ECHO,
  MOCK_LEGACY_EXPORT,
  MOCK_SHARD,
  MOCK_SHARD_ARCHIVED,
};

/** The tablet query `isTabletDevice` reads (`client/src/lib/deviceDetect.ts`),
 *  whose answer decides which nav items `AppLayout` renders. */
const TABLET_QUERY =
  '(min-width: 768px) and (max-width: 1439px) and (any-pointer: coarse)';

/** What the page looked like around one Tab press (R752.2): the element
 *  focused before the press, whether it is still in the document, the next
 *  element after it in the document's tab order (or `none`), and the two
 *  media queries the app shell reads. */
export interface TabSnapshot {
  focused: string;
  connected: boolean;
  next: string;
  nextConnected: boolean;
  tablet: boolean;
  coarse: boolean;
}

/** Read the page's tab state. `before` marks the focused element and the
 *  next tabbable element after it; `after` reports on those same two. Document
 *  order is tab order here, since no element under `client/src` has a
 *  positive `tabIndex` (R752.2). */
export async function tabSnapshot(
  page: Page,
  phase: 'before' | 'after',
): Promise<TabSnapshot> {
  return page.evaluate(
    ({ phase, tabletQuery }) => {
      type Marked = Window & {
        e2eTabBefore?: Element | null;
        e2eTabNext?: Element | null;
      };
      const w = window as Marked;
      const describe = (el: Element | null | undefined): string => {
        if (!el) return 'none';
        if (el === document.body) return 'BODY';
        const testId = el.getAttribute('data-testid');
        const label =
          el.getAttribute('aria-label') ??
          (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
        const href = el.getAttribute('href');
        return `${el.tagName}${testId ? `[data-testid=${testId}]` : ''} "${label}"${href ? ` href=${href}` : ''}`;
      };
      const tabbable = (el: Element): boolean => {
        const html = el as HTMLElement;
        if (html.tabIndex < 0) return false;
        if (el.getClientRects().length === 0) return false;
        if (window.getComputedStyle(el).visibility !== 'visible') return false;
        if (el.closest('[inert]')) return false;
        if (el.closest('details:not([open])')) return false;
        return true;
      };
      const nextAfter = (from: Element | null | undefined): Element | null => {
        if (!from || !from.isConnected) return null;
        const candidates = document.querySelectorAll(
          'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        for (const el of candidates) {
          if (
            el !== from &&
            from.compareDocumentPosition(el) &
              Node.DOCUMENT_POSITION_FOLLOWING &&
            tabbable(el)
          )
            return el;
        }
        return null;
      };
      if (phase === 'before') {
        w.e2eTabBefore = document.activeElement;
        w.e2eTabNext = nextAfter(w.e2eTabBefore);
      }
      const before = w.e2eTabBefore;
      const next =
        phase === 'before' ? w.e2eTabNext : (nextAfter(before) ?? null);
      return {
        focused: describe(before),
        connected: before?.isConnected ?? false,
        next: describe(next),
        nextConnected: w.e2eTabNext?.isConnected ?? false,
        tablet: window.matchMedia(tabletQuery).matches,
        coarse: window.matchMedia('(any-pointer: coarse)').matches,
      };
    },
    { phase, tabletQuery: TABLET_QUERY },
  );
}

/** One line naming the element focused before a press and the page's tab
 *  state before and after it, for a keyboard spec's failure message. */
export function describeTabPress(
  before: TabSnapshot,
  after: TabSnapshot,
): string {
  const line = (s: TabSnapshot) =>
    `focused-before-press ${s.focused}, connected ${s.connected}, next tabbable ${s.next} (the next before the press still connected: ${s.nextConnected}), tablet query ${s.tablet}, any-pointer coarse ${s.coarse}`;
  return `before the press: ${line(before)}; after the press: ${line(after)}`;
}

/** Press Tab `steps` times from where focus is, and expect each press to
 *  move focus to an element of the page, never the body, that comes after
 *  the one before it in the document: a logical tab order (WCAG 2.4.3). A
 *  failing step's message names the element focused before that press and
 *  the page's tab state before and after it (R752.2). */
export async function expectTabOrderForward(page: Page, steps: number) {
  for (let i = 0; i < steps; i++) {
    const before = await tabSnapshot(page, 'before');
    await page.keyboard.press('Tab');
    const problem = await page.evaluate((index) => {
      const el = document.activeElement;
      if (!el || el === document.body)
        return `step ${index}: focus is on the body`;
      // The previous element is read before the new one is marked: a press
      // that leaves focus in place would otherwise overwrite its mark and
      // read as the previous element leaving the page.
      const before =
        index === 0
          ? null
          : document.querySelector(`[data-tab-step="${index - 1}"]`);
      el.setAttribute('data-tab-step', String(index));
      if (index === 0) return null;
      if (!before) return `step ${index}: the previous element left the page`;
      if (before === el) return `step ${index}: focus did not move`;
      return before.compareDocumentPosition(el) &
        Node.DOCUMENT_POSITION_FOLLOWING
        ? null
        : `step ${index}: ${el.tagName} comes before the previous ${before.tagName}`;
    }, i);
    if (problem !== null) {
      const after = await tabSnapshot(page, 'after');
      expect(
        problem,
        `${problem}; ${describeTabPress(before, after)}`,
      ).toBeNull();
    }
  }
}

/** An error answer in the server's envelope (`ErrorBody` in
 *  `crates/api/src/error.rs`), so a spec that mocks a failure reads the
 *  shape the client parses in production. `code` is an `ErrorCode` value
 *  (`crates/api/src/error_code.rs`). */
export function apiError(
  status: number,
  code: string,
  message: string,
): ApiError {
  return { error: { code, message, status, request_id: 'req-e2e' } };
}

/** Assert that nothing on the page is still loading: no spinner (`Spinner`,
 *  a `status` region reading the `common.loading` text) and no loading text
 *  a part of the page shows in its place (every English locale value that
 *  starts "Loading": `common.loading`, the downgrade page's and the pending
 *  deletions card's), so an audit reads a page that has drawn its content.
 *  A heading a page draws above its spinner is visible while the content is
 *  not there yet. */
export async function expectLoaded(page: Page, description: string) {
  await expect(
    page.getByRole('status').filter({ hasText: 'Loading...' }),
    `${description}: a spinner is still on the page`,
  ).toHaveCount(0);
  await expect(
    page.getByText(/^Loading\b/),
    `${description}: a part of the page still shows its loading text`,
  ).toHaveCount(0);
}

/** Open Echo Detail, where the dashboard leads a user with one Echo, and
 *  wait for its own content (its Diary heading) with nothing left loading. */
export async function openEchoDetail(page: Page) {
  await page.goto(`/echoes/${MOCK_ECHO.echo_id}`);
  await expect(
    page.getByRole('heading', { level: 2, name: 'Diary' }),
    'Echo Detail: the page drew',
  ).toBeVisible();
  await expectLoaded(page, 'Echo Detail');
}

/** Wait until every animation on the page that ends has ended, so an audit
 *  reads the page as it settles and not part-way through an entrance. A
 *  colour-contrast check made while a `me-fade-up` entrance (1.2 s, after
 *  its delay) is still fading text in measures the half-transparent text
 *  and fails on some runs and not others. Animations that repeat forever
 *  (the language page's floating tiles) never end and are not waited on.
 *
 *  CSS transitions are first made instant for the rest of the page's life:
 *  a transition that starts after the wait, such as the language
 *  subheader's rotating phrases fading every second, would otherwise be
 *  part-way through when the audit reads its colours (measured on a loaded
 *  machine: "insufficient color contrast of 1.32" on `span[data-slot="3"]`).
 *  With no transition each element is at one of its resting states, fully
 *  shown or fully transparent, which axe-core reads as hidden. */
export async function settleAnimations(page: Page) {
  await page.addStyleTag({
    content:
      '*, *::before, *::after { transition-duration: 0s !important; transition-delay: 0s !important; }',
  });
  await page.evaluate(async () => {
    const ending = document
      .getAnimations()
      .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
    await Promise.all(ending.map((a) => a.finished.catch(() => undefined)));
  });
}

/** Wait for a page task and two frames: an answer whose body has been read
 *  has by then been handled by the app's promise chain and drawn, so a check
 *  that something is NOT shown reads the page after that answer, not before. */
export async function afterPageTasks(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        setTimeout(() => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }, 0);
      }),
  );
}

/** Records every request from now on whose URL `matches`. `answered(i)` waits
 *  until the i-th one's answer is read (its body finished) and the page has
 *  handled it; `drain()` does so for all of them. Each throws when no such
 *  request was made, so a wait never passes on a request that never came. */
export function trackAnswers(page: Page, matches: (url: string) => boolean) {
  const finished: Promise<unknown>[] = [];
  page.on('request', (req) => {
    if (matches(req.url())) {
      finished.push(req.response().then((resp) => resp?.finished()));
    }
  });
  return {
    count: () => finished.length,
    answered: async (index: number) => {
      const answer = finished[index];
      if (answer === undefined) {
        throw new Error(
          `trackAnswers: no request ${index} was made (${finished.length} recorded)`,
        );
      }
      await answer;
      await afterPageTasks(page);
    },
    drain: async () => {
      if (finished.length === 0) {
        throw new Error('trackAnswers: no request was made to wait for');
      }
      await Promise.all(finished);
      await afterPageTasks(page);
    },
  };
}
