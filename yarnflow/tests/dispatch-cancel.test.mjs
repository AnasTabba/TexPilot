// Cancelling a dispatch nobody has approved yet (migration 0036, plan .orca/DISPATCH_CANCEL_PLAN.md): only a pending or
// held dispatch, only the sales manager or an admin, with the PIN again and a reason; it frees the batch's stock and the
// order's quantity, can never be approved, held, re-requested or loaded afterwards, lists as cancelled, and a database
// without the table answers 503 on this route only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portalFixture, PIN } from './portal-fixture.mjs';
import { userRow } from '../server/auth.mjs';
import { remindersScheduled } from '../server/notify.mjs';
import { readFileSync } from 'node:fs';

const uuid = () => crypto.randomUUID();
const WHY = 'Buyer cancelled this load by phone';
async function setup({ dropTable = false } = {}) {
  const f = await portalFixture();
  if (dropTable) f.sql.exec('DROP TABLE dispatch_cancellations');
  for (const [name, role] of [['Sana', 'sales_manager'], ['Danish', 'dispatch'], ['Saima', 'supervisor']]) await f.person(name, role);
  const q = await f.acceptedQuote();
  const sale = await f.call('/erp/sales/sales', { id: uuid(), revisionId: q.revisionId }, 'Sana');
  assert.equal(sale.status, 201, sale.text);
  const lotId = await f.addFinished({ grams: 10000 });
  const orderId = sale.data.order.id;
  const request = async (qty = 6000) => f.call('/erp/dispatch', { id: uuid(), orderId, lotId, quantityMilli: qty, grams: qty, cartons: 0, cones: 0 }, 'Danish');
  const cancel = (dispatchId, extra = {}, as = 'Sana') => f.call('/erp/dispatch/cancel', { id: uuid(), dispatchId, reason: WHY, pin: PIN, ...extra }, as);
  const hold = requestId => f.call('/erp/dispatch/requests/decide', { pin: PIN, requestId, decision: 'hold', term: 'payment_overdue', reason: 'Invoice is overdue by a month' }, 'Sana');
  return { f, orderId, lotId, invoiceId: sale.data.invoice.id, request, cancel, hold };
}
const one = (f, sql, ...args) => f.sql.prepare(sql).get(...args);
const cancellations = f => one(f, 'SELECT COUNT(*) AS n FROM dispatch_cancellations').n;
const listed = async (f, id, query = '') => (await f.call('/erp/dispatch' + query, undefined, 'Sana')).data.dispatches.find(row => row.id === id);

test('a held dispatch can be cancelled with the PIN and a reason; its stock and order quantity are free again', async () => {
  const { f, orderId, request, cancel, hold } = await setup();
  const first = await request();
  assert.equal(first.status, 201, first.text);
  assert.equal((await hold(first.data.requestId)).status, 200);
  // Held, it still claims its 6 kg of the 10 kg batch: another 6 kg is refused.
  assert.equal((await request()).status, 409, 'a held dispatch claims its stock');
  const before = (await f.call('/erp/dispatch', undefined, 'Sana')).data.orders.find(row => row.id === orderId).remaining_milli;
  const done = await cancel(first.data.dispatch.id);
  assert.equal(done.status, 201, done.text);
  assert.equal(done.data.dispatch.status, 'cancelled');
  assert.equal(done.data.cancellation.reason, WHY);
  // The row keeps its status; the cancellation says it is cancelled.
  assert.equal(one(f, 'SELECT status FROM dispatches WHERE id=?', first.data.dispatch.id).status, 'on_hold');
  const after = (await f.call('/erp/dispatch', undefined, 'Sana')).data.orders.find(row => row.id === orderId).remaining_milli;
  assert.equal(after, before + 6000, "the order's quantity is free again");
  const row = await listed(f, first.data.dispatch.id);
  assert.equal(row.status, 'cancelled');
  assert.equal(row.cancel_reason, WHY);
  assert.equal(row.approval_request_id, null);
  // Status filters: the cancelled tab finds it, the on_hold tab no longer does.
  assert.ok(await listed(f, first.data.dispatch.id, '?status=cancelled'));
  assert.equal(await listed(f, first.data.dispatch.id, '?status=on_hold'), undefined);
  // The batch's stock is free for another buyer's dispatch.
  const second = await request();
  assert.equal(second.status, 201, second.text);
  // Audited, and the loading bay is told.
  assert.equal(one(f, "SELECT COUNT(*) AS n FROM erp_audit_events WHERE action='dispatch.cancelled' AND record_id=? AND reason=?", first.data.dispatch.id, WHY).n, 1);
  assert.equal(one(f, "SELECT COUNT(*) AS n FROM notifications n JOIN users u ON u.id=n.user_id WHERE n.event='dispatch.cancelled' AND n.object_id=? AND u.name='Danish'", first.data.dispatch.id).n, 1);
});

test('a dispatch waiting for approval can be cancelled; it can then never be approved, held, re-requested or loaded', async () => {
  const { f, request, cancel, hold } = await setup();
  const first = await request();
  const id = first.data.dispatch.id;
  assert.equal((await cancel(id)).status, 201);
  const approve = await f.call('/erp/dispatch/requests/decide', { pin: PIN, requestId: first.data.requestId, decision: 'approve' }, 'Sana');
  assert.equal(approve.status, 409, approve.text);
  assert.equal(approve.data.code, 'DISPATCH_CANCELLED');
  assert.equal((await hold(first.data.requestId)).status, 409);
  assert.equal((await f.call('/erp/dispatch/request', { dispatchId: id }, 'Danish')).status, 409);
  assert.equal((await f.call('/erp/dispatch/hold-notices', { dispatchId: id, term: 'terms_not_met', message: 'Buyer has not signed' }, 'Sana')).status, 409);
  assert.equal((await f.call('/erp/dispatch/dispatched', { dispatchId: id }, 'Danish')).status, 409);
  assert.equal(one(f, 'SELECT status FROM dispatches WHERE id=?', id).status, 'pending_approval');
  assert.equal(one(f, "SELECT COUNT(*) AS n FROM sales_dispatches").n, 0);
  // A second cancel is refused; the cancellation row cannot be changed or deleted.
  assert.equal((await cancel(id)).status, 409);
  assert.throws(() => f.sql.prepare("UPDATE dispatch_cancellations SET reason='Something else entirely'").run(), /immutable/);
  assert.throws(() => f.sql.prepare('DELETE FROM dispatch_cancellations').run(), /immutable/);
  // A cancelled dispatch waits on nobody: no reminder, and its approval notice reads as handled.
  const waiting = (await request(2000)).data.dispatch.id;
  await remindersScheduled(f.env, Date.now() + 100 * 3600000);
  assert.equal(one(f, "SELECT COUNT(*) AS n FROM notifications WHERE event='reminder' AND object_id=?", id).n, 0);
  assert.ok(one(f, "SELECT COUNT(*) AS n FROM notifications WHERE event='reminder' AND object_id=?", waiting).n > 0, 'a dispatch still waiting is reminded');
  const inbox = (await f.call('/erp/notifications', undefined, 'Sana')).data.notifications.filter(n => n.event === 'dispatch.approval_requested' && n.object_id === id);
  assert.ok(inbox.length && inbox.every(n => n.handled === true), 'the approval notice is done');
});

test('an approved, dispatched or delivered dispatch cannot be cancelled', async () => {
  const { f, request, cancel } = await setup();
  const first = await request();
  assert.equal((await f.call('/erp/dispatch/requests/decide', { pin: PIN, requestId: first.data.requestId, decision: 'approve' }, 'Sana')).status, 200);
  const approved = await cancel(first.data.dispatch.id);
  assert.equal(approved.status, 409, approved.text);
  assert.match(approved.data.error, /approved dispatch cannot be cancelled/);
  assert.equal((await f.call('/erp/dispatch/dispatched', { dispatchId: first.data.dispatch.id }, 'Danish')).status, 201);
  assert.equal((await cancel(first.data.dispatch.id)).status, 409);
  assert.equal((await f.call('/erp/dispatch/delivered', { dispatchId: first.data.dispatch.id }, 'Danish')).status, 200);
  assert.equal((await cancel(first.data.dispatch.id)).status, 409);
  assert.equal(cancellations(f), 0);
  // The insert trigger refuses it too, whatever the route does.
  assert.throws(() => f.sql.prepare('INSERT INTO dispatch_cancellations(id,workspace_id,dispatch_id,reason,cancelled_by,created_at) VALUES(?,?,?,?,?,?)')
    .run(uuid(), f.workspaceId, first.data.dispatch.id, WHY, f.adminId, Date.now()), /waits for approval or is on hold/);
});

test('cancel needs the PIN, a reason of five letters and the sales manager or an admin with a reason for stepping in', async () => {
  const { f, request, cancel } = await setup();
  const id = (await request()).data.dispatch.id;
  const noPin = await cancel(id, { pin: undefined });
  assert.equal(noPin.status, 422); assert.equal(noPin.data.code, 'PIN_REQUIRED');
  const wrong = await cancel(id, { pin: '1111' });
  assert.equal(wrong.status, 403); assert.equal(wrong.data.code, 'PIN_WRONG');
  assert.equal((await cancel(id, { reason: 'no' })).status, 422);
  assert.equal((await cancel(id, {}, 'Danish')).status, 403, 'the dispatch clerk cannot cancel');
  assert.equal((await cancel(id, {}, 'Saima')).status, 403, 'the supervisor cannot cancel');
  assert.equal((await cancel(id, {}, 'Anas')).status, 422, 'an admin says why they step in');
  assert.equal(cancellations(f), 0, 'nothing was cancelled');
  const admin = await cancel(id, { interventionReason: 'Sales manager is away today' }, 'Anas');
  assert.equal(admin.status, 201, admin.text);
  assert.equal(one(f, "SELECT intervention_reason FROM erp_audit_events WHERE action='dispatch.cancelled'").intervention_reason, 'Sales manager is away today');
});

test('a resend with the same request id returns the first cancellation; another use of the id is refused', async () => {
  const { f, request, cancel } = await setup();
  const id = (await request()).data.dispatch.id, other = (await request(2000)).data.dispatch.id, requestId = uuid();
  const first = await cancel(id, { id: requestId });
  assert.equal(first.status, 201, first.text);
  const again = await cancel(id, { id: requestId });
  assert.equal(again.status, 200, again.text);
  assert.equal(again.data.cancellation.id, first.data.cancellation.id);
  assert.equal(again.data.dispatch.status, 'cancelled');
  assert.equal((await cancel(id, { id: requestId, reason: 'A different reason this time' })).status, 409);
  assert.equal((await cancel(other, { id: requestId })).status, 409, 'the id cannot cancel another dispatch');
  assert.equal(cancellations(f), 1);
  assert.equal(one(f, "SELECT COUNT(*) AS n FROM erp_audit_events WHERE action='dispatch.cancelled'").n, 1, 'audited once');
});

test('another factory cannot see or cancel this factory’s dispatch', async () => {
  const { f, request, cancel } = await setup();
  const id = (await request()).data.dispatch.id;
  f.sql.prepare("INSERT INTO workspaces(id,name,created_at) VALUES('other','Other factory',1)").run();
  const row = await userRow({ workspaceId: 'other', name: 'Omar', role: 'sales_manager', pin: PIN });
  f.sql.prepare(row.sql).run(...row.args);
  const refused = await cancel(id, {}, 'Omar');
  assert.equal(refused.status, 404, refused.text);
  assert.equal(cancellations(f), 0);
  assert.equal((await f.call('/erp/dispatch', undefined, 'Omar')).data.dispatches.length, 0);
});

test('a database without the cancellation table (0036 not applied) answers 503 on cancel and works as before elsewhere', async () => {
  const { f, request, cancel, hold } = await setup({ dropTable: true });
  const first = await request();
  assert.equal(first.status, 201, first.text);
  const audits = one(f, 'SELECT COUNT(*) AS n FROM erp_audit_events').n;
  const refused = await cancel(first.data.dispatch.id);
  assert.equal(refused.status, 503, refused.text);
  assert.equal(refused.data.code, 'CANCEL_NOT_READY');
  assert.equal(one(f, 'SELECT COUNT(*) AS n FROM erp_audit_events').n, audits, 'nothing was written');
  assert.equal((await cancel(first.data.dispatch.id, {}, 'Danish')).status, 403, 'roles are still checked first');
  // Everything else as before: list, hold, re-request, approve, load, reminders, notices, analytics.
  assert.equal((await f.call('/erp/dispatch', undefined, 'Sana')).status, 200);
  assert.deepEqual((await f.call('/erp/dispatch?status=cancelled', undefined, 'Sana')).data.dispatches, []);
  assert.equal((await hold(first.data.requestId)).status, 200);
  assert.equal((await request()).status, 409, 'the held dispatch still claims its stock');
  assert.equal((await f.call('/erp/dispatch/request', { dispatchId: first.data.dispatch.id }, 'Danish')).status, 200);
  const again = one(f, "SELECT id FROM dispatch_requests WHERE dispatch_id=? AND kind='approval' AND status='pending'", first.data.dispatch.id).id;
  assert.equal((await f.call('/erp/dispatch/requests/decide', { pin: PIN, requestId: again, decision: 'approve' }, 'Sana')).status, 200);
  assert.equal((await f.call('/erp/dispatch/dispatched', { dispatchId: first.data.dispatch.id }, 'Danish')).status, 201);
  await remindersScheduled(f.env);
  assert.equal((await f.call('/erp/notifications', undefined, 'Sana')).status, 200);
  assert.equal((await f.call('/erp/analytics/admin', undefined, 'Anas')).status, 200);
});

test('an approval and a cancel sent at the same moment: exactly one wins', async () => {
  for (let round = 0; round < 3; round++) {
    const { f, request, cancel } = await setup();
    const first = await request();
    const [approve, cancelled] = await Promise.all([
      f.call('/erp/dispatch/requests/decide', { pin: PIN, requestId: first.data.requestId, decision: 'approve' }, 'Sana'),
      cancel(first.data.dispatch.id),
    ]);
    assert.deepEqual([approve.status, cancelled.status].map(s => s < 300).sort(), [false, true], `${approve.text} / ${cancelled.text}`);
    const status = one(f, 'SELECT status FROM dispatches WHERE id=?', first.data.dispatch.id).status;
    assert.equal(cancellations(f), status === 'approved' ? 0 : 1);
  }
});

// Voiding an invoice is refused while goods were dispatched for its order. A cancelled load was never dispatched, so it no
// longer blocks the void, in the route and in the validate_invoice_void trigger that 0036 recreates.
const voidInvoice = (f, invoiceId) => f.call('/erp/sales/invoices/void', { id: uuid(), invoiceId, reason: 'Buyer cancelled the order' }, 'Sana');
const voidRow = (f, invoiceId, orderId) => f.sql.prepare('INSERT INTO invoice_voids(id,workspace_id,invoice_id,sales_order_id,reason,created_by,created_at) VALUES(?,?,?,?,?,?,?)')
  .run(uuid(), f.workspaceId, invoiceId, orderId, 'Direct insert', 'test', Date.now());
const triggerIn = file => readFileSync(new URL(`../drizzle/${file}`, import.meta.url), 'utf8').match(/CREATE TRIGGER validate_invoice_void[\s\S]*?\nEND;/)[0];

test('an invoice can be voided once its only load is cancelled; a load that is not cancelled still blocks it', async () => {
  const { f, orderId, invoiceId, request, cancel } = await setup();
  const first = await request();
  assert.equal((await cancel(first.data.dispatch.id)).status, 201);
  const live = await request();
  assert.equal(live.status, 201, live.text);
  // A live load stands: the route and the trigger both refuse.
  const refused = await voidInvoice(f, invoiceId);
  assert.equal(refused.status, 409, refused.text);
  assert.match(refused.data.error, /Goods were dispatched/);
  assert.throws(() => voidRow(f, invoiceId, orderId), /cannot be voided/);
  // Once that load is cancelled too, nothing was dispatched: the void goes through and the order is cancelled.
  assert.equal((await cancel(live.data.dispatch.id)).status, 201);
  const voided = await voidInvoice(f, invoiceId);
  assert.equal(voided.status, 201, voided.text);
  assert.equal(one(f, 'SELECT status FROM sales_orders WHERE id=?', orderId).status, 'cancelled');
});

test('the trigger itself lets a void through past a cancelled load only', async () => {
  const { f, orderId, invoiceId, request, cancel } = await setup();
  const first = await request();
  assert.equal((await cancel(first.data.dispatch.id)).status, 201);
  voidRow(f, invoiceId, orderId);
  assert.equal(one(f, 'SELECT COUNT(*) AS n FROM invoice_voids WHERE invoice_id=?', invoiceId).n, 1);
});

test('0036 recreates validate_invoice_void unchanged except that it skips cancelled dispatches', () => {
  const before = triggerIn('0028_sales_corrections.sql'), after = triggerIn('0036_dispatch_cancellations.sql');
  const line = 'OR EXISTS (SELECT 1 FROM dispatches d WHERE d.sales_order_id=NEW.sales_order_id)';
  assert.ok(before.includes(line));
  assert.equal(after, before.replace(line, 'OR EXISTS (SELECT 1 FROM dispatches d WHERE d.sales_order_id=NEW.sales_order_id\n   AND NOT EXISTS (SELECT 1 FROM dispatch_cancellations c WHERE c.dispatch_id=d.id))'));
});

test('without the cancellation table (0036 not applied), voiding works as before: any dispatch blocks it', async () => {
  // A database without 0036 still has the trigger from 0028.
  const restore = f => { f.sql.exec('DROP TRIGGER validate_invoice_void'); f.sql.exec(triggerIn('0028_sales_corrections.sql')); };
  const plain = await setup({ dropTable: true });
  restore(plain.f);
  assert.equal((await voidInvoice(plain.f, plain.invoiceId)).status, 201, 'no dispatch: the void goes through');
  const { f, orderId, invoiceId, request } = await setup({ dropTable: true });
  restore(f);
  assert.equal((await request()).status, 201);
  const refused = await voidInvoice(f, invoiceId);
  assert.equal(refused.status, 409, refused.text);
  assert.match(refused.data.error, /Goods were dispatched/);
  assert.throws(() => voidRow(f, invoiceId, orderId), /cannot be voided/);
});
