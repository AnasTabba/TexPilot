import { all, one, query, json, fail, keys, recordId, role, viewer } from './erp-utils.mjs';
import { settingsOf } from './governance.mjs';
import { ROLES } from './auth.mjs';
import { cancellationsReady, liveDispatch } from './dispatch-cancel.mjs';

export const EVENTS = ['shipment.stage_changed','supplier.pending','buyer.pending','buyer_rfq.received','quotation.accepted','bid.received','bidding.closed','award.pending_approval','lot.ready','inspection.submitted','inspection.decided','approval.pending','approval.decided','claim.created','claim.decided','stock_query.created','stock_issue.raised','payment.due_soon','payment.due_today','payment.overdue','dispatch.approval_requested','dispatch.approved','dispatch.delivered','dispatch.held','dispatch.hold_notice','dispatch.cancelled','reminder','shipment.dispatched','po.created','stock.received','stock.adjusted','stock.to_production','stock.finished','stock.ready_for_production','qc.report_waiting','user.added','user.removed','user.locked','supplier.rated'];
// SQL generates a different UUID for every recipient of an INSERT SELECT.
const UUID = "lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))";
const COLUMNS = 'id,workspace_id,user_id,role,event,object_type,object_id,label,status,created_by,created_at,updated_at,read_at,since';
// exceptUserId: the person who made the change never gets a notice about their own action.
function notice(db, workspaceId, field, recipient, event, objectType, objectId, label, exceptUserId = null) {
  const now = Date.now();
  return query(db, `INSERT INTO notifications(${COLUMNS})
    SELECT ${UUID},workspace_id,id,portal_role,?,?,?,?,'unread','system:notifications',?,?,NULL,NULL
    FROM users WHERE workspace_id=? AND ${field}=? AND status='active' AND deactivated_at IS NULL${exceptUserId ? ' AND id<>?' : ''}`,
    event, objectType, objectId, label, now, now, workspaceId, recipient, ...(exceptUserId ? [exceptUserId] : []));
}
export const notifyRole = (db, workspaceId, role, event, objectType, objectId, label = '', exceptUserId = null) => notice(db, workspaceId, 'portal_role', role, event, objectType, objectId, label, exceptUserId);
export const notifyUser = (db, workspaceId, userId, event, objectType, objectId, label = '') => notice(db, workspaceId, 'id', userId, event, objectType, objectId, label);

export async function notificationsApi(request, env, member, path, data) {
  const db = env.DB, base = '/api/erp/notifications';
  if (request.method === 'GET') {
    viewer(member, ...ROLES);
    if (path === base) {
      const rows = await all(db, 'SELECT id,event,object_type,object_id,label,status,created_at,since FROM notifications WHERE workspace_id=? AND user_id=? ORDER BY created_at DESC,id DESC LIMIT 100', member.workspace_id, member.user_id);
      const notifications = await withHandled(db, member.workspace_id, rows);
      const { unread } = await one(db, "SELECT COUNT(*) AS unread FROM notifications WHERE workspace_id=? AND user_id=? AND status='unread'", member.workspace_id, member.user_id);
      return json({ notifications, unread });
    }
  } else {
    role(member, data, ...ROLES);
    if (request.method === 'POST' && path === base + '/read') {
      keys(data, ['ids','all','interventionReason']);
      if (data.all !== undefined ? data.all !== true || data.ids !== undefined : !Array.isArray(data.ids)) fail(422, 'Choose notification IDs or all.');
      const ids = data.all ? [] : [...new Set(data.ids.map(recordId))];
      if (ids.length > 100) fail(422, 'Choose at most 100 notification IDs.');
      if (!data.all && !ids.length) return json({ read: 0 });
      const now = Date.now();
      const result = await query(db, `UPDATE notifications SET status='read',read_at=?,updated_at=? WHERE workspace_id=? AND user_id=? AND status='unread'${data.all ? '' : ` AND id IN (${ids.map(() => '?').join(',')})`}`, now, now, member.workspace_id, member.user_id, ...ids).run();
      return json({ read: result.meta.changes });
    }
  }
  fail(404, 'Notification route not found.');
}

function dispatchApprovalSql(ready) {
  return `SELECT d.id, d.workspace_id, p.name || ' · ' || l.batch AS label, d.created_at AS since FROM dispatches d JOIN lots l ON l.id=d.lot_id JOIN products p ON p.id=l.product_id WHERE d.status='pending_approval'${liveDispatch('d', ready)} AND d.created_at <= ?`;
}
function holdNoticeSql(ready) {
  return `SELECT r.id, r.workspace_id, p.name || ' · ' || l.batch AS label, r.created_at AS since FROM dispatch_requests r JOIN dispatches d ON d.id=r.dispatch_id JOIN lots l ON l.id=d.lot_id JOIN products p ON p.id=l.product_id WHERE r.kind='hold_notice' AND r.status='pending' AND d.status IN ('approved','on_hold')${liveDispatch('d', ready)} AND r.created_at <= ?`;
}
export const PENDING_SOURCES = [{ objectType: 'approval', role: 'admin', sql: "SELECT id, workspace_id, type AS label, created_at AS since FROM approval_requests WHERE status='pending' AND created_at <= ?" },
  { objectType: 'supplier', role: 'purchase_manager', sql: "SELECT id, workspace_id, name AS label, created_at AS since FROM suppliers WHERE status='pending' AND created_at <= ?" },
  { objectType: 'buyer', role: 'sales_manager', sql: "SELECT id, workspace_id, name AS label, created_at AS since FROM buyers WHERE status='pending' AND created_at <= ?" },
  { objectType: 'buyer_rfq', role: 'sales_manager', sql: `SELECT p.id, p.workspace_id, p.reference AS label, p.created_at AS since FROM buyer_purchase_orders p JOIN buyers b ON b.id=p.buyer_id
    WHERE p.status='entered' AND b.status='active' AND p.created_at <= ? AND NOT EXISTS (SELECT 1 FROM sales_quote_revisions r WHERE r.buyer_po_id=p.id AND r.status='sent')` },
  { objectType: 'rfq', role: 'purchase_manager', sql: "SELECT id, workspace_id, reference AS label, COALESCE(closed_at, deadline_at) AS since FROM procurement_rfqs WHERE status='closed' AND cancelled_at IS NULL AND EXISTS(SELECT 1 FROM supplier_bids WHERE rfq_id=procurement_rfqs.id AND status='submitted') AND COALESCE(closed_at, deadline_at) <= ?" },
  { objectType: 'qc_lot', role: 'quality_inspector', sql: "SELECT id, workspace_id, reference AS label, pending_since AS since FROM qc_lots WHERE status='awaiting_inspection' AND pending_since <= ?" },
  // A report and a rejection of one inspection wait on the same people since the same moment, so each needs its own object type to keep its own reminder.
  { objectType: 'qc_inspection', role: 'supervisor', sql: "SELECT i.id, i.workspace_id, l.reference AS label, i.submitted_at AS since FROM qc_inspections i JOIN qc_lots l ON l.id=i.lot_id WHERE i.report_status='pending' AND i.submitted_at <= ?" },
  { objectType: 'qc_rejection', role: 'supervisor', sql: "SELECT i.id, i.workspace_id, l.reference AS label, i.submitted_at AS since FROM qc_inspections i JOIN qc_lots l ON l.id=i.lot_id WHERE i.rejection_status='pending' AND i.submitted_at <= ?" },
  { objectType: 'claim', role: 'admin', sql: "SELECT c.id, c.workspace_id, l.reference AS label, c.updated_at AS since FROM claims c JOIN qc_lots l ON l.id=c.lot_id WHERE c.status='open' AND c.updated_at <= ?" },
  { objectType: 'stock_query', role: 'supervisor', sql: "SELECT q.id, q.workspace_id, p.name AS label, q.created_at AS since FROM stock_queries q JOIN products p ON p.id=q.product_id WHERE q.status='open' AND q.created_at <= ?" },
  { objectType: 'dispatch_approval', role: 'sales_manager', sql: dispatchApprovalSql(false), readySql: dispatchApprovalSql(true) },
  { objectType: 'stock_issue', role: 'supervisor', sql: `SELECT i.id, i.workspace_id, p.name || ' · ' || l.batch AS label, i.created_at AS since FROM stock_issues i JOIN lots l ON l.id=i.lot_id JOIN products p ON p.id=l.product_id WHERE i.status='open' AND i.created_at <= ?` },
  { objectType: 'dispatch_hold_notice', role: 'dispatch', sql: holdNoticeSql(false), readySql: holdNoticeSql(true) }];
// A source with readySql uses it once the database has the dispatch cancellation table (migration 0036): a cancelled
// dispatch waits on nobody. Without the table, sql is exactly what it was before.
const sourceSql = (source, ready) => (ready && source.readySql) || source.sql;
export async function remindersScheduled(env, now = Date.now()) {
  const db = env.DB, ready = await cancellationsReady(db);
  let checked = 0, created = 0;
  for (const workspace of await all(db, 'SELECT id FROM workspaces')) {
    const { reminder_hours } = await settingsOf(db, workspace.id), cutoff = now - reminder_hours * 3600000;
    for (const source of PENDING_SOURCES) {
      const sql = sourceSql(source, ready);
      const pending = await all(db, `SELECT * FROM (${sql}) WHERE workspace_id=?`, cutoff, workspace.id);
      checked += pending.length;
      for (const item of pending) {
        // Re-read the pending episode inside the insert, so a decision or re-pend
        // between selection and insertion cannot emit a stale reminder.
        const [result] = await db.batch([query(db, `INSERT INTO notifications(${COLUMNS})
          SELECT ${UUID},u.workspace_id,u.id,u.portal_role,'reminder',?,p.id,p.label,'unread','system:reminders',?,?,NULL,p.since
          FROM (${sql}) p JOIN users u ON u.workspace_id=p.workspace_id
          WHERE p.workspace_id=? AND p.id=? AND p.since=? AND u.portal_role=? AND u.status='active' AND u.deactivated_at IS NULL
          ON CONFLICT(object_type,object_id,since,user_id) WHERE event='reminder' DO NOTHING`,
          source.objectType, now, now, cutoff, workspace.id, item.id, item.since, source.role)]);
        created += result.meta.changes;
      }
    }
  }
  return { checked, created };
}

// A notice that asks for work stops asking once that work is done (an inspection sent, an approval decided, a
// dispatch loaded...). Worked out when notices are read, from the records themselves, so no write and no schema
// change: the notice stays in the list as history, its status (read/unread) untouched, and carries handled: true.
// Each entry lists, among the given ids, the objects of this factory that still wait; `?` is the factory, then a JSON
// array of ids (json_each keeps the statement to two bound values, under D1's limit, for any number of notices).
const IDS = 'id IN (SELECT value FROM json_each(?))';
// A third entry, where present, is the check once the database has the dispatch cancellation table (migration 0036).
function holdNoticeWaiting(ready) {
  return `SELECT id FROM dispatches d WHERE workspace_id=? AND ${IDS} AND status IN ('pending_approval','approved','on_hold')${liveDispatch('d', ready)}
    AND EXISTS (SELECT 1 FROM dispatch_requests r WHERE r.dispatch_id=d.id AND r.workspace_id=d.workspace_id AND r.kind='hold_notice' AND r.status='pending')`;
}
const STILL_WAITING = {
  'supplier.pending': ['supplier', `SELECT id FROM suppliers WHERE workspace_id=? AND ${IDS} AND status='pending'`],
  'buyer.pending': ['buyer', `SELECT id FROM buyers WHERE workspace_id=? AND ${IDS} AND status='pending'`],
  'buyer_rfq.received': ['buyer_rfq', `SELECT id FROM buyer_purchase_orders p WHERE workspace_id=? AND ${IDS} AND status='entered'
    AND NOT EXISTS (SELECT 1 FROM sales_quote_revisions r WHERE r.buyer_po_id=p.id AND r.status='sent')`],
  // A bid waits for the purchase manager while its RFQ can still be awarded and no award waits for the admin.
  // A buyer accepted a quote: it waits until the sales manager notes the sale (an order and its invoice).
  'quotation.accepted': ['buyer_rfq', `SELECT p.id FROM buyer_purchase_orders p WHERE p.workspace_id=? AND p.${IDS} AND EXISTS (SELECT 1 FROM quotation_acceptances a
    JOIN sales_quote_revisions r ON r.id=a.revision_id WHERE r.buyer_po_id=p.id AND NOT EXISTS (SELECT 1 FROM sales_orders o WHERE o.revision_id=r.id))`],
  'bid.received': ['bid', `SELECT b.id FROM supplier_bids b JOIN procurement_rfqs r ON r.id=b.rfq_id WHERE r.workspace_id=? AND b.${IDS}
    AND b.status='submitted' AND r.status IN ('open','closed') AND r.cancelled_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM approval_requests a WHERE a.object_type='rfq' AND a.object_id=r.id AND a.status='pending')`],
  'bidding.closed': ['rfq', `SELECT id FROM procurement_rfqs r WHERE workspace_id=? AND ${IDS} AND status='closed' AND cancelled_at IS NULL
    AND EXISTS (SELECT 1 FROM supplier_bids b WHERE b.rfq_id=r.id AND b.status='submitted')
    AND NOT EXISTS (SELECT 1 FROM approval_requests a WHERE a.object_type='rfq' AND a.object_id=r.id AND a.status='pending')`],
  'award.pending_approval': ['approval', `SELECT id FROM approval_requests WHERE workspace_id=? AND ${IDS} AND status='pending'`],
  'approval.pending': ['approval', `SELECT id FROM approval_requests WHERE workspace_id=? AND ${IDS} AND status='pending'`],
  // A saved draft is not an inspection sent: the lot waits until the inspector submits. A lot that comes back to
  // awaiting_inspection (part still uninspected, or a report returned) waits on the inspector again.
  'lot.ready': ['qc_lot', `SELECT id FROM qc_lots l WHERE workspace_id=? AND ${IDS} AND (status='awaiting_inspection'
    OR EXISTS (SELECT 1 FROM qc_inspections i WHERE i.lot_id=l.id AND i.workspace_id=l.workspace_id AND i.status='draft'))`],
  'inspection.submitted': ['qc_inspection', `SELECT id FROM qc_inspections WHERE workspace_id=? AND ${IDS} AND (report_status='pending' OR rejection_status='pending')`],
  'qc.report_waiting': ['qc_inspection', `SELECT id FROM qc_inspections WHERE workspace_id=? AND ${IDS} AND report_status='pending'`],
  'claim.created': ['claim', `SELECT id FROM claims WHERE workspace_id=? AND ${IDS} AND status IN ('pending_approval','open')`],
  'stock_query.created': ['stock_query', `SELECT id FROM stock_queries WHERE workspace_id=? AND ${IDS} AND status='open'`],
  // pending_approval: the supervisor has answered and the admin decides, so the supervisor's notice is done.
  'stock_issue.raised': ['stock_issue', `SELECT id FROM stock_issues WHERE workspace_id=? AND ${IDS} AND status='open'`],
  'payment.due_soon': ['invoice', `SELECT id FROM invoice_balances WHERE workspace_id=? AND ${IDS} AND total_minor>credited_minor+paid_minor`],
  'payment.due_today': ['invoice', `SELECT id FROM invoice_balances WHERE workspace_id=? AND ${IDS} AND total_minor>credited_minor+paid_minor`],
  'payment.overdue': ['invoice', `SELECT id FROM invoice_balances WHERE workspace_id=? AND ${IDS} AND total_minor>credited_minor+paid_minor`],
  'dispatch.approval_requested': ['dispatch', `SELECT id FROM dispatches WHERE workspace_id=? AND ${IDS} AND status='pending_approval'`, `SELECT id FROM dispatches WHERE workspace_id=? AND ${IDS} AND status='pending_approval'${liveDispatch('dispatches', true)}`],
  // Approved: the loading bay still has to send it. Held, sent or delivered: nothing left for them on this notice.
  'dispatch.approved': ['dispatch', `SELECT id FROM dispatches WHERE workspace_id=? AND ${IDS} AND status='approved'`],
  'dispatch.hold_notice': ['dispatch', holdNoticeWaiting(false), holdNoticeWaiting(true)],
  // The same rule as the supervisor's "Ready for production" queue (GET /api/erp/stock/attention).
  'stock.ready_for_production': ['lot', `SELECT l.id FROM lots l JOIN balances b ON b.lot_id=l.id AND b.stage='raw' WHERE l.workspace_id=? AND l.${IDS}
    AND l.quality='approved' AND b.grams>0 AND NOT EXISTS (SELECT 1 FROM balances x WHERE x.lot_id=l.id AND x.stage!='raw' AND x.grams>0)`],
};
export const HANDLED_EVENTS = [...Object.keys(STILL_WAITING), 'reminder'];

/** Adds handled: true/false to each notice that asks for work; other notices are returned as they were. Reads only
 * this factory's records; `since` is used for reminders and never sent. */
export async function withHandled(db, workspaceId, rows) {
  const groups = new Map(), ready = await cancellationsReady(db);
  const add = (key, sql, notice, args) => { if (!groups.has(key)) groups.set(key, { sql, args, notices: [] }); groups.get(key).notices.push(notice); };
  for (const notice of rows) {
    if (notice.event === 'reminder') {
      // A reminder is for one pending episode: it is done once that episode is no longer pending (decided, or re-pended since).
      const source = PENDING_SOURCES.find(s => s.objectType === notice.object_type);
      if (source && notice.since !== null) add(`reminder:${source.objectType}`, `SELECT id, since FROM (${sourceSql(source, ready)}) WHERE workspace_id=? AND ${IDS}`, notice, [Number.MAX_SAFE_INTEGER]);
      continue;
    }
    const check = STILL_WAITING[notice.event];
    if (check && check[0] === notice.object_type) add(notice.event, (ready && check[2]) || check[1], notice, []);
  }
  const waiting = new Set();
  await Promise.all([...groups].map(async ([key, group]) => {
    const ids = JSON.stringify([...new Set(group.notices.map(n => n.object_id))]);
    for (const row of await all(db, group.sql, ...group.args, workspaceId, ids))
      waiting.add(key.startsWith('reminder:') ? `${key}:${row.id}:${row.since}` : `${key}:${row.id}`);
  }));
  const checked = new Set([...groups.values()].flatMap(g => g.notices));
  return rows.map(row => {
    const { since, ...notice } = row;
    if (!checked.has(row)) return notice;
    const key = notice.event === 'reminder' ? `reminder:${notice.object_type}:${notice.object_id}:${since}` : `${notice.event}:${notice.object_id}`;
    return { ...notice, handled: !waiting.has(key) };
  });
}
