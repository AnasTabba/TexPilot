import type { CSSProperties } from 'react';
import type { Defect } from './roll-store';
import { ticks } from './roll-report-pdf';
import { fmtM, TYPE_EN, TYPE_UR } from './roll-summary';

type T = (en: string, ur?: string) => string;

/** The roll laid out as one long strip from 0 to its length: a peach dot per confirmed defect, sized by points.
 * Close dots step up into a second or third lane so each stays tappable. Metres always read left to right. */
export default function RollMap({ t, lengthM, defects, active, onActive, photoMetres = [] }: {
  t: T;
  lengthM: number;
  defects: Defect[];
  active: string | null;
  onActive: (id: string | null) => void;
  /** Where photos were taken, drawn as small ticks under the strip. */
  photoMetres?: number[];
}) {
  const at = (m: number) => `${(Math.min(Math.max(m, 0), lengthM) / Math.max(1, lengthM)) * 100}%`;
  const sorted = [...defects].sort((a, b) => a.metre - b.metre);
  const lanes: number[] = [];
  const lastIn: number[] = [-Infinity, -Infinity, -Infinity];
  for (const d of sorted) {
    const p = d.metre / Math.max(1, lengthM);
    let lane = lastIn.findIndex(x => p - x > 0.045);
    if (lane < 0) lane = lastIn.indexOf(Math.min(...lastIn));
    lastIn[lane] = p;
    lanes.push(lane);
  }
  const typeName = (d: Defect) => d.type ? t(TYPE_EN[d.type], TYPE_UR[d.type]) : t('Unnamed', 'بے نام');
  return (
    <div className="rl-map" dir="ltr">
      <div className="rl-map-track" style={{ height: 40 + 22 * Math.max(0, ...lanes) }} role="group" aria-label={t(`Defect map, 0 to ${fmtM(lengthM)} metres`, `خرابیوں کا نقشہ، 0 سے ${fmtM(lengthM)} میٹر`)}>
        <span className="rl-map-bar" aria-hidden="true" />
        {photoMetres.map((m, i) => <span key={i} className="rl-map-photo" style={{ left: at(m) }} aria-hidden="true" />)}
        {sorted.map((d, i) => (
          <button key={d.id} type="button" className="rl-map-dot" data-points={d.points ?? 1} data-lane={lanes[i]}
            aria-pressed={active === d.id} style={{ left: at(d.metre) } as CSSProperties}
            aria-label={t(`${typeName(d)} at ${fmtM(d.metre)} m, ${d.points} points`, `${typeName(d)}، ${fmtM(d.metre)} میٹر پر، ${d.points} پوائنٹس`)}
            onClick={() => onActive(active === d.id ? null : d.id)}>
            <i aria-hidden="true" />
          </button>
        ))}
      </div>
      <div className="rl-map-ticks" aria-hidden="true">
        {ticks(lengthM).map(m => <span key={m} style={{ left: at(m) }}>{fmtM(m)} m</span>)}
      </div>
    </div>
  );
}
