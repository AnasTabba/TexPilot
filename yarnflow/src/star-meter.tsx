import { Star } from 'lucide-react';

/** Stars filled to the nearest half (3.5 of 5), one label for screen readers. Its own file, so a screen that shows a
 * rating (a buyer's, BuyerRating.tsx) does not download the whole Procurement screen with it (26 Dec). */
export function StarMeter({ value, label }: { value: number; label: string }) {
  const half = Math.round(value * 2) / 2;
  return <span className="erp-stars" role="img" aria-label={label}>{[0, 1, 2, 3, 4].map(i => <span className="erp-star" key={i} aria-hidden="true"><Star size={18} /><span className="erp-star-fill" style={{ width: `${Math.min(1, Math.max(0, half - i)) * 100}%` }}><Star size={18} /></span></span>)}</span>;
}
