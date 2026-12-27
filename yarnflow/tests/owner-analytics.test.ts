// The owner's Analytics sums (src/owner-analytics.ts): factory-time periods, stock age, money owed, late orders,
// rejection reasons and the CSV the owner downloads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gramsByBucket, lateOrders, openInvoices, ownerWindow, owedByBuyer, rejectionReasons, rejectionsBySupplier, rupeesOf, stockAgeing, toCsv, type Rejection } from '../src/owner-analytics.ts';

const H = 3_600_000, DAY = 24 * H;
const karachi = (y: number, m: number, d: number, h = 0) => Date.UTC(y, m - 1, d, h) - 5 * H;

test('periods start at factory midnight: Monday, the 1st, and the 1st two months back', () => {
  const now = karachi(2026, 12, 20, 10); // Sunday 20 Dec 2026, 10:00 in Karachi
  assert.deepEqual(ownerWindow('week', now), { from: karachi(2026, 12, 14), to: now });
  assert.deepEqual(ownerWindow('month', now), { from: karachi(2026, 12, 1), to: now });
  assert.deepEqual(ownerWindow('3m', now), { from: karachi(2026, 10, 1), to: now });
  assert.deepEqual(ownerWindow('all', now), { from: 0, to: now });
  // Just after midnight on a Monday the week is that day alone; in January three months reach back over the year end.
  assert.equal(ownerWindow('week', karachi(2026, 12, 21, 0) + 1000).from, karachi(2026, 12, 21));
  assert.equal(ownerWindow('3m', karachi(2027, 1, 5)).from, karachi(2026, 11, 1));
});

test('stock age counts whole factory days per batch with stock, oldest first; empty batches are left out', () => {
  const now = karachi(2026, 12, 20, 9);
  const lots = [
    { id: 'a', batch: 'LOT-1', product_id: 'p', created_at: karachi(2026, 12, 19, 23) },
    { id: 'b', batch: 'LOT-2', product_id: 'p', created_at: karachi(2026, 9, 1) },
    { id: 'c', batch: 'LOT-3', product_id: 'p', created_at: karachi(2026, 10, 15) },
    { id: 'd', batch: 'LOT-4', product_id: 'p', created_at: karachi(2026, 1, 1) },
  ];
  const balances = [{ lot_id: 'a', stage: 'raw', grams: 1000 }, { lot_id: 'a', stage: 'finished', grams: 500 }, { lot_id: 'b', stage: 'raw', grams: 200 }, { lot_id: 'c', stage: 'raw', grams: 300 }, { lot_id: 'd', stage: 'raw', grams: 0 }];
  const aged = stockAgeing(lots, balances, [{ id: 'p', name: 'Cotton' }], now);
  assert.deepEqual(aged.map(lot => [lot.batch, lot.days, lot.bucket, lot.grams]), [['LOT-2', 110, 'old', 200], ['LOT-3', 66, 'two', 300], ['LOT-1', 1, 'fresh', 1500]]);
  assert.deepEqual(aged[2].stages, { raw: 1000, finished: 500 });
});

test('opening stock has no age in TexPilot: its own bucket, never "under 30 days", and after the batches with an age', () => {
  // Review 27 Dec: a batch brought in as opening stock today read "1 day" and "Under 30 days" however old the yarn is.
  const now = karachi(2026, 12, 27, 9);
  const opened = karachi(2026, 12, 26, 15);
  const lots = [
    { id: 'o1', batch: 'OPENING', product_id: 'p', created_at: opened, opening_at: opened },
    { id: 'o2', batch: 'B-7', product_id: 'p', created_at: opened, opening_at: opened },
    { id: 'r', batch: 'LOT-9', product_id: 'p', created_at: karachi(2026, 12, 20), opening_at: null },
  ];
  const balances = [{ lot_id: 'o1', stage: 'raw', grams: 4000 }, { lot_id: 'o2', stage: 'finished', grams: 9000 }, { lot_id: 'r', stage: 'raw', grams: 700 }];
  const aged = stockAgeing(lots, balances, [{ id: 'p', name: 'Cotton' }], now);
  assert.deepEqual(aged.map(lot => [lot.batch, lot.days, lot.bucket]), [['LOT-9', 7, 'fresh'], ['B-7', null, 'opening'], ['OPENING', null, 'opening']]);
  assert.deepEqual(gramsByBucket(aged), { fresh: 700, month: 0, two: 0, old: 0, opening: 13000 });
});

test('money owed: void and paid invoices left out, days late from the due day, buyers with the most overdue first', () => {
  const now = karachi(2026, 12, 20, 12);
  const due = (y: number, m: number, d: number) => karachi(y, m, d + 1) - 1; // end of the due day, as the server sets it
  const invoices = [
    { id: '1', number: 'INV-1', buyer_id: 'a', issued_at: 0, due_at: due(2026, 12, 25), currency: 'PKR', total_minor: 100_00, credited_minor: 0, paid_minor: 0 },
    { id: '2', number: 'INV-2', buyer_id: 'a', issued_at: 0, due_at: due(2026, 12, 15), currency: 'PKR', total_minor: 500_00, credited_minor: 0, paid_minor: 200_00 },
    { id: '3', number: 'INV-3', buyer_id: 'b', issued_at: 0, due_at: due(2026, 10, 1), currency: 'PKR', total_minor: 400_00, credited_minor: 0, paid_minor: 0 },
    { id: '4', number: 'INV-4', buyer_id: 'b', issued_at: 0, due_at: due(2026, 10, 1), currency: 'PKR', total_minor: 400_00, credited_minor: 0, paid_minor: 400_00 },
    { id: '5', number: 'INV-5', buyer_id: 'b', issued_at: 0, due_at: due(2026, 10, 1), currency: 'PKR', total_minor: 900_00, credited_minor: 0, paid_minor: 0, voided_at: 1 },
  ];
  const open = openInvoices(invoices, [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Zeenat' }], now);
  assert.deepEqual(open.map(row => [row.number, row.owedMinor, row.daysLate, row.bucket]), [['INV-3', 400_00, 80, 'veryLate'], ['INV-2', 300_00, 5, 'late'], ['INV-1', 100_00, 0, 'notDue']]);
  assert.deepEqual(owedByBuyer(open).map(row => [row.buyer, row.owedMinor, row.overdueMinor, row.oldestDaysLate]), [['Zeenat', 400_00, 400_00, 80], ['Alpha', 400_00, 300_00, 5]]);
});

test('late orders: open orders past their date with something left; an order made with no date is not late', () => {
  const now = karachi(2026, 12, 20, 12);
  const order = (id: string, status: string, wanted: number, created: number) => ({ id, reference: id, buyer_name: 'B', status, created_at: created, terms_snapshot: JSON.stringify({ requested_delivery_at: wanted, quantity_milli: 50_000, unit: 'kg' }) });
  const orders = [
    order('late', 'confirmed', karachi(2026, 12, 17, 15), karachi(2026, 12, 1)),
    order('today', 'confirmed', karachi(2026, 12, 20, 1), karachi(2026, 12, 1)),
    order('nodate', 'confirmed', karachi(2026, 12, 1), karachi(2026, 12, 1)),
    order('done', 'dispatched', karachi(2026, 12, 2), karachi(2026, 12, 1)),
    order('allsent', 'partially_dispatched', karachi(2026, 12, 2), karachi(2026, 12, 1)),
  ];
  const late = lateOrders(orders, [{ id: 'late', remaining_milli: 20_000 }, { id: 'allsent', remaining_milli: 0 }], now);
  assert.deepEqual(late.map(row => [row.id, row.daysLate, row.leftMilli]), [['late', 3, 20_000]]);
});

test('rejections group by supplier and by reason; a lot with two reasons counts under both', () => {
  const row = (supplier: string, kg: number, issues: string[]): Rejection => ({ id: supplier + kg, supplier_name: supplier, rejected_milli: kg * 1000, unit: 'kg', decided_at: 1, submitted_at: 1, lot_reference: 'R', product_name: 'P', rejection_status: 'confirmed', issues: issues.map(type => ({ type, severity: 'major' })) });
  const rows = [row('Al-Noor', 200, ['Count out of range']), row('Al-Noor', 50, ['Shade', 'Wet cartons']), row('Crescent', 20, ['Wet cartons']), row('Crescent', 5, [])];
  assert.deepEqual(rejectionsBySupplier(rows).map(r => [r.supplier, r.rejectedMilli, r.lots, r.reasons]), [['Al-Noor', 250_000, 2, ['Count out of range', 'Shade', 'Wet cartons']], ['Crescent', 25_000, 2, ['Wet cartons']]]);
  assert.deepEqual(rejectionReasons(rows, 'None').map(r => [r.reason, r.rejectedMilli, r.lots]), [['Count out of range', 200_000, 1], ['Wet cartons', 70_000, 2], ['Shade', 50_000, 1], ['None', 5_000, 1]]);
});

test('CSV quotes commas, quotes and line breaks, and never lets a cell run as a formula', () => {
  assert.equal(toCsv([['Buyer', 'Owed'], ['Alpha, Knits', 1200], ['Say "hi"', null], ['=HYPERLINK("x")', -5], ['line\nbreak', 0.5]]),
    'Buyer,Owed\r\n"Alpha, Knits",1200\r\n"Say ""hi""",\r\n"\'=HYPERLINK(""x"")",-5\r\n"line\nbreak",0.5\r\n');
  assert.equal(toCsv([['-1', '+92 300', '@x', 'زینت']]), "'-1,'+92 300,'@x,زینت\r\n");
});

// 25 Dec factory journey: the owed CSV wrote 448371 for PKR 4,48,370.50, so the owner's books were 50 paisa off.
test('the CSV keeps the paisa of what is owed', () => {
  assert.equal(rupeesOf(44_837_050), 448370.5);
  assert.equal(rupeesOf(104_837_100), 1048371);
  assert.equal(rupeesOf(1), 0.01);
  assert.equal(toCsv([['Owed'], [rupeesOf(44_837_050)]]).trim().split('\r\n')[1], '448370.5');
});
