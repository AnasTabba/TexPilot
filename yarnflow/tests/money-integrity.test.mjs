// Money and stock integrity (audit of 22 Dec 2026, audit-money findings 1-4). Each test failed on 249d8bc.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portalFixture, PIN } from './portal-fixture.mjs';
import { userRow } from '../server/auth.mjs';

const uuid = () => crypto.randomUUID();
const one = (f, sql, ...args) => f.sql.prepare(sql).get(...args);
const balance = (f, lotId, stage = 'finished') => one(f, 'SELECT grams FROM balances WHERE lot_id=? AND stage=?', lotId, stage)?.grams ?? 0;
const approvals = (f, type) => one(f, 'SELECT COUNT(*) AS n FROM approval_requests WHERE type=?', type).n;
const writeOff = (f, lotId, grams, as = 'Saima', id = uuid()) => f.call('/erp/stock/adjustments', { id, lotId, stage: 'finished', kind: 'write_off', deltaGrams: -grams, reason: 'Water damage in store' }, as);

async function stockFixture() {
  const f = await portalFixture();
  await f.person('Saima', 'supervisor'); await f.person('Tariq', 'supervisor');
  return f;
}

// Finding 1: the inventory adjustment threshold was checked one request at a time.
test('write-offs split under the threshold add up: the same person on the same lot and stage goes to approval', async () => {
  const f = await stockFixture(), lotId = await f.addFinished({ grams: 100000 });
  f.setThreshold('inventory_adjustment', 10000);
  const first = await writeOff(f, lotId, 9999);
  assert.equal(first.status, 201, first.text);
  const second = await writeOff(f, lotId, 9999);
  assert.equal(second.status, 202, 'the second split write-off waits for an admin: ' + second.text);
  assert.equal(second.data.adjustment.status, 'pending_approval');
  // The pending one counts too: a third small one is parked as well.
  assert.equal((await writeOff(f, lotId, 1)).status, 202);
  assert.equal(balance(f, lotId), 100000 - 9999);
  assert.equal(approvals(f, 'inventory_adjustment'), 2);
  // Another person, another lot or another stage is not added in.
  assert.equal((await writeOff(f, lotId, 9999, 'Tariq')).status, 201, 'another supervisor has their own count');
  const otherLot = await f.addFinished({ grams: 50000 });
  assert.equal((await writeOff(f, otherLot, 9999)).status, 201, 'another lot has its own count');
  // A rejected request no longer counts.
  const pending = one(f, "SELECT id FROM approval_requests WHERE type='inventory_adjustment' AND status='pending' ORDER BY created_at LIMIT 1").id;
  const rejected = await f.call('/erp/approvals/decide', { pin: PIN, id: pending, decision: 'reject', reason: 'Recount first' }, 'Anas');
  assert.equal(rejected.status, 200, rejected.text);
  assert.equal((await writeOff(f, lotId, 1)).status, 202, 'the other pending 1 g and the applied 9,999 g still count');
});

test('two split write-offs sent at the same moment cannot both skip the approval', async () => {
  const f = await stockFixture(), lotId = await f.addFinished({ grams: 100000 });
  f.setThreshold('inventory_adjustment', 10000);
  await f.login('Saima');
  // The second request runs to the end while the first one sits between its checks and its batch.
  const batch = f.env.DB.batch; let second;
  f.env.DB.batch = async statements => { f.env.DB.batch = batch; second = await writeOff(f, lotId, 6000); return batch(statements); };
  const first = await writeOff(f, lotId, 6000);
  assert.deepEqual([second.status, first.status], [201, 202], `${second.text} / ${first.text}`);
  assert.equal(balance(f, lotId), 94000, 'only one 6 kg write-off applied');
  assert.equal(approvals(f, 'inventory_adjustment'), 1);
});

test('stock-issue corrections count toward the same threshold, also at the same moment', async () => {
  const f = await stockFixture(); await f.person('Danish', 'dispatch');
  const lotId = await f.addFinished({ grams: 100000 });
  f.setThreshold('inventory_adjustment', 10000);
  const issue = async () => (await f.call('/erp/dispatch/stock-issues', { id: uuid(), lotId, stage: 'finished', kind: 'shortage', differenceGrams: 100, description: 'Recount found less yarn than ledger' }, 'Danish')).data.issue.id;
  const decide = id => f.call('/erp/dispatch/stock-issues/decide', { pin: PIN, id, decision: 'accept', correctionGrams: -6000, reason: 'Verified shortage after recount' }, 'Saima');
  assert.equal((await decide(await issue())).status, 200);
  const parked = await decide(await issue());
  assert.equal(parked.status, 202, 'the second 6 kg correction waits for an admin: ' + parked.text);
  assert.equal(balance(f, lotId), 94000);
  // A write-off by the same person after the corrections is counted with them.
  assert.equal((await writeOff(f, lotId, 1)).status, 202);
  // At the same moment: two corrections on a fresh lot.
  const fresh = await f.addFinished({ grams: 100000 });
  const freshIssue = async () => (await f.call('/erp/dispatch/stock-issues', { id: uuid(), lotId: fresh, stage: 'finished', kind: 'shortage', differenceGrams: 100, description: 'Recount found less yarn than ledger' }, 'Danish')).data.issue.id;
  const [a, b] = [await freshIssue(), await freshIssue()];
  const batch = f.env.DB.batch; let second;
  f.env.DB.batch = async statements => { f.env.DB.batch = batch; second = await decide(b); return batch(statements); };
  const first = await decide(a);
  assert.deepEqual([second.status, first.status], [200, 202], `${second.text} / ${first.text}`);
  assert.equal(balance(f, fresh), 94000);
});

// Finding 4: the direct path upserted, so another factory's id applied that factory's pending adjustment.
test("an adjustment id from another factory is refused and leaves that factory's pending adjustment waiting", async () => {
  const f = await stockFixture(), lotA = await f.addFinished({ grams: 100000 });
  f.setThreshold('inventory_adjustment', 10000);
  const pendingId = uuid();
  assert.equal((await writeOff(f, lotA, 50000, 'Saima', pendingId)).status, 202);
  const workspaceB = uuid();
  f.sql.prepare('INSERT INTO workspaces(id,name,created_at) VALUES(?,?,?)').run(workspaceB, 'Second factory', Date.now());
  for (const [name, role] of [['Babar', 'supervisor']]) { const row = await userRow({ workspaceId: workspaceB, name, role, pin: PIN }); f.sql.prepare(row.sql).run(...row.args); }
  const productB = uuid();
  f.sql.prepare('INSERT INTO products(id,workspace_id,sku,name,created_at) VALUES(?,?,?,?,?)').run(productB, workspaceB, 'SKU-B', 'Factory B cotton', Date.now());
  const lotB = (await f.call('/erp/stock/finished', { id: uuid(), productId: productB, batch: 'FIN-B', grams: 20000 }, 'Babar')).data.lotId;
  const reused = await f.call('/erp/stock/adjustments', { id: pendingId, lotId: lotB, stage: 'finished', kind: 'write_off', deltaGrams: -1000, reason: 'Water damage in store' }, 'Babar');
  assert.equal(reused.status, 409, reused.text);
  assert.deepEqual(Object.keys(reused.data), ['error']);
  const row = one(f, 'SELECT * FROM inventory_adjustments WHERE id=?', pendingId);
  assert.deepEqual([row.workspace_id, row.status, row.decided_by, row.movement_id], [f.workspaceId, 'pending_approval', null, null]);
  assert.equal(balance(f, lotB), 20000, "factory B's stock did not move");
  // Factory A's admin can still decide it.
  const approval = one(f, "SELECT id FROM approval_requests WHERE object_id=?", pendingId).id;
  const approved = await f.call('/erp/approvals/decide', { pin: PIN, id: approval, decision: 'approve' }, 'Anas');
  assert.equal(approved.status, 200, approved.text);
  assert.equal(balance(f, lotA), 50000);
});

test('a genuine retry returns the saved adjustment, and the same id sent twice at once applies once', async () => {
  const f = await stockFixture(), lotId = await f.addFinished({ grams: 100000 });
  const id = uuid();
  assert.equal((await writeOff(f, lotId, 1000, 'Saima', id)).status, 201);
  const again = await writeOff(f, lotId, 1000, 'Saima', id);
  assert.equal(again.status, 200, again.text);
  assert.equal(again.data.adjustment.id, id);
  assert.equal((await writeOff(f, lotId, 1000, 'Tariq', id)).status, 409, 'another person with the same id');
  assert.equal(balance(f, lotId), 99000);
  // A pending one replays as pending.
  f.setThreshold('inventory_adjustment', 10000);
  const pendingId = uuid();
  assert.equal((await writeOff(f, lotId, 20000, 'Saima', pendingId)).status, 202);
  assert.equal((await writeOff(f, lotId, 20000, 'Saima', pendingId)).status, 202);
  assert.equal((await writeOff(f, lotId, 20000, 'Tariq', pendingId)).status, 409);
  // The same request id twice at the same moment (a double tap): one movement, both answers show the same adjustment.
  f.setThreshold('inventory_adjustment', 1_000_000);
  const twin = uuid(), batch = f.env.DB.batch; let second;
  f.env.DB.batch = async statements => { f.env.DB.batch = batch; second = await writeOff(f, lotId, 500, 'Tariq', twin); return batch(statements); };
  const first = await writeOff(f, lotId, 500, 'Tariq', twin);
  assert.deepEqual([second.status, first.status], [201, 200], `${second.text} / ${first.text}`);
  assert.equal(one(f, 'SELECT COUNT(*) AS n FROM movements WHERE note=? AND lot_id=? AND grams=500', 'Water damage in store', lotId).n, 1);
  assert.equal(balance(f, lotId), 98500);
});

// Findings 2 and 3: credit notes.
async function salesFixture() {
  const f = await portalFixture();
  await f.person('Sana', 'sales_manager');
  const buyerId = await f.insertBuyer({ status: 'active' }), productId = await f.insertProduct();
  const created = await f.call('/erp/sales/invoices/generate', { id: uuid(), buyerId, productId, quantity: 2.5, unit: 'kg', rateMinor: 125000, currency: 'PKR', paymentTerms: 'Net 30 days', creditDays: 30 }, 'Sana');
  assert.equal(created.status, 201, created.text);
  return { f, invoice: created.data.invoice };
}
const credit = (f, invoiceId, amountMinor, extra = {}, as = 'Sana') => f.call('/erp/sales/credit-notes', { id: uuid(), invoiceId, amountMinor, reason: 'Goods returned by buyer', pin: PIN, ...extra }, as);
const pay = (f, invoiceId, amountMinor) => f.call('/erp/sales/payments', { id: uuid(), invoiceId, amountMinor, receivedAt: Date.now(), note: '' }, 'Sana');
const creditNotes = f => one(f, 'SELECT COUNT(*) AS n FROM credit_notes').n;

test('a credit note cannot go past what is still owed: payments count', async () => {
  const { f, invoice } = await salesFixture();
  assert.equal(invoice.total_minor, 368750);
  assert.equal((await pay(f, invoice.id, 368750)).status, 201);
  const refused = await credit(f, invoice.id, 368750);
  assert.equal(refused.status, 409, refused.text);
  assert.match(refused.data.error, /more than what is left/);
  assert.equal(creditNotes(f), 0);
  // Part paid: only the rest can be credited.
  const { f: g, invoice: second } = await salesFixture();
  assert.equal((await pay(g, second.id, 300000)).status, 201);
  assert.equal((await credit(g, second.id, 68751)).status, 409);
  const fits = await credit(g, second.id, 68750);
  assert.equal(fits.status, 201, fits.text);
  const row = one(g, 'SELECT total_minor,credited_minor,paid_minor FROM invoice_balances WHERE id=?', second.id);
  assert.equal(row.credited_minor + row.paid_minor, row.total_minor);
});

test('a credit note and a payment at the same moment cannot add up past the total', async () => {
  const { f, invoice } = await salesFixture();
  await f.login('Sana');
  const batch = f.env.DB.batch; let paid;
  f.env.DB.batch = async statements => { f.env.DB.batch = batch; paid = await pay(f, invoice.id, 300000); return batch(statements); };
  const credited = await credit(f, invoice.id, 100000);
  assert.equal(paid.status, 201, paid.text);
  assert.equal(credited.status, 409, credited.text);
  const row = one(f, 'SELECT total_minor,credited_minor,paid_minor FROM invoice_balances WHERE id=?', invoice.id);
  assert.ok(row.credited_minor + row.paid_minor <= row.total_minor);
});

test('a voided invoice takes no credit note', async () => {
  const { f, invoice } = await salesFixture();
  const voided = await f.call('/erp/sales/invoices/void', { id: uuid(), invoiceId: invoice.id, reason: 'Issued for the wrong quantity' }, 'Sana');
  assert.equal(voided.status, 201, voided.text);
  const refused = await credit(f, invoice.id, invoice.total_minor);
  assert.equal(refused.status, 409, refused.text);
  assert.match(refused.data.error, /voided/);
  assert.equal(creditNotes(f), 0);
  assert.equal(one(f, "SELECT COUNT(*) AS n FROM erp_audit_events WHERE action='invoice.credited'").n, 0);
});

test('a credit note needs the PIN again, like other money decisions; a retry still returns the saved note', async () => {
  const { f, invoice } = await salesFixture();
  const missing = await credit(f, invoice.id, 1000, { pin: undefined });
  assert.equal(missing.status, 422); assert.equal(missing.data.code, 'PIN_REQUIRED');
  const wrong = await credit(f, invoice.id, 1000, { pin: '1357' });
  assert.equal(wrong.status, 403); assert.equal(wrong.data.code, 'PIN_WRONG');
  assert.equal(one(f, "SELECT COUNT(*) AS n FROM erp_audit_events WHERE action='user.pin_failed' AND json_extract(detail_json,'$.where')='decision'").n, 1);
  assert.equal(creditNotes(f), 0);
  const id = uuid();
  const saved = await credit(f, invoice.id, 1000, { id });
  assert.equal(saved.status, 201, saved.text);
  const again = await credit(f, invoice.id, 1000, { id });
  assert.equal(again.status, 200, again.text);
  assert.equal(again.data.creditNote.id, id);
  assert.equal(creditNotes(f), 1);
  // Different values with the same id are refused.
  assert.equal((await credit(f, invoice.id, 2000, { id })).status, 409);
});
