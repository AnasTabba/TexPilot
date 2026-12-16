// Assisted 4-point scoring for one roll. Pure functions: no React, no storage, so they are easy to test.
//
// Sources (see /research/ideas.md, section 1):
// - Points by defect length, ASTM D5430 "4-point system": up to 3 in = 1, over 3 to 6 in = 2, over 6 to 9 in = 3,
//   over 9 in = 4. Cotton Incorporated, "Defect classifications"
//   https://www.cottoninc.com/wp-content/uploads/2017/11/defect-classifications.pdf
// - Holes and openings are scored by their size, not length: up to 1 in = 2 points, over 1 in = 4 points.
//   Eurofins, "7 things you need to know about fabric inspection"
//   https://eurofins.com/assurance/resources/articles/7-things-you-need-to-know-about-fabric-inspection
// - No linear yard carries more than 4 points (Cotton Inc., Eurofins as above).
// - Points per 100 square yards = total points × 3,600 ÷ (yards inspected × cuttable width in inches).
//   iFactory, "Fabric inspection 4-point system"
//   https://ifactoryapp.com/industries/textile-manufacturing/fabric-inspection-4-point-system-grading-standards
// - Points per 100 square metres = total points × 10,000 ÷ (metres inspected × cuttable width in cm). Eurofins, as above.
// - The standard sets no pass mark: the buyer does. So the grade bands below are a setting ("buyer's limit"), with
//   defaults inside the usual bands (premium 15–20, standard apparel 28–40; iFactory, as above).
//
// The fault model only boxes unusual areas; it does not name the fault or measure it. The project's QC rules
// (scanner/research/qc/sampling-sop.md) forbid automatic 4-point points without inspected area and a measured
// size, so every point here is confirmed by the inspector. The size from a box is labelled an estimate.

export const METRES_PER_YARD = 0.9144;
export const CM_PER_INCH = 2.54;

export type DefectType = 'hole' | 'stain' | 'thick_yarn' | 'slub' | 'broken_end' | 'other';
export const DEFECT_TYPES: DefectType[] = ['hole', 'stain', 'thick_yarn', 'slub', 'broken_end', 'other'];
export type Points = 1 | 2 | 3 | 4;

/** Points for a defect of this length (inches), by the 4-point table. A hole is scored by its size instead. */
export function pointsFor(lengthIn: number, type?: DefectType | null): Points {
  if (type === 'hole') return lengthIn <= 1 ? 2 : 4;
  if (lengthIn <= 3) return 1;
  if (lengthIn <= 6) return 2;
  if (lengthIn <= 9) return 3;
  return 4;
}

/** A box's longest side as a length in cm, from how much cloth the photo covers across (an estimate). */
export function boxLengthCm(box: [number, number, number, number], fieldWidthCm: number, photoRatio: number): number {
  const fieldHeightCm = fieldWidthCm / Math.max(0.1, photoRatio);
  return Math.max((box[2] - box[0]) * fieldWidthCm, (box[3] - box[1]) * fieldHeightCm);
}

export type ScoredDefect = { metre: number; points: number };

/** Total points with the 4-per-linear-yard cap. Yards are counted from the start of the roll. */
export function cappedPoints(defects: ScoredDefect[]): number {
  const byYard = new Map<number, number>();
  for (const d of defects) {
    const yard = Math.floor(Math.max(0, d.metre) / METRES_PER_YARD);
    byYard.set(yard, (byYard.get(yard) ?? 0) + d.points);
  }
  let total = 0;
  for (const p of byYard.values()) total += Math.min(4, p);
  return total;
}

/** Yards that hit the cap, so the screen can say why the total is lower than the sum. */
export function cappedYards(defects: ScoredDefect[]): number {
  const byYard = new Map<number, number>();
  for (const d of defects) {
    const yard = Math.floor(Math.max(0, d.metre) / METRES_PER_YARD);
    byYard.set(yard, (byYard.get(yard) ?? 0) + d.points);
  }
  return [...byYard.values()].filter(p => p > 4).length;
}

export function widthInches(width: number, unit: 'in' | 'cm'): number {
  return unit === 'in' ? width : width / CM_PER_INCH;
}

/** Points per 100 yd² (imperial) and per 100 m² (metric) for the inspected length. */
export function rollScore(points: number, inspectedM: number, width: number, unit: 'in' | 'cm') {
  const inches = widthInches(width, unit);
  const yards = inspectedM / METRES_PER_YARD;
  const cm = inches * CM_PER_INCH;
  const per100yd2 = yards > 0 && inches > 0 ? (points * 3600) / (yards * inches) : 0;
  const per100m2 = inspectedM > 0 && cm > 0 ? (points * 10000) / (inspectedM * cm) : 0;
  return { per100yd2, per100m2 };
}

/** The buyer's limit: the highest points/100 yd² each grade allows. Above C the roll is rejected. */
export type GradeLimits = { a: number; b: number; c: number };
export const DEFAULT_LIMITS: GradeLimits = { a: 20, b: 28, c: 40 };
export type Grade = 'A' | 'B' | 'C' | 'R';

export function gradeFor(per100yd2: number, limits: GradeLimits): Grade {
  if (per100yd2 <= limits.a) return 'A';
  if (per100yd2 <= limits.b) return 'B';
  if (per100yd2 <= limits.c) return 'C';
  return 'R';
}

export function validLimits(l: GradeLimits): boolean {
  return [l.a, l.b, l.c].every(n => Number.isFinite(n) && n > 0) && l.a < l.b && l.b < l.c;
}
