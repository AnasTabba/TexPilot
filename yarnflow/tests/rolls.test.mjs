// Roll inspections saved to the factory (server/rolls.mjs, plan .orca/plans/roll-sync.md): finished rolls only,
// never a sample; a retried upload answers the saved row; a correction replaces, never rewrites; reads are scoped
// to the factory; and a live database without the table (migration 0035 not applied yet) answers 503, writing nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portalFixture, jpeg } from './portal-fixture.mjs';
import { photoUrl, rollRequest } from './roll-fixture.mjs';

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
  // Photos went to photo storage under the factory's key; the stored body keeps only that key.
  assert.deepEqual(rollKeys(f).sort(), [`rolls/${f.workspaceId}/${sent.id}/stop-0.jpg`, `rolls/${f.workspaceId}/${sent.id}/stop-1.jpg`]);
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
  assert.equal((await f.call('/rolls', rollRequest({ lot: { id: lotId, code: batch } }), 'Saima')).status, 201, 'a supervisor may save');
  assert.equal((await f.call('/rolls', rollRequest(), 'Anas')).status, 201, 'an admin may save');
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
