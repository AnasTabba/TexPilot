// Words for an approval request (src/approval-text.ts) and display text from server values (src/shared/display-text.ts).
// On 19 Dec an escalated QC rejection passed nested evidence objects to React and the whole admin app went blank; every
// value these helpers return must be a string, whatever shape the server sends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approvalFacts, approvalRequester, approvalSentence, type ApprovalFact } from '../src/approval-text.ts';
import { displayText } from '../src/shared/display-text.ts';

const en = (english: string) => english;
const ur = (english: string, urdu?: string) => urdu ?? english;
const FSI = '\u2068', PDI = '\u2069';
const allStrings = (facts: ApprovalFact[]) => facts.every(fact => typeof fact.label === 'string' && typeof fact.value === 'string' && fact.label && fact.value);

test('display text is a string for every value the server could send', () => {
  assert.equal(displayText('RCV-2044'), 'RCV-2044');
  assert.equal(displayText(''), '');
  assert.equal(displayText(42), '42');
  assert.equal(displayText(0), '0');
  for (const value of [null, undefined, true, false, NaN, Infinity, {}, { en: 'x' }, [], ['a'], () => 1]) assert.equal(displayText(value), '', String(value));
});

test('an escalated rejection reads as named facts, never as objects', () => {
  // The shape quality.mjs describeInspection returns for an escalation.
  const evidence = {
    inspection: { accepted_milli: 0, rejected_milli: 200_000, unit: 'kg', note: 'Whole lot under count.', rejection_reason: null, product: 'Combed cotton Ne 30/1', supplier: 'Al-Noor Spinning Mills' },
    issues: [{ id: 'i1', type: 'Count out of range', severity: 'critical', description: 'Tested Ne 27.4', status: 'escalated', created_at: 1 }],
    photos: [],
  };
  const proposed = { confirm: { claimMinor: 2_501_000 }, reject: { rejectionStatus: 'dismissed', dismissOutcome: 're_inspect' } };
  assert.deepEqual(approvalFacts(evidence, en, 'PKR'), [
    { label: 'Accepted', value: '0 kg' }, { label: 'Rejected', value: '200 kg' }, { label: 'Note', value: 'Whole lot under count.' },
    { label: 'Material', value: 'Combed cotton Ne 30/1' }, { label: 'Supplier', value: 'Al-Noor Spinning Mills' },
    { label: 'Issues', value: '1' }, { label: 'Photos', value: '0' },
  ]);
  assert.deepEqual(approvalFacts(proposed, en, 'PKR'), [{ label: 'Claim', value: 'PKR 25,010.00' }]);
  assert.equal(approvalFacts(evidence, ur, 'PKR')[1].label, 'مسترد');
});

test('ids, versions, unknown fields and automation gates are left out; codes read as words', () => {
  // A dispatch stock issue (dispatch.mjs) and a purchase award (procurement.mjs).
  const issue = { lot: 'LOT-1024', product: 'Combed cotton', stage: 'finished', kind: 'shortage', differenceGrams: -5000, description: 'Two cones short',
    dispatchId: 'd-1', currentGrams: 120_000, correctionGrams: null, correctionReason: undefined, gates: { qc: true, terms: { signed: false } } };
  assert.deepEqual(approvalFacts(issue, en, 'PKR'), [
    { label: 'Batch', value: 'LOT-1024' }, { label: 'Material', value: 'Combed cotton' }, { label: 'Stage', value: 'Finished stock' },
    { label: 'Kind', value: 'Shortage' }, { label: 'Difference', value: '-5 kg' }, { label: 'Description', value: 'Two cones short' }, { label: 'Stock now', value: '120 kg' },
  ]);
  const award = { rfq: { reference: 'RFQ-2026-0012', title: 'Combed cotton', quantity_milli: 2_500_000, unit: 'tonne' }, bid: { id: 'b1', price_minor: 125050, version: 1 },
    supplier: { id: 's1', name: 'Al-Noor Spinning Mills' }, termsSnapshot: { payment_terms: '30 days' } };
  assert.deepEqual(approvalFacts(award, en, 'USD'), [
    { label: 'Reference', value: 'RFQ-2026-0012' }, { label: 'Title', value: 'Combed cotton' }, { label: 'Quantity', value: '2,500 tonne' },
    { label: 'Price', value: 'USD 1,250.50' }, { label: 'Supplier', value: 'Al-Noor Spinning Mills' }, { label: 'Payment terms', value: '30 days' },
  ]);
  assert.deepEqual(approvalFacts({ bidId: 'x', bidVersion: 2, totalMinor: 100 }, en, 'PKR'), [{ label: 'Total', value: 'PKR 1.00' }]);
});

test('malformed evidence never throws and never yields an object', () => {
  for (const value of [null, undefined, 'text', 7, [], [{ note: 'x' }], { note: { en: 'x' } }, { issues: 'three' }, { rejected_milli: 'lots' }, { stage: { raw: 1 } },
    { a: { b: { c: { note: 'too deep' } } } }, { claimMinor: NaN }, { delivery_at: 'soon' }, { supplier: { id: 's1' } }]) {
    const facts = approvalFacts(value, en, 'PKR');
    assert.ok(allStrings(facts), JSON.stringify(value));
  }
  // A known field two records down is still read; three down is not.
  assert.deepEqual(approvalFacts({ a: { b: { note: 'two down' } } }, en, 'PKR'), [{ label: 'Note', value: 'two down' }]);
  assert.deepEqual(approvalFacts({ a: { b: { c: { note: 'too deep' } } } }, en, 'PKR'), []);
  // The same fact from two records is shown once.
  assert.deepEqual(approvalFacts({ claim: { supplier_name: 'Noor' }, order: { supplier: 'Noor' } }, en, 'PKR'), [{ label: 'Supplier', value: 'Noor' }]);
});

test('the requester is the person by name, the system, or said plainly when unknown', () => {
  const names = { u1: 'Saima', u2: '  ' };
  assert.deepEqual(approvalRequester('u1', names), { kind: 'person', name: 'Saima' });
  assert.deepEqual(approvalRequester('system:credit_alerts', names), { kind: 'system' });
  assert.deepEqual(approvalRequester('u2', names), { kind: 'unknown' });
  assert.deepEqual(approvalRequester('u9', names), { kind: 'unknown' });
  assert.deepEqual(approvalRequester(undefined, names), { kind: 'unknown' });
  assert.deepEqual(approvalRequester({ id: 'u1' }, names), { kind: 'unknown' });
});

test('the approval sentence never starts with an empty name, in English or Urdu', () => {
  const saima = approvalRequester('u1', { u1: 'Saima' });
  assert.equal(approvalSentence(saima, 'Escalation', 'PKR 25,010.00', 'en'), 'Saima asks to approve Escalation for PKR 25,010.00.');
  assert.equal(approvalSentence({ kind: 'system' }, 'Claim', 'PKR 1.00', 'en'), 'Raised automatically: Claim for PKR 1.00.');
  assert.equal(approvalSentence({ kind: 'unknown' }, 'Claim', 'PKR 1.00', 'en'), 'Approval needed: Claim for PKR 1.00.');
  assert.equal(approvalSentence(saima, 'اضافہ شدہ معاملہ', 'PKR 25,010.00', 'ur'), `${FSI}Saima${PDI} نے منظوری مانگی ہے: ${FSI}اضافہ شدہ معاملہ${PDI}، ${FSI}PKR 25,010.00${PDI}۔`);
  assert.match(approvalSentence({ kind: 'unknown' }, 'دعویٰ', 'PKR 1.00', 'ur'), /^منظوری درکار ہے: /);
  assert.match(approvalSentence({ kind: 'system' }, 'دعویٰ', 'PKR 1.00', 'ur'), /^خودکار طور پر درج درخواست: /);
});
