import { createContext, createElement, useCallback, useContext, useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';

/**
 * Drafts that survive an idle lock (shared phones). A signed-in screen unmounts when the idle lock signs the
 * person out; what they had typed into an open form is kept in this tab's sessionStorage, under their own
 * workspace id and user id, and comes back when the same person signs in again on the same page.
 *
 * Safety on shared phones:
 * - Every entry is keyed by workspace id + user id. Another person's sign-in never reads it, and
 *   `keepOnly` deletes every other person's entries as soon as someone signs in.
 * - An explicit sign-out deletes all entries (`forgetAllKept`); only the idle lock keeps them.
 * - A field named like a PIN, password, secret or token is never written.
 * - Saving or cancelling a form deletes its entries (`forgetKept`, or AsyncForm's `kept` prop), and only its own:
 *   two forms that can be open together never share a form key, and no form key is the start of another's
 *   (`sales.invoice:<id>/payment` beside `sales.invoice:<id>/credit`, never `sales.invoice:<id>` for both).
 * sessionStorage belongs to one tab and is gone when the tab closes.
 */

export type DraftOwner = { workspaceId: string; userId: string };
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

export const KEPT_PREFIX = 'yarnflow.kept:';
const ownerPrefix = (owner: DraftOwner) => `${KEPT_PREFIX}${encodeURIComponent(owner.workspaceId)}:${encodeURIComponent(owner.userId)}:`;
/** The storage key of one draft: owner first, then the form's own key (`form:recordId/field`). */
export const keptKey = (owner: DraftOwner, key: string) => ownerPrefix(owner) + key;

// pin, newPin, currentPin, pinAgain, new_pin, password, passcode, secret, token (any case for the bare words).
const SECRET = /^(pin|pins|password|passcode|secret|token)s?$|^(pin|password|passcode|secret|token)[A-Z_\d]|[a-z\d](Pin|Password|Passcode|Secret|Token)s?$|_(pin|password|passcode|secret|token)s?$/i;
/** True for a field name that may hold a PIN or another secret. Such a field is never kept. */
export const isSecretName = (name: string) => SECRET.test(name) && !/^(pinned|spin|spinner)$/i.test(name);

/** A copy without any property whose name looks like a secret, at any depth. */
export function stripSecrets<T>(value: T): T {
  if (Array.isArray(value)) return value.map(stripSecrets) as T;
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([name]) => !isSecretName(name)).map(([name, inner]) => [name, stripSecrets(inner)])) as T;
  return value;
}

/** A stored value is used only if it has the shape of the form's starting value (an app update may change a form). */
export function fitsShape(saved: unknown, initial: unknown): boolean {
  if (saved === undefined) return false;
  if (initial === null || initial === undefined) return true;
  if (Array.isArray(initial)) return Array.isArray(saved);
  if (typeof initial === 'object') return saved !== null && typeof saved === 'object' && !Array.isArray(saved)
    && Object.entries(initial as Record<string, unknown>).every(([name, inner]) => isSecretName(name) || (name in (saved as object) && fitsShape((saved as Record<string, unknown>)[name], inner)));
  return typeof saved === typeof initial;
}

const lastPart = (key: string) => key.slice(key.lastIndexOf('/') + 1);

/** The kept value for this person and form, or `initial` when there is none (or it no longer fits). */
export function readKept<T>(storage: Store | null, owner: DraftOwner, key: string, initial: T): T {
  if (!storage || isSecretName(lastPart(key))) return initial;
  try {
    const raw = storage.getItem(keptKey(owner, key));
    if (raw === null) return initial;
    const saved = JSON.parse(raw) as unknown;
    return fitsShape(saved, initial) ? (Array.isArray(initial) || !initial || typeof initial !== 'object' || Array.isArray(saved) ? saved as T : { ...initial, ...(saved as object) } as T) : initial;
  } catch { return initial; }
}

/** Keep `value`; a value equal to the form's starting value is removed instead (nothing typed, nothing kept). */
export function writeKept<T>(storage: Store | null, owner: DraftOwner, key: string, value: T, initial: T) {
  if (!storage || isSecretName(lastPart(key))) return;
  try {
    const kept = JSON.stringify(stripSecrets(value));
    if (kept === undefined || kept === JSON.stringify(stripSecrets(initial))) storage.removeItem(keptKey(owner, key));
    else storage.setItem(keptKey(owner, key), kept);
  } catch { /* Without storage (full, private mode) the form still works; it is only not kept. */ }
}

function removeWhere(storage: Store | null, drop: (key: string) => boolean) {
  if (!storage) return;
  try {
    for (let i = storage.length - 1; i >= 0; i--) { const key = storage.key(i); if (key !== null && drop(key)) storage.removeItem(key); }
  } catch { /* Nothing more this tab can do. */ }
}

/** Delete one form's draft: the key itself and every `key/field` under it. Call it when the form is saved or cancelled. */
export function forgetKept(storage: Store | null, owner: DraftOwner, key: string) {
  const exact = keptKey(owner, key);
  removeWhere(storage, stored => stored === exact || stored.startsWith(exact + '/'));
}

/** Someone signed in: delete every draft that is not theirs (another person's, or another workspace's). */
export function keepOnly(storage: Store | null, owner: DraftOwner) {
  const mine = ownerPrefix(owner);
  removeWhere(storage, stored => stored.startsWith(KEPT_PREFIX) && !stored.startsWith(mine));
}

/** An explicit sign-out: delete every kept draft in this tab. */
export function forgetAllKept(storage: Store | null) { removeWhere(storage, stored => stored.startsWith(KEPT_PREFIX)); }

/** This tab's sessionStorage, or null where there is none (tests, a blocked browser). */
export function keptStorage(): Store | null {
  try { return globalThis.sessionStorage ?? null; } catch { return null; }
}

/** Who owns the drafts of the screens below. Null (the default) keeps nothing: the hook is plain useState. */
export const KeptDraftOwner = createContext<DraftOwner | null>(null);
export function KeptDrafts({ owner, children }: { owner: DraftOwner | null; children?: ReactNode }) {
  return createElement(KeptDraftOwner.Provider, { value: owner }, children);
}

/**
 * useState that survives an idle lock for the same person. `key` names the form and the record it edits
 * (`supervisor.report`, `sales.quote:<rfqId>/price`) and must stay the same for the component's life;
 * null keeps nothing. A value equal to `initial` is not kept. `keep`, when given, says which values are worth keeping (an open-form marker, say).
 * Never pass a PIN or another secret.
 */
export function useKeptDraft<T>(key: string | null, initial: T | (() => T), keep?: (value: T) => boolean): [T, Dispatch<SetStateAction<T>>] {
  const owner = useContext(KeptDraftOwner);
  const [start] = useState(initial);
  const [value, setValue] = useState<T>(() => {
    if (!owner || !key) return start;
    const saved = readKept(keptStorage(), owner, key, start);
    return keep && !keep(saved) ? start : saved;
  });
  const workspaceId = owner?.workspaceId, userId = owner?.userId;
  // A value equal to what the form starts from now (a record's saved name, say) is not a draft. A function
  // `initial` (a new id, today's date) is read once, so it is compared with its first result.
  const base = typeof initial === 'function' ? start : initial;
  useEffect(() => {
    if (!workspaceId || !userId || !key) return;
    writeKept(keptStorage(), { workspaceId, userId }, key, keep && !keep(value) ? base : value, base);
  }, [workspaceId, userId, key, value, JSON.stringify(base)]); // eslint-disable-line react-hooks/exhaustive-deps
  return [value, setValue];
}

/**
 * A form's request (idempotency) id, kept under `key` (`<form>/requestId`) with the form's draft. A send whose answer
 * was lost, sent again after an idle lock, then reuses the id and the server saves it once. The id is kept from the
 * first render (useKeptDraft would not keep it: a value equal to its first one counts as nothing typed), and the
 * form's Save or Cancel forgets it with the rest of the draft. `renew()` draws a new id (the form's request changed).
 * Mount the hook in the form itself, so each opening of the form starts a new request. Null keeps nothing.
 */
export function useKeptRequestId(key: string | null): [string, () => void] {
  const [fresh] = useState(() => crypto.randomUUID());
  const [id, setId] = useKeptDraft(key, '');
  useEffect(() => { if (!id) setId(fresh); }, [id, fresh, setId]);
  const renew = useCallback(() => setId(crypto.randomUUID()), [setId]);
  return [id || fresh, renew];
}

/** The kept value under `key` as the component first renders, read once and never written (see Team limits). */
export function usePeekKept<T>(key: string, initial: T): T {
  const owner = useContext(KeptDraftOwner);
  const [value] = useState(() => owner ? readKept(keptStorage(), owner, key, initial) : initial);
  return value;
}

/** Returns forget(key): deletes that form's kept draft for the signed-in person (after a save or a cancel). */
export function useForgetKept(): (key: string | null | undefined) => void {
  const owner = useContext(KeptDraftOwner);
  const workspaceId = owner?.workspaceId, userId = owner?.userId;
  return useCallback((key: string | null | undefined) => {
    if (workspaceId && userId && key) forgetKept(keptStorage(), { workspaceId, userId }, key);
  }, [workspaceId, userId]);
}
