// The admin report queue's rules, kept out of `AdminDashboardPage.tsx` so
// the page exports only components (R713.2, R713.6).
import type { AdminReport, ReportAction } from '../types/api.ts';

/** The actions the server applies to a report's target (R713.2): Quarantine
 *  to an Echo that is not gone, `Quarantined` included, so a Quarantine that
 *  left a share link live (503 `SHARE_LINKS_NOT_WITHDRAWN`) can be retried
 *  (R724.3); Restore only to an Echo in `Quarantined`; Warn and Suspend to an
 *  Echo's owner, a user or a message's author; and Dismiss to every report.
 *  A Content report reaches only Dismiss, and so does an Echo report whose
 *  Echo is gone (`target_echo_status` null: no row, or `Deleted`), since the
 *  server refuses Warn and Suspend on it with 409 `REPORT_TARGET_UNAVAILABLE`
 *  (R738, R784). */
export function reportActionsFor(report: AdminReport): ReportAction[] {
  switch (report.target_type) {
    case 'Echo': {
      const status = report.target_echo_status;
      if (status === null) return ['Dismiss'];
      const actions: ReportAction[] = [
        'Quarantine',
        'Warn',
        'Suspend',
        'Dismiss',
      ];
      if (status === 'Quarantined') actions.push('Restore');
      return actions;
    }
    case 'User':
    case 'Message':
      return ['Warn', 'Suspend', 'Dismiss'];
    case 'Content':
      return ['Dismiss'];
  }
}

/** Whether a report is still open in the queue (R713.6). */
export function isOpenReport(report: AdminReport): boolean {
  return report.status === 'Pending' || report.status === 'Reviewing';
}
