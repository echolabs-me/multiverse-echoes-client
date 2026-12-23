import { describe, it, expect, vi, beforeEach } from 'vitest';
import { StrictMode } from 'react';
import { render, screen, fireEvent, act, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { AdminDashboardPage } from '../src/pages/AdminDashboardPage.tsx';
import { reportActionsFor } from '../src/lib/reportActions.ts';
import { admin } from '../src/lib/api/endpoints.ts';
import { ApiRequestError } from '../src/lib/api/client.ts';
import appI18n from '../src/i18n.ts';
import { useToastStore } from '../src/stores/useToastStore.ts';
import type { AdminReport, EchoStatus } from '../src/types/api.ts';

vi.mock('../src/stores/index.ts', () => ({
  useAuthStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({
      user: {
        display_name: 'Admin',
        account_type: 'Admin',
        subscription_tier: 'Free',
      },
    }),
}));

vi.mock('../src/lib/api/endpoints.ts', () => ({
  admin: {
    systemHealth: vi.fn(),
    reports: vi.fn(),
    resolveReport: vi.fn(),
  },
}));

// A report in the shape `GET /admin/reports` answers (`ReportResponse`).
function report(overrides: Partial<AdminReport> = {}): AdminReport {
  return {
    report_id: '0197a000-0000-7000-8000-000000000001',
    reporter_user_id: '0197a000-0000-7000-8000-000000000002',
    target_type: 'Echo',
    target_id: '0197a000-0000-7000-8000-000000000003',
    reason: 'Harassment',
    details: 'Details of the report',
    status: 'Pending',
    priority: 1,
    created_at: '2026-09-30T00:00:00Z',
    resolved_at: null,
    resolution: null,
    target_echo_status: 'Active',
    ...overrides,
  };
}

const testI18n = i18n.createInstance();
void testI18n.use(initReactI18next).init({
  resources: {
    en: {
      translation: {
        'admin.title': 'Admin Dashboard',
        'admin.tabDashboard': 'Dashboard',
        'admin.tabReports': 'Reports',
        // R284.5: the heading and its count are one key. The test text
        // differs from what code once wrote, so a join in code fails here.
        'admin.reportQueueCount': 'Reports waiting: {{number}}',
        'admin.slaDeadline': 'SLA deadline',
        'admin.priorityShort': 'P{{n}}',
        'admin.resolve': 'Resolve',
        'admin.selectAction': 'Select action',
        'admin.resolutionNotes': 'Resolution notes',
        'admin.actionQuarantine': 'Quarantine it',
        'admin.actionWarn': 'Warn them',
        'admin.actionSuspend': 'Suspend them',
        'admin.actionDismiss': 'Dismiss it',
        'admin.actionRestore': 'Restore it',
        'common.back': 'Back',
        'common.confirm': 'Confirm',
        'common.cancel': 'Cancel',
      },
    },
  },
  lng: 'en',
  interpolation: { escapeValue: false },
});

async function renderReports() {
  await act(async () => {
    render(
      <MemoryRouter initialEntries={['/admin']}>
        <I18nextProvider i18n={testI18n}>
          <AdminDashboardPage />
        </I18nextProvider>
      </MemoryRouter>,
    );
  });
  await act(async () => {
    fireEvent.click(screen.getByText('Reports'));
  });
}

async function openForm() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
  });
}

function optionValues(): string[] {
  const select = screen.getByLabelText('Select action');
  return within(select)
    .getAllByRole('option')
    .map((o) => (o as HTMLOptionElement).value);
}

beforeEach(() => {
  vi.mocked(admin.systemHealth).mockRejectedValue(new Error('not under test'));
  vi.mocked(admin.reports).mockReset();
  vi.mocked(admin.resolveReport).mockReset();
  vi.mocked(admin.reports).mockResolvedValue([report()]);
  useToastStore.setState({ toasts: [] });
});

describe('AdminDashboardPage reports', () => {
  it('shows a report with its numeric priority as a P-level, and no date the server does not send', async () => {
    await renderReports();

    expect(screen.getByText('Harassment')).toBeInTheDocument();
    const badge = screen.getByText('P1');
    expect(badge.className).toContain('warning');
    expect(screen.queryByText(/Invalid Date/)).not.toBeInTheDocument();
    expect(screen.queryByText(/SLA deadline/)).not.toBeInTheDocument();
    expect(screen.getByText('Reports waiting: 1')).toBeInTheDocument();
  });

  it('lists only open reports, so a resolved one stays out after a reload (R713.6)', async () => {
    vi.mocked(admin.reports).mockResolvedValue([
      report({ report_id: 'open-pending', reason: 'Pending one' }),
      report({
        report_id: 'open-reviewing',
        status: 'Reviewing',
        reason: 'Reviewing one',
      }),
      report({
        report_id: 'done-resolved',
        status: 'Resolved',
        reason: 'Resolved one',
      }),
      report({
        report_id: 'done-dismissed',
        status: 'Dismissed',
        reason: 'Dismissed one',
      }),
    ]);
    await renderReports();

    expect(screen.getByText('Pending one')).toBeInTheDocument();
    expect(screen.getByText('Reviewing one')).toBeInTheDocument();
    expect(screen.queryByText('Resolved one')).not.toBeInTheDocument();
    expect(screen.queryByText('Dismissed one')).not.toBeInTheDocument();
    expect(screen.getByText('Reports waiting: 2')).toBeInTheDocument();
  });

  it('lists the most urgent report first (priority 0 is P0), then the newest', async () => {
    vi.mocked(admin.reports).mockResolvedValue([
      report({
        report_id: 'p2-newest',
        priority: 2,
        reason: 'Order P2 newest',
        created_at: '2026-10-05T00:00:00Z',
      }),
      report({
        report_id: 'p0-newer',
        priority: 0,
        reason: 'Order P0 newer',
        created_at: '2026-10-03T00:00:00Z',
      }),
      report({
        report_id: 'p1',
        priority: 1,
        reason: 'Order P1',
        created_at: '2026-10-04T00:00:00Z',
      }),
      report({
        report_id: 'p0-older',
        priority: 0,
        reason: 'Order P0 older',
        created_at: '2026-10-01T00:00:00Z',
      }),
    ]);
    await renderReports();

    expect(screen.getAllByText(/^Order /).map((el) => el.textContent)).toEqual([
      'Order P0 newer',
      'Order P0 older',
      'Order P1',
      'Order P2 newest',
    ]);
  });

  it('offers only the actions the target allows (R713.2, R713.6)', () => {
    const echo = (status: EchoStatus | null) =>
      reportActionsFor(report({ target_echo_status: status }));
    expect(echo('Active')).toEqual([
      'Quarantine',
      'Warn',
      'Suspend',
      'Dismiss',
    ]);
    expect(echo('Hibernated')).toEqual([
      'Quarantine',
      'Warn',
      'Suspend',
      'Dismiss',
    ]);
    // R724.3: a Quarantined Echo's report still offers Quarantine, so a
    // Quarantine that left a share link live can be retried.
    expect(echo('Quarantined')).toEqual([
      'Quarantine',
      'Warn',
      'Suspend',
      'Dismiss',
      'Restore',
    ]);
    // R784: an Echo report whose Echo is gone (no row, or `Deleted`) offers
    // only Dismiss, since the server refuses Warn and Suspend on it with 409
    // `REPORT_TARGET_UNAVAILABLE` (R738).
    expect(echo(null)).toEqual(['Dismiss']);
    for (const target of ['User', 'Message'] as const) {
      expect(
        reportActionsFor(
          report({ target_type: target, target_echo_status: null }),
        ),
      ).toEqual(['Warn', 'Suspend', 'Dismiss']);
    }
    expect(
      reportActionsFor(
        report({ target_type: 'Content', target_echo_status: null }),
      ),
    ).toEqual(['Dismiss']);
  });

  it("renders the form's options from the target, opening on Dismiss", async () => {
    vi.mocked(admin.reports).mockResolvedValue([
      report({ target_echo_status: 'Quarantined' }),
    ]);
    await renderReports();
    await openForm();

    expect(optionValues()).toEqual([
      'Quarantine',
      'Warn',
      'Suspend',
      'Dismiss',
      'Restore',
    ]);
    expect(
      (screen.getByLabelText('Select action') as HTMLSelectElement).value,
    ).toBe('Dismiss');
    expect(
      screen.getByRole('option', { name: 'Restore it' }),
    ).toBeInTheDocument();

    // A choice left from an earlier opening does not carry over: the form
    // opens on Dismiss again, which every target allows.
    fireEvent.change(screen.getByLabelText('Select action'), {
      target: { value: 'Restore' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    });
    await openForm();
    expect(
      (screen.getByLabelText('Select action') as HTMLSelectElement).value,
    ).toBe('Dismiss');
  });

  it('keeps Confirm marked while the note is blank, and a press sends nothing (R797.1)', async () => {
    await renderReports();
    await openForm();
    const confirm = screen.getByRole('button', { name: 'Confirm' });
    // Marked, never disabled, so the button keeps focus; its handler refuses
    // the press.
    expect(confirm).toHaveAttribute('aria-disabled', 'true');
    expect(confirm).not.toBeDisabled();
    await act(async () => {
      fireEvent.click(confirm);
    });
    fireEvent.change(screen.getByLabelText('Resolution notes'), {
      target: { value: '   ' },
    });
    expect(confirm).toHaveAttribute('aria-disabled', 'true');
    expect(confirm).not.toBeDisabled();
    await act(async () => {
      fireEvent.click(confirm);
    });
    expect(admin.resolveReport).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Resolution notes'), {
      target: { value: 'Checked.' },
    });
    expect(confirm).toBeEnabled();
    expect(confirm).not.toHaveAttribute('aria-disabled');
  });

  it('sends exactly { action, resolution } and drops the resolved row', async () => {
    vi.mocked(admin.resolveReport).mockResolvedValue(
      report({ status: 'Resolved', resolution: 'Spam account.' }),
    );
    // The re-read after the resolve answers as the server would: the report
    // is resolved, no longer open (R784).
    vi.mocked(admin.reports)
      .mockResolvedValueOnce([report()])
      .mockResolvedValue([
        report({ status: 'Resolved', resolution: 'Spam account.' }),
      ]);
    await renderReports();
    await openForm();
    fireEvent.change(screen.getByLabelText('Select action'), {
      target: { value: 'Warn' },
    });
    fireEvent.change(screen.getByLabelText('Resolution notes'), {
      target: { value: 'Spam account.' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    });

    expect(admin.resolveReport).toHaveBeenCalledTimes(1);
    const [id, body] = vi.mocked(admin.resolveReport).mock.calls[0];
    expect(id).toBe('0197a000-0000-7000-8000-000000000001');
    // The body is exactly the server's `ResolveReportRequest`: its keys and
    // values, nothing more (field parity with `routes/reports.rs`).
    expect(JSON.parse(JSON.stringify(body))).toStrictEqual({
      action: 'Warn',
      resolution: 'Spam account.',
    });
    expect(screen.queryByText('Harassment')).not.toBeInTheDocument();
    expect(admin.reports).toHaveBeenCalledTimes(2);
  });

  it("keeps the row and its form when the server refuses, showing the code's text", async () => {
    vi.mocked(admin.resolveReport).mockRejectedValue(
      new ApiRequestError(409, 'REPORT_RESOLVED', 'already resolved'),
    );
    await renderReports();
    await openForm();
    fireEvent.change(screen.getByLabelText('Resolution notes'), {
      target: { value: 'Checked.' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    });

    expect(screen.getByText('Harassment')).toBeInTheDocument();
    expect(screen.getByLabelText('Resolution notes')).toHaveValue('Checked.');
    const toasts = useToastStore.getState().toasts;
    expect(toasts).toHaveLength(1);
    // The app's translator gives the code's own text from `en.json`.
    expect(toasts[0].message).toBe(appI18n.t('errors.REPORT_RESOLVED'));
    expect(toasts[0].message).not.toBe('errors.REPORT_RESOLVED');
  });

  it("keeps the row on a 503 SHARE_LINKS_NOT_WITHDRAWN, showing the code's text (R724.3)", async () => {
    vi.mocked(admin.resolveReport).mockRejectedValue(
      new ApiRequestError(503, 'SHARE_LINKS_NOT_WITHDRAWN', 'links left'),
    );
    await renderReports();
    await openForm();
    fireEvent.change(screen.getByLabelText('Resolution notes'), {
      target: { value: 'Checked.' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    });

    expect(screen.getByText('Harassment')).toBeInTheDocument();
    const toasts = useToastStore.getState().toasts;
    expect(toasts).toHaveLength(1);
    expect(toasts[0].message).toBe(
      appI18n.t('errors.SHARE_LINKS_NOT_WITHDRAWN'),
    );
    expect(toasts[0].message).not.toBe('errors.SHARE_LINKS_NOT_WITHDRAWN');
  });
});

// A promise the test settles when it chooses.
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const ECHO = '0197a000-0000-7000-8000-0000000000e1';
const FIRST = 'report-first';
const SECOND = 'report-second';

// Two open reports about one Echo, the first the more urgent, so it is drawn
// first.
function twoAbout(status: EchoStatus | null): AdminReport[] {
  return [
    report({
      report_id: FIRST,
      target_id: ECHO,
      priority: 0,
      reason: 'First report',
      target_echo_status: status,
    }),
    report({
      report_id: SECOND,
      target_id: ECHO,
      priority: 1,
      reason: 'Second report',
      target_echo_status: status,
    }),
  ];
}

// The Resolve button on the card that shows `reason`.
function resolveButtonOf(reason: string): HTMLElement {
  const buttons = screen.getAllByRole('button', { name: 'Resolve' });
  const button = buttons.find((b) =>
    b.closest('div.flex.items-start')?.textContent?.includes(reason),
  );
  if (!button) throw new Error(`no Resolve button on the card "${reason}"`);
  return button;
}

async function resolveWith(action: string, notes: string) {
  fireEvent.change(screen.getByLabelText('Select action'), {
    target: { value: action },
  });
  fireEvent.change(screen.getByLabelText('Resolution notes'), {
    target: { value: notes },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  });
}

describe('AdminDashboardPage reports: a resolve reads the queue again (R784)', () => {
  it('offers only Dismiss in the form of an Echo report whose Echo is gone', async () => {
    vi.mocked(admin.reports).mockResolvedValue([
      report({ target_echo_status: null }),
    ]);
    await renderReports();
    await openForm();
    expect(optionValues()).toEqual(['Dismiss']);
  });

  it('a Quarantine of one report leaves another report about the same Echo offering Restore', async () => {
    vi.mocked(admin.reports)
      .mockResolvedValueOnce(twoAbout('Active'))
      .mockResolvedValue([
        { ...twoAbout('Quarantined')[0], status: 'Resolved' },
        twoAbout('Quarantined')[1],
      ]);
    vi.mocked(admin.resolveReport).mockResolvedValue(
      report({ report_id: FIRST, status: 'Resolved' }),
    );
    await renderReports();
    await act(async () => {
      fireEvent.click(resolveButtonOf('First report'));
    });
    await resolveWith('Quarantine', 'Quarantined it.');

    expect(admin.reports).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('First report')).not.toBeInTheDocument();
    await openForm();
    expect(optionValues()).toEqual([
      'Quarantine',
      'Warn',
      'Suspend',
      'Dismiss',
      'Restore',
    ]);
  });

  it("keeps the newest re-read's queue when an older one lands after it", async () => {
    const third = report({
      report_id: 'report-third',
      priority: 2,
      reason: 'Third report',
    });
    const older = deferred<AdminReport[]>();
    const newer = deferred<AdminReport[]>();
    vi.mocked(admin.reports)
      .mockResolvedValueOnce([...twoAbout('Active'), third])
      .mockReturnValueOnce(older.promise)
      .mockReturnValueOnce(newer.promise);
    vi.mocked(admin.resolveReport).mockResolvedValue(
      report({ status: 'Resolved' }),
    );
    await renderReports();

    // The first resolve's re-read is held; the second's starts after it.
    await act(async () => {
      fireEvent.click(resolveButtonOf('First report'));
    });
    await resolveWith('Dismiss', 'Not abuse.');
    await act(async () => {
      fireEvent.click(resolveButtonOf('Second report'));
    });
    await resolveWith('Dismiss', 'Not abuse either.');
    expect(admin.reports).toHaveBeenCalledTimes(3);

    // The newer re-read lands first, then the older one, which still lists
    // the second report as open.
    await act(async () => {
      newer.resolve([third]);
    });
    await act(async () => {
      older.resolve([...twoAbout('Active').slice(1), third]);
    });

    expect(screen.getByText('Third report')).toBeInTheDocument();
    expect(screen.queryByText('Second report')).not.toBeInTheDocument();
    expect(screen.getByText('Reports waiting: 1')).toBeInTheDocument();
  });

  it("resets an open form's Restore to Dismiss when a resolve of another report restores the Echo", async () => {
    const held = deferred<AdminReport>();
    vi.mocked(admin.reports)
      .mockResolvedValueOnce(twoAbout('Quarantined'))
      .mockResolvedValue([
        { ...twoAbout('Active')[0], status: 'Dismissed' },
        twoAbout('Active')[1],
      ]);
    vi.mocked(admin.resolveReport).mockReturnValue(held.promise);
    await renderReports();

    // The first report's Restore is sent and held; the second report's form
    // opens meanwhile with Restore chosen.
    await act(async () => {
      fireEvent.click(resolveButtonOf('First report'));
    });
    await resolveWith('Restore', 'Restored it.');
    await act(async () => {
      fireEvent.click(resolveButtonOf('Second report'));
    });
    fireEvent.change(screen.getByLabelText('Select action'), {
      target: { value: 'Restore' },
    });
    expect(
      (screen.getByLabelText('Select action') as HTMLSelectElement).value,
    ).toBe('Restore');

    await act(async () => {
      held.resolve(report({ report_id: FIRST, status: 'Dismissed' }));
    });

    expect(admin.reports).toHaveBeenCalledTimes(2);
    expect(optionValues()).toEqual([
      'Quarantine',
      'Warn',
      'Suspend',
      'Dismiss',
    ]);
    expect(
      (screen.getByLabelText('Select action') as HTMLSelectElement).value,
    ).toBe('Dismiss');
  });

  it("keeps an open form's chosen action and notes when the re-read still lists its report and still offers the action", async () => {
    const held = deferred<AdminReport>();
    vi.mocked(admin.reports)
      .mockResolvedValueOnce(twoAbout('Active'))
      .mockResolvedValue([
        { ...twoAbout('Active')[0], status: 'Dismissed' },
        twoAbout('Active')[1],
      ]);
    vi.mocked(admin.resolveReport).mockReturnValue(held.promise);
    await renderReports();

    await act(async () => {
      fireEvent.click(resolveButtonOf('First report'));
    });
    await resolveWith('Dismiss', 'Not abuse.');
    await act(async () => {
      fireEvent.click(resolveButtonOf('Second report'));
    });
    fireEvent.change(screen.getByLabelText('Select action'), {
      target: { value: 'Warn' },
    });
    fireEvent.change(screen.getByLabelText('Resolution notes'), {
      target: { value: 'A draft.' },
    });

    await act(async () => {
      held.resolve(report({ report_id: FIRST, status: 'Dismissed' }));
    });

    expect(admin.reports).toHaveBeenCalledTimes(2);
    expect(
      (screen.getByLabelText('Select action') as HTMLSelectElement).value,
    ).toBe('Warn');
    expect(screen.getByLabelText('Resolution notes')).toHaveValue('A draft.');
  });

  it("closes an open form whose report the re-read no longer lists, with focus off the page's body", async () => {
    const held = deferred<AdminReport>();
    vi.mocked(admin.reports)
      .mockResolvedValueOnce(twoAbout('Active'))
      // Both are resolved by the time the re-read answers: the second by
      // another moderator.
      .mockResolvedValue(
        twoAbout('Active').map((r) => ({ ...r, status: 'Resolved' as const })),
      );
    vi.mocked(admin.resolveReport).mockReturnValue(held.promise);
    await renderReports();

    await act(async () => {
      fireEvent.click(resolveButtonOf('First report'));
    });
    await resolveWith('Warn', 'Warned them.');
    await act(async () => {
      fireEvent.click(resolveButtonOf('Second report'));
    });
    fireEvent.change(screen.getByLabelText('Resolution notes'), {
      target: { value: 'A draft.' },
    });
    expect(document.activeElement).toBe(screen.getByLabelText('Select action'));

    await act(async () => {
      held.resolve(report({ report_id: FIRST, status: 'Resolved' }));
    });

    expect(screen.queryByLabelText('Select action')).not.toBeInTheDocument();
    expect(screen.getByText('Reports waiting: 0')).toBeInTheDocument();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(screen.getByText('Reports waiting: 0'));
  });

  // As every admin write's catch shows it (admin-write-failures.test.tsx,
  // R286): a refusal the server explains, with no link, and a failure with
  // no text of its own, with the platform link.
  const rereadFailures: [string, () => Error, string, boolean][] = [
    [
      'a refusal the server explains',
      () => new ApiRequestError(403, 'FORBIDDEN', 'The server says no.'),
      'errors.FORBIDDEN',
      false,
    ],
    [
      'a failure with no text of its own',
      () => new TypeError('Failed to fetch'),
      'errors.INTERNAL_ERROR',
      true,
    ],
  ];
  for (const [kind, error, key, platformLink] of rereadFailures) {
    it(`leaves the queue as the resolve left it and shows the error's toast when a re-read fails: ${kind}`, async () => {
      vi.mocked(admin.reports)
        .mockResolvedValueOnce(twoAbout('Active'))
        .mockRejectedValue(error());
      vi.mocked(admin.resolveReport).mockResolvedValue(
        report({ report_id: FIRST, status: 'Resolved' }),
      );
      await renderReports();
      await act(async () => {
        fireEvent.click(resolveButtonOf('First report'));
      });
      await resolveWith('Dismiss', 'Not abuse.');

      expect(admin.reports).toHaveBeenCalledTimes(2);
      expect(screen.queryByText('First report')).not.toBeInTheDocument();
      expect(screen.getByText('Second report')).toBeInTheDocument();
      expect(useToastStore.getState().toasts).toEqual([
        expect.objectContaining({
          message: appI18n.t(key),
          severity: 'danger',
          platformLink,
        }),
      ]);
    });
  }

  it("moves focus to the queue's heading when a re-read drops the card whose Resolve button holds it", async () => {
    const reread = deferred<AdminReport[]>();
    const third = report({
      report_id: 'report-third',
      priority: 2,
      reason: 'Third report',
    });
    vi.mocked(admin.reports)
      .mockResolvedValueOnce([...twoAbout('Active'), third])
      .mockReturnValueOnce(reread.promise);
    vi.mocked(admin.resolveReport).mockResolvedValue(
      report({ report_id: FIRST, status: 'Dismissed' }),
    );
    await renderReports();

    // The first report's resolve ends and its form closes; its re-read is
    // held while focus moves to the second report's Resolve button, with no
    // form open.
    await act(async () => {
      fireEvent.click(resolveButtonOf('First report'));
    });
    await resolveWith('Dismiss', 'Not abuse.');
    expect(screen.queryByLabelText('Select action')).not.toBeInTheDocument();
    act(() => {
      resolveButtonOf('Second report').focus();
    });
    expect(document.activeElement).toBe(resolveButtonOf('Second report'));

    // The second report was resolved by another moderator meanwhile.
    await act(async () => {
      reread.resolve([third]);
    });

    expect(admin.reports).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Second report')).not.toBeInTheDocument();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(screen.getByText('Reports waiting: 1'));
  });

  it('shows no toast for an older re-read that fails after a newer one landed', async () => {
    const older = deferred<AdminReport[]>();
    const third = report({
      report_id: 'report-third',
      priority: 2,
      reason: 'Third report',
    });
    vi.mocked(admin.reports)
      .mockResolvedValueOnce([...twoAbout('Active'), third])
      .mockReturnValueOnce(
        older.promise.then(() => {
          throw new ApiRequestError(500, 'INTERNAL_ERROR', 'late failure');
        }),
      )
      .mockResolvedValueOnce([third]);
    vi.mocked(admin.resolveReport).mockResolvedValue(
      report({ status: 'Resolved' }),
    );
    await renderReports();

    await act(async () => {
      fireEvent.click(resolveButtonOf('First report'));
    });
    await resolveWith('Dismiss', 'Not abuse.');
    await act(async () => {
      fireEvent.click(resolveButtonOf('Second report'));
    });
    await resolveWith('Dismiss', 'Not abuse either.');
    expect(admin.reports).toHaveBeenCalledTimes(3);
    expect(screen.getByText('Reports waiting: 1')).toBeInTheDocument();

    await act(async () => {
      older.resolve([]);
    });

    expect(useToastStore.getState().toasts).toHaveLength(0);
    expect(screen.getByText('Third report')).toBeInTheDocument();
  });

  it('shows the empty queue and no toast when the first load fails', async () => {
    vi.mocked(admin.reports).mockRejectedValue(
      new ApiRequestError(500, 'INTERNAL_ERROR', 'database unavailable'),
    );
    await renderReports();

    expect(screen.getByText('Reports waiting: 0')).toBeInTheDocument();
    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it('keeps its spinner until the newest load answers, when an older one settles first', async () => {
    // Under StrictMode the tab mounts twice, so it starts two loads. The
    // first answers at once with an empty queue, which is dropped; the
    // second is held.
    const newest = deferred<AdminReport[]>();
    vi.mocked(admin.reports)
      .mockResolvedValueOnce([])
      .mockReturnValueOnce(newest.promise);
    await act(async () => {
      render(
        <StrictMode>
          <MemoryRouter initialEntries={['/admin']}>
            <I18nextProvider i18n={testI18n}>
              <AdminDashboardPage />
            </I18nextProvider>
          </MemoryRouter>
        </StrictMode>,
      );
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Reports'));
    });

    expect(admin.reports).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/^Reports waiting/)).not.toBeInTheDocument();

    await act(async () => {
      newest.resolve([report()]);
    });
    expect(screen.getByText('Reports waiting: 1')).toBeInTheDocument();
    expect(screen.getByText('Harassment')).toBeInTheDocument();
  });
});
