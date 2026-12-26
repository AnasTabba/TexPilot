/** Plain sentences for audit events, in English and Urdu. Pure: no React, so it is unit tested directly.
 * Display only: the stored audit row (action code, reason, detail) is never changed; this module only words it. */

import { isolate } from './shared/bidi.ts';

export type AuditLanguage = 'en' | 'ur';
export interface AuditEvent {
  id: string; action: string; created_at: number;
  actor_id?: string | null; actor_name?: string | null; actor_role?: string | null;
  object_type?: string | null; record_id?: string | null;
  reason?: string | null; intervention_reason?: string | null; detail_json?: string | null;
}

const pick = (language: AuditLanguage, en: string, ur: string) => (language === 'ur' ? ur : en);

const ROLE: Record<string, [string, string]> = {
  admin: ['Admin', 'ایڈمن'], purchase_manager: ['Purchase Manager', 'خریداری مینیجر'], quality_inspector: ['Quality Inspector', 'کوالٹی انسپکٹر'],
  supervisor: ['Supervisor', 'سپروائزر'], sales_manager: ['Sales Manager', 'سیلز مینیجر'], dispatch: ['Dispatch', 'ڈسپیچ'],
};
export const REQUEST_KIND: Record<string, [string, string]> = {
  purchase_award: ['purchase award', 'خریداری ایوارڈ'], po_change: ['purchase order change', 'خریداری آرڈر میں تبدیلی'],
  inventory_adjustment: ['stock adjustment', 'اسٹاک کی تبدیلی'], claim: ['claim', 'دعویٰ'],
  dispatch_stock_issue: ['dispatch stock issue', 'ڈسپیچ اسٹاک مسئلہ'], escalation: ['escalation', 'اضافہ شدہ معاملہ'],
};

// Templates per action code. {actor} is who did it; {ref} a reference read from the event's own detail (with a
// leading space, or nothing); {name} a team member; {kind} the kind of approval; {from}/{to} a rename or role change.
const PHRASES: Record<string, [string, string]> = {
  'approval.approved': ['{actor} approved a {kind} request', '{actor} نے {kind} کی درخواست منظور کی'],
  'approval.rejected': ['{actor} rejected a {kind} request', '{actor} نے {kind} کی درخواست مسترد کی'],
  'approval.undone': ['{actor} undid an approved {kind} request', '{actor} نے منظور شدہ {kind} کی درخواست واپس لی'],
  'award.withdrawn': ['{actor} withdrew a purchase award', '{actor} نے خریداری ایوارڈ واپس لیا'],
  'bid.submitted': ['{actor} submitted a bid', '{actor} نے بولی جمع کی'],
  'bid.rejected': ['{actor} rejected a bid', '{actor} نے بولی مسترد کی'],
  'bid.reject_undone': ['{actor} restored a rejected bid', '{actor} نے مسترد بولی بحال کی'],
  'buyer.registered': ['{actor} registered as a new buyer', '{actor} نے نئے خریدار کے طور پر اندراج کیا'],
  'buyer.imported': ['{actor} added the buyer {name} from the factory list', '{actor} نے فیکٹری کی فہرست سے خریدار {name} شامل کیا'],
  'buyer.profile_updated': ['{actor} updated a buyer’s profile', '{actor} نے خریدار کا پروفائل بدلا'],
  'buyer.credit_limit_changed': ['{actor} changed a buyer’s credit limit', '{actor} نے خریدار کی ادھار کی حد بدلی'],
  'buyer.rated': ['{actor} rated a buyer', '{actor} نے خریدار کی درجہ بندی کی'],
  'buyer.rating_voided': ['{actor} voided a buyer rating', '{actor} نے خریدار کی درجہ بندی منسوخ کی'],
  'buyer.reopened': ['{actor} reopened a buyer for review', '{actor} نے خریدار کو دوبارہ جانچ کے لیے کھولا'],
  'buyer.approved': ['{actor} approved a buyer', '{actor} نے خریدار کو منظور کیا'],
  'buyer.rejected': ['{actor} turned down a buyer', '{actor} نے خریدار کو مسترد کیا'],
  'buyer.suspended': ['{actor} suspended a buyer', '{actor} نے خریدار کو معطل کیا'],
  'buyer.portal_access_given': ['{actor} gave a buyer its portal login', '{actor} نے خریدار کو اس کا پورٹل لاگ اِن دیا'],
  'buyer.portal_access_renewed': ['{actor} gave a buyer a new starting password', '{actor} نے خریدار کو نیا ابتدائی پاس ورڈ دیا'],
  'buyer.portal_access_reset': ['{actor} reset the portal password of the buyer {name}', '{actor} نے خریدار {name} کا پورٹل پاس ورڈ ری سیٹ کیا'],
  'buyer_rfq.entered': ['{actor} entered a buyer request', '{actor} نے خریدار کی درخواست درج کی'],
  'claim.decided': ['{actor} decided a claim', '{actor} نے دعوے کا فیصلہ کیا'],
  'claim.adjusted': ['{actor} adjusted a claim amount', '{actor} نے دعوے کی رقم بدلی'],
  'dispatch.requested': ['{actor} asked to dispatch order{ref}', '{actor} نے آرڈر{ref} کی ڈسپیچ کی درخواست کی'],
  'dispatch.re_requested': ['{actor} asked again to approve a dispatch', '{actor} نے ڈسپیچ کی منظوری دوبارہ مانگی'],
  'dispatch.approved': ['{actor} approved a dispatch', '{actor} نے ڈسپیچ منظور کی'],
  'dispatch.held': ['{actor} put a dispatch on hold', '{actor} نے ڈسپیچ روک دی'],
  'dispatch.hold_notice': ['{actor} sent a hold notice for a dispatch', '{actor} نے ڈسپیچ روکنے کا نوٹس بھیجا'],
  'dispatch.cancelled': ['{actor} cancelled a dispatch', '{actor} نے ڈسپیچ منسوخ کر دی'],
  'dispatch.dispatched': ['{actor} dispatched order{ref}', '{actor} نے آرڈر{ref} روانہ کیا'],
  'dispatch.delivered': ['{actor} confirmed a delivery', '{actor} نے ترسیل کی تصدیق کی'],
  'dispatch.undone': ['{actor} undid a dispatch', '{actor} نے ڈسپیچ واپس لی'],
  'inspection.submitted': ['{actor} submitted an inspection', '{actor} نے معائنہ جمع کیا'],
  'inspection.edited': ['{actor} edited an inspection draft', '{actor} نے معائنے کا مسودہ بدلا'],
  'inspection.deleted': ['{actor} deleted an inspection draft', '{actor} نے معائنے کا مسودہ حذف کیا'],
  'inspection.reopened': ['{actor} reopened an inspection to correct it', '{actor} نے معائنہ درستگی کے لیے دوبارہ کھولا'],
  'inspection.undone': ['{actor} undid an inspection decision', '{actor} نے معائنے کا فیصلہ واپس لیا'],
  'inspection_report.accepted': ['{actor} accepted an inspection report', '{actor} نے معائنے کی رپورٹ قبول کی'],
  'inspection_report.rejected': ['{actor} returned an inspection report', '{actor} نے معائنے کی رپورٹ واپس کی'],
  'rejection.confirmed': ['{actor} confirmed a rejection', '{actor} نے مسترد مال کی تصدیق کی'],
  'rejection.dismissed': ['{actor} dismissed a rejection', '{actor} نے مسترد کرنا رد کیا'],
  'rejection.escalated': ['{actor} sent a rejection to the admins', '{actor} نے مسترد مال کا معاملہ ایڈمن کو بھیجا'],
  'issue.edited': ['{actor} edited an inspection issue', '{actor} نے معائنے کا مسئلہ بدلا'],
  'issue.deleted': ['{actor} deleted an inspection issue', '{actor} نے معائنے کا مسئلہ حذف کیا'],
  'photo.voided': ['{actor} voided an inspection photo', '{actor} نے معائنے کی تصویر منسوخ کی'],
  'stock.opening_imported': ['{actor} brought in opening stock from the factory list', '{actor} نے فیکٹری کی فہرست سے شروع کا اسٹاک لایا'],
  'inventory.received': ['{actor} received finished stock, batch{ref}', '{actor} نے تیار اسٹاک وصول کیا، بیچ{ref}'],
  'inventory.adjusted': ['{actor} adjusted stock', '{actor} نے اسٹاک میں تبدیلی کی'],
  'inventory.adjustment_requested': ['{actor} asked for a stock adjustment', '{actor} نے اسٹاک کی تبدیلی کی درخواست کی'],
  'invoice.issued': ['{actor} issued an invoice', '{actor} نے انوائس جاری کی'],
  'invoice.credited': ['{actor} credited invoice{ref}', '{actor} نے انوائس{ref} پر کریڈٹ دیا'],
  'invoice.voided': ['{actor} voided invoice{ref}', '{actor} نے انوائس{ref} منسوخ کی'],
  'lot.arrived': ['{actor} registered an arrival for inspection', '{actor} نے معائنے کے لیے آمد درج کی'],
  'lot.undone': ['{actor} undid an arrival{ref}', '{actor} نے آمد{ref} واپس لی'],
  'payment.recorded': ['{actor} recorded a payment', '{actor} نے ادائیگی درج کی'],
  'payment.reversed': ['{actor} reversed a payment', '{actor} نے ادائیگی واپس لی'],
  'po.created': ['{actor} created a purchase order', '{actor} نے خریداری آرڈر بنایا'],
  'po.cancelled': ['{actor} cancelled a purchase order', '{actor} نے خریداری آرڈر منسوخ کیا'],
  'po.quantity_changed': ['{actor} changed a purchase order’s quantity', '{actor} نے خریداری آرڈر کی مقدار بدلی'],
  'po.bl_attached': ['{actor} attached bill of lading{ref} to a purchase order', '{actor} نے خریداری آرڈر کے ساتھ بل آف لیڈنگ{ref} لگایا'],
  'product.created': ['{actor} added the material {name}', '{actor} نے مٹیریل {name} شامل کیا'],
  'product.type_changed': ['{actor} changed a material’s type', '{actor} نے مٹیریل کی قسم بدلی'],
  'quotation.accepted': ['{actor} accepted a quotation', '{actor} نے قیمت قبول کی'],
  'receipt.reversed': ['{actor} reversed a stock receipt', '{actor} نے اسٹاک کی وصولی واپس لی'],
  'roll.saved': ['{actor} saved roll{ref} to the factory', '{actor} نے رول{ref} فیکٹری میں محفوظ کیا'],
  'roll.corrected': ['{actor} saved a corrected copy of roll{ref}', '{actor} نے رول{ref} کی درست شدہ کاپی محفوظ کی'],
  'rfq.created': ['{actor} created a price request', '{actor} نے قیمت کی درخواست بنائی'],
  'rfq.opened': ['{actor} published a price request', '{actor} نے قیمت کی درخواست شائع کی'],
  'rfq.closed': ['{actor} closed bidding on a price request', '{actor} نے قیمت کی درخواست پر بولی بند کی'],
  'rfq.reopened': ['{actor} reopened bidding on a price request', '{actor} نے قیمت کی درخواست پر بولی دوبارہ کھولی'],
  'rfq.cancelled': ['{actor} cancelled a price request', '{actor} نے قیمت کی درخواست منسوخ کی'],
  'sale.noted': ['{actor} recorded a sale{ref}', '{actor} نے فروخت{ref} درج کی'],
  'sales.po_submitted': ['{actor} sent purchase order{ref}', '{actor} نے خریداری آرڈر{ref} بھیجا'],
  'sales.quote_drafted': ['{actor} drafted a quotation', '{actor} نے قیمت کا مسودہ بنایا'],
  'sales.quote_sent': ['{actor} sent a quotation', '{actor} نے قیمت بھیجی'],
  'sales.quote_withdrawn': ['{actor} withdrew a quotation', '{actor} نے قیمت واپس لی'],
  'setting.changed': ['{actor} changed a factory setting', '{actor} نے فیکٹری کی ترتیب بدلی'],
  'threshold.changed': ['{actor} changed a factory approval limit', '{actor} نے فیکٹری کی منظوری کی حد بدلی'],
  'shipment.dispatched': ['{actor} dispatched a shipment', '{actor} نے کھیپ روانہ کی'],
  'shipment.tracked': ['{actor} updated shipment tracking', '{actor} نے کھیپ کی ٹریکنگ تازہ کی'],
  'shipment.bl_corrected': ['{actor} corrected bill of lading{ref}', '{actor} نے بل آف لیڈنگ{ref} درست کیا'],
  'stock.to_production': ['{actor} sent a batch to production', '{actor} نے بیچ پیداوار کو بھیجا'],
  'stock.finished': ['{actor} moved a batch to finished stock', '{actor} نے بیچ تیار مال میں منتقل کیا'],
  'stock.batch_reversed': ['{actor} reversed a batch entry', '{actor} نے بیچ کا اندراج واپس لیا'],
  'stock.transfer_reversed': ['{actor} reversed a stage move', '{actor} نے مرحلے کی منتقلی واپس لی'],
  'stock_issue.raised': ['{actor} raised a stock issue', '{actor} نے اسٹاک کا مسئلہ درج کیا'],
  'stock_issue.accepted': ['{actor} accepted a stock issue', '{actor} نے اسٹاک کا مسئلہ قبول کیا'],
  'stock_issue.rejected': ['{actor} rejected a stock issue', '{actor} نے اسٹاک کا مسئلہ مسترد کیا'],
  'stock_query.created': ['{actor} asked a stock query', '{actor} نے اسٹاک کی دریافت کی'],
  'stock_query.answered': ['{actor} answered a stock query', '{actor} نے اسٹاک کی دریافت کا جواب دیا'],
  'stock_query.voided': ['{actor} voided a stock query answer', '{actor} نے اسٹاک کی دریافت کا جواب منسوخ کیا'],
  'stock_report.submitted': ['{actor} sent a supervisor report', '{actor} نے سپروائزر رپورٹ بھیجی'],
  'stock_report.voided': ['{actor} voided a supervisor report', '{actor} نے سپروائزر رپورٹ منسوخ کی'],
  'supplier.registered': ['{actor} registered as a new supplier', '{actor} نے نئے سپلائر کے طور پر اندراج کیا'],
  'supplier.imported': ['{actor} added the supplier {name} from the factory list', '{actor} نے فیکٹری کی فہرست سے سپلائر {name} شامل کیا'],
  'supplier.profile_updated': ['{actor} updated a supplier’s profile', '{actor} نے سپلائر کا پروفائل بدلا'],
  'supplier.rated': ['{actor} rated a supplier', '{actor} نے سپلائر کی درجہ بندی کی'],
  'supplier.rating_voided': ['{actor} voided a supplier rating', '{actor} نے سپلائر کی درجہ بندی منسوخ کی'],
  'supplier.approved': ['{actor} approved a supplier', '{actor} نے سپلائر کو منظور کیا'],
  'supplier.rejected': ['{actor} turned down a supplier', '{actor} نے سپلائر کو مسترد کیا'],
  'supplier.suspended': ['{actor} suspended a supplier', '{actor} نے سپلائر کو معطل کیا'],
  'supplier.portal_access_given': ['{actor} gave a supplier its portal login', '{actor} نے سپلائر کو اس کا پورٹل لاگ اِن دیا'],
  'supplier.portal_access_renewed': ['{actor} gave a supplier a new starting password', '{actor} نے سپلائر کو نیا ابتدائی پاس ورڈ دیا'],
  'supplier.portal_access_reset': ['{actor} reset the portal password of the supplier {name}', '{actor} نے سپلائر {name} کا پورٹل پاس ورڈ ری سیٹ کیا'],
  'supplier.reopened': ['{actor} reopened a supplier for review', '{actor} نے سپلائر کو دوبارہ جانچ کے لیے کھولا'],
  'tracking.settings_changed': ['{actor} changed shipment tracking settings', '{actor} نے کھیپ کی ٹریکنگ کی ترتیبات بدلیں'],
  'user.created': ['{actor} added {name} to the team', '{actor} نے {name} کو ٹیم میں شامل کیا'],
  'user.removed': ['{actor} removed {name} from the team', '{actor} نے {name} کو ٹیم سے ہٹایا'],
  'user.restored': ['{actor} restored {name} to the team', '{actor} نے {name} کو ٹیم میں بحال کیا'],
  'user.deactivated': ['{actor} deactivated {name}', '{actor} نے {name} کو غیر فعال کیا'],
  'user.reactivated': ['{actor} reactivated {name}', '{actor} نے {name} کو دوبارہ فعال کیا'],
  'user.pin_reset': ['{actor} set a new PIN for {name}', '{actor} نے {name} کا نیا پن مقرر کیا'],
  'user.pin_changed': ['{actor} chose a new PIN', '{actor} نے اپنا نیا پن منتخب کیا'],
  'user.pin_failed': ['A wrong PIN was typed for {name}', '{name} کے لیے غلط پن درج کیا گیا'],
  'user.signed_in': ['{name} signed in', '{name} نے سائن اِن کیا'],
  'user.signed_out_elsewhere': ['{name} was signed out on other phones or computers', '{name} دوسرے فون یا کمپیوٹر سے سائن آؤٹ ہوئے'],
  'approval.own_work_refused': ['{name} tried to decide their own work and was refused', '{name} نے اپنا ہی کام طے کرنے کی کوشش کی، منع کر دیا گیا'],
  'user.locked': ['{name}’s account was locked after too many wrong PINs', 'بہت زیادہ غلط پن کی وجہ سے {name} کا اکاؤنٹ بند ہو گیا'],
  'user.renamed': ['{actor} renamed {from} to {to}', '{actor} نے {from} کا نام بدل کر {to} رکھا'],
  'user.role_changed': ['{actor} changed {name}’s role from {from} to {to}', '{actor} نے {name} کا کردار {from} سے {to} کیا'],
  'user_threshold.changed': ['{actor} changed {name}’s approval limit', '{actor} نے {name} کی منظوری کی حد بدلی'],
};

/** The event's stored detail as an object; a missing or malformed detail is an empty object. */
export function auditDetail(event: AuditEvent): Record<string, unknown> {
  try {
    const value = JSON.parse(event.detail_json || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch { return {}; }
}
// Stored text is shown as stored; only an all-blank value counts as missing.
const textOf = (value: unknown) => (typeof value === 'string' && value.trim() ? value : '');

/** Who did it: the person's name, or "System" for scheduled and automatic work, never a dash. */
export function auditActor(event: AuditEvent, language: AuditLanguage): string {
  const name = textOf(event.actor_name);
  if (name) return name;
  const role = event.actor_role || '';
  if (role === 'system' || (event.actor_id || '').startsWith('system:') || !event.actor_id) return pick(language, 'System', 'سسٹم');
  if (role === 'supplier') return pick(language, 'A supplier', 'ایک سپلائر');
  if (role === 'buyer') return pick(language, 'A buyer', 'ایک خریدار');
  return pick(language, 'Unknown person', 'نامعلوم فرد');
}
export const isSystemActor = (event: AuditEvent) => !textOf(event.actor_name) && (event.actor_role === 'system' || !event.actor_id || (event.actor_id || '').startsWith('system:'));

// A reference the person can read out, from the event's own detail: never a record id.
function referenceOf(detail: Record<string, unknown>) {
  for (const key of ['reference', 'number', 'order', 'po', 'batch', 'billOfLading']) { const value = textOf(detail[key]); if (value) return value; }
  return '';
}
const humanize = (code: string) => code.replace(/[._]+/g, ' ').trim();

/** One plain sentence for the event, without its time (the row shows the time once, on its own). `names` maps
 * team member ids to names so user events can say who was changed. */
export function auditSentence(event: AuditEvent, language: AuditLanguage, names: Record<string, string> = {}): string {
  const actor = auditActor(event, language);
  const detail = auditDetail(event);
  const phrase = PHRASES[event.action];
  if (!phrase) return pick(language, `${actor}: ${humanize(event.action)}`, `${isolate(actor)}: ${isolate(humanize(event.action))}`);
  const ref = referenceOf(detail);
  const kindCode = textOf(detail.type);
  const kind = REQUEST_KIND[kindCode] ? pick(language, ...REQUEST_KIND[kindCode]) : pick(language, '', 'منظوری');
  // An unknown approval kind is left out of the template itself; stored values are inserted untouched.
  const template = kind ? pick(language, ...phrase) : pick(language, ...phrase).replace(/ ?\{kind\}/, '');
  const someone = pick(language, 'a team member', 'ٹیم کے ایک رکن');
  const name = textOf(detail.name) || (event.record_id && names[event.record_id]) || someone;
  const role = (value: unknown) => (typeof value === 'string' && ROLE[value] ? pick(language, ...ROLE[value]) : textOf(value) || pick(language, 'none', 'کوئی نہیں'));
  const [from, to] = event.action === 'user.role_changed' ? [role(detail.from), role(detail.to)] : [textOf(detail.from) || someone, textOf(detail.to) || someone];
  // Function replacers: a `$&` or `$'` in a stored name or reference is text, not a replacement pattern.
  // In Urdu each inserted name or reference is isolated (shared/bidi.ts), so "RFQ-2026-DD09" or "Combed cotton Ne 30/1"
  // keeps its own order inside the right-to-left sentence; the Urdu words around it are untouched.
  const own = (value: string) => (language === 'ur' && value ? isolate(value) : value);
  const values: Record<string, string> = { actor: own(actor), ref: ref ? ` ${own(ref)}` : '', kind, name: own(name), from: own(from), to: own(to) };
  return template.replace(/\{(actor|ref|kind|name|from|to)\}/g, (_, key: string) => values[key]);
}

/** A stored reason worth showing, exactly as stored; empty or blank reasons are not shown at all. */
export function auditReason(value: string | null | undefined): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

/** The admin screen that shows the event's record, as 'section/…', or null when no admin screen shows it
 * (the Monitor then opens the audit log filtered to that record). Procurement keys follow HANDOFF T2 → T4. */
export function auditDestination(event: AuditEvent): string | null {
  const id = event.record_id ? encodeURIComponent(event.record_id) : '';
  const detail = auditDetail(event);
  switch (event.object_type) {
    case 'approval': return id ? `approvals/${id}` : 'approvals';
    case 'claim': return id ? `claims/${id}` : 'claims';
    case 'stock_report': return id ? `reports/${id}` : 'reports';
    case 'user': case 'user_threshold': case 'threshold': return 'team';
    case 'setting': return 'buyers/settings';
    case 'inventory': { const lot = textOf(detail.lot); return lot ? `inventory/${encodeURIComponent(lot)}` : 'inventory'; }
    case 'rfq': return id ? `procurement/board/rfq:${id}` : 'procurement';
    case 'bid': return id ? `procurement/board/bid:${id}` : 'procurement';
    case 'po': case 'purchase_order': return id ? `procurement/board/order:${id}` : 'procurement';
    case 'lot': return id ? `procurement/board/lot:${id}` : 'procurement';
    case 'shipment': return id ? `procurement/tracking/${id}` : 'procurement/tracking';
    case 'supplier': return id ? `procurement/suppliers/${id}` : 'procurement';
    case 'buyer': return id ? `buyers/${id}` : 'buyers';
    default: return null;
  }
}

/** Record kinds for the audit filter. Each kind lists every erp_audit_events.object_type it covers: audit() stores the
 * explicit objectType or, when none is given, the action's prefix (so quotes sent are `sales`, supervisor limits are
 * `user_threshold`). The server filters one object type per read, so a kind with several types is several reads,
 * merged (mergeAuditPages). tests/audit-text.test.ts checks every type the server writes is covered. */
export const AUDIT_KINDS: [string, string, string, string[]][] = [
  ['approval', 'Approvals', 'منظوریاں', ['approval']],
  ['rfq', 'Price requests and awards', 'قیمت کی درخواستیں اور ایوارڈ', ['rfq']],
  ['bid', 'Bids', 'بولیاں', ['bid']],
  ['po', 'Purchase orders', 'خریداری آرڈر', ['po']],
  ['shipment', 'Shipments and tracking', 'کھیپیں اور ٹریکنگ', ['shipment', 'tracking']],
  ['supplier', 'Suppliers', 'سپلائرز', ['supplier']],
  ['lot', 'Arrivals and receipts', 'آمد اور وصولی', ['lot', 'receipt']],
  ['inspection', 'Inspections, issues and photos', 'معائنے، مسائل اور تصاویر', ['inspection', 'issue', 'photo']],
  ['claim', 'Claims', 'دعوے', ['claim']],
  ['roll', 'Roll inspections', 'رول کی جانچ', ['roll']],
  ['inventory', 'Stock movements', 'اسٹاک کی نقل و حرکت', ['inventory']],
  ['product', 'Materials', 'مٹیریل', ['product']],
  ['stock_query', 'Stock queries', 'اسٹاک کی دریافتیں', ['stock_query']],
  ['stock_issue', 'Stock issues', 'اسٹاک کے مسائل', ['stock_issue']],
  ['stock_report', 'Supervisor reports', 'سپروائزر رپورٹیں', ['stock_report']],
  ['dispatch', 'Dispatches', 'ڈسپیچز', ['dispatch']],
  ['buyer', 'Buyers and ratings', 'خریدار اور درجہ بندی', ['buyer', 'buyer_rating']],
  ['quotation', 'Buyer requests, quotations and sales', 'خریدار کی درخواستیں، قیمتیں اور فروخت', ['buyer_rfq', 'quotation', 'sales', 'sale']],
  ['invoice', 'Invoices and payments', 'انوائسز اور ادائیگیاں', ['invoice', 'payment']],
  ['user', 'Team members and their limits', 'ٹیم کے ارکان اور ان کی حدیں', ['user', 'user_threshold']],
  ['setting', 'Settings and factory limits', 'ترتیبات اور فیکٹری کی حدیں', ['setting', 'threshold']],
];
/** The stored object types a filter kind covers; a kind not in the list (an old link) is read as one stored type. */
export const kindTypes = (kind: string) => AUDIT_KINDS.find(([key]) => key === kind)?.[3] ?? (kind ? [kind] : []);

/** Audit log filters as kept in the URL hash: `#/admin-activity/audit/<this>`. Dates are factory days (YYYY-MM-DD). */
export interface AuditFilter { person: string; kind: string; record: string; from: string; to: string }
export const NO_AUDIT_FILTER: AuditFilter = { person: '', kind: '', record: '', from: '', to: '' };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export function auditFilterFromHash(value: string): AuditFilter {
  const params = new URLSearchParams(value || '');
  const get = (key: string) => (params.get(key) || '').trim();
  const day = (key: string) => (DAY.test(get(key)) ? get(key) : '');
  return { person: get('person'), kind: get('kind'), record: get('record'), from: day('from'), to: day('to') };
}
/** The hash segment for a filter: no `/`, empty when nothing is filtered. */
export function auditFilterToHash(filter: AuditFilter): string {
  const params = new URLSearchParams();
  for (const key of ['person', 'kind', 'record', 'from', 'to'] as const) if (filter[key]) params.set(key, filter[key]);
  return params.toString();
}
// The factory works on Asia/Karachi time (UTC+5, no daylight saving): a day starts at 00:00 there.
const KARACHI_OFFSET = 5 * 3600000;
const dayStart = (day: string) => { const [y, m, d] = day.split('-').map(Number); return Date.UTC(y, m - 1, d) - KARACHI_OFFSET; };
/** The existing /api/erp/admin/audit query parameters for a filter (actor, objectType, objectId, from, to, before),
 * for one stored object type (default: the kind itself when it is a single type). */
export function auditQuery(filter: AuditFilter, before?: string, objectType = kindTypes(filter.kind).length === 1 ? kindTypes(filter.kind)[0] : filter.kind): string {
  const query = new URLSearchParams();
  if (objectType) query.set('objectType', objectType);
  if (filter.person) query.set('actor', filter.person);
  if (filter.record) query.set('objectId', filter.record);
  if (filter.from) query.set('from', String(dayStart(filter.from)));
  if (filter.to) query.set('to', String(dayStart(filter.to) + 86400000 - 1));
  if (before) query.set('before', before);
  return query.toString();
}

/** One read per stored object type the filter's kind covers (one read when no kind is chosen). */
export function auditQueries(filter: AuditFilter, before?: string): string[] {
  const types = kindTypes(filter.kind);
  return types.length ? types.map(type => auditQuery(filter, before, type)) : [auditQuery(filter, before, '')];
}

export interface AuditPage { events: AuditEvent[]; next: string | null }
/** Merges pages read for several object types into one page in the server's own order (newest first, then id
 * descending). The cursor is the last row shown, so "Load older" reads every type again from there and nothing is
 * skipped or shown twice. */
export function mergeAuditPages(pages: AuditPage[], limit = 100): AuditPage {
  const seen = new Set<string>();
  const all = pages.flatMap(page => page.events || []).filter(event => !seen.has(event.id) && seen.add(event.id))
    .sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  const events = all.slice(0, limit), last = events.at(-1);
  const more = all.length > limit || pages.some(page => !!page.next);
  return { events, next: more && last ? `${last.created_at}:${last.id}` : null };
}
