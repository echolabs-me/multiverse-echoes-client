import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nextProvider } from 'react-i18next';
import i18n from '../src/i18n.ts';
import { admin, adminShare } from '../src/lib/api/endpoints.ts';
import type { AdminReport } from '../src/types/api.ts';
import { AdminDashboardPage } from '../src/pages/AdminDashboardPage.tsx';
import { useToastStore } from '../src/stores/useToastStore.ts';

/**
 * R797: the admin dashboard keeps a keyboard user's focus.
 *
 * - A control that cannot act (a write it started is held, a field it needs
 *   is empty, or its list has no further page) is marked
 *   `aria-disabled="true"` and keeps no `disabled`, so Chromium leaves focus
 *   on it; its handler refuses the press (R797.1). The write controls'
 *   double clicks are in `admin-writes-send-once.test.tsx`; this file holds
 *   the controls whose own return is their defence.
 * - Demote moves focus to the Confirm it draws, and Cancel back to the
 *   Demote it draws (R797.3).
 * - The Users and Moderators lists take only the newest load (R797.4).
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
    resolveReport: vi.fn(),
    users: vi.fn(),
    suspendUser: vi.fn(),
    unsuspendUser: vi.fn(),
    feedback: vi.fn(),
    updateFeedbackStatus: vi.fn(),
    updateFeedbackPriority: vi.fn(),
    createGithubIssue: vi.fn(),
    listModerators: vi.fn(),
    promoteModerator: vi.fn(),
    demoteModerator: vi.fn(),
  },
  adminShare: {
    listTokens: vi.fn(),
    getToken: vi.fn(),
    revokeToken: vi.fn(),
  },
}));

const t = (key: string) => i18n.t(key);
const never = () => new Promise<never>(() => {});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

beforeEach(() => {
  useToastStore.setState({ toasts: [] });
  for (const fn of [...Object.values(admin), ...Object.values(adminShare)]) {
    vi.mocked(fn).mockReset();
  }
  vi.mocked(admin.systemHealth).mockRejectedValue(new Error('not under test'));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function openTab(tabKey: string) {
  await act(async () => {
    render(
      <MemoryRouter initialEntries={['/admin']}>
        <I18nextProvider i18n={i18n}>
          <AdminDashboardPage />
        </I18nextProvider>
      </MemoryRouter>,
    );
  });
  await act(async () => {
    fireEvent.click(screen.getByRole('tab', { name: t(tabKey) }));
  });
}

async function press(el: HTMLElement) {
  await act(async () => {
    fireEvent.click(el);
  });
}

// Marked, never disabled: the control keeps focus (R797.1).
function expectMarked(el: HTMLElement) {
  expect(el).toHaveAttribute('aria-disabled', 'true');
  expect(el).not.toBeDisabled();
}

const REPORT: AdminReport = {
  report_id: 'r1',
  reporter_user_id: 'u2',
  target_type: 'Echo',
  target_id: 'e1',
  reason: 'Harassment',
  details: 'Details of the report',
  status: 'Pending',
  priority: 1,
  created_at: '2026-09-30T00:00:00Z',
  resolved_at: null,
  resolution: null,
  target_echo_status: 'Active',
};

const USER = (id: string, name: string) => ({
  user_id: id,
  email: `${name}@example.com`,
  display_name: name,
  account_type: 'Standard',
  account_status: 'Active',
  subscription_tier: 'Free',
  echo_count: 1,
  created_at: '2026-09-01T00:00:00Z',
});

// What a suspend answers (`UserStatusResponse`).
const SUSPENDED = { status: 'suspended', user_id: 'u' };

const MOD = (id: string, name: string) => ({
  user_id: id,
  email: `${name}@example.com`,
  display_name: name,
  account_type: 'Moderator' as const,
  updated_at: '2026-04-17T12:00:00Z',
});

const FEEDBACK = (id: string, status: string) => ({
  feedback_id: id,
  user_id: 'u1',
  feedback_type: 'Bug',
  user_message: `Message ${id}`,
  structured_summary: `Summary ${id}`,
  context: { screen: 'settings', recent_events: [] },
  status,
  priority: null,
  github_issue_url: null,
  resolution_notes: null,
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
});

const TOKEN = (n: number) => ({
  token: `aaaaaaaa-1111-4111-8111-${String(n).padStart(12, '0')}`,
  item_kind: 'feed_item' as const,
  item_id: 'cccccccc-1111-4111-8111-000000000099',
  created_by_user_id: 'bbbbbbbb-1111-4111-8111-000000000050',
  include_display_name: false,
  created_at: '2026-04-26T00:00:00Z',
  expires_at: '2099-12-31T00:00:00Z',
  revoked_at: null,
  revoked_by_user_id: null,
  revocation_reason: null,
});

describe('controls whose own return refuses a press (R797.1)', () => {
  it("the report form's Cancel is marked while its resolve is held, and a press keeps the form open", async () => {
    vi.mocked(admin.reports).mockResolvedValue([REPORT]);
    vi.mocked(admin.resolveReport).mockReturnValue(never());
    await openTab('admin.tabReports');
    await press(screen.getByRole('button', { name: t('admin.resolve') }));
    fireEvent.change(screen.getByLabelText(t('admin.resolutionNotes')), {
      target: { value: 'Handled.' },
    });
    await press(screen.getByRole('button', { name: t('common.confirm') }));
    const cancel = screen.getByRole('button', { name: t('common.cancel') });
    expectMarked(cancel);
    await press(cancel);
    expect(
      screen.getByLabelText(t('admin.resolutionNotes')),
    ).toBeInTheDocument();
    expect(admin.resolveReport).toHaveBeenCalledTimes(1);
  });

  it("the revoke form's Cancel is marked while its revoke is held, and a press keeps the form open", async () => {
    vi.mocked(adminShare.listTokens).mockResolvedValue({
      items: [TOKEN(1)],
      total: 1,
      limit: 25,
      offset: 0,
    } as never);
    vi.mocked(adminShare.revokeToken).mockReturnValue(never());
    await openTab('admin.tabShareTokens');
    await press(
      screen.getByRole('button', { name: t('adminShare.tokens.revoke') }),
    );
    fireEvent.change(
      screen.getByLabelText(t('adminShare.tokens.revokeReasonLabel')),
      { target: { value: 'policy violation' } },
    );
    await press(
      screen.getByRole('button', {
        name: t('adminShare.tokens.revokeConfirm'),
      }),
    );
    const cancel = screen.getByRole('button', { name: t('common.cancel') });
    expectMarked(cancel);
    await press(cancel);
    // A closed form clears its reason (closeRevoke), so the reason still
    // typed shows the form was not closed.
    expect(
      screen.getByLabelText(t('adminShare.tokens.revokeReasonLabel')),
    ).toHaveValue('policy violation');
    expect(adminShare.revokeToken).toHaveBeenCalledTimes(1);
  });

  it('Previous is marked on the first page, and a press loads nothing', async () => {
    vi.mocked(adminShare.listTokens).mockResolvedValue({
      items: Array.from({ length: 25 }, (_, i) => TOKEN(i + 1)),
      total: 30,
      limit: 25,
      offset: 0,
    } as never);
    await openTab('admin.tabShareTokens');
    const loads = vi.mocked(adminShare.listTokens).mock.calls.length;
    const previous = screen.getByRole('button', { name: t('common.previous') });
    expectMarked(previous);
    await press(previous);
    expect(vi.mocked(adminShare.listTokens).mock.calls.length).toBe(loads);
    const next = screen.getByRole('button', { name: t('common.next') });
    expect(next).not.toHaveAttribute('aria-disabled');
  });

  it('Next is marked on the last page, and a press loads nothing', async () => {
    vi.mocked(adminShare.listTokens).mockResolvedValue({
      items: [TOKEN(1)],
      total: 1,
      limit: 25,
      offset: 0,
    } as never);
    await openTab('admin.tabShareTokens');
    const loads = vi.mocked(adminShare.listTokens).mock.calls.length;
    const next = screen.getByRole('button', { name: t('common.next') });
    expectMarked(next);
    await press(next);
    expect(vi.mocked(adminShare.listTokens).mock.calls.length).toBe(loads);
  });

  it("the feedback card's Resolve is marked while its status write is held, and a press asks for nothing", async () => {
    vi.mocked(admin.feedback).mockResolvedValue([
      FEEDBACK('f1', 'New'),
    ] as never);
    vi.mocked(admin.updateFeedbackStatus).mockReturnValue(never());
    const prompt = vi.fn(() => 'notes');
    vi.stubGlobal('prompt', prompt);
    await openTab('admin.tabFeedback');
    await press(
      screen.getByRole('button', { name: t('admin.feedbackAcknowledge') }),
    );
    const resolve = screen.getByRole('button', {
      name: t('admin.feedbackResolve'),
    });
    expectMarked(resolve);
    await press(resolve);
    expect(prompt).not.toHaveBeenCalled();
    expect(admin.updateFeedbackStatus).toHaveBeenCalledTimes(1);
  });

  it('Promote is marked while its field is empty, and a press sends nothing', async () => {
    vi.mocked(admin.listModerators).mockResolvedValue([]);
    await openTab('admin.tabModerators');
    const promote = screen.getByRole('button', {
      name: t('admin.moderators.promote'),
    });
    expectMarked(promote);
    await press(promote);
    fireEvent.change(
      screen.getByLabelText(t('admin.moderators.promotePlaceholder')),
      { target: { value: '   ' } },
    );
    expectMarked(promote);
    await press(promote);
    expect(admin.promoteModerator).not.toHaveBeenCalled();
  });
});

describe('Demote and Cancel move focus (R797.3)', () => {
  it('a press of Demote focuses its Confirm, and Cancel focuses Demote again', async () => {
    vi.mocked(admin.listModerators).mockResolvedValue([
      MOD('11111111-1111-4111-8111-111111111111', 'Alice'),
    ]);
    await openTab('admin.tabModerators');
    const demote = screen.getByRole('button', {
      name: t('admin.moderators.demote'),
    });
    demote.focus();
    await press(demote);
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: t('common.confirm') }),
    );
    await press(screen.getByRole('button', { name: t('common.cancel') }));
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: t('admin.moderators.demote') }),
    );
  });
});

describe('the newest load wins (R797.4)', () => {
  it('the Users list keeps a search that lands before the older mount load', async () => {
    const mount = deferred<unknown>();
    vi.mocked(admin.users)
      .mockReturnValueOnce(mount.promise as never)
      .mockResolvedValueOnce([USER('u2', 'bob')] as never);
    await openTab('admin.tabUsers');
    fireEvent.change(screen.getByLabelText(t('admin.searchUsers')), {
      target: { value: 'bob' },
    });
    await press(screen.getByRole('button', { name: t('common.search') }));
    expect(screen.getByText('bob@example.com')).toBeInTheDocument();
    await act(async () => {
      mount.resolve([USER('u1', 'ada')]);
    });
    expect(screen.getByText('bob@example.com')).toBeInTheDocument();
    expect(screen.queryByText('ada@example.com')).not.toBeInTheDocument();
  });

  it('the Moderators list keeps a reload that lands before the older mount load', async () => {
    const mount = deferred<unknown>();
    vi.mocked(admin.listModerators)
      .mockReturnValueOnce(mount.promise as never)
      .mockResolvedValueOnce([
        MOD('11111111-1111-4111-8111-111111111111', 'Alice'),
        MOD('22222222-2222-4222-8222-222222222222', 'Bob'),
      ] as never);
    vi.mocked(admin.promoteModerator).mockResolvedValue(undefined as never);
    await openTab('admin.tabModerators');
    fireEvent.change(
      screen.getByLabelText(t('admin.moderators.promotePlaceholder')),
      { target: { value: '22222222-2222-4222-8222-222222222222' } },
    );
    await press(
      screen.getByRole('button', { name: t('admin.moderators.promote') }),
    );
    expect(screen.getByText('Bob@example.com')).toBeInTheDocument();
    await act(async () => {
      mount.resolve([MOD('11111111-1111-4111-8111-111111111111', 'Alice')]);
    });
    expect(screen.getByText('Bob@example.com')).toBeInTheDocument();
  });
});

// The tab's spinner, drawn in place of its table while a load is out.
const spinnerIn = (panel: string) =>
  document.querySelector(`#panel-${panel} [role="status"]`);

describe('a reload ends the spinner only when it is the newest (R797.4)', () => {
  it('the Users spinner stays while a newer search is out, when the older mount load lands first', async () => {
    const mount = deferred<unknown>();
    const search = deferred<unknown>();
    vi.mocked(admin.users)
      .mockReturnValueOnce(mount.promise as never)
      .mockReturnValueOnce(search.promise as never);
    await openTab('admin.tabUsers');
    fireEvent.change(screen.getByLabelText(t('admin.searchUsers')), {
      target: { value: 'bob' },
    });
    await press(screen.getByRole('button', { name: t('common.search') }));
    await act(async () => {
      mount.resolve([USER('u1', 'ada')]);
    });
    expect(spinnerIn('users')).not.toBeNull();
    expect(screen.queryByText('ada@example.com')).not.toBeInTheDocument();
    await act(async () => {
      search.resolve([USER('u2', 'bob')]);
    });
    expect(spinnerIn('users')).toBeNull();
    expect(screen.getByText('bob@example.com')).toBeInTheDocument();
  });

  it('the Moderators spinner stays while a newer reload is out, when the older mount load lands first', async () => {
    const mount = deferred<unknown>();
    const reload = deferred<unknown>();
    vi.mocked(admin.listModerators)
      .mockReturnValueOnce(mount.promise as never)
      .mockReturnValueOnce(reload.promise as never);
    vi.mocked(admin.promoteModerator).mockResolvedValue(undefined as never);
    await openTab('admin.tabModerators');
    fireEvent.change(
      screen.getByLabelText(t('admin.moderators.promotePlaceholder')),
      { target: { value: '22222222-2222-4222-8222-222222222222' } },
    );
    await press(
      screen.getByRole('button', { name: t('admin.moderators.promote') }),
    );
    await act(async () => {
      mount.resolve([MOD('11111111-1111-4111-8111-111111111111', 'Alice')]);
    });
    expect(spinnerIn('moderators')).not.toBeNull();
    await act(async () => {
      reload.resolve([
        MOD('11111111-1111-4111-8111-111111111111', 'Alice'),
        MOD('22222222-2222-4222-8222-222222222222', 'Bob'),
      ]);
    });
    expect(spinnerIn('moderators')).toBeNull();
    expect(screen.getByText('Bob@example.com')).toBeInTheDocument();
  });
});

describe('a write that succeeds keeps focus off the body (R797.1, R797.3)', () => {
  it("a Suspend takes the row's new status at once and draws no spinner while its re-read is out", async () => {
    const reread = deferred<unknown>();
    vi.mocked(admin.users)
      .mockResolvedValueOnce([USER('u1', 'ada')] as never)
      .mockReturnValueOnce(reread.promise as never);
    vi.mocked(admin.suspendUser).mockResolvedValue(SUSPENDED as never);
    await openTab('admin.tabUsers');
    const suspend = screen.getByRole('button', { name: t('admin.suspend') });
    suspend.focus();
    await press(suspend);
    expect(admin.suspendUser).toHaveBeenCalledWith('u1');
    // The re-read is out: the table stays drawn, and the focused button
    // already offers Unsuspend, so a second press cannot suspend again.
    expect(spinnerIn('users')).toBeNull();
    const unsuspend = screen.getByRole('button', {
      name: t('admin.unsuspend'),
    });
    expect(document.activeElement).toBe(unsuspend);
    await act(async () => {
      reread.resolve([{ ...USER('u1', 'ada'), account_status: 'Suspended' }]);
    });
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: t('admin.unsuspend') }),
    );
  });

  it('a status no map names leaves the row as it was until the re-read (R839.3)', async () => {
    const row = USER('u1', 'ada');
    vi.mocked(admin.users)
      .mockResolvedValueOnce([row] as never)
      .mockReturnValueOnce(deferred<unknown>().promise as never);
    vi.mocked(admin.suspendUser).mockResolvedValue({
      ...SUSPENDED,
      status: 'constructor',
    } as never);
    await openTab('admin.tabUsers');
    await press(screen.getByRole('button', { name: t('admin.suspend') }));
    expect(admin.suspendUser).toHaveBeenCalledWith('u1');
    expect(
      screen.getByText(t('admin.accountStatusActive')),
    ).toBeInTheDocument();
  });

  it("a Suspend's re-read reads the query last searched, not the text typed since", async () => {
    vi.mocked(admin.users)
      .mockResolvedValueOnce([USER('u1', 'ada')] as never)
      .mockResolvedValueOnce([USER('u2', 'bob')] as never)
      .mockResolvedValueOnce([USER('u2', 'bob')] as never);
    vi.mocked(admin.suspendUser).mockResolvedValue(SUSPENDED as never);
    await openTab('admin.tabUsers');
    const box = screen.getByLabelText(t('admin.searchUsers'));
    fireEvent.change(box, { target: { value: 'bob' } });
    await press(screen.getByRole('button', { name: t('common.search') }));
    fireEvent.change(box, { target: { value: 'zed' } });
    await press(screen.getByRole('button', { name: t('admin.suspend') }));
    expect(admin.users).toHaveBeenCalledTimes(3);
    expect(vi.mocked(admin.users).mock.calls[2]).toEqual([{ q: 'bob' }]);
  });

  it("a demote that succeeds takes its row away at once, focus moves to the list's heading, and no spinner shows while the re-read is out", async () => {
    const reread = deferred<unknown>();
    vi.mocked(admin.listModerators)
      .mockResolvedValueOnce([MOD('A', 'Alice')] as never)
      .mockReturnValueOnce(reread.promise as never);
    vi.mocked(admin.demoteModerator).mockResolvedValue(undefined as never);
    await openTab('admin.tabModerators');
    await press(
      screen.getByRole('button', { name: t('admin.moderators.demote') }),
    );
    await press(screen.getByRole('button', { name: t('common.confirm') }));
    expect(admin.demoteModerator).toHaveBeenCalledTimes(1);
    expect(spinnerIn('moderators')).toBeNull();
    const heading = screen.getByRole('heading', {
      name: i18n.t('admin.moderators.headingCount', { number: 0 }),
    });
    expect(document.activeElement).toBe(heading);
    await act(async () => {
      reread.resolve([]);
    });
    expect(document.activeElement).toBe(heading);
  });

  it("a demote that ends after its pair was cancelled moves focus from the row's Demote to the heading", async () => {
    const demote = deferred<unknown>();
    vi.mocked(admin.listModerators)
      .mockResolvedValueOnce([MOD('A', 'Alice')] as never)
      .mockReturnValueOnce(new Promise(() => {}) as never);
    vi.mocked(admin.demoteModerator).mockReturnValue(demote.promise as never);
    await openTab('admin.tabModerators');
    await press(
      screen.getByRole('button', { name: t('admin.moderators.demote') }),
    );
    await press(screen.getByRole('button', { name: t('common.confirm') }));
    await press(screen.getByRole('button', { name: t('common.cancel') }));
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: t('admin.moderators.demote') }),
    );
    await act(async () => {
      demote.resolve(undefined);
    });
    expect(document.activeElement).toBe(
      screen.getByRole('heading', {
        name: i18n.t('admin.moderators.headingCount', { number: 0 }),
      }),
    );
  });

  it("a demote that ends closes only its own row's pair, not another row's opened while it ran", async () => {
    const demote = deferred<unknown>();
    vi.mocked(admin.listModerators)
      .mockResolvedValueOnce([MOD('A', 'Alice'), MOD('B', 'Bob')] as never)
      .mockReturnValueOnce(new Promise(() => {}) as never);
    vi.mocked(admin.demoteModerator).mockReturnValue(demote.promise as never);
    await openTab('admin.tabModerators');
    const [demoteA] = screen.getAllByRole('button', {
      name: t('admin.moderators.demote'),
    });
    await press(demoteA);
    await press(screen.getByRole('button', { name: t('common.confirm') }));
    await press(screen.getByRole('button', { name: t('common.cancel') }));
    const demoteB = screen.getAllByRole('button', {
      name: t('admin.moderators.demote'),
    })[1];
    await press(demoteB);
    const confirmB = screen.getByRole('button', { name: t('common.confirm') });
    expect(document.activeElement).toBe(confirmB);
    await act(async () => {
      demote.resolve(undefined);
    });
    expect(admin.demoteModerator).toHaveBeenCalledWith('A');
    expect(screen.getByRole('button', { name: t('common.confirm') })).toBe(
      confirmB,
    );
    expect(document.activeElement).toBe(confirmB);
  });
});

describe('a write or a re-read that lands later acts only on what it named (R797, R784)', () => {
  it('a promote that lands clears only the id it sent, not one typed while it ran', async () => {
    const promote = deferred<unknown>();
    vi.mocked(admin.listModerators)
      .mockResolvedValueOnce([] as never)
      .mockReturnValueOnce(new Promise(() => {}) as never);
    vi.mocked(admin.promoteModerator).mockReturnValue(promote.promise as never);
    await openTab('admin.tabModerators');
    const field = screen.getByLabelText(
      t('admin.moderators.promotePlaceholder'),
    ) as HTMLInputElement;
    fireEvent.change(field, { target: { value: 'first-id' } });
    await press(
      screen.getByRole('button', { name: t('admin.moderators.promote') }),
    );
    fireEvent.change(field, { target: { value: 'second-id' } });
    await act(async () => {
      promote.resolve(undefined);
    });
    expect(admin.promoteModerator).toHaveBeenCalledWith('first-id');
    expect(field.value).toBe('second-id');
  });

  it('a Moderators re-read that drops the row whose Demote holds focus moves focus to the heading', async () => {
    vi.mocked(admin.listModerators)
      .mockResolvedValueOnce([MOD('A', 'Alice'), MOD('B', 'Bob')] as never)
      .mockResolvedValueOnce([MOD('A', 'Alice'), MOD('C', 'Cara')] as never);
    vi.mocked(admin.promoteModerator).mockResolvedValue(undefined as never);
    await openTab('admin.tabModerators');
    screen
      .getAllByRole('button', { name: t('admin.moderators.demote') })[1]
      .focus();
    fireEvent.change(
      screen.getByLabelText(t('admin.moderators.promotePlaceholder')),
      { target: { value: 'C' } },
    );
    await press(
      screen.getByRole('button', { name: t('admin.moderators.promote') }),
    );
    expect(screen.queryByText('Bob@example.com')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(
      screen.getByRole('heading', {
        name: i18n.t('admin.moderators.headingCount', { number: 2 }),
      }),
    );
  });

  it('a Moderators re-read that drops the row whose pair is open closes the pair and moves focus to the heading', async () => {
    vi.mocked(admin.listModerators)
      .mockResolvedValueOnce([MOD('A', 'Alice'), MOD('B', 'Bob')] as never)
      .mockResolvedValueOnce([MOD('A', 'Alice'), MOD('C', 'Cara')] as never);
    vi.mocked(admin.promoteModerator).mockResolvedValue(undefined as never);
    await openTab('admin.tabModerators');
    await press(
      screen.getAllByRole('button', { name: t('admin.moderators.demote') })[1],
    );
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: t('common.confirm') }),
    );
    fireEvent.change(
      screen.getByLabelText(t('admin.moderators.promotePlaceholder')),
      { target: { value: 'C' } },
    );
    await press(
      screen.getByRole('button', { name: t('admin.moderators.promote') }),
    );
    expect(
      screen.queryByRole('button', { name: t('common.confirm') }),
    ).not.toBeInTheDocument();
    expect(document.activeElement).toBe(
      screen.getByRole('heading', {
        name: i18n.t('admin.moderators.headingCount', { number: 2 }),
      }),
    );
  });

  it('a Users re-read that drops the row whose Suspend holds focus moves focus to the search field', async () => {
    vi.mocked(admin.users)
      .mockResolvedValueOnce([USER('u1', 'ada'), USER('u2', 'bob')] as never)
      .mockResolvedValueOnce([USER('u1', 'ada')] as never);
    vi.mocked(admin.suspendUser).mockResolvedValue(SUSPENDED as never);
    await openTab('admin.tabUsers');
    const bob = screen.getAllByRole('button', { name: t('admin.suspend') })[1];
    bob.focus();
    await press(bob);
    expect(admin.suspendUser).toHaveBeenCalledWith('u2');
    expect(screen.queryByText('bob@example.com')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(
      screen.getByLabelText(t('admin.searchUsers')),
    );
  });

  it("a Suspend's failed re-read keeps the row as the write left it and shows the error's toast", async () => {
    vi.mocked(admin.users)
      .mockResolvedValueOnce([USER('u1', 'ada')] as never)
      .mockRejectedValueOnce(new Error('offline') as never);
    vi.mocked(admin.suspendUser).mockResolvedValue(SUSPENDED as never);
    await openTab('admin.tabUsers');
    await press(screen.getByRole('button', { name: t('admin.suspend') }));
    expect(
      screen.getByRole('button', { name: t('admin.unsuspend') }),
    ).toBeInTheDocument();
    expect(useToastStore.getState().toasts).toHaveLength(1);
    expect(useToastStore.getState().toasts[0].severity).toBe('danger');
  });

  it("a demote's failed re-read keeps the list as the write left it and shows the error's toast", async () => {
    vi.mocked(admin.listModerators)
      .mockResolvedValueOnce([MOD('A', 'Alice'), MOD('B', 'Bob')] as never)
      .mockRejectedValueOnce(new Error('offline') as never);
    vi.mocked(admin.demoteModerator).mockResolvedValue(undefined as never);
    await openTab('admin.tabModerators');
    await press(
      screen.getAllByRole('button', { name: t('admin.moderators.demote') })[0],
    );
    await press(screen.getByRole('button', { name: t('common.confirm') }));
    expect(screen.queryByText('Alice@example.com')).not.toBeInTheDocument();
    expect(screen.getByText('Bob@example.com')).toBeInTheDocument();
    expect(useToastStore.getState().toasts).toHaveLength(1);
    expect(useToastStore.getState().toasts[0].severity).toBe('danger');
  });

  it('a Suspend after a failed search re-reads the query whose rows are drawn', async () => {
    vi.mocked(admin.users)
      .mockResolvedValueOnce([USER('u1', 'ada')] as never)
      .mockRejectedValueOnce(new Error('offline') as never)
      .mockResolvedValueOnce([USER('u1', 'ada')] as never);
    vi.mocked(admin.suspendUser).mockResolvedValue(SUSPENDED as never);
    await openTab('admin.tabUsers');
    fireEvent.change(screen.getByLabelText(t('admin.searchUsers')), {
      target: { value: 'bob' },
    });
    await press(screen.getByRole('button', { name: t('common.search') }));
    expect(screen.getByText('ada@example.com')).toBeInTheDocument();
    await press(screen.getByRole('button', { name: t('admin.suspend') }));
    expect(admin.users).toHaveBeenCalledTimes(3);
    expect(vi.mocked(admin.users).mock.calls[2]).toEqual([undefined]);
  });

  it("a re-read sent while the first load's spinner shows is a full load: its failure shows no toast", async () => {
    const mount = deferred<unknown>();
    vi.mocked(admin.listModerators)
      .mockReturnValueOnce(mount.promise as never)
      .mockRejectedValueOnce(new Error('offline') as never);
    vi.mocked(admin.promoteModerator).mockResolvedValue(undefined as never);
    await openTab('admin.tabModerators');
    fireEvent.change(
      screen.getByLabelText(t('admin.moderators.promotePlaceholder')),
      { target: { value: 'C' } },
    );
    await press(
      screen.getByRole('button', { name: t('admin.moderators.promote') }),
    );
    expect(admin.listModerators).toHaveBeenCalledTimes(2);
    expect(useToastStore.getState().toasts).toHaveLength(0);
    expect(spinnerIn('moderators')).toBeNull();
  });

  it('a lift takes the status it answers: a suspended account holding a deletion date goes back to PendingDeletion', async () => {
    vi.mocked(admin.users)
      .mockResolvedValueOnce([
        { ...USER('u1', 'ada'), account_status: 'Suspended' },
      ] as never)
      .mockReturnValueOnce(new Promise(() => {}) as never);
    vi.mocked(admin.unsuspendUser).mockResolvedValue({
      status: 'pending_deletion',
      user_id: 'u1',
    } as never);
    await openTab('admin.tabUsers');
    await press(screen.getByRole('button', { name: t('admin.unsuspend') }));
    expect(admin.unsuspendUser).toHaveBeenCalledWith('u1');
    // The row draws the status through its key (R812.2).
    expect(
      screen.getByText(t('admin.accountStatusPendingDeletion')),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(t('admin.accountStatusActive')),
    ).not.toBeInTheDocument();
  });

  it("a Suspend that lands while a search's spinner shows re-reads that search's query", async () => {
    const suspend = deferred<unknown>();
    vi.mocked(admin.users)
      .mockResolvedValueOnce([USER('u1', 'ada')] as never)
      .mockReturnValueOnce(new Promise(() => {}) as never)
      .mockResolvedValueOnce([USER('u2', 'bob')] as never);
    vi.mocked(admin.suspendUser).mockReturnValue(suspend.promise as never);
    await openTab('admin.tabUsers');
    await press(screen.getByRole('button', { name: t('admin.suspend') }));
    fireEvent.change(screen.getByLabelText(t('admin.searchUsers')), {
      target: { value: 'bob' },
    });
    await press(screen.getByRole('button', { name: t('common.search') }));
    await act(async () => {
      suspend.resolve(SUSPENDED);
    });
    expect(admin.users).toHaveBeenCalledTimes(3);
    expect(vi.mocked(admin.users).mock.calls[2]).toEqual([{ q: 'bob' }]);
    expect(screen.getByText('bob@example.com')).toBeInTheDocument();
  });

  it('a status the write answers that the map does not name leaves the row to the re-read', async () => {
    vi.mocked(admin.users)
      .mockResolvedValueOnce([
        { ...USER('u1', 'ada'), account_status: 'Suspended' },
      ] as never)
      .mockReturnValueOnce(new Promise(() => {}) as never);
    vi.mocked(admin.unsuspendUser).mockResolvedValue({
      status: 'something_new',
      user_id: 'u1',
    } as never);
    await openTab('admin.tabUsers');
    await press(screen.getByRole('button', { name: t('admin.unsuspend') }));
    expect(admin.unsuspendUser).toHaveBeenCalledWith('u1');
    expect(admin.users).toHaveBeenCalledTimes(2);
    expect(
      screen.getByText(t('admin.accountStatusSuspended')),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: t('admin.unsuspend') }),
    ).toBeInTheDocument();
  });
});
