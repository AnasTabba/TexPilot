import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portalFixture, PIN } from './portal-fixture.mjs';
import { notifyRole, notifyUser, remindersScheduled, withHandled, HANDLED_EVENTS } from '../server/notify.mjs';
import { approvalQueries } from '../server/governance.mjs';
import { noteSale, creditAlertsScheduled } from '../server/sales.mjs';
import { NEEDS_ACTION } from '../src/routes.ts';

// A notice that asks for work stops asking once the work is done; it stays in the list, unread or read as it was.
const uuid = () => crypto.randomUUID();
async function inbox(f, name) { const r = await f.call('/erp/notifications', undefined, name); assert.equal(r.status, 200, r.text); return r.data; }
async function noticeOf(f, name, event, objectId) {
  const found = (await inbox(f, name)).notifications.filter(n => n.event === event && (objectId === undefined || n.object_id === objectId));
  assert.equal(found.length, 1, `${name} has one ${event} notice`);
  return found[0];
}
const ok = (result, what) => { assert.ok(result.status < 300, `${what}: ${result.status} ${result.text}`); return result.data; };

test('every event that asks for work is checked when notices are read', () => {
  for (const event of NEEDS_ACTION) assert.ok(HANDLED_EVENTS.includes(event), `${event} has a rule for when it is done`);
});

test('lot ready: needs the inspector until the inspection is sent; a saved draft is not sent', async () => {
  const f = await portalFixture();
  const sent = await f.submitted({ acceptedMilli: 50000 });
  const lotId = uuid();
  ok(await f.call('/erp/qc/lots', { id: lotId, orderId: sent.orderId, shipmentId: sent.shipmentId, productId: sent.productId, reference: 'LOT-WAIT', quantityMilli: 100000, arrivedAt: Date.now() - 1000 }, 'Pervaiz'), 'lot');
  assert.equal((await noticeOf(f, 'Qasim', 'lot.ready', sent.lotId)).handled, true, 'the sent lot no longer needs the inspector');
  assert.equal((await noticeOf(f, 'Qasim', 'lot.ready', lotId)).handled, false);
  const draft = uuid();
  ok(await f.call('/erp/qc/inspections', { id: draft, lotId, acceptedMilli: 100000, rejectedMilli: 0 }, 'Qasim'), 'draft');
  assert.equal((await f.upload({ id: uuid(), inspectionId: draft }, 'Qasim')).status, 201);
  assert.equal((await noticeOf(f, 'Qasim', 'lot.ready', lotId)).handled, false, 'a draft still needs sending');
  ok(await f.call('/erp/qc/inspections/submit', { id: draft }, 'Qasim'), 'send');
  const after = await noticeOf(f, 'Qasim', 'lot.ready', lotId);
  assert.equal(after.handled, true);
  assert.equal(after.status, 'unread', 'the history stays as it was');
  assert.equal(after.label, 'LOT-WAIT');
});

test('inspection sent and QC report: done once the supervisor decides; ready for production: done once sent to production', async () => {
  const f = await portalFixture();
  const { inspectionId, lotId } = await f.submitted({ acceptedMilli: 50000 });
  assert.equal((await noticeOf(f, 'Saima', 'inspection.submitted', inspectionId)).handled, false);
  assert.equal((await noticeOf(f, 'Saima', 'qc.report_waiting', inspectionId)).handled, false);
  assert.equal((await noticeOf(f, 'Anas', 'qc.report_waiting', inspectionId)).handled, false);
  ok(await f.call('/erp/qc/reports/decide', { inspectionId, decision: 'accept', pin: PIN }, 'Saima'), 'accept');
  assert.equal((await noticeOf(f, 'Saima', 'inspection.submitted', inspectionId)).handled, true);
  assert.equal((await noticeOf(f, 'Saima', 'qc.report_waiting', inspectionId)).handled, true);
  assert.equal((await noticeOf(f, 'Anas', 'qc.report_waiting', inspectionId)).handled, true, 'every recipient sees it done');
  assert.equal((await noticeOf(f, 'Anas', 'stock.ready_for_production', lotId)).handled, false);
  ok(await f.call('/erp/stock/production', { id: uuid(), lotId, grams: 1000 }, 'Saima'), 'to production');
  assert.equal((await noticeOf(f, 'Anas', 'stock.ready_for_production', lotId)).handled, true);
});

test('inspection with a rejection waits until both the report and the rejection are decided', async () => {
  const f = await portalFixture();
  const { inspectionId } = await f.submitted({ acceptedMilli: 50000, rejectedMilli: 50000 });
  ok(await f.call('/erp/qc/reports/decide', { inspectionId, decision: 'accept', pin: PIN }, 'Saima'), 'accept');
  assert.equal((await noticeOf(f, 'Saima', 'inspection.submitted', inspectionId)).handled, false, 'the rejection still waits');
  ok(await f.call('/erp/qc/rejections/decide', { inspectionId, decision: 'dismiss', dismissOutcome: 're_inspect', reason: 'Shade is within the agreed band', pin: PIN }, 'Saima'), 'dismiss');
  assert.equal((await noticeOf(f, 'Saima', 'inspection.submitted', inspectionId)).handled, true);
});

async function dispatchSetup() {
  const f = await portalFixture();
  for (const [name, role] of [['Sana', 'sales_manager'], ['Danish', 'dispatch']]) await f.person(name, role);
  const q = await f.acceptedQuote();
  const sale = ok(await f.call('/erp/sales/sales', { id: uuid(), revisionId: q.revisionId }, 'Sana'), 'sale');
  const lotId = await f.addFinished({ grams: 10000 });
  const request = async () => ok(await f.call('/erp/dispatch', { id: uuid(), orderId: sale.order.id, lotId, quantityMilli: 1000, grams: 1000, cartons: 0, cones: 0 }, 'Danish'), 'dispatch');
  return { f, lotId, request };
}

test('dispatch: approval request done once decided; approved done once sent; hold notice done once acknowledged', async () => {
  const { f, request } = await dispatchSetup();
  const first = await request(), id = first.dispatch.id;
  assert.equal((await noticeOf(f, 'Sana', 'dispatch.approval_requested', id)).handled, false);
  ok(await f.call('/erp/dispatch/requests/decide', { pin: PIN, requestId: first.requestId, decision: 'approve' }, 'Sana'), 'approve');
  assert.equal((await noticeOf(f, 'Sana', 'dispatch.approval_requested', id)).handled, true);
  assert.equal((await noticeOf(f, 'Danish', 'dispatch.approved', id)).handled, false);
  ok(await f.call('/erp/dispatch/dispatched', { dispatchId: id }, 'Danish'), 'sent');
  assert.equal((await noticeOf(f, 'Danish', 'dispatch.approved', id)).handled, true);

  const second = await request(), held = second.dispatch.id;
  ok(await f.call('/erp/dispatch/requests/decide', { pin: PIN, requestId: second.requestId, decision: 'approve' }, 'Sana'), 'approve');
  const notice = ok(await f.call('/erp/dispatch/hold-notices', { dispatchId: held, term: 'payment_overdue', message: 'Invoice is two weeks late' }, 'Sana'), 'hold notice');
  assert.equal((await noticeOf(f, 'Danish', 'dispatch.hold_notice', held)).handled, false);
  ok(await f.call('/erp/dispatch/hold', { dispatchId: held, noticeId: notice.noticeId, reason: 'Held as the sales manager asked' }, 'Danish'), 'hold');
  assert.equal((await noticeOf(f, 'Danish', 'dispatch.hold_notice', held)).handled, true);
  assert.equal((await noticeOf(f, 'Danish', 'dispatch.approved', held)).handled, true, 'a held dispatch is not waiting to load');
});

test('stock query done once answered; stock issue done once the supervisor decides', async () => {
  const { f, lotId, request } = await dispatchSetup();
  const productId = f.sql.prepare('SELECT product_id FROM lots WHERE id=?').get(lotId).product_id;
  const asked = ok(await f.call('/erp/stock/queries', { id: uuid(), productId, question: 'How much can we ship this week?', quantityMilli: 1000 }, 'Sana'), 'query').query;
  assert.equal((await noticeOf(f, 'Saima', 'stock_query.created', asked.id)).handled, false);
  ok(await f.call('/erp/stock/queries/answer', { id: asked.id, availableGrams: 5000 }, 'Saima'), 'answer');
  assert.equal((await noticeOf(f, 'Saima', 'stock_query.created', asked.id)).handled, true);

  const dispatch = await request();
  const issueId = uuid();
  ok(await f.call('/erp/dispatch/stock-issues', { id: issueId, dispatchId: dispatch.dispatch.id, lotId, stage: 'finished', kind: 'shortage', differenceGrams: 100, description: 'Two cartons short on the shelf' }, 'Danish'), 'issue');
  assert.equal((await noticeOf(f, 'Saima', 'stock_issue.raised', issueId)).handled, false);
  ok(await f.call('/erp/dispatch/stock-issues/decide', { id: issueId, decision: 'reject', reason: 'Recounted: the cartons were on the next rack', pin: PIN }, 'Saima'), 'decide');
  assert.equal((await noticeOf(f, 'Saima', 'stock_issue.raised', issueId)).handled, true);
});

const hour = 3600000;
test('approval and its reminder: done once decided; a reminder for an earlier pending spell stays done', async () => {
  const f = await portalFixture(); await f.person('Saima', 'supervisor');
  const now = Date.now(), id = uuid(), member = await f.member('Saima');
  await f.env.DB.batch(approvalQueries(f.env.DB, member, { id, type: 'escalation', objectType: 'lot', objectId: uuid(), amount: 0, threshold: null, unit: 'none' }, now - 30 * hour));
  await remindersScheduled(f.env, now);
  assert.equal((await noticeOf(f, 'Anas', 'approval.pending', id)).handled, false);
  assert.equal((await noticeOf(f, 'Anas', 'reminder', id)).handled, false);
  f.sql.prepare("UPDATE approval_requests SET status='approved',decided_by=?,decided_at=?,reason='Checked the lot in person' WHERE id=?").run(f.adminId, now, id);
  assert.equal((await noticeOf(f, 'Anas', 'approval.pending', id)).handled, true);
  assert.equal((await noticeOf(f, 'Anas', 'reminder', id)).handled, true);
});

test('records changed by hand: suppliers, buyers, buyer requests, bids and closed bidding', async () => {
  const f = await portalFixture(); await f.person('Pervaiz', 'purchase_manager'); await f.person('Sana', 'sales_manager');
  const db = f.env.DB, w = f.workspaceId;
  // Each case: a notice for a waiting record, then the change that settles it.
  const supplierId = await f.insertSupplier();
  const buyerId = await f.insertBuyer();
  const active = await f.insertBuyer({ status: 'active' }), rfqId = await f.insertBuyerRfq({ buyerId: active });
  const { orderId } = await f.insertPO({ supplierId: await f.insertSupplier({ status: 'approved' }) });
  const purchaseRfq = f.sql.prepare('SELECT rfq_id FROM supplier_purchase_orders WHERE id=?').get(orderId).rfq_id;
  f.sql.prepare("UPDATE procurement_rfqs SET status='closed',closed_at=? WHERE id=?").run(Date.now(), purchaseRfq);
  const bidId = f.sql.prepare('SELECT bid_id FROM supplier_purchase_orders WHERE id=?').get(orderId).bid_id;
  await db.batch([
    notifyRole(db, w, 'purchase_manager', 'supplier.pending', 'supplier', supplierId, 'Mill'),
    notifyRole(db, w, 'sales_manager', 'buyer.pending', 'buyer', buyerId, 'Buyer'),
    notifyRole(db, w, 'sales_manager', 'buyer_rfq.received', 'buyer_rfq', rfqId, 'RFQ'),
    notifyRole(db, w, 'purchase_manager', 'bid.received', 'bid', bidId, 'RFQ'),
    notifyRole(db, w, 'purchase_manager', 'bidding.closed', 'rfq', purchaseRfq, 'RFQ'),
  ]);
  const handled = async (name, event, id) => (await noticeOf(f, name, event, id)).handled;
  assert.equal(await handled('Pervaiz', 'supplier.pending', supplierId), false);
  assert.equal(await handled('Sana', 'buyer.pending', buyerId), false);
  assert.equal(await handled('Sana', 'buyer_rfq.received', rfqId), false);
  assert.equal(await handled('Pervaiz', 'bid.received', bidId), false);
  assert.equal(await handled('Pervaiz', 'bidding.closed', purchaseRfq), false);
  f.sql.prepare("UPDATE suppliers SET status='approved' WHERE id=?").run(supplierId);
  f.sql.prepare("UPDATE buyers SET status='active' WHERE id=?").run(buyerId);
  f.sql.prepare("UPDATE buyer_purchase_orders SET status='cancelled' WHERE id=?").run(rfqId);
  f.sql.prepare("UPDATE procurement_rfqs SET status='awarded' WHERE id=?").run(purchaseRfq);
  assert.equal(await handled('Pervaiz', 'supplier.pending', supplierId), true);
  assert.equal(await handled('Sana', 'buyer.pending', buyerId), true);
  assert.equal(await handled('Sana', 'buyer_rfq.received', rfqId), true);
  assert.equal(await handled('Pervaiz', 'bid.received', bidId), true);
  assert.equal(await handled('Pervaiz', 'bidding.closed', purchaseRfq), true);
});

test('claim raised: done once the admin decides it, for every recipient', async () => {
  const f = await portalFixture();
  const { inspectionId } = await f.submitted({ rejectedMilli: 50000 });
  ok(await f.call('/erp/qc/rejections/decide', { inspectionId, decision: 'confirm', pin: PIN }, 'Saima'), 'confirm');
  const claim = f.sql.prepare('SELECT id,status FROM claims').get();
  assert.ok(claim, 'a confirmed rejection opens a claim');
  assert.equal((await noticeOf(f, 'Anas', 'claim.created', claim.id)).handled, false);
  ok(await f.call('/erp/qc/claims/decide', { id: claim.id, outcome: 'claim', pin: PIN }, 'Anas'), 'claim decided');
  assert.equal((await noticeOf(f, 'Anas', 'claim.created', claim.id)).handled, true);
  assert.equal((await noticeOf(f, 'Pervaiz', 'claim.created', claim.id)).handled, true);
});

test('payment due, due today and overdue: done once the invoice is paid in full, not before', async () => {
  const f = await portalFixture(); await f.person('Sana', 'sales_manager');
  const q = await f.acceptedQuote(), t0 = Date.now();
  const invoice = (await noteSale(f.env.DB, await f.member('Sana'), { id: uuid(), revisionId: q.revisionId }, t0)).invoice;
  await creditAlertsScheduled(f.env, invoice.due_at - 3 * 86400000);
  await creditAlertsScheduled(f.env, invoice.due_at);
  await creditAlertsScheduled(f.env, invoice.due_at + 86400000);
  const events = ['payment.due_soon', 'payment.due_today', 'payment.overdue'];
  for (const event of events) assert.equal((await noticeOf(f, 'Sana', event, invoice.id)).handled, false, event);
  ok(await f.call('/erp/sales/payments', { id: uuid(), invoiceId: invoice.id, amountMinor: 100, receivedAt: t0 }, 'Sana'), 'part payment');
  for (const event of events) assert.equal((await noticeOf(f, 'Sana', event, invoice.id)).handled, false, `${event} after a part payment`);
  const left = f.sql.prepare('SELECT total_minor-credited_minor-paid_minor AS left FROM invoice_balances WHERE id=?').get(invoice.id).left;
  ok(await f.call('/erp/sales/payments', { id: uuid(), invoiceId: invoice.id, amountMinor: left, receivedAt: t0 }, 'Sana'), 'the rest');
  for (const event of events) assert.equal((await noticeOf(f, 'Sana', event, invoice.id)).handled, true, `${event} once paid`);
});

test('another factory is never read or written: its records do not settle this factory\'s notices', async () => {
  const f = await portalFixture(); await f.person('Pervaiz', 'purchase_manager');
  const db = f.env.DB, w = f.workspaceId, now = Date.now();
  // A second factory with a supplier that has the same id as nothing here, and its own notice.
  f.sql.prepare('INSERT INTO workspaces(id,name,created_at) VALUES(?,?,?)').run('other-factory', 'Other mill', now);
  const otherUser = (await import('../server/auth.mjs')).userRow;
  const row = await otherUser({ workspaceId: 'other-factory', name: 'Other PM', role: 'purchase_manager', pin: '2468', createdBy: 'seed' });
  f.sql.prepare(row.sql).run(...row.args);
  const supplierId = await f.insertSupplier();
  // The other factory's notice points at this factory's supplier id: its own factory has no such supplier waiting.
  await db.batch([notifyRole(db, w, 'purchase_manager', 'supplier.pending', 'supplier', supplierId, 'Mill'),
    notifyRole(db, 'other-factory', 'purchase_manager', 'supplier.pending', 'supplier', supplierId, 'Mill')]);
  const before = f.sql.prepare("SELECT * FROM notifications WHERE workspace_id='other-factory'").all();
  const mine = (await inbox(f, 'Pervaiz')).notifications;
  assert.equal(mine.length, 1, 'only this factory\'s notice is listed');
  assert.equal(mine[0].handled, false);
  // Read from the other factory: its notice is checked against its own (empty) records, so it reads as done.
  const theirs = await withHandled(db, 'other-factory', f.sql.prepare("SELECT id,event,object_type,object_id,label,status,created_at,since FROM notifications WHERE workspace_id='other-factory'").all());
  assert.equal(theirs[0].handled, true, 'a supplier waiting in one factory never makes another factory\'s notice wait');
  assert.equal(theirs[0].since, undefined, 'since is never sent');
  assert.deepEqual(f.sql.prepare("SELECT * FROM notifications WHERE workspace_id='other-factory'").all(), before, 'reading writes nothing');
  f.sql.prepare("UPDATE suppliers SET status='approved' WHERE id=?").run(supplierId);
  assert.equal((await inbox(f, 'Pervaiz')).notifications[0].handled, true);
  assert.equal((await inbox(f, 'Pervaiz')).notifications[0].status, 'unread', 'reading does not mark it read');
});

test('notices that ask for nothing carry no handled flag; a mismatched object type is left alone', async () => {
  const f = await portalFixture(); await f.person('Saima', 'supervisor');
  const db = f.env.DB, w = f.workspaceId, member = await f.member('Saima');
  await db.batch([notifyUser(db, w, member.user_id, 'stock.adjusted', 'lot', uuid(), 'x'), notifyUser(db, w, member.user_id, 'lot.ready', 'lot', uuid(), 'y')]);
  for (const notice of (await inbox(f, 'Saima')).notifications) assert.equal('handled' in notice, false, notice.event);
});
