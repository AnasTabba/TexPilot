/**
 * Phone and tablet bottom bar (audit U7): Home, two role-specific tabs, More.
 * The two slots follow the person's daily job, and only ever name sections the person can already
 * open (their sidebar sections). Permissions are unchanged; anything not on the bar is in More.
 */
import type { Role } from './inventory-client';

/** Preferred [second tab, third tab] section ids per role; Stock and the role queue are the fallbacks. */
const PREFERRED: Record<Role, [string, string]> = {
  admin: ['inventory', 'approvals'],
  // The inspector starts at the arrivals waiting for QC, then their own inspection queue.
  quality_inspector: ['incoming-qc', 'lots'],
  supervisor: ['inventory', 'reviews'],
  // Buying and the arrivals it produces.
  purchase_manager: ['procurement', 'incoming-qc'],
  sales_manager: ['inventory', 'invoices'],
  dispatch: ['inventory', 'dispatches'],
};

/** The ids on the bar, in order, without More. Every id is one of `available`. */
export function phoneBarIds(role: Role, available: readonly string[]): string[] {
  const has = (id: string) => available.includes(id);
  const picked = ['dashboard'].filter(has);
  for (const id of [...PREFERRED[role], 'inventory', 'dashboard']) {
    if (picked.length === 3) break;
    if (has(id) && !picked.includes(id)) picked.push(id);
  }
  return picked;
}

/**
 * Bottom-bar names, English and Urdu, for the sections whose full name does not fit under the icon at 14px
 * on a 360px phone (measured in bold, the current tab's weight). Every other section keeps its own name.
 */
const DOCK_LABELS: Record<string, [string, string]> = {
  procurement: ['Buying', 'خریداری'],
  'incoming-qc': ['Arrival QC', 'آمد کی جانچ'],
  lots: ['To inspect', 'معائنے'],
  dispatches: ['Dispatch', 'ڈسپیچز'],
};

/** The [English, Urdu] name a section shows on the phone bottom bar. */
export function dockLabel(id: string, en: string, ur: string): [string, string] {
  return DOCK_LABELS[id] || [en, ur];
}
