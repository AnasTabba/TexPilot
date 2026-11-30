import { test } from 'node:test';
import assert from 'node:assert/strict';
import { factoryDayStart, orderQuantityProblem, parseProcurementHash, procurementHash, quantityProblem, rfqProblems, type RfqValues } from '../src/procurement-rules.ts';
import { localFactoryInput } from '../src/erp-client.ts';

const now = Date.UTC(2026, 10, 25, 10, 0);
const good: RfqValues = { title: 'Cotton 30/1', categoryId: 'cotton', specifications: 'Combed ring-spun', qty: '100', unit: 'kg', deliveryLocation: 'Karachi', deadline: localFactoryInput(now + 2 * 86400000), delivery: localFactoryInput(now + 14 * 86400000), intervention: '' };
const check = (v: Partial<RfqValues>, needsIntervention = false) => rfqProblems({ ...good, ...v }, { now, needsIntervention, categoryIds: ['cotton'] });

test('a valid price request has no problems', () => assert.deepEqual(check({}), {}));

test('every server rule is reported at once, not one per save', () => {
 const problems = check({ title: 'ab', specifications: 'abc', qty: '--50', deliveryLocation: '', deadline: localFactoryInput(now - 2 * 86400000), delivery: localFactoryInput(now - 3 * 86400000) }, true);
 assert.deepEqual(Object.keys(problems).sort(), ['deadline', 'delivery', 'deliveryLocation', 'intervention', 'qty', 'specifications', 'title']);
});

test('quantity mirrors fixedInput(…, 3) and the server range 1..1e9 milli', () => {
 for (const ok of ['1', '0.001', '12.5', ' 100 ', '1000000']) assert.equal(quantityProblem(ok), null, ok);
 for (const bad of ['', '-5', '--50', '1,000', '1.2345', '0', '0.000', '1000000.001', 'abc']) assert.notEqual(quantityProblem(bad), null, bad);
});

test('delivery equal to the deadline is allowed; before it is not', () => {
 assert.equal(check({ delivery: good.deadline }).delivery, undefined);
 assert.match(check({ delivery: localFactoryInput(now + 86400000) }).delivery![0], /on or after the bid deadline/);
});

test('text rules: trimmed length, control characters, unknown category, intervention only for admins', () => {
 assert.ok(check({ title: '   ab   ' }).title);
 assert.ok(check({ title: 'Cotton\u0007' }).title);
 assert.equal(check({ specifications: 'line one\nline two' }).specifications, undefined);
 assert.ok(check({ categoryId: 'silk' }).categoryId);
 assert.equal(check({}).intervention, undefined);
 assert.ok(check({ intervention: 'abcd' }, true).intervention);
 assert.equal(check({ intervention: 'Purchase manager away' }, true).intervention, undefined);
});

test('order quantity must change, like the server', () => {
 assert.ok(orderQuantityProblem('10', 10000));
 assert.equal(orderQuantityProblem('12', 10000), null);
 assert.ok(orderQuantityProblem('1.2345', 10000));
});

test('procurement hash round-trips views and stages; old and record links still open', () => {
 assert.equal(procurementHash('board', 'bids'), '/procurement/buying/bids');
 assert.equal(procurementHash('suppliers', 'bids'), '/procurement/suppliers');
 assert.deepEqual(parseProcurementHash('#/procurement/buying/bids'), { view: 'board', stage: 'bids', recordId: '' });
 assert.deepEqual(parseProcurementHash('#/procurement/suppliers'), { view: 'suppliers', stage: null, recordId: '' });
 assert.deepEqual(parseProcurementHash('#/procurement'), { view: null, stage: null, recordId: '' });
 assert.deepEqual(parseProcurementHash('#/tracking'), { view: 'tracking', stage: null, recordId: '' });
 assert.deepEqual(parseProcurementHash('#/procurement/1b4e28ba-2fa1-11d2-883f-0016d3cca427'), { view: null, stage: null, recordId: '1b4e28ba-2fa1-11d2-883f-0016d3cca427' });
 assert.deepEqual(parseProcurementHash('#/procurement/buying/to-inspect/abc'), { view: 'board', stage: 'inspect', recordId: 'abc' });
 assert.deepEqual(parseProcurementHash('#/inventory/x'), { view: null, stage: null, recordId: '' });
 // Notification links written by src/routes.ts.
 assert.deepEqual(parseProcurementHash('#/procurement/board/order:abc'), { view: 'board', stage: null, recordId: 'order:abc' });
 assert.deepEqual(parseProcurementHash('#/procurement/suppliers/s1'), { view: 'suppliers', stage: null, recordId: 's1' });
 assert.deepEqual(parseProcurementHash('#/procurement/tracking/sh1'), { view: 'tracking', stage: null, recordId: 'sh1' });
});

test('a resent request (same ID) is not blocked by the client future-date check; the server replays it first', () => {
  const past = { deadline: '2020-01-01T10:00', delivery: '2020-01-02T10:00' };
  const first = rfqProblems({ ...good, ...past }, { now, needsIntervention: false, categoryIds: ['cotton'] });
  assert.ok(first.deadline && first.delivery, 'a first send still checks future dates');
  const retry = rfqProblems({ ...good, ...past }, { now, needsIntervention: false, categoryIds: ['cotton'], retry: true });
  assert.equal(retry.deadline, undefined); assert.equal(retry.delivery, undefined);
});

test('future-date checks are never stricter than the server: only dates before today (factory time) are flagged', () => {
 // now = 15:00 PKT on 25 Nov; earlier today is left to the server, whose clock decides.
 assert.equal(factoryDayStart(now), Date.UTC(2026, 10, 24, 19, 0));
 const earlierToday = localFactoryInput(now - 3600000);
 assert.equal(check({ deadline: earlierToday, delivery: good.delivery }).deadline, undefined);
 assert.equal(check({ deadline: earlierToday, delivery: earlierToday }).delivery, undefined);
 assert.match(check({ deadline: '2026-11-24T23:59', delivery: good.delivery }).deadline![0], /in the past/);
 // Delivery before the deadline is still refused, as on the server.
 assert.ok(check({ deadline: localFactoryInput(now + 2 * 86400000), delivery: localFactoryInput(now + 86400000) }).delivery);
});

test('hash slugs only match own keys, never inherited properties', () => {
 for (const slug of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
  assert.deepEqual(parseProcurementHash(`#/procurement/buying/${slug}`), { view: 'board', stage: null, recordId: slug });
  assert.deepEqual(parseProcurementHash(`#/procurement/${slug}`), { view: null, stage: null, recordId: slug });
 }
});
