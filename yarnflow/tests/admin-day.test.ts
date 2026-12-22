import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approvalBrief, claimBrief, makePin, peopleIn, weakPin } from '../src/admin-day-rules.ts';
// @ts-expect-error: the server is plain JavaScript.
import { weakPin as serverWeakPin } from '../server/auth.mjs';

// The factory admin's day (22 Dec): what a decision means, worked out from the request's own evidence.
const nb = (text: string) => text.replace(/\u00a0/g, ' ');

test('a purchase award says who gets the order, for how much, and that it is over the limit', () => {
  const brief = approvalBrief({ type: 'purchase_award', amount: 124_000_000, threshold: 50_000_000, unit: 'minor', currency: 'PKR' }, {
    label: 'RFQ-1', currency: 'PKR',
    evidence: { rfq: { reference: 'RFQ-1', title: 'Combed cotton Ne 30/1, February', quantity_milli: 1_000_000, unit: 'kg' }, bid: { price_minor: 124_000, delivery_at: Date.UTC(2027, 0, 3, 7), payment_terms: '30 days after delivery' }, supplier: { name: 'Al-Noor Spinning Mills' } },
    proposed: { totalMinor: 124_000_000 },
  }, 'PKR', 'en');
  assert.equal(brief.headline, 'Order 1,000 kg of Combed cotton Ne 30/1, February from Al-Noor Spinning Mills');
  assert.deepEqual(brief.rows.map(row => nb(row[1])), ['Al-Noor Spinning Mills', 'PKR 12,40,000.00', '3 Jan 2027']);
  assert.equal(nb(brief.rows[1][2]!), 'Over the PKR 5,00,000.00 limit');
  assert.equal(nb(brief.ifApproved), 'A purchase order goes to Al-Noor Spinning Mills for PKR 12,40,000.00. The purchase manager is told.');
  assert.ok(brief.reasons.every(reason => reason.length >= 5));
});

test('a stock write-off says what comes off which batch, and what stays if it is rejected', () => {
  const row = { type: 'inventory_adjustment', amount: 25_000, threshold: 10_000, unit: 'grams' };
  const object = { label: 'Combed cotton Ne 30/1 · LOT-1024', currency: null, evidence: { lot: 'LOT-1024', product: 'Combed cotton Ne 30/1', stage: 'raw', kind: 'write_off', currentGrams: 6_750_000, reason: 'Wet cartons' }, proposed: { deltaGrams: -25_000, balanceGrams: 6_725_000 } };
  const en = approvalBrief(row, object, 'PKR', 'en');
  assert.equal(en.headline, 'Take 25 kg off LOT-1024');
  assert.equal(en.ifApproved, '25 kg comes off batch LOT-1024 now, in the stock and its history.');
  assert.equal(en.ifRejected, 'The stock stays at 6,750 kg. The supervisor is told why.');
  assert.equal(en.approved, 'Approved: 25 kg taken off batch LOT-1024.');
  // In Urdu the batch is set apart and never breaks at its hyphen.
  const ur = approvalBrief(row, object, 'PKR', 'ur');
  assert.ok(ur.headline.includes('\u2068LOT\u20111024\u2069'));
  assert.ok(ur.reasons.every(reason => reason.length >= 5));
});

test('an escalation says the claim that opens if it is approved, and the re-inspection if it is rejected', () => {
  const brief = approvalBrief({ type: 'escalation', amount: 25_010_000, threshold: null, unit: 'minor' }, {
    label: 'RCV-2044', currency: 'PKR',
    evidence: { inspection: { rejected_milli: 200_000, unit: 'kg', product: 'Combed cotton Ne 30/1', supplier: 'Al-Noor Spinning Mills' }, issues: [{ type: 'Count out of range', description: 'Tested Ne 27.4' }] },
    proposed: { confirm: { claimMinor: 25_010_000 } },
  }, 'PKR', 'en');
  assert.deepEqual(brief.rows.map(row => nb(row[1])), ['200 kg', 'Count out of range', 'PKR 2,50,100.00']);
  assert.equal(nb(brief.ifApproved), 'The rejection stands and a claim of PKR 2,50,100.00 against Al-Noor Spinning Mills opens under Claims.');
  assert.equal(brief.ifRejected, 'The rejection is dropped: the 200 kg goes back for another inspection. No claim is made.');
});

test('odd or missing evidence never throws: the brief falls back to the amount', () => {
  for (const object of [null, 'text', { evidence: 'not an object' }, { evidence: { rfq: null, bid: 7 }, proposed: [] }]) {
    for (const type of ['purchase_award', 'po_change', 'inventory_adjustment', 'dispatch_stock_issue', 'escalation', 'claim', 'something_new']) {
      const brief = approvalBrief({ type, amount: 1000, threshold: null, unit: 'minor' }, object, 'PKR', 'en');
      assert.equal(typeof brief.headline, 'string');
      assert.ok(brief.rows.every(row => typeof row[1] === 'string'));
    }
  }
});

test('settling a claim says what the supplier does', () => {
  const claim = { supplier_name: 'Al-Noor Spinning Mills', product_name: 'Combed cotton', lot_reference: 'RCV-2041', rejected_milli: 50_000, unit: 'kg' };
  assert.equal(nb(claimBrief(claim, 'claim', 6_252_500, 'PKR', 'en').done), 'Settled: Al-Noor Spinning Mills pays back PKR 62,525.00 (batch RCV-2041).');
  assert.equal(claimBrief(claim, 'return', 6_252_500, 'PKR', 'en').what, 'The 50 kg goes back to Al-Noor Spinning Mills');
  assert.equal(claimBrief(claim, 'replacement', 6_252_500, 'PKR', 'en').what, 'Al-Noor Spinning Mills sends 50 kg again');
});

test('a made PIN is never one the server refuses: the weak rule is the server\'s, for all 10,000 PINs', () => {
  for (let n = 0; n < 10_000; n++) { const pin = String(n).padStart(4, '0'); assert.equal(weakPin(pin), serverWeakPin(pin), pin); }
  // Fed 1234 (weak), then 1111 (weak), then 4826: the first two are skipped.
  const picks = [0.1234, 0.1111, 0.4826];
  assert.equal(makePin(() => picks.shift()!), '4826');
  for (let i = 0; i < 500; i++) assert.equal(weakPin(makePin()), false);
});

test('who did what: people only, most active first', () => {
  const names = { a: 'Anas', s: 'Saima', p: 'Pervaiz' };
  const events = [{ actor_id: 's' }, { actor_id: 'p' }, { actor_id: 's' }, { actor_id: 'system:sign-in' }, { actor_id: null }, { actor_id: 'gone' }];
  assert.deepEqual(peopleIn(events, names), [{ id: 's', name: 'Saima', count: 2 }, { id: 'p', name: 'Pervaiz', count: 1 }]);
});
