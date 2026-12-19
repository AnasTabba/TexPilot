// Roll inspections saved to the factory (server/rolls.mjs, plan .orca/plans/roll-sync.md): finished rolls only,
// never a sample; a retried upload answers the saved row; a correction replaces, never rewrites; reads are scoped
// to the factory; and a live database without the table (migration 0035 not applied yet) answers 503, writing nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portalFixture, jpeg } from './portal-fixture.mjs';
import { photoUrl, rollRequest } from './roll-fixture.mjs';
import { inventoryApi } from '../server/inventory.mjs';

async function fixture() {
  const f = await portalFixture();
  await f.person('Qasim', 'quality_inspector'); await f.person('Sana', 'sales_manager');
  const lotId = await f.addFinished();
  const batch = f.sql.prepare('SELECT batch FROM lots WHERE id=?').get(lotId).batch;
  return { f, lotId, batch };
}
const rollKeys = f => [...f.storage.keys()].filter(k => k.startsWith('rolls/'));

test('a finished roll is saved with its photos, audited, and listed for its batch and the factory', async () => {
  const { f, lotId, batch } = await fixture();
  const sent = rollRequest({ lot: { id: lotId, code: batch } });
  const saved = await f.call('/rolls', sent, 'Qasim');
  assert.equal(saved.status, 201, saved.text);
  assert.equal(saved.data.roll.id, sent.id);
  assert.equal(saved.data.roll.lotId, lotId);
  assert.equal(saved.data.roll.grade, 'A');
  assert.equal(saved.data.roll.inspector, 'Qasim');
  // Photos went to photo storage under the factory's key (with this send's own random part); the body keeps only that key.
  const keys = rollKeys(f).sort();
  assert.equal(keys.length, 2);
  keys.forEach((key, i) => assert.match(key, new RegExp(`^rolls/${f.workspaceId}/${sent.id}/[0-9a-f]{16}/stop-${i}\\.jpg$`)));
  const row = f.sql.prepare('SELECT * FROM roll_inspections WHERE id=?').get(sent.id);
  assert.ok(!row.body.includes('base64'));
  assert.equal(row.inspector_user_id, f.sql.prepare("SELECT id FROM users WHERE name='Qasim'").get().id);
  const audit = f.sql.prepare("SELECT * FROM erp_audit_events WHERE action='roll.saved'").get();
  assert.equal(audit.record_id, sent.id); assert.equal(audit.object_type, 'roll');
  assert.equal(JSON.parse(audit.detail_json).number, '1042');

  const forLot = await f.call(`/rolls?lot=${lotId}`, undefined, 'Sana');
  assert.equal(forLot.status, 200); assert.deepEqual(forLot.data.rolls.map(r => r.id), [sent.id]);
  const all = await f.call('/rolls', undefined, 'Sana');
  assert.deepEqual(all.data.rolls.map(r => r.id), [sent.id]);
  // The report on another device: the body with photo links, and the photo itself.
  const one = await f.call(`/rolls/${sent.id}`, undefined, 'Anas');
  assert.equal(one.status, 200);
  assert.equal(one.data.body.stops[0].photo, `/api/rolls/${sent.id}/photos/stop-0`);
  assert.ok(!('photoKey' in one.data.body.stops[0]));
  const photo = await f.call(`/rolls/${sent.id}/photos/stop-0`, undefined, 'Anas');
  assert.equal(photo.status, 200); assert.equal(photo.headers.get('content-type'), 'image/jpeg');
  assert.equal((await f.call(`/rolls/${sent.id}/photos/stop-9`, undefined, 'Anas')).status, 404);
});

test('the same roll sent twice answers the saved row and saves nothing more', async () => {
  const { f } = await fixture();
  const sent = rollRequest();
  assert.equal((await f.call('/rolls', sent, 'Qasim')).status, 201);
  const again = await f.call('/rolls', sent, 'Qasim');
  assert.equal(again.status, 200); assert.equal(again.data.roll.id, sent.id);
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM roll_inspections').get().n, 1);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM erp_audit_events WHERE action='roll.saved'").get().n, 1);
});

test('a correction is a new row that replaces the old one; the old one is kept and cannot be rewritten or deleted', async () => {
  const { f } = await fixture();
  const first = rollRequest({ defects: 1 });
  assert.equal((await f.call('/rolls', first, 'Qasim')).status, 201);
  const fixedAt = Date.now();
  const fixed = rollRequest({ id: `${first.id}.${fixedAt}`, finishedAt: fixedAt, defects: 2, supersedes: first.id });
  const saved = await f.call('/rolls', fixed, 'Qasim');
  assert.equal(saved.status, 201, saved.text);
  assert.equal(saved.data.roll.supersedes, first.id); assert.equal(saved.data.roll.rollId, first.id);
  assert.equal(f.sql.prepare('SELECT superseded_by FROM roll_inspections WHERE id=?').get(first.id).superseded_by, fixed.id);
  assert.ok(f.sql.prepare("SELECT 1 FROM erp_audit_events WHERE action='roll.corrected' AND record_id=?").get(fixed.id));
  // Lists show the latest version only; opening the phone's roll id shows the latest too.
  assert.deepEqual((await f.call('/rolls', undefined, 'Anas')).data.rolls.map(r => r.id), [fixed.id]);
  assert.equal((await f.call(`/rolls/${first.id}`, undefined, 'Anas')).data.roll.id, fixed.id);
  // A second correction of the same old version (another phone) is refused.
  const stale = rollRequest({ id: `${first.id}.${fixedAt + 1}`, finishedAt: fixedAt + 1, supersedes: first.id });
  assert.equal((await f.call('/rolls', stale, 'Qasim')).status, 409);
  assert.throws(() => f.sql.prepare('DELETE FROM roll_inspections WHERE id=?').run(first.id), /kept/);
  assert.throws(() => f.sql.prepare("UPDATE roll_inspections SET grade='R' WHERE id=?").run(fixed.id), /kept/);
  assert.throws(() => f.sql.prepare('UPDATE roll_inspections SET superseded_by=NULL WHERE id=?').run(first.id), /kept/);
});

test('refused: sample rolls, open rolls, other roles, a batch of another factory, and rolls over the size limits', async () => {
  const { f, lotId, batch } = await fixture();
  const sample = await f.call('/rolls', rollRequest({ sample: true }), 'Qasim');
  assert.equal(sample.status, 422); assert.equal(sample.data.code, 'ROLL_SAMPLE');
  assert.equal((await f.call('/rolls', rollRequest({ status: 'open' }), 'Qasim')).data.code, 'ROLL_NOT_FINISHED');
  const role = await f.call('/rolls', rollRequest(), 'Sana');
  assert.equal(role.status, 403); assert.equal(role.data.code, 'ROLL_ROLE');
  assert.equal((await f.call('/rolls', rollRequest({ lot: { id: lotId, code: batch }, inspector: 'Saima' }), 'Saima')).status, 201, 'a supervisor may save');
  assert.equal((await f.call('/rolls', rollRequest({ inspector: 'Anas' }), 'Anas')).status, 201, 'an admin may save');
  assert.equal((await f.call('/rolls', rollRequest({ lot: { id: crypto.randomUUID(), code: 'NOPE' } }), 'Qasim')).status, 404, 'an unknown batch');
  const big = new Uint8Array(61 * 1024); big.set(jpeg.subarray(0, 4));
  const tooBig = await f.call('/rolls', rollRequest({ photo: photoUrl(big) }), 'Qasim');
  assert.equal(tooBig.status, 413); assert.equal(tooBig.data.code, 'ROLL_TOO_LARGE');
  assert.equal((await f.call('/rolls', rollRequest({ stops: 201, photo: '' }), 'Qasim')).status, 413);
  assert.equal((await f.call('/rolls', rollRequest({ defects: 501 }), 'Qasim')).status, 413);
  assert.equal((await f.call('/rolls', rollRequest({ photo: 'data:image/png;base64,iVBORw0KGgo=' }), 'Qasim')).status, 422);
  const before = f.sql.prepare('SELECT COUNT(*) AS n FROM roll_inspections').get().n;
  assert.equal(before, 2, 'only the supervisor and admin rolls were saved');
  assert.equal(rollKeys(f).length, 4, 'refused rolls wrote no photo');
  // No delete or edit route exists.
  const id = f.sql.prepare('SELECT id FROM roll_inspections LIMIT 1').get().id;
  for (const path of [`/rolls/${id}`, `/rolls/${id}/delete`]) assert.ok([404, 405].includes((await f.call(path, {}, 'Anas')).status), path);
});

test('a database without the roll table (migration 0035 not applied) answers 503 ROLLS_NOT_READY and writes nothing', async () => {
  const { f, lotId, batch } = await fixture();
  f.sql.exec('DROP TABLE roll_inspections');
  const sent = rollRequest({ lot: { id: lotId, code: batch } });
  assert.equal((await f.call('/workspace', undefined, 'Qasim')).status, 200); // signed in (and its sign-in row) before counting
  const audits = f.sql.prepare('SELECT COUNT(*) AS n FROM erp_audit_events').get().n;
  for (const [path, body] of [['/rolls', sent], ['/rolls', undefined], [`/rolls?lot=${lotId}`, undefined], [`/rolls/${sent.id}`, undefined], [`/rolls/${sent.id}/photos/stop-0`, undefined]]) {
    const r = await f.call(path, body, 'Qasim');
    assert.equal(r.status, 503, `${path}: ${r.text}`);
    assert.equal(r.data.code, 'ROLLS_NOT_READY');
  }
  assert.equal(rollKeys(f).length, 0, 'no photo was stored');
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM erp_audit_events').get().n, audits, 'nothing was audited');
  // The rest of the app is unaffected.
  assert.equal((await f.call('/workspace', undefined, 'Qasim')).status, 200);
});

// ---- Adversarial review (SECURITY.md 3.9a): each test below failed before its fix. ----

test('a roll id that another person of the factory saved answers 409, never their row; only they may correct it', async () => {
  const { f } = await fixture();
  await f.person('Qamar', 'quality_inspector');
  const sent = rollRequest();
  assert.equal((await f.call('/rolls', sent, 'Qasim')).status, 201);
  // Qamar learnt the id (it is in the roll's QR label) and sends a roll under it: refused, and Qasim's row is not shown.
  const squat = await f.call('/rolls', { ...sent, roll: { ...sent.roll, inspector: '' } }, 'Qamar');
  assert.equal(squat.status, 409, squat.text);
  assert.deepEqual(Object.keys(squat.data), ['error']);
  // A correction of Qasim's roll from Qamar's account is refused; the record stays as Qasim saved it.
  const at = Date.now();
  const fix = rollRequest({ id: `${sent.id}.${at}`, finishedAt: at, supersedes: sent.id, inspector: '' });
  const corrected = await f.call('/rolls', fix, 'Qamar');
  assert.equal(corrected.status, 403, corrected.text); assert.equal(corrected.data.code, 'ROLL_NOT_YOURS');
  assert.equal(f.sql.prepare('SELECT superseded_by FROM roll_inspections WHERE id=?').get(sent.id).superseded_by, null);
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM roll_inspections').get().n, 1);
  // Qasim's own correction still works.
  assert.equal((await f.call('/rolls', { ...fix, roll: { ...fix.roll, inspector: 'Qasim' } }, 'Qasim')).status, 201);
});

test('the saved roll names the signed-in inspector: a roll in another person\'s name is not taken from this account', async () => {
  const { f } = await fixture();
  await f.person('Qamar', 'quality_inspector');
  const forged = await f.call('/rolls', rollRequest({ inspector: 'Qasim' }), 'Qamar');
  assert.equal(forged.status, 403, forged.text); assert.equal(forged.data.code, 'ROLL_OTHER_INSPECTOR');
  // A roll with no inspector name goes with whoever sends it, and the record says so.
  const unnamed = rollRequest({ inspector: '' });
  assert.equal((await f.call('/rolls', unnamed, 'Qamar')).status, 201);
  assert.equal(JSON.parse(f.sql.prepare('SELECT body FROM roll_inspections WHERE id=?').get(unnamed.id).body).inspector, 'Qamar');
  assert.equal(rollKeys(f).length, 2, 'only the accepted roll wrote photos');
});

test('the grade, score and fault count are worked out from the roll itself, not taken from the phone\'s summary', async () => {
  const { f } = await fixture();
  // 40 confirmed 4-point faults on 118 m of 58-inch cloth is about 77 points per 100 yd²: a reject, whatever the summary says.
  const sent = rollRequest({ defects: 40 });
  sent.summary = { grade: 'A', per100m2: 0, per100yd2: 0, defects: 0, flaggedM: 0 };
  const saved = await f.call('/rolls', sent, 'Qasim');
  assert.equal(saved.status, 201, saved.text);
  assert.equal(saved.data.roll.grade, 'R');
  assert.equal(saved.data.roll.defects, 40);
  assert.ok(saved.data.roll.per100yd2 > 70 && saved.data.roll.per100yd2 < 85, String(saved.data.roll.per100yd2));
  assert.ok(saved.data.roll.flaggedM > 9.9, String(saved.data.roll.flaggedM));
});

test('the stored body keeps only a roll\'s own fields, of the right kind, within limits', async () => {
  const { f } = await fixture();
  const extra = rollRequest({ extra: { evil: { html: '<img src=x onerror=alert(1)>' }, sample: false } });
  extra.roll.limits.hidden = { deep: true };
  extra.roll.stops[0].onclick = 'javascript:alert(1)';
  extra.roll.defects[0].note = 'x'.repeat(10);
  assert.equal((await f.call('/rolls', extra, 'Qasim')).status, 201);
  const body = JSON.parse(f.sql.prepare('SELECT body FROM roll_inspections WHERE id=?').get(extra.id).body);
  assert.ok(!('evil' in body)); assert.ok(!('onclick' in body.stops[0])); assert.ok(!('note' in body.defects[0]));
  assert.deepEqual(body.limits, { a: 20, b: 28, c: 40 });
  const bad = [
    ['a defect without a place', r => { r.roll.defects[0].metre = 'x'; }],
    ['a defect of an unknown status', r => { r.roll.defects[0].status = 'deleted'; }],
    ['a defect worth 9 points', r => { r.roll.defects[0].points = 9; }],
    ['a photo region that is not a box', r => { r.roll.stops[0].regions = [{ box: 'x', score: 1 }]; }],
    ['buyer limits that are not numbers', r => { r.roll.limits = { a: 'x' }; }],
    ['a stop with a deep extra part', r => { r.roll.stops[0].frameMm = [[[[[[1]]]]]]; }],
    ['a very long inspector name', r => { r.roll.inspector = 'Q'.repeat(500); }],
    ['nesting 60 deep', r => { let deep = {}; const top = deep; for (let i = 0; i < 60; i++) { deep.x = {}; deep = deep.x; } r.roll.graded = { key: 'k', at: 1, report: top }; }],
    ['a long string inside the grade', r => { r.roll.graded = { key: 'k', at: 1, report: { notes: ['n'.repeat(20000)] } }; }],
  ];
  for (const [what, change] of bad) {
    const sent = rollRequest(); change(sent);
    const r = await f.call('/rolls', sent, 'Qasim');
    assert.equal(r.status, 422, `${what}: ${r.status} ${r.text}`);
  }
  // 1e400 is Infinity once parsed: refused, not stored as null.
  const sent = rollRequest();
  const text = JSON.stringify(sent).replace('"fieldCm":30', '"fieldCm":1e400');
  const login = await f.login('Qasim');
  const raw = await inventoryApi(new Request('https://yarnflow.test/api/rolls', { method: 'POST', body: text,
    headers: { Origin: 'https://yarnflow.test', 'Content-Type': 'application/json', Cookie: login.cookie } }), f.env);
  assert.equal(raw.status, 422, await raw.text());
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM roll_inspections').get().n, 1);
});

test('a malformed roll or photo address answers 422 or 404, not a server error', async () => {
  const { f } = await fixture();
  const sent = rollRequest();
  assert.equal((await f.call('/rolls', sent, 'Qasim')).status, 201);
  for (const path of ['/rolls/%E0%A4', `/rolls/${sent.id}/photos/%E0%A4`, '/rolls/..%2F..%2Fx', `/rolls/${sent.id}/photos/..%2F..%2Fstop-0`]) {
    const r = await f.call(path, undefined, 'Anas');
    assert.ok([404, 422].includes(r.status), `${path}: ${r.status} ${r.text}`);
  }
});

test('two sends of one roll id at once from two people: the saved row keeps its own photos', async () => {
  const { f } = await fixture();
  await f.person('Qamar', 'quality_inspector');
  const mine = Uint8Array.from([...jpeg.subarray(0, 4), 1, 1, 1]), theirs = Uint8Array.from([...jpeg.subarray(0, 4), 2, 2, 2]);
  const sent = rollRequest({ photo: photoUrl(mine), inspector: '' });
  const put = f.env.BUCKET.put; let release; const gate = new Promise(r => { release = r; });
  let first = true;
  f.env.BUCKET.put = async (...args) => { if (first) { first = false; await gate; } return put(...args); };
  await f.call('/workspace', undefined, 'Qasim'); await f.call('/workspace', undefined, 'Qamar');
  const slow = f.call('/rolls', sent, 'Qamar');
  await new Promise(r => setTimeout(r, 20));
  const quick = await f.call('/rolls', { ...sent, roll: { ...sent.roll, stops: sent.roll.stops.map(s => ({ ...s, photo: photoUrl(theirs) })) } }, 'Qasim');
  assert.equal(quick.status, 201, quick.text);
  release();
  const late = await slow;
  assert.equal(late.status, 409, late.text);
  f.env.BUCKET.put = put;
  assert.equal((await f.call(`/rolls/${sent.id}/photos/stop-0`, undefined, 'Anas')).status, 200);
  const row = JSON.parse(f.sql.prepare('SELECT body FROM roll_inspections WHERE id=?').get(sent.id).body);
  assert.deepEqual([...f.storage.get(row.stops[0].photoKey)], [...theirs], 'the saved row shows the photo it was saved with');
  assert.deepEqual(rollKeys(f).sort(), row.stops.map(s => s.photoKey).sort(), 'the refused send left no photo behind');
});

test('the database keeps a saved roll even against INSERT OR REPLACE, and a replacement mark must name its correction', async () => {
  const { f } = await fixture();
  const sent = rollRequest();
  assert.equal((await f.call('/rolls', sent, 'Qasim')).status, 201);
  const cols = 'id,workspace_id,roll_no,length_m,body,inspector_user_id,finished_at,created_at,grade';
  assert.throws(() => f.sql.prepare(`INSERT OR REPLACE INTO roll_inspections(${cols}) VALUES(?,?,?,?,?,?,?,?,?)`).run(sent.id, f.workspaceId, '1', 10, '{}', 'u', 1, 1, 'A'), /kept/);
  assert.throws(() => f.sql.prepare(`REPLACE INTO roll_inspections(${cols}) VALUES(?,?,?,?,?,?,?,?,?)`).run(sent.id, f.workspaceId, '1', 10, '{}', 'u', 1, 1, 'A'), /kept/);
  assert.equal(f.sql.prepare('SELECT grade FROM roll_inspections WHERE id=?').get(sent.id).grade, 'A');
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM roll_inspections').get().n, 1);
  // A row cannot be marked replaced by a row that does not correct it (or by itself), so the chain cannot loop.
  assert.throws(() => f.sql.prepare('UPDATE roll_inspections SET superseded_by=? WHERE id=?').run(sent.id, sent.id), /kept/);
  assert.throws(() => f.sql.prepare('UPDATE roll_inspections SET superseded_by=? WHERE id=?').run('nope', sent.id), /kept/);
  // A new row cannot arrive already replaced.
  assert.throws(() => f.sql.prepare(`INSERT INTO roll_inspections(${cols},superseded_by) VALUES(?,?,?,?,?,?,?,?,?,?)`).run('other-roll-1', f.workspaceId, '1', 10, '{}', 'u', 1, 1, 'A', sent.id), /kept/);
});
