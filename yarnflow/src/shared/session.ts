export type Role = 'admin' | 'purchase_manager' | 'quality_inspector' | 'supervisor' | 'sales_manager' | 'dispatch';
export const roleLabel: Record<Role, [string, string]> = {
  admin: ['Admin', 'ایڈمن'], purchase_manager: ['Purchase Manager', 'خریداری مینیجر'],
  quality_inspector: ['Quality Inspector', 'کوالٹی انسپکٹر'], supervisor: ['Supervisor', 'سپروائزر'],
  sales_manager: ['Sales Manager', 'سیلز مینیجر'], dispatch: ['Dispatch', 'ڈسپیچ'],
};

export class InventoryError extends Error {
  status: number;
  /** The server's code for some refusals, e.g. PIN_WRONG or PIN_LOCKED on a decision; '' otherwise. */
  code: string;
  constructor(message: string, status = 0, code = '') { super(message); this.status = status; this.code = code; }
}

/**
 * Decisions that need the person's PIN again (PIN re-entry, SECURITY.md 3.4). The server refuses them
 * without the right PIN, and a wrong PIN counts toward the sign-in lock.
 */
export const PIN_DECISIONS: ReadonlySet<string> = new Set([
  '/erp/qc/reports/decide', '/erp/qc/rejections/decide', '/erp/qc/claims/decide', '/erp/approvals/decide',
  '/erp/dispatch/requests/decide', '/erp/dispatch/stock-issues/decide',
]);
/** Asks for the PIN, then runs send with it; it settles with send's answer, or rejects when the sheet is closed. */
export type PinAsker = <T>(send: (pin: string) => Promise<T>) => Promise<T>;
let pinAsker: PinAsker | null = null;
/** The PIN sheet (PinConfirmHost in SignIn.tsx) registers itself while it is on screen. */
export function setPinAsker(asker: PinAsker | null) { pinAsker = asker; }
export const pinCancelled = () => new InventoryError('Nothing was decided. The PIN was not entered.', 0, 'PIN_CANCELLED');

export function inventoryRequest<T>(path: string, data?: unknown, signal?: AbortSignal): Promise<T> {
  // A decision goes through the PIN sheet, which adds the PIN and keeps asking after a wrong one.
  if (pinAsker && PIN_DECISIONS.has(path) && data !== null && typeof data === 'object' && !Array.isArray(data)) {
    const body = data as Record<string, unknown>;
    return pinAsker(pin => send<T>(path, { ...body, pin }, signal));
  }
  return send<T>(path, data, signal);
}
async function send<T>(path: string, data?: unknown, signal?: AbortSignal): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 20000);
  try {
    const response = await fetch('/api' + path, {
      method: data === undefined ? 'GET' : 'POST',
      ...(data === undefined ? {} : { body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } }),
      credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: controller.signal,
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new InventoryError(result?.error || 'The request was not saved. Refresh and try again.', response.status, typeof result?.code === 'string' ? result.code : '');
    if (result === null) throw new InventoryError('The server returned an unreadable response.');
    return result as T;
  } catch (error) {
    if (error instanceof InventoryError) throw error;
    // Reads and sign-in save nothing, so they must not say a save is unconfirmed.
    if (data === undefined || path === '/auth/login') throw new InventoryError('No connection. Check the network and try again.');
    throw new InventoryError('Could not confirm a save. Check the connection and retry with the same values; duplicate requests are safe.');
  } finally {
    clearTimeout(timer); signal?.removeEventListener('abort', abort);
  }
}

// A sign-out that could not reach the server is remembered here. The next start asks the server to
// drop that session before any workspace request can restore the previous person's data.
export const PENDING_SIGN_OUT_KEY = 'yarnflow.pendingSignOut';
export const pendingSignOut = () => { try { return localStorage.getItem(PENDING_SIGN_OUT_KEY) === '1'; } catch { return false; } };
export const markPendingSignOut = () => { try { localStorage.setItem(PENDING_SIGN_OUT_KEY, '1'); } catch { /* Without storage this tab still locks; the server session stays until it expires. */ } };
/** An idle lock tells this browser's other tabs (they share its session), so they lock the same way and keep their open forms. */
export const IDLE_LOCK_KEY = 'yarnflow.idleLock';
export const announceIdleLock = () => { try { localStorage.setItem(IDLE_LOCK_KEY, `${Date.now()}:${Math.random()}`); } catch { /* The other tabs still lock on their own timer. */ } };
/** A sign-out chosen by hand (not an idle lock) tells this browser's other tabs, so a tab that is already locked deletes its kept drafts too. */
export const SIGNED_OUT_KEY = 'yarnflow.signedOut';
export const announceSignOut = () => { try { localStorage.setItem(SIGNED_OUT_KEY, `${Date.now()}:${Math.random()}`); } catch { /* The other tabs keep their drafts until someone signs in there. */ } };
export const clearPendingSignOut = () => { try { localStorage.removeItem(PENDING_SIGN_OUT_KEY); } catch { /* Nothing more this tab can do. */ } };
export function postLogout() {
  return fetch('/api/auth/logout', {
    method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', keepalive: true,
    headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(20000),
  });
}
