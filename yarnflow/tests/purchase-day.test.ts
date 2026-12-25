import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrivalReference, bidStanding, daysLate, dialable, lastRating, lastRequest, nextReference, orderTotal, repeatValues, type RfqRow } from '../src/purchase-day-rules.ts';
import { localFactoryInput, rate as money } from '../src/erp-client.ts';
import type { SupplierBid } from '../src/erp-client.ts';

// The purchase manager's day (22 Dec): the rules behind the one-screen purchasing jobs (src/purchase-day-rules.ts).
const day = 86_400_000, now = Date.UTC(2026, 11, 22, 5, 0);
const rfq = (over: Partial<RfqRow>): RfqRow => ({ id: 'r', reference: 'RFQ-1', title: 'Combed cotton Ne 30/1', category_id: 'cotton', specifications: 'Combed ring-spun, 30/1', quantity_milli: 800_000, unit: 'kg', delivery_location: 'FAZ Textile, Karachi', deadline_at: now + day, requested_delivery_at: now + 7 * day, status: 'open', created_at: now, ...over });

test('a money figure keeps its paisa: PKR 1,215.50 is never shown as PKR 1,216', () => {
  // The browser puts a no-break space after the currency code.
  const rate = (minor: number, currency: string) => money(minor, currency).replace(/\u00a0/g, ' ');
  assert.equal(rate(121_550, 'PKR'), 'PKR 1,215.50');
  assert.notEqual(rate(121_550, 'PKR'), rate(121_600, 'PKR'));
  // Whole amounts read as before, in lakh grouping.
  assert.equal(rate(119_900, 'PKR'), 'PKR 1,199');
  assert.equal(rate(100_040_000, 'PKR'), 'PKR 10,00,400');
  assert.equal(rate(100, 'USD'), '$1.00');
});

test('a new price request starts from the newest one that was not cancelled, with its dates moved to today', () => {
  const older = rfq({ id: 'a', title: 'Older', created_at: now - 20 * day });
  const cancelled = rfq({ id: 'c', title: 'Cancelled', status: 'cancelled', created_at: now - day });
  const closedCancelled = rfq({ id: 'd', title: 'Closed by cancelling', status: 'closed', cancelled_at: now - day, created_at: now - day });
  const newest = rfq({ id: 'b', title: 'Combed cotton Ne 30/1, top-up', created_at: now - 3 * day, deadline_at: now - 2 * day, requested_delivery_at: now + 4 * day });
  assert.equal(lastRequest([older, cancelled, closedCancelled, newest])?.id, 'b');
  assert.equal(lastRequest([cancelled]), null);
  const later = now + 10 * day;
  const values = repeatValues(newest, later, ['cotton', 'blended']);
  assert.deepEqual({ ...values, deadline: undefined, delivery: undefined }, { title: 'Combed cotton Ne 30/1, top-up', categoryId: 'cotton', specifications: 'Combed ring-spun, 30/1', qty: '800', unit: 'kg', deliveryLocation: 'FAZ Textile, Karachi', intervention: '', deadline: undefined, delivery: undefined });
  // The bids were due a day after it was made and the yarn a week after: so again from today.
  assert.equal(values.deadline, localFactoryInput(later + day));
  assert.equal(values.delivery, localFactoryInput(later + 7 * day));
  // A category that no longer exists falls back to the first one; a deadline that was hours away becomes a day.
  const odd = repeatValues(rfq({ category_id: 'gone', deadline_at: now + 3_600_000, requested_delivery_at: now + 2 * 3_600_000, quantity_milli: 12_500 }), later, ['blended']);
  assert.equal(odd.categoryId, 'blended');
  assert.equal(odd.qty, '12.5');
  assert.equal(odd.deadline, localFactoryInput(later + day));
  assert.equal(odd.delivery, localFactoryInput(later + day));
});

test('the next arrival reference follows the factory\'s newest one and is never one already used', () => {
  assert.equal(nextReference(['RCV-2045', 'RCV-2043', 'RCV-2041']), 'RCV-2046');
  // The newest arrival is not always the highest number.
  assert.equal(nextReference(['RCV-2043', 'RCV-2045', 'RCV-2041']), 'RCV-2046');
  assert.equal(nextReference(['RCV-2045', 'RCV-2046 ']), 'RCV-2047');
  assert.equal(nextReference(['LOT-009']), 'LOT-010');
  assert.equal(nextReference(['first arrival', 'B7']), 'B8');
  assert.equal(nextReference(['no number']), '');
  assert.equal(nextReference([]), '');
  // A name a stock batch already has is skipped too.
  assert.equal(nextReference(['RCV-2045'], ['RCV-2046']), 'RCV-2047');
});

test('a new arrival starts from the factory\'s own numbering, or LOT-0001 in a new factory (25 Dec)', () => {
  // Arrivals lead; a stock batch with the next name is skipped.
  assert.deepEqual(arrivalReference(['RCV-2045', 'RCV-2044'], ['LOT-1024', 'RCV-2046']), { reference: 'RCV-2047', from: 'arrivals', last: 'RCV-2045' });
  // No arrivals yet: the pattern of the stock brought in with its own numbers.
  assert.deepEqual(arrivalReference([], ['B-0099', 'opening stock']), { reference: 'B-0100', from: 'stock', last: 'B-0099' });
  assert.deepEqual(arrivalReference(['first one'], ['LOT-1024']), { reference: 'LOT-1025', from: 'stock', last: 'LOT-1024' });
  // A new factory: nothing numbered anywhere.
  assert.deepEqual(arrivalReference([], []), { reference: 'LOT-0001', from: 'first', last: '' });
  assert.deepEqual(arrivalReference(['LOT-0001 '], []).reference, 'LOT-0002');
  assert.deepEqual(arrivalReference(['opening'], ['LOT-0001x']), { reference: 'LOT-0001', from: 'first', last: '' });
});

test('a bid knows whether it is the cheapest of the bids still on offer', () => {
  const bid = (id: string, price: number, over: Partial<SupplierBid> = {}): SupplierBid => ({ id, rfq_id: 'r', supplier_id: id, quantity_milli: 1_000_000, price_minor: price, currency: 'PKR', payment_terms: '30 days', delivery_at: now + 5 * day, valid_until: now + 3 * day, note: '', version: 1, status: 'submitted', ...over });
  const bids = [bid('alnoor', 124_000), bid('lahore', 121_550), bid('faisalabad', 126_200), bid('ended', 100_000, { valid_until: now - day }), bid('rejected', 99_000, { status: 'rejected' }), bid('other', 90_000, { rfq_id: 'x' })];
  assert.deepEqual({ ...bidStanding(bids[1], bids, now), lowest: undefined }, { count: 3, isLowest: true, aboveMinor: 0, lowest: undefined });
  const dearer = bidStanding(bids[0], bids, now);
  assert.equal(dearer.isLowest, false);
  assert.equal(dearer.lowest.id, 'lahore');
  assert.equal(dearer.aboveMinor, 2_450);
  assert.equal(orderTotal(121_550, 1_000_000), 121_550_000);
  assert.equal(orderTotal(125_050, 800_000), 100_040_000);
});

test('the first arrival against the due date, in factory days; the last rating that still counts', () => {
  const due = Date.UTC(2026, 11, 28, 0, 25);
  assert.equal(daysLate([], due), null);
  assert.equal(daysLate([due - 3 * day, due + day], due), -3);
  assert.equal(daysLate([due + 2 * day + 3_600_000], due), 2);
  assert.equal(daysLate([due + 3_600_000], due), 0);
  assert.deepEqual(lastRating([
    { delivery: 4, quality: 4, terms: 5, created_at: now - 9 * day },
    { delivery: 1, quality: 1, terms: 1, created_at: now - day, voided_at: now, void_reason: 'Wrong supplier' },
    { delivery: null, quality: null, terms: null, created_at: now },
  ]), { delivery: 4, quality: 4, terms: 5, at: now - 9 * day });
  assert.equal(lastRating([]), null);
  assert.equal(dialable('+92 300 111-2233'), '+923001112233');
  assert.equal(dialable('0300 1112233'), '03001112233');
});
