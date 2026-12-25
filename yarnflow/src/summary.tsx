import type { ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';
import { keepCodes } from './shared/codes';
import { isolate } from './shared/bidi';
import { dateFormat } from './shared/intl.ts';
// Summary's look lives in sales-day.css; this keeps that CSS where `import … from './sales-day'` always put it
// (vite-screen-styles.ts), so the screens that only show a Summary need not download the sales manager's day (26 Dec).
import './sales-day?styles';

/** The last look before something final: what will be saved, in big figures, and one plain line on what happens next. */
export function Summary({ title, rows, note, label }: { title: string; rows: [ReactNode, ReactNode, ReactNode?, 'bad'?][]; note?: ReactNode; label?: string }) {
  return <section className="id-summary sd-summary" aria-label={label ?? title}>
    <h3>{title}</h3>
    <dl>{rows.map(([dt, dd, small, tone], index) => <div key={index}><dt>{dt}</dt><dd><bdi>{keepCodes(dd)}</bdi>{small && <small className={tone ? 'sd-bad' : undefined}>{tone && <TriangleAlert size={16} aria-hidden="true" />}{keepCodes(small)}</small>}</dd></div>)}</dl>
    {note && <p>{keepCodes(note)}</p>}
  </section>;
}

/** "21 Jan 2027" / "21 جنوری 2027", kept in one piece inside an Urdu line. */
export const dateWords = (time: number, language: 'en' | 'ur') => {
  const text = dateFormat(language === 'ur' ? 'ur-PK-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Karachi' }).format(time);
  return language === 'ur' ? isolate(text) : text;
};
