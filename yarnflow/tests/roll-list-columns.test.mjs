// The roll lists (Home, the batch page) select only the columns they show, never a roll's body (security review,
// 22 Dec 2026; SECURITY.md 3.9a). A body may legally be close to 1 MB and rolls cannot be deleted, so a list that read
// every body would pull hundreds of MB into the Worker and fail for the whole factory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portalFixture } from './portal-fixture.mjs';
import { rollRequest } from './roll-fixture.mjs';

test('the roll lists read no body from the database and answer the same items as the single-roll view', async () => {
  const f = await portalFixture();
  await f.person('Qasim', 'quality_inspector'); await f.person('Sana', 'sales_manager');
  const lotId = await f.addFinished();
  const batch = f.sql.prepare('SELECT batch FROM lots WHERE id=?').get(lotId).batch;
  // A large but valid body: free-form scanner details of 10 objects × 40 keys × 2000 characters, about 800 KB per roll.
  const machines = Array.from({ length: 10 }, (_, m) => Object.fromEntries(Array.from({ length: 40 }, (_, k) => [`k${k}`, String(m).repeat(2000)])));
  const ids = [];
  for (let i = 0; i < 3; i++) {
    const sent = rollRequest({ lot: { id: lotId, code: batch }, rollNo: String(1040 + i), finishedAt: Date.now() - 1000 * (i + 1), extra: { machines } });
    const saved = await f.call('/rolls', sent, 'Qasim');
    assert.equal(saved.status, 201, saved.text);
    ids.push(sent.id);
  }
  assert.ok(f.sql.prepare('SELECT SUM(length(body)) AS n FROM roll_inspections').get().n > 2_000_000);

  // Watch what the roll queries hand back to the Worker.
  const read = [];
  const prepare = f.env.DB.prepare;
  f.env.DB.prepare = sql => {
    const wrap = statement => ({
      ...statement,
      bind: (...values) => wrap(statement.bind(...values)),
      all: async () => { const result = await statement.all(); if (/roll_inspections/.test(sql)) read.push({ sql, rows: result.results }); return result; },
    });
    return wrap(prepare(sql));
  };
  const all = await f.call('/rolls', undefined, 'Sana');
  const forLot = await f.call(`/rolls?lot=${lotId}`, undefined, 'Sana');
  f.env.DB.prepare = prepare;
  assert.equal(all.status, 200); assert.equal(forLot.status, 200);
  assert.equal(read.length, 2, 'both list routes query the rolls');
  for (const { sql, rows } of read) {
    assert.equal(rows.length, 3);
    for (const row of rows) assert.ok(!('body' in row), `list query read the body: ${sql}`);
    assert.ok(JSON.stringify(rows).length < 10_000, 'list rows are small');
  }

  // The list items are exactly what the single-roll view (which reads the whole row) gives for each roll.
  assert.deepEqual(all.data.rolls.map(r => r.id), ids);
  assert.deepEqual(forLot.data.rolls, all.data.rolls);
  for (const item of all.data.rolls) {
    const one = await f.call(`/rolls/${item.id}`, undefined, 'Sana');
    assert.equal(one.status, 200);
    assert.deepEqual(item, one.data.roll);
  }
  assert.deepEqual(Object.keys(all.data.rolls[0]).sort(), ['defects', 'fabric', 'finishedAt', 'flaggedM', 'grade', 'id', 'inspectedM', 'inspector', 'lengthM', 'lotCode', 'lotId', 'per100m2', 'per100yd2', 'rollId', 'rollNo', 'savedAt', 'supersededBy', 'supersedes'].sort());
});
