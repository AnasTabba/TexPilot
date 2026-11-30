import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inFilter, lotStockStatus, stockStatus, type MovementLike } from '../src/stock-status.ts';
import { phoneBarIds } from '../src/stock-nav.ts';

const move = (id: string, action: string, to_stage: MovementLike['to_stage'] = null, reverses: string | null = null): MovementLike => ({ id, action, to_stage, reverses });
const grams = (raw = 0, wip = 0, finished = 0) => ({ raw, wip, finished });
const filters = (status: ReturnType<typeof stockStatus>) => (['all', 'quality', 'production', 'dispatch'] as const).filter(f => inFilter(status, f));

// The life of one QC-approved raw batch: received 100 kg, 100 kg to production, 100 kg finished.
const lifecycle = [move('r', 'receive', 'raw'), move('p', 'transfer', 'wip'), move('f', 'transfer', 'finished')];

test('never dispatched: approved finished stock is QC approved and listed under To dispatch', () => {
  const status = stockStatus({ quality: 'approved', grams: grams(0, 0, 100_000), movements: lifecycle });
  assert.equal(status.kind, 'approved');
  assert.equal(status.tone, 'ok');
  assert.equal(status.dispatched, false);
  assert.equal(status.partlyDispatched, false);
  assert.equal(status.next, 'dispatch');
  assert.deepEqual(filters(status), ['all', 'dispatch']);
  assert.deepEqual(status.milestones, [true, true, true, true, true, false]);
});

test('partially dispatched: stock still on hand keeps the batch active and in To dispatch', () => {
  const status = stockStatus({ quality: 'approved', grams: grams(0, 0, 40_000), movements: [...lifecycle, move('d1', 'dispatch')] });
  assert.equal(status.kind, 'approved');
  assert.equal(status.tone, 'ok');
  assert.equal(status.partlyDispatched, true);
  assert.equal(status.active, true);
  assert.equal(status.next, 'dispatch');
  assert.deepEqual(filters(status), ['all', 'dispatch']);
});

test('fully dispatched to 0 kg: Dispatched, not QC approved, and only under All (audit B1)', () => {
  const status = stockStatus({ quality: 'approved', grams: grams(0, 0, 0), movements: [...lifecycle, move('d1', 'dispatch')] });
  assert.equal(status.kind, 'dispatched');
  assert.equal(status.tone, 'done');
  assert.notEqual(status.tone, 'ok');
  assert.equal(status.active, false);
  assert.equal(status.next, 'dispatched');
  assert.deepEqual(filters(status), ['all']);
  assert.deepEqual(status.milestones, [true, true, true, true, true, true]);
});

test('an undone dispatch puts the stock back: active again, and the old dispatch no longer counts', () => {
  const status = stockStatus({ quality: 'approved', grams: grams(0, 0, 100_000), movements: [...lifecycle, move('d1', 'dispatch'), move('u1', 'reverse', 'finished', 'd1')] });
  assert.equal(status.kind, 'approved');
  assert.equal(status.dispatched, false);
  assert.equal(status.dispatchedEver, true);
  assert.equal(status.partlyDispatched, false);
  assert.deepEqual(filters(status), ['all', 'dispatch']);
});

test('approved 0 kg without a dispatch on record (written off, or dispatch older than the loaded history): No stock left, off the active filters', () => {
  const status = stockStatus({ quality: 'approved', grams: grams(), movements: [move('r', 'receive', 'raw'), move('w', 'waste')] });
  assert.equal(status.kind, 'empty');
  assert.equal(status.tone, 'neutral');
  // Before this change the page still said "Send to production" for an empty batch.
  assert.equal(status.next, 'empty');
  assert.deepEqual(filters(status), ['all']);
});

test('hold: On QC hold, red, in Needs QC whatever the weight', () => {
  for (const g of [grams(50_000), grams()]) {
    const status = stockStatus({ quality: 'hold', grams: g, movements: [move('r', 'receive', 'raw')] });
    assert.equal(status.kind, 'hold');
    assert.equal(status.tone, 'bad');
    assert.equal(status.next, 'hold');
    assert.deepEqual(filters(status), ['all', 'quality']);
  }
});

test('uninspected with stock: Needs inspection, amber, in Needs QC, next step is the inspection', () => {
  const status = stockStatus({ quality: 'uninspected', grams: grams(20_000), movements: [move('r', 'receive', 'raw')] });
  assert.equal(status.kind, 'needs_inspection');
  assert.equal(status.tone, 'warn');
  assert.equal(status.next, 'inspect');
  assert.deepEqual(filters(status), ['all', 'quality']);
  // Inspection notes change the next step on the batch page, never the tag the list shows.
  const noted = stockStatus({ quality: 'uninspected', grams: grams(20_000), movements: [move('r', 'receive', 'raw')], inspected: true });
  assert.equal(noted.kind, 'needs_inspection');
  assert.equal(noted.next, 'await_qc');
});

test('uninspected with stock in production: also listed under In production', () => {
  const status = stockStatus({ quality: 'uninspected', grams: grams(0, 5_000), movements: [] });
  assert.deepEqual(filters(status), ['all', 'quality', 'production']);
});

test('0 kg never received: Waiting for delivery, grey, only under All', () => {
  const status = stockStatus({ quality: 'uninspected', grams: grams(), movements: [] });
  assert.equal(status.kind, 'awaiting_delivery');
  assert.equal(status.tone, 'neutral');
  assert.equal(status.next, 'await_delivery');
  assert.deepEqual(filters(status), ['all']);
  assert.deepEqual(status.milestones, [false, false, false, false, false, false]);
  // An approved batch with nothing recorded has nothing to dispatch either.
  const approved = stockStatus({ quality: 'approved', grams: grams(), movements: [] });
  assert.equal(approved.kind, 'empty');
  assert.deepEqual(filters(approved), ['all']);
});

test('approved raw stock not yet in production keeps its existing place under To dispatch', () => {
  const status = stockStatus({ quality: 'approved', grams: grams(100_000), movements: [move('r', 'receive', 'raw')] });
  assert.equal(status.kind, 'approved');
  assert.equal(status.next, 'to_production');
  assert.deepEqual(filters(status), ['all', 'dispatch']);
});

test('work in progress with no finished stock: next step is to finish', () => {
  const status = stockStatus({ quality: 'approved', grams: grams(0, 30_000), movements: [move('r', 'receive', 'raw'), move('p', 'transfer', 'wip')] });
  assert.equal(status.next, 'finish');
  assert.deepEqual(filters(status), ['all', 'production', 'dispatch']);
});

test('lotStockStatus reads only this batch from the workspace balances and movements; stored quality is untouched', () => {
  const lot = { id: 'L1', quality: 'approved' as const };
  const balances = [{ lot_id: 'L1', stage: 'finished' as const, grams: 0, cartons: 0, cones: 0 }, { lot_id: 'L2', stage: 'finished' as const, grams: 9_000, cartons: 0, cones: 0 }];
  const movements = [{ ...move('d1', 'dispatch'), lot_id: 'L1' }, { ...move('x', 'receive', 'finished'), lot_id: 'L2' }];
  const status = lotStockStatus(lot, balances, movements);
  assert.equal(status.kind, 'dispatched');
  assert.equal(status.totalGrams, 0);
  assert.equal(lot.quality, 'approved');
});

test('phone bar: only sections the person already has, Home first, inspector starts at Incoming QC', () => {
  const qi = ['dashboard', 'scanner', 'lots', 'incoming-qc', 'inventory', 'chat', 'notifications', 'help'];
  assert.deepEqual(phoneBarIds('quality_inspector', qi), ['dashboard', 'incoming-qc', 'lots']);
  const admin = ['dashboard', 'scanner', 'approvals', 'claims', 'inventory', 'procurement', 'incoming-qc'];
  assert.deepEqual(phoneBarIds('admin', admin), ['dashboard', 'inventory', 'approvals']);
  // A preferred section the person lacks falls back to Stock, never to something outside their list.
  assert.deepEqual(phoneBarIds('purchase_manager', ['dashboard', 'scanner', 'procurement', 'inventory']), ['dashboard', 'procurement', 'inventory']);
  for (const ids of [qi, admin]) for (const id of phoneBarIds('quality_inspector', ids)) assert.ok(ids.includes(id));
});
