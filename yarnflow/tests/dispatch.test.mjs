import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portalFixture, PIN } from './portal-fixture.mjs';
import { remindersScheduled } from '../server/notify.mjs';

const uuid = () => crypto.randomUUID();
async function setup() {
  const f = await portalFixture();
  for (const [name, role] of [['Sana', 'sales_manager'], ['Danish', 'dispatch'], ['Saima', 'supervisor']]) await f.person(name, role);
  const q = await f.acceptedQuote();
  const sale = await f.call('/erp/sales/sales', { id: uuid(), revisionId: q.revisionId }, 'Sana');
  assert.equal(sale.status, 201, sale.text);
  const lotId = await f.addFinished({ grams: 10000 });
  const orderId = sale.data.order.id;
  const request = async (extra = {}, qty = 5000) => f.call('/erp/dispatch', {
    id: uuid(), orderId, lotId, quantityMilli: qty, grams: qty, cartons: 0, cones: 0, ...extra,
  }, 'Danish');
  return { f, sale: sale.data, lotId, request };
}
const one = (f, sql, ...args) => f.sql.prepare(sql).get(...args);
const count = (f, table) => one(f, `SELECT COUNT(*) AS n FROM ${table}`).n;
const balance = (f, lotId) => one(f, "SELECT grams FROM balances WHERE lot_id=? AND stage='finished'", lotId)?.grams ?? 0;

 test('dispatch requests need sales approval and deduct only at dispatch', async () => {
  const { f, sale, lotId, request } = await setup();
  const requestId = uuid(), created = await request({ id: requestId });
  assert.equal(created.status, 201, created.text);
  assert.equal((await request({ id: requestId })).status, 200, 'retry returns the same request');
  assert.equal(one(f, "SELECT COUNT(*) AS n FROM dispatch_requests WHERE dispatch_id=? AND kind='approval'", created.data.dispatch.id).n, 1);
  assert.equal(one(f, "SELECT COUNT(*) AS n FROM notifications WHERE event='dispatch.approval_requested' AND object_id=?", created.data.dispatch.id).n, 1);
  const dispatch = created.data.dispatch;
  assert.equal(dispatch.status, 'pending_approval');
  assert.equal(balance(f, lotId), 10000);
  const denied = await f.call('/erp/dispatch/requests/decide', { pin: PIN, requestId: created.data.requestId, decision: 'approve' }, 'Danish');
  assert.equal(denied.status, 403);
  const approved = await f.call('/erp/dispatch/requests/decide', { pin: PIN, requestId: created.data.requestId, decision: 'approve' }, 'Sana');
  assert.equal(approved.status, 200, approved.text);
  assert.equal(approved.data.dispatch.status, 'approved');
  assert.equal(balance(f, lotId), 10000);
  const sent = await f.call('/erp/dispatch/dispatched', { dispatchId: dispatch.id }, 'Danish');
  assert.equal(sent.status, 201, sent.text);
  assert.equal(sent.data.dispatch.status, 'dispatched');
  assert.equal(balance(f, lotId), 5000);
  assert.equal(one(f, 'SELECT status FROM sales_orders WHERE id=?', sale.order.id).status, 'partially_dispatched');
  assert.equal(count(f, 'sales_dispatches'), 1);
  assert.equal((await f.call('/movements', { id: uuid(), action: 'dispatch' }, 'Danish')).status, 404);
});

test('holds require reasons, terms and sales-manager notices; held requests can be resubmitted', async () => {
  const { f, lotId, request } = await setup();
  const created = await request();
  let decided = await f.call('/erp/dispatch/requests/decide', { pin: PIN, requestId: created.data.requestId, decision: 'hold', term: 'other', reason: 'no' }, 'Sana');
  assert.equal(decided.status, 422);
  decided = await f.call('/erp/dispatch/requests/decide', { pin: PIN, requestId: created.data.requestId, decision: 'hold', term: 'weather', reason: 'Weather exception for buyer' }, 'Sana');
  assert.equal(decided.status, 422);
  decided = await f.call('/erp/dispatch/requests/decide', { pin: PIN, requestId: created.data.requestId, decision: 'hold', term: 'payment_overdue', reason: 'Invoice is overdue' }, 'Sana');
  assert.equal(decided.status, 200, decided.text);
  assert.equal(decided.data.dispatch.status, 'on_hold');
  assert.equal(balance(f, lotId), 10000);
  const again = await f.call('/erp/dispatch/request', { dispatchId: created.data.dispatch.id }, 'Danish');
  assert.equal(again.status, 200, again.text);
  assert.equal(again.data.dispatch.status, 'pending_approval');
});

test('approved dispatch holds need a sales-manager notice before dispatch can acknowledge it', async () => {
  const { f, request } = await setup();
  const created = await request();
  await f.call('/erp/dispatch/requests/decide', { pin: PIN, requestId: created.data.requestId, decision: 'approve' }, 'Sana');
  const noNotice = await f.call('/erp/dispatch/hold', { dispatchId: created.data.dispatch.id, reason: 'Terms are not met' }, 'Danish');
  assert.equal(noNotice.status, 409);
  const notice = await f.call('/erp/dispatch/hold-notices', { dispatchId: created.data.dispatch.id, term: 'terms_not_met', message: 'Buyer has not signed the revised terms' }, 'Sana');
  assert.equal(notice.status, 201, notice.text);
  const held = await f.call('/erp/dispatch/hold', { dispatchId: created.data.dispatch.id, noticeId: notice.data.noticeId, reason: 'Acknowledging the sales manager message' }, 'Danish');
  assert.equal(held.status, 200, held.text);
  assert.equal(held.data.dispatch.status, 'on_hold');
  assert.equal(one(f, "SELECT status FROM dispatch_requests WHERE id=?", notice.data.noticeId).status, 'acknowledged');
});

test('short stock and unapproved requests never deduct stock; delivery metadata is optional', async () => {
  const { f, lotId, request } = await setup();
  const delivery = await request({}, 1000);
  await f.call('/erp/dispatch/requests/decide', { pin: PIN, requestId: delivery.data.requestId, decision: 'approve' }, 'Sana');
  const dispatched = await f.call('/erp/dispatch/dispatched', { dispatchId: delivery.data.dispatch.id }, 'Danish');
  assert.equal(dispatched.status, 201, dispatched.text);
  const proof = await f.call('/erp/dispatch/delivered', { dispatchId: delivery.data.dispatch.id, deliveryProof: 'Signed DC 4411' }, 'Danish');
  assert.equal(proof.data.dispatch.status, 'delivered');
  assert.equal(proof.data.dispatch.delivery_proof, 'Signed DC 4411');
  // All 9,000 g left are approved; then the stock drops before the truck leaves (a write-off), so it cannot leave.
  const created = await request({}, 9000);
  assert.equal(created.status, 201, created.text);
  await f.call('/erp/dispatch/requests/decide', { pin: PIN, requestId: created.data.requestId, decision: 'approve' }, 'Sana');
  assert.equal((await f.call('/erp/stock/adjustments', { id: uuid(), lotId, stage: 'finished', kind: 'write_off', deltaGrams: -500, reason: 'Water damage in store' }, 'Saima')).status, 201);
  const sent = await f.call('/erp/dispatch/dispatched', { dispatchId: created.data.dispatch.id }, 'Danish');
  assert.equal(sent.status, 409);
  assert.equal(sent.data.error, 'Stock is short or does not match. Raise a stock issue to the supervisor.');
  assert.equal(one(f, 'SELECT status FROM dispatches WHERE id=?', created.data.dispatch.id).status, 'approved');
  assert.equal(balance(f, lotId), 8500);
});

test('a request claims only finished stock no other open dispatch holds, so an approved load can always leave', async () => {
  const { f, lotId, request } = await setup();
  const before = count(f, 'dispatches');
  // More than the batch holds is refused when it is asked for, not at the gate after approval.
  const tooMuch = await request({}, 11000);
  assert.equal(tooMuch.status, 409, tooMuch.text);
  assert.equal(tooMuch.data.error, 'Only 10 kg of this batch is ready and not already on another dispatch.');
  assert.equal(count(f, 'dispatches'), before);
  // A waiting, approved or held dispatch keeps its claim: two loads together may not ask for more than the batch.
  const first = await request({}, 6000);
  assert.equal(first.status, 201, first.text);
  const second = await request({}, 5000);
  assert.equal(second.status, 409);
  assert.equal(second.data.error, 'Only 4 kg of this batch is ready and not already on another dispatch.');
  assert.equal((await f.call('/erp/dispatch/requests/decide', { pin: PIN, requestId: first.data.requestId, decision: 'hold', term: 'other', reason: 'Buyer asked to wait a day' }, 'Sana')).status, 200);
  assert.equal((await request({}, 5000)).status, 409, 'a held dispatch still claims its stock');
  // Once a load is on the road its grams have left the batch, and what remains is free again.
  assert.equal((await f.call('/erp/dispatch/request', { dispatchId: first.data.dispatch.id }, 'Danish')).status, 200);
  const again = one(f, "SELECT id FROM dispatch_requests WHERE dispatch_id=? AND kind='approval' AND status='pending'", first.data.dispatch.id).id;
  assert.equal((await f.call('/erp/dispatch/requests/decide', { pin: PIN, requestId: again, decision: 'approve' }, 'Sana')).status, 200);
  assert.equal((await f.call('/erp/dispatch/dispatched', { dispatchId: first.data.dispatch.id }, 'Danish')).status, 201);
  assert.equal(balance(f, lotId), 4000);
  const rest = await request({}, 4000);
  assert.equal(rest.status, 201, rest.text);
});

test('stock issues snapshot both gates and apply one adjustment only after one admin approval', async () => {
  const { f, lotId } = await setup();
  f.setThreshold('dispatch_stock_issue', 1000);
  f.setThreshold('inventory_adjustment', 1000);
  const issue = await f.call('/erp/dispatch/stock-issues', { id: uuid(), lotId, stage: 'finished', kind: 'shortage', differenceGrams: 2000, description: 'Recount found less yarn than ledger' }, 'Danish');
  assert.equal(issue.status, 201, issue.text);
  const decision = await f.call('/erp/dispatch/stock-issues/decide', { pin: PIN, id: issue.data.issue.id, decision: 'accept', correctionGrams: -2000, reason: 'Verified shortage after recount' }, 'Saima');
  assert.equal(decision.status, 202, decision.text);
  assert.equal(balance(f, lotId), 10000);
  const approval = one(f, "SELECT * FROM approval_requests WHERE type='dispatch_stock_issue'");
  const payload = JSON.parse(approval.payload_json);
  assert.deepEqual(payload.gates, { dispatch: { amount: 2000, threshold: 1000, required: true }, inventory: { amount: 2000, threshold: 1000, required: true } });
  const a = await Promise.all([
    f.call('/erp/approvals/decide', { pin: PIN, id: approval.id, decision: 'approve' }, 'Anas'),
    f.call('/erp/approvals/decide', { pin: PIN, id: approval.id, decision: 'approve' }, 'Fahad'),
  ]);
  assert.deepEqual(a.map(x => x.status).sort(), [200, 409]);
  assert.equal(balance(f, lotId), 8000);
  assert.equal(count(f, 'inventory_adjustments'), 1);
  assert.equal(one(f, 'SELECT status FROM stock_issues WHERE id=?', issue.data.issue.id).status, 'accepted');
  assert.equal(one(f, "SELECT source,status FROM inventory_adjustments WHERE source='stock_issue'").status, 'applied');
});

test('threshold boundaries gate exactly, reason is required, and only supervisor/admin can see the scoped issue queue', async () => {
  const { f, lotId } = await setup();
  f.setThreshold('dispatch_stock_issue', 1000);
  const issue = await f.call('/erp/dispatch/stock-issues', { id: uuid(), lotId, stage: 'finished', kind: 'mismatch', differenceGrams: 1000, description: 'Scale and log do not match' }, 'Danish');
  assert.equal(issue.status, 201);
  assert.equal((await f.call('/erp/dispatch/stock-issues/decide', { pin: PIN, id: issue.data.issue.id, decision: 'accept' }, 'Saima')).status, 422);
  const pending = await f.call('/erp/dispatch/stock-issues/decide', { pin: PIN, id: issue.data.issue.id, decision: 'accept', correctionGrams: -2000, reason: 'Verified mismatch after recount' }, 'Saima');
  assert.equal(pending.status, 202);
  assert.equal((await f.call('/erp/dispatch/stock-issues', undefined, 'Saima')).status, 200);
  assert.equal((await f.call('/erp/dispatch/stock-issues', undefined, 'Danish')).status, 403);
  assert.equal((await f.call('/erp/dispatch/stock-issues', undefined, 'Anas')).status, 200);
  assert.equal((await f.call('/erp/dispatch', undefined, 'Sana')).status, 200);
});

test('raw and legacy stock cannot be sale-dispatched and failed requests leave no dispatch record', async () => {
  const { f, sale } = await setup();
  const context = await f.submitted({ acceptedMilli: 1000, lotQuantityMilli: 1000 });
  const accepted = await f.call('/erp/qc/reports/decide', { pin: PIN, inspectionId: context.inspectionId, decision: 'accept' }, 'Saima');
  assert.equal(accepted.status, 200, accepted.text);
  const body = lotId => ({ id: uuid(), orderId: sale.order.id, lotId, quantityMilli: 1000, grams: 1000 });
  const raw = await f.call('/erp/dispatch', body(context.lotId), 'Danish');
  assert.equal(raw.status, 422);
  assert.equal(raw.data.error, 'Raw stock cannot be sale-dispatched; only finished goods are supported.');
  const legacyLot = uuid(), movementId = uuid(), deltaId = uuid(), now = Date.now(), productId = await f.insertProduct();
  f.sql.prepare("INSERT INTO lots(id,workspace_id,product_id,batch,supplier,quality,created_at) VALUES(?,?,?,?,'','approved',?)")
    .run(legacyLot, f.workspaceId, productId, 'LEGACY-WIP', now);
  f.sql.prepare("INSERT INTO movements(id,workspace_id,lot_id,action,from_stage,to_stage,grams,cartons,cones,note,actor,actor_name,request_hash,created_at) VALUES(?,?,?,'receive',NULL,'wip',1000,0,0,'Legacy balance','Anas','Anas',?,?)")
    .run(movementId, f.workspaceId, legacyLot, movementId, now);
  f.sql.prepare("INSERT INTO stock_deltas(id,movement_id,lot_id,stage,grams,cartons,cones) VALUES(?,?,?,'wip',1000,0,0)")
    .run(deltaId, movementId, legacyLot);
  const legacy = await f.call('/erp/dispatch', body(legacyLot), 'Danish');
  assert.equal(legacy.status, 422);
  assert.equal(legacy.data.error, 'Legacy cops/WIP stock is read-only; an authorized migration is required.');
  assert.equal(one(f, 'SELECT COUNT(*) AS n FROM dispatches').n, 0);
});

test('rejected stock issues need a reason; an issue-only gate works without a correction', async () => {
  const { f, lotId } = await setup();
  f.setThreshold('dispatch_stock_issue', 1000);
  const issue = async differenceGrams => f.call('/erp/dispatch/stock-issues', { id: uuid(), lotId, stage: 'finished', kind: 'shortage', differenceGrams, description: 'Count differs from the stock register' }, 'Danish');
  const gated = await issue(1000);
  const approvalWait = await f.call('/erp/dispatch/stock-issues/decide', { pin: PIN, id: gated.data.issue.id, decision: 'accept', reason: 'Verified shortage without changing the ledger' }, 'Saima');
  assert.equal(approvalWait.status, 202);
  assert.equal(balance(f, lotId), 10000);
  const rejected = await issue(100);
  assert.equal((await f.call('/erp/dispatch/stock-issues/decide', { pin: PIN, id: rejected.data.issue.id, decision: 'reject' }, 'Saima')).status, 422);
  const final = await f.call('/erp/dispatch/stock-issues/decide', { pin: PIN, id: rejected.data.issue.id, decision: 'reject', reason: 'Recount found no discrepancy' }, 'Saima');
  assert.equal(final.status, 200, final.text);
  assert.equal(final.data.issue.status, 'rejected');
});

test('a pending hold notice blocks dispatching and deducts nothing', async () => {
  const { f, lotId, request } = await setup();
  const created = await request();
  await f.call('/erp/dispatch/requests/decide', { pin: PIN, requestId: created.data.requestId, decision: 'approve' }, 'Sana');
  const notice = await f.call('/erp/dispatch/hold-notices', { dispatchId: created.data.dispatch.id, term: 'terms_not_met', message: 'Buyer has not signed the revised terms' }, 'Sana');
  assert.equal(notice.status, 201, notice.text);
  assert.equal((await f.call('/erp/dispatch/dispatched', { dispatchId: created.data.dispatch.id }, 'Danish')).status, 409);
  assert.equal(balance(f, lotId), 10000);
  assert.equal(one(f, 'SELECT status FROM dispatches WHERE id=?', created.data.dispatch.id).status, 'approved');
});

test('stock issues reject a lot that is not the dispatch lot', async () => {
  const { f, lotId, request } = await setup();
  const created = await request();
  const other = await f.addFinished({ grams: 100 });
  const body = { id: uuid(), dispatchId: created.data.dispatch.id, stage: 'finished', kind: 'shortage', differenceGrams: 10, description: 'Recount found less yarn' };
  assert.equal((await f.call('/erp/dispatch/stock-issues', { ...body, lotId: other }, 'Danish')).status, 422);
  assert.equal((await f.call('/erp/dispatch/stock-issues', { ...body, lotId }, 'Danish')).status, 201);
});

test('admin on dispatch and stock-issue routes needs an intervention reason, stored in the audit and the adjustment', async () => {
  const { f, lotId, request } = await setup();
  const created = await request();
  const dispatchId = created.data.dispatch.id;
  assert.equal((await f.call('/erp/dispatch/requests/decide', { pin: PIN, requestId: created.data.requestId, decision: 'approve' }, 'Anas')).status, 422);
  assert.equal((await f.call('/erp/dispatch/requests/decide', { pin: PIN, requestId: created.data.requestId, decision: 'approve', interventionReason: 'Sales manager is away today' }, 'Anas')).status, 200);
  assert.equal((await f.call('/erp/dispatch/dispatched', { dispatchId }, 'Anas')).status, 422);
  const sent = await f.call('/erp/dispatch/dispatched', { dispatchId, interventionReason: 'Dispatch clerk is away today' }, 'Anas');
  assert.equal(sent.status, 201, sent.text);
  assert.equal(one(f, "SELECT intervention_reason AS r FROM erp_audit_events WHERE action='dispatch.dispatched'").r, 'Dispatch clerk is away today');
  const issueBody = { id: uuid(), lotId, stage: 'finished', kind: 'shortage', differenceGrams: 2000, description: 'Recount found less yarn than ledger' };
  assert.equal((await f.call('/erp/dispatch/stock-issues', issueBody, 'Anas')).status, 422);
  f.setThreshold('dispatch_stock_issue', 1000);
  const issue = await f.call('/erp/dispatch/stock-issues', { ...issueBody, interventionReason: 'Clerk is away today' }, 'Anas');
  assert.equal(issue.status, 201, issue.text);
  const decide = { pin: PIN, id: issue.data.issue.id, decision: 'accept', correctionGrams: -2000, reason: 'Verified shortage after recount' };
  assert.equal((await f.call('/erp/dispatch/stock-issues/decide', decide, 'Anas')).status, 422);
  const pending = await f.call('/erp/dispatch/stock-issues/decide', { ...decide, interventionReason: 'Supervisor is away today' }, 'Anas');
  assert.equal(pending.status, 202, pending.text);
  const approval = one(f, "SELECT id FROM approval_requests WHERE type='dispatch_stock_issue'");
  assert.equal((await f.call('/erp/approvals/decide', { pin: PIN, id: approval.id, decision: 'approve' }, 'Fahad')).status, 200);
  assert.equal(one(f, "SELECT intervention_reason AS r FROM erp_audit_events WHERE action LIKE 'inventory.%' OR action LIKE 'adjustment%' ORDER BY created_at DESC LIMIT 1")?.r, 'Supervisor is away today');
});

test('GET /dispatch lists one row per dispatch even when the order has several lines', async () => {
  const { f, sale, request } = await setup();
  await request();
  f.sql.prepare("INSERT INTO sales_order_lines(id,workspace_id,sales_order_id,product_id,specifications,quantity_milli,unit,created_at) VALUES(?,?,?,?,?,1000,'kg',1)")
    .run(uuid(), f.workspaceId, sale.order.id, null, 'Second line');
  const list = await f.call('/erp/dispatch', undefined, 'Sana');
  assert.equal(list.data.dispatches.length, 1);
});

test('hold-notice reminders stop once the dispatch is dispatched', async () => {
  const { f, request } = await setup();
  const created = await request(), id = created.data.dispatch.id;
  await f.call('/erp/dispatch/requests/decide', { pin: PIN, requestId: created.data.requestId, decision: 'approve' }, 'Sana');
  const stale = () => f.sql.prepare("INSERT INTO dispatch_requests(id,workspace_id,dispatch_id,kind,status,term,message,requested_by,created_by,created_at,updated_at) VALUES(?,?,?,'hold_notice','pending','terms_not_met','Buyer has not signed',?,?,1,1)")
    .run(uuid(), f.workspaceId, id, f.adminId, f.adminId);
  const later = Date.now() + 100 * 3600000;
  assert.equal((await f.call('/erp/dispatch/dispatched', { dispatchId: id }, 'Danish')).status, 201);
  stale();
  assert.equal((await remindersScheduled(f.env, later)).created, 0);
});
