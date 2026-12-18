import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRollKeeper, withGrade, type RollUpdate } from '../src/scanner/roll/roll-keeper.ts';
import type { Defect, Roll, ServerGrade, Stop } from '../src/scanner/roll/roll-store.ts';

const roll = (over: Partial<Roll> = {}): Roll => ({
  id: 'r1', sample: false, rollNo: '24-118', fabric: 'Denim', lengthM: 100, width: 58, widthUnit: 'in', fieldCm: 60,
  limits: { a: 20, b: 28, c: 40 }, inspectedM: null, status: 'open', inspector: 'Anas', createdAt: 1, updatedAt: 1,
  finishedAt: null, stops: [], defects: [], ...over,
});
const stop = (id: string, metre: number): Stop => ({ id, metre, photo: 'data:image/jpeg;base64,', ratio: 1.33, regions: [], scanId: `scan-${id}`, at: metre });
const mark = (id: string, stopId: string): Defect => ({ id, stopId, region: 0, metre: 10, type: null, points: null, suggested: 1, source: 'ai', status: 'open' });
const grade = (key: string): ServerGrade => ({ key, at: 5, report: {} as ServerGrade['report'] });

/** A stand-in for RollApp: React draws the roll only when `render()` runs (a later task), and storage is the phone's
 * IndexedDB, a write at a time. The screen's callbacks see `rendered`, the roll from the last render. */
function app(start: Roll) {
  const stored: Roll[] = [];
  let pending: Roll | null = start;
  let rendered = start;
  const keeper = createRollKeeper({ show: r => { pending = r; }, store: async r => { await Promise.resolve(); stored.push(r); } });
  keeper.load(start);
  const save = (update: RollUpdate) => { keeper.update(rendered.id, update); };
  return {
    keeper, save, stored,
    get rendered() { return rendered; },
    render() { if (pending) rendered = pending; },
    async stored_last() { await keeper.stored(); return stored[stored.length - 1]; },
  };
}

const addPhoto = (s: Stop, marks: Defect[] = []): RollUpdate => now => ({ ...now, stops: [...now.stops, s], defects: [...now.defects, ...marks], updatedAt: 2 });

test('a grade answer that lands right after a new photo, before the screen redraws, keeps the photo', async () => {
  const a = app(roll({ stops: [stop('s1', 10)] }));
  // The grade for one photo is on its way. The second photo is saved...
  a.save(addPhoto(stop('s2', 20), [mark('m2', 's2')]));
  // ...and the grade answer arrives a few milliseconds later, before React has drawn the second photo.
  assert.equal(a.rendered.stops.length, 1, 'the screen has not redrawn yet');
  a.save(withGrade(grade('k1')));
  a.render();
  assert.deepEqual(a.rendered.stops.map(s => s.id), ['s1', 's2'], 'the photo is still on the roll on screen');
  assert.deepEqual(a.rendered.defects.map(d => d.id), ['m2'], 'and its marks');
  assert.equal(a.rendered.graded?.key, 'k1', 'and the grade is kept too');
  const last = await a.stored_last();
  assert.deepEqual(last.stops.map(s => s.id), ['s1', 's2'], 'the phone keeps the photo after a reload');
  assert.equal(last.graded?.key, 'k1');
});

test('a photo that lands while a grade answer is being saved keeps the grade', async () => {
  const a = app(roll({ stops: [stop('s1', 10)] }));
  a.save(withGrade(grade('k1')));
  a.save(addPhoto(stop('s2', 20)));
  a.render();
  const last = await a.stored_last();
  assert.deepEqual(last.stops.map(s => s.id), ['s1', 's2']);
  assert.equal(last.graded?.key, 'k1');
});

test('confirmed marks, the batch and the fabric change all stay when they land between renders', async () => {
  const a = app(roll({ stops: [stop('s1', 10)], defects: [mark('m1', 's1')], faultFabric: 'denim-3x1' }));
  // Several changes from the same render: confirm a mark, link a batch, the scanner drops the fabric, a new photo.
  a.save(now => ({ ...now, defects: now.defects.map(d => d.id === 'm1' ? { ...d, status: 'confirmed', type: 'hole', points: 4 } : d) }));
  a.save(now => ({ ...now, lot: { id: 'lot-7', code: '24-118' } }));
  a.save(now => { const { faultFabric: _gone, ...rest } = now; return rest; });
  a.save(addPhoto(stop('s2', 20), [mark('m2', 's2')]));
  a.save(withGrade(grade('k2')));
  a.render();
  const last = await a.stored_last();
  for (const shown of [a.rendered, last]) {
    assert.deepEqual(shown.stops.map(s => s.id), ['s1', 's2']);
    assert.deepEqual(shown.defects.map(d => [d.id, d.status]), [['m1', 'confirmed'], ['m2', 'open']]);
    assert.equal(shown.lot?.code, '24-118');
    assert.equal('faultFabric' in shown, false);
    assert.equal(shown.graded?.key, 'k2');
  }
});

test('the phone stores the changes in the order they were made, so the last one wins', async () => {
  const order: string[] = [];
  const keeper = createRollKeeper({
    show: () => {},
    // The first write is slower than the second: they still land in order.
    store: async r => { await new Promise(done => setTimeout(done, r.stops.length === 1 ? 20 : 0)); order.push(r.stops.map(s => s.id).join(',')); },
  });
  keeper.load(roll());
  keeper.update('r1', addPhoto(stop('s1', 10)));
  keeper.update('r1', addPhoto(stop('s2', 20)));
  await keeper.stored();
  assert.deepEqual(order, ['s1', 's1,s2']);
});

test('a failed write does not stop the next one', async () => {
  const stored: string[] = [];
  const keeper = createRollKeeper({ show: () => {}, store: async r => { if (r.stops.length === 1) throw new Error('quota'); stored.push(r.stops.map(s => s.id).join(',')); } });
  keeper.load(roll());
  keeper.update('r1', addPhoto(stop('s1', 10)));
  keeper.update('r1', addPhoto(stop('s2', 20)));
  await keeper.stored();
  assert.deepEqual(stored, ['s1,s2']);
});

test('a late answer for a roll that is no longer open is never written over another roll', async () => {
  const shown: (Roll | null)[] = [];
  const stored: Roll[] = [];
  const keeper = createRollKeeper({ show: r => { shown.push(r); }, store: r => { stored.push(r); } });
  keeper.load(roll({ id: 'r2', rollNo: '24-119' }));
  assert.equal(keeper.update('r1', withGrade(grade('late'))), null);
  await keeper.stored();
  assert.equal(stored.length, 0);
  assert.equal(keeper.current()?.graded, undefined);
  assert.equal(shown.length, 1, 'only the load was drawn');
});

test('a change that leaves the roll as it is writes nothing', async () => {
  const stored: Roll[] = [];
  const keeper = createRollKeeper({ show: () => {}, store: r => { stored.push(r); } });
  keeper.load(roll());
  keeper.update('r1', now => now);
  keeper.update('r1', () => null);
  await keeper.stored();
  assert.equal(stored.length, 0);
});
