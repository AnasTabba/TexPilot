// IDOR audit (SECURITY.md section 3.10): a second factory (workspace B) with its own people tries to read and change
// factory A's records by id, through every staff route that takes an id; a second buyer and a second supplier try
// the same on the portals. No schema change: a workspace is one row in `workspaces` plus its people in `users`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { portalFixture, PIN } from './portal-fixture.mjs';
import { inventoryApi } from '../server/inventory.mjs';
import { userRow } from '../server/auth.mjs';
import { rollRequest } from './roll-fixture.mjs';

const uuid = () => crypto.randomUUID();
const ROLES_B = { 'Bea Admin': 'admin', Bilal: 'purchase_manager', Bushra: 'quality_inspector', Babar: 'supervisor', Benish: 'sales_manager', Basit: 'dispatch' };
const ok = (r, what) => assert.ok(r.status < 300, `${what}: ${r.status} ${r.text}`);

// Factory A with one record of nearly every kind, made through the API where a route exists.
async function factoryA() {
  const f = await portalFixture();
  for (const [name, role] of [['Pervaiz', 'purchase_manager'], ['Qasim', 'quality_inspector'], ['Saima', 'supervisor'], ['Sana', 'sales_manager'], ['Danish', 'dispatch']]) await f.person(name, role);
  const a = {};
  Object.assign(a, await f.submitted({ acceptedMilli: 60000, rejectedMilli: 40000 }));
  a.issueId = f.sql.prepare('SELECT id FROM qc_issues WHERE inspection_id=?').get(a.inspectionId).id;
  a.photoId = f.sql.prepare('SELECT id FROM qc_photos WHERE inspection_id=?').get(a.inspectionId).id;
  // A draft inspection on a second lot, so update/delete routes have a live target.
  const draftLot = await f.submitted({ acceptedMilli: 1000 });
  a.draftInspectionId = uuid(); a.draftLotId = draftLot.lotId;
  a.draftInspectionBody = { id: a.draftInspectionId, lotId: draftLot.lotId, acceptedMilli: 500, rejectedMilli: 0 };
  ok(await f.call('/erp/qc/inspections', a.draftInspectionBody, 'Qasim'), 'draft inspection');
  const lot = f.sql.prepare('SELECT * FROM qc_lots WHERE id=?').get(a.lotId);
  a.lotBody = { id: a.lotId, orderId: a.orderId, shipmentId: a.shipmentId, productId: a.productId, reference: lot.reference, quantityMilli: lot.quantity_milli, arrivedAt: lot.arrived_at };
  a.issueBody = { id: a.issueId, inspectionId: a.inspectionId, type: 'Shade variation', severity: 'major', description: 'Dye lot differs from the approved sample' };
  // Sales: an accepted quote, the sale (order + invoice), a payment, a dispatch with a pending approval request.
  const q = await f.acceptedQuote();
  Object.assign(a, { buyerId: q.buyerId, buyerPoId: q.rfqId, revisionId: q.revisionId });
  const sale = await f.call('/erp/sales/sales', { id: uuid(), revisionId: q.revisionId }, 'Sana'); ok(sale, 'sale');
  a.salesOrderId = sale.data.order.id; a.invoiceId = sale.data.invoice.id;
  a.paymentBody = { id: uuid(), invoiceId: a.invoiceId, amountMinor: 100, receivedAt: Date.now() - 1000 };
  ok(await f.call('/erp/sales/payments', a.paymentBody, 'Sana'), 'payment');
  a.paymentId = f.sql.prepare('SELECT id FROM invoice_payments WHERE invoice_id=?').get(a.invoiceId).id;
  a.finishedLotId = await f.addFinished({ grams: 10000 });
  const requested = await f.call('/erp/dispatch', { id: uuid(), orderId: a.salesOrderId, lotId: a.finishedLotId, quantityMilli: 5000, grams: 5000, cartons: 0, cones: 0 }, 'Danish'); ok(requested, 'dispatch');
  a.dispatchId = requested.data.dispatch.id; a.dispatchRequestId = requested.data.requestId;
  // A second buyer PO with a draft (unsent) quote revision.
  a.draftPoId = await f.insertBuyerRfq({ buyerId: q.buyerId });
  const draft = await f.call('/erp/sales/quotes', a.draftQuoteBody = { id: uuid(), poId: a.draftPoId, priceMinor: 777777, specifications: 'Combed cotton single jersey, 180 GSM', requestedDeliveryAt: Date.now() + 21 * 86400000, paymentTerms: 'Net 30 days after delivery', creditDays: 30, note: 'Internal draft, not for the buyer yet' }, 'Sana'); ok(draft, 'draft quote');
  a.draftRevisionId = draft.data.revision?.id ?? f.sql.prepare("SELECT id FROM sales_quote_revisions WHERE buyer_po_id=? AND status='draft'").get(a.draftPoId).id;
  // The draft was sent once and withdrawn (back to draft); a rejected buyer was reopened. Both keep the client's request id.
  ok(await f.call('/erp/sales/quotes/send', { id: a.draftRevisionId }, 'Sana'), 'quote sent');
  a.withdrawRequestId = uuid();
  ok(await f.call('/erp/sales/quotes/withdraw', { id: a.withdrawRequestId, revisionId: a.draftRevisionId, reason: 'Rate needs a second look' }, 'Sana'), 'quote withdrawn');
  a.rejectedBuyerId = await f.insertBuyer({ status: 'rejected' }); a.reopenRequestId = uuid();
  ok(await f.call('/erp/sales/buyers/reopen', { id: a.reopenRequestId, buyerId: a.rejectedBuyerId, version: 1, reason: 'Rejected by mistake' }, 'Fahad'), 'buyer reopened');
  // Ratings, a stock query, a supervisor report, a procurement RFQ draft, a supplier bid, an approval request.
  const br = await f.call('/erp/buyer-ratings', a.buyerRatingBody = { id: uuid(), buyerId: q.buyerId, payment: 4, communication: 4, reliability: 4, feedback: 'Pays on time' }, 'Sana'); ok(br, 'buyer rating');
  a.buyerRatingId = f.sql.prepare('SELECT id FROM buyer_ratings').get().id;
  const sr = await f.call('/erp/suppliers/ratings', a.supplierRatingBody = { id: uuid(), supplierId: a.supplierId, delivery: 4, quality: 4, terms: 4, comment: 'Good mill', orderId: a.orderId }, 'Pervaiz'); ok(sr, 'supplier rating');
  a.supplierRatingId = f.sql.prepare('SELECT id FROM supplier_ratings').get().id;
  const sq = await f.call('/erp/stock/queries', { id: uuid(), productId: a.productId, question: 'How much can we ship this week?', quantityMilli: 1000 }, 'Sana'); ok(sq, 'stock query');
  a.stockQueryId = f.sql.prepare('SELECT id FROM stock_queries').get().id;
  a.rfqId = uuid();
  ok(await f.call('/erp/rfqs', a.rfqBody = { id: a.rfqId, title: 'Cotton combed 30/1', categoryId: 'cotton', specifications: 'Ring-spun 30/1, weaving grade', quantityMilli: 100000, unit: 'kg', deliveryLocation: 'FAZ textile factory', deadlineAt: Date.now() + 86400000, requestedDeliveryAt: Date.now() + 7 * 86400000 }, 'Pervaiz'), 'rfq');
  a.bidId = f.sql.prepare('SELECT id FROM supplier_bids').get().id;
  a.userId = await f.person('Tariq', 'supervisor'); // the target of the admin probes, so the controls leave the others signed in
  a.qasimId = f.sql.prepare("SELECT id FROM users WHERE name='Qasim'").get().id;
  a.teamThreadId = (await f.call('/erp/chat', undefined, 'Qasim')).data.threads[0].id;
  ok(await f.call('/erp/chat/send', a.chatBody = { id: uuid(), threadId: a.teamThreadId, body: 'Lot 7 looks off-shade' }, 'Qasim'), 'chat');
  // A decided inspection: report accepted (a goods receipt and raw stock), rejection confirmed (a supplier claim).
  const decided = await f.submitted({ acceptedMilli: 50000, rejectedMilli: 50000 });
  a.decidedInspectionId = decided.inspectionId;
  ok(await f.call('/erp/qc/reports/decide', { inspectionId: decided.inspectionId, decision: 'accept', pin: PIN }, 'Saima'), 'report decided');
  ok(await f.call('/erp/qc/rejections/decide', { inspectionId: decided.inspectionId, decision: 'confirm', pin: PIN }, 'Saima'), 'rejection decided');
  a.claimId = f.sql.prepare('SELECT id FROM claims WHERE inspection_id=?').get(decided.inspectionId).id;
  // The accepted report received raw stock; a legacy goods receipt row for it gives /erp/receipts/reverse a target.
  const received = f.sql.prepare("SELECT id,lot_id,grams FROM movements WHERE workspace_id=? AND action='receive' ORDER BY created_at DESC LIMIT 1").get(f.workspaceId);
  a.rawLotId = received.lot_id; a.receiptId = uuid();
  f.sql.prepare('INSERT INTO goods_receipts(id,workspace_id,purchase_order_id,product_id,lot_id,movement_id,quantity_milli,grams,supplier_lot,request_hash,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(a.receiptId, f.workspaceId, decided.orderId, decided.productId, received.lot_id, received.id, received.grams, received.grams, 'MILL-1', a.receiptId, f.adminId, Date.now());
  // Two supervisor reports: one live, one voided (only a voided report can be superseded).
  a.reportBody = { id: uuid(), from: Date.now() - 86400000, to: Date.now(), note: 'Daily stock report', flagged: [] };
  ok(await f.call('/erp/stock/reports', a.reportBody, 'Saima'), 'supervisor report'); a.reportId = a.reportBody.id;
  a.voidedReportId = uuid();
  ok(await f.call('/erp/stock/reports', { id: a.voidedReportId, from: Date.now() - 2 * 86400000, to: Date.now() - 86400000, note: 'Yesterday', flagged: [] }, 'Saima'), 'second report');
  ok(await f.call('/erp/stock/reports/void', { id: uuid(), reportId: a.voidedReportId, reason: 'Wrong period chosen' }, 'Saima'), 'report voided');
  // Stock movements: a finished batch entry and a raw-to-production transfer.
  a.batchMovementId = f.sql.prepare("SELECT id FROM movements WHERE lot_id=? ORDER BY created_at LIMIT 1").get(a.finishedLotId).id;
  const moved = await f.call('/erp/stock/production', { id: uuid(), lotId: a.rawLotId, grams: 1000 }, 'Saima'); ok(moved, 'production transfer');
  a.transferMovementId = moved.data.movementId;
  // A real escalation, raised by the supervisor on a rejected quantity, waiting for an admin.
  const escalated = await f.submitted({ rejectedMilli: 1000 });
  ok(await f.call('/erp/qc/rejections/decide', { inspectionId: escalated.inspectionId, decision: 'escalate', pin: PIN }, 'Saima'), 'escalation');
  a.approvalId = f.sql.prepare("SELECT id FROM approval_requests WHERE object_id=?").get(escalated.inspectionId).id;
  // A roll inspection saved from the phone, linked to the finished batch, with its photos.
  a.finishedBatch = f.sql.prepare('SELECT batch FROM lots WHERE id=?').get(a.finishedLotId).batch;
  a.rollBody = rollRequest({ lot: { id: a.finishedLotId, code: a.finishedBatch } });
  ok(await f.call('/rolls', a.rollBody, 'Qasim'), 'roll saved'); a.rollId = a.rollBody.id;
  a.notificationIds = f.sql.prepare('SELECT id FROM notifications WHERE workspace_id=?').all(f.workspaceId).map(r => r.id);
  // A write-off over the threshold, waiting for factory A's admin. Factory B reuses its id below (money audit 22 Dec, finding 4).
  f.setThreshold('inventory_adjustment', 5000); a.pendingAdjustmentId = uuid();
  const parked = await f.call('/erp/stock/adjustments', { id: a.pendingAdjustmentId, lotId: a.finishedLotId, stage: 'finished', kind: 'write_off', deltaGrams: -6000, reason: 'Water damage in store' }, 'Saima');
  assert.equal(parked.status, 202, parked.text);
  return { f, a };
}

// Factory B: a second workspace with one person in each role, signed in through the same login route.
async function factoryB(f) {
  const workspaceB = uuid();
  f.sql.prepare('INSERT INTO workspaces(id,name,created_at) VALUES(?,?,?)').run(workspaceB, 'Second factory', Date.now());
  for (const [name, role] of Object.entries(ROLES_B)) { const row = await userRow({ workspaceId: workspaceB, name, role, pin: PIN }); f.sql.prepare(row.sql).run(...row.args); }
  const productIdB = uuid();
  f.sql.prepare('INSERT INTO products(id,workspace_id,sku,name,created_at) VALUES(?,?,?,?,?)').run(productIdB, workspaceB, 'SKU-B', 'Factory B cotton', Date.now());
  return { workspaceB, productIdB };
}

// Every row of every table, so a probe that changes anything of factory A is caught, whatever table it touches.
function snapshot(sql) {
  const tables = sql.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all().map(t => t.name);
  return Object.fromEntries(tables.map(t => [t, new Set(sql.prepare(`SELECT * FROM "${t}"`).all().map(r => JSON.stringify(r)))]));
}
function changesOutside(before, after, workspaceB) {
  const problems = [];
  for (const [table, rows] of Object.entries(after)) {
    for (const row of before[table]) if (!rows.has(row)) problems.push(`${table}: changed or removed ${row.slice(0, 160)}`);
    for (const row of rows) if (!before[table].has(row)) {
      const parsed = JSON.parse(row);
      if (parsed.workspace_id === workspaceB) continue;
      // Rows with no workspace column that a signed-in person of factory B legitimately writes.
      if (['sessions', 'chat_members'].includes(table)) continue;
      problems.push(`${table}: added ${row.slice(0, 160)}`);
    }
  }
  return problems;
}


const reason = 'Checking another factory record';
const later = () => Date.now() + 7 * 86400000;
// Each probe is a real request a person of factory B could send, aimed at a record of factory A.
function probes(a) {
  // expect: the statuses that count as refused for this probe (404 unless a same-id record exists: then 409).
  // control: false where factory A's own person would also get 404 (the probe names a record of factory B).
  const P = (as, path, body, { expect = [404], control = true } = {}) => ({ as, path, body, expect, control });
  const reused = { expect: [409] };
  return [
    // Reads by id.
    P('Bea Admin', `/erp/qc/claims/${a.claimId}`), P('Bea Admin', `/erp/qc/photos/${a.photoId}`),
    P('Bea Admin', `/erp/sales/invoices/${a.invoiceId}`), P('Bea Admin', `/erp/sales/invoices/${a.invoiceId}?format=json`),
    P('Bea Admin', `/erp/suppliers/${a.supplierId}`), P('Bea Admin', `/erp/approvals/${a.approvalId}`),
    P('Bea Admin', `/erp/buyer-ratings?buyerId=${a.buyerId}`), P('Bea Admin', `/erp/admin/users/thresholds?userId=${a.userId}`),
    P('Bea Admin', `/erp/chat/messages?thread=${a.teamThreadId}`), P('Bea Admin', `/lots/${a.finishedLotId}/evidence`),
    P('Bea Admin', `/lookup?code=YF:${a.finishedLotId}`),
    // Roll inspections: read by id, a photo, the batch's list; save onto A's batch, reuse A's roll id, correct A's roll.
    P('Bea Admin', `/rolls/${a.rollId}`), P('Bea Admin', `/rolls/${a.rollId}/photos/stop-0`), P('Bea Admin', `/rolls?lot=${a.finishedLotId}`),
    // Sent with no inspector name, which goes with whoever sends it, so every role reaches the factory checks.
    P('Bushra', '/rolls', rollRequest({ lot: { id: a.finishedLotId, code: a.finishedBatch }, inspector: '' })),
    P('Bushra', '/rolls', { ...a.rollBody, roll: { ...a.rollBody.roll, inspector: '' } }, reused),
    P('Bushra', '/rolls', (() => { const at = Date.now(); return rollRequest({ id: `${a.rollId}.${at}`, finishedAt: at, supersedes: a.rollId, inspector: '' }); })()),
    // QC v1.
    P('Bilal', '/erp/qc/lots', { id: uuid(), orderId: a.orderId, shipmentId: a.shipmentId, productId: a.productId, reference: 'LOT-B1', quantityMilli: 1000, arrivedAt: Date.now() - 1000 }),
    P('Bilal', '/erp/qc/lots', { id: a.lotId, orderId: a.orderId, shipmentId: a.shipmentId, productId: a.productId, reference: 'LOT-B2', quantityMilli: 1000, arrivedAt: Date.now() - 1000 }, reused),
    P('Bushra', '/erp/qc/inspections', { id: uuid(), lotId: a.lotId, acceptedMilli: 100, rejectedMilli: 0 }),
    P('Bushra', '/erp/qc/inspections', { id: a.draftInspectionId, lotId: a.draftLotId, acceptedMilli: 400, rejectedMilli: 0 }, reused),
    P('Bushra', '/erp/qc/issues', { id: uuid(), inspectionId: a.draftInspectionId, type: 'Shade variation', severity: 'major', description: 'Dye lot differs from the approved sample' }),
    P('Bushra', '/erp/qc/issues', { id: a.issueId, inspectionId: a.inspectionId, type: 'Shade variation', severity: 'minor', description: 'Dye lot differs from the approved sample' }, reused),
    P('Bushra', '/erp/qc/inspections/submit', { id: a.draftInspectionId }),
    P('Bushra', '/erp/qc/inspections/update', { id: a.draftInspectionId, acceptedMilli: 1, rejectedMilli: 0 }),
    P('Bushra', '/erp/qc/inspections/delete', { id: a.draftInspectionId }),
    P('Bushra', '/erp/qc/issues/update', { id: a.issueId, type: 'Shade variation', severity: 'minor', description: 'Changed by another factory' }),
    P('Bushra', '/erp/qc/issues/delete', { id: a.issueId }),
    P('Babar', '/erp/qc/reports/decide', { inspectionId: a.inspectionId, decision: 'accept', pin: PIN }),
    P('Babar', '/erp/qc/rejections/decide', { inspectionId: a.inspectionId, decision: 'confirm', pin: PIN }),
    P('Bilal', '/erp/qc/lots/cancel', { id: uuid(), lotId: a.lotId, reason }),
    P('Bushra', '/erp/qc/inspections/reopen', { id: uuid(), inspectionId: a.inspectionId, reason }),
    P('Babar', '/erp/qc/reports/undo', { id: uuid(), inspectionId: a.decidedInspectionId, reason }),
    P('Babar', '/erp/qc/rejections/undo', { id: uuid(), inspectionId: a.decidedInspectionId, reason }),
    P('Bushra', '/erp/qc/photos/void', { id: uuid(), photoId: a.photoId, reason }),
    P('Bea Admin', '/erp/qc/claims/decide', { id: a.claimId, outcome: 'claim', reason, pin: PIN }),
    // Stock.
    P('Babar', '/erp/stock/transfers/reverse', { id: uuid(), movementId: a.transferMovementId, reason }),
    P('Babar', '/erp/stock/batches/reverse', { id: uuid(), movementId: a.batchMovementId, reason }),
    P('Babar', '/erp/stock/queries/void', { id: uuid(), queryId: a.stockQueryId, reason }),
    P('Babar', '/erp/stock/reports/void', { id: uuid(), reportId: a.reportId, reason }),
    P('Babar', '/erp/stock/finished', { id: uuid(), productId: a.productId, batch: 'FIN-B', grams: 1000 }),
    P('Babar', '/erp/stock/production', { id: uuid(), lotId: a.rawLotId, grams: 1000 }),
    P('Babar', '/erp/stock/finish', { id: uuid(), lotId: a.rawLotId, grams: 1000 }),
    P('Babar', '/erp/stock/adjustments', { id: uuid(), lotId: a.finishedLotId, stage: 'finished', kind: 'adjustment', deltaGrams: -1000, reason }),
    // Factory A's pending adjustment id on factory B's own batch: refused, never applied (A's row stays pending, B's stock stays).
    P('Babar', '/erp/stock/adjustments', { id: a.pendingAdjustmentId, lotId: a.lotIdB, stage: 'finished', kind: 'write_off', deltaGrams: -1000, reason }, { expect: [409], control: false }),
    P('Benish', '/erp/stock/queries', { id: uuid(), productId: a.productId, question: 'How much is in stock?', quantityMilli: 1000 }),
    P('Benish', '/erp/stock/queries', { id: uuid(), productId: a.productIdB, question: 'How much is in stock?', quantityMilli: 1000, buyerRfqId: a.buyerPoId }, { control: false }),
    P('Babar', '/erp/stock/queries/answer', { id: a.stockQueryId, availableGrams: 1000, answer: 'Plenty' }),
    P('Babar', '/erp/stock/reports', { id: uuid(), from: Date.now() - 86400000, to: Date.now(), note: 'Replacement', flagged: [], supersedes: a.voidedReportId }, { expect: [422] }), // the void is looked up in factory B only, so A's voided report is "not voided"
    // Dispatch.
    P('Basit', '/erp/dispatch', { id: uuid(), orderId: a.salesOrderId, lotId: a.finishedLotId, quantityMilli: 1000, grams: 1000, cartons: 0, cones: 0 }),
    P('Basit', '/erp/dispatch/request', { dispatchId: a.dispatchId }),
    P('Benish', '/erp/dispatch/hold-notices', { dispatchId: a.dispatchId, term: 'payment_overdue', message: 'Please pay first' }),
    P('Benish', '/erp/dispatch/requests/decide', { requestId: a.dispatchRequestId, decision: 'approve', pin: PIN }),
    P('Basit', '/erp/dispatch/hold', { dispatchId: a.dispatchId, reason }),
    P('Basit', '/erp/dispatch/dispatched', { dispatchId: a.dispatchId }),
    P('Basit', '/erp/dispatch/dispatched/reverse', { id: uuid(), dispatchId: a.dispatchId, reason }),
    P('Basit', '/erp/dispatch/delivered', { dispatchId: a.dispatchId, deliveryProof: 'Signed slip' }),
    P('Basit', '/erp/dispatch/stock-issues', { id: uuid(), dispatchId: a.dispatchId, lotId: a.finishedLotId, stage: 'finished', kind: 'shortage', differenceGrams: 100, description: 'Short by a carton' }),
    // Sales.
    P('Benish', '/erp/sales/payments', { id: uuid(), invoiceId: a.invoiceId, amountMinor: 100, receivedAt: Date.now() - 1000 }),
    P('Benish', '/erp/sales/payments/reverse', { id: uuid(), paymentId: a.paymentId, reason }),
    P('Benish', '/erp/sales/invoices/void', { id: uuid(), invoiceId: a.invoiceId, reason }),
    P('Benish', '/erp/sales/credit-notes', { id: uuid(), invoiceId: a.invoiceId, amountMinor: 100, reason }),
    P('Benish', '/erp/sales/quotes/withdraw', { id: uuid(), revisionId: a.revisionId, reason }),
    P('Bea Admin', '/erp/sales/buyers/reopen', { id: uuid(), buyerId: a.buyerId, version: 1, reason }),
    // Replays of factory A's correction request ids (a request id is never shown to another factory, but must not answer for it).
    P('Benish', '/erp/sales/quotes/withdraw', { id: a.withdrawRequestId, revisionId: a.draftRevisionId, reason }),
    P('Bea Admin', '/erp/sales/buyers/reopen', { id: a.reopenRequestId, buyerId: a.rejectedBuyerId, version: 1, reason }),
    P('Benish', '/erp/products/type', { productId: a.productId, productType: 'Yarn' }),
    P('Bea Admin', '/erp/sales/buyers/credit-limit', { id: a.buyerId, amountMinor: 100000, currency: 'PKR' }),
    P('Benish', '/erp/sales/buyers/profile', { id: a.buyerId, version: 1, contactName: 'Changed', phone: '+923001234567', city: 'Lahore', notes: '' }),
    P('Benish', '/erp/sales/buyers/review', { id: a.buyerId, status: 'suspended', version: 1, reason }),
    P('Benish', '/erp/sales/quotes', { id: uuid(), poId: a.draftPoId, priceMinor: 1, specifications: 'Combed cotton', requestedDeliveryAt: later(), paymentTerms: 'Net 30', creditDays: 30, note: '' }),
    P('Benish', '/erp/sales/quotes/send', { id: a.draftRevisionId }),
    P('Benish', '/erp/sales/sales', { id: uuid(), revisionId: a.revisionId }),
    P('Benish', '/erp/sales/invoices/generate', { id: uuid(), buyerId: a.buyerId, productId: a.productId, quantity: 1000, unit: 'kg', rateMinor: 100, currency: 'PKR', paymentTerms: 'Net 30', creditDays: 30, specifications: 'Combed cotton', deliveryAt: later() }),
    P('Benish', '/erp/buyer-ratings', { id: uuid(), buyerId: a.buyerId, payment: 1, communication: 1, reliability: 1, feedback: 'From another factory' }),
    P('Benish', '/erp/buyer-ratings/void', { id: uuid(), ratingId: a.buyerRatingId, reason }),
    // Procurement and tracking.
    P('Bilal', '/erp/suppliers/review', { id: a.supplierId, status: 'suspended', reason, version: 1 }),
    P('Bilal', '/erp/suppliers/profile', { id: a.supplierId, version: 1, contactName: 'Changed', phone: '+923001234567', city: 'Karachi', website: '', categories: ['cotton'] }),
    P('Bilal', '/erp/suppliers/ratings', { id: uuid(), supplierId: a.supplierId, delivery: 1, quality: 1, terms: 1, comment: 'From another factory', orderId: a.orderId }),
    P('Bilal', '/erp/suppliers/ratings/void', { id: uuid(), ratingId: a.supplierRatingId, reason }),
    P('Bilal', '/erp/suppliers/rate', { id: uuid(), supplierId: a.supplierId, rating: 1, feedback: 'From another factory' }),
    P('Bilal', '/erp/rfqs', { id: a.rfqId, title: 'Cotton combed 30/1', categoryId: 'cotton', specifications: 'Ring-spun 30/1, weaving grade', quantityMilli: 100000, unit: 'kg', deliveryLocation: 'Second factory', deadlineAt: Date.now() + 86400000, requestedDeliveryAt: later() }, reused),
    P('Bilal', '/erp/rfqs/publish', { id: a.rfqId }),
    P('Bilal', '/erp/rfqs/close', { id: a.rfqId }),
    P('Bilal', '/erp/rfqs/cancel', { id: a.rfqId, reason }),
    P('Bilal', '/erp/rfqs/reopen', { id: uuid(), rfqId: a.rfqId, reason }),
    P('Bilal', '/erp/bids/reject', { id: a.bidId, version: 1, reason }),
    P('Bilal', '/erp/bids/reject/undo', { id: uuid(), bidId: a.bidId, version: 1, reason }),
    P('Bilal', '/erp/bids/award', { id: a.bidId, version: 1 }),
    P('Bilal', '/erp/orders/cancel', { id: uuid(), orderId: a.orderId, reason }),
    P('Bilal', '/erp/orders/quantity', { id: a.orderId, version: 1, quantityMilli: 1000 }),
    P('Bilal', '/erp/shipments', { id: uuid(), orderId: a.orderId, billOfLading: 'BL-B' }),
    P('Bilal', '/erp/shipments/correct', { id: uuid(), shipmentId: a.shipmentId, billOfLading: 'BL-B2', reason }),
    P('Bilal', '/erp/shipments/track', { id: a.shipmentId }),
    P('Babar', '/erp/receipts/reverse', { id: uuid(), receiptId: a.receiptId, reason }),
    // Approvals, admin, chat, notifications, legacy inventory.
    P('Bea Admin', '/erp/approvals/decide', { id: a.approvalId, decision: 'approve', pin: PIN }),
    P('Bea Admin', '/erp/approvals/undo', { id: a.approvalId, requestId: uuid(), reason }),
    P('Bea Admin', '/erp/admin/users/update', { id: a.userId, active: false }),
    P('Bea Admin', '/erp/admin/users/remove', { userId: a.userId }),
    P('Bea Admin', '/erp/admin/users/restore', { id: uuid(), userId: a.userId, reason }),
    P('Bea Admin', '/erp/admin/users/thresholds', { userId: a.userId, type: 'claim', value: 1, currency: 'PKR' }),
    P('Babar', '/erp/chat/send', { id: uuid(), threadId: a.teamThreadId, body: 'Hello from another factory' }),
    P('Babar', '/erp/chat/read', { threadId: a.teamThreadId }),
    P('Babar', '/erp/chat/direct', { userId: a.qasimId }),
    P('Benish', '/erp/chat/send', { id: uuid(), threadId: 'TEAM_B', body: 'Look at this', ref: { type: 'invoice', id: a.invoiceId } }),
    P('Bea Admin', '/inspections', { id: uuid(), lotId: a.finishedLotId, note: 'Looks fine', result: 'pass' }),
    // Exact replays of factory A's own create requests: an idempotency key from another factory must not return A's record.
    P('Bilal', '/erp/qc/lots', a.lotBody, reused), P('Bushra', '/erp/qc/inspections', a.draftInspectionBody, reused), P('Bushra', '/erp/qc/issues', a.issueBody, reused),
    P('Bilal', '/erp/rfqs', a.rfqBody, reused), P('Benish', '/erp/sales/quotes', a.draftQuoteBody), P('Benish', '/erp/buyer-ratings', a.buyerRatingBody),
    P('Bilal', '/erp/suppliers/ratings', a.supplierRatingBody), P('Benish', '/erp/sales/payments', a.paymentBody), P('Babar', '/erp/stock/reports', a.reportBody, reused),
    P('Bushra', '/erp/chat/send', a.chatBody),
  ];
}

// Factory A's person in the same role as each probing person of factory B.
const COUNTERPART = { 'Bea Admin': 'Fahad', Bilal: 'Pervaiz', Bushra: 'Qasim', Babar: 'Saima', Benish: 'Sana', Basit: 'Danish' };

test('factory B gets 404 for every factory A record id on every staff route, and nothing of A changes', async () => {
  const { f, a } = await factoryA();
  const { workspaceB, productIdB } = await factoryB(f); a.productIdB = productIdB;
  const teamB = (await f.call('/erp/chat', undefined, 'Benish')).data.threads[0].id;
  const finishedB = await f.call('/erp/stock/finished', { id: uuid(), productId: productIdB, batch: 'FIN-B', grams: 20000 }, 'Babar'); ok(finishedB, 'factory B batch');
  a.lotIdB = finishedB.data.lotId;
  const list = probes(a), before = snapshot(f.sql), refused = [];
  for (const p of list) {
    const body = p.body?.threadId === 'TEAM_B' ? { ...p.body, threadId: teamB } : p.body;
    const r = await f.call(p.path, body, p.as);
    assert.ok(p.expect.includes(r.status), `${p.as} ${p.path}: expected ${p.expect}, got ${r.status} ${r.text.slice(0, 200)}`);
    // A refusal carries only its message: no field of A's record.
    assert.deepEqual(Object.keys(r.data ?? {}), ['error'], `${p.path} answers with an error only`);
    refused.push(p);
  }
  // A photo upload onto A's draft inspection, and marking A's notifications read (answers "0 read", changes nothing).
  const photo = await f.upload({ id: uuid(), inspectionId: a.draftInspectionId }, 'Bushra');
  assert.equal(photo.status, 404, photo.text);
  assert.ok(a.notificationIds.length > 0);
  assert.deepEqual((await f.call('/erp/notifications/read', { ids: a.notificationIds }, 'Bea Admin')).data, { read: 0 });
  assert.deepEqual(changesOutside(before, snapshot(f.sql), workspaceB), [], 'no row of factory A was added, changed or removed');
  assert.ok(refused.length >= 100, `${refused.length} probes`);

  // Control: the same requests from factory A's own people reach the records (any answer but 404), so B's 404 comes from
  // the workspace check and not from a malformed probe. They run after B's probes, in order, so some are refused by state.
  for (const p of list.filter(p => p.control)) {
    const body = p.body?.threadId === 'TEAM_B' ? { ...p.body, threadId: a.teamThreadId } : p.body;
    const r = await f.call(p.path, body, COUNTERPART[p.as]);
    assert.notEqual(r.status, 404, `control ${COUNTERPART[p.as]} ${p.path}: ${r.text.slice(0, 200)}`);
    assert.notEqual(r.status, 500, `control ${COUNTERPART[p.as]} ${p.path}: ${r.text.slice(0, 200)}`);
  }
});

// Every id of factory A, from every table that has a workspace_id, plus the bids that hang off its RFQs.
function idsOf(sql, workspaceId) {
  const ids = new Set();
  for (const { name } of sql.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()) {
    const columns = sql.prepare(`PRAGMA table_info("${name}")`).all().map(c => c.name);
    if (!columns.includes('workspace_id') || !columns.includes('id')) continue;
    for (const row of sql.prepare(`SELECT id FROM "${name}" WHERE workspace_id=?`).all(workspaceId)) if (typeof row.id === 'string' && row.id.length >= 8) ids.add(row.id);
  }
  for (const row of sql.prepare('SELECT b.id FROM supplier_bids b JOIN procurement_rfqs r ON r.id=b.rfq_id WHERE r.workspace_id=?').all(workspaceId)) ids.add(row.id);
  ids.delete(workspaceId);
  return ids;
}

test('factory B lists, dashboards and exports show no record of factory A', async () => {
  const { f, a } = await factoryA();
  await factoryB(f);
  const ids = [...idsOf(f.sql, f.workspaceId), f.workspaceId];
  assert.ok(ids.length > 100, `${ids.length} ids of factory A`);
  const today = Date.now(), week = today - 7 * 86400000;
  const reads = [
    ['Bea Admin', ['/workspace', '/movements', '/export', '/erp/qc/lots', '/erp/qc/inspections', '/erp/qc/reports', '/erp/qc/rejections', '/erp/qc/claims',
      '/erp/stock', '/erp/stock/queries', '/erp/stock/attention', `/erp/stock/reports/draft?from=${week}&to=${today}`, `/erp/stock/reports?from=${week}&to=${today}`, `/erp/stock/history?from=${week}&to=${today}`,
      '/erp/dispatch', '/erp/dispatch/stock-issues', '/erp/sales', '/erp/sales/buyers/summary', '/erp/sales/settings', '/erp/suppliers', '/erp/procurement', '/erp/orders/pending-approvals',
      '/erp/shipments', `/erp/shipments?orderId=${a.orderId}`, '/erp/tracking/settings', '/erp/inbound', '/erp/approvals', '/erp/approvals?status=approved', '/erp/admin/users', '/erp/admin/users?removed=1',
      '/erp/admin/audit', ...['all', 'sign-in', 'locks', 'approvals', 'pins'].map(kind => `/erp/admin/security?kind=${kind}&limit=100`), '/erp/admin/settings', '/erp/admin/thresholds', '/erp/analytics/summary', '/erp/analytics/purchase', '/erp/analytics/sales', '/erp/analytics/admin',
      '/erp/notifications', '/erp/chat', '/erp/chat/unread', '/erp/buyer-ratings/summary', '/rolls', `/rolls?from=0&to=${today + 86400000}`,
      ...['invoice', 'shipment', 'sale', 'buyer', 'inspection', 'lot'].map(type => `/erp/chat/share-options?type=${type}`)]],
    ...Object.entries(ROLES_B).filter(([, role]) => role !== 'admin').map(([name]) => [name, ['/workspace', '/erp/notifications', '/erp/chat', '/rolls']]),
    ['Benish', ['/erp/analytics/summary', '/erp/sales', '/erp/dispatch']], ['Bilal', ['/erp/suppliers', '/erp/procurement', '/erp/shipments']], ['Babar', ['/erp/stock', '/erp/qc/reports']],
  ];
  for (const [as, paths] of reads) for (const path of paths) {
    const r = await f.call(path, undefined, as);
    assert.equal(r.status, 200, `${as} ${path}: ${r.text.slice(0, 200)}`);
    for (const id of ids) assert.ok(!r.text.includes(id), `${as} ${path} shows factory A's ${id}`);
  }
});

// A signed-in portal session for a buyer or supplier, written straight to the session tables as tests/buyer-delivery.test.mjs does.
function portalSession(f, kind, ownerId) {
  const userId = uuid(), token = createHash('sha256').update(uuid()).digest('hex'), now = Date.now();
  const [users, sessions, owner, cookie, base] = kind === 'buyer'
    ? ['buyer_users', 'buyer_sessions', 'buyer_id', 'yf_buyer_session', '/api/buyer/'] : ['supplier_users', 'supplier_sessions', 'supplier_id', 'yf_supplier_session', '/api/portal/'];
  f.sql.prepare(`INSERT INTO ${users}(id,${owner},email,name,password_hash,password_salt,created_at) VALUES(?,?,?,'Portal Contact','unused','unused',?)`).run(userId, ownerId, `${userId}@portal.test`, now);
  f.sql.prepare(`INSERT INTO ${sessions}(token_hash,user_id,created_at,expires_at) VALUES(?,?,?,?)`).run(createHash('sha256').update(token).digest('hex'), userId, now, now + 3600000);
  return async (path, body) => {
    const r = await inventoryApi(new Request('https://yarnflow.test' + base + path, { method: body ? 'POST' : 'GET', headers: { Cookie: `${cookie}=${token}`, Origin: 'https://yarnflow.test', 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }), f.env);
    const text = await r.text();
    return { status: r.status, text, data: r.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null };
  };
}

test('portals: another buyer or supplier, in the same factory or another, reaches none of their records', async () => {
  const { f, a } = await factoryA();
  const { workspaceB } = await factoryB(f), now = Date.now();
  // Buyer 1 is factory A's buyer with the quote, sale and invoice. Buyer 2 is another approved buyer of A; buyer B belongs to factory B.
  const buyer2 = await f.insertBuyer({ status: 'active' }), buyerB = uuid();
  f.sql.prepare("INSERT INTO buyers(id,workspace_id,name,contact_name,email,phone,city,notes,status,version,created_by,created_at,updated_at) VALUES(?,?,'Buyer of B','Contact','b@b.test','+923001234567','Lahore','','active',1,'test',?,?)").run(buyerB, workspaceB, now, now);
  const buyer1Ids = [a.buyerId, a.buyerPoId, a.revisionId, a.salesOrderId, a.invoiceId, a.paymentId, a.draftPoId];
  const own = await portalSession(f, 'buyer', a.buyerId)('workspace');
  assert.ok(own.text.includes(a.invoiceId) && own.text.includes(a.revisionId), 'control: buyer 1 sees their own invoice and quote');
  for (const call of [portalSession(f, 'buyer', buyer2), portalSession(f, 'buyer', buyerB)]) {
    const state = await call('workspace');
    assert.equal(state.status, 200);
    for (const id of buyer1Ids) assert.ok(!state.text.includes(id), `another buyer's workspace shows ${id}`);
    for (const path of [`invoices/${a.invoiceId}`, `invoices/${a.invoiceId}?format=json`]) assert.equal((await call(path)).status, 404, path);
    const approve = await call('approve', { revisionId: a.revisionId, version: 1 });
    assert.equal(approve.status, 404);
    const reused = await call('pos', { id: a.buyerPoId, reference: 'PO-OTHER', specifications: 'Combed cotton single jersey, 180 GSM', quantityMilli: 100000, unit: 'kg', requestedDeliveryAt: now + 21 * 86400000, paymentTerms: 'Net 30' });
    assert.equal(reused.status, 409, 'a PO id of another buyer is refused, not replayed');
    assert.deepEqual(Object.keys(reused.data), ['error']);
  }
  // Supplier 1 holds factory A's RFQ, bid and purchase order. Supplier 2 is another approved supplier of A; supplier B belongs to factory B.
  const supplier2 = await f.insertSupplier({ status: 'approved' }), supplierB = uuid();
  f.sql.prepare("INSERT INTO suppliers(id,workspace_id,name,contact_name,email,phone,city,website,source_url,status,created_by,created_at,updated_at) VALUES(?,?,'Mill of B','Contact','m@b.test','+923001234567','Karachi','','','approved','test',?,?)").run(supplierB, workspaceB, now, now);
  const rfqOfOrder = f.sql.prepare('SELECT rfq_id FROM supplier_purchase_orders WHERE id=?').get(a.orderId).rfq_id;
  const supplier1 = portalSession(f, 'supplier', a.supplierId);
  const dispatched = await supplier1('dispatches', { id: uuid(), orderId: a.orderId, billOfLading: 'BL-S1', carrier: 'Carrier', containers: ['MSCU1234567'], quantityMilli: 1000, dispatchedAt: now - 1000, note: '' });
  assert.ok(dispatched.status < 300, dispatched.text);
  const supplier1Ids = [a.orderId, a.bidId, rfqOfOrder, dispatched.data.shipment.id];
  const mine = await supplier1('workspace');
  assert.ok(supplier1Ids.every(id => mine.text.includes(id)), 'control: supplier 1 sees their own RFQ, bid, order and dispatch');
  for (const call of [portalSession(f, 'supplier', supplier2), portalSession(f, 'supplier', supplierB)]) {
    const state = await call('workspace');
    assert.equal(state.status, 200);
    for (const id of supplier1Ids) assert.ok(!state.text.includes(id), `another supplier's workspace shows ${id}`);
    const bid = await call('bids', { id: uuid(), rfqId: rfqOfOrder, version: 0, quantityMilli: 100000, priceMinor: 1, currency: 'PKR', paymentTerms: 'Net 30', deliveryAt: now + 7 * 86400000, validUntil: now + 3 * 86400000, note: '' });
    assert.equal(bid.status, 404, 'an RFQ sent to another supplier');
    const dispatch = await call('dispatches', { id: uuid(), orderId: a.orderId, billOfLading: 'BL-X', carrier: 'Carrier', containers: ['MSCU7654321'], quantityMilli: 1000, dispatchedAt: now - 1000, note: '' });
    assert.equal(dispatch.status, 404, "another supplier's purchase order");
    const replay = await call('dispatches', { id: dispatched.data.shipment.id, orderId: a.orderId, billOfLading: 'BL-S1', carrier: 'Carrier', containers: ['MSCU1234567'], quantityMilli: 1000, dispatchedAt: now - 1000, note: '' });
    assert.equal(replay.status, 404, "replaying supplier 1's dispatch id");
  }
  // The token-based integration API and self-registration have no session to scope by, so with two factories they refuse.
  f.env.SUPPLIER_PORTAL_TOKEN = 's'.repeat(40);
  const integration = await inventoryApi(new Request('https://yarnflow.test/api/integration/v1/suppliers/' + a.supplierId, { headers: { Authorization: `Bearer ${'s'.repeat(40)}` } }), f.env);
  assert.equal(integration.status, 503);
  for (const kind of ['buyer', 'portal']) assert.equal((await f.call(`/${kind}/config`, undefined, null)).data.registrationAvailable, false);
});

test('the buyer portal shows sent and approved quotes only, never a draft revision (IDOR audit fix)', async () => {
  const { f, a } = await factoryA();
  const buyer = portalSession(f, 'buyer', a.buyerId), state = await buyer('workspace');
  assert.equal(state.status, 200);
  assert.ok(state.data.revisions.some(r => r.id === a.revisionId), 'the approved quote is shown');
  assert.ok(!state.text.includes(a.draftRevisionId), 'the draft revision id is not shown');
  assert.ok(!state.text.includes('777777') && !state.text.includes('Internal draft'), "the draft's rate and note are not shown");
  assert.deepEqual([...new Set(state.data.revisions.map(r => r.status))].sort(), ['approved']);
  // The draft was sent once and withdrawn in the fixture, and stays hidden; once sent again it is the buyer's to see.
  assert.equal((await f.call('/erp/sales/quotes/send', { id: a.draftRevisionId }, 'Sana')).status, 200);
  assert.ok((await buyer('workspace')).data.revisions.some(r => r.id === a.draftRevisionId && r.status === 'sent'));
});

// Who may call each write route that takes a record id (admins pass every role check, with an intervention reason where
// the route asks for one). Run as factory B against factory A's ids: 403 means the role check refused, 404 (or the
// probe's expected refusal) means the role check passed and the workspace check refused. Nothing changes either way.
const OWNERS = {
  purchase_manager: ['/erp/qc/lots', '/erp/qc/lots/cancel', '/erp/suppliers/review', '/erp/suppliers/profile', '/erp/suppliers/ratings', '/erp/suppliers/ratings/void', '/erp/suppliers/rate',
    '/erp/rfqs', '/erp/rfqs/publish', '/erp/rfqs/close', '/erp/rfqs/cancel', '/erp/rfqs/reopen', '/erp/bids/reject', '/erp/bids/reject/undo', '/erp/bids/award', '/erp/orders/cancel',
    '/erp/orders/quantity', '/erp/shipments', '/erp/shipments/correct', '/erp/shipments/track'],
  quality_inspector: ['/erp/qc/inspections', '/erp/qc/issues', '/erp/qc/inspections/submit', '/erp/qc/inspections/update', '/erp/qc/inspections/delete', '/erp/qc/issues/update',
    '/erp/qc/issues/delete', '/erp/qc/inspections/reopen', '/erp/qc/photos/void', '/rolls'],
  supervisor: ['/erp/qc/reports/decide', '/erp/qc/rejections/decide', '/erp/qc/reports/undo', '/erp/qc/rejections/undo', '/erp/stock/transfers/reverse', '/erp/stock/batches/reverse',
    '/erp/stock/queries/void', '/erp/stock/reports/void', '/erp/stock/finished', '/erp/stock/production', '/erp/stock/finish', '/erp/stock/adjustments', '/erp/stock/queries/answer',
    '/erp/stock/reports', '/erp/receipts/reverse', '/erp/products/type', '/rolls'],
  sales_manager: ['/erp/stock/queries', '/erp/dispatch/hold-notices', '/erp/dispatch/requests/decide', '/erp/sales/payments', '/erp/sales/payments/reverse', '/erp/sales/invoices/void',
    '/erp/sales/credit-notes', '/erp/sales/quotes/withdraw', '/erp/products/type', '/erp/sales/buyers/profile', '/erp/sales/buyers/review', '/erp/sales/quotes', '/erp/sales/quotes/send',
    '/erp/sales/sales', '/erp/sales/invoices/generate', '/erp/buyer-ratings', '/erp/buyer-ratings/void'],
  dispatch: ['/erp/dispatch', '/erp/dispatch/request', '/erp/dispatch/hold', '/erp/dispatch/dispatched', '/erp/dispatch/dispatched/reverse', '/erp/dispatch/delivered', '/erp/dispatch/stock-issues'],
};
const EVERY_ROLE = ['/erp/chat/send', '/erp/chat/read', '/erp/chat/direct'];
const ADMIN_ONLY = ['/erp/qc/claims/decide', '/erp/sales/buyers/reopen', '/erp/sales/buyers/credit-limit', '/erp/approvals/decide', '/erp/approvals/undo',
  '/erp/admin/users/update', '/erp/admin/users/remove', '/erp/admin/users/restore', '/erp/admin/users/thresholds', '/inspections'];

test('RBAC: every write route that takes a record id admits its owning role only', async () => {
  const { f, a } = await factoryA();
  const { workspaceB, productIdB } = await factoryB(f); a.productIdB = productIdB;
  const teamB = (await f.call('/erp/chat', undefined, 'Benish')).data.threads[0].id;
  a.lotIdB = (await f.call('/erp/stock/finished', { id: uuid(), productId: productIdB, batch: 'FIN-B', grams: 20000 }, 'Babar')).data.lotId;
  const before = snapshot(f.sql), covered = new Set();
  // Sharing a record into chat has its own per-type role rule (tests/chat.test.mjs), so that probe is left out here.
  for (const p of probes(a).filter(p => p.body && !p.body.ref)) {
    const body = p.body.threadId === 'TEAM_B' ? { ...p.body, threadId: teamB } : p.body;
    const owners = EVERY_ROLE.includes(p.path) ? Object.values(ROLES_B) : Object.entries(OWNERS).filter(([, paths]) => paths.includes(p.path)).map(([role]) => role);
    assert.ok(owners.length || ADMIN_ONLY.includes(p.path), `${p.path} has a declared owner`);
    covered.add(p.path);
    for (const [name, role] of Object.entries(ROLES_B)) {
      if (role === 'admin') continue;
      const r = await f.call(p.path, body, name);
      if (owners.includes(role)) assert.ok(p.expect.includes(r.status), `${role} ${p.path}: ${r.status} ${r.text.slice(0, 160)}`);
      else assert.equal(r.status, 403, `${role} must not call ${p.path}: ${r.text.slice(0, 160)}`);
    }
  }
  for (const path of [...Object.values(OWNERS).flat(), ...EVERY_ROLE, ...ADMIN_ONLY]) assert.ok(covered.has(path), `${path} is probed`);
  assert.deepEqual(changesOutside(before, snapshot(f.sql), workspaceB), []);
});
