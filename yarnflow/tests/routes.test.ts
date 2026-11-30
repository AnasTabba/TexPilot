import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NEEDS_ACTION, NO_ROUTE, needsAction, objectRoute, parseHash } from '../src/routes.ts';
import { NAV } from '../src/roles.ts';
import { EVENTS } from '../server/notify.mjs';

type Role = keyof typeof NAV;
const open = (objectType: string, id: string, role: Role) => objectRoute(objectType, id, { role, installedModules: [] }, NAV);
// The section a hash opens, read the way LiveApp reads it.
const sectionOf = (hash: string) => parseHash(hash, {}).section;

// Every notification the server raises (server/*.mjs notifyRole / notifyUser and the reminder sources), with the
// screen it must open for that recipient. NO_ROUTE marks the ones with no screen in that role today.
const cases: [Role, string, string][] = [
  // Admin
  ['admin', 'purchase_order', '#/procurement/board/order:po-1'],
  ['admin', 'shipment', '#/procurement/tracking/po-1'],
  ['admin', 'supplier', '#/procurement/suppliers/po-1'],
  ['admin', 'approval', '#/approvals/po-1'],
  ['admin', 'claim', '#/claims/po-1'],
  ['admin', 'qc_inspection', '#/dashboard/po-1'],
  ['admin', 'lot', '#/inventory/po-1'],
  ['admin', 'inventory', '#/inventory'],
  ['admin', 'inventory_adjustment', '#/inventory'],
  ['admin', 'user', '#/team'],
  ['admin', 'supervisor_report', '#/reports/po-1'],
  ['admin', 'dispatch', NO_ROUTE],
  // Purchase manager
  ['purchase_manager', 'supplier', '#/procurement/suppliers/po-1'],
  ['purchase_manager', 'rfq', '#/procurement/board/rfq:po-1'],
  ['purchase_manager', 'bid', '#/procurement/board/bid:po-1'],
  ['purchase_manager', 'purchase_order', '#/procurement/board/order:po-1'],
  ['purchase_manager', 'shipment', '#/procurement/tracking/po-1'],
  ['purchase_manager', 'approval', '#/procurement'],
  ['purchase_manager', 'claim', NO_ROUTE],
  // Quality inspector
  ['quality_inspector', 'qc_lot', '#/lots/po-1'],
  ['quality_inspector', 'qc_inspection', '#/lots/po-1'],
  // Supervisor
  ['supervisor', 'qc_inspection', '#/reviews/po-1'],
  ['supervisor', 'qc_rejection', '#/reviews/po-1'],
  ['supervisor', 'stock_query', '#/requests/queries/po-1'],
  ['supervisor', 'stock_issue', '#/requests/stock-issues/po-1'],
  ['supervisor', 'lot', '#/inventory/po-1'],
  ['supervisor', 'inventory', '#/activity'],
  ['supervisor', 'inventory_adjustment', '#/activity'],
  ['supervisor', 'approval', '#/inventory'],
  // Sales manager
  ['sales_manager', 'buyer', '#/buyers/po-1'],
  ['sales_manager', 'buyer_rfq', '#/buyer-rfqs/po-1'],
  ['sales_manager', 'invoice', '#/invoices/po-1'],
  ['sales_manager', 'dispatch', '#/dispatch-requests/po-1'],
  ['sales_manager', 'dispatch_approval', '#/dispatch-requests/po-1'],
  // Dispatch
  ['dispatch', 'dispatch', '#/dispatches/po-1'],
  ['dispatch', 'dispatch_hold_notice', '#/dispatches'],
];

for (const [role, objectType, expected] of cases) {
  test(`objectRoute: ${objectType} opens ${expected} for ${role}`, () => {
    const hash = open(objectType, 'po-1', role);
    assert.equal(hash, expected);
    // Every route that is not the fallback lands on a section this role really has in the sidebar.
    if (hash !== NO_ROUTE) assert.ok(NAV[role].some(section => section.id === sectionOf(hash)), `${role} has no ${sectionOf(hash)} section`);
  });
}

test('objectRoute B6: the admin shipment notice no longer dead-ends in the notification centre', () => {
  assert.notEqual(open('purchase_order', 'PO-2026-9309BC89', 'admin'), NO_ROUTE);
  assert.notEqual(open('shipment', 's1', 'admin'), NO_ROUTE);
});

test('objectRoute encodes ids and never builds a route without one', () => {
  assert.equal(open('lot', 'a b/c', 'admin'), '#/inventory/a%20b%2Fc');
  assert.equal(open('purchase_order', 'x:1', 'purchase_manager'), '#/procurement/board/order:x%3A1');
  assert.equal(open('lot', '', 'admin'), NO_ROUTE);
  assert.equal(open('unknown_kind', 'x', 'admin'), NO_ROUTE);
});

test('objectRoute ids stay in the id slot of LiveApp parseHash', () => {
  const tabs = { requests: ['queries', 'stock-issues'] };
  assert.deepEqual(parseHash(open('stock_query', 'q1', 'supervisor'), tabs), { section: 'requests', tab: 'queries', id: 'q1' });
  assert.deepEqual(parseHash(open('approval', 'a1', 'admin'), tabs), { section: 'approvals', tab: '', id: 'a1' });
});

test('needsAction separates work from routine information', () => {
  for (const event of ['approval.pending', 'award.pending_approval', 'lot.ready', 'qc.report_waiting', 'dispatch.approval_requested', 'payment.overdue', 'reminder', 'supplier.pending']) assert.ok(needsAction(event), event);
  for (const event of ['shipment.dispatched', 'shipment.stage_changed', 'po.created', 'stock.received', 'stock.adjusted', 'user.added', 'supplier.rated', 'approval.decided']) assert.ok(!needsAction(event), event);
  // Every event in the action set is one the server really raises.
  for (const event of NEEDS_ACTION) assert.ok(EVENTS.includes(event), event);
});
