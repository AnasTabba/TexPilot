import { cappedPoints, cappedYards, gradeFor, rollScore, type DefectType, type Grade } from './roll-score.ts';
import type { Defect, Roll } from './roll-store';

export type RollSummary = {
  confirmed: Defect[];
  open: Defect[];
  rawPoints: number;
  points: number;
  cappedYards: number;
  inspectedM: number;
  per100yd2: number;
  per100m2: number;
  grade: Grade;
};

/** Everything the screen and the report show, from the confirmed defects only. Open marks do not count yet. */
export function summarize(roll: Roll): RollSummary {
  const confirmed = roll.defects.filter(d => d.status === 'confirmed' && d.points).sort((a, b) => a.metre - b.metre);
  const open = roll.defects.filter(d => d.status === 'open');
  const scored = confirmed.map(d => ({ metre: d.metre, points: d.points ?? 0 }));
  const points = cappedPoints(scored);
  // Until the roll is finished, the score is taken over the whole roll length: points only add up as faults are
  // found, so the grade can only fall as the inspector goes, never jump about on a short stretch.
  const inspectedM = roll.inspectedM ?? roll.lengthM;
  const { per100yd2, per100m2 } = rollScore(points, inspectedM, roll.width, roll.widthUnit);
  return {
    confirmed, open, points, inspectedM, per100yd2, per100m2,
    rawPoints: scored.reduce((s, d) => s + d.points, 0),
    cappedYards: cappedYards(scored),
    grade: gradeFor(per100yd2, roll.limits),
  };
}

export const TYPE_EN: Record<DefectType, string> = {
  hole: 'Hole', stain: 'Stain', thick_yarn: 'Thick yarn', slub: 'Slub', broken_end: 'Broken end', other: 'Other',
};
export const TYPE_UR: Record<DefectType, string> = {
  hole: 'سوراخ', stain: 'داغ', thick_yarn: 'موٹا دھاگا', slub: 'سلب', broken_end: 'ٹوٹا دھاگا', other: 'دیگر',
};
export const GRADE_EN: Record<Grade, string> = { A: 'A', B: 'B', C: 'C', R: 'Reject' };

/** "12.4": one decimal, dot separator (numbers stay Latin in both languages, like the rest of the scanner). */
export const fmt = (n: number, digits = 1) => new Intl.NumberFormat('en', { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(n);
export const fmtM = (n: number) => new Intl.NumberFormat('en', { maximumFractionDigits: 1 }).format(n);

export const karachiDateTime = (time: number) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }).format(time);
