// Home's "Last 7 days" (src/home-week.ts): kg that arrived at the gate and kg that passed QC, per Pakistan day.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weekFigures } from '../src/home-week.ts';

const NOW = Date.UTC(2026, 11, 25, 6); // 25 Dec 2026, 11:00 in Karachi
const DAY = 86_400_000;
const lot = (id: string, source: 'qc_lot' | null = null) => ({ id, product_id: 'p', batch: id, supplier: '', quality: 'approved' as const, created_at: NOW, source });
const receive = (id: string, lotId: string, grams: number, at = NOW) => ({ id, lot_id: lotId, action: 'receive', from_stage: null, to_stage: 'raw' as const, grams, cartons: 0, cones: 0, note: '', actor_name: 'Saima', created_at: at, reverses: null });

test('a QC arrival: what arrived counts as received that day, what the report accepted counts as passed', () => {
  // 25 Dec factory journey: 1,000 kg arrived, 962.5 kg passed; Home read "Passed QC 0 kg, Received 962.5 kg".
  const week = weekFigures({ serverTime: NOW, lots: [lot('rcv', 'qc_lot')], balances: [], qualityEvents: [],
    movements: [receive('m1', 'rcv', 962_500)], arrivals: [{ quantity_milli: 1_000_000, unit: 'kg', arrived_at: NOW - 3_600_000 }] });
  assert.equal(week.keys.at(-1), '2026-12-25');
  assert.equal(week.received.at(-1), 1_000_000);
  assert.equal(week.passed.at(-1), 962_500);
  assert.equal(week.received.slice(0, 6).concat(week.passed.slice(0, 6)).reduce((a, b) => a + b, 0), 0);
});

test('tonnes arrive as grams; a reversed receipt is not passed; each day keeps its own kg', () => {
  const week = weekFigures({ serverTime: NOW, lots: [lot('a', 'qc_lot'), lot('b', 'qc_lot')], balances: [], qualityEvents: [],
    movements: [receive('m1', 'a', 500_000, NOW - 2 * DAY), receive('m2', 'b', 2_000_000), { ...receive('m3', 'b', -2_000_000), action: 'reverse', reverses: 'm2' }],
    arrivals: [{ quantity_milli: 2_000, unit: 'tonne', arrived_at: NOW }, { quantity_milli: 500_000, unit: 'kg', arrived_at: NOW - 2 * DAY }] });
  assert.deepEqual(week.received.slice(-3), [500_000, 0, 2_000_000]);
  assert.deepEqual(week.passed.slice(-3), [500_000, 0, 0]);
});

test('stock received before the QC flow keeps its old reading: received on receipt, passed on its latest approval', () => {
  const week = weekFigures({ serverTime: NOW, lots: [lot('old')], balances: [{ lot_id: 'old', stage: 'raw', grams: 300_000, cartons: 0, cones: 0 }],
    movements: [receive('m1', 'old', 300_000, NOW - DAY)], arrivals: [],
    qualityEvents: [{ id: 'q1', lot_id: 'old', status: 'hold', note: '', actor_name: 'Qasim', created_at: NOW - DAY }, { id: 'q2', lot_id: 'old', status: 'approved', note: '', actor_name: 'Qasim', created_at: NOW }] });
  assert.deepEqual(week.received.slice(-2), [300_000, 0]);
  assert.deepEqual(week.passed.slice(-2), [0, 300_000]);
});

test('an older server without arrivals still draws the week', () => {
  const week = weekFigures({ serverTime: NOW, lots: [], balances: [], movements: [], qualityEvents: [] });
  assert.equal(week.days.length, 7);
  assert.deepEqual(week.received, [0, 0, 0, 0, 0, 0, 0]);
});

test('opening stock was in the store before TexPilot: it is neither received nor passed this week', () => {
  const opening = { ...receive('m1', 'open', 750_000), request_hash: 'source:opening:3f2a8a3e-0000-4000-8000-000000000001:0' };
  const week = weekFigures({ serverTime: NOW, lots: [lot('open'), lot('fin')], balances: [{ lot_id: 'open', stage: 'raw', grams: 750_000, cartons: 0, cones: 0 }], arrivals: [],
    movements: [opening, { ...receive('m2', 'fin', 40_000), to_stage: 'finished' as const, request_hash: 'source:finished:["p","fin",40000,0,0,""]' }], qualityEvents: [] });
  // Only the finished batch entered today counts as received.
  assert.equal(week.received.at(-1), 40_000);
  assert.equal(week.passed.at(-1), 0);
});

test('a stock adjustment is a correction, not a delivery: it is neither received nor passed', () => {
  // Review 27 Dec: a supervisor's +50 kg correction on an old batch read as 50 kg received that day, and one on a batch
  // from a QC arrival as 50 kg passed QC. A positive adjustment is a receive movement whose request_hash is
  // `source:<adjustment id>` (server/stock.mjs adjustmentQueries).
  const adjusted = (id: string, lotId: string, grams: number) => ({ ...receive(id, lotId, grams), request_hash: `source:7d0c3c1e-4b7a-4c55-9a52-${id.padStart(12, '0')}` });
  const week = weekFigures({ serverTime: NOW, lots: [lot('old'), lot('rcv', 'qc_lot'), lot('fin')], balances: [], arrivals: [], qualityEvents: [],
    movements: [adjusted('a1', 'old', 50_000), adjusted('a2', 'rcv', 25_000),
      { ...receive('m1', 'rcv', 900_000), request_hash: 'source:0b9d2f0e-1111-4222-8333-444455556666:accepted' },
      { ...receive('m2', 'fin', 40_000), to_stage: 'finished' as const, request_hash: 'source:finished:["p","fin",40000,0,0,""]' }] });
  assert.equal(week.received.at(-1), 40_000);
  assert.equal(week.passed.at(-1), 900_000);
});
