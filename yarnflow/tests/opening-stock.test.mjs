import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portalFixture, PIN } from './portal-fixture.mjs';
import { HAS_STOCK, OPENING_HOURLY } from '../server/opening-stock.mjs';

// Opening stock (server/opening-stock.mjs): an admin brings in what is already in the store, the whole list in one
// request, all or nothing, with the decision PIN, once per material.
const path = '/erp/import/opening-stock';
const fixture = async () => {
  const f = await portalFixture();
  await f.person('Saima', 'supervisor'); await f.person('Pervaiz', 'purchase_manager'); await f.person('Bilal', 'admin');
  return f;
};
// [productId, batch, stage, grams, cartons, cones, location, costPerKgMinor]
const row = (productId, extra = {}) => { const r = { batch: 'OPENING', stage: 'raw', grams: 250_000, cartons: 0, cones: 0, location: '', cost: null, ...extra }; return [productId, r.batch, r.stage, r.grams, r.cartons, r.cones, r.location, r.cost]; };
const body = (rows, extra = {}) => ({ id: crypto.randomUUID(), pin: PIN, rows, ...extra });
const count = (f, table) => f.sql.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
const lotsOf = (f, productId) => f.sql.prepare('SELECT * FROM lots WHERE product_id=? ORDER BY batch').all(productId);
const grams = (f, lotId, stage) => f.sql.prepare('SELECT grams FROM balances WHERE lot_id=? AND stage=?').get(lotId, stage)?.grams ?? 0;

test('an admin brings in opening stock: approved batches, marked in the history, audited with totals', async () => {
  const f = await fixture(), cotton = await f.insertProduct(), denim = await f.insertProduct();
  const sent = body([row(cotton, { batch: 'B-1', grams: 1_250_500, cartons: 40, cones: 960, location: 'Godown 2', cost: 45_000 }), row(cotton, { batch: 'B-2', grams: 300_000 }),
    row(denim, { stage: 'finished', grams: 80_000, location: 'Rack A' })]);
  const saved = await f.call(path, sent);
  assert.equal(saved.status, 201, saved.text);
  assert.deepEqual(saved.data, { import: { id: sent.id, rows: 3, materials: 2, grams: 1_630_500, rawGrams: 1_550_500, finishedGrams: 80_000 }, replayed: false });
  const [b1, b2] = lotsOf(f, cotton), [d1] = lotsOf(f, denim);
  assert.deepEqual([b1.batch, b1.quality, b1.inventory_type, b1.source, b1.workspace_id], ['B-1', 'approved', 'raw', null, f.workspaceId]);
  assert.equal(d1.inventory_type, 'finished');
  assert.equal(grams(f, b1.id, 'raw'), 1_250_500); assert.equal(grams(f, b2.id, 'raw'), 300_000); assert.equal(grams(f, d1.id, 'finished'), 80_000);
  assert.equal(f.sql.prepare('SELECT cartons,cones FROM balances WHERE lot_id=?').get(b1.id).cones, 960);
  const moves = f.sql.prepare('SELECT * FROM movements ORDER BY request_hash').all();
  assert.equal(moves.length, 3);
  for (const move of moves) {
    assert.match(move.request_hash, new RegExp(`^source:opening:${sent.id}:\\d$`));
    assert.equal(move.action, 'receive'); assert.equal(move.from_stage, null); assert.equal(move.actor, f.adminId);
  }
  assert.equal(moves.find(m => m.lot_id === b1.id).note, 'Godown 2 · PKR 450.00/kg');
  assert.equal(moves.find(m => m.lot_id === b2.id).note, '');
  // Not a delivery, a write-off or an adjustment: none of their records is written.
  for (const table of ['inventory_adjustments', 'goods_receipts', 'qc_lots', 'approval_requests']) assert.equal(count(f, table), 0, table);
  const audit = f.sql.prepare("SELECT * FROM erp_audit_events WHERE action='stock.opening_imported'").all();
  assert.equal(audit.length, 1);
  assert.equal(audit[0].record_id, sent.id); assert.equal(audit[0].actor_id, f.adminId); assert.equal(audit[0].object_type, 'inventory');
  const detail = JSON.parse(audit[0].detail_json);
  assert.deepEqual({ rows: detail.rows, materials: detail.materials, grams: detail.grams, cartons: detail.cartons, cones: detail.cones, withCost: detail.withCost }, { rows: 3, materials: 2, grams: 1_630_500, cartons: 40, cones: 960, withCost: 1 });
  assert.deepEqual(detail.byMaterial.find(m => m.product === cotton), { product: cotton, rows: 2, grams: 1_550_500 });
  assert.equal(JSON.stringify(detail).includes(PIN), false);
  // The supervisor's stock and Analytics' stock on hand show it; Analytics' adjustments do not.
  const stock = await f.call('/erp/stock', undefined, 'Saima');
  assert.equal(stock.data.lots.find(l => l.id === b1.id).raw_grams, 1_250_500);
  const analytics = await f.call('/erp/analytics/admin');
  assert.equal(analytics.data.inventory.rawGrams, 1_550_500);
  assert.equal(analytics.data.inventory.finishedGrams, 80_000);
  assert.equal(analytics.data.inventory.adjustments, 0); assert.equal(analytics.data.inventory.adjustedGrams, 0);
});

test('only an admin, and only with the decision PIN; nothing is saved otherwise', async () => {
  const f = await fixture(), cotton = await f.insertProduct();
  for (const as of ['Saima', 'Pervaiz']) assert.equal((await f.call(path, body([row(cotton)]), as)).status, 403, as);
  const missing = await f.call(path, body([row(cotton)], { pin: undefined }));
  assert.equal(missing.status, 422); assert.equal(missing.data.code, 'PIN_REQUIRED');
  const wrong = await f.call(path, body([row(cotton)], { pin: '1357' }));
  assert.equal(wrong.status, 403); assert.equal(wrong.data.code, 'PIN_WRONG');
  assert.equal(count(f, 'lots'), 0); assert.equal(count(f, 'movements'), 0);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM erp_audit_events WHERE action='stock.opening_imported'").get().n, 0);
  // The wrong PIN counts toward the lock like any other.
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM erp_audit_events WHERE action='user.pin_failed'").get().n, 1);
  assert.equal((await f.call(path, body([row(cotton)]))).status, 201);
});

test('a lost answer sent again is saved once; the id with other rows, or from another admin or factory, is 409', async () => {
  const f = await fixture(), cotton = await f.insertProduct(), sent = body([row(cotton)]);
  assert.equal((await f.call(path, sent)).status, 201);
  const again = await f.call(path, sent);
  assert.equal(again.status, 200); assert.equal(again.data.replayed, true); assert.equal(again.data.import.grams, 250_000);
  assert.equal(count(f, 'movements'), 1);
  const other = await f.call(path, { ...sent, rows: [row(cotton, { grams: 260_000 })] });
  assert.equal(other.status, 409); assert.equal(other.data.import, undefined);
  const colleague = await f.call(path, sent, 'Bilal');
  assert.equal(colleague.status, 409); assert.equal(colleague.data.import, undefined);
  const second = crypto.randomUUID();
  f.sql.prepare('INSERT INTO workspaces(id,name,created_at) VALUES(?,?,?)').run(second, 'Second Mill', Date.now());
  f.sql.prepare("UPDATE users SET workspace_id=? WHERE name='Bilal'").run(second);
  const theirs = await f.call(path, sent, 'Bilal');
  assert.equal(theirs.status, 409); assert.equal(theirs.data.import, undefined);
  assert.equal(count(f, 'movements'), 1); assert.equal(count(f, 'lots'), 1);
});

test('a material that already has stock is refused, and then nothing in the list is saved (all or nothing)', async () => {
  const f = await fixture(), fresh = await f.insertProduct();
  const finishedLot = await f.addFinished({ grams: 5000 });
  const stocked = f.sql.prepare('SELECT product_id FROM lots WHERE id=?').get(finishedLot).product_id;
  const refused = await f.call(path, body([row(fresh), row(stocked)]));
  assert.equal(refused.status, 409); assert.equal(refused.data.error, HAS_STOCK); assert.equal(refused.data.code, 'HAS_STOCK');
  assert.equal(lotsOf(f, fresh).length, 0);
  // A second opening for a material is refused the same way.
  assert.equal((await f.call(path, body([row(fresh)]))).status, 201);
  const twice = await f.call(path, body([row(fresh, { batch: 'MORE' })]));
  assert.equal(twice.status, 409); assert.equal(twice.data.code, 'HAS_STOCK');
  assert.equal(lotsOf(f, fresh).length, 1);
  // Another factory's material is not found.
  assert.equal((await f.call(path, body([row(crypto.randomUUID())]))).status, 404);
});

test('two imports of one material sent at the same moment: one is saved, the other is 409', async () => {
  const f = await fixture(), cotton = await f.insertProduct();
  const answers = await Promise.all([f.call(path, body([row(cotton, { batch: 'A' })])), f.call(path, body([row(cotton, { batch: 'B' })]))]);
  assert.deepEqual(answers.map(a => a.status).sort(), [201, 409]);
  assert.equal(lotsOf(f, cotton).length, 1); assert.equal(count(f, 'movements'), 1);
});

test('a failed save is a 5xx and saves nothing; the same request sent again saves it once', async () => {
  const f = await fixture(), cotton = await f.insertProduct(), denim = await f.insertProduct(), sent = body([row(cotton), row(denim, { stage: 'finished' })]);
  await f.call('/workspace');
  const batch = f.env.DB.batch;
  f.env.DB.batch = async () => { throw new Error('D1_ERROR: Network connection lost'); };
  const failed = await f.call(path, sent);
  assert.ok(failed.status >= 500, `${failed.status} ${failed.text}`);
  assert.equal(count(f, 'lots'), 0); assert.equal(count(f, 'movements'), 0);
  f.env.DB.batch = batch;
  assert.equal((await f.call(path, sent)).status, 201);
  assert.equal(count(f, 'movements'), 2);
  // A row that fails inside the batch rolls back the rows before it (a real transaction, not a mock).
  const third = await f.insertProduct();
  f.sql.exec("CREATE TEMP TRIGGER fail_second BEFORE INSERT ON stock_deltas WHEN (SELECT COUNT(*) FROM stock_deltas)>=3 BEGIN SELECT RAISE(ABORT,'disk full'); END");
  const half = await f.call(path, body([row(third, { batch: 'X1' }), row(third, { batch: 'X2' })]));
  assert.ok(half.status >= 500, `${half.status} ${half.text}`);
  assert.equal(lotsOf(f, third).length, 0); assert.equal(count(f, 'movements'), 2);
});

test('each row is checked: stage, weight, a repeated batch, too many rows; formula signs are removed', async () => {
  const f = await fixture(), cotton = await f.insertProduct();
  const refused = async rows => (await f.call(path, body(rows))).status;
  assert.equal(await refused([row(cotton, { stage: 'wip' })]), 422);
  assert.equal(await refused([row(cotton, { grams: 0 })]), 422);
  assert.equal(await refused([row(cotton, { grams: 1.5 })]), 422);
  assert.equal(await refused([row(cotton, { cost: -1 })]), 422);
  assert.equal(await refused([row(cotton, { batch: 'A' }), row(cotton, { batch: 'a' })]), 422);
  assert.equal(await refused([row(cotton).slice(0, 7)]), 422);
  assert.equal(await refused([]), 422);
  assert.equal(await refused(Array.from({ length: 501 }, (_, i) => row(cotton, { batch: `B${i}` }))), 422);
  assert.equal((await f.call(path, { ...body([row(cotton)]), workspaceId: 'x' })).status, 422);
  assert.equal(count(f, 'lots'), 0);
  assert.equal((await f.call(path, body([row(cotton, { batch: '=HYPERLINK("x")', location: '+Godown\u202e 1' })]))).status, 201);
  const [lot] = lotsOf(f, cotton);
  assert.equal(lot.batch, 'HYPERLINK("x")');
  assert.equal(f.sql.prepare('SELECT note FROM movements WHERE lot_id=?').get(lot.id).note, 'Godown 1');
});

test(`at most ${OPENING_HOURLY} rows per admin in an hour`, async () => {
  const f = await fixture(), now = Date.now();
  f.sql.prepare("INSERT INTO erp_audit_events(id,workspace_id,actor_id,actor_type,action,record_id,detail_json,created_at,actor_role,object_type,created_by,status,updated_at) VALUES(?,?,?,'staff','stock.opening_imported',?,?,?,'admin','inventory',?,'recorded',?)")
    .run(crypto.randomUUID(), f.workspaceId, f.adminId, crypto.randomUUID(), JSON.stringify({ rows: OPENING_HOURLY - 1 }), now - 1000, f.adminId, now);
  const a = await f.insertProduct(), b = await f.insertProduct();
  const refused = await f.call(path, body([row(a, { batch: '1' }), row(a, { batch: '2' })]));
  assert.equal(refused.status, 429); assert.match(refused.data.error, /Wait an hour/);
  assert.equal((await f.call(path, body([row(a)]))).status, 201);
  // Another admin has their own count.
  assert.equal((await f.call(path, body([row(b)]), 'Bilal')).status, 201);
});

test('opening stock does not count toward the supervisor\'s 24-hour adjustment total, and can go to production', async () => {
  const f = await fixture(), cotton = await f.insertProduct();
  f.setThreshold('inventory_adjustment', 10_000);
  assert.equal((await f.call(path, body([row(cotton, { grams: 500_000 })]))).status, 201);
  const [lot] = lotsOf(f, cotton);
  // The admin who brought in 500 kg writes 2 kg off the same batch and stage: it applies at once (201), because the opening
  // is not an adjustment of theirs (counted, 502 kg would meet the 10 kg limit and wait for another admin: 202).
  const writeOff = await f.call('/erp/stock/adjustments', { id: crypto.randomUUID(), lotId: lot.id, stage: 'raw', kind: 'write_off', deltaGrams: -2000, reason: 'Wet cones found', interventionReason: 'Supervisor is on leave today' });
  assert.equal(writeOff.status, 201, writeOff.text);
  // The limit itself still works: 12 kg more from the admin waits for approval.
  assert.equal((await f.call('/erp/stock/adjustments', { id: crypto.randomUUID(), lotId: lot.id, stage: 'raw', kind: 'write_off', deltaGrams: -12_000, reason: 'Wet cones found', interventionReason: 'Supervisor is on leave today' })).status, 202);
  const produced = await f.call('/erp/stock/production', { id: crypto.randomUUID(), lotId: lot.id, grams: 100_000 }, 'Saima');
  assert.equal(produced.status, 201, produced.text);
  assert.equal(grams(f, lot.id, 'raw'), 398_000);
  // The opening entry is not a finished-batch entry, so the batch reversal does not take it.
  const opening = f.sql.prepare("SELECT id FROM movements WHERE request_hash LIKE 'source:opening:%'").get().id;
  assert.equal((await f.call('/erp/stock/batches/reverse', { id: crypto.randomUUID(), movementId: opening, reason: 'Typed wrong' }, 'Saima')).status, 404);
});

test('the same request id in other letter case is the same id: never a 5xx that no retry can fix', async () => {
  const f = await fixture(), cotton = await f.insertProduct(), denim = await f.insertProduct();
  const id = crypto.randomUUID();
  assert.equal((await f.call(path, { id, pin: PIN, rows: [row(cotton)] })).status, 201);
  // Another list sent with the id in capitals: the id is taken (409), not a failed batch (5xx) the app would retry forever.
  const upper = await f.call(path, { id: id.toUpperCase(), pin: PIN, rows: [row(denim)] });
  assert.equal(upper.status, 409, upper.text);
  // The same list with the id in capitals is the same import sent again.
  const again = await f.call(path, { id: id.toUpperCase(), pin: PIN, rows: [row(cotton)] });
  assert.equal(again.status, 200, again.text); assert.equal(again.data.replayed, true);
  assert.equal(count(f, 'movements'), 1); assert.equal(lotsOf(f, denim).length, 0);
});

test('a batch named like a delivery still waiting for inspection is refused, so that delivery can still be received', async () => {
  const f = await fixture();
  const { inspectionId, productId } = await f.submitted({ acceptedMilli: 1000 });
  const reference = f.sql.prepare('SELECT l.reference FROM qc_inspections i JOIN qc_lots l ON l.id=i.lot_id WHERE i.id=?').get(inspectionId).reference;
  const refused = await f.call(path, body([row(productId, { batch: reference })]));
  assert.equal(refused.status, 409, refused.text); assert.equal(refused.data.code, 'LOT_REFERENCE');
  assert.equal(lotsOf(f, productId).length, 0);
  // The delivery is received as usual; another batch name for the opening stock is fine.
  const accepted = await f.call('/erp/qc/reports/decide', { pin: PIN, inspectionId, decision: 'accept' }, 'Saima');
  assert.equal(accepted.status, 200, accepted.text);
  const other = await f.insertProduct();
  assert.equal((await f.call(path, body([row(other, { batch: reference })]))).status, 201);
});

test('two imports sent at the same moment cannot pass the hourly limit together', async () => {
  const f = await fixture(), a = await f.insertProduct(), b = await f.insertProduct();
  const many = productId => Array.from({ length: 300 }, (_, i) => row(productId, { batch: `B${i}`, grams: 1000 }));
  // Both requests pass every check before either import batch runs (as two Workers can): each waits for the other's.
  const batch = f.env.DB.batch.bind(f.env.DB);
  let waiting = 0, release;
  const both = new Promise(resolve => { release = resolve; });
  f.env.DB.batch = async statements => { if (statements.length > 5) { if (++waiting === 2) release(); await both; } return batch(statements); };
  const answers = await Promise.all([f.call(path, body(many(a))), f.call(path, body(many(b)))]);
  f.env.DB.batch = batch;
  assert.deepEqual(answers.map(x => x.status).sort(), [201, 429], answers.map(x => x.text).join(' | '));
  assert.equal(count(f, 'movements'), 300);
});

test('the preview reads every delivery not yet received, rejected ones too, so it refuses what the server refuses', async () => {
  // Review 27 Dec: the preview knew only the deliveries still waiting for inspection, while the server refuses a batch
  // named like any delivery of that material not yet received into stock, a rejected one included (409 LOT_REFERENCE).
  const f = await fixture();
  const refOf = inspectionId => f.sql.prepare('SELECT l.reference FROM qc_inspections i JOIN qc_lots l ON l.id=i.lot_id WHERE i.id=?').get(inspectionId).reference;
  const rejected = await f.submitted({ acceptedMilli: 1000 });
  assert.equal((await f.call('/erp/qc/reports/decide', { pin: PIN, inspectionId: rejected.inspectionId, decision: 'reject', reason: 'The photos do not show the lot label' }, 'Saima')).status, 200);
  const waiting = await f.submitted({ acceptedMilli: 1000 });
  const productId = rejected.productId;
  const refused = await f.call(path, body([row(productId, { batch: refOf(rejected.inspectionId) })]));
  assert.equal(refused.status, 409, refused.text); assert.equal(refused.data.code, 'LOT_REFERENCE');
  const listed = await f.call(path);
  assert.equal(listed.status, 200, listed.text);
  assert.deepEqual(listed.data.references.map(r => [r.product_id, r.reference]).sort(), [[productId, refOf(rejected.inspectionId)], [productId, refOf(waiting.inspectionId)]].sort());
  assert.deepEqual(Object.keys(listed.data.references[0]).sort(), ['product_id', 'reference']);
  // Only an admin brings in opening stock, so only an admin reads them.
  for (const name of ['Saima', 'Pervaiz']) assert.equal((await f.call(path, undefined, name)).status, 403, name);
  // Once the material has stock it takes no opening stock, so its deliveries are no longer listed.
  assert.equal((await f.call('/erp/qc/reports/decide', { pin: PIN, inspectionId: waiting.inspectionId, decision: 'accept' }, 'Saima')).status, 200);
  assert.deepEqual((await f.call(path)).data.references, []);
});

test('the workspace marks each opening batch with when and by whom it came in, past the latest 100 movements too', async () => {
  // Review 27 Dec: the batch page called opening stock "inspected" and "QC approved", and Analytics aged it from the
  // import day. Both read the workspace, whose movements are only the latest 100, so the mark comes with the batch.
  const f = await fixture(), cotton = await f.insertProduct();
  const finished = await f.addFinished();
  const sent = body(Array.from({ length: 120 }, (_, i) => row(cotton, { batch: `B${i}`, grams: 1000 })));
  assert.equal((await f.call(path, sent)).status, 201);
  const { lots, movements } = (await f.call('/workspace', undefined, 'Saima')).data;
  const move = f.sql.prepare("SELECT created_at,actor_name FROM movements WHERE request_hash LIKE 'source:opening:%' LIMIT 1").get();
  const opening = lots.filter(l => l.product_id === cotton);
  assert.equal(opening.length, 120);
  assert.ok(opening.some(l => !movements.some(m => m.lot_id === l.id)), 'some opening batches are past the latest 100 movements');
  for (const lot of opening) assert.deepEqual([lot.opening_at, lot.opening_by], [move.created_at, move.actor_name]);
  assert.deepEqual([lots.find(l => l.id === finished).opening_at, lots.find(l => l.id === finished).opening_by], [null, null]);
});
