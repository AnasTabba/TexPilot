import type { CSSProperties } from 'react';
import type { Defect } from './roll-store';
import { ticks } from './roll-report-pdf';
import { fmtM, TYPE_EN, TYPE_UR } from './roll-summary';

type T = (en: string, ur?: string) => string;

/** One dot on the strip. points (1 to 4) sets its size; pointsText is what the screen reader says ("1–2"). */
export type MapItem = { id: string; metre: number; points: number; pointsText: string; name: string };

export function defectItems(defects: Defect[], t: T): MapItem[] {
  return defects.map(d => ({
    id: d.id, metre: d.metre, points: d.points ?? 1, pointsText: String(d.points ?? 1),
    name: d.type ? t(TYPE_EN[d.type], TYPE_UR[d.type]) : t('Unnamed', 'بے نام'),
  }));
}

/** The PDF's ticks, less one that would sit on top of the roll's end label on a phone-wide strip ("100 m 120 m"). */
function shownTicks(lengthM: number) {
  const all = ticks(lengthM);
  if (all.length < 3) return all;
  const end = all[all.length - 1], before = all[all.length - 2];
  return (end - before) / Math.max(1, lengthM) < 0.18 ? [...all.slice(0, -2), end] : all;
}

/** The roll laid out as one long strip from 0 to its length: a peach dot per defect, sized by points.
 * Close dots step up into a second or third lane so each stays tappable. Metres always read left to right.
 * A finding can light up the defects it explains (highlight), with a bracket over their stretch. */
export default function RollMap({ t, lengthM, items, active, onActive, photoMetres = [], highlight, highlightLabel }: {
  t: T;
  lengthM: number;
  items: MapItem[];
  active: string | null;
  onActive: (id: string | null) => void;
  /** Where photos were taken, drawn as small ticks under the strip. */
  photoMetres?: number[];
  highlight?: string[] | null;
  highlightLabel?: string;
}) {
  const at = (m: number) => `${(Math.min(Math.max(m, 0), lengthM) / Math.max(1, lengthM)) * 100}%`;
  const sorted = [...items].sort((a, b) => a.metre - b.metre);
  const lanes: number[] = [];
  const lastIn: number[] = [-Infinity, -Infinity, -Infinity];
  for (const d of sorted) {
    const p = d.metre / Math.max(1, lengthM);
    let lane = lastIn.findIndex(x => p - x > 0.045);
    if (lane < 0) lane = lastIn.indexOf(Math.min(...lastIn));
    lastIn[lane] = p;
    lanes.push(lane);
  }
  const lit = highlight?.length ? new Set(highlight) : null;
  const litMetres = lit ? sorted.filter(d => lit.has(d.id)).map(d => d.metre) : [];
  const from = litMetres.length ? Math.min(...litMetres) : 0, to = litMetres.length ? Math.max(...litMetres) : 0;
  return (
    <div className="rl-map" dir="ltr" data-lit={lit ? true : undefined}>
      <div className="rl-map-track" style={{ height: 40 + 22 * Math.max(0, ...lanes) }} role="group" aria-label={t(`Defect map, 0 to ${fmtM(lengthM)} metres`, `خرابیوں کا نقشہ، 0 سے ${fmtM(lengthM)} میٹر`)}>
        <span className="rl-map-bar" aria-hidden="true" />
        {litMetres.length > 0 && (
          <span className="rl-map-span" aria-hidden="true" style={{ left: `calc(${at(from)} - 12px)`, width: `calc(${at(to)} - ${at(from)} + 24px)` }} />
        )}
        {photoMetres.map((m, i) => <span key={i} className="rl-map-photo" style={{ left: at(m) }} aria-hidden="true" />)}
        {sorted.map((d, i) => (
          <button key={d.id} type="button" className="rl-map-dot" data-points={Math.min(4, Math.max(1, d.points))} data-lane={lanes[i]}
            data-lit={lit?.has(d.id) || undefined}
            aria-pressed={active === d.id} style={{ left: at(d.metre) } as CSSProperties}
            aria-label={t(`${d.name} at ${fmtM(d.metre)} m, ${d.pointsText} points`, `${d.name}، ${fmtM(d.metre)} میٹر پر، ${d.pointsText} پوائنٹس`)}
            onClick={() => onActive(active === d.id ? null : d.id)}>
            <i aria-hidden="true" />
          </button>
        ))}
      </div>
      <div className="rl-map-ticks" aria-hidden="true">
        {shownTicks(lengthM).map(m => <span key={m} style={{ left: at(m) }}>{fmtM(m)} m</span>)}
      </div>
      {lit && highlightLabel && <p className="rl-map-lit" role="status">{highlightLabel}</p>}
    </div>
  );
}
