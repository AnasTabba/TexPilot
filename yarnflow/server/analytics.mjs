/** Read-only analytics for admin, sales and purchasing. Every money SUM carries the source record's immutable currency;
 * counts may combine, money never does. The period arguments follow server/stock.mjs's validation. */
import { all, one, fail, json, integer, viewer } from './erp-utils.mjs';
import { supplierPerformance } from './procurement.mjs';
import { settingsOf } from './governance.mjs';
import { cancellationsReady, liveDispatch } from './dispatch-cancel.mjs';

export const reportingPeriod = (params, now = Date.now()) => {
  // Missing bounds mean all records through now, never an accidental [0, 0] epoch window.
  const bound = (name, fallback) => {
    const value = params.get(name);
    if (value === null) return fallback;
    if (!value.trim()) fail(422, 'Choose a valid reporting period.');
    return Number(value);
  };
  const from = bound('from', 0), to = bound('to', now);
  integer(from, 'From', 0, 8_640_000_000_000_000); integer(to, 'To', 0, 8_640_000_000_000_000);
  if (to < from) fail(422, 'The period must end after it starts.');
  return [from, to];
};

// Net invoiced money is the immutable total minus its credit notes; payments do not reduce revenue.
const NET = 'total_minor - credited_minor';
// The RFCQ status the lists show; a changed factory currency never rewrites the frozen terms a PO quotes in.
const RFQ_STATUS = "CASE WHEN cancelled_at IS NOT NULL THEN 'cancelled' WHEN status='open' AND deadline_at<=? THEN 'closed' ELSE status END";
// Final dispositions of settled lots only (server/procurement.mjs supplierPerformance): accepted reports and deviation
// acceptances count as accepted, confirmed rejections as rejected; returned or re-inspect quantities stay out entirely.
const QC_DISPOSITION = `COALESCE(SUM(CASE WHEN i.report_status='accepted' THEN i.accepted_milli END),0)
  +COALESCE(SUM(CASE WHEN i.rejection_status='dismissed' AND i.dismiss_outcome='accept_with_deviation' THEN i.rejected_milli END),0)`;
const REJECTED_MILLI = "COALESCE(SUM(CASE WHEN i.rejection_status='confirmed' THEN i.rejected_milli END),0)";
// Periods are Asia/Karachi calendar months (UTC+5, +18000000 ms) wherever a call-range row is placed.
const KARACHI_MONTH = "strftime('%Y-%m', (issued_at + 18000000) / 1000, 'unixepoch')";
// Installments follow sales.mjs paymentStatus() branch order: paid money wins, then a past-due balance, then partial.
const OVERDUE = 'due_at IS NOT NULL AND ? > due_at';
const OWED = 'total_minor - credited_minor - paid_minor > 0';
const PAID = 'total_minor - credited_minor - paid_minor <= 0';
const DISPATCH_STATUSES = ['pending_approval', 'approved', 'on_hold', 'dispatched', 'delivered'];

/** All Home/Analytics money comes from the live invoice ledger, net of credits and payment reversals.
 * The issue date selects invoices; their balances are current, not an historical as-of reconstruction. */
export async function invoiceMetrics(db, workspaceId, range, now) {
  return all(db, `SELECT currency, COUNT(*) AS invoiceCount, SUM(${NET}) AS invoicedMinor,
    SUM(paid_minor) AS collectedMinor,
    SUM(MAX(0, ${NET} - paid_minor)) AS outstandingMinor,
    SUM(CASE WHEN ${OWED} AND ${OVERDUE} THEN ${NET} - paid_minor ELSE 0 END) AS overdueMinor
    FROM invoice_balances WHERE workspace_id=? AND issued_at BETWEEN ? AND ? GROUP BY currency ORDER BY currency`, now, workspaceId, ...range);
}

/** An order is a PO row, at any lifecycle status. Cancelled values stay out of spend, as before. */
export async function purchaseOrderMetrics(db, workspaceId, range) {
  const byStatus = await all(db, `SELECT status, COUNT(*) AS count FROM supplier_purchase_orders
    WHERE workspace_id=? AND created_at BETWEEN ? AND ? GROUP BY status ORDER BY status`, workspaceId, ...range);
  const totalsByCurrency = await all(db, `SELECT json_extract(terms_snapshot,'$.currency') AS currency, SUM(total_minor) AS poTotalMinor
    FROM supplier_purchase_orders WHERE workspace_id=? AND status!='cancelled' AND created_at BETWEEN ? AND ? GROUP BY currency ORDER BY currency`, workspaceId, ...range);
  return { total: byStatus.reduce((sum, row) => sum + row.count, 0), byStatus, totalsByCurrency };
}

/** Actions retain the existing definition: staff audit events, not stock quantities or duplicated movement rows. */
export async function peopleMetrics(db, workspaceId, range) {
  return all(db, `SELECT u.name, u.portal_role AS role, (SELECT COUNT(*) FROM erp_audit_events e WHERE e.actor_id=u.id
    AND e.workspace_id=u.workspace_id AND e.actor_type='staff' AND e.created_at BETWEEN ? AND ?) AS actions
    FROM users u WHERE u.workspace_id=? AND u.portal_role IS NOT NULL AND u.removed_at IS NULL ORDER BY actions DESC, u.name`, ...range, workspaceId);
}

/** The sales funnel the sales manager and the admin both read. */
export async function salesBlock(db, workspaceId, [from, to], now) {
  // One row per distinct invoice-product pair: repeated lines of one product count the invoice once; a multi-product invoice attributes the same net under each named product.
  const [totalsByCurrency, byPeriod, byBuyer, byProductRows, settled] = await Promise.all([
    invoiceMetrics(db, workspaceId, [from, to], now),
    all(db, `SELECT ${KARACHI_MONTH} AS period, currency, SUM(${NET}) AS totalMinor FROM invoice_balances
      WHERE workspace_id=? AND issued_at BETWEEN ? AND ? GROUP BY period, currency ORDER BY period, currency`, workspaceId, from, to),
    all(db, `SELECT b.name AS buyer, v.currency, SUM(${NET}) AS totalMinor FROM invoice_balances v
      JOIN buyers b ON b.id=v.buyer_id WHERE v.workspace_id=? AND v.issued_at BETWEEN ? AND ? GROUP BY v.buyer_id, v.currency ORDER BY b.name, v.currency`, workspaceId, from, to),
    all(db, `SELECT p.name AS product, v.currency, SUM(${NET}) AS totalMinor FROM (SELECT DISTINCT sales_order_id, product_id FROM sales_order_lines) l
      JOIN sales_orders o ON o.id=l.sales_order_id JOIN invoice_balances v ON v.sales_order_id=o.id LEFT JOIN products p ON p.id=l.product_id
      WHERE v.workspace_id=? AND v.issued_at BETWEEN ? AND ? GROUP BY p.name, v.currency ORDER BY p.name IS NULL, p.name, v.currency`, workspaceId, from, to),
    one(db, `SELECT COALESCE(SUM(${PAID}),0) AS paid, COALESCE(SUM(${OWED} AND ${OVERDUE}),0) AS overdue,
      COALESCE(SUM(${OWED} AND NOT (${OVERDUE}) AND paid_minor>0),0) AS partial, COUNT(*) AS total
      FROM invoice_balances WHERE workspace_id=? AND issued_at BETWEEN ? AND ?`, now, now, workspaceId, from, to),
  ]);
  const paymentStatus = { unpaid: settled.total - settled.paid - settled.overdue - settled.partial, partially_paid: settled.partial, paid: settled.paid, overdue: settled.overdue };
  return { byPeriod, byBuyer, byProduct: byProductRows.map(row => ({ ...row, product: row.product ?? null })), paymentStatus, totalsByCurrency,
    overdueByCurrency: totalsByCurrency.filter(row => row.overdueMinor > 0).map(({ currency, overdueMinor }) => ({ currency, overdueMinor })) };
}

/** Outstanding money per currency, with the overdue share of the same currency merged in (zero when none is past due). */
function paymentsBlock(totals) {
  return { byCurrency: totals.filter(row => row.outstandingMinor > 0).map(({ currency, outstandingMinor, overdueMinor }) => ({ currency, outstandingMinor, overdueMinor })) };
}

const rfqStatusCounts = async (db, workspaceId, [from, to], now) => {
  const counts = { draft: 0, open: 0, closed: 0, awarded: 0, cancelled: 0 };
  for (const row of await all(db, `SELECT ${RFQ_STATUS} AS status, COUNT(*) AS n FROM procurement_rfqs
    WHERE workspace_id=? AND created_at BETWEEN ? AND ? GROUP BY status`, now, workspaceId, from, to)) counts[row.status] = row.n;
  return counts;
};

const qualityBlock = async (db, workspaceId, [from, to]) => {
  const decide = await one(db, `SELECT ${QC_DISPOSITION} AS accepted, ${REJECTED_MILLI} AS rejected
    FROM qc_inspections i JOIN qc_lots l ON l.id=i.lot_id
    WHERE i.workspace_id=? AND l.status='settled' AND i.status='submitted' AND i.decided_at BETWEEN ? AND ?`, workspaceId, from, to);
  const inspected = decide.accepted + decide.rejected;
  const claims = { return: 0, replacement: 0, claim: 0 };
  for (const row of await all(db, "SELECT outcome, COUNT(*) AS n FROM claims WHERE workspace_id=? AND status='decided' AND decided_at BETWEEN ? AND ? GROUP BY outcome", workspaceId, from, to)) claims[row.outcome] = row.n;
  return { inspectedMilli: inspected, acceptedMilli: decide.accepted, rejectedMilli: decide.rejected, passRate: inspected ? decide.accepted / inspected : null, claims,
    // The decided money is the frozen PO amount unless the decision adjusted it with a reason.
    totalsByCurrency: await all(db, `SELECT json_extract(p.terms_snapshot,'$.currency') AS currency, SUM(COALESCE(c.adjusted_minor, c.calculated_minor)) AS claimMinor
      FROM claims c JOIN supplier_purchase_orders p ON p.id=c.purchase_order_id WHERE c.workspace_id=? AND c.status='decided' AND c.decided_at BETWEEN ? AND ? GROUP BY currency ORDER BY currency`, workspaceId, from, to) };
};

/** Warehouse depths read current state, not the period; legacy cops/WIP balances stay visible beside raw and finished. */
const inventoryBlock = async (db, workspaceId, [from, to]) => {
  const stages = await all(db, 'SELECT b.stage, SUM(b.grams) AS grams FROM balances b JOIN lots l ON l.id=b.lot_id WHERE l.workspace_id=? GROUP BY b.stage', workspaceId);
  const applied = await one(db, `SELECT COUNT(*) AS adjustments, COALESCE(SUM(delta_grams),0) AS adjusted FROM inventory_adjustments
    WHERE workspace_id=? AND status='applied' AND created_at BETWEEN ? AND ?`, workspaceId, from, to);
  return { rawGrams: stages.find(row => row.stage === 'raw')?.grams ?? 0, copsGrams: stages.find(row => row.stage === 'cops')?.grams ?? 0,
    wipGrams: stages.find(row => row.stage === 'wip')?.grams ?? 0, finishedGrams: stages.find(row => row.stage === 'finished')?.grams ?? 0,
    adjustments: applied.adjustments, adjustedGrams: applied.adjusted };
};

const dispatchBlock = async (db, workspaceId, range) => {
  const counts = Object.fromEntries(DISPATCH_STATUSES.map(status => [status, 0]));
  // A cancelled dispatch (migration 0036) waits on nobody and never moved stock, so it is not counted.
  const live = liveDispatch('dispatches', await cancellationsReady(db));
  for (const row of await all(db, `SELECT status, COUNT(*) AS n FROM dispatches WHERE workspace_id=? AND created_at BETWEEN ? AND ?${live} GROUP BY status`, workspaceId, ...range)) {
    counts[row.status] = row.n;
  }
  return counts;
};

export async function analyticsApi(request, env, member, path) {
  if (request.method !== 'GET') fail(405, 'Method not allowed.');
  const db = env.DB, workspaceId = member.workspace_id, now = Date.now(), range = reportingPeriod(new URL(request.url).searchParams, now);
  const period = { from: range[0], to: range[1], allTime: range[0] === 0, timeZone: 'Asia/Karachi', balanceBasis: 'current_balance_of_invoices_issued_in_period' };
  if (path === '/api/erp/analytics/summary') {
    viewer(member, 'sales_manager');
    return json({ period, currency: (await settingsOf(db, workspaceId)).currency, byCurrency: await invoiceMetrics(db, workspaceId, range, now) });
  }
  if (path === '/api/erp/analytics/sales') { viewer(member, 'sales_manager'); return json({ period, ...await salesBlock(db, workspaceId, range, now) }); }
  if (path === '/api/erp/analytics/purchase') {
    viewer(member, 'purchase_manager');
    const statusCounts = await rfqStatusCounts(db, workspaceId, range, now);
    // Draft and cancelled RFQs never took bids in earnest, so they stay out of the bid average.
    const bids = (await one(db, "SELECT COUNT(*) AS n FROM supplier_bids b JOIN procurement_rfqs r ON r.id=b.rfq_id WHERE r.workspace_id=? AND r.created_at BETWEEN ? AND ? AND r.status!='draft' AND r.cancelled_at IS NULL", workspaceId, ...range)).n;
    const suppliers = (await all(db, `SELECT id, name FROM suppliers WHERE workspace_id=?
      AND status IN ('pending','approved','rejected','suspended') ORDER BY name COLLATE NOCASE LIMIT 500`, workspaceId));
    const rfqs = Object.values(statusCounts).reduce((sum, count) => sum + count, 0) - statusCounts.draft - statusCounts.cancelled;
    return json({ period, orders: await purchaseOrderMetrics(db, workspaceId, range),
      suppliers: await Promise.all(suppliers.map(async supplier => ({ ...supplier, ...await supplierPerformance(db, supplier.id) }))),
      bidding: { rfqs, bids,
        averageBidsPerRfq: rfqs ? Math.round(bids / rfqs * 100) / 100 : null,
        awarded: statusCounts.awarded, cancelled: statusCounts.cancelled } });
  }
  if (path === '/api/erp/analytics/admin') {
    viewer(member);
    const [statusCounts, orders, sales, quality, inventory, dispatch, users, settings] = await Promise.all([
      rfqStatusCounts(db, workspaceId, range, now), purchaseOrderMetrics(db, workspaceId, range), salesBlock(db, workspaceId, range, now),
      qualityBlock(db, workspaceId, range), inventoryBlock(db, workspaceId, range), dispatchBlock(db, workspaceId, range),
      peopleMetrics(db, workspaceId, range), settingsOf(db, workspaceId),
    ]);
    return json({
      period, currency: settings.currency,
      purchasing: { rfqs: statusCounts, awards: statusCounts.awarded, orders: orders.total, orderStatuses: orders.byStatus,
        // PO money groups by the frozen terms currency, never the currently configured factory currency.
        totalsByCurrency: orders.totalsByCurrency },
      quality,
      inventory,
      sales,
      payments: paymentsBlock(sales.totalsByCurrency),
      dispatch,
      users,
    });
  }
  fail(404, 'Analytics route not found.');
}
