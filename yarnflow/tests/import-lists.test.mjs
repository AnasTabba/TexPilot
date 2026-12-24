import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portalFixture } from './portal-fixture.mjs';
import { IMPORT_LIMIT } from '../server/import-lists.mjs';

// "Bring in your lists" (server/import-lists.mjs): an admin adds buyers and suppliers from the factory's own list, one
// record per request with its own request id.
const fixture = async () => { const f = await portalFixture(); await f.person('Sana', 'sales_manager'); await f.person('Pervaiz', 'purchase_manager'); await f.person('Bilal', 'admin'); return f; };
const buyer = (extra = {}) => ({ id: crypto.randomUUID(), name: 'Ali Traders', contactName: 'Ali Raza', email: 'ali@traders.pk', phone: '+923001234567', city: 'Faisalabad', notes: '', ...extra });
const supplier = (extra = {}) => ({ id: crypto.randomUUID(), name: 'Noor Spinning', contactName: 'Noor', email: '', phone: '+924235761234', city: 'Lahore', website: '', categories: ['cotton'], ...extra });
const count = (f, table) => f.sql.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

test('an admin adds a buyer from a list: approved, audited, in their own factory', async () => {
  const f = await fixture(), body = buyer();
  const added = await f.call('/erp/import/buyers', body);
  assert.equal(added.status, 201, added.text);
  assert.equal(added.data.buyer.status, 'active');
  const row = f.sql.prepare('SELECT * FROM buyers WHERE id=?').get(body.id);
  assert.equal(row.workspace_id, f.workspaceId); assert.equal(row.created_by, f.adminId); assert.equal(row.email, 'ali@traders.pk');
  const audit = f.sql.prepare("SELECT * FROM erp_audit_events WHERE action='buyer.imported'").get();
  assert.equal(audit.record_id, body.id); assert.equal(audit.actor_id, f.adminId); assert.equal(audit.object_type, 'buyer');
  assert.deepEqual(JSON.parse(audit.new_json), { name: 'Ali Traders', status: 'active' });
  // The sales screens read it like any other buyer.
  const summary = await f.call('/erp/sales/buyers/summary', undefined, 'Sana');
  assert.ok(summary.data.buyers.some(item => item.id === body.id && item.status === 'active'));
});

test('only an admin may bring in lists; other roles get 403 and nothing is saved', async () => {
  const f = await fixture();
  for (const as of ['Sana', 'Pervaiz']) {
    assert.equal((await f.call('/erp/import/buyers', buyer(), as)).status, 403);
    assert.equal((await f.call('/erp/import/suppliers', supplier(), as)).status, 403);
  }
  assert.equal(count(f, 'buyers'), 0); assert.equal(count(f, 'suppliers'), 0);
  assert.equal((await f.call('/erp/import/buyers', undefined)).status, 404);
  assert.equal((await f.call('/erp/import/products', buyer())).status, 404);
});

test('a lost answer sent again is saved once; the id with other values, or from another admin, is 409', async () => {
  const f = await fixture(), body = buyer();
  assert.equal((await f.call('/erp/import/buyers', body)).status, 201);
  const again = await f.call('/erp/import/buyers', body);
  assert.equal(again.status, 200); assert.equal(again.data.replayed, true); assert.equal(again.data.buyer.id, body.id);
  assert.equal(count(f, 'buyers'), 1);
  const other = await f.call('/erp/import/buyers', { ...body, city: 'Lahore' });
  assert.equal(other.status, 409); assert.equal(other.data.buyer, undefined);
  const colleague = await f.call('/erp/import/buyers', body, 'Bilal');
  assert.equal(colleague.status, 409); assert.equal(colleague.data.buyer, undefined);
  assert.equal(count(f, 'buyers'), 1);
});

test('a name already in the factory is 409, in any case and with spaces around it', async () => {
  const f = await fixture();
  await f.insertBuyer({ status: 'pending' });
  const existing = f.sql.prepare('SELECT name FROM buyers').get().name;
  const refused = await f.call('/erp/import/buyers', buyer({ name: `  ${existing.toUpperCase()} ` }));
  assert.equal(refused.status, 409); assert.equal(refused.data.error, 'A buyer with this name is already in TexPilot.');
  await f.insertSupplier({ name: 'Noor Spinning' });
  assert.equal((await f.call('/erp/import/suppliers', supplier({ name: 'noor spinning' }))).status, 409);
  assert.equal(count(f, 'buyers'), 1); assert.equal(count(f, 'suppliers'), 1);
});

test('two sends of one name at the same moment add it once', async () => {
  const f = await fixture();
  const answers = await Promise.all([f.call('/erp/import/buyers', buyer()), f.call('/erp/import/buyers', buyer())]);
  assert.deepEqual(answers.map(a => a.status).sort(), [201, 409]);
  assert.equal(count(f, 'buyers'), 1);
});

test('spreadsheet formulas are removed before saving; the phone keeps its country code', async () => {
  const f = await fixture(), body = buyer({ name: '=HYPERLINK("http://x.test","Ali")', contactName: '@SUM(1)', city: '+Lahore', notes: '-cmd' });
  assert.equal((await f.call('/erp/import/buyers', body)).status, 201);
  const row = f.sql.prepare('SELECT name,contact_name,city,notes,phone FROM buyers WHERE id=?').get(body.id);
  assert.equal(row.name, 'HYPERLINK("http://x.test","Ali")'); assert.equal(row.contact_name, 'SUM(1)');
  assert.equal(row.city, 'Lahore'); assert.equal(row.notes, 'cmd'); assert.equal(row.phone, '+923001234567');
  const turned = buyer({ name: 'Ali\u202eTraders' });
  assert.equal((await f.call('/erp/import/buyers', turned)).status, 201);
  assert.equal(f.sql.prepare('SELECT name FROM buyers WHERE id=?').get(turned.id).name, 'AliTraders');
  assert.equal((await f.call('/erp/import/buyers', buyer({ name: '==' }))).status, 422);
  assert.equal((await f.call('/erp/import/buyers', buyer({ name: 'Bad Phone', phone: '=1+2' }))).status, 422);
});

test('the same checks as the other screens: optional contact details, a valid email and phone when given', async () => {
  const f = await fixture();
  assert.equal((await f.call('/erp/import/buyers', { id: crypto.randomUUID(), name: 'Only A Name' })).status, 201);
  assert.equal((await f.call('/erp/import/buyers', buyer({ name: 'Bad Mail', email: 'not-an-email' }))).status, 422);
  assert.equal((await f.call('/erp/import/buyers', buyer({ name: 'Local Phone', phone: '03001234567' }))).status, 422);
  assert.equal((await f.call('/erp/import/buyers', buyer({ name: 'Extra', workspaceId: 'x' }))).status, 422);
  assert.equal((await f.call('/erp/import/buyers', buyer({ name: 'Bad id', id: 'row-1' }))).status, 422);
});

test('suppliers come in approved with their categories; a category is required', async () => {
  const f = await fixture(), body = supplier({ categories: ['synthetic', 'cotton'] });
  assert.equal((await f.call('/erp/import/suppliers', body)).status, 201);
  assert.equal(f.sql.prepare('SELECT status FROM suppliers WHERE id=?').get(body.id).status, 'approved');
  assert.deepEqual(f.sql.prepare('SELECT category_id FROM supplier_category_links WHERE supplier_id=? ORDER BY category_id').all(body.id).map(r => r.category_id), ['cotton', 'synthetic']);
  const list = await f.call('/erp/suppliers', undefined, 'Pervaiz');
  assert.ok(list.data.suppliers.some(item => item.id === body.id && item.status === 'approved'));
  assert.equal((await f.call('/erp/import/suppliers', supplier({ name: 'No Category', categories: [] }))).status, 422);
  assert.equal((await f.call('/erp/import/suppliers', supplier({ name: 'Bad Category', categories: ['gold'] }))).status, 422);
  assert.equal((await f.call('/erp/import/suppliers', body)).status, 200);
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM erp_audit_events WHERE action='supplier.imported'").get().n, 1);
});

test('another factory never sees, matches or replays these records', async () => {
  const f = await fixture(), body = buyer();
  assert.equal((await f.call('/erp/import/buyers', body)).status, 201);
  const other = crypto.randomUUID(), now = Date.now();
  f.sql.prepare("INSERT INTO workspaces(id,name,created_at) VALUES(?,?,?)").run(other, 'Second Mill', now);
  f.sql.prepare("UPDATE users SET workspace_id=? WHERE name='Bilal'").run(other);
  // Same name in another factory is no clash there; the same request id is 409 and never names the record.
  const theirs = await f.call('/erp/import/buyers', buyer({ id: crypto.randomUUID() }), 'Bilal');
  assert.equal(theirs.status, 201, theirs.text);
  const reused = await f.call('/erp/import/buyers', body, 'Bilal');
  assert.equal(reused.status, 409); assert.equal(reused.data.buyer, undefined);
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM buyers WHERE workspace_id=?').get(f.workspaceId).n, 1);
});

test(`at most ${IMPORT_LIMIT} records per person and kind in an hour`, async () => {
  const f = await fixture(), now = Date.now();
  const insert = f.sql.prepare("INSERT INTO erp_audit_events(id,workspace_id,actor_id,actor_type,action,record_id,detail_json,created_at,actor_role,object_type,created_by,status,updated_at) VALUES(?,?,?,'staff','buyer.imported',?,'{}',?,'admin','buyer',?,'recorded',?)");
  for (let i = 0; i < IMPORT_LIMIT; i++) insert.run(crypto.randomUUID(), f.workspaceId, f.adminId, crypto.randomUUID(), now - 1000, f.adminId, now);
  const refused = await f.call('/erp/import/buyers', buyer());
  assert.equal(refused.status, 429); assert.match(refused.data.error, /Wait an hour/);
  // Suppliers have their own count, and another admin has their own.
  assert.equal((await f.call('/erp/import/suppliers', supplier())).status, 201);
  assert.equal((await f.call('/erp/import/buyers', buyer({ name: 'Bilal Buyer' }), 'Bilal')).status, 201);
});

test('a failed save that is not a name clash is a 5xx the app can try again, never "already in TexPilot"', async () => {
  const f = await fixture(), body = buyer();
  await f.call('/workspace'); // signed in before the database starts failing
  const batch = f.env.DB.batch;
  f.env.DB.batch = async () => { throw new Error('D1_ERROR: Network connection lost'); };
  const failed = await f.call('/erp/import/buyers', body);
  assert.ok(failed.status >= 500, `${failed.status} ${failed.text}`);
  assert.doesNotMatch(failed.data.error, /already in TexPilot/);
  assert.equal(count(f, 'buyers'), 0);
  // Sent again with the same request id once the database answers: saved once.
  f.env.DB.batch = batch;
  assert.equal((await f.call('/erp/import/buyers', body)).status, 201);
  assert.equal(count(f, 'buyers'), 1);
});

test('a name written with Arabic letters, other spacing or another Unicode form is the same name', async () => {
  const f = await fixture();
  assert.equal((await f.call('/erp/import/buyers', buyer({ name: 'علی ٹریڈرز' }))).status, 201);
  for (const name of ['علي ٹریڈرز', 'علی  ٹریڈرز', 'عَلی ٹریڈرز']) {
    const refused = await f.call('/erp/import/buyers', buyer({ name }));
    assert.equal(refused.status, 409, name); assert.equal(refused.data.error, 'A buyer with this name is already in TexPilot.');
  }
  await f.insertSupplier({ name: 'كاشف ملز' });
  assert.equal((await f.call('/erp/import/suppliers', supplier({ name: 'کاشف ملز' }))).status, 409);
  // Full-width Latin letters (NFKC) and case.
  assert.equal((await f.call('/erp/import/buyers', buyer({ name: 'Ｎoor Exports' }))).status, 201);
  assert.equal((await f.call('/erp/import/buyers', buyer({ name: 'noor exports' }))).status, 409);
  // The name is kept as the admin typed it.
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM buyers WHERE name='علی ٹریڈرز'").get().n, 1);
  assert.equal(count(f, 'buyers'), 2);
});
