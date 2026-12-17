import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LockKeyhole } from 'lucide-react';
import { useLanguage } from './i18n';
import { createIdleLock, IDLE_LOCK_MINUTES, IDLE_WARNING_SECONDS, LAST_ACTIVE_KEY, listenForUse, trackWrites } from './idle-lock';

/**
 * Locks a signed-in screen after IDLE_LOCK_MINUTES without use. Returns the seconds left while the
 * last-minute warning shows (null otherwise). Waits while a write request runs or an element marked
 * data-idle-hold is on screen (a running scan).
 */
export function useIdleLock(enabled: boolean, onLock: () => void): number | null {
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const lockRef = useRef(onLock);
  // A layout effect ahead of the lock's own: a tab reopened long after its last use locks in the same commit that
  // signs it in, and must call this render's onLock (which knows the name), not the one from before the sign-in.
  useLayoutEffect(() => { lockRef.current = onLock; }, [onLock]);
  // A layout effect, so a screen reopened long after its last use locks before it is ever painted.
  useLayoutEffect(() => {
    if (!enabled) return;
    const writing = trackWrites(window);
    const lock = createIdleLock({
      timeoutMs: IDLE_LOCK_MINUTES * 60_000,
      warningMs: IDLE_WARNING_SECONDS * 1000,
      onWarn: setSecondsLeft,
      onLock: () => lockRef.current(),
      isBusy: () => writing() || document.querySelector('[data-idle-hold]') !== null,
      sharedLastActive: () => Number(localStorage.getItem(LAST_ACTIVE_KEY)) || 0,
      shareLastActive: at => localStorage.setItem(LAST_ACTIVE_KEY, String(at)),
    });
    const unlisten = listenForUse(window, () => lock.activity());
    // A phone that slept may not have run the timer: look again as soon as the page shows.
    const shown = () => { if (!document.hidden) lock.check(); };
    document.addEventListener('visibilitychange', shown);
    window.addEventListener('pageshow', shown);
    return () => {
      lock.stop(); setSecondsLeft(null);
      unlisten();
      document.removeEventListener('visibilitychange', shown);
      window.removeEventListener('pageshow', shown);
    };
  }, [enabled]);
  return secondsLeft;
}

/** The last minute before the lock: one quiet bar at the top. Any touch, including on its button, keeps the app open. */
export function IdleWarning({ secondsLeft }: { secondsLeft: number | null }) {
  const { t } = useLanguage();
  if (secondsLeft === null) return null;
  const bar = <div className="tp-idle-warning" role="alert">
    <LockKeyhole size={18} aria-hidden="true" />
    <span aria-hidden="true">{t(`Nobody is using this. Locking in ${secondsLeft} s.`, `کوئی استعمال نہیں کر رہا۔ ${secondsLeft} سیکنڈ میں بند ہو جائے گا۔`)}</span>
    <span className="tp-idle-sr">{t('Nobody is using this. It locks in one minute. Touch the screen to keep working.', 'کوئی استعمال نہیں کر رہا۔ یہ ایک منٹ میں بند ہو جائے گا۔ کام جاری رکھنے کے لیے اسکرین چھوئیں۔')}</span>
    <button type="button">{t('Keep working', 'کام جاری رکھیں')}</button>
  </div>;
  // An open modal sheet (Change PIN) covers the page and makes everything outside it inert, so the bar would be
  // neither seen nor read out there: show it inside the sheet instead.
  const sheet = openModal();
  return sheet ? createPortal(bar, sheet) : bar;
}

function openModal(): Element | null {
  try { const open = document.querySelectorAll('dialog:modal'); return open[open.length - 1] ?? null; }
  catch { return document.querySelector('dialog[open]'); } // A browser without :modal.
}

/** The line the sign-in screen shows after an idle lock. */
export const idleLockedLine = (t: (english: string, urdu?: string) => string) =>
  t(`Locked because nobody used it for ${IDLE_LOCK_MINUTES} minutes. Enter your PIN to continue.`,
    `${IDLE_LOCK_MINUTES} منٹ تک استعمال نہ ہونے پر بند کر دیا گیا۔ جاری رکھنے کے لیے اپنا پن درج کریں۔`);
