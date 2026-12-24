import type { Role } from './inventory-client';

export const eventTitle: Record<string, [string, string]> = {
  'supplier.pending': ['New supplier pending', 'نیا سپلائر منظوری کا منتظر ہے'],
  'buyer.pending': ['New buyer pending', 'نیا خریدار منظوری کا منتظر ہے'],
  'buyer_rfq.received': ['Buyer request received', 'خریدار کی درخواست موصول ہوئی'],
  'quotation.accepted': ['Quote accepted: issue the invoice', 'کوٹیشن منظور: انوائس جاری کریں'],
  'bid.received': ['Bid received', 'بولی موصول ہوئی'],
  'bidding.closed': ['Bidding closed', 'بولی کا وقت ختم ہو گیا'],
  'award.pending_approval': ['Award waiting for admin approval', 'ایوارڈ ایڈمن کی منظوری کا منتظر ہے'],
  'lot.ready': ['Lot ready for inspection', 'لاٹ معائنے کے لیے تیار ہے'],
  'inspection.submitted': ['Inspection submitted', 'معائنہ جمع ہو گیا'],
  'inspection.decided': ['Inspection decided', 'معائنے کا فیصلہ ہو گیا'],
  'approval.pending': ['Approval waiting', 'منظوری کی درخواست منتظر ہے'],
  'approval.decided': ['Approval decided', 'منظوری کا فیصلہ ہو گیا'],
  'claim.created': ['Claim raised', 'دعویٰ درج ہوا'],
  'claim.decided': ['Claim decided', 'دعوے کا فیصلہ ہو گیا'],
  'stock_query.created': ['Stock query raised', 'اسٹاک کی دریافت درج ہوئی'],
  'stock_issue.raised': ['Stock issue raised', 'اسٹاک کا مسئلہ درج ہوا'],
  'payment.due_soon': ['Payment due soon', 'ادائیگی کی تاریخ قریب ہے'],
  'payment.due_today': ['Payment due today', 'ادائیگی آج واجب ہے'],
  'payment.overdue': ['Payment overdue', 'ادائیگی کی مدت گزر چکی ہے'],
  'dispatch.approval_requested': ['Dispatch needs approval', 'ڈسپیچ کو منظوری درکار ہے'],
  'dispatch.delivered': ['Delivery received', 'ترسیل موصول ہو گئی'],
  'dispatch.approved': ['Dispatch approved', 'ڈسپیچ منظور ہو گیا'],
  'dispatch.held': ['Dispatch on hold', 'ڈسپیچ روک دیا گیا'],
  'dispatch.hold_notice': ['Dispatch hold notice', 'ڈسپیچ روکنے کا نوٹس'],
  'dispatch.cancelled': ['Dispatch cancelled', 'ڈسپیچ منسوخ ہو گئی'],
  'shipment.dispatched': ['Supplier dispatched shipment', 'سپلائر نے کھیپ روانہ کی'],
  'shipment.stage_changed': ['Shipment moved on its route', 'کھیپ اپنے راستے پر آگے بڑھی'],
  'po.created': ['Purchase order created', 'خریداری آرڈر بن گیا'],
  'stock.received': ['Finished stock received', 'تیار اسٹاک موصول ہوا'],
  'stock.adjusted': ['Stock adjusted', 'اسٹاک میں تبدیلی ہوئی'],
  'stock.to_production': ['Batch sent to production', 'بیچ پیداوار کو بھیجا گیا'],
  'stock.finished': ['Batch finished', 'بیچ تیار ہو گیا'],
  'stock.ready_for_production': ['QC passed: ready for production', 'QC منظور: پیداوار کے لیے تیار'],
  'qc.report_waiting': ['QC report waiting for acceptance', 'QC رپورٹ قبولیت کی منتظر ہے'],
  'user.added': ['Team member added', 'ٹیم میں نیا رکن شامل ہوا'],
  'user.removed': ['Team member removed', 'ٹیم سے رکن ہٹایا گیا'],
  'user.locked': ['Account locked after wrong PINs', 'غلط پن کی وجہ سے اکاؤنٹ بند ہو گیا'],
  'supplier.rated': ['Supplier rated', 'سپلائر کی درجہ بندی ہوئی'],
  reminder: ['Reminder: still waiting', 'یاددہانی: اب بھی منتظر ہے'],
};

/** Events that ask the person to do something. Everything else is routine information: it stays in the
 * notification centre and never sits in Home's "Action needed" queue. */
export const NEEDS_ACTION: ReadonlySet<string> = new Set([
  'supplier.pending', 'buyer.pending', 'buyer_rfq.received', 'quotation.accepted', 'bid.received', 'bidding.closed', 'award.pending_approval',
  'lot.ready', 'inspection.submitted', 'approval.pending', 'claim.created', 'stock_query.created', 'stock_issue.raised',
  'payment.due_soon', 'payment.due_today', 'payment.overdue', 'dispatch.approval_requested', 'dispatch.approved',
  'dispatch.hold_notice', 'stock.ready_for_production', 'qc.report_waiting', 'reminder',
]);
export const needsAction = (event: string) => NEEDS_ACTION.has(event);

// Where each kind of object opens, per role: candidate paths in priority order; `{id}` is replaced by the encoded
// object id and a path without it opens the screen only (the screen has no per-record view, or the id is not that
// screen's record). The first candidate whose section the role has wins. Legacy single-section names (suppliers,
// rfqs, orders, submissions) stay first so a future dedicated section takes over without a change here.
// Procurement keys follow Procurement's own card keys (see .orca/HANDOFF.md, T2 → T4).
type Candidates = string[];
const destination: Record<string, Partial<Record<Role, Candidates>>> = {
  supplier: { purchase_manager: ['suppliers/{id}', 'procurement/suppliers/{id}'], admin: ['procurement/suppliers/{id}'] },
  rfq: { purchase_manager: ['rfqs/{id}', 'procurement/board/rfq:{id}'], admin: ['procurement/board/rfq:{id}'] },
  bid: { purchase_manager: ['rfqs/{id}', 'procurement/board/bid:{id}'], admin: ['procurement/board/bid:{id}'] },
  purchase_order: { purchase_manager: ['orders/{id}', 'procurement/board/order:{id}'], admin: ['procurement/board/order:{id}'] },
  shipment: { purchase_manager: ['orders/{id}', 'procurement/tracking/{id}'], admin: ['procurement/tracking/{id}'] },
  // A QC arrival: the inspector's Inspections list; on Stock it shows among the arrivals waiting for QC.
  qc_lot: { quality_inspector: ['lots/{id}'], supervisor: ['inventory/{id}'] },
  // A submitted inspection: the supervisor decides it in Review; an admin decides it in Home's Action needed queue.
  qc_inspection: { supervisor: ['reviews/{id}'], quality_inspector: ['submissions/{id}', 'lots/{id}'], admin: ['dashboard/{id}'] },
  qc_rejection: { supervisor: ['reviews/{id}'] },
  stock_query: { supervisor: ['requests/queries/{id}'] }, stock_issue: { supervisor: ['requests/stock-issues/{id}'] },
  // Adjustment and receipt ids are not batch ids: they open the movement register (supervisor) or Stock.
  inventory_adjustment: { supervisor: ['activity'], admin: ['inventory'] },
  inventory: { supervisor: ['activity'], admin: ['inventory'] },
  lot: { supervisor: ['inventory/{id}'], admin: ['inventory/{id}'], quality_inspector: ['inventory/{id}'] },
  buyer: { sales_manager: ['buyers/{id}'], admin: ['buyers/{id}'] },
  buyer_rfq: { sales_manager: ['buyer-rfqs/{id}'] }, quotation: { sales_manager: ['buyer-rfqs/{id}'] },
  invoice: { sales_manager: ['invoices/{id}'] }, payment: { sales_manager: ['invoices'] }, credit_note: { sales_manager: ['invoices'] },
  dispatch: { dispatch: ['dispatches/{id}'], sales_manager: ['dispatch-requests/{id}'] },
  dispatch_approval: { sales_manager: ['dispatch-requests/{id}'] },
  // The reminder carries the hold notice's id, not the dispatch's: open the list.
  dispatch_hold_notice: { dispatch: ['dispatches'] },
  // Decided approvals go back to the role that asked; only admins have the approvals queue.
  approval: { admin: ['approvals/{id}'], purchase_manager: ['procurement'], supervisor: ['inventory'] },
  claim: { admin: ['claims/{id}'], purchase_manager: ['claims/{id}'] },
  supervisor_report: { admin: ['reports/{id}'] },
  // People, limits and settings: Team holds people and approval limits; invoice settings sit under Sales portal.
  user: { admin: ['team'] }, threshold: { admin: ['team'] }, setting: { admin: ['buyers/settings'] },
};
const moduleOf: Partial<Record<Role, string>> = { purchase_manager: 'purchase', quality_inspector: 'quality', supervisor: 'supervisor', sales_manager: 'sales', dispatch: 'dispatch' };
/** The notification centre: the fallback when no screen this person can open shows the object. */
export const NO_ROUTE = '#/notifications';
/** The hash that opens an object for this person, or NO_ROUTE when no accessible screen shows it. */
export function objectRoute(objectType: string, objectId: string, context: { role: Role; module?: Role; installedModules: Role[] }, nav: Record<Role, { id: string }[]>): string {
  const where = destination[objectType];
  const has = (role: Role, path: string) => nav[role].some(section => section.id === path.split('/')[0]);
  const fill = (path: string) => path.replace('{id}', encodeURIComponent(objectId));
  if (where && objectId) {
    const own = (where[context.role] ?? []).find(path => has(context.role, path));
    if (own) return `#/${fill(own)}`;
    if (context.role === 'admin') {
      const owners = (context.module ? [context.module] : Object.keys(where) as Role[]).filter(role => role !== 'admin');
      for (const owner of owners) {
        const path = (where[owner] ?? []).find(candidate => has(owner, candidate));
        if (path && moduleOf[owner] && context.installedModules.includes(owner)) return `#/modules/${moduleOf[owner]}/${fill(path)}`;
      }
    }
  }
  return NO_ROUTE;
}

/** `#/<section>/<tab>/<id>`: the tab is optional, so a second segment is a tab only when that section has such a tab. */
export function parseHash(hash: string, tabs: Record<string, string[]>) {
  const [, section = '', second = '', third = ''] = hash.split('/');
  if (!section) return { section: 'dashboard', tab: '', id: '' };
  return tabs[section]?.includes(second) ? { section, tab: second, id: third } : { section, tab: '', id: second };
}
