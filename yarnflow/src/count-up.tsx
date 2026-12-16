import { useEffect, useRef, useState } from 'react';

// Keys that have already counted up in this tab. Home re-reads the workspace every 30 seconds and remounts when
// you come back to it; the figures count up once, on the first paint of the session, and afterwards just show.
const counted = new Set<string>();
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A number that eases from 0 to `value` over 600 ms the first time `key` is shown, then follows `value` exactly. */
export function useCountUp(key: string, value: number, duration = 600) {
  const first = useRef(!counted.has(key) && !reduced() && value > 0);
  const [shown, setShown] = useState(first.current ? 0 : value);
  useEffect(() => {
    if (!first.current) { setShown(value); return; }
    first.current = false;
    counted.add(key);
    let frame = 0; const start = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setShown(p < 1 ? value * eased : value);
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(frame); setShown(value); };
  }, [key, value, duration]);
  return shown;
}

/** Renders `format(value)`, counting up once per session in whole `step`s (1000 for grams shown as kg).
 * Screen readers read the final value only. */
export function CountUp({ id, value, step = 1, format = n => String(n) }: { id: string; value: number; step?: number; format?: (n: number) => string }) {
  const shown = useCountUp(id, value);
  const settled = shown === value;
  return <>{settled ? format(value) : <><span aria-hidden="true">{format(Math.round(shown / step) * step)}</span><span className="ui-sr-only">{format(value)}</span></>}</>;
}
