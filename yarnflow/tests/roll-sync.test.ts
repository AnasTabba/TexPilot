// The phone's side of saving rolls to the factory (src/scanner/roll/roll-sync-core.ts, roll-factory.ts): what is queued,
// what a run does with each answer, and how the batch page and Home merge the factory's rolls with the phone's.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { BOOK_KEY, dataUrlBytes, due, queued, readBook, runSync, saveState, type SendResult, type UploadRequest } from '../src/scanner/roll/roll-sync-core.ts';
import { cleanFactoryBody, mergeLotRolls, mergeTally, type FactoryRoll } from '../src/scanner/roll/roll-factory.ts';
import { scoreRoll } from '../server/rolls.mjs';
import { summarize } from '../src/scanner/roll/roll-summary.ts';
import { flaggedMetres } from '../src/scanner/roll/roll-tally.ts';
import type { Roll } from '../src/scanner/roll/roll-store.ts';
import type { LotRoll } from '../src/scanner/roll/roll-lot.ts';

const store = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); },
} });
beforeEach(() => store.clear());

const roll = (over: Partial<Roll> = {}): Roll => ({
  id: 'r1', sample: false, rollNo: '24-118', fabric: 'Denim', lengthM: 100, width: 58, widthUnit: 'in', fieldCm: 60,
  limits: { a: 20, b: 28, c: 40 }, inspectedM: 98, status: 'done', inspector: 'Qasim', createdAt: 1, updatedAt: 5,
  finishedAt: 5, stops: [{ id: 's1', metre: 3, photo: 'data:image/jpeg;base64,/9j/', ratio: 1.3, regions: [], scanId: 'x', at: 2 }], defects: [], ...over,
});
const summary = () => ({ grade: 'A' as const, per100m2: 1, per100yd2: 1, defects: 0, flaggedM: 0 });
const shrink = async (p: string) => p;

/** A fake factory: answers each send from a script, and records what was sent. */
function factory(...answers: ((r: UploadRequest) => SendResult)[]) {
  const sent: UploadRequest[] = [];
  return { sent, send: async (r: UploadRequest) => { sent.push(r); return (answers.shift() ?? (q => ({ status: 201, roll: { id: q.id, finishedAt: q.roll.finishedAt! } })))(r); } };
}

test('queued: real finished rolls only; never a sample or an open roll; again when finished again', () => {
  assert.equal(queued(roll(), undefined), true);
  assert.equal(queued(roll({ sample: true }), undefined), false);
  assert.equal(queued(roll({ status: 'open', finishedAt: null }), undefined), false);
  assert.equal(queued(roll(), { savedId: 'r1', savedFinishedAt: 5 }), false);
  assert.equal(queued(roll({ finishedAt: 9 }), { savedId: 'r1', savedFinishedAt: 5 }), true);
  assert.equal(due(roll(), { refused: { finishedAt: 5, status: 404, code: '' } }), false);
  assert.equal(due(roll({ finishedAt: 9 }), { refused: { finishedAt: 5, status: 404, code: '' } }), true);
});

test('a run saves each roll once, with its first id; a later finish goes as a correction of the saved one', async () => {
  const f = factory();
  const rolls = [roll(), roll({ id: 'r2', sample: true }), roll({ id: 'r3', status: 'open', finishedAt: null })];
  assert.deepEqual(await runSync({ who: 'Qasim', list: async () => rolls, send: f.send, summary, shrink, now: () => 7 }), { saved: 1, pause: null });
  assert.deepEqual(f.sent.map(r => [r.id, r.supersedes]), [['r1', undefined]]);
  assert.deepEqual(readBook().r1, { savedId: 'r1', savedFinishedAt: 5, syncedAt: 7 });
  // Nothing more to send.
  await runSync({ who: 'Qasim', list: async () => rolls, send: f.send, summary, shrink });
  assert.equal(f.sent.length, 1);
  // Reopened, edited and finished again: a new row that replaces the saved one.
  rolls[0] = roll({ finishedAt: 20 });
  await runSync({ who: 'Qasim', list: async () => rolls, send: f.send, summary, shrink });
  assert.deepEqual(f.sent.map(r => [r.id, r.supersedes]).at(-1), ['r1.20', 'r1']);
  assert.equal(readBook().r1.savedId, 'r1.20');
});

test('no signal, a database without the roll table, or a lapsed sign-in: the roll stays queued and the run stops quietly', async () => {
  for (const [answer, pause] of [[{ status: 0 }, 'offline'], [{ status: 503, code: 'ROLLS_NOT_READY' }, 'not-ready'], [{ status: 401 }, 'signed-out'], [{ status: 502 }, 'offline']] as const) {
    store.clear();
    const f = factory(() => answer, () => answer);
    const result = await runSync({ who: 'Qasim', list: async () => [roll(), roll({ id: 'r2' })], send: f.send, summary, shrink });
    assert.deepEqual(result, { saved: 0, pause });
    assert.equal(f.sent.length, 1, 'stops at the first roll');
    assert.equal(queued(roll(), readBook().r1), true);
    assert.equal(due(roll(), readBook().r1), true, 'tried again next run');
    assert.deepEqual(saveState(roll(), readBook().r1, { busy: false, pause }), { kind: 'waiting', pause });
  }
});

test('a refusal is noted against that finished version; the other rolls still go', async () => {
  const f = factory(() => ({ status: 404 }));
  const result = await runSync({ who: 'Qasim', list: async () => [roll(), roll({ id: 'r2', finishedAt: 6 })], send: f.send, summary, shrink });
  assert.deepEqual(result, { saved: 1, pause: null });
  assert.deepEqual(readBook().r1.refused, { finishedAt: 5, status: 404, code: '' });
  assert.equal(saveState(roll(), readBook().r1, { busy: false, pause: null }).kind, 'refused');
  assert.equal(saveState(roll({ id: 'r2', finishedAt: 6 }), readBook().r2, { busy: false, pause: null }).kind, 'saved');
});

test('only the signed-in person’s rolls are sent from a shared phone', async () => {
  const f = factory();
  await runSync({ who: 'Saima', list: async () => [roll(), roll({ id: 'r2', inspector: 'Saima' }), roll({ id: 'r3', inspector: '' })], send: f.send, summary, shrink });
  assert.deepEqual(f.sent.map(r => r.id).sort(), ['r2', 'r3']);
});

test('a phone that lost its book sends the first id, gets the older saved copy back, and corrects it', async () => {
  const f = factory(r => ({ status: 200, roll: { id: r.id, finishedAt: 5 } }));
  await runSync({ who: 'Qasim', list: async () => [roll({ finishedAt: 9 })], send: f.send, summary, shrink });
  assert.deepEqual(f.sent.map(r => [r.id, r.supersedes]), [['r1', undefined], ['r1.9', 'r1']]);
  assert.equal(readBook().r1.savedFinishedAt, 9);
  assert.ok(store.has(BOOK_KEY));
});

test('photos are shrunk for the factory, the phone keeps its own', async () => {
  const original = roll();
  const f = factory();
  await runSync({ who: 'Qasim', list: async () => [original], send: f.send, summary, shrink: async () => 'data:image/jpeg;base64,AAAA' });
  assert.equal(f.sent[0].roll.stops[0].photo, 'data:image/jpeg;base64,AAAA');
  assert.equal(original.stops[0].photo, 'data:image/jpeg;base64,/9j/');
  assert.equal(dataUrlBytes('data:image/jpeg;base64,AAAA'), 3);
  assert.equal(dataUrlBytes('data:image/jpeg;base64,AA=='), 1);
});

const saved = (over: Partial<FactoryRoll> = {}): FactoryRoll => ({
  id: 'f1', rollId: 'f1', lotId: 'lot', lotCode: 'B-1', rollNo: '9', fabric: 'Twill', lengthM: 50, inspectedM: 48, per100m2: 2, per100yd2: 1.7, grade: 'B',
  defects: 3, flaggedM: 0.75, inspector: 'Saima', finishedAt: 100, savedAt: 101, supersedes: null, supersededBy: null, ...over,
});
test('the batch page: this phone’s copy wins, the factory adds the rest; without the factory, the phone’s rolls as before', () => {
  const local: LotRoll[] = [{ id: 'r1', rollNo: '1', fabric: '', lengthM: 10, grade: 'A', per100yd2: 1, status: 'open', sample: false, updatedAt: 50 }];
  const merged = mergeLotRolls(local, [saved(), saved({ id: 'r1.7', rollId: 'r1', grade: 'R', finishedAt: 200 })]);
  assert.deepEqual(merged.map(r => [r.id, r.status, !!r.fromFactory]), [['f1', 'done', true], ['r1', 'open', false]]);
  assert.deepEqual(mergeLotRolls(local, null), local);
});
test('Home: factory rolls this phone does not have are added to the phone’s tally', () => {
  const localTally = { rolls: 1, metres: 98, faults: 2, flaggedM: 0.5 };
  assert.deepEqual(mergeTally(localTally, [roll()], [saved(), saved({ id: 'r1', rollId: 'r1' })]), { rolls: 2, metres: 146, faults: 5, flaggedM: 1.25 });
  assert.deepEqual(mergeTally(localTally, [roll()], null), localTally);
});

// ---- Adversarial review (SECURITY.md 3.9a). ----

test('a send that finds another person signed in (a shared phone changed hands mid-run) pauses; the roll is not marked refused', async () => {
  const f = factory(() => ({ status: 403, code: 'ROLL_OTHER_INSPECTOR' }));
  const result = await runSync({ who: 'Qasim', list: async () => [roll(), roll({ id: 'r2' })], send: f.send, summary, shrink });
  assert.deepEqual(result, { saved: 0, pause: 'signed-out' });
  assert.equal(f.sent.length, 1);
  assert.equal(due(roll(), readBook().r1), true, 'sent again when Qasim is signed in');
});

test('a run stops before the next send once its person has signed out', async () => {
  let signedIn = true;
  const f = factory(r => { signedIn = false; return { status: 201, roll: { id: r.id, finishedAt: r.roll.finishedAt! } }; });
  const result = await runSync({ who: 'Qasim', list: async () => [roll(), roll({ id: 'r2', finishedAt: 6 })], send: f.send, summary, shrink, active: () => signedIn });
  assert.deepEqual(result, { saved: 1, pause: 'signed-out' });
  assert.deepEqual(f.sent.map(r => r.id), ['r1']);
});

test('the factory works out a roll\'s score exactly as the phone does', () => {
  const defect = (id: string, metre: number, points: 1 | 2 | 3 | 4 | null, status: 'open' | 'confirmed' | 'dismissed' = 'confirmed', sizeCm?: number) =>
    ({ id, metre, points, suggested: 2 as const, type: 'slub' as const, source: 'hand' as const, status, ...(sizeCm ? { sizeCm } : {}) });
  const rolls = [
    roll(),
    roll({ defects: [defect('a', 3, 4), defect('b', 3.2, 3), defect('c', 50, 2, 'open'), defect('d', 70, null), defect('e', 99.9, 1, 'confirmed', 80)] }),
    roll({ widthUnit: 'cm', width: 150, inspectedM: null, limits: { a: 1, b: 2, c: 3 }, defects: Array.from({ length: 30 }, (_, i) => defect(`x${i}`, i * 2.7, 3)) }),
  ];
  for (const r of rolls) {
    const s = summarize(r);
    assert.deepEqual(scoreRoll(r), { grade: s.grade, per100m2: s.per100m2, per100yd2: s.per100yd2, defects: s.confirmed.length, flaggedM: flaggedMetres(r) });
  }
});

test('a roll read from the factory is checked before the report draws it: malformed parts are left out', () => {
  const body = { ...roll(), stops: [...roll().stops, { id: 7, metre: 'x' }, null], defects: [{ id: 'd', metre: 2, status: 'confirmed', points: 4, suggested: 4, source: 'hand', type: 'hole' }, { id: 'e' }],
    graded: { key: 'k', at: 1, report: { roll_id: 'r1', grade: 'not a grade' }, sampleFrames: [] }, lot: { code: 42 }, extra: '<b>x</b>' };
  const clean = cleanFactoryBody(body, 'r1')!;
  assert.deepEqual(clean.stops.map(s => s.id), ['s1']);
  assert.deepEqual(clean.defects.map(d => d.id), ['d']);
  assert.equal(clean.graded, undefined);
  assert.equal(clean.lot, undefined);
  assert.ok(!('extra' in clean));
  assert.equal(cleanFactoryBody({ ...roll(), id: 'other' }, 'r1'), null, 'another roll than the one asked for');
  assert.equal(cleanFactoryBody({ ...roll(), limits: { a: 'x' } }, 'r1'), null);
  assert.equal(cleanFactoryBody('<script>', 'r1'), null);
});
