/** The factory admin's day (22 Dec): what a decision on an approval request or a claim means, in English and Urdu,
 * worked out from the request's own evidence (server: each approval handler's describe). Pure (no React), unit tested in
 * tests/admin-day.test.ts. Display only: nothing here changes what is sent; the server checks every decision again.
 *
 * Every value is read defensively (the evidence is nested JSON from several modules): a missing field leaves its row
 * out, it never throws, so one odd request cannot blank the queue. */
import { isolate } from './shared/bidi.ts';
import { displayText } from './shared/display-text.ts';
import { kg, money } from './figures.ts';

export type Lang = 'en' | 'ur';
/** One summary row: label, big value, a small line under it, and whether that line is a warning. */
export type BriefRow = [string, string, string?, 'bad'?];
export interface ApprovalBrief {
  /** What is asked, in a few words ("Write off 25 kg of LOT-1024"). */
  headline: string;
  rows: BriefRow[];
  /** What happens if it is approved, and if it is rejected. */
  ifApproved: string;
  ifRejected: string;
  /** Reasons to reject, tappable; each at least 5 characters (the server's minimum). */
  reasons: string[];
  /** The line shown once it is decided. */
  approved: string;
  rejected: string;
}

const pick = (language: Lang, en: string, ur: string) => (language === 'ur' ? ur : en);
// A value inside an Urdu sentence keeps its own order, and a code never breaks at its hyphen.
const v = (text: string, language: Lang) => (language === 'ur' ? isolate(text.replace(/-/g, '\u2011')) : text);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const str = (value: unknown) => displayText(value).trim();
const day = (time: number | null, language: Lang) => (time === null ? '' : new Intl.DateTimeFormat(language === 'ur' ? 'ur-PK-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Karachi' }).format(time));
const quantity = (milli: number | null, unit: string) => (milli === null ? '' : unit === 'kg' || !unit ? kg(milli) : `${new Intl.NumberFormat('en', { maximumFractionDigits: 3 }).format(milli / 1000)} ${unit}`);
const less = (grams: number) => kg(Math.abs(grams));
const stageWords = (stage: string, language: Lang) => stage === 'finished' ? pick(language, 'finished stock', 'تیار اسٹاک') : stage === 'wip' ? pick(language, 'work in progress', 'زیرِ تیاری') : pick(language, 'raw material', 'خام مال');

/** The brief for one pending approval request: `row` is the list row (type, amount, threshold, unit, currency), `object`
 * the request's detail (`GET /erp/approvals/<id>` .object). Unknown kinds get a plain brief from the amount. */
export function approvalBrief(row: { type: string; amount: number; threshold: number | null; unit: string; currency?: string | null }, object: unknown, fallbackCurrency: string, language: Lang): ApprovalBrief {
  const o = obj(object), evidence = obj(o.evidence), proposed = obj(o.proposed);
  const currency = str(o.currency) || str(row.currency) || fallbackCurrency;
  const amountText = row.unit === 'minor' ? money(row.amount, currency) : kg(row.amount);
  const limitText = row.threshold === null ? '' : row.unit === 'minor' ? money(row.threshold, currency) : kg(row.threshold);
  const overLimit = limitText ? pick(language, `Over the ${limitText} limit`, `${v(limitText, language)} کی حد سے زیادہ`) : '';
  switch (row.type) {
    case 'purchase_award': {
      const rfq = obj(evidence.rfq), bid = obj(evidence.bid), supplier = str(obj(evidence.supplier).name) || str(bid.supplier_name);
      const unit = str(rfq.unit) || 'kg', goods = quantity(num(rfq.quantity_milli), unit), title = str(rfq.title);
      const total = num(proposed.totalMinor) ?? row.amount, rate = num(bid.price_minor), delivery = num(bid.delivery_at);
      return {
        headline: pick(language, `Order ${goods} of ${title} from ${supplier}`, `${v(supplier, language)} سے ${v(title, language)} کا ${v(goods, language)} آرڈر`),
        rows: [
          [pick(language, 'Supplier', 'سپلائر'), supplier, rate === null ? undefined : pick(language, `at ${money(rate, currency)} a ${unit}`, `${v(money(rate, currency), language)} فی ${unit === 'kg' ? 'کلو' : unit}`)],
          [pick(language, 'Total', 'کل رقم'), money(total, currency), overLimit],
          ...(delivery === null ? [] : [[pick(language, 'Delivery', 'ترسیل'), day(delivery, language), str(bid.payment_terms) ? v(str(bid.payment_terms), language) : undefined] as BriefRow]),
        ],
        ifApproved: pick(language, `A purchase order goes to ${supplier} for ${money(total, currency)}. The purchase manager is told.`, `${v(supplier, language)} کو ${v(money(total, currency), language)} کا خریداری آرڈر جائے گا۔ پرچیز مینیجر کو اطلاع ملے گی۔`),
        ifRejected: pick(language, 'No order is placed. The purchase manager is told why.', 'کوئی آرڈر نہیں دیا جائے گا۔ پرچیز مینیجر کو وجہ بتائی جائے گی۔'),
        reasons: language === 'ur' ? ['قیمت بہت زیادہ ہے', 'مزید بولیاں منگوائیں', 'ابھی اس کی ضرورت نہیں'] : ['The price is too high', 'Ask for more bids first', 'Not needed this month'],
        approved: pick(language, `Approved: the order to ${supplier} for ${money(total, currency)} is placed.`, `منظور: ${v(supplier, language)} کو ${v(money(total, currency), language)} کا آرڈر دے دیا گیا۔`),
        rejected: pick(language, `Rejected: no order to ${supplier}. The purchase manager is told.`, `مسترد: ${v(supplier, language)} کو آرڈر نہیں دیا گیا۔ پرچیز مینیجر کو اطلاع مل گئی۔`),
      };
    }
    case 'po_change': {
      const order = obj(evidence.order), reference = str(order.reference) || str(o.label), supplier = str(order.supplier);
      const from = num(proposed.fromQuantityMilli) ?? num(order.quantity_milli), to = num(proposed.quantityMilli);
      return {
        headline: pick(language, `Change order ${reference} to ${quantity(to, 'kg')}`, `آرڈر ${v(reference, language)} کو ${v(quantity(to, 'kg'), language)} کریں`),
        rows: [
          [pick(language, 'Order', 'آرڈر'), reference, supplier || undefined],
          [pick(language, 'Quantity', 'مقدار'), quantity(to, 'kg'), pick(language, `was ${quantity(from, 'kg')}`, `پہلے ${v(quantity(from, 'kg'), language)}`)],
          [pick(language, 'New total', 'نئی کل رقم'), amountText, overLimit],
        ],
        ifApproved: pick(language, `Order ${reference} changes to ${quantity(to, 'kg')}. The supplier sees the new quantity.`, `آرڈر ${v(reference, language)} ${v(quantity(to, 'kg'), language)} ہو جائے گا۔ سپلائر کو نئی مقدار نظر آئے گی۔`),
        ifRejected: pick(language, `Order ${reference} stays at ${quantity(from, 'kg')}.`, `آرڈر ${v(reference, language)} ${v(quantity(from, 'kg'), language)} ہی رہے گا۔`),
        reasons: language === 'ur' ? ['پرانی مقدار کافی ہے', 'پہلے سپلائر سے بات کریں'] : ['The old quantity is enough', 'Talk to the supplier first'],
        approved: pick(language, `Approved: order ${reference} is now ${quantity(to, 'kg')}.`, `منظور: آرڈر ${v(reference, language)} اب ${v(quantity(to, 'kg'), language)} ہے۔`),
        rejected: pick(language, `Rejected: order ${reference} stays at ${quantity(from, 'kg')}.`, `مسترد: آرڈر ${v(reference, language)} ${v(quantity(from, 'kg'), language)} ہی رہا۔`),
      };
    }
    case 'inventory_adjustment':
    case 'dispatch_stock_issue': {
      const batch = str(evidence.lot), product = str(evidence.product), stage = stageWords(str(evidence.stage), language);
      const delta = num(proposed.deltaGrams) ?? 0, now = num(evidence.currentGrams), after = num(proposed.balanceGrams);
      const why = str(evidence.reason) || str(evidence.correctionReason) || str(evidence.description);
      const issue = row.type === 'dispatch_stock_issue';
      const change = delta < 0 ? pick(language, `${less(delta)} off`, `${v(less(delta), language)} کمی`) : delta > 0 ? pick(language, `${less(delta)} added`, `${v(less(delta), language)} اضافہ`) : pick(language, 'No change', 'کوئی تبدیلی نہیں');
      const move = delta < 0 ? pick(language, `${less(delta)} comes off batch ${batch} now`, `بیچ ${v(batch, language)} سے ابھی ${v(less(delta), language)} کم ہو جائے گا`) : pick(language, `${less(delta)} is added to batch ${batch} now`, `بیچ ${v(batch, language)} میں ابھی ${v(less(delta), language)} شامل ہو جائے گا`);
      return {
        headline: delta < 0 ? pick(language, `Take ${less(delta)} off ${batch}`, `${v(batch, language)} سے ${v(less(delta), language)} کم کریں`) : pick(language, `Add ${less(delta)} to ${batch}`, `${v(batch, language)} میں ${v(less(delta), language)} شامل کریں`),
        rows: [
          [pick(language, 'Change', 'تبدیلی'), change, why ? v(why, language) : undefined],
          [pick(language, 'Batch', 'بیچ'), batch, [product && v(product, language), stage].filter(Boolean).join(language === 'ur' ? '، ' : ', ')],
          ...(after === null ? [] : [[pick(language, 'Stock after', 'بعد میں اسٹاک'), kg(after), now === null ? undefined : pick(language, `${kg(now)} now`, `ابھی ${v(kg(now), language)}`)] as BriefRow]),
          ...(overLimit ? [[pick(language, 'Your limit', 'آپ کی حد'), limitText, pick(language, 'Over the supervisor’s limit, so it waits for you', 'سپروائزر کی حد سے زیادہ، اس لیے آپ کا منتظر')] as BriefRow] : []),
        ],
        ifApproved: pick(language, `${move}, in the stock and its history.`, `${move}، اسٹاک اور اس کی تاریخ میں۔`),
        ifRejected: now === null ? pick(language, 'The stock stays as it is. The supervisor is told why.', 'اسٹاک جیسا ہے ویسا رہے گا۔ سپروائزر کو وجہ بتائی جائے گی۔')
          : pick(language, `The stock stays at ${kg(now)}. The supervisor is told why.`, `اسٹاک ${v(kg(now), language)} ہی رہے گا۔ سپروائزر کو وجہ بتائی جائے گی۔`),
        reasons: language === 'ur'
          ? ['پہلے دوبارہ گنتی کریں', issue ? 'لوڈ دوبارہ تولیں' : 'خراب کارٹن سپلائر کو واپس کریں', 'تفصیل کافی نہیں']
          : ['Count it again first', issue ? 'Weigh the load again' : 'Send the damaged cartons back to the supplier', 'Not enough detail to decide'],
        approved: delta < 0 ? pick(language, `Approved: ${less(delta)} taken off batch ${batch}.`, `منظور: بیچ ${v(batch, language)} سے ${v(less(delta), language)} کم کر دیا گیا۔`)
          : pick(language, `Approved: ${less(delta)} added to batch ${batch}.`, `منظور: بیچ ${v(batch, language)} میں ${v(less(delta), language)} شامل کر دیا گیا۔`),
        rejected: pick(language, `Rejected: batch ${batch} stays as it is. The supervisor is told.`, `مسترد: بیچ ${v(batch, language)} جیسا تھا ویسا رہا۔ سپروائزر کو اطلاع مل گئی۔`),
      };
    }
    case 'escalation': {
      const inspection = obj(evidence.inspection), batch = str(o.label), supplier = str(inspection.supplier), product = str(inspection.product);
      const unit = str(inspection.unit) || 'kg', rejected = quantity(num(inspection.rejected_milli), unit), claim = num(obj(proposed.confirm).claimMinor) ?? row.amount;
      const issues = Array.isArray(evidence.issues) ? evidence.issues.map(item => obj(item)).filter(item => str(item.type) || str(item.description)) : [];
      const first = issues[0] ?? {}, why = str(first.type) || str(inspection.rejection_reason) || str(inspection.note);
      const whyMore = [str(first.description) && v(str(first.description), language), issues.length > 1 ? pick(language, `${issues.length} issues found`, `${issues.length} مسائل ملے`) : ''].filter(Boolean).join(language === 'ur' ? '؛ ' : '; ');
      return {
        headline: pick(language, `Confirm the rejection of ${rejected} from ${supplier}`, `${v(supplier, language)} کے ${v(rejected, language)} کی رد کی تصدیق`),
        rows: [
          [pick(language, 'Rejected', 'مسترد'), rejected, [batch, product].filter(Boolean).map(text => v(text, language)).join(language === 'ur' ? '، ' : ', ')],
          [pick(language, 'Why', 'وجہ'), why || pick(language, 'No reason written', 'کوئی وجہ نہیں لکھی'), whyMore || undefined],
          [pick(language, 'Claim', 'دعویٰ'), money(claim, currency), pick(language, `from ${supplier}, at the order’s rate`, `${v(supplier, language)} سے، آرڈر کے ریٹ پر`)],
        ],
        ifApproved: pick(language, `The rejection stands and a claim of ${money(claim, currency)} against ${supplier} opens under Claims.`, `رد برقرار رہے گا اور ${v(supplier, language)} کے خلاف ${v(money(claim, currency), language)} کا دعویٰ دعووں میں کھل جائے گا۔`),
        ifRejected: pick(language, `The rejection is dropped: the ${rejected} goes back for another inspection. No claim is made.`, `رد ختم ہو جائے گا: ${v(rejected, language)} دوبارہ معائنے کے لیے جائے گا۔ کوئی دعویٰ نہیں ہوگا۔`),
        reasons: language === 'ur' ? ['دوبارہ معائنہ کریں', 'نمونہ بہت چھوٹا تھا', 'سپلائر نے پہلے ہی حل مان لیا'] : ['Inspect it again', 'The sample was too small', 'The supplier already agreed a fix'],
        approved: pick(language, `Approved: the claim of ${money(claim, currency)} against ${supplier} is open under Claims.`, `منظور: ${v(supplier, language)} کے خلاف ${v(money(claim, currency), language)} کا دعویٰ دعووں میں کھل گیا۔`),
        rejected: pick(language, `Rejected: ${batch} goes back for another inspection.`, `مسترد: ${v(batch, language)} دوبارہ معائنے کے لیے بھیج دیا گیا۔`),
      };
    }
    case 'claim': {
      const claim = obj(evidence.claim), supplier = str(claim.supplier_name), batch = str(claim.lot_reference) || str(o.label);
      const amount = num(proposed.claimMinor) ?? row.amount;
      return {
        headline: pick(language, `Claim ${money(amount, currency)} from ${supplier}`, `${v(supplier, language)} سے ${v(money(amount, currency), language)} کا دعویٰ`),
        rows: [
          [pick(language, 'Claim', 'دعویٰ'), money(amount, currency), overLimit],
          [pick(language, 'Rejected', 'مسترد'), quantity(num(claim.rejected_milli), str(claim.unit) || 'kg'), [batch, str(claim.product_name)].filter(Boolean).map(text => v(text, language)).join(language === 'ur' ? '، ' : ', ')],
          [pick(language, 'Supplier', 'سپلائر'), supplier],
        ],
        ifApproved: pick(language, 'The claim opens under Claims, where you choose money back, a return or a replacement.', 'دعویٰ دعووں میں کھل جائے گا، جہاں آپ رقم کی واپسی، مال کی واپسی یا تبدیلی چنیں گے۔'),
        ifRejected: pick(language, `No claim is made against ${supplier}.`, `${v(supplier, language)} کے خلاف کوئی دعویٰ نہیں ہوگا۔`),
        reasons: language === 'ur' ? ['رقم بہت کم ہے', 'سپلائر سے پہلے بات کریں'] : ['The amount is too small to chase', 'Talk to the supplier first'],
        approved: pick(language, `Approved: the claim against ${supplier} is open under Claims.`, `منظور: ${v(supplier, language)} کے خلاف دعویٰ دعووں میں کھل گیا۔`),
        rejected: pick(language, `Rejected: no claim against ${supplier}.`, `مسترد: ${v(supplier, language)} کے خلاف کوئی دعویٰ نہیں۔`),
      };
    }
    default:
      return {
        headline: str(o.label) || amountText, rows: [[pick(language, 'Amount', 'رقم'), amountText, overLimit]],
        ifApproved: pick(language, 'The change goes ahead.', 'تبدیلی لاگو ہو جائے گی۔'), ifRejected: pick(language, 'Nothing changes.', 'کچھ نہیں بدلے گا۔'),
        reasons: language === 'ur' ? ['مزید تفصیل درکار ہے'] : ['More detail is needed'],
        approved: pick(language, 'Approved.', 'منظور۔'), rejected: pick(language, 'Rejected.', 'مسترد۔'),
      };
  }
}

export type ClaimOutcome = 'claim' | 'return' | 'replacement';
/** What settling a claim one way means, for the summary and the line afterwards. `amountMinor` is what is claimed
 * (the worked-out amount unless the admin changed it). */
export function claimBrief(claim: { supplier_name: string; product_name: string; lot_reference: string; rejected_milli: number; unit?: string }, outcome: ClaimOutcome, amountMinor: number, currency: string, language: Lang) {
  const supplier = claim.supplier_name, goods = quantity(claim.rejected_milli, claim.unit || 'kg'), batch = claim.lot_reference;
  const what = outcome === 'claim'
    ? pick(language, `${supplier} pays back ${money(amountMinor, currency)}`, `${v(supplier, language)} ${v(money(amountMinor, currency), language)} واپس کرے گا`)
    : outcome === 'return'
      ? pick(language, `The ${goods} goes back to ${supplier}`, `${v(goods, language)} ${v(supplier, language)} کو واپس جائے گا`)
      : pick(language, `${supplier} sends ${goods} again`, `${v(supplier, language)} دوبارہ ${v(goods, language)} بھیجے گا`);
  return {
    what,
    note: pick(language, `The purchase manager is told, to arrange it with ${supplier}. A decided claim cannot be changed.`, `پرچیز مینیجر کو اطلاع ملے گی تاکہ وہ ${v(supplier, language)} سے طے کرے۔ فیصلہ شدہ دعویٰ بدلا نہیں جا سکتا۔`),
    done: pick(language, `Settled: ${what} (batch ${batch}).`, `طے ہو گیا: ${what} (بیچ ${v(batch, language)})۔`),
  };
}

/** A PIN for a new person or a reset that nobody has to think up: four random digits, never on the server's weak list
 * (same digits, straight runs, the common PINs). The person replaces it at their first sign-in. `random` is for tests. */
// The same rule as the server's weakPin (server/auth.mjs; tests/admin-day.test.ts compares all 10,000 PINs).
const COMMON_PINS = new Set(['1234', '1111', '0000', '1212', '7777', '1004', '2000', '4444', '2222', '6969', '9999', '3333', '5555', '6666', '1122', '1313', '8888', '4321', '2001', '1010']);
export function weakPin(pin: string) {
  if (!/^\d{4}$/.test(pin) || COMMON_PINS.has(pin)) return true;
  const steps = new Set([1, 2, 3].map(i => Number(pin[i]) - Number(pin[i - 1])));
  return steps.size === 1 && [0, 1, -1].includes([...steps][0]);
}
export function makePin(random: () => number = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32) {
  for (;;) {
    const pin = String(Math.floor(random() * 10_000)).padStart(4, '0');
    if (!weakPin(pin)) return pin;
  }
}

/** Who did how much in a list of audit events (people only, not the system), most active first. */
export function peopleIn(events: { actor_id?: string | null }[], names: Record<string, string>) {
  const counts = new Map<string, number>();
  for (const event of events) {
    const id = event.actor_id;
    if (!id || id.startsWith('system:') || !names[id]) continue;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return [...counts].map(([id, count]) => ({ id, name: names[id], count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
