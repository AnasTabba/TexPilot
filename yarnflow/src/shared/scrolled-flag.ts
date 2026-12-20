import { useEffect, useState } from 'react';

/**
 * Marks a sticky bar with `data-scrolled` once the page has scrolled under it, so its CSS can draw the
 * hairline only then. Returns a callback ref. The attribute changes only when the state flips, and at
 * most once a frame, so scrolling stays cheap and nothing re-renders.
 */
export function useScrolledFlag<T extends HTMLElement>() {
  const [element, setElement] = useState<T | null>(null);
  useEffect(() => {
    if (!element) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const scrolled = window.scrollY > 2;
      if (element.hasAttribute('data-scrolled') !== scrolled) element.toggleAttribute('data-scrolled', scrolled);
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('scroll', onScroll); if (frame) cancelAnimationFrame(frame); };
  }, [element]);
  return setElement;
}
