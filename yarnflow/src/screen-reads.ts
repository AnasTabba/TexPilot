import type { Member } from './inventory-client.ts';

/**
 * The reads a screen makes as it opens, exactly as its own code asks for them, so the first visit can start them beside
 * the screen's code (lazyScreen in LiveApp.tsx, session.ts startEarlyReads) instead of after it has downloaded and run:
 * on a slow link that is a round trip or two less before the list shows (26 Dec). Keep each list in step with its
 * screen: a read listed here that the screen does not make is wasted bandwidth, and the conditions are the screen's own
 * (who may read what), so no role asks for anything its screen would not.
 * - admin: AdminScreens (factory settings for every section; Approvals' list and the team names it shows).
 * - inspections: the inspector's batches and own inspections (Inspections.tsx).
 * - review: the supervisor's reports and rejections, both waves (Review.tsx).
 * Procurement was tried and left out: its six reads went out first and held the connections its 19 code files needed,
 * so on the slow-phone link it opened later, not sooner (scripts/slow-phone-timings.mjs, 26 Dec).
 */
export type ScreenWithReads = 'admin' | 'inspections' | 'review';

export function screenReads(screen: ScreenWithReads, member: Member | null, hash: string): string[] {
  if (!member) return [];
  if (screen === 'admin') {
    if (member.role !== 'admin') return [];
    return ['/erp/admin/settings', ...(/^#\/approvals(\/|$)/.test(hash) ? ['/erp/approvals', '/erp/admin/users', '/erp/admin/users?removed=1'] : [])];
  }
  if (screen === 'inspections') return ['/erp/qc/lots', '/erp/qc/inspections?mine=1'];
  return ['/erp/qc/reports', '/erp/qc/rejections', '/erp/qc/rejections?status=escalated', '/erp/qc/reports?status=accepted', '/erp/qc/reports?status=returned', '/erp/qc/rejections?status=dismissed'];
}
