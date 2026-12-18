// Safe retries (SECURITY.md 3.11): a phone sends a write, the answer is lost, and the same send goes again (a second tap,
// or the form restored after an idle lock). The same request id from the same person in the same workspace returns the
// stored record and writes nothing more; the same id with other values is 409; another person's or another factory's
// id never returns that record.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portalFixture, PIN } from './portal-fixture.mjs';
import { userRow } from '../server/auth.mjs';

const uuid = () => crypto.randomUUID();
const count = (f, sql, ...args) => f.sql.prepare(`SELECT COUNT(*) AS n FROM ${sql}`).get(...args).n;
const grams = (f, lotId, stage) => f.sql.prepare('SELECT grams FROM balances WHERE lot_id=? AND stage=?').get(lotId, stage)?.grams ?? 0;

// A second factory with an admin and a supervisor of its own, signed in through the same login route.
async function factoryB(f) {
  const workspaceB = uuid();
  f.sql.prepare('INSERT INTO workspaces(id,name,created_at) VALUES(?,?,?)').run(workspaceB, 'Second factory', Date.now());
  for (const [name, role] of [['Bea Admin', 'admin'], ['Babar', 'supervisor'], ['Basit', 'dispatch']]) { const row = await userRow({ workspaceId: workspaceB, name, role, pin: PIN }); f.sql.prepare(row.sql).run(...row.args); }
  const productB = uuid(), lotB = uuid();
  f.sql.prepare('INSERT INTO products(id,workspace_id,sku,name,created_at) VALUES(?,?,?,?,?)').run(productB, workspaceB, 'SKU-B', 'Factory B cotton', Date.now());
  f.sql.prepare("INSERT INTO lots(id,workspace_id,product_id,batch,supplier,quality,created_at) VALUES(?,?,?,?,'','approved',?)").run(lotB, workspaceB, productB, 'B-1', Date.now());
  return { workspaceB, lotB };
}
const noRecordOf = (answer, ...ids) => { for (const id of ids) assert.ok(!answer.text.includes(id), `the answer names ${id}: ${answer.text}`); };

// 100 kg accepted into raw stock by the supervisor Saima; Sadia is a second supervisor of the same factory.
async function rawLot() {
  const f = await portalFixture();
  const { lotId, inspectionId } = await f.submitted({ acceptedMilli: 100000 });
  const decided = await f.call('/erp/qc/reports/decide', { pin: PIN, inspectionId, decision: 'accept' }, 'Saima');
  assert.equal(decided.status, 200, decided.text);
  await f.person('Sadia', 'supervisor');
  return { f, lotId };
}

for (const route of ['production', 'finish']) {
  test(`/stock/${route}: a lost answer sent again moves the stock once; another person or factory never gets the move`, async () => {
    const { f, lotId } = await rawLot();
    if (route === 'finish') assert.equal((await f.call('/erp/stock/production', { id: uuid(), lotId, grams: 100000 }, 'Saima')).status, 201);
    const [from, to] = route === 'production' ? ['raw', 'wip'] : ['wip', 'finished'];
    const body = { id: uuid(), lotId, grams: 40000, note: 'Morning shift' };
    const first = await f.call(`/erp/stock/${route}`, body, 'Saima');
    assert.equal(first.status, 201, first.text);
    // The answer was lost; the phone sends the same request again.
    const again = await f.call(`/erp/stock/${route}`, body, 'Saima');
    assert.equal(again.status, 200, again.text);
    assert.deepEqual(again.data, first.data);
    assert.deepEqual([grams(f, lotId, from), grams(f, lotId, to)], [60000, 40000]);
    assert.equal(count(f, 'movements WHERE id=?', body.id), 1);
    assert.equal((await f.call(`/erp/stock/${route}`, { ...body, grams: 30000 }, 'Saima')).status, 409, 'the same id for other values');
    // Another supervisor of the same factory who sends the same id is refused, and gets nothing of the first move.
    const other = await f.call(`/erp/stock/${route}`, body, 'Sadia');
    assert.equal(other.status, 409, other.text);
    noRecordOf(other, body.id, lotId);
    // Another factory's supervisor with the same id, on a lot of their own.
    const { lotB } = await factoryB(f);
    const foreign = await f.call(`/erp/stock/${route}`, { ...body, lotId: lotB }, 'Babar');
    assert.ok([404, 409].includes(foreign.status), foreign.text);
    noRecordOf(foreign, body.id, lotId);
    assert.deepEqual([grams(f, lotId, from), grams(f, lotId, to)], [60000, 40000]);
    assert.equal(count(f, 'movements WHERE id=?', body.id), 1);
  });
}

test('/stock/finished: finished goods entered twice for a lost answer are one entry; another person gets 409', async () => {
  const f = await portalFixture();
  for (const name of ['Saima', 'Sadia']) if (!f.sql.prepare('SELECT 1 FROM users WHERE name=?').get(name)) await f.person(name, 'supervisor');
  const productId = await f.insertProduct();
  const body = { id: uuid(), productId, batch: 'FG-77', grams: 25000, cartons: 2, cones: 0, note: '' };
  const first = await f.call('/erp/stock/finished', body, 'Saima');
  assert.equal(first.status, 201, first.text);
  const again = await f.call('/erp/stock/finished', body, 'Saima');
  assert.equal(again.status, 200, again.text);
  assert.deepEqual(again.data, first.data);
  assert.equal(grams(f, first.data.lotId, 'finished'), 25000);
  const other = await f.call('/erp/stock/finished', body, 'Sadia');
  assert.equal(other.status, 409, other.text);
  noRecordOf(other, first.data.lotId);
  assert.equal(grams(f, first.data.lotId, 'finished'), 25000);
});

test('/stock/transfers/reverse: a reversal sent again is one reversal; another person gets 409', async () => {
  const { f, lotId } = await rawLot();
  const moved = await f.call('/erp/stock/production', { id: uuid(), lotId, grams: 10000 }, 'Saima');
  assert.equal(moved.status, 201, moved.text);
  const body = { id: uuid(), movementId: moved.data.movementId, reason: 'Wrong batch picked' };
  assert.equal((await f.call('/erp/stock/transfers/reverse', body, 'Saima')).status, 201);
  assert.equal((await f.call('/erp/stock/transfers/reverse', body, 'Saima')).status, 200);
  const other = await f.call('/erp/stock/transfers/reverse', body, 'Sadia');
  assert.equal(other.status, 409, other.text);
  assert.equal(count(f, 'movements WHERE reverses=?', moved.data.movementId), 1);
  assert.deepEqual([grams(f, lotId, 'raw'), grams(f, lotId, 'wip')], [100000, 0]);
});

// The dispatch clerk's two creates: a dispatch request and a stock issue. The server already keyed both by the
// client's id (with the clerk in the stored terms); the app now keeps one id per form until it is saved.
async function dispatchSetup() {
  const f = await portalFixture();
  for (const [name, role] of [['Sana', 'sales_manager'], ['Danish', 'dispatch'], ['Dawood', 'dispatch']]) await f.person(name, role);
  const q = await f.acceptedQuote();
  const sale = await f.call('/erp/sales/sales', { id: uuid(), revisionId: q.revisionId }, 'Sana');
  assert.equal(sale.status, 201, sale.text);
  const lotId = await f.addFinished({ grams: 10000 });
  return { f, orderId: sale.data.order.id, lotId };
}

test('/dispatch: a dispatch request sent again is one request; another clerk or factory never gets it', async () => {
  const { f, orderId, lotId } = await dispatchSetup();
  const body = { id: uuid(), orderId, lotId, quantityMilli: 5000, grams: 5000, vehicle: 'LES-4471', transporter: '' };
  const first = await f.call('/erp/dispatch', body, 'Danish');
  assert.equal(first.status, 201, first.text);
  const again = await f.call('/erp/dispatch', body, 'Danish');
  assert.equal(again.status, 200, again.text);
  assert.equal(again.data.dispatch.id, body.id);
  assert.equal((await f.call('/erp/dispatch', { ...body, vehicle: 'LES-9000' }, 'Danish')).status, 409, 'the same id for other values');
  const other = await f.call('/erp/dispatch', body, 'Dawood');
  assert.equal(other.status, 409, other.text);
  noRecordOf(other, orderId);
  await factoryB(f);
  const foreign = await f.call('/erp/dispatch', body, 'Basit');
  assert.ok([404, 409].includes(foreign.status), foreign.text);
  noRecordOf(foreign, orderId, lotId);
  assert.equal(count(f, 'dispatches WHERE sales_order_id=?', orderId), 1);
  assert.equal(count(f, "dispatch_requests WHERE dispatch_id=? AND kind='approval'", body.id), 1);
});

test('/dispatch/stock-issues: a stock issue sent again is one issue; another clerk or factory never gets it', async () => {
  const { f, lotId } = await dispatchSetup();
  const body = { id: uuid(), lotId, stage: 'finished', kind: 'shortage', differenceGrams: 2000, description: 'Two cartons short at loading' };
  const first = await f.call('/erp/dispatch/stock-issues', body, 'Danish');
  assert.equal(first.status, 201, first.text);
  const again = await f.call('/erp/dispatch/stock-issues', body, 'Danish');
  assert.equal(again.status, 200, again.text);
  assert.equal(again.data.issue.id, body.id);
  assert.equal((await f.call('/erp/dispatch/stock-issues', { ...body, differenceGrams: 3000 }, 'Danish')).status, 409, 'the same id for other values');
  const other = await f.call('/erp/dispatch/stock-issues', body, 'Dawood');
  assert.equal(other.status, 409, other.text);
  noRecordOf(other, lotId);
  const { lotB } = await factoryB(f);
  const foreign = await f.call('/erp/dispatch/stock-issues', { ...body, lotId: lotB }, 'Basit');
  assert.equal(foreign.status, 409, foreign.text);
  noRecordOf(foreign, lotId);
  assert.equal(count(f, 'stock_issues WHERE id=?', body.id), 1);
  assert.equal(count(f, "notifications WHERE event='stock_issue.raised' AND object_id=?", body.id) > 0, true);
});

// The older inspection note (Inventory > inspection) kept the first id but answered "saved" to anything sent with it.
test('/inspections: a note sent again is one note; other values, another person or another factory get 409', async () => {
  const f = await portalFixture();
  const lotId = await f.addFinished({ grams: 1000 });
  const body = { id: uuid(), lotId, labelText: '60% cotton 40% polyester', note: 'Care label recorded', result: null };
  const first = await f.call('/inspections', body, 'Anas');
  assert.equal(first.status, 201, first.text);
  const again = await f.call('/inspections', body, 'Anas');
  assert.equal(again.status, 200, again.text);
  assert.equal(again.data.id, body.id);
  assert.equal(count(f, 'inspections WHERE id=?', body.id), 1);
  const changed = await f.call('/inspections', { ...body, note: 'A different note' }, 'Anas');
  assert.equal(changed.status, 409, changed.text);
  const other = await f.call('/inspections', body, 'Fahad');
  assert.equal(other.status, 409, other.text);
  const { lotB } = await factoryB(f);
  const foreign = await f.call('/inspections', { ...body, lotId: lotB }, 'Bea Admin');
  assert.equal(foreign.status, 409, foreign.text);
  noRecordOf(foreign, lotId);
  const row = f.sql.prepare('SELECT note,workspace_id FROM inspections WHERE id=?').get(body.id);
  assert.deepEqual({ ...row }, { note: 'Care label recorded', workspace_id: f.workspaceId });
  assert.equal(count(f, 'inspections WHERE id=?', body.id), 1);
});

test('/dispatch/dispatched/reverse: an undo sent again is one undo; another clerk gets 409', async () => {
  const { f, orderId, lotId } = await dispatchSetup();
  const created = await f.call('/erp/dispatch', { id: uuid(), orderId, lotId, quantityMilli: 5000, grams: 5000 }, 'Danish');
  assert.equal(created.status, 201, created.text);
  assert.equal((await f.call('/erp/dispatch/requests/decide', { pin: PIN, requestId: created.data.requestId, decision: 'approve' }, 'Sana')).status, 200);
  const dispatchId = created.data.dispatch.id;
  assert.equal((await f.call('/erp/dispatch/dispatched', { dispatchId }, 'Danish')).status, 201);
  const body = { id: uuid(), dispatchId, reason: 'Truck turned back at the gate' };
  assert.equal((await f.call('/erp/dispatch/dispatched/reverse', body, 'Danish')).status, 201);
  assert.equal((await f.call('/erp/dispatch/dispatched/reverse', body, 'Danish')).status, 200);
  const other = await f.call('/erp/dispatch/dispatched/reverse', body, 'Dawood');
  assert.equal(other.status, 409, other.text);
  assert.equal(count(f, 'dispatch_reversals WHERE dispatch_id=?', dispatchId), 1);
  assert.equal(grams(f, lotId, 'finished'), 10000);
});

// Adding a person, adding a material and the portal sign-ups used to make their id on the server, so a resend after a
// lost answer was told "already taken" although the first send was saved. The app now sends a request id.
test('/admin/users: a person added again for a lost answer is one person; another admin or factory never gets them', async () => {
  const f = await portalFixture();
  const body = { id: uuid(), name: 'Nadia Khan', pin: '5821', role: 'supervisor' };
  const first = await f.call('/erp/admin/users', body, 'Anas');
  assert.equal(first.status, 201, first.text);
  assert.equal(first.data.id, body.id);
  // The answer was lost; the phone sends the same request again and is told it was saved, not "already taken".
  const again = await f.call('/erp/admin/users', body, 'Anas');
  assert.equal(again.status, 200, again.text);
  assert.deepEqual(again.data, first.data);
  assert.equal(count(f, "users WHERE name='Nadia Khan'"), 1);
  assert.equal(count(f, "erp_audit_events WHERE action='user.created' AND record_id=?", body.id), 1);
  for (const changed of [{ pin: '5832' }, { role: 'dispatch' }, { name: 'Nadia Khanum' }]) {
    const other = await f.call('/erp/admin/users', { ...body, ...changed }, 'Anas');
    assert.equal(other.status, 409, `the same id for other values: ${JSON.stringify(changed)}`);
  }
  // Another admin of the same factory who sends the same id is refused and is not given the person.
  const otherAdmin = await f.call('/erp/admin/users', body, 'Fahad');
  assert.equal(otherAdmin.status, 409, otherAdmin.text);
  noRecordOf(otherAdmin, body.id);
  // A genuinely new request for a name that is taken is still "already taken".
  const taken = await f.call('/erp/admin/users', { ...body, id: uuid() }, 'Anas');
  assert.equal(taken.status, 409, taken.text);
  assert.match(taken.data.error, /already taken/);
  await factoryB(f);
  const foreign = await f.call('/erp/admin/users', { ...body, name: 'Nadia B' }, 'Bea Admin');
  assert.equal(foreign.status, 409, foreign.text);
  noRecordOf(foreign, body.id);
  assert.equal(count(f, 'users WHERE id=?', body.id), 1);
  assert.equal(count(f, "users WHERE name='Nadia B'"), 0);
  assert.equal(f.sql.prepare('SELECT workspace_id FROM users WHERE id=?').get(body.id).workspace_id, f.workspaceId);
});

test('/products: a material added again for a lost answer is one material; another person or factory never gets it', async () => {
  const f = await portalFixture();
  await f.person('Saima', 'supervisor'); await f.person('Pervaiz', 'purchase_manager');
  const body = { id: uuid(), sku: 'COT-30', name: 'Cotton combed 30/1', barcode: '8961234567890' };
  const first = await f.call('/products', body, 'Saima');
  assert.equal(first.status, 201, first.text);
  assert.equal(first.data.id, body.id);
  const again = await f.call('/products', body, 'Saima');
  assert.equal(again.status, 200, again.text);
  assert.deepEqual(again.data, first.data);
  assert.equal(count(f, "products WHERE sku='COT-30'"), 1);
  assert.equal(count(f, "erp_audit_events WHERE action='product.created' AND record_id=?", body.id), 1);
  for (const changed of [{ name: 'Cotton carded 30/1' }, { sku: 'COT-31' }, { barcode: undefined }]) {
    const other = await f.call('/products', { ...body, ...changed }, 'Saima');
    assert.equal(other.status, 409, `the same id for other values: ${JSON.stringify(changed)}`);
  }
  // A purchase manager, who may add materials too, sends the same id: refused, and not given the material.
  const other = await f.call('/products', body, 'Pervaiz');
  assert.equal(other.status, 409, other.text);
  noRecordOf(other, body.id);
  // A genuinely new request for a SKU that is taken is still "already exists".
  const taken = await f.call('/products', { ...body, id: uuid(), barcode: '8961234567891' }, 'Pervaiz');
  assert.equal(taken.status, 409, taken.text);
  assert.match(taken.data.error, /already exists/);
  await factoryB(f);
  const foreign = await f.call('/products', body, 'Babar');
  assert.equal(foreign.status, 409, foreign.text);
  noRecordOf(foreign, body.id);
  assert.equal(count(f, 'products WHERE id=?', body.id), 1);
  assert.equal(f.sql.prepare('SELECT workspace_id FROM products WHERE id=?').get(body.id).workspace_id, f.workspaceId);
});

// The portal sign-ups have no session: the person who sent the first request is the one who knows its password.
for (const [portal, path, extra, table] of [
  ['buyer', '/buyer/register', {}, 'buyers'],
  ['supplier', '/portal/register', { categories: ['cotton'] }, 'suppliers'],
]) {
  test(`${path}: a ${portal} sign-up sent again for a lost answer is saved once; another password or other values get 409`, async () => {
    const f = await portalFixture();
    const body = { id: uuid(), company: 'Hina Fabrics', contactName: 'Hina Khan', email: `hina@${portal}.test`, phone: '+923331234567', city: 'Lahore', password: 'A strong test password 2026', ...extra };
    const first = await f.call(path, body, null);
    assert.equal(first.status, 201, first.text);
    const again = await f.call(path, body, null);
    assert.equal(again.status, 200, again.text);
    assert.deepEqual(again.data, first.data);
    assert.equal(count(f, `${table} WHERE email=?`, body.email), 1);
    // Someone who holds the id but not the password, or sends other details, is refused and told nothing of the account.
    for (const changed of [{ password: 'Another long password 2026' }, { company: 'Hina Fabrics Two' }]) {
      const other = await f.call(path, { ...body, ...changed }, null);
      assert.equal(other.status, 409, `the same id for other values: ${Object.keys(changed)}`);
      noRecordOf(other, body.id, body.email);
    }
    // A genuinely new sign-up with that email is still "already registered".
    const taken = await f.call(path, { ...body, id: uuid() }, null);
    assert.equal(taken.status, 409, taken.text);
    assert.match(taken.data.error, /already registered/);
    assert.equal(count(f, `${table} WHERE email=?`, body.email), 1);
    assert.equal(count(f, `${table} WHERE id=?`, body.id), 1);
  });
}
