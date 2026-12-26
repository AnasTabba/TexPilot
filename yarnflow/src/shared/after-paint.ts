import { startTransition, useEffect, useState, useSyncExternalStore } from 'react';

/** The phone layout (the same 900px line the CSS uses for Home): true while the window is that narrow, kept up to date. */
const PHONE = '(max-width: 900px)';
const phoneQuery = () => typeof matchMedia === 'function' ? matchMedia(PHONE) : null;
function subscribe(changed: () => void) {
  const query = phoneQuery();
  query?.addEventListener('change', changed);
  return () => query?.removeEventListener('change', changed);
}
export const usePhoneLayout = () => useSyncExternalStore(subscribe, () => phoneQuery()?.matches ?? false, () => false);

/**
 * False on a screen's first render, true once that render has been painted (the frame after it, as an interruptible
 * transition). A long page can draw what is on the first screen at once and the rest straight after, so a slow phone
 * shows the top sooner; nothing is left out. With `enabled` false it is true from the start.
 */
export function useAfterFirstPaint(enabled = true) {
  const [painted, setPainted] = useState(!enabled);
  useEffect(() => {
    if (painted) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => { timer = setTimeout(() => startTransition(() => setPainted(true))); });
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [painted]);
  return painted;
}
