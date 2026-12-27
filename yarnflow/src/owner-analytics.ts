// The owner's Analytics answers, worked out in the browser from what the server already returns (the admin report,
// the QC rejection lists, the stock snapshot, the sales overview and the dispatch list). Pure functions, no React,
// so node's test runner can load this file (tests/owner-analytics.test.ts).

export type OwnerPeriod = 'week' | 'month' | '3m' | 'all';
export const OWNER_PERIODS: { value: OwnerPeriod; en: string; ur: string }[] = [
  { value: 'week', en: 'This week', ur: 'اس ہفتے' },
  { value: 'month', en: 'This month', ur: 'اس مہینے' },
  { value: '3m', en: 'Last 3 months', ur: 'پچھلے 3 مہینے' },
  { value: 'all', en: 'All time', ur: 'تمام وقت' },
];
export const isOwnerPeriod = (value: unknown): value is OwnerPeriod => OWNER_PERIODS.some(period => period.value === value);

export const DAY = 86_400_000;
const KARACHI = 5 * 3_600_000; // Asia/Karachi is UTC+5 all year.
/** Midnight in Karachi at the start of the day holding `time`. */
export const karachiDayStart = (time: number) => Math.floor((time + KARACHI) / DAY) * DAY - KARACHI;

/** The reporting window in factory (Karachi) time: the week starts on Monday, the month on the 1st, the last three
 * months are this month and the two before it. `to` is now. */
export function ownerWindow(period: OwnerPeriod, now: number): { from: number; to: number } {
  if (period === 'all') return { from: 0, to: now };
  const today = karachiDayStart(now);
  if (period === 'week') {
    const weekday = (new Date(today + KARACHI).getUTCDay() + 6) % 7; // Monday 0 ... Sunday 6
    return { from: today - weekday * DAY, to: now };
  }
  const civil = new Date(today + KARACHI);
  const back = period === 'month' ? 0 : 2;
  return { from: Date.UTC(civil.getUTCFullYear(), civil.getUTCMonth() - back, 1) - KARACHI, to: now };
}
export const inWindow = (time: number | null | undefined, window: { from: number; to: number }) => typeof time === 'number' && time >= window.from && time <= window.to;

// ---- Quality: why lots were rejected, and by whom -------------------------------------------------------------
export type Rejection = { id: string; supplier_name: string; rejected_milli: number; unit: string; decided_at: number | null; submitted_at: number | null;
  lot_reference: string; product_name: string; rejection_status: string; issues?: { type: string; severity: string }[] };
export type SupplierRow = { supplier: string; rejectedMilli: number; lots: number; reasons: string[] };
export type ReasonRow = { reason: string; rejectedMilli: number; lots: number };

/** Confirmed rejections per supplier, most rejected kg first. */
export function rejectionsBySupplier(rows: Rejection[]): SupplierRow[] {
  const map = new Map<string, SupplierRow>();
  for (const row of rows) {
    const entry = map.get(row.supplier_name) ?? { supplier: row.supplier_name, rejectedMilli: 0, lots: 0, reasons: [] };
    entry.rejectedMilli += row.rejected_milli; entry.lots += 1;
    for (const reason of reasonsOf(row)) if (!entry.reasons.includes(reason)) entry.reasons.push(reason);
    map.set(row.supplier_name, entry);
  }
  return [...map.values()].sort((a, b) => b.rejectedMilli - a.rejectedMilli || a.supplier.localeCompare(b.supplier));
}
const reasonsOf = (row: Rejection) => [...new Set((row.issues ?? []).map(issue => issue.type.trim()).filter(Boolean))];
/** Why lots were rejected: each issue type with the rejected kg of the lots it was found in. A lot with two issues
 * counts under both, so the reasons can add up to more than the rejected total. A lot with no issue is "No reason given". */
export function rejectionReasons(rows: Rejection[], noReason: string): ReasonRow[] {
  const map = new Map<string, ReasonRow>();
  for (const row of rows) {
    const reasons = reasonsOf(row);
    for (const reason of reasons.length ? reasons : [noReason]) {
      const entry = map.get(reason) ?? { reason, rejectedMilli: 0, lots: 0 };
      entry.rejectedMilli += row.rejected_milli; entry.lots += 1;
      map.set(reason, entry);
    }
  }
  return [...map.values()].sort((a, b) => b.rejectedMilli - a.rejectedMilli || b.lots - a.lots || a.reason.localeCompare(b.reason));
}

// ---- Stock: what is on hand and how long it has been here ------------------------------------------------------
export type StockLot = { id: string; batch: string; product_id: string; created_at: number; opening_at?: number | null };
export type Balance = { lot_id: string; stage: string; grams: number };
export type AgeBucket = 'fresh' | 'month' | 'two' | 'old' | 'opening';
export const AGE_BUCKETS: { key: Exclude<AgeBucket, 'opening'>; en: string; ur: string; upTo: number }[] = [
  { key: 'fresh', en: 'Under 30 days', ur: '30 دن سے کم', upTo: 30 },
  { key: 'month', en: '30 to 60 days', ur: '30 سے 60 دن', upTo: 60 },
  { key: 'two', en: '60 to 90 days', ur: '60 سے 90 دن', upTo: 90 },
  { key: 'old', en: 'Over 90 days', ur: '90 دن سے زیادہ', upTo: Infinity },
];
/** Opening stock (server/opening-stock.mjs) was in the store before TexPilot, which keeps no date for when it arrived: its
 * batch's date is the import day. Counted from there, years-old yarn read "1 day, under 30 days" (review 27 Dec 2026),
 * so it has a bucket of its own, after the ones with an age, and no number of days. */
export const OPENING_BUCKET = { key: 'opening' as const, en: 'Opening stock, age unknown', ur: 'شروع کا اسٹاک، عمر معلوم نہیں' };
export type AgedLot = { id: string; batch: string; product: string; grams: number; stages: Record<string, number>; days: number | null; bucket: AgeBucket };

/** Batches with stock on hand, oldest first, each with its age in whole days since the batch was received; opening stock
 * (no age) last, largest first. */
export function stockAgeing(lots: StockLot[], balances: Balance[], products: { id: string; name: string }[], now: number): AgedLot[] {
  const names = new Map(products.map(product => [product.id, product.name]));
  const byLot = new Map<string, Record<string, number>>();
  for (const balance of balances) {
    if (!balance.grams) continue;
    const stages = byLot.get(balance.lot_id) ?? {};
    stages[balance.stage] = (stages[balance.stage] ?? 0) + balance.grams;
    byLot.set(balance.lot_id, stages);
  }
  return lots.flatMap((lot): AgedLot[] => {
    const stages = byLot.get(lot.id);
    const grams = stages ? Object.values(stages).reduce((sum, value) => sum + value, 0) : 0;
    if (grams <= 0) return [];
    const base = { id: lot.id, batch: lot.batch, product: names.get(lot.product_id) ?? '', grams, stages: stages! };
    if (lot.opening_at != null) return [{ ...base, days: null, bucket: OPENING_BUCKET.key }];
    const days = Math.max(0, Math.floor((karachiDayStart(now) - karachiDayStart(lot.created_at)) / DAY));
    return [{ ...base, days, bucket: AGE_BUCKETS.find(entry => days < entry.upTo)!.key }];
  }).sort((a, b) => (a.days === null ? 1 : 0) - (b.days === null ? 1 : 0) || (b.days ?? 0) - (a.days ?? 0) || b.grams - a.grams);
}
export const gramsByBucket = (lots: AgedLot[]) => Object.fromEntries([...AGE_BUCKETS, OPENING_BUCKET].map(entry => [entry.key, lots.filter(lot => lot.bucket === entry.key).reduce((sum, lot) => sum + lot.grams, 0)])) as Record<AgeBucket, number>;

// ---- Money owed by buyers ------------------------------------------------------------------------------------
export type Invoice = { id: string; number: string; buyer_id: string; issued_at: number; due_at: number | null; currency: string;
  total_minor: number; credited_minor: number; paid_minor: number; outstanding_minor?: number; voided_at?: number | null };
export type OwedBucket = 'notDue' | 'late' | 'veryLate';
export const OWED_BUCKETS: { key: OwedBucket; en: string; ur: string }[] = [
  { key: 'notDue', en: 'Not due yet', ur: 'ابھی واجب نہیں' },
  { key: 'late', en: 'Up to 30 days late', ur: '30 دن تک تاخیر' },
  { key: 'veryLate', en: 'Over 30 days late', ur: '30 دن سے زیادہ تاخیر' },
];
export type OpenInvoice = { id: string; number: string; buyer: string; currency: string; issuedAt: number; dueAt: number | null; owedMinor: number; daysLate: number; bucket: OwedBucket };
export type BuyerOwed = { buyer: string; currency: string; owedMinor: number; overdueMinor: number; invoices: number; oldestDaysLate: number };

/** Unpaid invoices now (void ones and fully paid ones left out), most days late first. */
export function openInvoices(invoices: Invoice[], buyers: { id: string; name: string }[], now: number): OpenInvoice[] {
  const names = new Map(buyers.map(buyer => [buyer.id, buyer.name]));
  return invoices.flatMap(invoice => {
    if (invoice.voided_at != null) return [];
    const owed = Math.max(0, invoice.total_minor - invoice.credited_minor - invoice.paid_minor);
    if (!owed) return [];
    const late = invoice.due_at !== null && now > invoice.due_at;
    const daysLate = late ? Math.max(1, Math.floor((karachiDayStart(now) - karachiDayStart(invoice.due_at!)) / DAY)) : 0;
    return [{ id: invoice.id, number: invoice.number, buyer: names.get(invoice.buyer_id) ?? '', currency: invoice.currency, issuedAt: invoice.issued_at, dueAt: invoice.due_at, owedMinor: owed, daysLate,
      bucket: (!late ? 'notDue' : daysLate > 30 ? 'veryLate' : 'late') as OwedBucket }];
  }).sort((a, b) => b.daysLate - a.daysLate || b.owedMinor - a.owedMinor);
}
/** Per buyer and currency (money never adds across currencies), most overdue first, then most owed. */
export function owedByBuyer(open: OpenInvoice[]): BuyerOwed[] {
  const map = new Map<string, BuyerOwed>();
  for (const invoice of open) {
    const key = `${invoice.buyer}\u0000${invoice.currency}`;
    const entry = map.get(key) ?? { buyer: invoice.buyer, currency: invoice.currency, owedMinor: 0, overdueMinor: 0, invoices: 0, oldestDaysLate: 0 };
    entry.owedMinor += invoice.owedMinor; entry.invoices += 1;
    if (invoice.daysLate > 0) entry.overdueMinor += invoice.owedMinor;
    entry.oldestDaysLate = Math.max(entry.oldestDaysLate, invoice.daysLate);
    map.set(key, entry);
  }
  return [...map.values()].sort((a, b) => b.overdueMinor - a.overdueMinor || b.owedMinor - a.owedMinor || a.buyer.localeCompare(b.buyer));
}

// ---- Dispatch and late orders ---------------------------------------------------------------------------------
export type DispatchRow = { id: string; status: string; grams: number; buyer_name: string; order_reference: string; created_at: number; dispatched_at: number | null };
export type SalesOrder = { id: string; reference: string; buyer_name: string; status: string; terms_snapshot: string; created_at: number };
export type OpenOrder = { id: string; remaining_milli: number };
export type LateOrder = { id: string; reference: string; buyer: string; wantedBy: number; daysLate: number; leftMilli: number; unit: string };
export const WAITING_STATUSES = ['pending_approval', 'approved', 'on_hold'] as const;

/** Open sales orders whose delivery date has passed. An order made with no date of its own carries its creation time
 * as the date (server/sales.mjs), so a date within a minute of creation is read as "no date given" and left out. */
export function lateOrders(orders: SalesOrder[], open: OpenOrder[], now: number): LateOrder[] {
  const left = new Map(open.map(order => [order.id, order.remaining_milli]));
  const today = karachiDayStart(now);
  return orders.flatMap(order => {
    if (!['confirmed', 'partially_dispatched'].includes(order.status)) return [];
    let terms: { requested_delivery_at?: number; quantity_milli?: number; unit?: string };
    try { terms = JSON.parse(order.terms_snapshot); } catch { return []; }
    const wanted = terms.requested_delivery_at;
    if (typeof wanted !== 'number' || Math.abs(wanted - order.created_at) < 60_000) return [];
    const daysLate = Math.floor((today - karachiDayStart(wanted)) / DAY);
    if (daysLate < 1) return [];
    const leftMilli = left.get(order.id) ?? terms.quantity_milli ?? 0;
    if (leftMilli <= 0) return [];
    return [{ id: order.id, reference: order.reference, buyer: order.buyer_name, wantedBy: wanted, daysLate, leftMilli, unit: terms.unit ?? 'kg' }];
  }).sort((a, b) => b.daysLate - a.daysLate || b.leftMilli - a.leftMilli);
}

// ---- CSV ------------------------------------------------------------------------------------------------------
type Cell = string | number | null | undefined;
/** RFC 4180 CSV. A cell that starts with =, +, - or @ is prefixed with ' so a spreadsheet never runs it as a formula
 * (a buyer or supplier name is typed by someone outside the factory). Numbers stay numbers. */
export function toCsv(rows: Cell[][]): string {
  const cell = (value: Cell) => {
    if (value === null || value === undefined) return '';
    if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
    const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return rows.map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}
/** A date as 2026-12-20 in factory time, for spreadsheets. */
export const csvDate = (time: number | null | undefined) => (typeof time === 'number' ? new Date(time + KARACHI).toISOString().slice(0, 10) : '');
export const kgOf = (milli: number) => Math.round(milli) / 1000;
/** Rupees with their paisa, for the CSV the owner keeps with the books (it rounded to whole rupees: 4,48,370.50 owed was
 * written 448371). 25 Dec factory journey. */
export const rupeesOf = (minor: number) => Math.round(minor) / 100;
