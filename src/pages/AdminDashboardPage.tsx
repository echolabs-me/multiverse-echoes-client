import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Users,
  Globe,
  Shield,
  Database,
  Search,
  Clock,
  Download,
} from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Tabs,
  Button,
  Badge,
  Spinner,
  Card,
  Modal,
} from '../components/index.ts';
import { OverrideDunningPhaseModal } from '../components/admin/billing/OverrideDunningPhaseModal.tsx';
import { TriggerSnapshotButton } from '../components/admin/billing/TriggerSnapshotButton.tsx';
import { useAuthStore } from '../stores/index.ts';
import { admin, adminBilling, adminShare } from '../lib/api/endpoints.ts';
import { request } from '../lib/api/client.ts';
import {
  translateCaughtError,
  isPlatformError,
} from '../lib/translateError.ts';
import { formatUsdCents } from '../lib/format.ts';
import { useToastStore } from '../stores/useToastStore.ts';
import { useInFlight } from '../hooks/useInFlight.ts';
import { markers } from '../lib/inFlightMarkers.ts';
import { isOpenReport, reportActionsFor } from '../lib/reportActions.ts';
import { formatDate, formatDateTime } from '../lib/formatDate.ts';
import { ownValue } from '../lib/ownValue.ts';
import {
  ANONYMISED_REASON,
  feedbackStatusText,
  feedbackTypeText,
  tierText,
} from '../lib/serverValueLabels.ts';
import type {
  SystemHealth,
  AdminReport,
  ReportAction,
  AccountStatus,
  AdminUser,
  Shard,
  FeedbackEntry,
  ModeratorUserItem,
  ReportTargetType,
  ShardType,
} from '../types/api.ts';
import type {
  AdminRevenueSnapshotItem,
  AdminShareTokenSummary,
  BillingHealthDunningState,
  CryptoBillingProvider,
  DunningPhase,
  FeedbackPriority,
  FeedbackStatus,
  FeedbackType,
  ShardStatus,
} from '../types/generated.ts';

/** Each payment provider's own brand name, the same in every language. */
const PROVIDER_NAME: Record<CryptoBillingProvider, string> = {
  nowpayments: 'NOWPayments',
  xaman: 'Xaman',
};

/** Each feedback priority's number, the one a report's priority is sent as. */
const PRIORITY_NUMBER: Record<FeedbackPriority, number> = {
  P0: 0,
  P1: 1,
  P2: 2,
  P3: 3,
  P4: 4,
};

type AdminTab =
  | 'dashboard'
  | 'reports'
  | 'users'
  | 'shards'
  | 'controls'
  | 'analytics'
  | 'billing'
  | 'feedback'
  | 'moderators'
  | 'share-tokens';

type ShareTokenStatusFilter = 'any' | 'active' | 'revoked' | 'expired';

export function AdminDashboardPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);

  const [activeTab, setActiveTab] = useState<AdminTab>('dashboard');

  // Gate: Admin only
  if (!user || user.account_type !== 'Admin') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas">
        <div className="text-center">
          <Shield size={48} className="mx-auto mbe-4 text-danger" />
          <h1 className="text-xl font-semibold text-text-primary">
            {t('admin.accessDenied')}
          </h1>
          <p className="mbs-2 text-text-secondary">
            {t('admin.accessDeniedDesc')}
          </p>
          <Button className="mbs-4" onClick={() => navigate('/dashboard')}>
            {t('common.back')}
          </Button>
        </div>
      </div>
    );
  }

  // Each view is its tab's content, so <Tabs> renders it inside the active
  // tab's role="tabpanel" (as SettingsPage does) and assistive tech reaches it
  // from the tab that controls it, rather than finding the panel empty.
  // Each label is a literal t() call, so check-i18n-keys.js reads it.
  const tabs = [
    { id: 'dashboard', label: t('admin.tabDashboard'), View: DashboardView },
    { id: 'reports', label: t('admin.tabReports'), View: ReportsView },
    { id: 'users', label: t('admin.tabUsers'), View: UsersView },
    { id: 'moderators', label: t('admin.tabModerators'), View: ModeratorsView },
    { id: 'shards', label: t('admin.tabShards'), View: ShardsView },
    { id: 'controls', label: t('admin.tabControls'), View: ControlsView },
    { id: 'analytics', label: t('admin.tabAnalytics'), View: AnalyticsView },
    { id: 'billing', label: t('admin.tabBilling'), View: BillingView },
    { id: 'feedback', label: t('admin.tabFeedback'), View: FeedbackQueueView },
    {
      id: 'share-tokens',
      label: t('admin.tabShareTokens'),
      View: ShareTokensView,
    },
  ].map(({ id, label, View }) => ({
    id,
    label,
    content: (
      <div className="mx-auto max-w-6xl py-6">
        <View />
      </div>
    ),
  }));

  return (
    <div className="min-h-screen bg-canvas">
      {/* Header */}
      <header className="border-be border-border bg-surface px-6 py-4">
        <div className="flex items-center gap-3">
          <Shield size={24} className="text-accent" />
          <h1 className="text-xl font-semibold text-text-primary">
            {t('admin.title')}
          </h1>
        </div>
      </header>

      {/* Tabs, each with its view in its panel */}
      <div className="px-6">
        <Tabs
          tabs={tabs}
          activeTab={activeTab}
          onTabChange={(id) => setActiveTab(id as AdminTab)}
        />
      </div>
    </div>
  );
}

// --- Dashboard View ---
function DashboardView() {
  const { t } = useTranslation();
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      try {
        setHealth(await admin.systemHealth());
      } catch {
        // Will show empty state
      } finally {
        setIsLoading(false);
      }
    };
    void load();
  }, []);

  if (isLoading) return <Spinner />;

  const metrics = health
    ? [
        {
          label: t('admin.tickNumber'),
          value: String(health.tick_number),
          icon: <Activity size={16} />,
        },
        {
          label: t('admin.tickDuration'),
          value: `${String(health.tick_duration_ms)}ms`,
          icon: <Clock size={16} />,
          warn: health.tick_duration_ms > 5000,
        },
        {
          label: t('admin.ramUsage'),
          value: `${String(health.ram_usage_mb)} MB`,
          icon: <Database size={16} />,
          warn: health.ram_usage_mb > 4096,
        },
        {
          label: t('admin.vramUsage'),
          value:
            health.vram_total_mb > 0
              ? `${String(health.vram_usage_mb)} / ${String(health.vram_total_mb)} MB`
              : `${String(health.vram_usage_mb)} MB`,
          icon: <Database size={16} />,
          warn:
            health.vram_total_mb > 0 &&
            health.vram_usage_mb / health.vram_total_mb > 0.9,
        },
        {
          label: t('admin.activeEchoes'),
          value: String(health.active_echoes),
          icon: <Users size={16} />,
        },
        {
          label: t('admin.hibernatedEchoes'),
          value: String(health.hibernated_echoes),
          icon: <Users size={16} />,
        },
        {
          label: t('admin.totalUsers'),
          value: String(health.total_users),
          icon: <Users size={16} />,
        },
        {
          label: t('admin.totalShards'),
          value: String(health.total_shards),
          icon: <Globe size={16} />,
        },
      ]
    : [];

  return (
    <div className="space-y-6">
      {/* Metrics grid */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {metrics.map((m) => (
          <Card key={m.label}>
            <div className="flex items-center gap-2">
              <span className={m.warn ? 'text-danger' : 'text-text-muted'}>
                {m.icon}
              </span>
              <div>
                <p className="text-xs text-text-muted">{m.label}</p>
                <p
                  className={`text-lg font-semibold ${m.warn ? 'text-danger' : 'text-text-primary'}`}
                >
                  {m.value}
                </p>
              </div>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}

// --- Reports View ---

function ReportsView() {
  const { t } = useTranslation();
  const [reports, setReports] = useState<AdminReport[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [resolveId, setResolveId] = useState<string | null>(null);
  const [resolveAction, setResolveAction] = useState<ReportAction>('Dismiss');
  const [resolveNotes, setResolveNotes] = useState('');
  const addToast = useToastStore((s) => s.addToast);
  const inFlight = useInFlight();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const actionRef = useRef<HTMLSelectElement>(null);
  const resolvingRef = useRef<string | null>(null);
  // Set when a resolve removes the report whose Resolve button held focus
  // while another report's form was open (R740, read 1), or when a re-read
  // drops a card whose Resolve button holds focus, form open or not (R784).
  const refocusRef = useRef(false);
  // Loads are numbered, and only the newest one's answer sets the queue: an
  // older load landing after a newer one cannot put back reports, or Echo
  // states, the newer one changed (R784).
  const loadSeqRef = useRef(0);
  // The open form's report and chosen action, as last drawn, for a re-read
  // that lands while the form is open (R784).
  const formRef = useRef<{ id: string | null; action: ReportAction }>({
    id: null,
    action: 'Dismiss',
  });
  useEffect(() => {
    formRef.current = { id: resolveId, action: resolveAction };
  }, [resolveId, resolveAction]);

  // The Resolve button gives way to its form, so focus moves into the form.
  // When the form closes (its Cancel or Confirm button, or a re-read that no
  // longer lists its report, R784), the form leaves the page: focus goes
  // back to the report's Resolve button, or, when a resolve or a re-read
  // removed the report, to the queue's heading, not to the page's body
  // (ME-ACC-001 §4.2).
  useEffect(() => {
    if (resolveId !== null) {
      resolvingRef.current = resolveId;
      actionRef.current?.focus();
      return;
    }
    const id = resolvingRef.current;
    if (id === null) return;
    resolvingRef.current = null;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const again = document.querySelector<HTMLElement>(
      `[data-resolve-report="${CSS.escape(id)}"]`,
    );
    (again ?? headingRef.current)?.focus();
  }, [resolveId]);

  // A resolve that ends while another report's form is open removes its
  // report's card, and with it that card's Resolve button, and a re-read can
  // remove any card (R784). When that button held focus, focus goes to the
  // queue's heading, not to the page's body (ME-ACC-001 §4.2).
  useEffect(() => {
    if (!refocusRef.current) return;
    refocusRef.current = false;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    headingRef.current?.focus();
  }, [reports]);

  const actionLabel = (action: ReportAction): string => {
    switch (action) {
      case 'Quarantine':
        return t('admin.actionQuarantine');
      case 'Warn':
        return t('admin.actionWarn');
      case 'Suspend':
        return t('admin.actionSuspend');
      case 'Dismiss':
        return t('admin.actionDismiss');
      case 'Restore':
        return t('admin.actionRestore');
    }
  };

  // Reads the queue: on mount, and again after every resolve that succeeds,
  // so every other report about the same Echo offers what the Echo's new
  // state allows (R784). A re-read shows no spinner.
  const load = useCallback(
    async (reread: boolean) => {
      loadSeqRef.current += 1;
      const seq = loadSeqRef.current;
      try {
        // The queue lists only open reports, so a resolved one stays out of
        // it after a reload (R713.6).
        const r = (await admin.reports()).filter(isOpenReport);
        if (seq !== loadSeqRef.current) return;
        // The most urgent first (the priority is a number, 0 is P0), then
        // the newest.
        r.sort((a, b) => {
          if (a.priority !== b.priority) return a.priority - b.priority;
          return b.created_at.localeCompare(a.created_at);
        });
        // A card the re-read drops takes its Resolve button with it: when
        // that button holds focus, focus goes to the queue's heading.
        const active = document.activeElement;
        if (
          active instanceof HTMLElement &&
          active.dataset.resolveReport !== undefined &&
          !r.some((x) => x.report_id === active.dataset.resolveReport)
        ) {
          refocusRef.current = true;
        }
        setReports(r);
        const form = formRef.current;
        if (form.id === null) return;
        const listed = r.find((x) => x.report_id === form.id);
        if (listed === undefined) {
          // The open form's report has left the queue: its form closes as a
          // resolve of it closes it, and the close effect moves focus.
          setResolveId(null);
          setResolveNotes('');
        } else if (!reportActionsFor(listed).includes(form.action)) {
          // Every report offers Dismiss.
          setResolveAction('Dismiss');
        }
      } catch (err) {
        if (seq !== loadSeqRef.current) return;
        // The mount's failure shows the empty queue; a re-read's leaves the
        // queue as the resolve left it, with the error's toast.
        if (reread) {
          addToast(translateCaughtError(err), 'danger', {
            platformLink: isPlatformError(err),
          });
        }
      } finally {
        if (seq === loadSeqRef.current) setIsLoading(false);
      }
    },
    [addToast],
  );

  useEffect(() => {
    void (async () => {
      await load(false);
    })();
  }, [load]);

  const handleResolve = async () => {
    if (!resolveId || !resolveNotes.trim()) return;
    const reportId = resolveId;
    await inFlight.run(markers.resolveReport(reportId), async () => {
      try {
        await admin.resolveReport(reportId, {
          action: resolveAction,
          resolution: resolveNotes,
        });
        const active = document.activeElement;
        if (
          resolvingRef.current !== reportId &&
          active instanceof HTMLElement &&
          active.dataset.resolveReport === reportId
        ) {
          refocusRef.current = true;
        }
        setReports((prev) => prev.filter((r) => r.report_id !== reportId));
        // Another report's form opened while this resolve ran keeps its
        // notes; only this report's form closes.
        if (resolvingRef.current === reportId) {
          setResolveId(null);
          setResolveNotes('');
        }
        // The resolve may have changed the Echo every other report about it
        // names, so the queue is read again (R784).
        void load(true);
      } catch (err) {
        addToast(translateCaughtError(err), 'danger', {
          platformLink: isPlatformError(err),
        });
      }
    });
  };

  if (isLoading) return <Spinner />;

  const targetLabel: Record<ReportTargetType, string> = {
    Echo: t('admin.reportTargetEcho'),
    User: t('admin.reportTargetUser'),
    Content: t('admin.reportTargetContent'),
    Message: t('admin.reportTargetMessage'),
  };

  // The server sends the priority as a number: 0 is P0, the most urgent.
  const priorityColors: Record<
    number,
    'danger' | 'warning' | 'info' | 'default'
  > = {
    0: 'danger',
    1: 'warning',
    2: 'info',
    3: 'default',
  };

  return (
    <div className="space-y-4">
      <h3
        ref={headingRef}
        tabIndex={-1}
        className="text-sm font-semibold text-text-secondary"
      >
        {t('admin.reportQueueCount', { number: reports.length })}
      </h3>
      {reports.length === 0 ? (
        <p className="py-8 text-center text-text-muted">
          {t('admin.noReports')}
        </p>
      ) : (
        reports.map((report) => (
          <Card key={report.report_id}>
            <div className="flex items-start justify-between gap-4">
              <div className="flex-1">
                <div className="flex items-center gap-2">
                  <Badge variant={priorityColors[report.priority] ?? 'default'}>
                    {t('admin.priorityShort', { n: report.priority })}
                  </Badge>
                  <span className="text-sm font-medium text-text-primary">
                    {t('admin.reportTargetValue', {
                      label:
                        ownValue(targetLabel, report.target_type) ??
                        report.target_type,
                      id: report.target_id.slice(0, 8),
                    })}
                  </span>
                </div>
                <p className="mbs-1 text-sm text-text-secondary">
                  {report.reason === ANONYMISED_REASON
                    ? t('admin.reportReasonAnonymised')
                    : report.reason}
                </p>
                {report.details && (
                  <p className="mbs-1 text-xs text-text-muted">
                    {report.details}
                  </p>
                )}
                <div className="mbs-2 flex items-center gap-3 text-xs text-text-muted">
                  <span>{formatDateTime(report.created_at)}</span>
                </div>
              </div>

              {resolveId === report.report_id ? (
                <div className="flex flex-col gap-2">
                  <select
                    ref={actionRef}
                    value={resolveAction}
                    onChange={(e) =>
                      setResolveAction(e.target.value as ReportAction)
                    }
                    className="rounded-sm border border-border bg-surface px-2 py-1 text-sm text-text-primary"
                    aria-label={t('admin.selectAction')}
                  >
                    {reportActionsFor(report).map((action) => (
                      <option key={action} value={action}>
                        {actionLabel(action)}
                      </option>
                    ))}
                  </select>
                  <textarea
                    value={resolveNotes}
                    onChange={(e) => setResolveNotes(e.target.value)}
                    placeholder={t('admin.resolutionNotes')}
                    className="rounded-sm border border-border bg-surface px-2 py-1 text-sm text-text-primary"
                    rows={2}
                    aria-label={t('admin.resolutionNotes')}
                  />
                  <div className="flex gap-1">
                    <Button
                      variant="primary"
                      onClick={() => void handleResolve()}
                      aria-disabled={
                        !resolveNotes.trim() ||
                        inFlight.isHeld(
                          markers.resolveReport(report.report_id),
                        ) ||
                        undefined
                      }
                      className="text-xs"
                    >
                      {t('common.confirm')}
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        // While the resolve is held the form stays open, as
                        // the button is marked (R797.1).
                        if (
                          inFlight.isHeld(
                            markers.resolveReport(report.report_id),
                          )
                        ) {
                          return;
                        }
                        setResolveId(null);
                      }}
                      aria-disabled={
                        inFlight.isHeld(
                          markers.resolveReport(report.report_id),
                        ) || undefined
                      }
                      className="text-xs"
                    >
                      {t('common.cancel')}
                    </Button>
                  </div>
                </div>
              ) : (
                <Button
                  variant="secondary"
                  data-resolve-report={report.report_id}
                  onClick={() => {
                    // Every target allows Dismiss, so the form opens on it,
                    // and each form starts empty, not with another report's
                    // draft.
                    setResolveAction('Dismiss');
                    setResolveNotes('');
                    setResolveId(report.report_id);
                  }}
                  className="text-xs"
                >
                  {t('admin.resolve')}
                </Button>
              )}
            </div>
          </Card>
        ))
      )}
    </div>
  );
}

// --- Users View ---

// The status a suspend or a lift answers (`UserStatusResponse.status`,
// `crates/api/src/routes/admin.rs`), as the row's account status.
const ANSWERED_STATUS: Partial<Record<string, AccountStatus>> = {
  active: 'Active',
  pending_deletion: 'PendingDeletion',
  suspended: 'Suspended',
};

function UsersView() {
  const { t } = useTranslation();
  // One key per value of each generated type, as `targetLabel` maps a
  // report's target, so the type check fails when the server adds a value.
  const accountStatusLabel: Record<AccountStatus, string> = {
    Active: t('admin.accountStatusActive'),
    Suspended: t('admin.accountStatusSuspended'),
    PendingDeletion: t('admin.accountStatusPendingDeletion'),
    Deleted: t('admin.accountStatusDeleted'),
    Purging: t('admin.accountStatusPurging'),
  };
  // `AdminUserSummary` carries both as strings (`format!("{:?}")` of the
  // enum, `crates/api/src/routes/admin.rs`), so each is read by `ownValue`,
  // with the raw value only for a value its map lacks.
  const accountStatusText = (value: string) =>
    ownValue(accountStatusLabel, value) ?? value;
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const addToast = useToastStore((s) => s.addToast);
  const inFlight = useInFlight();
  // Loads are numbered, and only the newest one's answer sets the rows and
  // ends the spinner: an older search or reload landing after a newer one
  // cannot put back the rows it replaced (R797.4). A re-read after a write
  // shows no spinner, as the Reports tab's does (R784), so the table, and
  // the button that holds focus, stays drawn.
  const loadSeqRef = useRef(0);

  const searchRef = useRef<HTMLInputElement>(null);
  const refocusRef = useRef(false);
  // The query the drawn rows were read for, set only when a read lands: a
  // re-read after a write reads it while rows are drawn, never the text
  // typed since nor a search that failed, as the share-token list re-reads
  // by its applied filter.
  const appliedQueryRef = useRef<string | undefined>(undefined);
  // The query of the newest load sent: a re-read sent while a search's
  // spinner shows reads it instead, since no rows are drawn.
  const sentQueryRef = useRef<string | undefined>(undefined);
  // Whether the spinner shows. A re-read sent while it shows is a full load:
  // no rows are drawn for it to leave as the write left them (R797.4).
  const spinningRef = useRef(true);
  useEffect(() => {
    if (!refocusRef.current) return;
    refocusRef.current = false;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    searchRef.current?.focus();
  }, [users]);

  const loadUsers = useCallback(
    async (q?: string, reread = false) => {
      const seq = ++loadSeqRef.current;
      const full = !reread || spinningRef.current;
      // A re-read sent while a search's spinner shows reads that search's
      // query, so the search the person sent is not lost (R797.4).
      if (reread && full) q = sentQueryRef.current;
      sentQueryRef.current = q;
      if (full) {
        spinningRef.current = true;
        setIsLoading(true);
      }
      try {
        const u = await admin.users(q ? { q } : undefined);
        if (seq !== loadSeqRef.current) return;
        // A row the read drops takes its Suspend button with it: when that
        // button holds focus, focus goes to the search field, the tab's first
        // control, not to the page's body (ME-ACC-001 §4.2).
        const active = document.activeElement;
        if (
          active instanceof HTMLElement &&
          active.dataset.suspendUser !== undefined &&
          !u.some((x) => x.user_id === active.dataset.suspendUser)
        ) {
          refocusRef.current = true;
        }
        appliedQueryRef.current = q;
        setUsers(u);
      } catch (err) {
        if (seq !== loadSeqRef.current) return;
        // A full load's failure sets no rows: the mount's leaves the list
        // empty, and a search's keeps the rows drawn for the query before
        // it. A re-read's leaves the list as the write left it, with the
        // error's toast, as the Reports tab's does (R784).
        if (!full) {
          addToast(translateCaughtError(err), 'danger', {
            platformLink: isPlatformError(err),
          });
        }
      } finally {
        if (seq === loadSeqRef.current) {
          spinningRef.current = false;
          setIsLoading(false);
        }
      }
    },
    [addToast],
  );

  useEffect(() => {
    void (async () => {
      await loadUsers();
    })();
  }, [loadUsers]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    void loadUsers(searchQuery || undefined);
  };

  const handleSuspendToggle = async (userId: string, currentStatus: string) => {
    await inFlight.run(markers.suspend(userId), async () => {
      try {
        const answer =
          currentStatus === 'Suspended'
            ? await admin.unsuspendUser(userId)
            : await admin.suspendUser(userId);
        // The row takes the status the write answers at once, as the
        // Reports tab takes a resolve's, so its button never offers the
        // write just made while the re-read is out (R784). A lift answers
        // what the suspension interrupted, `pending_deletion` among them;
        // a status the map does not name is left to the re-read.
        const status = ownValue(ANSWERED_STATUS, answer.status);
        if (status !== undefined) {
          setUsers((prev) =>
            prev.map((u) =>
              u.user_id === userId ? { ...u, account_status: status } : u,
            ),
          );
        }
        void loadUsers(appliedQueryRef.current, true);
      } catch (err) {
        addToast(translateCaughtError(err), 'danger', {
          platformLink: isPlatformError(err),
        });
      }
    });
  };

  return (
    <div className="space-y-4">
      <form onSubmit={handleSearch} className="flex gap-2">
        <div className="relative flex-1">
          <Search
            size={16}
            className="absolute inset-s-3 inset-bs-1/2 -translate-y-1/2 text-text-muted"
          />
          <input
            ref={searchRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('admin.searchUsers')}
            className="w-full rounded-md border border-border bg-surface py-2 ps-9 pe-3 text-sm text-text-primary placeholder:text-text-muted focus:border-accent focus:ring-1 focus:ring-accent focus:outline-none"
            aria-label={t('admin.searchUsers')}
          />
        </div>
        <Button type="submit">{t('common.search')}</Button>
      </form>

      {isLoading ? (
        <Spinner />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" role="table">
            <thead>
              <tr className="border-be border-border text-start text-text-muted">
                <th className="px-3 py-2">{t('admin.userName')}</th>
                <th className="px-3 py-2">{t('admin.userEmail')}</th>
                <th className="px-3 py-2">{t('admin.userTier')}</th>
                <th className="px-3 py-2">{t('admin.userStatus')}</th>
                <th className="px-3 py-2">{t('admin.userEchoes')}</th>
                <th className="px-3 py-2">{t('admin.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.user_id} className="border-be border-border">
                  <td className="px-3 py-2 text-text-primary">
                    {u.display_name}
                  </td>
                  <td className="px-3 py-2 text-text-secondary">{u.email}</td>
                  <td className="px-3 py-2">
                    <Badge variant="default">
                      {tierText(t, u.subscription_tier)}
                    </Badge>
                  </td>
                  <td className="px-3 py-2">
                    <Badge
                      variant={
                        u.account_status === 'Active'
                          ? 'success'
                          : u.account_status === 'Suspended'
                            ? 'danger'
                            : 'warning'
                      }
                    >
                      {accountStatusText(u.account_status)}
                    </Badge>
                  </td>
                  <td className="px-3 py-2 text-text-secondary">
                    {u.echo_count}
                  </td>
                  <td className="px-3 py-2">
                    <Button
                      variant={
                        u.account_status === 'Suspended' ? 'primary' : 'danger'
                      }
                      className="text-xs"
                      data-suspend-user={u.user_id}
                      aria-disabled={
                        inFlight.isHeld(markers.suspend(u.user_id)) || undefined
                      }
                      onClick={() =>
                        void handleSuspendToggle(u.user_id, u.account_status)
                      }
                    >
                      {u.account_status === 'Suspended'
                        ? t('admin.unsuspend')
                        : t('admin.suspend')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {users.length === 0 && (
            <p className="py-8 text-center text-text-muted">
              {t('common.noResults')}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// --- Shards View ---
function ShardsView() {
  const { t } = useTranslation();
  // One key per value of each generated type, as `targetLabel` maps a
  // report's target, so the type check fails when the server adds a value.
  const shardTypeLabel: Record<ShardType, string> = {
    Public: t('shardView.typePublic'),
    Private: t('shardView.typePrivate'),
    Personal: t('shardView.typePersonal'),
  };
  const shardStatusLabel: Record<ShardStatus, string> = {
    Active: t('shardView.statusActive'),
    Paused: t('shardView.statusPaused'),
    Archived: t('shardView.statusArchived'),
    PendingDeletion: t('shardView.statusPendingDeletion'),
  };
  // `ShardSummary` carries both as strings (`format!("{:?}")` of the enum,
  // `crates/api/src/routes/shards.rs`), so each is read by `ownValue`, with
  // the raw value only for a value its map lacks.
  const shardTypeText = (value: string) =>
    ownValue(shardTypeLabel, value) ?? value;
  const shardStatusText = (value: string) =>
    ownValue(shardStatusLabel, value) ?? value;
  const [shards, setShards] = useState<Shard[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      try {
        setShards(await admin.shards());
      } catch {
        // Will show empty
      } finally {
        setIsLoading(false);
      }
    };
    void load();
  }, []);

  if (isLoading) return <Spinner />;

  return (
    <div className="space-y-4">
      <div className="overflow-x-auto">
        <table className="w-full text-sm" role="table">
          <thead>
            <tr className="border-be border-border text-start text-text-muted">
              <th className="px-3 py-2">{t('admin.shardName')}</th>
              <th className="px-3 py-2">{t('admin.shardType')}</th>
              <th className="px-3 py-2">{t('admin.shardStatus')}</th>
              <th className="px-3 py-2">{t('admin.shardPopulation')}</th>
            </tr>
          </thead>
          <tbody>
            {shards.map((s) => {
              const capacityPct =
                s.max_active_echoes > 0
                  ? (s.current_active_count / s.max_active_echoes) * 100
                  : 0;
              return (
                <tr key={s.shard_id} className="border-be border-border">
                  <td className="px-3 py-2 text-text-primary">{s.name}</td>
                  <td className="px-3 py-2 text-text-secondary">
                    {shardTypeText(s.shard_type)}
                  </td>
                  <td className="px-3 py-2">
                    <Badge
                      variant={s.status === 'Active' ? 'success' : 'default'}
                    >
                      {shardStatusText(s.status)}
                    </Badge>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={
                          capacityPct > 90
                            ? 'text-danger'
                            : 'text-text-secondary'
                        }
                      >
                        {s.current_active_count} / {s.max_active_echoes}
                      </span>
                      <div className="h-2 w-16 overflow-hidden rounded-full bg-surface-raised">
                        <div
                          ref={(el) => {
                            if (el) {
                              el.style.setProperty(
                                '--me-progress',
                                `${Math.min(capacityPct, 100)}%`,
                              );
                            }
                          }}
                          className={`me-progress-bar h-full rounded-full transition-all ${
                            capacityPct > 90
                              ? 'bg-danger'
                              : capacityPct > 70
                                ? 'bg-warning'
                                : 'bg-success'
                          }`}
                        />
                      </div>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {shards.length === 0 && (
          <p className="py-8 text-center text-text-muted">
            {t('common.noResults')}
          </p>
        )}
      </div>
    </div>
  );
}

// --- Controls View ---
function ControlsView() {
  const { t } = useTranslation();
  const [paused, setPaused] = useState(false);
  const [loading, setLoading] = useState(true);
  const addToast = useToastStore((s) => s.addToast);
  const inFlight = useInFlight();

  useEffect(() => {
    void admin
      .tickStatus()
      .then((s) => setPaused(s.paused))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const handleToggle = async () => {
    await inFlight.run(markers.tickState(), async () => {
      try {
        if (paused) {
          const r = await admin.tickResume();
          setPaused(r.paused);
        } else {
          const r = await admin.tickPause();
          setPaused(r.paused);
        }
      } catch (err) {
        addToast(translateCaughtError(err), 'danger', {
          platformLink: isPlatformError(err),
        });
      }
    });
  };

  const handleTriggerTick = async () => {
    await inFlight.run(markers.tickTrigger(), async () => {
      try {
        await admin.triggerTick();
      } catch (err) {
        addToast(translateCaughtError(err), 'danger', {
          platformLink: isPlatformError(err),
        });
      }
    });
  };

  if (loading) return <Spinner />;

  return (
    <div className="space-y-6">
      <Card>
        <h3 className="mbe-3 text-sm font-semibold text-text-secondary">
          {t('admin.tickControl')}
        </h3>
        <div className="flex items-center gap-4">
          <Badge variant={paused ? 'warning' : 'success'}>
            {paused ? t('admin.tickBadgePaused') : t('admin.tickBadgeRunning')}
          </Badge>
          <Button
            variant={paused ? 'primary' : 'secondary'}
            aria-disabled={inFlight.isHeld(markers.tickState()) || undefined}
            onClick={() => void handleToggle()}
          >
            {paused ? t('admin.resumeTick') : t('admin.pauseTick')}
          </Button>
        </div>
        {paused && (
          <p className="mbs-3 text-xs text-text-muted">
            {t('admin.tickPausedDesc')}
          </p>
        )}
      </Card>
      <Card>
        <h3 className="mbe-3 text-sm font-semibold text-text-secondary">
          {t('admin.manualTick')}
        </h3>
        <p className="mbe-3 text-xs text-text-muted">
          {t('admin.manualTickDesc')}
        </p>
        <Button
          variant="secondary"
          aria-disabled={inFlight.isHeld(markers.tickTrigger()) || undefined}
          onClick={() => void handleTriggerTick()}
        >
          {t('admin.triggerTick')}
        </Button>
      </Card>
    </div>
  );
}

// --- Analytics View ---
// `/admin/analytics/summary` (`AnalyticsSummaryResponse`). This view does
// not render the revenue fields (mrr, subscriber_count, churn_rate): those
// metrics are sourced from the Lane C billing-health endpoints and rendered
// in `BillingView`.
interface AnalyticsSummary {
  dau: number;
  registrations_7d: number;
  echo_creations_7d: number;
  diary_views_today: number;
  safety_flagged_7d: number;
  mrr: number;
  subscriber_count: {
    free: number;
    core: number;
    creator: number;
    godmode: number;
  };
  churn_rate: number;
}

function AnalyticsView() {
  const { t } = useTranslation();
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      try {
        const data = await request<AnalyticsSummary>(
          '/admin/analytics/summary',
        );
        setSummary(data);
      } catch {
        // Will show empty state
      } finally {
        setIsLoading(false);
      }
    };
    void load();
  }, []);

  if (isLoading) return <Spinner />;
  if (!summary)
    return (
      <p className="py-8 text-center text-text-muted">
        {t('admin.analyticsLoadFailed')}
      </p>
    );

  const metrics = [
    {
      label: t('admin.analyticsDau'),
      value: String(summary.dau),
      icon: <Users size={16} />,
    },
    {
      label: t('admin.analyticsRegistrations7d'),
      value: String(summary.registrations_7d),
      icon: <Users size={16} />,
    },
    {
      label: t('admin.analyticsEchoCreations7d'),
      value: String(summary.echo_creations_7d),
      icon: <Activity size={16} />,
    },
    {
      label: t('admin.analyticsDiaryViewsToday'),
      value: String(summary.diary_views_today),
      icon: <Activity size={16} />,
    },
    {
      label: t('admin.analyticsContentFlagged7d'),
      value: String(summary.safety_flagged_7d),
      icon: <AlertTriangle size={16} />,
      warn: summary.safety_flagged_7d > 0,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
        {metrics.map((m) => (
          <Card key={m.label}>
            <div className="flex items-center gap-2">
              <span className={m.warn ? 'text-danger' : 'text-text-muted'}>
                {m.icon}
              </span>
              <div>
                <p className="text-xs text-text-muted">{m.label}</p>
                <p
                  className={`text-lg font-semibold ${m.warn ? 'text-danger' : 'text-text-primary'}`}
                >
                  {m.value}
                </p>
              </div>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}

// ─── Billing View ────────────────────────────────────────────────────────────
// Lane C Commit 4 — implements ME-UXF-001 §10.4 Revenue Dashboard admin
// surface. Reads the two paginated admin billing endpoints shipped in
// Lane C Commit 2 (GET /admin/billing/dunning-states +
// GET /admin/billing/revenue-snapshots) and renders KPI cards, three
// recharts time-series, the snapshot history table with CSV export, and
// the dunning queue with client-side filtering.

const PHASE_VARIANT: Record<
  DunningPhase,
  'success' | 'info' | 'warning' | 'danger' | 'default'
> = {
  active: 'success',
  renewal_pending: 'info',
  renewal_imminent: 'warning',
  grace_period: 'danger',
  lapsed: 'default',
};

const DUNNING_PHASE_OPTIONS: DunningPhase[] = [
  'active',
  'renewal_pending',
  'renewal_imminent',
  'grace_period',
  'lapsed',
];

/** A revenue snapshot's day. It is a day of UTC's, so it is drawn in UTC. */
function snapshotDay(periodStart: string): string {
  return formatDate(periodStart, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function exportSnapshotsCsv(items: AdminRevenueSnapshotItem[]): void {
  const header = [
    'period_start',
    'period_end',
    'mrr_usd',
    'paid_subscribers_total',
    'starter',
    'core',
    'creator',
    'god_mode',
    'new_subscribers',
    'churned_subscribers',
    'dunning_active',
  ];
  const rows = items.map((s) => [
    s.period_start,
    s.period_end,
    (s.mrr_usd_cents / 100).toFixed(2),
    s.paid_subscribers_total,
    s.paid_subscribers_by_tier.starter,
    s.paid_subscribers_by_tier.core,
    s.paid_subscribers_by_tier.creator,
    s.paid_subscribers_by_tier.god_mode,
    s.new_subscribers_count,
    s.churned_subscribers_count,
    s.dunning_active_count,
  ]);
  const escape = (v: unknown): string => {
    const str = String(v);
    return /["\n\r,]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  const csv = [header, ...rows]
    .map((r) => r.map(escape).join(','))
    .join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `revenue-snapshots-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function BillingView() {
  const { t } = useTranslation();
  const addToast = useToastStore((s) => s.addToast);
  const [snapshots, setSnapshots] = useState<AdminRevenueSnapshotItem[]>([]);
  const [dunning, setDunning] = useState<BillingHealthDunningState[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filterPhase, setFilterPhase] = useState<DunningPhase | 'all'>('all');
  const [filterUserId, setFilterUserId] = useState<string>('');
  const [filterProvider, setFilterProvider] = useState<
    CryptoBillingProvider | 'all'
  >('all');
  // The override dialog stays mounted once opened, with `open` following
  // `overrideOpen`, so each close goes through the shared Modal's own close,
  // which returns focus to the Override button that opened it (ME-ACC-001
  // §4.2). Unmounted while still open, it would leave focus on the page's
  // body. Each opening is a new `key`, so the dialog starts with an empty
  // reason, the first target phase and no error.
  const [overrideTarget, setOverrideTarget] = useState<{
    userId: string;
    provider: CryptoBillingProvider;
    currentPhase: DunningPhase;
  } | null>(null);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [overrideSeq, setOverrideSeq] = useState(0);
  // An override that succeeds reloads the queue, and a row whose new phase
  // the filter hides leaves with its Override button, which held the focus
  // the dialog gave back. Once the reloaded rows are drawn, focus goes to
  // that row's Override button if it is still there, else to the queue's
  // heading, not to the page's body.
  // The row is consumed only by the reload its override started, or a later
  // one: an earlier reload still out when the override succeeded does not
  // draw the row's new phase.
  const dunningHeadingRef = useRef<HTMLHeadingElement>(null);
  const billingHeadingRef = useRef<HTMLHeadingElement>(null);
  // Set when a newer reload's success replaces the error that held focus,
  // so focus goes to the view's heading, not the page's body.
  const focusHeadingAfterErrorRef = useRef(false);
  const focusAfterOverrideRef = useRef<{ key: string; seq: number } | null>(
    null,
  );
  // Reloads are numbered, and only the newest one's answer is shown, so an
  // older answer landing last cannot put back rows a later override changed.
  const refreshSeqRef = useRef(0);
  const [refreshedSeq, setRefreshedSeq] = useState(0);
  // The row whose Override button opened the dialog. A reload can remove
  // that button while the dialog is open (an override that succeeded just
  // before it was opened again), so on each close, focus the Modal could
  // not give back goes to the same row's button, or to the queue's heading.
  // This component's effect runs after the Modal's, which is its child.
  const overrideOpenedForRef = useRef<string | null>(null);
  // A reload that fails replaces the page with its error, and the focused
  // button leaves with the rest; focus goes to the error, not the body.
  const loadErrorRef = useRef<HTMLParagraphElement>(null);

  const refresh = useCallback(() => {
    refreshSeqRef.current += 1;
    const seq = refreshSeqRef.current;
    Promise.all([
      adminBilling.listRevenueSnapshots(100, 0),
      adminBilling.listDunningStates(500, 0),
    ])
      .then(([snapsRes, dunningRes]) => {
        if (seq !== refreshSeqRef.current) return;
        setSnapshots(snapsRes.items);
        setDunning(dunningRes.items);
        // The newest reload succeeded, so an older one's error no longer
        // stands in for the view; when the error held focus, the view's
        // heading takes it (ME-ACC-001 §4.2).
        if (
          loadErrorRef.current !== null &&
          document.activeElement === loadErrorRef.current
        )
          focusHeadingAfterErrorRef.current = true;
        setLoadError(null);
        setRefreshedSeq(seq);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (seq !== refreshSeqRef.current) return;
        setRefreshedSeq(seq);
        const msg = translateCaughtError(
          err,
          t('admin.billing.error.loadFailed'),
        );
        setLoadError(msg);
        setLoading(false);
        addToast(msg, 'danger', { platformLink: isPlatformError(err) });
      });
    return seq;
  }, [addToast, t]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const latest = snapshots[0];
  const prior = snapshots[1];

  const chartData = useMemo(
    () =>
      snapshots
        .slice(0, 90)
        .map((s) => ({
          period_start: s.period_start,
          mrr_usd: s.mrr_usd_cents / 100,
          subscribers: s.paid_subscribers_total,
          churn: s.churned_subscribers_count,
        }))
        .reverse(),
    [snapshots],
  );

  const filteredDunning = useMemo(
    () =>
      dunning
        .filter((d) => filterPhase === 'all' || d.phase === filterPhase)
        .filter(
          (d) =>
            filterUserId === '' ||
            d.user_id.toLowerCase().includes(filterUserId.toLowerCase()),
        )
        .filter(
          (d) => filterProvider === 'all' || d.provider === filterProvider,
        ),
    [dunning, filterPhase, filterUserId, filterProvider],
  );

  useEffect(() => {
    const pending = focusAfterOverrideRef.current;
    // While the row's dialog is open again, the owed focus waits for its
    // close.
    if (overrideOpen) return;
    if (pending === null || pending.seq > refreshedSeq) return;
    focusAfterOverrideRef.current = null;
    // Focus still on a button in the page (the row survived) stays there.
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest('dialog')) return;
    const again = document.querySelector<HTMLElement>(
      `[data-override-key="${CSS.escape(pending.key)}"]`,
    );
    (again ?? dunningHeadingRef.current)?.focus();
  }, [refreshedSeq, overrideOpen]);

  useEffect(() => {
    if (overrideOpen) return;
    const key = overrideOpenedForRef.current;
    if (key === null) return;
    overrideOpenedForRef.current = null;
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest('dialog')) return;
    const again = document.querySelector<HTMLElement>(
      `[data-override-key="${CSS.escape(key)}"]`,
    );
    (again ?? dunningHeadingRef.current)?.focus();
  }, [overrideOpen]);

  useEffect(() => {
    if (loadError === null) {
      if (!focusHeadingAfterErrorRef.current) return;
      focusHeadingAfterErrorRef.current = false;
      billingHeadingRef.current?.focus();
      return;
    }
    const active = document.activeElement;
    if (active && active !== document.body) return;
    loadErrorRef.current?.focus();
  }, [loadError]);

  if (loading) return <Spinner />;
  if (loadError) {
    return (
      <p
        ref={loadErrorRef}
        tabIndex={-1}
        className="py-8 text-center text-danger"
        role="alert"
      >
        {loadError}
      </p>
    );
  }

  const churnDelta = latest?.churned_subscribers_count ?? 0;
  const newSubs = latest?.new_subscribers_count ?? 0;
  const churnSincePrev = prior
    ? latest!.churned_subscribers_count - prior.churned_subscribers_count
    : 0;
  const newSincePrev = prior
    ? latest!.new_subscribers_count - prior.new_subscribers_count
    : 0;

  return (
    <div className="space-y-6" data-testid="admin-billing-view-root">
      <h2
        ref={billingHeadingRef}
        tabIndex={-1}
        className="text-lg font-semibold text-text-primary"
      >
        {t('admin.billing.heading')}
      </h2>

      {/* KPI cards */}
      <div
        className="grid grid-cols-2 gap-4 md:grid-cols-5"
        data-testid="admin-billing-kpi-row"
      >
        <Card data-testid="admin-billing-kpi-mrr">
          <p className="text-xs text-text-muted">
            {t('admin.billing.kpi.mrr')}
          </p>
          <p className="text-lg font-semibold text-text-primary">
            {formatUsdCents(latest?.mrr_usd_cents ?? 0)}
          </p>
        </Card>
        <Card data-testid="admin-billing-kpi-total-subscribers">
          <p className="text-xs text-text-muted">
            {t('admin.billing.kpi.totalSubscribers')}
          </p>
          <p className="text-lg font-semibold text-text-primary">
            {latest?.paid_subscribers_total ?? 0}
          </p>
        </Card>
        <Card data-testid="admin-billing-kpi-churn-delta">
          <p className="text-xs text-text-muted">
            {t('admin.billing.kpi.churnDelta')}
          </p>
          <p className="text-lg font-semibold text-text-primary">
            {churnDelta}
          </p>
          <p className="text-xs text-text-muted">
            {t('admin.billing.kpi.subtitle.churnSincePrev', {
              count: churnSincePrev,
            })}
          </p>
        </Card>
        <Card data-testid="admin-billing-kpi-new-subs">
          <p className="text-xs text-text-muted">
            {t('admin.billing.kpi.newSubs')}
          </p>
          <p className="text-lg font-semibold text-text-primary">{newSubs}</p>
          <p className="text-xs text-text-muted">
            {t('admin.billing.kpi.subtitle.newSincePrev', {
              count: newSincePrev,
            })}
          </p>
        </Card>
        <Card data-testid="admin-billing-kpi-dunning-active">
          <p className="text-xs text-text-muted">
            {t('admin.billing.kpi.dunningActive')}
          </p>
          <p className="text-lg font-semibold text-text-primary">
            {latest?.dunning_active_count ?? 0}
          </p>
        </Card>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card>
          <h3 className="mbe-2 text-sm font-semibold text-text-secondary">
            {t('admin.billing.charts.mrrTrend')}
          </h3>
          <div data-testid="chart-mrr">
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="period_start" tickFormatter={snapshotDay} />
                <YAxis />
                <Tooltip labelFormatter={(day) => snapshotDay(String(day))} />
                <Legend />
                <Line
                  type="monotone"
                  dataKey="mrr_usd"
                  name={t('admin.billing.charts.legend.mrr')}
                  stroke="var(--accent)"
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card>
          <h3 className="mbe-2 text-sm font-semibold text-text-secondary">
            {t('admin.billing.charts.subscriberGrowth')}
          </h3>
          <div data-testid="chart-subscribers">
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="period_start" tickFormatter={snapshotDay} />
                <YAxis />
                <Tooltip labelFormatter={(day) => snapshotDay(String(day))} />
                <Legend />
                <Line
                  type="monotone"
                  dataKey="subscribers"
                  name={t('admin.billing.charts.legend.subscribers')}
                  stroke="var(--success)"
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card>
          <h3 className="mbe-2 text-sm font-semibold text-text-secondary">
            {t('admin.billing.charts.churnOverTime')}
          </h3>
          <div data-testid="chart-churn">
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="period_start" tickFormatter={snapshotDay} />
                <YAxis />
                <Tooltip labelFormatter={(day) => snapshotDay(String(day))} />
                <Legend />
                <Line
                  type="monotone"
                  dataKey="churn"
                  name={t('admin.billing.charts.legend.churn')}
                  stroke="var(--danger)"
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      {/* Snapshot history table */}
      <Card>
        <div className="mbe-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-text-secondary">
            {t('admin.billing.snapshots.heading')}
          </h3>
          <div className="flex gap-2">
            <TriggerSnapshotButton onInserted={refresh} />
            <Button
              variant="secondary"
              onClick={() => exportSnapshotsCsv(snapshots)}
              disabled={snapshots.length === 0}
              data-testid="admin-billing-export-csv-button"
            >
              <span className="inline-flex items-center gap-1">
                <Download size={14} />
                {t('admin.billing.snapshots.exportCsv')}
              </span>
            </Button>
          </div>
        </div>
        {snapshots.length === 0 ? (
          <p className="py-8 text-center text-text-muted">
            {t('admin.billing.snapshots.empty')}
          </p>
        ) : (
          <div className="max-h-96 overflow-auto">
            <table className="w-full text-sm" role="table">
              <thead className="sticky inset-bs-0 bg-surface">
                <tr className="border-be border-border text-start text-text-muted">
                  <th className="px-3 py-2">
                    {t('admin.billing.snapshots.col.period')}
                  </th>
                  <th className="px-3 py-2">
                    {t('admin.billing.snapshots.col.mrr')}
                  </th>
                  <th className="px-3 py-2">
                    {t('admin.billing.snapshots.col.subscribers')}
                  </th>
                  <th className="px-3 py-2">
                    {t('admin.billing.snapshots.col.perTier')}
                  </th>
                  <th className="px-3 py-2">
                    {t('admin.billing.snapshots.col.newSubs')}
                  </th>
                  <th className="px-3 py-2">
                    {t('admin.billing.snapshots.col.churned')}
                  </th>
                  <th className="px-3 py-2">
                    {t('admin.billing.snapshots.col.dunningActive')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {snapshots.map((s) => (
                  <tr key={s.snapshot_id} className="border-be border-border">
                    <td className="px-3 py-2 text-text-primary">
                      {snapshotDay(s.period_start)}
                    </td>
                    <td className="px-3 py-2 text-text-primary">
                      {formatUsdCents(s.mrr_usd_cents)}
                    </td>
                    <td className="px-3 py-2 text-text-secondary">
                      {s.paid_subscribers_total}
                    </td>
                    <td className="px-3 py-2 text-xs text-text-muted">
                      <span className="me-2">
                        {t('admin.billing.tier.starterSubscribers', {
                          subscribers: s.paid_subscribers_by_tier.starter,
                        })}
                      </span>
                      <span className="me-2">
                        {t('admin.billing.tier.coreSubscribers', {
                          subscribers: s.paid_subscribers_by_tier.core,
                        })}
                      </span>
                      <span className="me-2">
                        {t('admin.billing.tier.creatorSubscribers', {
                          subscribers: s.paid_subscribers_by_tier.creator,
                        })}
                      </span>
                      <span>
                        {t('admin.billing.tier.godModeSubscribers', {
                          subscribers: s.paid_subscribers_by_tier.god_mode,
                        })}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-text-secondary">
                      {s.new_subscribers_count}
                    </td>
                    <td className="px-3 py-2 text-text-secondary">
                      {s.churned_subscribers_count}
                    </td>
                    <td className="px-3 py-2 text-text-secondary">
                      {s.dunning_active_count}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Dunning queue */}
      <Card>
        <h3
          ref={dunningHeadingRef}
          tabIndex={-1}
          className="mbe-3 text-sm font-semibold text-text-secondary"
        >
          {t('admin.billing.dunning.heading')}
        </h3>
        <div className="mbe-3 flex flex-wrap gap-2">
          <label className="flex items-center gap-2 text-xs text-text-muted">
            <span>{t('admin.billing.dunning.filter.phaseLabel')}</span>
            <select
              value={filterPhase}
              onChange={(e) =>
                setFilterPhase(e.target.value as DunningPhase | 'all')
              }
              className="rounded-sm border border-border bg-surface px-2 py-1 text-sm text-text-primary"
              aria-label={t('admin.billing.dunning.filter.phaseLabel')}
            >
              <option value="all">
                {t('admin.billing.dunning.filter.phaseAll')}
              </option>
              {DUNNING_PHASE_OPTIONS.map((p) => (
                <option key={p} value={p}>
                  {dunningPhaseText(t, p)}
                </option>
              ))}
            </select>
          </label>
          <input
            type="text"
            value={filterUserId}
            onChange={(e) => setFilterUserId(e.target.value)}
            placeholder={t('admin.billing.dunning.filter.userIdPlaceholder')}
            className="rounded-sm border border-border bg-surface px-2 py-1 text-sm text-text-primary"
            aria-label={t('admin.billing.dunning.filter.userIdPlaceholder')}
          />
          <label className="flex items-center gap-2 text-xs text-text-muted">
            <span>{t('admin.billing.dunning.filter.providerLabel')}</span>
            <select
              value={filterProvider}
              onChange={(e) =>
                setFilterProvider(
                  e.target.value as CryptoBillingProvider | 'all',
                )
              }
              className="rounded-sm border border-border bg-surface px-2 py-1 text-sm text-text-primary"
              aria-label={t('admin.billing.dunning.filter.providerLabel')}
            >
              <option value="all">
                {t('admin.billing.dunning.filter.providerAll')}
              </option>
              {Object.entries(PROVIDER_NAME).map(([provider, name]) => (
                <option key={provider} value={provider}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </div>
        {filteredDunning.length === 0 ? (
          <p className="py-8 text-center text-text-muted">
            {t('admin.billing.dunning.empty')}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" role="table">
              <thead>
                <tr className="border-be border-border text-start text-text-muted">
                  <th className="px-3 py-2">
                    {t('admin.billing.dunning.col.user')}
                  </th>
                  <th className="px-3 py-2">
                    {t('admin.billing.dunning.col.provider')}
                  </th>
                  <th className="px-3 py-2">
                    {t('admin.billing.dunning.col.phase')}
                  </th>
                  <th className="px-3 py-2">
                    {t('admin.billing.dunning.col.periodEnd')}
                  </th>
                  <th className="px-3 py-2">
                    {t('admin.billing.dunning.col.graceUntil')}
                  </th>
                  <th className="px-3 py-2">
                    {t('admin.billing.dunning.col.lastNotified')}
                  </th>
                  <th className="px-3 py-2">
                    {t('admin.billing.dunning.col.actions')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredDunning.map((d) => (
                  <tr
                    key={`${d.user_id}-${d.provider}`}
                    className="border-be border-border"
                  >
                    <td className="px-3 py-2 font-mono text-xs text-text-primary">
                      {d.user_id}
                    </td>
                    <td className="px-3 py-2">
                      <Badge variant="default">
                        {ownValue(PROVIDER_NAME, d.provider) ?? d.provider}
                      </Badge>
                    </td>
                    <td className="px-3 py-2">
                      <Badge
                        variant={ownValue(PHASE_VARIANT, d.phase) ?? 'default'}
                      >
                        {dunningPhaseText(t, d.phase)}
                      </Badge>
                    </td>
                    <td className="px-3 py-2 text-text-secondary">
                      {formatDateTime(d.current_period_end)}
                    </td>
                    <td className="px-3 py-2 text-text-secondary">
                      {d.grace_period_expires_at
                        ? formatDateTime(d.grace_period_expires_at)
                        : '—'}
                    </td>
                    <td className="px-3 py-2 text-text-secondary">
                      {d.last_notified_at
                        ? formatDateTime(d.last_notified_at)
                        : '—'}
                    </td>
                    <td className="px-3 py-2">
                      <Button
                        variant="secondary"
                        data-override-key={`${d.user_id}-${d.provider}`}
                        onClick={() => {
                          // Focus a reload still owes another row is
                          // dropped; this row's is kept for after the close.
                          if (
                            focusAfterOverrideRef.current?.key !==
                            `${d.user_id}-${d.provider}`
                          )
                            focusAfterOverrideRef.current = null;
                          overrideOpenedForRef.current = `${d.user_id}-${d.provider}`;
                          setOverrideTarget({
                            userId: d.user_id,
                            provider: d.provider,
                            currentPhase: d.phase,
                          });
                          setOverrideSeq((n) => n + 1);
                          setOverrideOpen(true);
                        }}
                      >
                        {t('admin.billing.dunning.overrideAction')}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {overrideTarget && (
        <OverrideDunningPhaseModal
          key={overrideSeq}
          open={overrideOpen}
          userId={overrideTarget.userId}
          provider={overrideTarget.provider}
          currentPhase={overrideTarget.currentPhase}
          onClose={() => setOverrideOpen(false)}
          onSuccess={() => {
            focusAfterOverrideRef.current = {
              key: `${overrideTarget.userId}-${overrideTarget.provider}`,
              seq: refresh(),
            };
          }}
        />
      )}
    </div>
  );
}

const DUNNING_PHASE_KEYS: Record<DunningPhase, string> = {
  active: 'admin.billing.dunning.phase.active',
  renewal_pending: 'admin.billing.dunning.phase.renewalPending',
  renewal_imminent: 'admin.billing.dunning.phase.renewalImminent',
  grace_period: 'admin.billing.dunning.phase.gracePeriod',
  lapsed: 'admin.billing.dunning.phase.lapsed',
};

/** A dunning phase's label, or the server's value for one this build does
 *  not know. */
function dunningPhaseText(t: TFunction, phase: string): string {
  const key = ownValue(DUNNING_PHASE_KEYS, phase);
  return key === undefined ? phase : t(key);
}

// ─── Feedback Queue ──────────────────────────────────────────────────────────

function FeedbackQueueView() {
  const { t } = useTranslation();
  const [items, setItems] = useState<FeedbackEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterType, setFilterType] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const addToast = useToastStore((s) => s.addToast);
  const inFlight = useInFlight();
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Each entry an action was taken on, with the number of the reload that
  // action started: that reload can take away the button that had focus
  // (Acknowledge once it is acknowledged, Resolve once it is resolved,
  // Create issue once it has one) or, under a status filter, the whole card,
  // a priority change's among them.
  const actedOnRef = useRef(new Map<string, number>());
  // Reloads are numbered, and only the newest one's answer is shown, so an
  // older answer landing last cannot put back a list a later action changed.
  const loadSeqRef = useRef(0);
  const [loadedSeq, setLoadedSeq] = useState(0);

  const load = useCallback(() => {
    loadSeqRef.current += 1;
    const seq = loadSeqRef.current;
    void admin
      .feedback()
      .then((list) => {
        if (seq !== loadSeqRef.current) return;
        setItems(list);
        setLoadedSeq(seq);
      })
      .catch(() => {
        // A failed reload leaves the list, and each acted-on button, as it
        // was; its actions are done with all the same.
        if (seq === loadSeqRef.current) setLoadedSeq(seq);
      })
      .finally(() => {
        // Only the newest load ends the spinner: an older one (StrictMode's
        // first mount load among them) settling first would show the queue
        // empty while the newest is still to answer.
        if (seq === loadSeqRef.current) setLoading(false);
      });
    return seq;
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // When a reload's answer is shown, the actions it covers (every one that
  // started a reload no later than it) are done with. Focus left on the body
  // goes to the priority select, which every card has, of the entry acted on
  // last, or to the queue's heading when that card is gone (ME-ACC-001
  // §4.2). An action whose reload is still to come keeps its entry.
  useEffect(() => {
    let last: string | null = null;
    let lastSeq = 0;
    for (const [id, seq] of actedOnRef.current) {
      if (seq > loadedSeq) continue;
      actedOnRef.current.delete(id);
      if (seq >= lastSeq) {
        last = id;
        lastSeq = seq;
      }
    }
    if (last === null) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const again = document.querySelector<HTMLElement>(
      `[data-feedback-priority="${CSS.escape(last)}"]`,
    );
    (again ?? headingRef.current)?.focus();
  }, [loadedSeq]);

  const handleStatus = async (
    id: string,
    status: FeedbackStatus,
    notes?: string,
  ) => {
    await inFlight.run(markers.feedbackStatus(id), async () => {
      try {
        await admin.updateFeedbackStatus(id, status, notes);
        actedOnRef.current.set(id, load());
      } catch (err) {
        addToast(translateCaughtError(err), 'danger', {
          platformLink: isPlatformError(err),
        });
      }
    });
  };

  const handlePriority = async (id: string, priority: FeedbackPriority) => {
    await inFlight.run(markers.feedbackPriority(id), async () => {
      try {
        await admin.updateFeedbackPriority(id, priority);
        actedOnRef.current.set(id, load());
      } catch (err) {
        addToast(translateCaughtError(err), 'danger', {
          platformLink: isPlatformError(err),
        });
      }
    });
  };

  const handleCreateIssue = async (id: string) => {
    await inFlight.run(markers.feedbackIssue(id), async () => {
      try {
        await admin.createGithubIssue(id);
        actedOnRef.current.set(id, load());
      } catch (err) {
        addToast(translateCaughtError(err), 'danger', {
          platformLink: isPlatformError(err),
        });
      }
    });
  };

  const filtered = items.filter((i) => {
    if (filterType !== 'all' && i.feedback_type !== filterType) return false;
    if (filterStatus !== 'all' && i.status !== filterStatus) return false;
    return true;
  });

  if (loading) return <Spinner />;

  const priorityText = (value: string) => {
    const n = ownValue(PRIORITY_NUMBER, value);
    return n === undefined ? value : t('admin.priorityShort', { n });
  };
  const typeBadgeColor: Record<
    FeedbackType,
    'danger' | 'warning' | 'success' | 'default'
  > = {
    Bug: 'danger',
    Frustration: 'warning',
    FeatureRequest: 'default',
    Praise: 'success',
    General: 'default',
  };

  return (
    <div>
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="mbe-4 text-lg font-semibold text-text-primary"
      >
        {t('admin.feedbackQueue')}
      </h2>

      <div className="mbe-4 flex gap-3">
        <select
          value={filterType}
          onChange={(e) => setFilterType(e.target.value)}
          aria-label={t('admin.feedbackFilterType')}
          className="rounded-sm border border-border bg-surface px-2 py-1 text-sm text-text-primary"
        >
          <option value="all">{t('admin.feedbackTypeAll')}</option>
          <option value="Bug">{t('admin.feedbackTypeBug')}</option>
          <option value="FeatureRequest">
            {t('admin.feedbackTypeFeatureRequest')}
          </option>
          <option value="Frustration">
            {t('admin.feedbackTypeFrustration')}
          </option>
          <option value="Praise">{t('admin.feedbackTypePraise')}</option>
          <option value="General">{t('admin.feedbackTypeGeneral')}</option>
        </select>
        <select
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
          aria-label={t('admin.feedbackFilterStatus')}
          className="rounded-sm border border-border bg-surface px-2 py-1 text-sm text-text-primary"
        >
          <option value="all">{t('admin.feedbackStatusAll')}</option>
          <option value="New">{t('admin.feedbackStatusNew')}</option>
          <option value="Acknowledged">
            {t('admin.feedbackStatusAcknowledged')}
          </option>
          <option value="Resolved">{t('admin.feedbackStatusResolved')}</option>
          <option value="Wontfix">{t('admin.feedbackStatusWontfix')}</option>
        </select>
      </div>

      {filtered.length === 0 ? (
        <p className="text-sm text-text-muted">{t('admin.noFeedback')}</p>
      ) : (
        <div className="flex flex-col gap-3">
          {filtered.map((item) => (
            <Card key={item.feedback_id}>
              <div className="flex items-start justify-between gap-4">
                <div className="flex-1">
                  <div className="mbe-1 flex items-center gap-2">
                    <Badge
                      variant={
                        ownValue(typeBadgeColor, item.feedback_type) ??
                        'default'
                      }
                    >
                      {feedbackTypeText(t, item.feedback_type)}
                    </Badge>
                    <Badge
                      variant={item.status === 'New' ? 'warning' : 'default'}
                    >
                      {feedbackStatusText(t, item.status)}
                    </Badge>
                    {item.priority && (
                      <Badge variant="danger">
                        {priorityText(item.priority)}
                      </Badge>
                    )}
                  </div>
                  <p className="text-sm text-text-primary">
                    {item.user_message}
                  </p>
                  <p className="mbs-1 text-xs text-text-muted italic">
                    {item.structured_summary}
                  </p>
                  <p className="mbs-1 text-xs text-text-muted">
                    {t('admin.feedbackScreenValue', {
                      screen: item.context.screen,
                    })}
                    {item.context.echo_id && (
                      <>
                        {' '}
                        <span aria-hidden="true">·</span>{' '}
                        {t('admin.feedbackEchoValue', {
                          echoId: `${item.context.echo_id.slice(0, 8)}…`,
                        })}
                      </>
                    )}
                  </p>
                  {item.github_issue_url && (
                    <p className="mbs-1 text-xs">
                      <a
                        href={item.github_issue_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-accent underline hover:text-accent-hover"
                      >
                        {t('admin.feedbackGithubIssue')}
                      </a>
                    </p>
                  )}
                  {item.resolution_notes && (
                    <p className="mbs-1 text-xs text-success">
                      {t('admin.resolutionValue', {
                        notes: item.resolution_notes,
                      })}
                    </p>
                  )}
                  <p className="mbs-1 text-xs text-text-muted">
                    {formatDateTime(item.created_at)}
                  </p>
                </div>
                <div className="flex flex-col gap-1">
                  {item.status === 'New' && (
                    <Button
                      variant="secondary"
                      aria-disabled={
                        inFlight.isHeld(
                          markers.feedbackStatus(item.feedback_id),
                        ) || undefined
                      }
                      onClick={() =>
                        void handleStatus(item.feedback_id, 'Acknowledged')
                      }
                    >
                      {t('admin.feedbackAcknowledge')}
                    </Button>
                  )}
                  {item.status !== 'Resolved' && item.status !== 'Wontfix' && (
                    <Button
                      variant="secondary"
                      aria-disabled={
                        inFlight.isHeld(
                          markers.feedbackStatus(item.feedback_id),
                        ) || undefined
                      }
                      onClick={() => {
                        // A held status write asks for no notes (R797.1).
                        if (
                          inFlight.isHeld(
                            markers.feedbackStatus(item.feedback_id),
                          )
                        ) {
                          return;
                        }
                        const notes = prompt(
                          t('admin.feedbackResolutionNotes'),
                        );
                        if (notes !== null)
                          void handleStatus(
                            item.feedback_id,
                            'Resolved',
                            notes,
                          );
                      }}
                    >
                      {t('admin.feedbackResolve')}
                    </Button>
                  )}
                  <select
                    value={item.priority ?? ''}
                    data-feedback-priority={item.feedback_id}
                    aria-label={t('admin.feedbackPriority')}
                    aria-disabled={
                      inFlight.isHeld(
                        markers.feedbackPriority(item.feedback_id),
                      ) || undefined
                    }
                    onChange={(e) => {
                      // While the priority write is held the select keeps
                      // its value: the change is refused (R797.1).
                      if (
                        inFlight.isHeld(
                          markers.feedbackPriority(item.feedback_id),
                        )
                      ) {
                        return;
                      }
                      if (e.target.value)
                        void handlePriority(
                          item.feedback_id,
                          e.target.value as FeedbackPriority,
                        );
                    }}
                    className="rounded-sm border border-border bg-surface px-2 py-1 text-xs text-text-primary aria-disabled:opacity-40"
                  >
                    <option value="">{t('admin.feedbackPriorityLabel')}</option>
                    {Object.keys(PRIORITY_NUMBER).map((priority) => (
                      <option key={priority} value={priority}>
                        {priorityText(priority)}
                      </option>
                    ))}
                  </select>
                  {item.status === 'Acknowledged' &&
                    item.priority &&
                    item.priority !== 'P4' &&
                    !item.github_issue_url && (
                      <Button
                        variant="secondary"
                        aria-disabled={
                          inFlight.isHeld(
                            markers.feedbackIssue(item.feedback_id),
                          ) || undefined
                        }
                        onClick={() => void handleCreateIssue(item.feedback_id)}
                      >
                        {t('admin.feedbackCreateIssue')}
                      </Button>
                    )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

// --- Moderators View ---
function ModeratorsView() {
  const { t } = useTranslation();
  const [moderators, setModerators] = useState<ModeratorUserItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [promoteUserId, setPromoteUserId] = useState('');
  const [confirmDemoteId, setConfirmDemoteId] = useState<string | null>(null);
  const addToast = useToastStore((s) => s.addToast);
  const inFlight = useInFlight();
  const confirmDemoteRef = useRef<HTMLButtonElement>(null);
  const demotingRef = useRef<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Set when a row leaves while its Demote holds focus: a demote that ends
  // after its pair was cancelled, or a re-read that no longer lists the row.
  // Focus then goes to the heading (R797.3).
  const refocusRef = useRef(false);
  // Whether the spinner shows. A re-read sent while it shows is a full load:
  // no rows are drawn for it to leave as the write left them (R797.4).
  const spinningRef = useRef(true);
  // Loads are numbered, and only the newest one's answer sets the rows and
  // ends the spinner: an older reload landing after a newer one cannot put
  // back the rows it replaced (R797.4). A re-read after a write shows no
  // spinner, as the Reports tab's does (R784).
  const loadSeqRef = useRef(0);

  const loadModerators = useCallback(
    async (reread = false) => {
      const seq = ++loadSeqRef.current;
      const full = !reread || spinningRef.current;
      if (full) {
        spinningRef.current = true;
        setIsLoading(true);
      }
      try {
        const m = await admin.listModerators();
        if (seq !== loadSeqRef.current) return;
        m.sort((a, b) => a.display_name.localeCompare(b.display_name));
        // A row the read drops takes its Demote button, or its open pair, with
        // it: focus then goes to the list's heading, as the Reports tab's
        // re-read does (R784, ME-ACC-001 §4.2).
        const active = document.activeElement;
        if (
          active instanceof HTMLElement &&
          active.dataset.demoteUser !== undefined &&
          !m.some((x) => x.user_id === active.dataset.demoteUser)
        ) {
          refocusRef.current = true;
        }
        setModerators(m);
        const open = demotingRef.current;
        if (open !== null && !m.some((x) => x.user_id === open)) {
          // The open pair's row has left the list: the pair closes, and its
          // close effect moves focus to the heading.
          setConfirmDemoteId((now) => (now === open ? null : now));
        }
      } catch (err) {
        if (seq !== loadSeqRef.current) return;
        // A full load's failure shows the empty list; a re-read's leaves the
        // list as the write left it, with the error's toast (R784).
        if (!full) {
          addToast(translateCaughtError(err), 'danger', {
            platformLink: isPlatformError(err),
          });
        }
      } finally {
        if (seq === loadSeqRef.current) {
          spinningRef.current = false;
          setIsLoading(false);
        }
      }
    },
    [addToast],
  );

  // Demote gives way to its Confirm and Cancel pair, so focus moves to the
  // Confirm it draws; when the pair closes, Demote is drawn back and focus
  // returns to it, or, when a demote that succeeded took the row away, to
  // the list's heading, not to the page's body (R797.3, ME-ACC-001 §4.2), as
  // the Reports tab's Resolve form moves focus.
  useEffect(() => {
    if (confirmDemoteId !== null) {
      demotingRef.current = confirmDemoteId;
      confirmDemoteRef.current?.focus();
      return;
    }
    const id = demotingRef.current;
    if (id === null) return;
    demotingRef.current = null;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const again = document.querySelector<HTMLElement>(
      `[data-demote-user="${CSS.escape(id)}"]`,
    );
    (again ?? headingRef.current)?.focus();
  }, [confirmDemoteId]);

  // A demote that ends after its pair was cancelled, or a re-read, removes
  // the row whose Demote holds focus. Focus then goes to the list's heading,
  // not to the page's body (ME-ACC-001 §4.2), as the Reports tab's cards do.
  useEffect(() => {
    if (!refocusRef.current) return;
    refocusRef.current = false;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    headingRef.current?.focus();
  }, [moderators]);

  useEffect(() => {
    void (async () => {
      await loadModerators();
    })();
  }, [loadModerators]);

  const handlePromote = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = promoteUserId.trim();
    if (!trimmed) return;
    await inFlight.run(markers.promote(trimmed), async () => {
      try {
        await admin.promoteModerator(trimmed);
        // Only the id this promote sent is cleared, never one typed since.
        setPromoteUserId((now) => (now.trim() === trimmed ? '' : now));
        void loadModerators(true);
      } catch (err) {
        addToast(translateCaughtError(err), 'danger', {
          platformLink: isPlatformError(err),
        });
      }
    });
  };

  const handleDemote = async (userId: string) => {
    await inFlight.run(markers.demote(userId), async () => {
      try {
        await admin.demoteModerator(userId);
        const active = document.activeElement;
        if (
          demotingRef.current !== userId &&
          active instanceof HTMLElement &&
          active.dataset.demoteUser === userId
        ) {
          refocusRef.current = true;
        }
        // The row leaves at once, as a resolved report's card does, so the
        // pair's focus effect finds no Demote and moves to the heading; and
        // only this row's pair closes, never another row's opened while
        // this demote ran (R784).
        setModerators((prev) => prev.filter((m) => m.user_id !== userId));
        setConfirmDemoteId((open) => (open === userId ? null : open));
        void loadModerators(true);
      } catch (err) {
        addToast(translateCaughtError(err), 'danger', {
          platformLink: isPlatformError(err),
        });
      }
    });
  };

  return (
    <div className="space-y-4">
      <form onSubmit={(e) => void handlePromote(e)} className="flex gap-2">
        <div className="relative flex-1">
          <Users
            size={16}
            className="absolute inset-s-3 inset-bs-1/2 -translate-y-1/2 text-text-muted"
          />
          <input
            type="text"
            value={promoteUserId}
            onChange={(e) => setPromoteUserId(e.target.value)}
            placeholder={t('admin.moderators.promotePlaceholder')}
            className="w-full rounded-md border border-border bg-surface py-2 ps-9 pe-3 text-sm text-text-primary placeholder:text-text-muted focus:border-accent focus:ring-1 focus:ring-accent focus:outline-none"
            aria-label={t('admin.moderators.promotePlaceholder')}
          />
        </div>
        <Button
          type="submit"
          aria-disabled={
            !promoteUserId.trim() ||
            inFlight.isHeld(markers.promote(promoteUserId.trim())) ||
            undefined
          }
        >
          {t('admin.moderators.promote')}
        </Button>
      </form>

      <h3
        ref={headingRef}
        tabIndex={-1}
        className="text-sm font-semibold text-text-secondary"
      >
        {t('admin.moderators.headingCount', { number: moderators.length })}
      </h3>

      {isLoading ? (
        <Spinner />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" role="table">
            <thead>
              <tr className="border-be border-border text-start text-text-muted">
                <th className="px-3 py-2">{t('admin.userName')}</th>
                <th className="px-3 py-2">{t('admin.userEmail')}</th>
                <th className="px-3 py-2">{t('admin.moderators.updatedAt')}</th>
                <th className="px-3 py-2">{t('admin.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {moderators.map((m) => (
                <tr key={m.user_id} className="border-be border-border">
                  <td className="px-3 py-2 text-text-primary">
                    {m.display_name}
                  </td>
                  <td className="px-3 py-2 text-text-secondary">{m.email}</td>
                  <td className="px-3 py-2 text-text-secondary">
                    {formatDateTime(m.updated_at)}
                  </td>
                  <td className="px-3 py-2">
                    {confirmDemoteId === m.user_id ? (
                      <div className="flex gap-1">
                        <Button
                          ref={confirmDemoteRef}
                          variant="danger"
                          className="text-xs"
                          aria-disabled={
                            inFlight.isHeld(markers.demote(m.user_id)) ||
                            undefined
                          }
                          onClick={() => void handleDemote(m.user_id)}
                        >
                          {t('common.confirm')}
                        </Button>
                        <Button
                          variant="ghost"
                          className="text-xs"
                          onClick={() => setConfirmDemoteId(null)}
                        >
                          {t('common.cancel')}
                        </Button>
                      </div>
                    ) : (
                      <Button
                        variant="danger"
                        className="text-xs"
                        data-demote-user={m.user_id}
                        onClick={() => setConfirmDemoteId(m.user_id)}
                      >
                        {t('admin.moderators.demote')}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {moderators.length === 0 && (
            <p className="py-8 text-center text-text-muted">
              {t('admin.moderators.empty')}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// --- Share Tokens View (Lane H Commit 7) ---

const SHARE_TOKENS_PAGE_SIZE = 25;

function ShareTokensView() {
  const { t } = useTranslation();
  const [items, setItems] = useState<AdminShareTokenSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [errorText, setErrorText] = useState<string | null>(null);
  const inFlight = useInFlight();
  // Input-bound state (free typing — does NOT trigger re-fetches).
  const [creatorInput, setCreatorInput] = useState('');
  const [statusInput, setStatusInput] = useState<ShareTokenStatusFilter>('any');
  // Submitted-filter state — fetches read from these. Apply button
  // copies input → submitted. Keeping the two separate prevents the
  // every-keystroke re-fetch the unified-state design produced.
  const [appliedCreator, setAppliedCreator] = useState('');
  const [appliedStatus, setAppliedStatus] =
    useState<ShareTokenStatusFilter>('any');
  const [revokeTarget, setRevokeTarget] = useState<string | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusHeadingOnCloseRef = useRef(false);
  const openedForRef = useRef<string | null>(null);
  // The token whose Revoke button had focus when a reload began: the
  // reload's spinner takes the table, and that button, out of the page.
  const reloadFocusRef = useRef<string | null>(null);
  const loadSeqRef = useRef(0);
  const [successToast, setSuccessToast] = useState<string | null>(null);

  const load = useCallback(async () => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.dataset.revokeToken) {
      reloadFocusRef.current = active.dataset.revokeToken;
    }
    // Loads are numbered, and only the newest one's answer is shown: an
    // older load (the mount's, or an event's reload) landing after an Apply
    // or a page change cannot show rows for filters the controls no longer
    // show, and the spinner stays until the newest load ends.
    loadSeqRef.current += 1;
    const seq = loadSeqRef.current;
    setIsLoading(true);
    setErrorText(null);
    try {
      const trimmedCreator = appliedCreator.trim();
      const resp = await adminShare.listTokens({
        creator_user_id: trimmedCreator || undefined,
        status: appliedStatus,
        limit: SHARE_TOKENS_PAGE_SIZE,
        offset,
      });
      if (seq !== loadSeqRef.current) return;
      setItems(resp.items);
      setTotal(Number(resp.total));
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setErrorText(translateCaughtError(err, t('adminShare.tokens.loadError')));
    } finally {
      if (seq === loadSeqRef.current) setIsLoading(false);
    }
  }, [appliedCreator, appliedStatus, offset, t]);

  useEffect(() => {
    void (async () => {
      await load();
    })();
  }, [load]);

  // Listen for the WS dashboard `ShareTokenRevoked` event so the list
  // re-syncs without a manual refresh. The hook in useTickTimer
  // dispatches this event once for each revoked token, whoever revoked it
  // (an admin, an Echo's quarantine, the share route withdrawing its own
  // link, or the expiry sweeper).
  useEffect(() => {
    const handler = () => {
      void load();
    };
    window.addEventListener('me:share-token-revoked', handler);
    return () => window.removeEventListener('me:share-token-revoked', handler);
  }, [load]);

  // When the reload ends, focus left on the body (its button went with the
  // table) goes to the same token's new Revoke button, or to the tab's
  // heading when the token no longer has one (ME-ACC-001 §4.2).
  useEffect(() => {
    if (isLoading) return;
    const token = reloadFocusRef.current;
    if (token === null) return;
    reloadFocusRef.current = null;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const again = document.querySelector<HTMLElement>(
      `[data-revoke-token="${CSS.escape(token)}"]`,
    );
    (again ?? headingRef.current)?.focus();
  }, [isLoading]);

  const handleApplyFilters = (e: React.FormEvent) => {
    e.preventDefault();
    setAppliedCreator(creatorInput);
    setAppliedStatus(statusInput);
    setOffset(0);
    // The state setters above will trigger the useEffect via the
    // dependency change — no explicit load() call needed (and
    // calling it here would race with the still-pending state batch).
  };

  // Every way the revoke dialog closes (Cancel, Escape, the backdrop, its
  // close button, a revoke that succeeds) clears the target, and the shared
  // Modal then returns focus to the Revoke button that opened it
  // (ME-ACC-001 §4.2). A revoke that succeeds removes that button (its row
  // now reads "already revoked", and the reload shows a spinner first), so
  // focus goes to the tab's heading instead, not to the page's body. A
  // reload while the dialog is open (the `ShareTokenRevoked` event above)
  // draws the table again, so the button that opened it has left the page:
  // focus goes to the same token's new Revoke button, or to the heading when
  // there is none. This component's effect runs after the Modal's, which is
  // its child, so it comes last.
  const closeRevoke = () => {
    setRevokeTarget(null);
    setRevokeReason('');
    setRevokeError(null);
  };

  useEffect(() => {
    if (revokeTarget !== null) {
      openedForRef.current = revokeTarget;
      return;
    }
    const token = openedForRef.current;
    if (token === null) return;
    openedForRef.current = null;
    const toHeading = focusHeadingOnCloseRef.current;
    focusHeadingOnCloseRef.current = false;
    // Focus the Modal gave back to a button still in the page stays there.
    // Otherwise it is on the body, or still on the closed dialog's content
    // until the browser moves it.
    const active = document.activeElement;
    if (
      !toHeading &&
      active &&
      active !== document.body &&
      !active.closest('dialog')
    )
      return;
    const again = toHeading
      ? null
      : document.querySelector<HTMLElement>(
          `[data-revoke-token="${CSS.escape(token)}"]`,
        );
    (again ?? headingRef.current)?.focus();
  }, [revokeTarget]);

  const handleRevokeConfirm = async () => {
    if (!revokeTarget || !revokeReason.trim()) return;
    const token = revokeTarget;
    await inFlight.run(markers.revokeShareToken(token), async () => {
      try {
        await adminShare.revokeToken(token, revokeReason.trim());
        focusHeadingOnCloseRef.current = true;
        closeRevoke();
        setSuccessToast(t('adminShare.tokens.revokeSuccess'));
        window.setTimeout(() => setSuccessToast(null), 3000);
        void load();
      } catch (err) {
        // Inside the dialog: the modal dialog makes the page behind it
        // inert, so an alert there is neither announced nor readable.
        setRevokeError(
          translateCaughtError(err, t('adminShare.tokens.revokeError')),
        );
      }
    });
  };

  const statusLabel = (s: AdminShareTokenSummary): string => {
    if (s.revoked_at) return t('adminShare.tokens.statusRevoked');
    if (s.expires_at && new Date(s.expires_at) < new Date()) {
      return t('adminShare.tokens.statusExpired');
    }
    return t('adminShare.tokens.statusActive');
  };

  const statusVariant = (
    s: AdminShareTokenSummary,
  ): 'danger' | 'warning' | 'success' => {
    if (s.revoked_at) return 'danger';
    if (s.expires_at && new Date(s.expires_at) < new Date()) return 'warning';
    return 'success';
  };

  const showingFrom = total === 0 ? 0 : offset + 1;
  const showingTo = Math.min(offset + items.length, total);
  const hasPrev = offset > 0;
  const hasNext = offset + items.length < total;

  return (
    <div className="space-y-4">
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="text-lg font-semibold text-text-primary"
      >
        {t('adminShare.tokens.heading')}
      </h2>

      <form
        onSubmit={handleApplyFilters}
        className="flex flex-wrap items-end gap-3"
      >
        <label className="flex flex-col text-xs text-text-muted">
          {t('adminShare.tokens.creatorFilterLabel')}
          <input
            type="text"
            value={creatorInput}
            onChange={(e) => setCreatorInput(e.target.value)}
            placeholder={t('adminShare.tokens.creatorFilterPlaceholder')}
            className="mbs-1 w-72 rounded-md border border-border bg-surface px-3 py-1.5 text-sm text-text-primary"
            aria-label={t('adminShare.tokens.creatorFilterLabel')}
          />
        </label>
        <label className="flex flex-col text-xs text-text-muted">
          {t('adminShare.tokens.statusFilterLabel')}
          <select
            value={statusInput}
            onChange={(e) =>
              setStatusInput(e.target.value as ShareTokenStatusFilter)
            }
            className="mbs-1 rounded-md border border-border bg-surface px-2 py-1.5 text-sm text-text-primary"
            aria-label={t('adminShare.tokens.statusFilterLabel')}
          >
            <option value="any">{t('adminShare.tokens.statusAny')}</option>
            <option value="active">
              {t('adminShare.tokens.statusActive')}
            </option>
            <option value="revoked">
              {t('adminShare.tokens.statusRevoked')}
            </option>
            <option value="expired">
              {t('adminShare.tokens.statusExpired')}
            </option>
          </select>
        </label>
        <Button type="submit">{t('adminShare.tokens.applyFilters')}</Button>
      </form>

      {successToast && (
        <p className="text-sm text-success" role="status">
          {successToast}
        </p>
      )}
      {errorText && (
        <p className="text-sm text-danger" role="alert">
          {errorText}
        </p>
      )}

      {isLoading ? (
        <Spinner />
      ) : items.length === 0 ? (
        <p className="py-8 text-center text-text-muted">
          {t('adminShare.tokens.empty')}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" role="table">
            <thead>
              <tr className="border-be border-border text-start text-text-muted">
                <th className="px-3 py-2">{t('adminShare.tokens.colToken')}</th>
                <th className="px-3 py-2">
                  {t('adminShare.tokens.colCreatedBy')}
                </th>
                <th className="px-3 py-2">
                  {t('adminShare.tokens.colCreatedAt')}
                </th>
                <th className="px-3 py-2">
                  {t('adminShare.tokens.colExpiresAt')}
                </th>
                <th className="px-3 py-2">
                  {t('adminShare.tokens.colStatus')}
                </th>
                <th className="px-3 py-2">{t('admin.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((row) => (
                <tr key={row.token} className="border-be border-border">
                  <td className="px-3 py-2 font-mono text-xs text-text-primary">
                    {row.token.slice(0, 8)}…
                  </td>
                  <td className="px-3 py-2 font-mono text-xs text-text-secondary">
                    {row.created_by_user_id.slice(0, 8)}…
                  </td>
                  <td className="px-3 py-2 text-text-secondary">
                    {formatDateTime(row.created_at)}
                  </td>
                  <td className="px-3 py-2 text-text-secondary">
                    {row.expires_at
                      ? formatDateTime(row.expires_at)
                      : t('adminShare.tokens.neverExpires')}
                  </td>
                  <td className="px-3 py-2">
                    <Badge variant={statusVariant(row)}>
                      {statusLabel(row)}
                    </Badge>
                  </td>
                  <td className="px-3 py-2">
                    {row.revoked_at ? (
                      <span className="text-xs text-text-muted">
                        {t('adminShare.tokens.alreadyRevoked')}
                      </span>
                    ) : (
                      <Button
                        variant="danger"
                        className="text-xs"
                        data-revoke-token={row.token}
                        onClick={() => {
                          setRevokeTarget(row.token);
                          setRevokeReason('');
                          setRevokeError(null);
                        }}
                      >
                        {t('adminShare.tokens.revoke')}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex items-center justify-between text-xs text-text-muted">
        <span>
          {t('adminShare.tokens.paginationLabel', {
            from: showingFrom,
            to: showingTo,
            total,
          })}
        </span>
        <div className="flex gap-1">
          <Button
            variant="ghost"
            aria-disabled={!hasPrev || undefined}
            onClick={() => {
              // On the first page the press is refused and focus stays on
              // the button (R797.1).
              if (!hasPrev) return;
              setOffset(Math.max(0, offset - SHARE_TOKENS_PAGE_SIZE));
            }}
          >
            {t('common.previous')}
          </Button>
          <Button
            variant="ghost"
            aria-disabled={!hasNext || undefined}
            onClick={() => {
              // On the last page the press is refused and focus stays on
              // the button (R797.1).
              if (!hasNext) return;
              setOffset(offset + SHARE_TOKENS_PAGE_SIZE);
            }}
          >
            {t('common.next')}
          </Button>
        </div>
      </div>

      <Modal
        open={revokeTarget !== null}
        onClose={closeRevoke}
        title={t('adminShare.tokens.revokeModalTitle')}
        busy={
          revokeTarget !== null &&
          inFlight.isHeld(markers.revokeShareToken(revokeTarget))
        }
      >
        <p className="text-sm text-text-secondary">
          {t('adminShare.tokens.revokeModalBody')}
        </p>
        <textarea
          value={revokeReason}
          onChange={(e) => setRevokeReason(e.target.value)}
          placeholder={t('adminShare.tokens.revokeReasonPlaceholder')}
          className="mbs-3 w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm text-text-primary"
          rows={3}
          aria-label={t('adminShare.tokens.revokeReasonLabel')}
        />
        {revokeError && (
          <p className="mbs-3 text-sm text-danger" role="alert">
            {revokeError}
          </p>
        )}
        <div className="mbs-3 flex justify-end gap-2">
          <Button
            variant="ghost"
            onClick={() => {
              // While the revoke is held the form stays open, as the button
              // is marked (R797.1).
              if (
                revokeTarget !== null &&
                inFlight.isHeld(markers.revokeShareToken(revokeTarget))
              ) {
                return;
              }
              closeRevoke();
            }}
            aria-disabled={
              (revokeTarget !== null &&
                inFlight.isHeld(markers.revokeShareToken(revokeTarget))) ||
              undefined
            }
          >
            {t('common.cancel')}
          </Button>
          <Button
            variant="danger"
            aria-disabled={
              !revokeReason.trim() ||
              revokeTarget === null ||
              inFlight.isHeld(markers.revokeShareToken(revokeTarget)) ||
              undefined
            }
            onClick={() => void handleRevokeConfirm()}
          >
            {t('adminShare.tokens.revokeConfirm')}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
