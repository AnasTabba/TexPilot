import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { AUDIT_KINDS, NO_AUDIT_FILTER, auditActor, auditDestination, auditFilterFromHash, auditFilterToHash, auditQueries, auditQuery, auditReason, auditSentence, kindTypes, mergeAuditPages, type AuditEvent } from '../src/audit-text.ts';

const event = (action: string, extra: Partial<AuditEvent> = {}): AuditEvent => ({ id: 'e1', action, created_at: 0, actor_id: 'u1', actor_name: 'Anas', actor_role: 'admin', object_type: action.split('.')[0], record_id: 'r1', ...extra });

test('audit sentences: raw codes become plain sentences in English and Urdu', () => {
  assert.equal(auditSentence(event('rfq.cancelled'), 'en'), 'Anas cancelled a price request');
  assert.equal(auditSentence(event('rfq.cancelled'), 'ur'), '\u2068Anas\u2069 نے قیمت کی درخواست منسوخ کی');
  assert.equal(auditSentence(event('stock.to_production', { object_type: 'inventory' }), 'en'), 'Anas sent a batch to production');
  assert.equal(auditSentence(event('inspection_report.accepted', { object_type: 'inspection' }), 'en'), 'Anas accepted an inspection report');
});

test('audit sentences carry a readable reference from the detail, never a record id', () => {
  const dispatched = event('dispatch.dispatched', { detail_json: JSON.stringify({ order: 'SO-17', lot: 'lot-uuid' }) });
  assert.equal(auditSentence(dispatched, 'en'), 'Anas dispatched order SO-17');
  assert.equal(auditSentence(event('dispatch.dispatched'), 'en'), 'Anas dispatched order');
  assert.ok(!auditSentence(event('rfq.cancelled', { record_id: 'abc-123' }), 'en').includes('abc-123'));
  assert.equal(auditSentence(event('approval.approved', { detail_json: '{"type":"purchase_award"}' }), 'en'), 'Anas approved a purchase award request');
  assert.equal(auditSentence(event('approval.approved', { detail_json: 'not json' }), 'en'), 'Anas approved a request');
});

test('audit sentences name the team member that was changed', () => {
  assert.equal(auditSentence(event('user.role_changed', { detail_json: '{"from":"supervisor","to":"admin"}' }), 'en', { r1: 'Bilal' }), 'Anas changed Bilal’s role from Supervisor to Admin');
  assert.equal(auditSentence(event('user.renamed', { detail_json: '{"from":"bilal dispatch","to":"Bilal Khan"}' }), 'en'), 'Anas renamed bilal dispatch to Bilal Khan');
  assert.equal(auditSentence(event('user.created', { detail_json: '{"name":"Saleem","role":"supervisor"}' }), 'en'), 'Anas added Saleem to the team');
  assert.equal(auditSentence(event('user.deactivated'), 'en'), 'Anas deactivated a team member');
  // Wrong PINs and locks are written by the system, about the account (pin-check.mjs).
  const system = { actor_id: 'system:pin-check', actor_name: null, actor_role: 'system', object_type: 'user' };
  assert.equal(auditSentence(event('user.pin_failed', { ...system, detail_json: '{"name":"Saima","where":"sign-in","attempts":2}' }), 'en'), 'A wrong PIN was typed for Saima');
  assert.equal(auditSentence(event('user.locked', { ...system, detail_json: '{"name":"Saima","where":"decision","attempts":5,"minutes":5}' }), 'ur'), 'بہت زیادہ غلط پن کی وجہ سے \u2068Saima\u2069 کا اکاؤنٹ بند ہو گیا');
  assert.equal(auditActor(event('user.locked', system), 'en'), 'System');
});

test('a portal password reset names who reset which company, never a password', () => {
  const reset = event('buyer.portal_access_reset', { detail_json: '{"name":"Ali Traders","email":"ali@traders.test","loginId":"l1","requestId":"q1"}' });
  assert.equal(auditSentence(reset, 'en'), 'Anas reset the portal password of the buyer Ali Traders');
  assert.equal(auditSentence(reset, 'ur'), '\u2068Anas\u2069 نے خریدار \u2068Ali Traders\u2069 کا پورٹل پاس ورڈ ری سیٹ کیا');
  assert.equal(auditSentence(event('supplier.portal_access_given'), 'en'), 'Anas gave a supplier its portal login');
});

test('system and outside actors are named, never shown as a dash', () => {
  assert.equal(auditActor(event('rfq.closed', { actor_name: null, actor_id: 'system:purchasing', actor_role: 'system' }), 'en'), 'System');
  assert.equal(auditActor(event('rfq.closed', { actor_name: null, actor_id: null, actor_role: null }), 'ur'), 'سسٹم');
  assert.equal(auditActor(event('bid.submitted', { actor_name: null, actor_id: 's9', actor_role: 'supplier' }), 'en'), 'A supplier');
  assert.equal(auditActor(event('quotation.accepted', { actor_name: null, actor_id: 'b9', actor_role: 'buyer' }), 'en'), 'A buyer');
  assert.equal(auditSentence(event('rfq.closed', { actor_name: null, actor_id: 'system:purchasing', actor_role: 'system' }), 'en'), 'System closed bidding on a price request');
  assert.ok(!auditSentence(event('rfq.closed', { actor_name: null, actor_id: null }), 'en').includes('—'));
});

test('unknown action codes still read as words, not codes', () => {
  assert.equal(auditSentence(event('widget.re_tuned'), 'en'), 'Anas: widget re tuned');
});

test('every action code the server writes has a sentence', () => {
  const server = new URL('../server/', import.meta.url);
  const codes = new Set<string>();
  for (const file of readdirSync(server).filter(name => name.endsWith('.mjs'))) {
    const source = readFileSync(new URL(file, server), 'utf8');
    for (const match of source.matchAll(/audit\([^,]+,[^,]+,\s*'([a-z_]+\.[a-z_]+)'/g)) codes.add(match[1]);
  }
  // Codes built at run time: approval.<status>, inspection decisions, `${kind}.registered`, and the reversal pair.
  for (const code of ['approval.approved', 'approval.rejected', 'inspection_report.accepted', 'inspection_report.rejected', 'rejection.confirmed', 'rejection.dismissed', 'rejection.escalated', 'supplier.registered', 'buyer.registered', 'stock.batch_reversed', 'stock.transfer_reversed', 'threshold.changed', 'dispatch.approved', 'dispatch.held', 'buyer.portal_access_given', 'buyer.portal_access_renewed', 'buyer.portal_access_reset', 'supplier.portal_access_given', 'supplier.portal_access_renewed', 'supplier.portal_access_reset']) codes.add(code);
  assert.ok(codes.size > 60, `found only ${codes.size} codes`);
  for (const code of codes) assert.ok(!auditSentence(event(code), 'en').startsWith('Anas: '), `${code} has no sentence`);
});

test('reasons: blank ones are not shown, stored text is shown exactly as stored', () => {
  assert.equal(auditReason(null), null);
  assert.equal(auditReason(''), null);
  assert.equal(auditReason('   '), null);
  assert.equal(auditReason('nones'), 'nones');
  assert.equal(auditReason('  meri marzi '), '  meri marzi ');
});

test('audit destinations open the record on an admin screen, or nothing', () => {
  assert.equal(auditDestination(event('approval.approved', { object_type: 'approval' })), 'approvals/r1');
  assert.equal(auditDestination(event('stock_report.submitted', { object_type: 'stock_report' })), 'reports/r1');
  assert.equal(auditDestination(event('stock.to_production', { object_type: 'inventory', detail_json: '{"lot":"L 1"}' })), 'inventory/L%201');
  assert.equal(auditDestination(event('po.cancelled', { object_type: 'po' })), 'procurement/board/order:r1');
  assert.equal(auditDestination(event('user.removed')), 'team');
  assert.equal(auditDestination(event('invoice.voided')), null);
});

test('audit filters round-trip through the URL hash without slashes', () => {
  const filter = { person: 'u1', kind: 'rfq', record: 'a/b c', from: '2026-11-01', to: '2026-11-25' };
  const hash = auditFilterToHash(filter);
  assert.ok(!hash.includes('/'));
  assert.deepEqual(auditFilterFromHash(hash), filter);
  assert.equal(auditFilterToHash(NO_AUDIT_FILTER), '');
  assert.deepEqual(auditFilterFromHash(''), NO_AUDIT_FILTER);
  assert.deepEqual(auditFilterFromHash('from=yesterday&kind=rfq'), { ...NO_AUDIT_FILTER, kind: 'rfq' });
});

test('audit filters use only the existing server query parameters, on factory (Karachi) days', () => {
  const query = new URLSearchParams(auditQuery({ person: 'u1', kind: 'rfq', record: 'r1', from: '2026-11-01', to: '2026-11-01' }, '5:e1'));
  assert.deepEqual([...query.keys()].sort(), ['actor', 'before', 'from', 'objectId', 'objectType', 'to']);
  assert.equal(Number(query.get('from')), Date.UTC(2026, 10, 1) - 5 * 3600000);
  assert.equal(Number(query.get('to')) - Number(query.get('from')), 86400000 - 1);
  assert.equal(auditQuery(NO_AUDIT_FILTER), '');
});

test('every audit kind in the filter has both languages', () => {
  for (const [kind, en, ur, types] of AUDIT_KINDS) assert.ok(kind && en && ur && types.length);
});

// The object_type each server audit() call stores: its explicit objectType, else the action prefix (erp-utils.mjs audit()).
function storedObjectTypes() {
  const server = new URL('../server/', import.meta.url), types = new Set<string>();
  for (const file of readdirSync(server).filter(name => name.endsWith('.mjs') && name !== 'erp-utils.mjs')) {
    const source = readFileSync(new URL(file, server), 'utf8');
    for (const match of source.matchAll(/\baudit\(/g)) {
      let depth = 1, end = match.index + match[0].length;
      while (depth && end < source.length) { const c = source[end++]; if ('([{'.includes(c)) depth++; else if (')]}'.includes(c)) depth--; }
      const call = source.slice(match.index + match[0].length, end - 1);
      const explicit = call.match(/objectType\s*:\s*'([a-z_]+)'/)?.[1];
      // Actions chosen at run time: a ternary of literals, `${kind}.registered` (supplier or buyer), 'approval.' + status, DECIDED[...] (objectType given).
      const literals = [...call.matchAll(/'([a-z_]+)\.[a-z_]*'/g)].map(m => m[1]);
      if (explicit) types.add(explicit);
      else if (call.includes('${kind}.registered')) { types.add('supplier'); types.add('buyer'); }
      else for (const prefix of literals.slice(0, 2)) types.add(prefix);
    }
  }
  return types;
}

test('M2: the Kind filter covers every object type the server stores, and nothing it never stores', () => {
  const stored = storedObjectTypes();
  for (const type of ['sales', 'user_threshold', 'buyer_rating', 'receipt', 'sale', 'issue', 'photo', 'product', 'tracking', 'threshold']) assert.ok(stored.has(type), `scan missed ${type}`);
  const covered = new Set(AUDIT_KINDS.flatMap(([, , , types]) => types));
  for (const type of stored) assert.ok(covered.has(type), `no Kind covers stored object_type ${type}`);
  for (const type of covered) assert.ok(stored.has(type), `Kind lists ${type}, which the server never stores`);
  assert.equal(new Set(AUDIT_KINDS.flatMap(([, , , types]) => types)).size, AUDIT_KINDS.flatMap(([, , , types]) => types).length, 'a type sits under two kinds');
  assert.ok(kindTypes('quotation').includes('sales') && kindTypes('quotation').includes('quotation'));
  assert.ok(kindTypes('user').includes('user_threshold'));
});

test('a kind with several stored types is one read per type, each with the other filters unchanged', () => {
  const filter = { ...NO_AUDIT_FILTER, kind: 'user', person: 'u1' };
  const queries = auditQueries(filter, '9:e9').map(query => new URLSearchParams(query));
  assert.deepEqual(queries.map(query => query.get('objectType')), ['user', 'user_threshold']);
  for (const query of queries) { assert.equal(query.get('actor'), 'u1'); assert.equal(query.get('before'), '9:e9'); }
  assert.deepEqual(auditQueries(NO_AUDIT_FILTER), ['']);
  // An old link with a raw stored type still filters by that one type.
  assert.equal(new URLSearchParams(auditQueries({ ...NO_AUDIT_FILTER, kind: 'user_threshold' })[0]).get('objectType'), 'user_threshold');
});

test('merged pages keep server order, drop duplicates and page on from the last row shown', () => {
  const row = (id: string, at: number) => ({ id, action: 'user.created', created_at: at });
  const merged = mergeAuditPages([{ events: [row('b', 5), row('a', 3)], next: null }, { events: [row('c', 5), row('a', 3), row('d', 1)], next: null }], 3);
  assert.deepEqual(merged.events.map(event => event.id), ['c', 'b', 'a']);
  assert.equal(merged.next, '3:a');
  assert.equal(mergeAuditPages([{ events: [row('a', 1)], next: null }]).next, null);
  assert.equal(mergeAuditPages([{ events: [row('a', 1)], next: '1:a' }, { events: [], next: null }]).next, '1:a');
});

test('stored text goes into the sentence untouched: no replacement patterns, no squeezed spaces', () => {
  assert.equal(auditSentence(event('user.created', { detail_json: JSON.stringify({ name: "Ali $& Sons  $'" }) }), 'en'), "Anas added Ali $& Sons  $' to the team");
  assert.equal(auditSentence(event('dispatch.dispatched', { actor_name: 'Bilal  Khan', detail_json: '{"order":"SO  1"}' }), 'en'), 'Bilal  Khan dispatched order SO  1');
});
