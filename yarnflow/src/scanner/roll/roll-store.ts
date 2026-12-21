// Roll sessions kept on this phone: IndexedDB first (room for the photo thumbnails), localStorage as a fallback.
// Nothing here goes to the server, so a roll works offline and survives a reload.
import type { RollReportWire } from '../scanner-client';
import { cleanFabric } from '../fault-fabric.ts';
import { DEFAULT_LIMITS, type DefectType, type GradeLimits, type Points } from './roll-score.ts';

export type Box = [number, number, number, number];
export type Stop = {
  id: string;
  metre: number;
  /** A small JPEG data URL of the photo, so the roll and its report work offline. */
  photo: string;
  /** Photo width / height. */
  ratio: number;
  regions: { box: Box; score: number }[];
  scanId: string;
  at: number;
  modelVersion?: string;
  /** What the photo covers on the cloth, in mm (across, along), when the scale came from the card or the weave.
   * Absent: the roll's own scale applies (the card's calibration, or the "one photo covers" estimate). */
  frameMm?: [number, number];
  /** How sure that scale is, as a share (1 sigma-ish), and where it came from. */
  relUncertainty?: number;
  scaleSource?: 'card' | 'weave' | 'declared';
  /** False when the scan's fault check did not run: TexPilot counts that stretch as not inspected. */
  faultChecked?: boolean;
  reference?: 'trained' | 'self_relative' | null;
};

/** How photos get their size on the cloth: the printed card, the spec sheet's thread counts, or an estimate. */
export type RollScale =
  | { mode: 'card'; frameMm: [number, number]; relUncertainty: number; calibratedAt: number }
  /** approxWidthMm: how wide one photo is on the cloth, roughly. The scanner needs it to tell threads from a beat pattern. */
  | { mode: 'weave'; endsPerInch?: number; picksPerInch?: number; approxWidthMm?: number }
  | { mode: 'estimate' };

/** A roller, cylinder or drum whose circumference the factory knows, so a repeating fault can be named. */
export type Machine = { name: string; circumferenceMm: number };

/** TexPilot's last grade of this roll and the request it answered (by key), so a reload or no signal keeps it. */
export type ServerGrade = {
  key: string;
  report: RollReportWire;
  at: number;
  /** The sample roll's frames along the roll [id, start mm, end mm, usable], made in advance with its grade. */
  sampleFrames?: [string, number, number, boolean][];
};
export type Defect = {
  id: string;
  stopId?: string;
  /** Index into the stop's regions, strongest first. */
  region?: number;
  metre: number;
  type: DefectType | null;
  points: Points | null;
  /** The suggested points from the box size (an estimate) and the type. */
  suggested: Points;
  sizeCm?: number;
  source: 'ai' | 'hand';
  status: 'open' | 'confirmed' | 'dismissed';
};
/** The factory stock batch (lot) a roll belongs to. `id` is the stock lot's id when it was picked from the factory's
 * list; null when the batch number was typed by hand (no signal, or a batch not in the list). */
export type RollLot = { id: string | null; code: string; product?: string };

export type Roll = {
  id: string;
  /** A sample roll from the bundled photos. Never a real inspection. */
  sample: boolean;
  rollNo: string;
  fabric: string;
  lengthM: number;
  width: number;
  widthUnit: 'in' | 'cm';
  /** How much cloth one photo covers across, in cm: turns a box into an estimated size. */
  fieldCm: number;
  limits: GradeLimits;
  /** Metres actually inspected, set when the roll is finished; the roll length until then. */
  inspectedM: number | null;
  status: 'open' | 'done';
  inspector: string;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
  stops: Stop[];
  defects: Defect[];
  /** Absent on rolls made before scale setup: the estimate. */
  scale?: RollScale;
  machines?: Machine[];
  graded?: ServerGrade;
  /** Absent on rolls made before stock batches could be linked, and on rolls with no batch. */
  lot?: RollLot;
  /** The fabric the fault check compares each photo with (fault_fabric), picked at setup. Absent: Auto. */
  faultFabric?: string;
};

const DB = 'texpilot-rolls';
const STORE = 'rolls';
const LOCAL = 'tp-rolls';
const LIMITS_KEY = 'tp-roll-limits';
const MACHINES_KEY = 'tp-roll-machines';

export const newId = () =>
  (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

// Reading never creates the database: Home's roll card and a batch page read rolls on every phone, including phones
// that never inspect a roll, and those must not get an empty texpilot-rolls store (e2e/incoming-qc.spec.ts checks a
// QC phone keeps nothing on disk). Only saving a roll creates it; a read on a phone without it finds no rolls.
let opened: Promise<IDBDatabase | null> | null = null;
function open(create: boolean): Promise<IDBDatabase | null> {
  return new Promise(resolve => {
    try {
      if (!('indexedDB' in globalThis)) return resolve(null);
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = event => {
        // A brand-new database on a read: abort the upgrade, which deletes the database again (IndexedDB spec).
        if (!create && event.oldVersion === 0) { req.transaction?.abort(); return; }
        req.result.createObjectStore(STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
}
function db(create = false): Promise<IDBDatabase | null> {
  if (opened) return opened;
  const attempt = open(create);
  if (create) { opened = attempt; return attempt; }
  // A read that found no database is not remembered, so the first save still creates it.
  return attempt.then(base => { if (base && !opened) opened = Promise.resolve(base); return opened ?? base; });
}

function tx<T>(base: IDBDatabase, mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = run(base.transaction(STORE, mode).objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** A stored batch link, or undefined when it is missing or not the expected shape. */
export function cleanLot(value: unknown): RollLot | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const code = typeof v.code === 'string' ? v.code.trim().slice(0, 80) : '';
  if (!code) return undefined;
  const id = typeof v.id === 'string' && v.id ? v.id : null;
  const product = typeof v.product === 'string' && v.product.trim() ? v.product.trim().slice(0, 120) : undefined;
  return product ? { id, code, product } : { id, code };
}

/** Rolls saved by older versions read as they were; a malformed batch link or fabric name is dropped rather than
 * used. No IndexedDB version change is needed: the new fields are optional and written only when set. */
export function normalize(roll: Roll): Roll {
  let out = roll;
  if ('lot' in out) {
    const lot = cleanLot(out.lot);
    const { lot: _drop, ...rest } = out;
    out = lot ? { ...rest, lot } : rest;
  }
  if ('faultFabric' in out) {
    const name = cleanFabric(out.faultFabric);
    const { faultFabric: _drop, ...rest } = out;
    out = name ? { ...rest, faultFabric: name } : rest;
  }
  return out;
}

function localAll(): Roll[] {
  try {
    const v = JSON.parse(localStorage.getItem(LOCAL) || '[]') as Roll[];
    return Array.isArray(v) ? v.map(normalize) : [];
  } catch { return []; }
}
function localPut(rolls: Roll[]) {
  try { localStorage.setItem(LOCAL, JSON.stringify(rolls)); } catch { /* Full: the roll stays open on screen for this visit. */ }
}

export async function listRolls(): Promise<Roll[]> {
  const base = await db();
  let rolls: Roll[] = [];
  if (base) { try { rolls = (await tx<Roll[]>(base, 'readonly', s => s.getAll() as IDBRequest<Roll[]>)).map(normalize); } catch { rolls = localAll(); } }
  else rolls = localAll();
  return rolls.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getRoll(id: string): Promise<Roll | null> {
  const base = await db();
  if (base) {
    try {
      const roll = await tx<Roll | undefined>(base, 'readonly', s => s.get(id) as IDBRequest<Roll | undefined>);
      return roll ? normalize(roll) : null;
    } catch { /* fall through */ }
  }
  return localAll().find(r => r.id === id) ?? null;
}

export async function saveRoll(roll: Roll): Promise<void> {
  const base = await db(true);
  if (base) { try { await tx(base, 'readwrite', s => s.put(roll)); return; } catch { /* fall through */ } }
  localPut([roll, ...localAll().filter(r => r.id !== roll.id)]);
}

export async function deleteRoll(id: string): Promise<void> {
  const base = await db();
  if (base) { try { await tx(base, 'readwrite', s => s.delete(id)); return; } catch { /* fall through */ } }
  localPut(localAll().filter(r => r.id !== id));
}

/** The buyer's limit last used on this phone, so the next roll starts with it. */
export function savedLimits(): GradeLimits {
  try {
    const v = JSON.parse(localStorage.getItem(LIMITS_KEY) || 'null') as GradeLimits | null;
    if (v && [v.a, v.b, v.c].every(n => typeof n === 'number' && n > 0)) return v;
  } catch { /* defaults */ }
  return DEFAULT_LIMITS;
}
export function rememberLimits(limits: GradeLimits) {
  try { localStorage.setItem(LIMITS_KEY, JSON.stringify(limits)); } catch { /* this visit only */ }
}

/** The factory's rollers last entered on this phone, so the next roll starts with them. */
export function savedMachines(): Machine[] {
  try {
    const v = JSON.parse(localStorage.getItem(MACHINES_KEY) || '[]') as Machine[];
    if (Array.isArray(v)) return v.filter(m => m && typeof m.name === 'string' && m.circumferenceMm > 0).slice(0, 12);
  } catch { /* none */ }
  return [];
}
export function rememberMachines(machines: Machine[]) {
  try { localStorage.setItem(MACHINES_KEY, JSON.stringify(machines)); } catch { /* this visit only */ }
}

/** A small JPEG of a photo for storage and the report (longest side 720 px). */
export async function thumbnail(source: Blob | string, max = 720): Promise<{ url: string; ratio: number }> {
  const src = typeof source === 'string' ? source : URL.createObjectURL(source);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = src;
    await img.decode();
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
    return { url: canvas.toDataURL('image/jpeg', 0.74), ratio: img.naturalWidth / Math.max(1, img.naturalHeight) };
  } finally {
    if (typeof source !== 'string') URL.revokeObjectURL(src);
  }
}
