import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adjustProblems, finishedProblems, kgToGrams, productProblems, productionProblems, textProblem, weightProblem } from '../src/stock-validation.ts';

const english = (problems: [string, string][]) => problems.map(([en]) => en);

test('kgToGrams accepts exactly what gramsFromKg accepts', () => {
  assert.equal(kgToGrams('12.5'), 12_500);
  assert.equal(kgToGrams(' 0.001 '), 1);
  for (const bad of ['', '0', '0.000', '-5', '--50', '1.2345', '1,5', '1e3', 'abc', '9000000000.001']) assert.equal(kgToGrams(bad), null, bad);
  assert.equal(kgToGrams('9000000000'), 9_000_000_000_000);
});

test('weight messages are plain and specific (audit U2: "--50 kg" and the misleading decimals message)', () => {
  assert.equal(weightProblem('--50')?.[0], 'Weight must be more than 0.');
  assert.equal(weightProblem('-5')?.[0], 'Weight must be more than 0.');
  assert.equal(weightProblem('0')?.[0], 'Weight must be more than 0.');
  assert.equal(weightProblem('')?.[0], 'Enter the weight in kg.');
  assert.match(weightProblem('1.2345')![0], /up to 3 decimals/);
  assert.match(weightProblem('9000000001')![0], /at most 9,000,000,000 kg/);
  assert.equal(weightProblem('12.5'), null);
  for (const value of ['--50', '0', '', 'x']) assert.ok(weightProblem(value)![1].length > 0, 'Urdu present');
});

test('text rules trim like the server and refuse the same control characters', () => {
  assert.equal(textProblem('    ', ['Reason', 'وجہ'], 5, 1000, 'multiline')?.[0], 'Reason is required.');
  assert.equal(textProblem(' abcd ', ['Reason', 'وجہ'], 5, 1000, 'multiline')?.[0], 'Reason must be at least 5 characters.');
  assert.equal(textProblem('line one\nline two', ['Reason', 'وجہ'], 5, 1000, 'multiline'), null);
  assert.equal(textProblem('line one\nline two', ['Notes', 'نوٹس'], 0, 1000, 'line')?.[0], 'Notes must be on one line.');
  assert.equal(textProblem('', ['Notes', 'نوٹس'], 0, 1000, 'line'), null);
  assert.equal(textProblem('a'.repeat(1001), ['Notes', 'نوٹس'], 0, 1000, 'line')?.[0], 'Notes must be at most 1000 characters.');
});

test('adjust stock lists every problem at once and mirrors the server balance rules', () => {
  const base = { lotId: 'L1', kg: '5', reason: 'Damaged in rain', change: 'write_off', stage: 'raw', availableGrams: 10_000, isAdmin: false, intervention: '' };
  assert.deepEqual(adjustProblems(base), []);
  assert.deepEqual(english(adjustProblems({ ...base, lotId: '', kg: '--50', reason: 'bad' })), ['Choose a batch.', 'Weight must be more than 0.', 'Reason must be at least 5 characters.']);
  // The on-screen balance can be stale and the server replays a sent ID before checking stock, so the client never blocks on balance.
  assert.deepEqual(adjustProblems({ ...base, kg: '11' }), []);
  assert.deepEqual(adjustProblems({ ...base, availableGrams: 0 }), []);
  // Adding stock has no ceiling from the balance.
  assert.deepEqual(adjustProblems({ ...base, change: 'add', kg: '500', availableGrams: 0 }), []);
  // An admin also gives the intervention reason (5–1000 characters).
  assert.deepEqual(english(adjustProblems({ ...base, isAdmin: true, intervention: 'no' })), ['The reason for stepping in must be at least 5 characters.']);
});

test('finished goods, materials and production follow their own server handlers', () => {
  const finished = { productId: 'P1', batch: 'LOT-1', kg: '40', cartons: '0', cones: '0', note: '', isAdmin: false, intervention: '' };
  assert.deepEqual(finishedProblems(finished), []);
  assert.deepEqual(english(finishedProblems({ ...finished, batch: ' ', cartons: '1.5', cones: '-1', note: 'a\nb' })),
    ['Batch / dye lot is required.', 'Cartons must be a whole number, 0 or more.', 'Cones must be a whole number, 0 or more.', 'Notes must be on one line.']);
  assert.deepEqual(english(productProblems({ name: 'C', sku: '', barcode: '  ', isAdmin: false, intervention: '' })),
    ['Material name must be at least 2 characters.', 'SKU is required.', 'Product barcode is required.']);
  assert.deepEqual(productProblems({ name: 'Cotton 30/1', sku: 'COT-30', barcode: '', isAdmin: false, intervention: '' }), []);
  assert.deepEqual(english(productionProblems({ kg: '12', availableGrams: 10_000, finishing: false, note: '', isAdmin: false, reason: '' })), ['Only 10 kg of raw stock is on hand for this batch.']);
  assert.deepEqual(productionProblems({ kg: '10', availableGrams: 10_000, finishing: true, note: 'ok', isAdmin: true, reason: 'Supervisor away' }), []);
});

test('a production note with a trailing line break is judged as the trimmed text the form sends', () => {
  assert.deepEqual(productionProblems({ kg: '1', availableGrams: 10_000, finishing: false, note: 'Shift complete\n', isAdmin: false, reason: '' }), []);
});

test('each problem names the form control it is about, so the form can mark that field and link to it (review M3)', () => {
  const fields = (problems: readonly (readonly [string, string, string?])[]) => problems.map(problem => problem[2]);
  assert.deepEqual(fields(adjustProblems({ lotId: '', kg: '--50', reason: 'bad', change: 'remove', stage: 'raw', availableGrams: 0, isAdmin: true, intervention: '' })), ['lotId', 'kg', 'reason', 'intervention']);
  assert.deepEqual(fields(finishedProblems({ productId: '', batch: '', kg: '0', cartons: 'x', cones: 'y', note: 'a\nb', isAdmin: false, intervention: '' })), ['productId', 'batch', 'kg', 'cartons', 'cones', 'note']);
  assert.deepEqual(fields(productionProblems({ kg: '-1', availableGrams: 10_000, finishing: false, note: 'a\nb', isAdmin: false, reason: '' })), ['kg', 'note']);
});
