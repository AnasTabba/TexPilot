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
// Refusals that an id of another factory can cause (404, 409) carry the message only, like every other route
// (SECURITY.md 3.10). Every read and write is scoped to the signed-in person's factory (workspace). A live database that has not had
// migration 0035 yet answers 503 ROLLS_NOT_READY on every route, before anything is written; the phone keeps the
// roll queued and says only that it is waiting to save.
import { audit, fail, json, recordId } from './erp-utils.mjs';

const ROLES = ['quality_inspector', 'supervisor', 'admin'];
export const ROLL_LIMITS = { stops: 200, defects: 500, photoBytes: 60 * 1024, bodyBytes: 1024 * 1024, requestBytes: 18 * 1024 * 1024 };
// The phone's roll id (a UUID, or an older phone's "<time>-<random>"), and ".<finished time>" on a correction.
const ROLL_ID = /^[A-Za-z0-9][A-Za-z0-9-]{7,63}(\.\d{1,16})?$/;
const STOP_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const GRADES = ['A', 'B', 'C', 'R'];
const origin = id => id.split('.')[0];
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
      const { results } = await db.prepare(`SELECT r.*,u.name AS inspector_name FROM roll_inspections r LEFT JOIN users u ON u.id=r.inspector_user_id
        WHERE r.workspace_id=? AND r.superseded_by IS NULL AND (r.lot_id=? OR (r.lot_id IS NULL AND r.lot_code<>'' AND lower(trim(r.lot_code))=lower(trim(?))))
        ORDER BY r.finished_at DESC,r.id LIMIT 500`).bind(w, lotId, found.batch ?? '').all();
      return json({ rolls: results.map(item) });
    }
    const from = time(url.searchParams.get('from'), 0), to = time(url.searchParams.get('to'), 8_640_000_000_000_000);
    const { results } = await db.prepare(`SELECT r.*,u.name AS inspector_name FROM roll_inspections r LEFT JOIN users u ON u.id=r.inspector_user_id
      WHERE r.workspace_id=? AND r.superseded_by IS NULL AND r.finished_at>=? AND r.finished_at<=? ORDER BY r.finished_at DESC,r.id LIMIT 1000`).bind(w, from, to).all();
    return json({ rolls: results.map(item) });
  }
  const photo = /^\/api\/rolls\/([^/]+)\/photos\/([^/]+)$/.exec(path);
  if (photo) {
    const row = await one(db, w, rollId(decodeURIComponent(photo[1])));
    if (!row) fail(404, 'This roll was not found in your factory.');
    const stopId = decodeURIComponent(photo[2]);
    const stop = (JSON.parse(row.body).stops ?? []).find(s => s?.id === stopId);
    if (!stop?.photoKey) fail(404, 'This photo was not found.');
    if (!env.BUCKET) fail(503, 'Photo storage is unavailable.');
    const object = await env.BUCKET.get(stop.photoKey);
    if (!object) fail(404, 'This photo was not found.');
    return new Response(object.body, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private,no-store', 'X-Content-Type-Options': 'nosniff' } });
  }
  const single = /^\/api\/rolls\/([^/]+)$/.exec(path);
  if (single) {
    let row = await one(db, w, rollId(decodeURIComponent(single[1])));
    if (!row) fail(404, 'This roll was not found in your factory.');
    // Opened by the phone's roll id: show its latest saved version.
    for (let hop = 0; row.superseded_by && hop < 50; hop++) row = await one(db, w, row.superseded_by) ?? row;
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
  }
  // Photos out of the body: each one goes to photo storage under the factory's own key; the body keeps the key.
  const photos = [], seen = new Set();
  const stops = roll.stops.map(stop => {
    if (!isObject(stop) || typeof stop.id !== 'string' || !STOP_ID.test(stop.id) || seen.has(stop.id) || !finite(stop.metre, 0, 5000)) invalid('a photo stop');
    seen.add(stop.id);
    const { photo, photoKey: _ignored, ...rest } = stop;
    if (photo === '' || photo == null) return { ...rest, photo: '' };
    const key = `rolls/${w}/${id}/${stop.id}.jpg`;
    photos.push({ key, bytes: thumbnail(photo) });
    return { ...rest, photo: '', photoKey: key };
  });
  const body = JSON.stringify({ ...roll, stops });
  if (new TextEncoder().encode(body).length > ROLL_LIMITS.bodyBytes) fail(413, 'This roll is too large to save.', 'ROLL_TOO_LARGE');

  // Same id again: this factory's own retry answers the saved row; another factory's id is refused (it is never shown).
  // This is also the first read of the table, so a database without it stops here, before any photo is written.
  const existing = await one(db, w, id);
  if (existing) return json({ roll: item(existing) });
  if (await db.prepare('SELECT 1 AS taken FROM roll_inspections WHERE id=?').bind(id).first()) fail(409, 'This roll id is already used. Nothing was saved.');
  if (lot?.id && !await db.prepare('SELECT id FROM lots WHERE id=? AND workspace_id=?').bind(lot.id, w).first()) fail(404, 'This stock batch was not found in your factory.');
  if (supersedes) {
    const before = await one(db, w, supersedes);
    if (!before) fail(404, 'The roll this corrects was not found in your factory.');
    if (before.superseded_by) fail(409, 'This roll was already corrected from another phone. Nothing was saved.', 'ROLL_REPLACED');
  }
  if (!env.BUCKET && photos.length) fail(503, 'Photo storage is unavailable. The roll stays on the phone.');
  for (const p of photos) await env.BUCKET.put(p.key, p.bytes, { httpMetadata: { contentType: 'image/jpeg' } });
  const now = Date.now();
  const detail = { number: rollNo, ...(lot ? { batch: lot.code, lot: lot.id } : {}), grade: summary.grade, ...(supersedes ? { replaces: supersedes } : {}) };
  try {
    await db.batch([
      db.prepare(`INSERT INTO roll_inspections(id,workspace_id,lot_id,lot_code,roll_no,fabric,length_m,inspected_m,points_per_100m2,points_per_100yd2,grade,defect_count,flagged_m,body,inspector_user_id,finished_at,created_at,supersedes,superseded_by)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL)`).bind(id, w, lot?.id ?? null, lot?.code ?? '', rollNo, fabric, roll.lengthM, roll.inspectedM, summary.per100m2, summary.per100yd2,
        summary.grade, summary.defects, summary.flaggedM, body, member.user_id, roll.finishedAt, now, supersedes),
      ...(supersedes ? [
        db.prepare('UPDATE roll_inspections SET superseded_by=? WHERE id=? AND workspace_id=? AND superseded_by IS NULL').bind(id, supersedes, w),
        db.prepare("SELECT json('!') WHERE changes()=0"),
        audit(db, member, 'roll.corrected', id, detail, 'staff', { objectType: 'roll' }),
      ] : [audit(db, member, 'roll.saved', id, detail, 'staff', { objectType: 'roll' })]),
    ]);
  } catch (error) {
    if (missingTable(error)) throw error;
    // Two sends of the same roll at once: the first one saved it.
    const raced = await one(db, w, id);
    if (raced) return json({ roll: item(raced) });
    for (const p of photos) await env.BUCKET.delete(p.key).catch(() => {});
    if (supersedes) fail(409, 'This roll was already corrected from another phone. Nothing was saved.', 'ROLL_REPLACED');
    fail(409, 'This roll id is already used. Nothing was saved.');
  }
  return json({ roll: item(await one(db, w, id)) }, 201);
}
