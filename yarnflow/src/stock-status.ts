/**
 * The one place that decides how a batch's stock state is SHOWN: its status tag, which Stock filters
 * list it, and which next step its page names. Display only: it reads the balances and movements the
 * client already has and never changes `lot.quality` or any rule the server enforces.
 *
 * Why it exists (audit B1): a batch dispatched down to 0 kg kept its stored quality "approved", so the
 * list showed "QC approved" and counted it under "To dispatch". The stored quality stays as it is; the
 * screen now says "Dispatched" (or "No stock left") and leaves such batches out of the active filters.
 *
 * Caveat: the workspace carries the latest 100 movements. A batch whose dispatch is older than that and
 * that holds 0 kg reads as "No stock left" instead of "Dispatched"; it still leaves the active filters.
 */
import type { Quality, StockBalance, StockMovement, StockStage } from './inventory-client';

export type StockStatusKind = 'awaiting_delivery' | 'needs_inspection' | 'hold' | 'approved' | 'dispatched' | 'empty';
export type StockFilter = 'all' | 'quality' | 'production' | 'dispatch';
/** The step a batch page names next. `inspect` is the only one that opens a form here. */
export type NextStepKey = 'await_delivery' | 'inspect' | 'hold' | 'await_qc' | 'to_production' | 'finish' | 'dispatch' | 'dispatched' | 'empty';
/** Same names as the StatusTag tones in ui.tsx, kept as plain strings so this file has no UI imports. */
export type StockTone = 'ok' | 'warn' | 'bad' | 'neutral' | 'done';
export type MovementLike = Pick<StockMovement, 'id' | 'action' | 'to_stage' | 'reverses'>;

export interface StockGrams { raw: number; wip: number; finished: number; cops?: number }
export interface StockStatusInput {
  quality: Quality;
  grams: StockGrams;
  /** This batch's movements (reversals of them are on the same batch). */
  movements: readonly MovementLike[];
  /** Inspection notes exist (only the batch page loads them). Changes the next step, never the tag. */
  inspected?: boolean;
}
export interface StockStatus {
  kind: StockStatusKind;
  tone: StockTone;
  totalGrams: number;
  /** Some stock left the factory and some is still here. */
  partlyDispatched: boolean;
  /** A dispatch that has not been undone. */
  dispatched: boolean;
  /** Any dispatch, even one undone later (the batch page's existing milestone and action rules use this). */
  dispatchedEver: boolean;
  /** Still needs someone: on hold, waiting for inspection, or approved stock on hand. */
  active: boolean;
  filters: Record<Exclude<StockFilter, 'all'>, boolean>;
  /** Received, Inspected, QC approved, In production, Finished, Dispatched; a later milestone implies the earlier ones. */
  milestones: [boolean, boolean, boolean, boolean, boolean, boolean];
  next: NextStepKey;
}

export const STOCK_STATUS_LABEL: Record<StockStatusKind, [string, string]> = {
  awaiting_delivery: ['Waiting for delivery', 'ترسیل کا انتظار'],
  needs_inspection: ['Needs inspection', 'معائنہ درکار ہے'],
  hold: ['On QC hold', 'کوالٹی پر روک'],
  approved: ['QC approved', 'کوالٹی منظور ہے'],
  dispatched: ['Dispatched', 'روانہ ہو گیا'],
  empty: ['No stock left', 'اسٹاک ختم'],
};
export const PARTLY_DISPATCHED_LABEL: [string, string] = ['Part dispatched', 'کچھ حصہ روانہ'];
/** Opening stock (server/opening-stock.mjs) is approved without an inspection: it was in the store before TexPilot. While
 * its stock is on hand its tag says so instead of "QC approved", which it never was (review 27 Dec 2026). */
export const OPENING_STOCK_LABEL: [string, string] = ['Opening stock', 'شروع کا اسٹاک'];
export const stockLabel = (status: Pick<StockStatus, 'kind'>, opening: boolean): [string, string] =>
  opening && status.kind === 'approved' ? OPENING_STOCK_LABEL : STOCK_STATUS_LABEL[status.kind];

const TONE: Record<StockStatusKind, StockTone> = { awaiting_delivery: 'neutral', needs_inspection: 'warn', hold: 'bad', approved: 'ok', dispatched: 'done', empty: 'neutral' };

export function stockStatus({ quality, grams, movements, inspected = false }: StockStatusInput): StockStatus {
  const raw = grams.raw || 0, wip = grams.wip || 0, finished = grams.finished || 0;
  const totalGrams = raw + wip + finished + (grams.cops || 0);
  const reversed = new Set(movements.flatMap(m => m.reverses ? [m.reverses] : []));
  const dispatchedEver = movements.some(m => m.action === 'dispatch');
  const dispatched = movements.some(m => m.action === 'dispatch' && !reversed.has(m.id));
  const kind: StockStatusKind = quality === 'hold' ? 'hold'
    : totalGrams > 0 ? (quality === 'approved' ? 'approved' : 'needs_inspection')
    : dispatched ? 'dispatched'
    : quality === 'uninspected' && !movements.length && !inspected ? 'awaiting_delivery'
    : 'empty';

  // Milestones exactly as the batch page has always counted them (from the ledger, not only today's balances).
  const reachedStage = (stage: StockStage, held: number) => held > 0 || movements.some(m => m.to_stage === stage);
  const isInspected = quality !== 'uninspected' || inspected;
  const reached = [
    movements.some(m => m.action === 'receive') || raw + wip + finished > 0,
    isInspected,
    quality === 'approved',
    reachedStage('wip', wip) || reachedStage('finished', finished),
    reachedStage('finished', finished),
    dispatchedEver,
  ];
  const milestones = reached.map((_, i) => reached.slice(i).some(Boolean)) as StockStatus['milestones'];
  const toFinish = wip > 0 && finished === 0;
  const next: NextStepKey = !milestones[0] ? 'await_delivery'
    : !isInspected ? 'inspect'
    : quality !== 'approved' ? (quality === 'hold' ? 'hold' : 'await_qc')
    // Nothing left in any stage: no step is waiting, whatever stage the batch last reached (matches the tag).
    : totalGrams === 0 ? (dispatched ? 'dispatched' : 'empty')
    : !milestones[3] ? 'to_production'
    : toFinish ? 'finish'
    : finished > 0 ? 'dispatch'
    : dispatched ? 'dispatched'
    : 'empty';

  return {
    kind, tone: TONE[kind], totalGrams, dispatched, dispatchedEver,
    partlyDispatched: kind === 'approved' && dispatched,
    active: kind === 'hold' || kind === 'needs_inspection' || kind === 'approved',
    filters: { quality: kind === 'hold' || kind === 'needs_inspection', production: wip > 0, dispatch: kind === 'approved' },
    milestones, next,
  };
}

export const inFilter = (status: StockStatus, filter: StockFilter) => filter === 'all' || status.filters[filter];

/** Builds the input for one batch from the workspace's balances and movements. */
export function lotStockInput(lot: { id: string; quality: Quality }, balances: readonly StockBalance[], movements: readonly (MovementLike & { lot_id: string })[], inspected?: boolean): StockStatusInput {
  const grams: StockGrams = { raw: 0, wip: 0, finished: 0, cops: 0 };
  for (const b of balances) if (b.lot_id === lot.id) grams[b.stage] = (grams[b.stage] || 0) + b.grams;
  return { quality: lot.quality, grams, movements: movements.filter(m => m.lot_id === lot.id), inspected };
}
export const lotStockStatus = (lot: { id: string; quality: Quality }, balances: readonly StockBalance[], movements: readonly (MovementLike & { lot_id: string })[], inspected?: boolean) =>
  stockStatus(lotStockInput(lot, balances, movements, inspected));
