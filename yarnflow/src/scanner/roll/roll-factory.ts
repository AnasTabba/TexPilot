// Rolls saved to the factory (GET /api/rolls), merged with the rolls on this phone for the batch page and Home.
// The phone's own copy of a roll always wins (it may hold a newer, not yet saved version); a roll only the factory has
// (another phone's, or one deleted from this phone) is added. When the factory cannot answer (no signal, signed out,
// or a database without the roll table yet: 503 ROLLS_NOT_READY), the pages show this phone's rolls as before.
// No browser APIs beyond fetch here, so the merge rules are unit tested (tests/roll-sync.test.ts).
import type { Grade } from './roll-score.ts';
import type { LotRoll } from './roll-lot.ts';
import type { RollTally } from './roll-tally.ts';
import type { Defect, Roll, Stop } from './roll-store.ts';
import { parseRollReport } from '../scanner-client.ts';

/** One saved roll as the factory lists it (server/rolls.mjs, item). */
export type FactoryRoll = {
  id: string; rollId: string; lotId: string | null; lotCode: string; rollNo: string; fabric: string;
  lengthM: number; inspectedM: number | null; per100m2: number | null; per100yd2: number | null; grade: Grade | null;
  defects: number; flaggedM: number; inspector: string; finishedAt: number; savedAt: number;
  supersedes: string | null; supersededBy: string | null;
};

/** The factory's list, or null when it cannot answer now (the caller shows this phone's rolls only). */
export async function readFactoryRolls(query: string): Promise<FactoryRoll[] | null> {
  try {
    const response = await fetch(`/api/rolls${query}`, { credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!response.ok) return null;
    const data = await response.json() as { rolls?: FactoryRoll[] };
    return Array.isArray(data.rolls) ? data.rolls : null;
  } catch { return null; }
}

/** The batch page's list: this phone's rolls, plus the factory's rolls this phone does not have. Newest first. */
export function mergeLotRolls(local: LotRoll[], factory: FactoryRoll[] | null): LotRoll[] {
  const mine = new Set(local.map(r => r.id));
  const theirs: LotRoll[] = (factory ?? []).filter(r => !mine.has(r.rollId)).map(r => ({
    id: r.rollId, rollNo: r.rollNo, fabric: r.fabric, lengthM: r.lengthM, grade: r.grade ?? 'R', per100yd2: r.per100yd2 ?? 0,
    status: 'done', sample: false, updatedAt: r.finishedAt, fromFactory: true,
  }));
  return [...local, ...theirs].sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Home's tally: this phone's tally, plus each roll only the factory has (its inspected metres, faults, flagged metres). */
export function mergeTally(local: RollTally, localRolls: Roll[], factory: FactoryRoll[] | null): RollTally {
  const mine = new Set(localRolls.map(r => r.id));
  const theirs = (factory ?? []).filter(r => !mine.has(r.rollId));
  return {
    rolls: local.rolls + theirs.length,
    metres: local.metres + theirs.reduce((s, r) => s + (r.inspectedM ?? r.lengthM), 0),
    faults: local.faults + theirs.reduce((s, r) => s + r.defects, 0),
    flaggedM: local.flaggedM + theirs.reduce((s, r) => s + r.flaggedM, 0),
  };
}

/** A saved roll for the report on a device that does not have it: the factory's body, its photos read into data URLs
 * (so the crops and the PDF work as on the phone that made it). Null when the factory cannot show it. */
export async function readFactoryRoll(id: string): Promise<Roll | null> {
  try {
    const response = await fetch(`/api/rolls/${encodeURIComponent(id)}`, { credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000) });
    if (!response.ok) return null;
    const data = await response.json() as { body?: unknown };
    const body = cleanFactoryBody(data.body, id);
    if (!body) return null;
    const stops = await Promise.all(body.stops.map(async stop => ({ ...stop, photo: stop.photo ? await asDataUrl(stop.photo) : '' })));
    return { ...body, stops };
  } catch { return null; }
}

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown, min = -Infinity, max = Infinity): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const str = (v: unknown, max = 200): v is string => typeof v === 'string' && v.length <= max;
const pick = <T extends string>(v: Record<string, unknown>, keys: readonly T[]) => Object.fromEntries(keys.filter(k => v[k] !== undefined).map(k => [k, v[k]]));
const ROLL_KEYS = ['id', 'rollNo', 'fabric', 'lengthM', 'width', 'widthUnit', 'fieldCm', 'limits', 'inspectedM', 'status', 'inspector', 'createdAt', 'updatedAt',
  'finishedAt', 'scale', 'machines', 'faultFabric'] as const;
const STOP_KEYS = ['id', 'metre', 'photo', 'ratio', 'regions', 'scanId', 'at', 'modelVersion', 'frameMm', 'relUncertainty', 'scaleSource', 'faultChecked', 'reference'] as const;
const DEFECT_KEYS = ['id', 'stopId', 'region', 'metre', 'type', 'points', 'suggested', 'sizeCm', 'source', 'status'] as const;

/** A roll body from the factory, in the shape the report draws, or null. The factory checks what it stores
 * (server/rolls.mjs); this is the second check, on the device that draws it: parts of the wrong kind are left out, a
 * server grade that does not read as one is dropped, and a body for another roll than the one asked for is refused. */
export function cleanFactoryBody(value: unknown, id: string): Roll | null {
  if (!record(value) || value.id !== id || !str(value.rollNo, 80) || !num(value.lengthM, 0) || !num(value.width, 0) || !['in', 'cm'].includes(String(value.widthUnit))
    || !record(value.limits) || !num(value.limits.a, 0) || !num(value.limits.b, 0) || !num(value.limits.c, 0) || !num(value.finishedAt, 0)
    || !(value.inspectedM === null || num(value.inspectedM, 0)) || !Array.isArray(value.stops) || !Array.isArray(value.defects)) return null;
  const stops = value.stops.filter((s): s is Record<string, unknown> => record(s) && str(s.id, 64) && num(s.metre, 0))
    .map(s => ({ ...pick(s, STOP_KEYS), photo: str(s.photo, 300) ? s.photo : '', ratio: num(s.ratio, 0.01, 100) ? s.ratio : 1,
      regions: Array.isArray(s.regions) ? s.regions.filter(r => record(r) && Array.isArray(r.box) && r.box.length === 4 && r.box.every(n => num(n)) && num(r.score)) : [] }) as Stop);
  const defects = value.defects.filter((d): d is Record<string, unknown> => record(d) && str(d.id, 64) && num(d.metre, 0)
    && ['open', 'confirmed', 'dismissed'].includes(String(d.status)) && (d.points == null || [1, 2, 3, 4].includes(d.points as number)))
    .map(d => pick(d, DEFECT_KEYS) as Defect);
  const roll = { ...pick(value, ROLL_KEYS), sample: false, status: 'done', fabric: str(value.fabric, 120) ? value.fabric : '', inspector: str(value.inspector, 80) ? value.inspector : '',
    stops, defects } as unknown as Roll;
  const lot = value.lot;
  if (record(lot) && str(lot.code, 80) && lot.code.trim()) roll.lot = { id: str(lot.id, 64) ? lot.id : null, code: lot.code };
  const graded = value.graded;
  if (record(graded) && str(graded.key, 4000) && num(graded.at)) {
    try { roll.graded = { key: graded.key, at: graded.at, report: parseRollReport(graded.report) }; } catch { /* not a grade: left out */ }
  }
  return roll;
}
async function asDataUrl(url: string): Promise<string> {
  if (!url.startsWith('/api/rolls/')) return '';
  try {
    const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', redirect: 'error' });
    if (!response.ok) return '';
    const bytes = new Uint8Array(await response.arrayBuffer());
    let text = '';
    for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return `data:image/jpeg;base64,${btoa(text)}`;
  } catch { return ''; }
}
