/**
 * Idle lock for shared phones: after IDLE_LOCK_MINUTES with no touch, key or wheel the app signs out
 * and asks for the PIN again. The last minute shows a warning that any touch cancels.
 * Plain timers and no DOM here, so the tests can drive it with fake timers.
 */

/** Minutes without use before the app locks. Change it here; both the factory app and /scan read it. */
export const IDLE_LOCK_MINUTES = 15;
/** Seconds of warning before the lock. */
export const IDLE_WARNING_SECONDS = 60;
/** A write request still open after this long no longer holds the lock off (a hung request must not keep data on screen forever). */
export const HOLD_LIMIT_MS = 5 * 60_000;
/** localStorage key with the last time anyone used the app in any tab; a reload or another tab reads it. */
export const LAST_ACTIVE_KEY = 'yarnflow.lastActive';

export type IdleLockOptions = {
  timeoutMs: number;
  warningMs: number;
  /** Called with the whole seconds left while the warning shows, and with null when it goes away. */
  onWarn: (secondsLeft: number | null) => void;
  /** Called once, when the app must lock. */
  onLock: () => void;
  /** True while a scan or an upload runs; the lock waits and the idle time starts again after it. Ignored when it is
   * first seen after the lock was already overdue (a phone that slept through a scan locks when it wakes). */
  isBusy: () => boolean;
  /** The last use seen in another tab or before a reload (0 when unknown). */
  sharedLastActive?: () => number;
  /** Store this tab's last use for other tabs and the next start. */
  shareLastActive?: (at: number) => void;
};

export type IdleLock = { activity: () => void; check: () => void; stop: () => void };

const SHARE_EVERY_MS = 5000;
const BUSY_CHECK_MS = 1000;

export function createIdleLock(options: IdleLockOptions): IdleLock {
  const { timeoutMs, warningMs, onWarn, onLock, isBusy } = options;
  const shared = () => { try { return options.sharedLastActive?.() || 0; } catch { return 0; } };
  // Unknown or a time in the future (a changed clock) counts as "used now".
  const start = Date.now(), known = shared();
  let last = known > 0 && known <= start ? known : start;
  let warned: number | null = null, timer: ReturnType<typeof setTimeout> | undefined, stopped = false, sharedAt = 0;
  const warn = (seconds: number | null) => { if (seconds !== warned) { warned = seconds; onWarn(seconds); } };
  const share = (now: number, force = false) => {
    if (!force && now - sharedAt < SHARE_EVERY_MS) return;
    sharedAt = now;
    try { options.shareLastActive?.(now); } catch { /* Without storage the lock still works in this tab. */ }
  };
  function evaluate() {
    if (stopped) return;
    clearTimeout(timer);
    const now = Date.now();
    const other = shared();
    if (other > last && other <= now) last = other;
    // A scan or upload holds the lock off. But a hold first seen when the lock is already overdue by more than the
    // warning minute means nobody was there to see it run: the phone slept or the tab was frozen mid-scan, and the
    // screen must not stay open for another full idle time because of a scan that started long ago.
    const busy = now - last < timeoutMs + warningMs && isBusy();
    if (busy) { last = now; share(now); }
    const idle = now - last;
    if (idle >= timeoutMs) { stopped = true; warn(null); onLock(); return; }
    const left = timeoutMs - idle;
    if (left <= warningMs) {
      warn(Math.ceil(left / 1000));
      // Look again when the whole seconds left change, so the countdown ticks once a second.
      timer = setTimeout(evaluate, left % 1000 || 1000);
    } else {
      warn(null);
      // While a scan or upload runs, look every second, so the idle time starts when it ends and not when it was seen.
      timer = setTimeout(evaluate, busy ? BUSY_CHECK_MS : left - warningMs);
    }
  }
  evaluate();
  return {
    /** Someone touched, typed or scrolled. Cheap enough to call on every event. */
    activity() {
      if (stopped) return;
      const now = Date.now();
      last = now; share(now);
      if (warned !== null) evaluate();
    },
    /** Look again now, for example when the phone wakes and the timer may have slept. */
    check: evaluate,
    stop() { stopped = true; clearTimeout(timer); },
  };
}

/**
 * Events that mean a person used the app. Not 'scroll': pages scroll themselves (a chat moving to its newest
 * message, a list that refreshes and gets shorter), which would keep a shared phone open forever, and a person's
 * own scrolling starts with a touch, the wheel or a key, which are here.
 */
export const USE_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

/** Call onUse on every use of the page (capture, so a handler that stops propagation still counts). Returns a remover. */
export function listenForUse(target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>, onUse: () => void): () => void {
  const listen = { capture: true, passive: true } as const;
  USE_EVENTS.forEach(name => target.addEventListener(name, onUse, listen));
  return () => USE_EVENTS.forEach(name => target.removeEventListener(name, onUse, listen));
}

/** Record use now in shared storage (the sign-in screen calls it, so a fresh sign-in never starts idle). */
export function noteActivity(storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage) {
  try { storage?.setItem(LAST_ACTIVE_KEY, String(Date.now())); } catch { /* Optional. */ }
}

/**
 * Counts write requests (anything but GET and HEAD) that are still running, so the lock never fires
 * in the middle of a scan or an upload. Wraps fetch on the given object once and returns a reader.
 */
const tracked = new WeakMap<object, () => boolean>();
export function trackWrites(target: { fetch: typeof fetch }): () => boolean {
  const known = tracked.get(target);
  if (known) return known;
  const running = new Set<{ started: number }>();
  const original = target.fetch;
  target.fetch = function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
    const method = (init?.method ?? (typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET')).toUpperCase();
    const call = original.call(this ?? target, input, init);
    if (method === 'GET' || method === 'HEAD') return call;
    const entry = { started: Date.now() };
    running.add(entry);
    const done = () => { running.delete(entry); };
    call.then(done, done);
    return call;
  } as typeof fetch;
  const busy = () => { const now = Date.now(); for (const { started } of running) if (now - started < HOLD_LIMIT_MS) return true; return false; };
  tracked.set(target, busy);
  return busy;
}
