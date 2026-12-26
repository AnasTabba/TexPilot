import type { WorkspaceState } from './inventory-client';
import { once } from './shared/intl.ts';
import { isOpening } from './opening-move.ts';

/** Pakistan-time calendar day of a moment, "2026-12-25". Same key as Home's gauge (home-gauge.tsx). */
const karachiDay = once(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }));
const dayKey = (value: number | Date) => karachiDay().format(value);
const GRAMS_PER_MILLI = { kg: 1, tonne: 1000 } as const;

/**
 * Home's "Last 7 days", per Pakistan day, from the workspace's own records:
 * - received: kg that arrived at the gate (QC arrivals by their arrival time), plus stock received straight into the
 *   store before the QC flow (receive movements into a batch that did not come from a QC arrival);
 * - passed: kg that passed QC, on the day it passed. A batch from a QC arrival goes into stock only when its report is
 *   accepted, so its receive movements are the kg that passed. Older batches count once, on the day of their latest
 *   approval in the quality events, while still approved, at their received weight.
 * 25 Dec factory journey: "Passed QC" read 0 kg every day (nothing writes quality events since the QC flow), and 1,000 kg
 * arriving with 962.5 kg passing read "Received 962.5 kg".
 * The workspace carries the latest 100 movements, so a very busy week can show less than was received.
 */
export function weekFigures(state: Pick<WorkspaceState, 'lots' | 'balances' | 'movements' | 'qualityEvents' | 'arrivals' | 'serverTime'>, now = state.serverTime || Date.now()) {
  const days = Array.from({ length: 7 }, (_, i) => now - (6 - i) * 86400000);
  const keys = days.map(dayKey);
  const fromArrival = new Set(state.lots.filter(lot => lot.source === 'qc_lot').map(lot => lot.id));
  const reversed = new Set(state.movements.flatMap(m => m.reverses ? [m.reverses] : []));
  // Opening stock was in the store before TexPilot: it neither arrived nor passed QC this week.
  const receipts = state.movements.filter(m => m.action === 'receive' && !reversed.has(m.id) && !isOpening(m));
  const sum = <T,>(rows: T[], key: string, at: (row: T) => number, grams: (row: T) => number) => rows.filter(row => dayKey(at(row)) === key).reduce((s, row) => s + grams(row), 0);
  const arrivals = state.arrivals ?? [];
  const received = keys.map(key => sum(arrivals, key, a => a.arrived_at, a => a.quantity_milli * GRAMS_PER_MILLI[a.unit])
    + sum(receipts.filter(m => !fromArrival.has(m.lot_id)), key, m => m.created_at, m => m.grams));
  const receivedOf = (lotId: string) => {
    const moved = receipts.filter(m => m.lot_id === lotId).reduce((s, m) => s + m.grams, 0);
    return moved || state.balances.filter(b => b.lot_id === lotId).reduce((s, b) => s + b.grams, 0);
  };
  const latest = new Map<string, { status: string; at: number }>();
  for (const event of state.qualityEvents) { const seen = latest.get(event.lot_id); if (!seen || event.created_at > seen.at) latest.set(event.lot_id, { status: event.status, at: event.created_at }); }
  const passed = keys.map(key => sum(receipts.filter(m => fromArrival.has(m.lot_id)), key, m => m.created_at, m => m.grams)
    + [...latest].filter(([lotId, e]) => !fromArrival.has(lotId) && e.status === 'approved' && dayKey(e.at) === key).reduce((s, [lotId]) => s + receivedOf(lotId), 0));
  return { days, keys, received, passed };
}
