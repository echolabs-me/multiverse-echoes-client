import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import i18next from 'i18next';
import en from '../src/locales/en.json';
import { admin } from '../src/lib/api/endpoints.ts';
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
  },
  adminShare: {},
  adminBilling: {},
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
    const report: AdminReport = {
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
    };
    vi.mocked(admin.reports).mockResolvedValue([report]);
    await openTab('admin.tabReports');
    expect(screen.getByText('abcdef01 ← «echo»')).toBeInTheDocument();
  });
});
