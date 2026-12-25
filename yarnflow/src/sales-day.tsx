import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { keepCodes } from './shared/codes';
import { Banknote, BadgeCheck, Ban, CheckCheck, LoaderCircle, MessageCircle, Phone, Receipt, Send, TriangleAlert, UserRound } from 'lucide-react';
import { isolate } from './shared/bidi';
import { useForgetKept, useKeptDraft, useKeptRequestId } from './shared/kept-draft';
import { errorMessage, refused } from './shared/forms';
import { useLanguage } from './shared/i18n';
import { ChoiceTiles } from './shared/ui';
import { InterventionField, kg, money } from './PortalCommon';
import { fixedInput } from './erp-client';
import type { Member } from './inventory-client';
import { quoteMaterial } from './quote-material';
import './inspect-delivery.css';
import './sales-day.css';

// The sales manager's day on one screen per job (22 Dec): prices and terms start from the buyer's last order or the
// accepted quote, amounts use the number keypad, and a "You are sending" summary sits above the one button that
// saves. Every create keeps its request id across an idle lock (kept-draft.ts), so a send whose answer was lost is
// saved once when it is pressed again. Money stays in paisa, worked out as the server does (sales.mjs lineAmount, taxOf).

type Lang = 'en' | 'ur';
export type OrderTerms = { quantity_milli: number; unit: string; price_minor: number; currency: string; payment_terms: string; credit_days: number; specifications?: string; requested_delivery_at?: number };
type Order = { id: string; buyer_id: string; reference: string; status: string; terms_snapshot: string; created_at: number };
type SaleLine = { sales_order_id: string; product_id: string | null; product_name: string | null };
export type LastSale = { priceMinor: number; currency: string; unit: string; creditDays: number; paymentTerms: string; productId: string; reference: string; at: number };

const owner = ['sales_manager'] as const;
const day = 86_400_000;
const parseTerms = (order: Order): OrderTerms | null => { try { return JSON.parse(order.terms_snapshot) as OrderTerms; } catch { return null; } };

/** The buyer's newest sale that was not cancelled, preferring the same unit: its rate, credit and material. */
export function lastSale(orders: Order[], lines: SaleLine[], buyerId: string, unit?: string): LastSale | null {
  const mine = orders.filter(order => order.buyer_id === buyerId && order.status !== 'cancelled').sort((a, b) => b.created_at - a.created_at)
    .map(order => ({ order, terms: parseTerms(order) })).filter((row): row is { order: Order; terms: OrderTerms } => !!row.terms && Number.isSafeInteger(row.terms.price_minor));
  const found = (unit && mine.find(row => row.terms.unit === unit)) || mine[0];
  if (!found) return null;
  return { priceMinor: found.terms.price_minor, currency: found.terms.currency, unit: found.terms.unit, creditDays: found.terms.credit_days, paymentTerms: found.terms.payment_terms,
    productId: lines.find(line => line.sales_order_id === found.order.id && line.product_id)?.product_id ?? '', reference: found.order.reference, at: found.order.created_at };
}
/** Credit days written in the buyer's own terms ("Net 45 days after delivery" -> 45, "Advance payment" -> 0). */
export function creditDaysIn(terms: string): number | null {
  if (/advance|پیشگی/i.test(terms)) return 0;
  const match = /(\d{1,3})\s*(?:days?|دن)/i.exec(terms);
  return match && Number(match[1]) <= 365 ? Number(match[1]) : null;
}
/** Paisa for a rate and a quantity, as the server works it out: null when it needs rounding. */
export function amountOf(rateMinor: number, quantityMilli: number) {
  const milli = rateMinor * quantityMilli;
  return Number.isSafeInteger(milli) && milli % 1000 === 0 ? milli / 1000 : null;
}
export const taxOf = (subtotal: number, rateBp: number) => Math.floor((subtotal * rateBp + 5000) / 10000);
/** A rate typed in rupees ("1180" or "1,180.50") as paisa, or null. */
export function rateMinorOf(value: string) { try { return fixedInput(value.replace(/,/g, ''), 2, 'Rate'); } catch { return null; } }
export const rateText = (minor: number) => (minor / 100).toFixed(2);
/** "21 Jan 2027" / "21 جنوری 2027", kept in one piece inside an Urdu line. */
export const dateWords = (time: number, language: Lang) => {
  const text = new Intl.DateTimeFormat(language === 'ur' ? 'ur-PK-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Karachi' }).format(time);
  return language === 'ur' ? isolate(text) : text;
};
const quantityWords = (milli: number, unit: string) => `${(milli / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 })} ${unit}`;
/** A value set apart inside an Urdu sentence (money, kg, a code, an English name). */
// In Urdu a code never breaks at its hyphens (INV-2026-0002 stays whole): they become non-breaking hyphens.
const v = (text: string, language: Lang) => (language === 'ur' ? isolate(text.replace(/-/g, '\u2011')) : text);
const dateInput = (time: number) => new Date(time + 5 * 60 * 60_000).toISOString().slice(0, 10);
const dateAtNoon = (value: string) => Date.parse(value + 'T12:00:00+05:00');

/** The last look before something final: what will be saved, in big figures, and one plain line on what happens next. */
export function Summary({ title, rows, note, label }: { title: string; rows: [ReactNode, ReactNode, ReactNode?, 'bad'?][]; note?: ReactNode; label?: string }) {
  return <section className="id-summary sd-summary" aria-label={label ?? title}>
    <h3>{title}</h3>
    <dl>{rows.map(([dt, dd, small, tone], index) => <div key={index}><dt>{dt}</dt><dd><bdi>{keepCodes(dd)}</bdi>{small && <small className={tone ? 'sd-bad' : undefined}>{tone && <TriangleAlert size={16} aria-hidden="true" />}{keepCodes(small)}</small>}</dd></div>)}</dl>
    {note && <p>{keepCodes(note)}</p>}
  </section>;
}
function Problem({ cause }: { cause: unknown }) {
  const { language } = useLanguage();
  return <p className="live-error" role="alert"><TriangleAlert size={20} aria-hidden="true" />{errorMessage(cause, language)}</p>;
}
const Busy = ({ busy, icon }: { busy: boolean; icon: ReactNode }) => busy ? <LoaderCircle className="live-spinning" size={20} aria-hidden="true" /> : <>{icon}</>;

/** Job 1: a quote for a buyer request, sent in one press. The rate starts from what this buyer paid last time, the
 * credit days from the buyer's own terms; the quote is saved and sent with the same kept request id. */
export function QuoteSend({ rfq, currency, taxRateBp, products, last, recent = null, member, onSend }: {
  rfq: { id: string; buyer_name: string; specifications: string; quantity_milli: number; unit: string; requested_delivery_at: number; payment_terms: string };
  currency: string; taxRateBp: number; products: { id: string; name: string; sku?: string }[]; last: LastSale | null; recent?: { productId: string; reference: string } | null; member: Member;
  onSend: (payload: Record<string, unknown>, send: boolean) => Promise<void>;
}) {
  const { t, language } = useLanguage();
  const keep = `sales.quote:${rfq.id}`;
  const forget = useForgetKept();
  const usable = last && last.currency === currency && last.unit === rfq.unit ? last : null;
  const askedDays = creditDaysIn(rfq.payment_terms);
  const [requestId] = useKeptRequestId(`${keep}/requestId`);
  const [rate, setRate] = useKeptDraft(`${keep}/price`, usable ? rateText(usable.priceMinor) : '');
  const [creditDays, setCreditDays] = useKeptDraft(`${keep}/creditDays`, String(askedDays ?? usable?.creditDays ?? 30));
  const [specs, setSpecs] = useKeptDraft(`${keep}/specs`, rfq.specifications), [terms, setTerms] = useKeptDraft(`${keep}/terms`, rfq.payment_terms);
  const [delivery, setDelivery] = useKeptDraft(`${keep}/delivery`, dateInput(rfq.requested_delivery_at));
  // The material starts from the buyer's last order, else the request's own words, the only material or the most recent sale (25 Dec).
  const startMaterial = quoteMaterial({ products, specifications: rfq.specifications, lastProductId: usable?.productId, recentProductId: recent?.productId });
  const [productId, setProductId] = useKeptDraft(`${keep}/productId`, startMaterial.productId);
  const [intervention, setIntervention] = useKeptDraft(`${keep}/intervention`, '');
  const [busy, setBusy] = useState(''), [problem, setProblem] = useState<{ cause: unknown } | null>(null);
  const rateMinor = rateMinorOf(rate), days = /^\d{1,3}$/.test(creditDays) && Number(creditDays) <= 365 ? Number(creditDays) : null;
  const subtotal = rateMinor === null ? null : amountOf(rateMinor, rfq.quantity_milli);
  const deliveryAt = dateAtNoon(delivery);
  const ready = subtotal !== null && days !== null && Number.isFinite(deliveryAt) && specs.trim().length >= 5 && terms.trim().length >= 3;
  async function go(send: boolean, event?: FormEvent) {
    event?.preventDefault();
    if (busy) return;
    if (!ready) { setProblem({ cause: new Error(rateMinor === null ? t('Type the rate per kg first.', 'پہلے فی کلو شرح درج کریں۔') : subtotal === null ? t('This rate and quantity do not give a whole amount in paisa. Change the rate.', 'یہ شرح اور مقدار پیسوں میں پوری رقم نہیں بناتے۔ شرح بدلیں۔') : t('Check the credit days, delivery date and terms.', 'ادھار کے دن، ترسیل کی تاریخ اور شرائط دیکھیں۔')) }); return; }
    setBusy(send ? 'send' : 'draft'); setProblem(null);
    try {
      await onSend({ id: requestId, poId: rfq.id, priceMinor: rateMinor, specifications: specs.trim(), requestedDeliveryAt: deliveryAt, paymentTerms: terms.trim(), creditDays: days, ...(productId ? { productId } : {}), ...(intervention ? { interventionReason: intervention } : {}) }, send);
      forget(keep);
    } catch (cause) { setProblem({ cause }); } finally { setBusy(''); }
  }
  const unit = rfq.unit === 'kg' ? t('kg', 'کلو') : rfq.unit;
  return <form className="live-panel id-form sd-form" aria-label={t('Quote for this request', 'اس درخواست کی قیمت')} onSubmit={event => void go(true, event)} noValidate>
    <h3 className="sd-heading">{t('Your price', 'آپ کی قیمت')}</h3>
    <div className="live-field id-count"><label htmlFor={`sd-rate-${rfq.id}`}>{t(`Rate per ${rfq.unit}, ${currency}`, `فی ${unit} شرح، ${currency}`)}</label>
      <input id={`sd-rate-${rfq.id}`} name="rate" value={rate} onChange={event => setRate(event.target.value)} inputMode="decimal" enterKeyHint="done" dir="ltr" autoComplete="off" placeholder="0.00" required />
      {usable && <small className="sd-hint">{t(`Last time ${rfq.buyer_name} paid ${money(usable.priceMinor, usable.currency)} a ${usable.unit} (${usable.reference}, ${dateWords(usable.at, 'en')}).`,
        `پچھلی بار ${v(rfq.buyer_name, language)} نے ${v(money(usable.priceMinor, usable.currency), language)} فی ${unit} دیے (${v(usable.reference, language)}، ${dateWords(usable.at, 'ur')})۔`)}</small>}
    </div>
    <div className="live-field id-count"><label htmlFor={`sd-days-${rfq.id}`}>{t('Credit days', 'ادھار کے دن')}</label>
      <input id={`sd-days-${rfq.id}`} name="creditDays" value={creditDays} onChange={event => setCreditDays(event.target.value.replace(/\D/g, ''))} inputMode="numeric" dir="ltr" autoComplete="off" required />
      {askedDays !== null && <small className="sd-hint">{t(`From the buyer's terms: ${rfq.payment_terms}`, `خریدار کی شرائط سے: ${v(rfq.payment_terms, language)}`)}</small>}
    </div>
    <details className="id-more"><summary>{t('Change other terms', 'دوسری شرائط بدلیں')}</summary>
      <div className="id-fields">
        <div className="live-field"><label htmlFor={`sd-delivery-${rfq.id}`}>{t('Delivery date', 'ترسیل کی تاریخ')}</label><input id={`sd-delivery-${rfq.id}`} type="date" value={delivery} onChange={event => setDelivery(event.target.value)} required /></div>
        <div className="live-field"><label htmlFor={`sd-terms-${rfq.id}`}>{t('Payment terms', 'ادائیگی کی شرائط')}</label><input id={`sd-terms-${rfq.id}`} dir="auto" value={terms} onChange={event => setTerms(event.target.value)} minLength={3} maxLength={1000} required /></div>
        <div className="live-field"><label htmlFor={`sd-specs-${rfq.id}`}>{t('Specifications', 'تفصیلات')}</label><textarea id={`sd-specs-${rfq.id}`} dir="auto" value={specs} onChange={event => setSpecs(event.target.value)} minLength={5} maxLength={4000} rows={3} required /></div>
        <div className="live-field"><label htmlFor={`sd-material-${rfq.id}`}>{t('Material', 'مواد')}</label><select id={`sd-material-${rfq.id}`} value={productId} onChange={event => setProductId(event.target.value)}><option value="">{t('Not assigned', 'مختص نہیں')}</option>{products.map(product => <option key={product.id} value={product.id}>{product.name}</option>)}</select></div>
        <InterventionField member={member} owners={[...owner]} value={intervention} onChange={setIntervention} />
      </div>
    </details>
    {ready && <Summary title={t('You are sending', 'آپ بھیج رہے ہیں')} rows={[
      [t('Rate', 'شرح'), `${money(rateMinor!, currency)} / ${rfq.unit}`],
      [t('Quantity', 'مقدار'), quantityWords(rfq.quantity_milli, rfq.unit)],
      // The material goes on the quote and then on the sale line (the dispatch offers only its batches), so it is said
      // here even while it sits folded under "Change other terms", with where it came from when it was filled in.
      [t('Material', 'مواد'), products.find(product => product.id === productId)?.name || t('Not assigned', 'مختص نہیں'),
        !productId || productId !== startMaterial.productId ? undefined
          : startMaterial.from === 'last' && usable ? t(`From ${rfq.buyer_name}'s last order ${usable.reference}`, `${v(rfq.buyer_name, language)} کے پچھلے آرڈر ${v(usable.reference, language)} سے`)
          : startMaterial.from === 'request' ? t(`Named in ${rfq.buyer_name}'s request`, `${v(rfq.buyer_name, language)} کی درخواست میں درج`)
          : startMaterial.from === 'only' ? t('Your only material. Change it under Change other terms.', 'آپ کا واحد مواد۔ "دوسری شرائط بدلیں" میں بدل سکتے ہیں۔')
          : startMaterial.from === 'recent' && recent ? t(`As in your most recent sale ${recent.reference}. Check it, or change it under Change other terms.`, `آپ کی تازہ ترین فروخت ${v(recent.reference, language)} کی طرح۔ دیکھ لیں، یا "دوسری شرائط بدلیں" میں بدلیں۔`) : undefined],
      [t('Total', 'کل'), money(subtotal! + taxOf(subtotal!, taxRateBp), currency), t(`${money(subtotal!, currency)} + GST ${taxRateBp / 100}%`, `${v(money(subtotal!, currency), language)} + جی ایس ٹی ${v(`${taxRateBp / 100}%`, language)}`)],
      [t('Credit', 'ادھار'), t(`${days} days`, `${days} دن`), t(`Deliver by ${dateWords(deliveryAt, 'en')}`, `ترسیل ${dateWords(deliveryAt, 'ur')} تک`)],
    ]} note={t(`${rfq.buyer_name} sees this quote in the buyer portal and can accept it there.`, `${v(rfq.buyer_name, language)} یہ قیمت خریدار پورٹل میں دیکھ کر قبول کر سکتے ہیں۔`)} />}
    {problem && <Problem cause={problem.cause} />}
    <div className="id-actions">
      <button type="submit" className="button primary id-send" disabled={!!busy}><Busy busy={busy === 'send'} icon={<Send size={20} aria-hidden="true" />} />{t('Send quote', 'قیمت بھیجیں')}</button>
      <button type="button" className="button id-again" disabled={!!busy} onClick={() => void go(false)}><Busy busy={busy === 'draft'} icon={null} />{t('Save as draft, send later', 'مسودہ محفوظ کریں، بعد میں بھیجیں')}</button>
    </div>
  </form>;
}

/** Job 2: the invoice for a quote the buyer accepted. The figures come from the accepted quote; the summary shows the
 * exact amount with GST and the due date before the one button. The sale keeps its request id across a lock. */
export function SaleFromQuote({ revision, buyerName, taxRateBp, member, onIssue }: {
  revision: { id: string; quantity_milli: number; unit: string; price_minor: number; currency: string; credit_days: number; payment_terms: string };
  buyerName: string; taxRateBp: number; member: Member; onIssue: (payload: Record<string, unknown>) => Promise<void>;
}) {
  const { t, language } = useLanguage();
  const keep = `sales.sale:${revision.id}`;
  const forget = useForgetKept();
  const [requestId] = useKeptRequestId(`${keep}/requestId`), [intervention, setIntervention] = useKeptDraft(`${keep}/intervention`, '');
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<{ cause: unknown } | null>(null);
  const subtotal = amountOf(revision.price_minor, revision.quantity_milli) ?? 0, tax = taxOf(subtotal, taxRateBp);
  const due = Date.now() + revision.credit_days * day;
  async function issue(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setProblem(null);
    try { await onIssue({ id: requestId, revisionId: revision.id, ...(intervention ? { interventionReason: intervention } : {}) }); forget(keep); }
    catch (cause) { setProblem({ cause }); } finally { setBusy(false); }
  }
  return <form className="id-form sd-form" aria-label={t('Issue the invoice', 'انوائس جاری کریں')} onSubmit={event => void issue(event)}>
    <InterventionField member={member} owners={[...owner]} value={intervention} onChange={setIntervention} />
    <Summary title={t('You are issuing', 'آپ جاری کر رہے ہیں')} rows={[
      [t('Invoice to', 'انوائس بنام'), buyerName],
      [t('Goods', 'مال'), quantityWords(revision.quantity_milli, revision.unit), t(`at ${money(revision.price_minor, revision.currency)} / ${revision.unit}`, `${v(money(revision.price_minor, revision.currency), language)} فی ${revision.unit}`)],
      [t('Total', 'کل'), money(subtotal + tax, revision.currency), t(`${money(subtotal, revision.currency)} + GST ${money(tax, revision.currency)}`, `${v(money(subtotal, revision.currency), language)} + جی ایس ٹی ${v(money(tax, revision.currency), language)}`)],
      [t('Due', 'آخری تاریخ'), dateWords(due, language), t(`${revision.credit_days} days credit`, `${revision.credit_days} دن ادھار`)],
    ]} note={t('An issued invoice is locked. Corrections are made with a credit note.', 'جاری انوائس مقفل ہوتی ہے۔ اصلاح کریڈٹ نوٹ سے ہوتی ہے۔')} />
    {problem && <Problem cause={problem.cause} />}
    <div className="id-actions"><button type="submit" className="button primary id-send" disabled={busy}><Busy busy={busy} icon={<Receipt size={20} aria-hidden="true" />} />{t('Issue invoice', 'انوائس جاری کریں')}</button></div>
  </form>;
}

/** Job 3: a payment on one invoice, open on the invoice's first screen. "The full balance" is chosen; a part payment
 * takes the amount on the number keypad. Received today unless another day is picked. */
export function PaymentPanel({ invoice, payments = [], buyerName, member, onSave }: {
  invoice: { id: string; number: string; currency: string; outstanding_minor: number };
  /** The invoice's payments so far: a payment's id is its request id, so a save whose answer was lost is found here. */
  payments?: readonly { id: string; amount_minor: number }[];
  buyerName: string; member: Member; onSave: (payload: Record<string, unknown>) => Promise<void>;
}) {
  const { t, language } = useLanguage();
  const keep = `sales.invoice:${invoice.id}/payment`;
  const forget = useForgetKept();
  const full = rateText(invoice.outstanding_minor);
  const [requestId, renew] = useKeptRequestId(`${keep}/requestId`);
  const [amount, setAmount] = useKeptDraft(`${keep}/amount`, full), [received, setReceived] = useKeptDraft(`${keep}/received`, dateInput(Date.now()));
  const [note, setNote] = useKeptDraft(`${keep}/note`, ''), [intervention, setIntervention] = useKeptDraft(`${keep}/intervention`, '');
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<{ cause: unknown } | null>(null);
  // A save whose answer was lost, then the page read again: the payment is on the invoice under the kept id. Say so and
  // start the next payment from the new balance with a new id, instead of refusing every later payment on this invoice.
  const [earlier, setEarlier] = useState<number | null>(null);
  const before = payments.find(item => item.id === requestId);
  useEffect(() => {
    if (!before) return;
    forget(keep); renew(); setEarlier(before.amount_minor); setProblem(null);
    setAmount(full); setReceived(dateInput(Date.now())); setNote(''); setIntervention('');
  }, [before?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Changed values are a new payment: the kept id goes with the old ones (a press again with nothing changed replays it).
  const edit = <T,>(set: (value: T) => void) => (value: T) => { renew(); setEarlier(null); set(value); };
  const choice = amount === full ? 'full' : 'part';
  const minor = rateMinorOf(amount);
  const over = minor !== null && minor > invoice.outstanding_minor;
  const today = dateInput(Date.now()), yesterday = dateInput(Date.now() - day);
  const at = dateAtNoon(received);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (minor === null || over || !Number.isFinite(at)) { setProblem({ cause: new Error(over ? t('This is more than the amount still owed.', 'یہ بقایا رقم سے زیادہ ہے۔') : t('Type the amount received.', 'وصول شدہ رقم درج کریں۔')) }); return; }
    setBusy(true); setProblem(null);
    try { await onSave({ id: requestId, invoiceId: invoice.id, amountMinor: minor, receivedAt: at, note: note.trim(), ...(intervention ? { interventionReason: intervention } : {}) }); forget(keep); renew(); }
    catch (cause) { if (refused(cause)) renew(); setProblem({ cause }); } finally { setBusy(false); }
  }
  const left = minor === null || over ? null : invoice.outstanding_minor - minor;
  return <form className="live-panel id-form sd-form" aria-label={t('Record payment', 'ادائیگی درج کریں')} onSubmit={event => void save(event)} noValidate>
    {earlier !== null && <p className="live-success" role="status"><CheckCheck size={20} aria-hidden="true" /><span>{t(`A payment of ${money(earlier, invoice.currency)} was already saved on this invoice. Record the next one here.`, `اس انوائس پر ${v(money(earlier, invoice.currency), language)} کی ادائیگی پہلے ہی محفوظ ہو چکی ہے۔ اگلی ادائیگی یہاں درج کریں۔`)}</span></p>}
    <div className="id-outcome"><ChoiceTiles name={`sd-pay-${invoice.id}`} label={t('How much came in?', 'کتنی رقم آئی؟')} value={choice}
      onChange={value => { if (value !== choice) edit(setAmount)(value === 'full' ? full : ''); }}
      options={[{ value: 'full', title: t(`The full balance: ${money(invoice.outstanding_minor, invoice.currency)}`, `پورا بقایا: ${v(money(invoice.outstanding_minor, invoice.currency), language)}`), hint: t('The invoice is then paid in full', 'اس کے بعد انوائس پوری ادا ہو جائے گی'), icon: <CheckCheck aria-hidden="true" /> },
        { value: 'part', title: t('Part of it', 'اس کا کچھ حصہ'), hint: t('Type the amount', 'رقم درج کریں'), icon: <Banknote aria-hidden="true" /> }]} /></div>
    {choice === 'part' && <div className="live-field id-count"><label htmlFor={`sd-amount-${invoice.id}`}>{t(`Amount received, ${invoice.currency}`, `وصول شدہ رقم، ${invoice.currency}`)}</label>
      <input id={`sd-amount-${invoice.id}`} name="amount" value={amount} onChange={event => edit(setAmount)(event.target.value)} inputMode="decimal" enterKeyHint="done" dir="ltr" autoComplete="off" placeholder="0.00" required /></div>}
    <div className="sd-chips" role="group" aria-label={t('Received on', 'وصولی کی تاریخ')}>
      <span className="id-label">{t('Received on', 'وصولی کی تاریخ')}</span>
      <div className="id-chips">
        <button type="button" className="id-chip" aria-pressed={received === today} onClick={() => { if (received !== today) edit(setReceived)(today); }}>{t('Today', 'آج')}</button>
        <button type="button" className="id-chip" aria-pressed={received === yesterday} onClick={() => { if (received !== yesterday) edit(setReceived)(yesterday); }}>{t('Yesterday', 'گزشتہ کل')}</button>
        <input className="sd-date" type="date" aria-label={t('Another day', 'کوئی اور دن')} value={received} max={today} onChange={event => edit(setReceived)(event.target.value)} />
      </div>
    </div>
    <details className="id-more" open={!!note || undefined}><summary>{t('Add a note (optional)', 'نوٹ شامل کریں (اختیاری)')}</summary>
      <div className="id-fields"><div className="live-field"><label htmlFor={`sd-note-${invoice.id}`}>{t('Note', 'نوٹ')}</label><input id={`sd-note-${invoice.id}`} dir="auto" value={note} onChange={event => edit(setNote)(event.target.value)} maxLength={2000} placeholder={t('Cheque number, bank or who brought it', 'چیک نمبر، بینک یا کون لایا')} /></div>
        <InterventionField member={member} owners={[...owner]} value={intervention} onChange={edit(setIntervention)} /></div>
    </details>
    {left !== null && minor !== null && <Summary title={t('You are recording', 'آپ درج کر رہے ہیں')} rows={[
      [t('Received', 'وصول'), money(minor, invoice.currency), Number.isFinite(at) ? dateWords(at, language) : undefined],
      [t('Left to collect', 'باقی وصولی'), money(left, invoice.currency), left === 0 ? t('Paid in full', 'پوری ادا') : undefined],
    ]} note={t(`From ${buyerName}, on invoice ${invoice.number}.`, `${v(buyerName, language)} سے، انوائس ${v(invoice.number, language)} پر۔`)} />}
    {problem && <Problem cause={problem.cause} />}
    <div className="id-actions"><button type="submit" className="button primary id-send" disabled={busy}><Busy busy={busy} icon={<Banknote size={20} aria-hidden="true" />} />{t('Save payment', 'ادائیگی محفوظ کریں')}</button></div>
  </form>;
}

/** Job 4: what approving a dispatch means for the money, before the PIN: the load, what stays on the sale, and what
 * this buyer owes or has overdue. A buyer with money overdue gets "Hold: payment overdue" beside Approve. */
export function DispatchSummary({ buyerName, material, grams, batch, leftMilli, owedMinor, overdueMinor, overdueInvoice, currency }: {
  buyerName: string; material: string; grams: number; batch: string; leftMilli: number | null; owedMinor: number; overdueMinor: number; overdueInvoice: string; currency: string;
}) {
  const { t, language } = useLanguage();
  return <>
    <Summary title={t('You are approving', 'آپ منظور کر رہے ہیں')} rows={[
      [t('Load', 'لوڈ'), kg(grams), t(`${material}, batch ${batch}`, `${v(material, language)}، بیچ ${v(batch, language)}`)],
      ...(leftMilli !== null ? [[t('Left on this sale after it', 'اس کے بعد فروخت پر باقی'), quantityWords(Math.max(0, leftMilli), 'kg')] as [string, string]] : []),
      // Money overdue is said in red with an icon on its own row, with the invoice, and "Hold: payment overdue" shows beside Approve.
      overdueMinor > 0 ? [t('Buyer owes', 'خریدار کے ذمے'), money(owedMinor, currency), t(`${money(overdueMinor, currency)} overdue, invoice ${overdueInvoice}`, `${v(money(overdueMinor, currency), language)} کی مدت گزر گئی، انوائس ${v(overdueInvoice, language)}`), 'bad']
        : [t('Buyer owes', 'خریدار کے ذمے'), money(owedMinor, currency), t('Nothing overdue', 'کوئی رقم مدت سے باہر نہیں')],
    ]} note={t('Your PIN is asked next. Then the loading bay can send it.', 'اس کے بعد آپ کا پن پوچھا جائے گا، پھر لوڈنگ والے اسے بھیج سکیں گے۔')} />
  </>;
}
export const DispatchIcons = { approve: <BadgeCheck size={20} aria-hidden="true" />, hold: <Ban size={20} aria-hidden="true" /> };

/** Job 5: following up money still owed, from the invoice: call the buyer, or send them a reminder on WhatsApp with
 * the amount, invoice and due date written in. Nothing is sent from the app; the phone's own apps do that. */
export function FollowUp({ buyer, invoice, onOpenBuyer }: {
  buyer: { name: string; contact_name?: string; phone?: string } | undefined;
  invoice: { number: string; currency: string; outstanding_minor: number; due_at: number | null; status: string }; onOpenBuyer: () => void;
}) {
  const { t, language } = useLanguage();
  const phone = (buyer?.phone ?? '').replace(/[^\d+]/g, '');
  const who = buyer?.contact_name || buyer?.name || '';
  const due = invoice.due_at === null ? '' : dateWords(invoice.due_at, language);
  const message = t(`Assalam o Alaikum ${who}. A reminder that invoice ${invoice.number} for ${money(invoice.outstanding_minor, invoice.currency)} ${invoice.status === 'overdue' ? 'was due on' : 'is due on'} ${due}. Please share when the payment will be made. Thank you.`,
    `السلام علیکم ${who}۔ یاددہانی: انوائس ${invoice.number} کی ${money(invoice.outstanding_minor, invoice.currency)} کی ادائیگی ${due} کو واجب ${invoice.status === 'overdue' ? 'تھی' : 'ہے'}۔ براہ کرم بتائیں کہ ادائیگی کب ہوگی۔ شکریہ۔`);
  return <section className="live-panel sd-follow" aria-labelledby={`sd-follow-${invoice.number}`}>
    <h3 id={`sd-follow-${invoice.number}`}>{invoice.status === 'overdue' ? t('Follow up the overdue payment', 'واجب ادائیگی کی یاددہانی') : t('Remind the buyer', 'خریدار کو یاد دلائیں')}</h3>
    {phone ? <div className="sd-follow-actions">
      <a className="button" href={`tel:${phone}`}><Phone size={20} aria-hidden="true" />{t(`Call ${who}`, `${v(who, language)} کو کال کریں`)}</a>
      <a className="button" href={`https://wa.me/${phone.replace(/^\+/, '')}?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer"><MessageCircle size={20} aria-hidden="true" />{t('Reminder on WhatsApp', 'واٹس ایپ پر یاددہانی')}</a>
    </div> : <p className="live-muted">{t('No phone number on this buyer yet. Add one in the buyer profile.', 'اس خریدار کا فون نمبر درج نہیں۔ خریدار کے پروفائل میں شامل کریں۔')}</p>}
    {phone && <p className="sd-hint" dir="ltr"><bdi>{phone}</bdi></p>}
    <button type="button" className="button" onClick={onOpenBuyer}><UserRound size={20} aria-hidden="true" />{t('Open buyer to rate them', 'ریٹنگ کے لیے خریدار کھولیں')}</button>
  </section>;
}
