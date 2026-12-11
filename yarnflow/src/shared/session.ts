export type Role = 'admin' | 'purchase_manager' | 'quality_inspector' | 'supervisor' | 'sales_manager' | 'dispatch';
export const roleLabel: Record<Role, [string, string]> = {
  admin: ['Admin', 'ایڈمن'], purchase_manager: ['Purchase Manager', 'خریداری مینیجر'],
  quality_inspector: ['Quality Inspector', 'کوالٹی انسپکٹر'], supervisor: ['Supervisor', 'سپروائزر'],
  sales_manager: ['Sales Manager', 'سیلز مینیجر'], dispatch: ['Dispatch', 'ڈسپیچ'],
};

export class InventoryError extends Error {
  status: number;
  constructor(message: string, status = 0) { super(message); this.status = status; }
}
export async function inventoryRequest<T>(path: string, data?: unknown, signal?: AbortSignal): Promise<T> {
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
    if (!response.ok) throw new InventoryError(result?.error || 'The request was not saved. Refresh and try again.', response.status);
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
export const clearPendingSignOut = () => { try { localStorage.removeItem(PENDING_SIGN_OUT_KEY); } catch { /* Nothing more this tab can do. */ } };
export function postLogout() {
  return fetch('/api/auth/logout', {
    method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', keepalive: true,
    headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(20000),
  });
}
