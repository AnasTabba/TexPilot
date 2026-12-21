// TexPilot's server grade for a roll (POST /api/v1/roll/grade): the request built from the photos on this phone,
// the coverage of the roll, and plain words for the verdict and the machine findings. The on-phone count in
// roll-summary.ts stays the offline fallback; nothing here changes it.
import { useEffect, useMemo, useState } from 'react';
import {
  gradeRoll, normalizeEndpoint, ScanError,
  type FindingKind, type RollFinding, type RollFrameWire, type RollGradeRequest, type RollReportWire, type RollVerdict,
} from '../scanner-client';
import { CM_PER_INCH, gradeFor, type Grade, type GradeLimits } from './roll-score';
import type { Roll, ServerGrade, Stop } from './roll-store';
import { withGrade, type SaveRoll } from './roll-keeper.ts';
import { fmtM } from './roll-summary';

type T = (en: string, ur?: string) => string;

export function scannerEndpoint() {
  try { return localStorage.getItem('yf-scanner-endpoint') || import.meta.env.VITE_SCANNER_API_URL || location.origin; }
  catch { return import.meta.env.VITE_SCANNER_API_URL || location.origin; }
}

/** Run a call against the saved scanner address, then this page's own server if the saved one went stale. */
export async function withScanner<R>(call: (endpoint: string) => Promise<R>): Promise<R> {
  const endpoint = normalizeEndpoint(scannerEndpoint(), location.protocol === 'https:');
  try {
    return await call(endpoint);
  } catch (e) {
    if (e instanceof ScanError && e.code === 'unreachable' && endpoint !== location.origin) return call(location.origin);
    throw e;
  }
}

/** Hand-held photos are placed by the metre counter, so TexPilot allows this much error (mm, 1 sigma). */
export const HAND_HELD_MM = 20;
/** How sure the "one photo covers N cm" estimate is. */
const ESTIMATE_UNCERTAINTY = 0.15;

export const widthMm = (roll: Pick<Roll, 'width' | 'widthUnit'>) => roll.widthUnit === 'in' ? roll.width * CM_PER_INCH * 10 : roll.width * 10;

/** What one photo covers on the cloth: (across, along) in mm, how sure, and from what. */
export function frameOf(roll: Roll, stop: Stop): { mm: [number, number]; rel: number; source: 'card' | 'weave' | 'declared' } {
  if (stop.frameMm) return { mm: stop.frameMm, rel: stop.relUncertainty ?? 0.03, source: stop.scaleSource ?? 'weave' };
  if (roll.scale?.mode === 'card') {
    let [w, h] = roll.scale.frameMm;
    // The card was photographed once; a later photo held the other way round covers the same area turned.
    if ((w >= h) !== (stop.ratio >= 1)) [w, h] = [h, w];
    return { mm: [w, h], rel: roll.scale.relUncertainty, source: 'card' };
  }
  const across = roll.fieldCm * 10;
  return { mm: [across, across / Math.max(0.1, stop.ratio)], rel: ESTIMATE_UNCERTAINTY, source: 'declared' };
}

/** The photo's stretch along the roll, in mm. The metre on the counter is taken as the photo's middle. */
export function stretchOf(roll: Roll, stop: Stop): [number, number] {
  const along = frameOf(roll, stop).mm[1];
  const start = Math.max(0, stop.metre * 1000 - along / 2);
  return [start, start + along];
}

const WIRE_TYPE: Record<string, string> = { hole: 'hole', stain: 'stain', thick_yarn: 'thick_yarn', slub: 'slub', broken_end: 'broken_end', other: 'other' };

/** The request for POST /api/v1/roll/grade, from the photos on this phone. Marks the inspector called
 * "not a fault" are left out; a type the inspector picked goes with its mark (holes score by size). */
export function buildGradeRequest(roll: Roll): RollGradeRequest | null {
  if (roll.sample || !roll.stops.length) return null;
  const frames: RollFrameWire[] = roll.stops.map(stop => {
    const frame = frameOf(roll, stop);
    const [start] = stretchOf(roll, stop);
    const regions = stop.regions.flatMap((r, i) => {
      const mark = roll.defects.find(d => d.stopId === stop.id && d.region === i);
      if (mark?.status === 'dismissed') return [];
      const type = mark?.status === 'confirmed' && mark.type ? WIRE_TYPE[mark.type] : null;
      return [{ box: r.box, score: r.score, type }];
    });
    return {
      frame_id: stop.id,
      start_mm: Math.round(start * 10) / 10,
      x_offset_mm: 0,
      position_uncertainty_mm: HAND_HELD_MM,
      scale: { frame_mm: [Math.round(frame.mm[0] * 10) / 10, Math.round(frame.mm[1] * 10) / 10], rel_uncertainty: frame.rel, source: frame.source },
      along_axis: 'y',
      regions,
      fault_checked: stop.faultChecked ?? true,
      reference: stop.reference ?? null,
      capture_ok: true,
    };
  });
  return {
    roll_id: roll.rollNo,
    width_mm: Math.round(widthMm(roll) * 10) / 10,
    length_mm: roll.lengthM * 1000,
    construction: 'woven',
    units: 'imperial',
    acceptance_points: roll.limits.c,
    machines: (roll.machines ?? []).map(m => ({ name: m.name, circumference_mm: m.circumferenceMm })),
    frames,
  };
}

/** A short fingerprint of a request, so a grade is reused until the photos or marks change. */
export function gradeKey(request: RollGradeRequest): string {
  const text = JSON.stringify(request);
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return `${text.length.toString(36)}-${(h >>> 0).toString(36)}`;
}

export type GradeState = 'idle' | 'grading' | 'offline';

/** TexPilot's grade for this roll, asked again (after a short pause) whenever the photos or marks change.
 * The answer is saved with the roll, so it survives a reload and no signal. */
/** `enabled` false (a roll shown read-only from the factory) never asks TexPilot again; it shows the stored grade. */
export function useServerGrade(roll: Roll, save: SaveRoll, enabled = true) {
  const request = useMemo(() => buildGradeRequest(roll), [roll]);
  const key = useMemo(() => request ? gradeKey(request) : null, [request]);
  const [state, setState] = useState<GradeState>('idle');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled || roll.sample || !request || !key || roll.graded?.key === key) { setState('idle'); return; }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setState('grading');
      try {
        const report = await withScanner(endpoint => gradeRoll(endpoint, request, controller.signal));
        if (controller.signal.aborted) return;
        // Onto the latest roll: a photo or mark saved while the answer was on its way stays (and asks again).
        save(withGrade({ key, report, at: Date.now() }));
        setState('idle');
      } catch {
        if (!controller.signal.aborted) setState('offline');
      }
    }, 450);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [key, attempt]); // eslint-disable-line react-hooks/exhaustive-deps
  const current: ServerGrade | null = roll.graded && (roll.sample || (key && roll.graded.key === key)) ? roll.graded : null;
  return { current, state: current ? 'idle' as GradeState : state, retry: () => setAttempt(a => a + 1) };
}

/** A stretch of the roll in metres. */
export type Stretch = { start: number; end: number };
export type FrameMark = Stretch & { id: string; state: 'ok' | 'partial' | 'reshoot' };
export type Coverage = {
  lengthM: number;
  frames: FrameMark[];
  gaps: Stretch[];
  /** Share of the roll photographed edge to edge, 0 to 1. */
  share: number;
  /** The photos cover less than the full width (estimate or card): TexPilot cannot count them as inspected. */
  narrow: { acrossCm: number; widthCm: number } | null;
  fromServer: boolean;
};

function union(stretches: Stretch[]): Stretch[] {
  const out: Stretch[] = [];
  for (const s of [...stretches].sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && s.start <= last.end + 1e-6) last.end = Math.max(last.end, s.end);
    else out.push({ ...s });
  }
  return out;
}

/** Which stretches of the roll have been photographed, where the gaps are, and which photos to take again.
 * TexPilot's own gaps once it has graded; until then (or with no signal) the same rule worked out here. */
export function coverageOf(roll: Roll, grade: ServerGrade | null): Coverage {
  const lengthM = roll.lengthM;
  const width = widthMm(roll);
  const reshoot = new Set(grade?.report.frames_not_inspected ?? []);
  let frames: FrameMark[];
  let narrow: Coverage['narrow'] = null;
  if (grade?.sampleFrames) {
    frames = grade.sampleFrames.map(([id, a, b, ok]) => ({ id, start: a / 1000, end: b / 1000, state: ok && !reshoot.has(id) ? 'ok' : 'reshoot' }));
  } else {
    frames = roll.stops.map(stop => {
      const [a, b] = stretchOf(roll, stop);
      const across = frameOf(roll, stop).mm[0];
      const full = across >= width * 0.98;
      if (!full && (!narrow || across < narrow.acrossCm * 10)) narrow = { acrossCm: across / 10, widthCm: width / 10 };
      const state: FrameMark['state'] = reshoot.has(stop.id) || stop.faultChecked === false ? 'reshoot' : full ? 'ok' : 'partial';
      return { id: stop.id, start: a / 1000, end: Math.min(lengthM, b / 1000), state };
    });
  }
  // A photo to take again stops asking once a later, usable photo covers its stretch.
  frames = frames.filter(f => f.state !== 'reshoot' || !frames.some(o => o !== f && o.state === 'ok' && o.start <= f.start + 0.05 && o.end >= f.end - 0.05));
  if (grade) {
    const gaps = grade.report.gaps.map(g => ({ start: g.start_mm / 1000, end: Math.min(lengthM, g.end_mm / 1000) })).filter(g => g.end > g.start);
    return { lengthM, frames, gaps, share: grade.report.grade.coverage, narrow, fromServer: true };
  }
  const covered = union(frames.filter(f => f.state === 'ok').map(f => ({ start: Math.max(0, f.start), end: Math.min(lengthM, f.end) })));
  const gaps: Stretch[] = [];
  let at = 0;
  for (const c of covered) { if (c.start > at + 0.01) gaps.push({ start: at, end: c.start }); at = Math.max(at, c.end); }
  if (at < lengthM - 0.01) gaps.push({ start: at, end: lengthM });
  const share = covered.reduce((s, c) => s + (c.end - c.start), 0) / Math.max(0.001, lengthM);
  return { lengthM, frames, gaps, share: Math.min(1, share), narrow, fromServer: false };
}

// ---------- Words ----------

export function verdictWord(v: RollVerdict, t: T) {
  return v === 'PASS' ? t('Pass', 'پاس') : v === 'FAIL' ? t('Fail', 'فیل') : v === 'BORDERLINE' ? t('Borderline', 'حد پر') : t('Not graded yet', 'ابھی گریڈ نہیں');
}
export const verdictEn: Record<RollVerdict, string> = { PASS: 'Pass', FAIL: 'Fail', BORDERLINE: 'Borderline', INSUFFICIENT_COVERAGE: 'Not graded' };

/** "18–22" or "20" when both ends agree. Numbers stay Latin, like the rest of the scanner. */
export function span([lo, hi]: [number, number], digits = 0): string {
  const f = (n: number) => digits ? new Intl.NumberFormat('en', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n) : String(Math.round(n));
  return f(lo) === f(hi) ? f(lo) : `${f(lo)}–${f(hi)}`;
}
export const pct = (share: number) => `${Math.floor(share * 1000) / 10}%`.replace('.0%', '%');

/** The buyer's letter for both ends of TexPilot's points per 100 yd²: one letter, or two where the interval
 * crosses a band edge. */
export function lettersFor(per100: [number, number], limits: GradeLimits): [Grade, Grade] {
  return [gradeFor(per100[0], limits), gradeFor(per100[1], limits)];
}

const MACHINE_KINDS: FindingKind[] = ['repeating', 'lengthwise_line', 'widthwise_mark', 'selvedge', 'cluster'];
export const machineFindings = (report: RollReportWire) => report.findings.filter(f => MACHINE_KINDS.includes(f.kind));
export const scatteredCount = (report: RollReportWire) => report.findings.filter(f => f.kind === 'scattered').reduce((n, f) => n + f.defect_ids.length, 0);

/** A finding in plain words, both languages: a title, the evidence, and what to look at on the machine. */
export function findingText(f: RollFinding, t: T, report?: RollReportWire): { title: string; detail: string; cause: string } {
  const n = f.defect_ids.length;
  const cm = f.position_mm != null ? fmtM(f.position_mm / 10) : '';
  const firstAt = () => {
    const ys = (report?.defects ?? []).filter(d => f.defect_ids.includes(d.defect_id)).map(d => d.box_mm[1] / 1000);
    return ys.length ? fmtM(Math.min(...ys)) : f.position_mm != null ? fmtM(f.position_mm / 1000) : '';
  };
  switch (f.kind) {
    case 'repeating': {
      const period = Math.round(f.period_mm ?? 0);
      const dia = Math.round(f.roller_diameter_mm ?? period / Math.PI);
      return {
        title: f.machine ? t(`${f.machine} likely`, `غالباً ${f.machine}`) : t(`A roller about ${dia} mm across`, `تقریباً ${dia} ملی میٹر قطر کا رولر`),
        detail: t(`Repeats every ${period} mm, ${n} faults, ${cm} cm from the left edge`, `ہر ${period} ملی میٹر پر دہرایا، ${n} خرابیاں، بائیں کنارے سے ${cm} سینٹی میٹر`),
        cause: t('A roller marks the cloth once every turn. Check it for damage, a stuck deposit or fibre wound on it.', 'رولر ہر چکر پر کپڑے پر نشان لگاتا ہے۔ اس پر نقص، جمی ہوئی میل یا لپٹا ہوا ریشہ دیکھیں۔'),
      };
    }
    case 'lengthwise_line':
      return {
        title: t('A line along the roll', 'رول کی لمبائی میں لکیر'),
        detail: t(`${cm} cm from the left edge, ${n} ${n === 1 ? 'fault' : 'faults'}`, `بائیں کنارے سے ${cm} سینٹی میٹر، ${n} خرابیاں`),
        cause: t('A warp end: broken, too tight or drawn in wrong, or a reed mark.', 'تانے کا دھاگا: ٹوٹا، زیادہ کسا یا غلط ڈالا ہوا، یا ریڈ کا نشان۔'),
      };
    case 'widthwise_mark':
      return {
        title: t('A mark across the width', 'چوڑائی میں نشان'),
        detail: t(`At ${firstAt()} m`, `${firstAt()} میٹر پر`),
        cause: t('The loom stopped or restarted here: a weft bar or a start-up mark.', 'یہاں لوم رکا یا دوبارہ چلا: بانے کی پٹی یا شروع کا نشان۔'),
      };
    case 'selvedge':
      return {
        title: t('Faults crowd the edges', 'خرابیاں کناروں پر زیادہ'),
        detail: t(`${n} faults near a selvedge`, `${n} خرابیاں کنارے کے قریب`),
        cause: t('Edge tension, temple marks, or edges curling in finishing.', 'کنارے کا تناؤ، ٹیمپل کے نشان، یا فنشنگ میں کنارے مڑنا۔'),
      };
    case 'cluster':
      return {
        title: t('A burst of faults', 'خرابیوں کا جھرمٹ'),
        detail: t(`${n} faults within one metre from ${firstAt()} m`, `${firstAt()} میٹر سے ایک میٹر میں ${n} خرابیاں`),
        cause: t('Something happened at this length: a stop, dirt or a handling mark. Check the machine log for this point.', 'اس لمبائی پر کچھ ہوا: رکاوٹ، میل یا ہاتھ کا نشان۔ اس جگہ کا مشین لاگ دیکھیں۔'),
      };
    default:
      return {
        title: t('No machine pattern', 'مشین کا کوئی پیٹرن نہیں'),
        detail: t(`${n} faults`, `${n} خرابیاں`),
        cause: t('Yarn faults (slubs, knots, thick places) or dirt.', 'دھاگے کی خرابیاں (سلب، گانٹھ، موٹی جگہ) یا میل۔'),
      };
  }
}

/** The finding as one English line for the PDF and the share text. */
export function findingLine(f: RollFinding, report: RollReportWire): string {
  const en: T = en => en;
  const { title, detail } = findingText(f, en, report);
  return `${title}: ${detail.replace(/ · /g, ', ').toLowerCase().replace(/^./, c => c)}`;
}

/** The saved TexPilot grade if it still matches the roll's photos and marks (the sample's always does). */
export function currentGrade(roll: Roll): ServerGrade | null {
  if (!roll.graded) return null;
  if (roll.sample) return roll.graded;
  const request = buildGradeRequest(roll);
  return request && gradeKey(request) === roll.graded.key ? roll.graded : null;
}
