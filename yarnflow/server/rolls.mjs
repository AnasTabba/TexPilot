// Finished roll inspections saved from the phone to the factory (plan: .orca/plans/roll-sync.md).
// The phone stays the place of work: a roll is inspected there, offline, and only a finished, real roll (never a
// sample) is sent here. A saved roll is a record: no delete route, no rewrite (database triggers too). Correcting
// one means finishing an edited copy on the phone, which is saved as a new row that names the one it replaces.
//
//   POST /api/rolls                          save a finished roll (quality inspector, supervisor, admin); same id twice
//                                            answers the saved row, so a retry after a lost answer is safe
//   GET  /api/rolls?lot=<id>                 the latest version of each roll linked to one stock batch
//   GET  /api/rolls[?from=<ms>&to=<ms>]      the latest version of each roll, newest first (at most 1000)
//   GET  /api/rolls/<id>                     one roll with its body, for the report on any device (follows corrections)
//   GET  /api/rolls/<id>/photos/<stop id>    one stop's thumbnail
//
// Refusals that an id of another factory or another person can cause (404, 409) carry the message only, like every
// other route (SECURITY.md 3.10). A roll belongs to the person who saved it: only they may save it again or correct it,
// and a roll in another person's name is refused (a shared phone signs in as one person at a time). The grade, score,
// fault count and flagged metres are worked out here from the roll, so the list never disagrees with the report; the
// stored body keeps only a roll's own fields, checked for kind and size (SECURITY.md 3.9a). Every read and write is
// scoped to the signed-in person's factory (workspace). A live database that has not had migration 0035 yet answers
// 503 ROLLS_NOT_READY on every route, before anything is written; the phone keeps the roll queued and says only that
// it is waiting to save.
import { audit, fail, json, recordId } from './erp-utils.mjs';

const ROLES = ['quality_inspector', 'supervisor', 'admin'];
export const ROLL_LIMITS = { stops: 200, defects: 500, photoBytes: 60 * 1024, bodyBytes: 1024 * 1024, requestBytes: 18 * 1024 * 1024 };
// The phone's roll id (a UUID, or an older phone's "<time>-<random>"), and ".<finished time>" on a correction.
const ROLL_ID = /^[A-Za-z0-9][A-Za-z0-9-]{7,63}(\.\d{1,16})?$/;
const STOP_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const GRADES = ['A', 'B', 'C', 'R'];
const origin = id => id.split('.')[0];
/** A path part, decoded; a malformed escape is a bad id, not a server error. */
function part(value) {
  try { return decodeURIComponent(value); } catch { fail(422, 'Use a valid roll ID.', 'ROLL_INVALID'); }
}
const missingTable = error => /no such table:? ?\S*roll_inspections/i.test(String(error?.message ?? error));

/** Run a roll route; a database without the roll table answers a clear 503 instead of a 500. */
export async function rollsApi(request, env, member, path, url) {
  try { return await route(request, env, member, path, url); } catch (error) {
    if (missingTable(error)) fail(503, 'Rolls cannot be saved to the factory yet. They stay on the phone.', 'ROLLS_NOT_READY');
    throw error;
  }
}

async function route(request, env, member, path, url) {
  const db = env.DB, w = member.workspace_id;
  if (path === '/api/rolls' && request.method === 'POST') return save(request, env, member);
  if (request.method !== 'GET') fail(405, 'Method not allowed.');
  if (path === '/api/rolls') {
    const lot = url.searchParams.get('lot');
    if (lot !== null) {
      const lotId = recordId(lot);
      const found = await db.prepare('SELECT id,batch FROM lots WHERE id=? AND workspace_id=?').bind(lotId, w).first();
      if (!found) fail(404, 'This batch was not found in your workspace.');
      // Picked from the stock list (same lot id), or typed by hand with the batch's own number.
      const { results } = await db.prepare(`SELECT ${LIST_COLUMNS} FROM roll_inspections r LEFT JOIN users u ON u.id=r.inspector_user_id
        WHERE r.workspace_id=? AND r.superseded_by IS NULL AND (r.lot_id=? OR (r.lot_id IS NULL AND r.lot_code<>'' AND lower(trim(r.lot_code))=lower(trim(?))))
        ORDER BY r.finished_at DESC,r.id LIMIT 500`).bind(w, lotId, found.batch ?? '').all();
      return json({ rolls: results.map(item) });
    }
    const from = time(url.searchParams.get('from'), 0), to = time(url.searchParams.get('to'), 8_640_000_000_000_000);
    const { results } = await db.prepare(`SELECT ${LIST_COLUMNS} FROM roll_inspections r LEFT JOIN users u ON u.id=r.inspector_user_id
      WHERE r.workspace_id=? AND r.superseded_by IS NULL AND r.finished_at>=? AND r.finished_at<=? ORDER BY r.finished_at DESC,r.id LIMIT 1000`).bind(w, from, to).all();
    return json({ rolls: results.map(item) });
  }
  const photo = /^\/api\/rolls\/([^/]+)\/photos\/([^/]+)$/.exec(path);
  if (photo) {
    const row = await one(db, w, rollId(part(photo[1])));
    if (!row) fail(404, 'This roll was not found in your factory.');
    const stopId = part(photo[2]);
    if (!STOP_ID.test(stopId)) fail(404, 'This photo was not found.');
    const stop = (JSON.parse(row.body).stops ?? []).find(s => s?.id === stopId);
    if (!stop?.photoKey) fail(404, 'This photo was not found.');
    if (!env.BUCKET) fail(503, 'Photo storage is unavailable.');
    const object = await env.BUCKET.get(stop.photoKey);
    if (!object) fail(404, 'This photo was not found.');
    return new Response(object.body, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private,no-store', 'X-Content-Type-Options': 'nosniff' } });
  }
  const single = /^\/api\/rolls\/([^/]+)$/.exec(path);
  if (single) {
    let row = await one(db, w, rollId(part(single[1])));
    if (!row) fail(404, 'This roll was not found in your factory.');
    // Opened by the phone's roll id: show its latest saved version (the database keeps the chain a single line).
    for (let hop = 0; row.superseded_by && hop < 50; hop++) {
      const next = await one(db, w, row.superseded_by);
      if (!next) break;
      row = next;
    }
    const body = JSON.parse(row.body);
    const base = `/api/rolls/${encodeURIComponent(row.id)}/photos/`;
    body.stops = (body.stops ?? []).map(({ photoKey, ...stop }) => ({ ...stop, photo: photoKey ? base + encodeURIComponent(stop.id) : '' }));
    return json({ roll: item(row), body });
  }
  fail(404, 'API route not found.');
}

const one = (db, w, id) => db.prepare('SELECT r.*,u.name AS inspector_name FROM roll_inspections r LEFT JOIN users u ON u.id=r.inspector_user_id WHERE r.id=? AND r.workspace_id=?').bind(id, w).first();
function time(value, fallback) {
  if (value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) fail(422, 'Use a time in milliseconds.');
  return n;
}
function rollId(value) {
  if (typeof value !== 'string' || !ROLL_ID.test(value)) fail(422, 'Use a valid roll ID.', 'ROLL_INVALID');
  return value;
}

// The lists select only what `item` shows: a body may be close to 1 MB and rolls are never deleted, so reading bodies
// here would pull every roll's body into the Worker on each Home or batch page load (SECURITY.md 3.9a).
const LIST_COLUMNS = 'r.id,r.lot_id,r.lot_code,r.roll_no,r.fabric,r.length_m,r.inspected_m,r.points_per_100m2,r.points_per_100yd2,'
  + 'r.grade,r.defect_count,r.flagged_m,r.finished_at,r.created_at,r.supersedes,r.superseded_by,u.name AS inspector_name';
/** The list shape: what the batch page and Home show, without the body. */
function item(row) {
  return {
    id: row.id, rollId: origin(row.id), lotId: row.lot_id, lotCode: row.lot_code, rollNo: row.roll_no, fabric: row.fabric,
    lengthM: row.length_m, inspectedM: row.inspected_m, per100m2: row.points_per_100m2, per100yd2: row.points_per_100yd2,
    grade: row.grade, defects: row.defect_count, flaggedM: row.flagged_m, inspector: row.inspector_name ?? '',
    finishedAt: row.finished_at, savedAt: row.created_at, supersedes: row.supersedes, supersededBy: row.superseded_by,
  };
}

// The request is bigger than the usual 64 KB JSON cap: up to 200 thumbnails of 60 KB, as base64.
async function readRoll(request) {
  if (!request.headers.get('content-type')?.includes('application/json')) fail(415, 'Send JSON.');
  const reader = request.body?.getReader(); const parts = []; let length = 0;
  if (reader) for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    length += value.length;
    if (length > ROLL_LIMITS.requestBytes) { await reader.cancel(); fail(413, 'This roll is too large to save.', 'ROLL_TOO_LARGE'); }
    parts.push(value);
  }
  const bytes = new Uint8Array(length); let at = 0; for (const p of parts) { bytes.set(p, at); at += p.length; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { fail(400, 'Send valid JSON.'); }
}

const invalid = what => fail(422, `The roll is not complete: ${what}.`, 'ROLL_INVALID');
const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const finite = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
function plain(value, label, max, min = 0) {
  if (typeof value !== 'string' || value.trim().length < min || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) invalid(label);
  return value.trim();
}

// What a roll may hold, as the phone writes it (src/scanner/roll/roll-store.ts). Anything else is dropped.
const ROLL_KEYS = ['id', 'sample', 'rollNo', 'fabric', 'lengthM', 'width', 'widthUnit', 'fieldCm', 'limits', 'inspectedM', 'status', 'inspector',
  'createdAt', 'updatedAt', 'finishedAt', 'stops', 'defects', 'scale', 'machines', 'graded', 'lot', 'faultFabric'];
const STOP_KEYS = ['id', 'metre', 'photo', 'ratio', 'regions', 'scanId', 'at', 'modelVersion', 'frameMm', 'relUncertainty', 'scaleSource', 'faultChecked', 'reference'];
const DEFECT_KEYS = ['id', 'stopId', 'region', 'metre', 'type', 'points', 'suggested', 'sizeCm', 'source', 'status'];
const pick = (value, keys) => Object.fromEntries(keys.filter(k => value[k] !== undefined).map(k => [k, value[k]]));
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/;
/** Free-form parts of a roll (the server grade, the scale, the machines): plain JSON, not deeper than 8, every number
 * finite (1e400 parses as Infinity), every string at most 2000 characters, every list at most 6000 items (a linear yard each, on the longest roll). */
function bounded(value, depth = 1) {
  if (depth > 8) return false;
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') return value.length <= 2000 && !CONTROL.test(value);
  if (Array.isArray(value)) return value.length <= 6000 && value.every(v => bounded(v, depth + 1));
  if (!isObject(value)) return false;
  const keys = Object.keys(value);
  return keys.length <= 64 && keys.every(k => k.length <= 64 && bounded(value[k], depth + 1));
}
const optional = (value, check) => value === undefined || check(value);
const text = (value, max) => typeof value === 'string' && value.length <= max && !CONTROL.test(value);
const whole = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;

function cleanStop(stop, seen) {
  if (!isObject(stop) || typeof stop.id !== 'string' || !STOP_ID.test(stop.id) || seen.has(stop.id) || !finite(stop.metre, 0, 5000)
    || !optional(stop.ratio, v => finite(v, 0.01, 100)) || !optional(stop.scanId, v => text(v, 200)) || !optional(stop.at, v => whole(v, 0, 8.64e15))
    || !optional(stop.regions, v => Array.isArray(v) && v.length <= 200 && v.every(r => isObject(r) && Array.isArray(r.box) && r.box.length === 4
      && r.box.every(n => finite(n, -10, 10)) && finite(r.score, -1e6, 1e6)))
    || !['modelVersion', 'frameMm', 'relUncertainty', 'scaleSource', 'faultChecked', 'reference'].every(k => bounded(stop[k] ?? null, 3))) invalid('a photo stop');
  seen.add(stop.id);
  const clean = pick(stop, STOP_KEYS);
  if (clean.regions) clean.regions = clean.regions.map(r => ({ box: r.box, score: r.score }));
  return clean;
}
function cleanDefect(defect) {
  if (!isObject(defect) || !text(defect.id, 64) || !defect.id || !finite(defect.metre, 0, 5000)
    || !optional(defect.stopId, v => text(v, 64)) || !optional(defect.region, v => whole(v, 0, 1000))
    || !(defect.type === null || defect.type === undefined || (typeof defect.type === 'string' && /^[a-z_]{1,32}$/.test(defect.type)))
    || !(defect.points === null || defect.points === undefined || whole(defect.points, 1, 4)) || !optional(defect.suggested, v => whole(v, 1, 4))
    || !optional(defect.sizeCm, v => finite(v, 0, 100000)) || !optional(defect.source, v => ['ai', 'hand'].includes(v))
    || !['open', 'confirmed', 'dismissed'].includes(defect.status)) invalid('a defect');
  return pick(defect, DEFECT_KEYS);
}

// The 4-point score of a roll, as the phone works it out (src/scanner/roll/roll-summary.ts summarize, roll-score.ts,
// roll-tally.ts flaggedMetres; tests/roll-sync.test.ts checks they agree), so the factory's list and Home use the
// same numbers as the report, whatever the request's summary says.
const METRES_PER_YARD = 0.9144, CM_PER_INCH = 2.54, CUT_PER_FAULT_M = 0.25;
export function scoreRoll(roll) {
  const confirmed = roll.defects.filter(d => d.status === 'confirmed' && d.points).sort((a, b) => a.metre - b.metre);
  const byYard = new Map();
  for (const d of confirmed) { const yard = Math.floor(Math.max(0, d.metre) / METRES_PER_YARD); byYard.set(yard, (byYard.get(yard) ?? 0) + d.points); }
  let points = 0;
  for (const p of byYard.values()) points += Math.min(4, p);
  const inspectedM = roll.inspectedM ?? roll.lengthM;
  const inches = roll.widthUnit === 'in' ? roll.width : roll.width / CM_PER_INCH;
  const yards = inspectedM / METRES_PER_YARD, cm = inches * CM_PER_INCH;
  const per100yd2 = yards > 0 && inches > 0 ? (points * 3600) / (yards * inches) : 0;
  const per100m2 = inspectedM > 0 && cm > 0 ? (points * 10000) / (inspectedM * cm) : 0;
  const { a, b, c } = roll.limits;
  const grade = per100yd2 <= a ? 'A' : per100yd2 <= b ? 'B' : per100yd2 <= c ? 'C' : 'R';
  const spans = confirmed.map(d => {
    const len = Math.max(CUT_PER_FAULT_M, (d.sizeCm ?? 0) / 100);
    return [Math.max(0, d.metre - len / 2), Math.min(roll.lengthM, d.metre + len / 2)];
  }).sort((x, y) => x[0] - y[0]);
  let flaggedM = 0, end = -Infinity;
  for (const [from, to] of spans) { if (to <= end) continue; flaggedM += to - Math.max(from, end); end = to; }
  return { grade, per100m2, per100yd2, defects: confirmed.length, flaggedM };
}

/** A stop's thumbnail: a JPEG data URL of at most 60 KB. */
function thumbnail(value) {
  const match = typeof value === 'string' ? /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(value) : null;
  if (!match) invalid('a photo is not a JPEG');
  if (match[1].length > Math.ceil(ROLL_LIMITS.photoBytes / 3) * 4 + 4) fail(413, 'A photo of this roll is larger than 60 KB.', 'ROLL_TOO_LARGE');
  let bytes;
  try { bytes = Uint8Array.from(atob(match[1]), c => c.charCodeAt(0)); } catch { invalid('a photo is not a JPEG'); }
  if (bytes.length > ROLL_LIMITS.photoBytes) fail(413, 'A photo of this roll is larger than 60 KB.', 'ROLL_TOO_LARGE');
  if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) invalid('a photo is not a JPEG');
  return bytes;
}

async function save(request, env, member) {
  const db = env.DB, w = member.workspace_id;
  if (!ROLES.includes(member.role)) fail(403, 'Your role cannot save roll inspections. Ask a quality inspector or supervisor.', 'ROLL_ROLE');
  const data = await readRoll(request);
  if (!isObject(data) || Object.keys(data).some(k => !['id', 'supersedes', 'summary', 'roll'].includes(k))) fail(422, 'Unexpected request fields. Refresh the app and try again.');
  const id = rollId(data.id);
  const supersedes = data.supersedes == null ? null : rollId(data.supersedes);
  const roll = data.roll, summary = data.summary;
  if (!isObject(roll) || !isObject(summary)) invalid('roll and summary');
  if (roll.sample !== false) fail(422, 'Sample rolls stay on the phone; they are never saved to the factory.', 'ROLL_SAMPLE');
  if (roll.status !== 'done' || !Number.isSafeInteger(roll.finishedAt) || roll.finishedAt <= 0) fail(422, 'Only a finished roll is saved to the factory.', 'ROLL_NOT_FINISHED');
  if (roll.id !== origin(id)) invalid('id');
  if (supersedes && (origin(supersedes) !== origin(id) || supersedes === id || !id.includes('.'))) invalid('the roll it replaces');
  const rollNo = plain(roll.rollNo, 'roll number', 80, 1), fabric = plain(roll.fabric ?? '', 'fabric', 120);
  // The record names the signed-in person. A roll in someone else's name stays on the phone for them (a shared phone
  // whose person changed while a send was running); a roll with no name goes with whoever sends it.
  const inspector = plain(roll.inspector ?? '', 'inspector', 80);
  if (inspector && inspector !== String(member.name ?? '').trim()) fail(403, 'This roll was inspected by someone else. It is sent when they sign in on this phone.', 'ROLL_OTHER_INSPECTOR');
  if (!finite(roll.fieldCm, 0, 10000) || !isObject(roll.limits) || !['a', 'b', 'c'].every(k => finite(roll.limits[k], 0.001, 100000))) invalid('buyer limits');
  if (!whole(roll.createdAt, 0, 8.64e15) || !whole(roll.updatedAt, 0, 8.64e15)) invalid('times');
  if (!optional(roll.faultFabric, v => text(v, 120)) || !optional(roll.scale, v => bounded(v)) || !optional(roll.graded, v => isObject(v) && bounded(v))
    || !optional(roll.machines, v => Array.isArray(v) && v.length <= 50 && bounded(v))) invalid('scanner details');
  if (!finite(roll.lengthM, 0.001, 5000)) invalid('length');
  if (!(roll.inspectedM === null || finite(roll.inspectedM, 0, roll.lengthM))) invalid('length inspected');
  if (!finite(roll.width, 0.001, 1000) || !['in', 'cm'].includes(roll.widthUnit)) invalid('width');
  if (!Array.isArray(roll.stops) || !Array.isArray(roll.defects)) invalid('photos and defects');
  if (roll.stops.length > ROLL_LIMITS.stops) fail(413, `A roll can have at most ${ROLL_LIMITS.stops} photos.`, 'ROLL_TOO_LARGE');
  if (roll.defects.length > ROLL_LIMITS.defects) fail(413, `A roll can have at most ${ROLL_LIMITS.defects} defects.`, 'ROLL_TOO_LARGE');
  if (!GRADES.includes(summary.grade) || !finite(summary.per100m2, 0, 1e7) || !finite(summary.per100yd2, 0, 1e7)
    || !Number.isSafeInteger(summary.defects) || summary.defects < 0 || summary.defects > ROLL_LIMITS.defects || !finite(summary.flaggedM, 0, roll.lengthM)) invalid('grade');
  let lot = null;
  if (roll.lot != null) {
    if (!isObject(roll.lot)) invalid('stock batch');
    lot = { id: roll.lot.id == null ? null : recordId(roll.lot.id), code: plain(roll.lot.code, 'stock batch', 80, 1) };
    if (roll.lot.product != null) lot.product = plain(roll.lot.product, 'stock batch', 120);
  }
  const defects = roll.defects.map(cleanDefect);
  // Photos out of the body: each one goes to photo storage under the factory's own key; the body keeps the key. The key
  // has this send's own random part, so a send that loses a race (or is refused) never writes over a saved row's photo.
  const photos = [], seen = new Set(), send = [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('');
  const stops = roll.stops.map(stop => {
    const { photo, ...rest } = cleanStop(stop, seen);
    if (photo === '' || photo == null) return { ...rest, photo: '' };
    const key = `rolls/${w}/${id}/${send}/${stop.id}.jpg`;
    photos.push({ key, bytes: thumbnail(photo) });
    return { ...rest, photo: '', photoKey: key };
  });
  const clean = { ...pick(roll, ROLL_KEYS), inspector: String(member.name ?? '').trim(), limits: { a: roll.limits.a, b: roll.limits.b, c: roll.limits.c },
    stops, defects, ...(lot ? { lot } : {}) };
  if (!lot) delete clean.lot;
  const score = scoreRoll(clean);
  const body = JSON.stringify(clean);
  if (new TextEncoder().encode(body).length > ROLL_LIMITS.bodyBytes) fail(413, 'This roll is too large to save.', 'ROLL_TOO_LARGE');

  // Same id again: this factory's own retry answers the saved row; another factory's id is refused (it is never shown).
  // This is also the first read of the table, so a database without it stops here, before any photo is written.
  // Only the person who saved it gets the row back: anyone else (who may have read the id off the roll's QR label) is
  // refused like another factory, so a phone is never told that someone else's roll is its own.
  const existing = await one(db, w, id);
  if (existing && existing.inspector_user_id === member.user_id) return json({ roll: item(existing) });
  if (existing) fail(409, 'This roll id is already used. Nothing was saved.');
  if (await db.prepare('SELECT 1 AS taken FROM roll_inspections WHERE id=?').bind(id).first()) fail(409, 'This roll id is already used. Nothing was saved.');
  if (lot?.id && !await db.prepare('SELECT id FROM lots WHERE id=? AND workspace_id=?').bind(lot.id, w).first()) fail(404, 'This stock batch was not found in your factory.');
  if (supersedes) {
    const before = await one(db, w, supersedes);
    if (!before) fail(404, 'The roll this corrects was not found in your factory.');
    if (before.inspector_user_id !== member.user_id) fail(403, 'Only the person who saved this roll can correct it.', 'ROLL_NOT_YOURS');
    if (before.superseded_by) fail(409, 'This roll was already corrected from another phone. Nothing was saved.', 'ROLL_REPLACED');
  }
  if (!env.BUCKET && photos.length) fail(503, 'Photo storage is unavailable. The roll stays on the phone.');
  for (const p of photos) await env.BUCKET.put(p.key, p.bytes, { httpMetadata: { contentType: 'image/jpeg' } });
  const now = Date.now();
  const detail = { number: rollNo, ...(lot ? { batch: lot.code, lot: lot.id } : {}), grade: score.grade, ...(supersedes ? { replaces: supersedes } : {}) };
  try {
    await db.batch([
      db.prepare(`INSERT INTO roll_inspections(id,workspace_id,lot_id,lot_code,roll_no,fabric,length_m,inspected_m,points_per_100m2,points_per_100yd2,grade,defect_count,flagged_m,body,inspector_user_id,finished_at,created_at,supersedes,superseded_by)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL)`).bind(id, w, lot?.id ?? null, lot?.code ?? '', rollNo, fabric, roll.lengthM, roll.inspectedM, score.per100m2, score.per100yd2,
        score.grade, score.defects, score.flaggedM, body, member.user_id, roll.finishedAt, now, supersedes),
      ...(supersedes ? [
        db.prepare('UPDATE roll_inspections SET superseded_by=? WHERE id=? AND workspace_id=? AND superseded_by IS NULL').bind(id, supersedes, w),
        db.prepare("SELECT json('!') WHERE changes()=0"),
        audit(db, member, 'roll.corrected', id, detail, 'staff', { objectType: 'roll' }),
      ] : [audit(db, member, 'roll.saved', id, detail, 'staff', { objectType: 'roll' })]),
    ]);
  } catch (error) {
    if (missingTable(error)) throw error;
    // Nothing of this send was saved, so its photos go (no row names their keys).
    for (const p of photos) await env.BUCKET.delete(p.key).catch(() => {});
    // Two sends of the same roll at once from the same person: the first one saved it.
    const raced = await one(db, w, id);
    if (raced && raced.inspector_user_id === member.user_id) return json({ roll: item(raced) });
    if (supersedes && !raced) fail(409, 'This roll was already corrected from another phone. Nothing was saved.', 'ROLL_REPLACED');
    fail(409, 'This roll id is already used. Nothing was saved.');
  }
  return json({ roll: item(await one(db, w, id)) }, 201);
}
