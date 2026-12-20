import type { Role } from './shared/session';

/**
 * The reads Home makes for each role, exactly as its parts ask for them: the shell (notifications, chat badge),
 * the admin's approvals count (Notifications.tsx usePendingApprovals), the QC and production queue for admins and
 * supervisors (AttentionWidget.tsx), and the sales figures for admins and sales managers (home-figures.tsx
 * MoneyFigures, range "all"). Right after a sign-in they start together with the workspace read
 * (session.ts startEarlyReads), so Home no longer waits for the workspace before asking for them.
 * Keep this in step with those components: a read listed here that Home does not make is wasted, and one a role may
 * not make would be refused (e2e/phone-sweep.spec.ts fails on any refused read).
 */
export function homeReads(role: Role, now = Date.now()): string[] {
  const reads = ['/erp/notifications', '/erp/chat/unread'];
  if (role === 'admin') reads.push('/erp/approvals');
  if (role === 'admin' || role === 'supervisor') reads.push('/erp/stock/attention');
  if (role === 'admin' || role === 'sales_manager') reads.push(`/erp/analytics/summary?from=0&to=${now}`);
  return reads;
}

/** Home is the page a sign-in lands on: no route, or #/dashboard (with or without a report id after it). */
export const landsOnHome = (hash: string) => /^(#\/?)?(dashboard(\/.*)?)?$/.test(hash);
