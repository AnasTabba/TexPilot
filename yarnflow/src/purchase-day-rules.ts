// The purchase manager's day (22 Dec): the plain rules behind the one-screen purchasing jobs, kept apart from the
// screens so they can be tested without a browser (tests/purchase-day.test.ts). Nothing here writes; the server stays
// the authority on every value.
import { localFactoryInput, type ProcurementRfq, type SupplierBid } from './erp-client.ts';
import type { RfqValues } from './procurement-rules.ts';

const HOUR = 3_600_000, DAY = 86_400_000;
/** The server's row carries more than the shared type declares. */
export type RfqRow = ProcurementRfq & { created_at?: number; cancelled_at?: number | null };

/** The newest price request that was not cancelled: the one a new request most likely repeats. */
export function lastRequest(rfqs: readonly RfqRow[]): RfqRow | null {
  return rfqs.filter(r => r.status !== 'cancelled' && !r.cancelled_at).sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))[0] ?? null;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
/**
 * A new price request filled in from the last one: the same yarn, quantity, unit and delivery place, with the bid
 * deadline and the delivery date as far ahead of today as they were ahead of the day the last one was made
 * (at least a day for bids, at most 30 days for bids and 120 for delivery).
 */
export function repeatValues(last: RfqRow, now: number, categoryIds: readonly string[]): RfqValues {
  const from = last.created_at ?? now;
  const deadlineGap = Math.round(clamp(last.deadline_at - from, DAY, 30 * DAY) / HOUR) * HOUR;
  const deliveryGap = Math.max(deadlineGap, Math.round(clamp(last.requested_delivery_at - from, DAY, 120 * DAY) / HOUR) * HOUR);
  return {
    title: last.title, categoryId: categoryIds.includes(last.category_id) ? last.category_id : categoryIds[0] ?? '', specifications: last.specifications,
    qty: String(last.quantity_milli / 1000), unit: last.unit, deliveryLocation: last.delivery_location,
    deadline: localFactoryInput(now + deadlineGap), delivery: localFactoryInput(now + deliveryGap), intervention: '',
  };
}

/** The next arrival reference after the factory's newest one ("RCV-2045" -> "RCV-2046"), never one already used
 * (here or in `alsoUsed`, such as the names of the factory's stock batches). */
export function nextReference(newestFirst: readonly string[], alsoUsed: readonly string[] = []): string {
  const newest = newestFirst.find(ref => /\d+$/.test(ref.trim()));
  if (!newest) return '';
  const [, prefix, digits] = /^(.*?)(\d+)$/.exec(newest.trim())!;
  const used = new Set([...newestFirst, ...alsoUsed].map(ref => ref.trim()));
  const same = newestFirst.map(ref => /^(.*?)(\d+)$/.exec(ref.trim())).filter((m): m is RegExpExecArray => !!m && m[1] === prefix).map(m => Number(m[2]));
  let next = Math.max(...same) + 1;
  const make = (n: number) => prefix + String(n).padStart(digits.length, '0');
  while (used.has(make(next))) next++;
  return make(next);
}

export type ArrivalReference = { reference: string; from: 'arrivals' | 'stock' | 'first'; last: string };
/**
 * The lot reference a new arrival starts with (25 Dec): the next number after the factory's newest numbered arrival;
 * in a factory with no arrivals yet, the next number after its newest numbered stock batch (opening stock brought in
 * with its own numbers); in a new factory, LOT-0001. Never a name an arrival or a stock batch already has, since a
 * second batch with the same name would be refused when the inspector passes it.
 */
export function arrivalReference(arrivalsNewestFirst: readonly string[], batchesNewestFirst: readonly string[]): ArrivalReference {
  const numbered = (list: readonly string[]) => list.find(ref => /\d+$/.test(ref.trim()))?.trim() ?? '';
  const afterArrivals = nextReference(arrivalsNewestFirst, batchesNewestFirst);
  if (afterArrivals) return { reference: afterArrivals, from: 'arrivals', last: numbered(arrivalsNewestFirst) };
  const afterStock = nextReference(batchesNewestFirst, arrivalsNewestFirst);
  if (afterStock) return { reference: afterStock, from: 'stock', last: numbered(batchesNewestFirst) };
  return { reference: nextReference(['LOT-0000'], [...arrivalsNewestFirst, ...batchesNewestFirst]), from: 'first', last: '' };
}

/** How a bid stands among the bids still on offer for the same request (cheapest first). */
export function bidStanding(bid: SupplierBid, bids: readonly SupplierBid[], now: number) {
  const live = bids.filter(b => b.rfq_id === bid.rfq_id && b.status === 'submitted' && b.valid_until >= now && b.currency === bid.currency);
  const sorted = [...live].sort((a, b) => a.price_minor - b.price_minor);
  const lowest = sorted[0] ?? bid;
  return { count: live.length, lowest, isLowest: lowest.id === bid.id || lowest.price_minor >= bid.price_minor, aboveMinor: Math.max(0, bid.price_minor - lowest.price_minor) };
}

/** The order's value as the server works it out (procurement.mjs orderTotal). */
export const orderTotal = (priceMinor: number, quantityMilli: number) => Math.round(priceMinor * quantityMilli / 1000);

/** Whole days from the due date to the first arrival: negative is early, 0 on the day, positive late. Null before any arrival. */
export function daysLate(arrivals: readonly number[], dueAt: number): number | null {
  if (!arrivals.length) return null;
  const first = Math.min(...arrivals);
  const day = (time: number) => Math.floor((time + 5 * HOUR) / DAY);
  return day(first) - day(dueAt);
}

export interface PastRating { delivery: number | null; quality: number | null; terms: number | null; voided_at?: number | null; void_reason?: string | null; created_at: number }
/** The newest rating that still counts and has all three scores: what "Same as last time" offers. */
export function lastRating(ratings: readonly PastRating[]) {
  const found = [...ratings].sort((a, b) => b.created_at - a.created_at).find(r => !r.voided_at && !r.void_reason && r.delivery && r.quality && r.terms);
  return found ? { delivery: found.delivery!, quality: found.quality!, terms: found.terms!, at: found.created_at } : null;
}

/** Digits a phone dialler and WhatsApp take ("+92 300 1112233" -> "+923001112233"). */
export const dialable = (phone: string) => phone.replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '');
