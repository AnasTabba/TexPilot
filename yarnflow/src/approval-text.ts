/** Words for an approval request on the admin's Approvals page, in English and Urdu. Pure (no React), unit tested in
 * tests/approval-text.test.ts. Display only: the stored request and its evidence are never changed here.
 *
 * Why this exists: the evidence and proposed change of a request arrive as nested objects (an escalated rejection
 * carries its inspection, issues and photos; a claim its claim row; a purchase award the bid and supplier). React cannot
 * draw an object, and on 19 Dec one such approval blanked the whole app. Every value here comes out as a string. */
import { isolate } from './shared/bidi.ts';
import { displayText } from './shared/display-text.ts';
import { kg, money } from './figures.ts';

export type Translate = (english: string, urdu?: string) => string;
export interface ApprovalFact { label: string; value: string }

type Format = 'text' | 'grams' | 'milli' | 'minor' | 'count' | 'date' | 'code';
// Known fields of every approval kind's evidence and proposed change (server: quality, stock, dispatch, procurement).
// Anything not listed is left out: ids, versions, currency and unit codes, automation gates, unknown fields.
const FIELDS: Record<string, [Format, string, string]> = {
  // Quantities: milli-units of the record's own unit (kg unless it says tonne), grams of stock, minor units of money.
  accepted_milli: ['milli', 'Accepted', 'منظور'], rejected_milli: ['milli', 'Rejected', 'مسترد'], quantity_milli: ['milli', 'Quantity', 'مقدار'],
  quantityMilli: ['milli', 'New quantity', 'نئی مقدار'], fromQuantityMilli: ['milli', 'Quantity before', 'پہلے کی مقدار'], arrivedQuantityMilli: ['milli', 'Arrived', 'پہنچا'],
  currentGrams: ['grams', 'Stock now', 'موجودہ اسٹاک'], deltaGrams: ['grams', 'Change', 'تبدیلی'], balanceGrams: ['grams', 'Stock after', 'بعد میں اسٹاک'],
  differenceGrams: ['grams', 'Difference', 'فرق'], thresholdGrams: ['grams', 'Limit', 'حد'], correctionGrams: ['grams', 'Correction', 'درستگی'],
  calculated_minor: ['minor', 'Worked-out claim', 'حساب شدہ دعویٰ'], adjusted_minor: ['minor', 'Adjusted claim', 'ترمیم شدہ دعویٰ'], claimMinor: ['minor', 'Claim', 'دعویٰ'],
  totalMinor: ['minor', 'Total', 'کل رقم'], total_minor: ['minor', 'Order total', 'آرڈر کی کل رقم'], price_minor: ['minor', 'Price', 'قیمت'], po_rate_minor: ['minor', 'Rate', 'ریٹ'],
  // Words as stored.
  product: ['text', 'Material', 'مال'], product_name: ['text', 'Material', 'مال'], supplier: ['text', 'Supplier', 'سپلائر'], supplier_name: ['text', 'Supplier', 'سپلائر'],
  lot: ['text', 'Batch', 'بیچ'], lot_reference: ['text', 'Batch', 'بیچ'], order_reference: ['text', 'Order', 'آرڈر'], reference: ['text', 'Reference', 'حوالہ'],
  title: ['text', 'Title', 'عنوان'], note: ['text', 'Note', 'نوٹ'], description: ['text', 'Description', 'تفصیل'], rejection_reason: ['text', 'Reason', 'وجہ'],
  reason: ['text', 'Reason', 'وجہ'], correctionReason: ['text', 'Reason for the correction', 'درستگی کی وجہ'], payment_terms: ['text', 'Payment terms', 'ادائیگی کی شرائط'],
  // Lists read as a count; dates as a factory day; codes as words.
  issues: ['count', 'Issues', 'مسائل'], photos: ['count', 'Photos', 'تصاویر'], delivery_at: ['date', 'Delivery', 'ترسیل'],
  stage: ['code', 'Stage', 'مرحلہ'], kind: ['code', 'Kind', 'قسم'], status: ['code', 'Status', 'حالت'], outcome: ['code', 'Outcome', 'نتیجہ'], severity: ['code', 'Severity', 'شدت'],
};
const CODES: Record<string, [string, string]> = {
  raw: ['Raw material', 'خام مال'], wip: ['Work in progress', 'زیرِ تیاری'], finished: ['Finished stock', 'تیار اسٹاک'],
  open: ['Open', 'کھلا'], pending: ['Pending', 'زیرِ التوا'], pending_approval: ['Waiting for approval', 'منظوری کا منتظر'], approved: ['Approved', 'منظور'],
  rejected: ['Rejected', 'مسترد'], decided: ['Decided', 'فیصلہ شدہ'], confirmed: ['Confirmed', 'تصدیق شدہ'], dismissed: ['Dismissed', 'خارج'], escalated: ['Sent to the admin', 'ایڈمن کو بھیجا گیا'],
  return: ['Return', 'واپسی'], replacement: ['Replacement', 'تبدیلی'], claim: ['Claim', 'دعویٰ'],
  minor: ['Minor', 'معمولی'], major: ['Major', 'بڑا'], critical: ['Critical', 'سنگین'],
  write_off: ['Write-off', 'ضائع شدہ'], adjustment: ['Adjustment', 'درستگی'], shortage: ['Shortage', 'کمی'], mismatch: ['Mismatch', 'فرق'],
};
const dayFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', dateStyle: 'medium' });
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const plainObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

function formatted(format: Format, value: unknown, t: Translate, currency: string, unit: string): string {
  switch (format) {
    case 'count': return Array.isArray(value) ? String(value.length) : '';
    case 'grams': return finite(value) ? kg(value) : '';
    case 'minor': return finite(value) ? money(value, currency) : '';
    case 'milli': return finite(value) ? (unit === 'kg' ? kg(value) : `${new Intl.NumberFormat('en', { maximumFractionDigits: 3 }).format(value / 1000)} ${unit}`) : '';
    case 'date': return finite(value) ? dayFormat.format(value) : '';
    case 'code': { const code = displayText(value); return CODES[code] ? t(...CODES[code]) : code.replace(/_/g, ' '); }
    default: return displayText(value).trim();
  }
}

/** The named facts in a request's evidence or proposed change, as words and figures: kg, money in `currency`, lists as
 * a count. Nested records are read for their known fields (two levels down); a named record with a name reads as that
 * name (a supplier). Ids, versions and unknown fields are left out; a fact shown twice is shown once. */
export function approvalFacts(value: unknown, t: Translate, currency: string): ApprovalFact[] {
  const facts: ApprovalFact[] = [];
  const add = (label: string, text: string) => { if (text && !facts.some(fact => fact.label === label && fact.value === text)) facts.push({ label, value: text }); };
  const read = (record: Record<string, unknown>, depth: number) => {
    const unit = record.unit === 'tonne' ? 'tonne' : 'kg';
    for (const [key, item] of Object.entries(record)) {
      const field = FIELDS[key];
      if (plainObject(item)) {
        if (field && typeof item.name === 'string') add(t(field[1], field[2]), item.name.trim());
        else if (depth < 2) read(item, depth + 1);
        continue;
      }
      if (!field) continue;
      add(t(field[1], field[2]), formatted(field[0], item, t, currency, unit));
    }
  };
  if (plainObject(value)) read(value, 0);
  return facts;
}

/** Who raised the request: a team member by name (removed people included), the system for automatic work, or
 * nobody known (the name list has not loaded, or the person is not in it). */
export type Requester = { kind: 'person'; name: string } | { kind: 'system' } | { kind: 'unknown' };
export function approvalRequester(requestedBy: unknown, names: Record<string, string>): Requester {
  const id = displayText(requestedBy);
  if (!id) return { kind: 'unknown' };
  if (id.startsWith('system:')) return { kind: 'system' };
  const name = displayText(names[id]).trim();
  return name ? { kind: 'person', name } : { kind: 'unknown' };
}

/** "Saima asks to approve Escalation for PKR 1,250.00." The kind and amount are already words. In Urdu the name and the
 * amount are isolated so they keep their own order on the right-to-left line. */
export function approvalSentence(requester: Requester, kind: string, amount: string, language: 'en' | 'ur'): string {
  if (language === 'ur') {
    const what = `${isolate(kind)}، ${isolate(amount)}`;
    if (requester.kind === 'person') return `${isolate(requester.name)} نے منظوری مانگی ہے: ${what}۔`;
    if (requester.kind === 'system') return `خودکار طور پر درج درخواست: ${what}۔`;
    return `منظوری درکار ہے: ${what}۔`;
  }
  if (requester.kind === 'person') return `${requester.name} asks to approve ${kind} for ${amount}.`;
  if (requester.kind === 'system') return `Raised automatically: ${kind} for ${amount}.`;
  return `Approval needed: ${kind} for ${amount}.`;
}
