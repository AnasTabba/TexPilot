import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isolate, isolateIn, joinParts, listComma, withoutIsolates } from '../src/shared/bidi.ts';
import { auditSentence } from '../src/audit-text.ts';

const FSI = '\u2068', PDI = '\u2069', RLM = '\u200f';

test('English text is unchanged; Urdu isolates each part and uses the Urdu comma', () => {
  assert.equal(joinParts(['RCV-2044', '19 Dec, 08:25'], 'en'), 'RCV-2044, 19 Dec, 08:25');
  assert.equal(joinParts(['RCV-2044', '19 دسمبر، 08:25 AM'], 'ur'), `${RLM}${FSI}RCV-2044${PDI}، ${FSI}19 دسمبر، 08:25 AM${PDI}`);
  assert.equal(joinParts(['', null, undefined, false, '  ', 'Anas'], 'ur'), `${RLM}${FSI}Anas${PDI}`);
  assert.equal(joinParts([], 'ur'), '');
  assert.equal(listComma('ur'), '، ');
  assert.equal(isolateIn('40 kg', 'en'), '40 kg');
  assert.equal(isolateIn('40 kg', 'ur'), `${FSI}40 kg${PDI}`);
  assert.equal(isolate(''), '');
  assert.equal(withoutIsolates(joinParts(['RCV-2044', 'x'], 'ur')), 'RCV-2044، x');
});

test('an Urdu audit sentence keeps a reference and a material name whole; the stored detail is not changed', () => {
  const detail = '{"reference":"RFQ-2026-DD0928DB"}';
  const event = { id: 'e1', action: 'sale.noted', created_at: 1, actor_id: 'u1', actor_name: 'Sana', actor_role: 'sales_manager', detail_json: detail };
  assert.equal(auditSentence(event, 'en'), 'Sana recorded a sale RFQ-2026-DD0928DB');
  assert.equal(auditSentence(event, 'ur'), `${FSI}Sana${PDI} نے فروخت ${FSI}RFQ-2026-DD0928DB${PDI} درج کی`);
  assert.equal(event.detail_json, detail);
  const product = { id: 'e2', action: 'product.created', created_at: 1, actor_id: 'u2', actor_name: 'Anas', actor_role: 'admin', detail_json: '{"name":"Combed cotton Ne 30/1"}' };
  assert.equal(auditSentence(product, 'ur'), `${FSI}Anas${PDI} نے مٹیریل ${FSI}Combed cotton Ne 30/1${PDI} شامل کیا`);
});
