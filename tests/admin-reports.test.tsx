import { describe, it, expect, vi, beforeEach } from 'vitest';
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
    expect(echo(null)).toEqual(['Warn', 'Suspend', 'Dismiss']);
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

  it('keeps Confirm disabled while the note is blank', async () => {
    await renderReports();
    await openForm();
    const confirm = screen.getByRole('button', { name: 'Confirm' });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Resolution notes'), {
      target: { value: '   ' },
    });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Resolution notes'), {
      target: { value: 'Checked.' },
    });
    expect(confirm).toBeEnabled();
  });

  it('sends exactly { action, resolution } and drops the resolved row', async () => {
    vi.mocked(admin.resolveReport).mockResolvedValue(
      report({ status: 'Resolved', resolution: 'Spam account.' }),
    );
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
