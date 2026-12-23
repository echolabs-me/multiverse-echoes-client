import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import i18next from 'i18next';
import en from '../src/locales/en.json';
import { admin, adminBilling, adminShare } from '../src/lib/api/endpoints.ts';
import { formatDateTime } from '../src/lib/formatDate.ts';
import { ANONYMISED_REASON } from '../src/lib/serverValueLabels.ts';
import appI18n from '../src/i18n.ts';
import type { AdminReport } from '../src/types/api.ts';
import { AdminDashboardPage } from '../src/pages/AdminDashboardPage.tsx';

/**
 * R812.2 and R812.3: the Users and Shards tabs draw a tier, an account's
 * status and a shard's type and status through their locale keys, never as
 * the server sends them, and a report card's target is one key whose
 * locale orders its label and id.
 *
 * Each key is worded apart from the server's value and from every other
 * key, and every value of each type is drawn, so a value drawn raw or
 * through another value's key fails; a value no map holds is drawn as the
 * server sent it. The report target's key puts the id first, so an English
 * colon typed into the page fails.
 */

vi.mock('../src/stores/index.ts', () => ({
  useAuthStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({
      user: {
        display_name: 'Admin',
        account_type: 'Admin',
        subscription_tier: 'GodMode',
      },
    }),
}));

vi.mock('../src/lib/api/endpoints.ts', () => ({
  admin: {
    systemHealth: vi.fn(),
    reports: vi.fn(),
    users: vi.fn(),
    shards: vi.fn(),
    feedback: vi.fn(),
    listModerators: vi.fn(),
  },
  adminShare: { listTokens: vi.fn() },
  adminBilling: {
    listRevenueSnapshots: vi.fn().mockResolvedValue({ items: [] }),
    listDunningStates: vi.fn(),
  },
}));

const bundle = structuredClone(en);
Object.assign(bundle.tiers, {
  free: '«tier free»',
  starter: '«tier starter»',
  core: '«tier core»',
  creator: '«tier creator»',
  godMode: '«tier god»',
});
Object.assign(bundle.admin, {
  accountStatusActive: '«status active»',
  accountStatusSuspended: '«status suspended»',
  accountStatusPendingDeletion: '«status pending»',
  accountStatusDeleted: '«status deleted»',
  accountStatusPurging: '«status purging»',
  priorityShort: '«priority {{n}}»',
  reportReasonAnonymised: '«anonymised»',
  feedbackTypeBug: '«bug»',
  feedbackStatusResolved: '«resolved»',
  reportTargetEcho: '«echo»',
  reportTargetValue: '{{id}} ← {{label}}',
});
Object.assign(bundle.shardView, {
  typePublic: '«type public»',
  typePrivate: '«type private»',
  typePersonal: '«type personal»',
  statusActive: '«shard active»',
  statusPaused: '«shard paused»',
  statusArchived: '«shard archived»',
  statusPendingDeletion: '«shard pending»',
});
Object.assign(bundle.shardNames, { 'cyber-tokyo-2045': '«Tokyo»' });
Object.assign(bundle.admin.billing.dunning.phase, {
  active: '«phase active»',
  renewalPending: '«phase pending»',
  renewalImminent: '«phase imminent»',
  gracePeriod: '«phase grace»',
  lapsed: '«phase lapsed»',
});
const instance = i18next.createInstance();
void instance.use(initReactI18next).init({
  resources: { en: { translation: bundle } },
  lng: 'en',
  interpolation: { escapeValue: false },
});

beforeEach(() => {
  for (const fn of Object.values(admin)) vi.mocked(fn).mockReset();
  vi.mocked(admin.systemHealth).mockRejectedValue(new Error('not under test'));
});

async function openTab(tabKey: string) {
  await act(async () => {
    render(
      <MemoryRouter initialEntries={['/admin']}>
        <I18nextProvider i18n={instance}>
          <AdminDashboardPage />
        </I18nextProvider>
      </MemoryRouter>,
    );
  });
  await act(async () => {
    fireEvent.click(screen.getByRole('tab', { name: instance.t(tabKey) }));
  });
}

const USER = (
  id: string,
  subscription_tier: string,
  account_status: string,
) => ({
  user_id: id,
  email: `${id}@example.com`,
  display_name: id,
  account_type: 'Standard',
  account_status,
  subscription_tier,
  echo_count: 1,
  created_at: '2026-09-01T00:00:00Z',
});

const SHARD = (id: string, shard_type: string, status: string) => ({
  shard_id: id,
  name: `Shard ${id}`,
  shard_type,
  status,
  description: '',
  current_active_count: 1,
  current_hibernated_count: 0,
  max_active_echoes: 10,
  banner_image: null,
  created_at: '2026-09-01T00:00:00Z',
  content_locale: 'en',
  provisioning_type: 'Standard',
  archived_at: null,
});

const REPORT = (overrides: Partial<AdminReport>): AdminReport => ({
  report_id: 'r1',
  reporter_user_id: 'u2',
  target_type: 'Echo',
  target_id: 'abcdef0123456789',
  reason: 'Harassment',
  details: 'Details',
  status: 'Pending',
  priority: 1,
  created_at: '2026-09-30T00:00:00Z',
  resolved_at: null,
  resolution: null,
  target_echo_status: 'Active',
  ...overrides,
});

describe('the Users tab (R812.2)', () => {
  it("draws each user's tier and account status through their keys", async () => {
    vi.mocked(admin.users).mockResolvedValue([
      USER('u1', 'Free', 'Active'),
      USER('u2', 'Starter', 'Suspended'),
      USER('u3', 'Core', 'PendingDeletion'),
      USER('u4', 'Creator', 'Deleted'),
      USER('u5', 'GodMode', 'Purging'),
    ] as never);
    await openTab('admin.tabUsers');
    for (const text of [
      '«tier free»',
      '«tier starter»',
      '«tier core»',
      '«tier creator»',
      '«tier god»',
      '«status active»',
      '«status suspended»',
      '«status pending»',
      '«status deleted»',
      '«status purging»',
    ]) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
    expect(screen.queryByText('GodMode')).not.toBeInTheDocument();
    expect(screen.queryByText('PendingDeletion')).not.toBeInTheDocument();
  });

  it('draws a tier or status no map holds as the server sent it', async () => {
    vi.mocked(admin.users).mockResolvedValue([
      USER('u1', 'Patron', 'Frozen'),
    ] as never);
    await openTab('admin.tabUsers');
    expect(screen.getByText('Patron')).toBeInTheDocument();
    expect(screen.getByText('Frozen')).toBeInTheDocument();
  });
});

describe('the Shards tab (R812.2)', () => {
  it("draws each shard's type and status through their keys", async () => {
    vi.mocked(admin.shards).mockResolvedValue([
      SHARD('s1', 'Public', 'Active'),
      SHARD('s2', 'Private', 'Paused'),
      SHARD('s3', 'Personal', 'Archived'),
      SHARD('s4', 'Public', 'PendingDeletion'),
    ] as never);
    await openTab('admin.tabShards');
    for (const text of [
      '«type private»',
      '«type personal»',
      '«shard active»',
      '«shard paused»',
      '«shard archived»',
      '«shard pending»',
    ]) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
    expect(screen.getAllByText('«type public»')).toHaveLength(2);
    expect(screen.queryByText('Public')).not.toBeInTheDocument();
    expect(screen.queryByText('Paused')).not.toBeInTheDocument();
  });

  it("draws a built-in shard's name through its key, a user's own as written", async () => {
    vi.mocked(admin.shards).mockResolvedValue([
      { ...SHARD('s1', 'Public', 'Active'), name: 'Cyber Tokyo 2045' },
      { ...SHARD('s2', 'Private', 'Active'), name: 'Cyber Tokyo 2045' },
    ] as never);
    await openTab('admin.tabShards');
    expect(screen.getByText('«Tokyo»')).toBeInTheDocument();
    expect(screen.getByText('Cyber Tokyo 2045')).toBeInTheDocument();
  });

  it('draws a type or status no map holds as the server sent it', async () => {
    vi.mocked(admin.shards).mockResolvedValue([
      SHARD('s1', 'Guild', 'Sealed'),
    ] as never);
    await openTab('admin.tabShards');
    expect(screen.getByText('Guild')).toBeInTheDocument();
    expect(screen.getByText('Sealed')).toBeInTheDocument();
  });
});

describe("a report card's target (R812.3)", () => {
  it('is one key, so a locale that puts the id first draws it so', async () => {
    vi.mocked(admin.reports).mockResolvedValue([REPORT({})]);
    await openTab('admin.tabReports');
    expect(screen.getByText('abcdef01 ← «echo»')).toBeInTheDocument();
  });

  it.each(['constructor', 'Shard'])(
    'of the type %s, which no map holds, is drawn as the server sent it',
    async (target_type) => {
      vi.mocked(admin.reports).mockResolvedValue([
        REPORT({ target_type: target_type as never }),
      ]);
      await openTab('admin.tabReports');
      expect(screen.getByText(`abcdef01 ← ${target_type}`)).toBeInTheDocument();
    },
  );
});

describe('the other server values an admin sees (R839.2)', () => {
  it("draws a report's priority and an anonymised reason through their keys", async () => {
    vi.mocked(admin.reports).mockResolvedValue([
      REPORT({ report_id: 'r1', priority: 0, reason: ANONYMISED_REASON }),
      REPORT({ report_id: 'r2', priority: 3, reason: 'Harassment' }),
    ]);
    await openTab('admin.tabReports');
    for (const text of [
      '«priority 0»',
      '«priority 3»',
      '«anonymised»',
      'Harassment',
    ])
      expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByText(ANONYMISED_REASON)).not.toBeInTheDocument();
  });

  it("draws a feedback item's type, status and priority through their keys, and a value no map holds as the server sent it", async () => {
    const item = {
      feedback_id: 'f1',
      user_id: 'u1',
      feedback_type: 'Bug',
      user_message: 'The page broke.',
      structured_summary: 'A page broke.',
      context: { screen: 'settings', recent_events: [] as string[] },
      status: 'Resolved',
      priority: 'P0',
      github_issue_url: null,
      resolution_notes: null,
      created_at: '2026-10-01T00:00:00Z',
      updated_at: '2026-10-02T00:00:00Z',
    };
    vi.mocked(admin.feedback).mockResolvedValue([
      item,
      {
        ...item,
        feedback_id: 'f2',
        feedback_type: 'constructor',
        status: '__proto__',
        priority: 'toString',
      },
      {
        ...item,
        feedback_id: 'f3',
        feedback_type: 'Praise',
        context: { ...item.context, echo_id: 'abcdef0123456789' },
        status: 'New',
        priority: null,
      },
    ] as never);
    await openTab('admin.tabFeedback');
    // The filters' and the priority select's options hold the same labels, so
    // the badges are asked for.
    for (const text of ['«priority 0»', '«bug»', '«resolved»'])
      expect(screen.getByText(text, { selector: 'span' })).toBeInTheDocument();
    for (const text of ['constructor', '__proto__', 'toString'])
      expect(screen.getByText(text)).toBeInTheDocument();
    // The dot before an entry's Echo only decorates.
    expect(screen.getByText('·')).toHaveAttribute('aria-hidden', 'true');
    // An entry with no priority has no badge.
    expect(screen.getAllByText(/«priority/, { selector: 'span' })).toHaveLength(
      1,
    );
    // Each entry's select offers the five priorities, worded as the badge is.
    expect(
      screen
        .getAllByText(/«priority/, { selector: 'option' })
        .map((option) => option.textContent)
        .slice(0, 5),
    ).toEqual([0, 1, 2, 3, 4].map((n) => `«priority ${n}»`));
  });

  it('draws each dunning phase through its key, and one no map holds as it came, in the plain badge', async () => {
    const phases = {
      active: '«phase active»',
      renewal_pending: '«phase pending»',
      renewal_imminent: '«phase imminent»',
      grace_period: '«phase grace»',
      lapsed: '«phase lapsed»',
      constructor: 'constructor',
      paused: 'paused',
    };
    vi.mocked(adminBilling.listDunningStates).mockResolvedValue({
      items: Object.keys(phases).map((phase, i) => ({
        user_id: `0000000${i}-0000-7000-8000-000000000000`,
        provider: 'xaman',
        phase,
        current_period_end: '2026-10-01T00:00:00Z',
        grace_until: null,
        last_notified_at: null,
        last_notified_phase: null,
        updated_at: '2026-10-01T00:00:00Z',
      })),
    } as never);
    await openTab('admin.tabBilling');
    const badge = (text: string) =>
      screen.getByText(text, { selector: 'td span' });
    for (const text of Object.values(phases))
      expect(badge(text)).toBeInTheDocument();
    for (const phase of ['constructor', 'paused'])
      expect(badge(phase).className).toBe(badge('«phase lapsed»').className);
    // The phase filter's options are worded the same way.
    expect(
      screen
        .getAllByText(/«phase/, { selector: 'option' })
        .map((option) => option.textContent),
    ).toEqual(Object.values(phases).slice(0, 5));
  });

  it("draws a payment provider by its brand's name, and one this build does not know as it came", async () => {
    vi.mocked(adminBilling.listDunningStates).mockResolvedValue({
      items: ['nowpayments', 'xaman', 'constructor'].map((provider, i) => ({
        user_id: `0000000${i}-0000-7000-8000-000000000000`,
        provider,
        phase: 'active',
        current_period_end: '2026-10-01T00:00:00Z',
        grace_until: null,
        last_notified_at: null,
        last_notified_phase: null,
        updated_at: '2026-10-01T00:00:00Z',
      })),
    } as never);
    await openTab('admin.tabBilling');
    for (const text of ['NOWPayments', 'Xaman', 'constructor'])
      expect(
        screen.getByText(text, { selector: 'td span' }),
      ).toBeInTheDocument();
    for (const [value, text] of [
      ['nowpayments', 'NOWPayments'],
      ['xaman', 'Xaman'],
    ])
      expect(screen.getByText(text, { selector: 'option' })).toHaveValue(value);
  });
});

describe("each date an admin sees is drawn in the page's language (R839)", () => {
  const at = (day: number) => `2026-10-0${day}T12:00:00Z`;

  beforeEach(async () => {
    await appI18n.changeLanguage('de');
  });
  afterEach(async () => {
    await appI18n.changeLanguage('en');
  });

  const cases: [string, number, () => void][] = [
    [
      'admin.tabReports',
      1,
      () =>
        vi
          .mocked(admin.reports)
          .mockResolvedValue([REPORT({ created_at: at(1) })]),
    ],
    [
      'admin.tabBilling',
      3,
      () =>
        vi.mocked(adminBilling.listDunningStates).mockResolvedValue({
          items: [
            {
              user_id: '00000000-0000-7000-8000-000000000000',
              provider: 'xaman',
              phase: 'active',
              current_period_end: at(1),
              grace_period_expires_at: at(2),
              last_notified_at: at(3),
              last_notified_phase: null,
              updated_at: at(4),
            },
          ],
        } as never),
    ],
    [
      'admin.tabFeedback',
      1,
      () =>
        vi.mocked(admin.feedback).mockResolvedValue([
          {
            feedback_id: 'f1',
            user_id: 'u1',
            feedback_type: 'Bug',
            user_message: 'The page broke.',
            structured_summary: 'A page broke.',
            context: { screen: 'settings', recent_events: [] },
            status: 'New',
            priority: null,
            github_issue_url: null,
            resolution_notes: null,
            created_at: at(1),
            updated_at: at(4),
          },
        ] as never),
    ],
    [
      'admin.tabModerators',
      1,
      () =>
        vi.mocked(admin.listModerators).mockResolvedValue([
          {
            user_id: 'm1',
            email: 'm1@example.com',
            display_name: 'm1',
            account_type: 'Moderator',
            updated_at: at(1),
          },
        ] as never),
    ],
    [
      'admin.tabShareTokens',
      2,
      () =>
        vi.mocked(adminShare.listTokens).mockResolvedValue({
          items: [
            {
              token: 'tok-1',
              created_by_user_id: 'u1',
              created_at: at(1),
              expires_at: at(2),
              revoked_at: null,
            },
          ],
          total: 1,
        } as never),
    ],
  ];
  it.each(cases)('on the tab %s', async (tab, dates, answer) => {
    // The page speaks German here, which the runner does not.
    expect(formatDateTime(at(1))).toContain('Okt.');
    answer();
    await openTab(tab);
    for (let day = 1; day <= dates; day += 1)
      expect(screen.getByText(formatDateTime(at(day)))).toBeInTheDocument();
  });
});
