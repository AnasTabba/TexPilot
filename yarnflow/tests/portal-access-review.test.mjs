// Review 25 Dec: a look-alike company name can't register past the refusal, and a forced password change can't keep
// the starting password in other capitals or with spaces. Both tests failed before the fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inventoryApi } from '../server/inventory.mjs';
import { portalFixture, PIN } from './portal-fixture.mjs';

async function portal(f, path, body, cookie, headers = {}) {
  const response = await inventoryApi(new Request('https://yarnflow.test/api' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Origin: 'https://yarnflow.test', 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), f.env);
  const text = await response.text();
  return { status: response.status, data: text.startsWith('{') ? JSON.parse(text) : null, text, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}

for (const [kind, table, ok, register, insert] of [['buyer', 'buyers', 'active', '/buyer/register', f => f.insertBuyer({ status: 'active' })], ['supplier', 'suppliers', 'approved', '/portal/register', f => f.insertSupplier({ status: 'approved' })]]) {
  test(`${kind}: a name with invisible characters or tatweel is refused like the name on file`, async () => {
    const f = await portalFixture();
    for (const [stored, sent, ip] of [
      ['Noor Textiles', 'Noor\u200b Textiles', '1'],     // zero-width space
      ['Acme Mills', 'Ac\u00adme Mills', '2'],          // soft hyphen
      ['Star Fabrics', 'Star\u200d Fabrics', '3'],       // zero-width joiner
      ['نور ٹیکسٹائل', 'نـور ٹیکسٹائل', '4'],           // Arabic tatweel U+0640
    ]) {
      f.sql.prepare(`UPDATE ${table} SET name=? WHERE id=?`).run(stored, await insert(f));
      const body = { company: sent, contactName: 'Some One', email: `x${ip}@evil.test`, phone: '+923001234567', city: 'Lahore', password: 'a long password 123', ...(kind === 'supplier' ? { categories: ['cotton'] } : {}) };
      const r = await portal(f, register, body, null, { 'CF-Connecting-IP': ip });
      assert.equal(r.status, 409, `${JSON.stringify(sent)} should be refused like ${stored}: ${r.text}`);
    }
  });
}

test('the forced change refuses the starting password in capitals or with spaces, and a real new one still works', async () => {
  const f = await portalFixture();
  await f.person('Sana', 'sales_manager');
  const buyerId = await f.insertBuyer({ status: 'active' });
  const given = await f.call('/erp/portal-access/buyers', { id: crypto.randomUUID(), buyerId, email: 'b@co.test', pin: PIN }, 'Sana');
  assert.equal(given.status, 201);
  const starting = given.data.startingPassword;
  const half = await portal(f, '/buyer/login', { email: 'b@co.test', password: starting });
  assert.equal(half.data.mustChangePassword, true);
  for (const variant of [starting.toUpperCase(), starting + ' ', ' ' + starting + '-2026']) {
    const refused = await portal(f, '/buyer/password', { currentPassword: starting, newPassword: variant }, half.cookie);
    assert.equal(refused.status, 422, `${JSON.stringify(variant)}: ${refused.text}`);
  }
  const changed = await portal(f, '/buyer/password', { currentPassword: starting, newPassword: 'mill gate blue 4471' }, half.cookie);
  assert.equal(changed.status, 200, changed.text);
  const full = await portal(f, '/buyer/login', { email: 'b@co.test', password: 'mill gate blue 4471' });
  assert.equal(full.status, 200); assert.equal(full.data.mustChangePassword, undefined);
});
