import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { BadgeCheck, CheckCircle2, LoaderCircle, MessageCircle, Phone, Star, TriangleAlert } from 'lucide-react';
import { inventoryRequest as api, type Member } from './inventory-client';
import { useForgetKept, useKeptDraft, useKeptRequestId } from './shared/kept-draft';
import { errorMessage, refused } from './shared/forms';
import { useLanguage } from './shared/i18n';
import { isolate } from './shared/bidi';
import { InterventionField } from './PortalCommon';
import { money } from './figures';
import { Summary, dateWords } from './sales-day';
import { quantity, type ProcurementRfq, type PurchaseOrder, type Supplier, type SupplierBid } from './erp-client';
import { bidStanding, daysLate, dialable, lastRating, orderTotal, type PastRating } from './purchase-day-rules';
import './inspect-delivery.css';
import './sales-day.css';
import './purchase-day.css';

// The purchase manager's day on one screen per job (22 Dec): accepting a bid shows how it stands against the other
// bids and a "You are ordering" summary above one button; a late order leads with Call and a WhatsApp reminder; a
// delivery is rated from its own order, with the arrivals and inspections beside the stars and "Same as last time".
// Every write keeps its request id (or is safe to repeat on the server), so a press whose answer was lost and then
// pressed again after an idle lock saves once. Arrivals (IncomingStock.tsx) and price requests (procurement-rfq.tsx)
// use the same summary.

type Lang = 'en' | 'ur';
/** A value set apart inside an Urdu sentence (money, kg, a code, an English name); a code never breaks at a hyphen. */
export const v = (text: string, language: Lang) => (language === 'ur' ? isolate(text.replace(/-/g, '\u2011')) : text);
const owners = ['purchase_manager'] as const;
export const unitWord = (unit: string, t: (en: string, ur: string) => string) => unit === 'kg' ? t('kg', 'کلو') : unit === 'tonne' ? t('tonne', 'ٹن') : unit;
function Problem({ cause }: { cause: unknown }) {
  const { language } = useLanguage();
  return <p className="live-error" role="alert"><TriangleAlert size={20} aria-hidden="true" />{errorMessage(cause, language)}</p>;
}
const Busy = ({ busy, icon }: { busy: boolean; icon: ReactNode }) => busy ? <LoaderCircle className="live-spinning" size={20} aria-hidden="true" /> : <>{icon}</>;

/** Where an award stands on the server after a press whose answer was lost: waiting for the admin, ordered, or neither. */
async function awardState(bidId: string): Promise<{ pending: true } | { order: { reference: string } } | null> {
  const [waiting, state] = await Promise.all([api<{ awards: { bidId: string }[] }>('/erp/orders/pending-approvals'), api<{ orders: (PurchaseOrder & { bid_id: string })[] }>('/erp/procurement')]);
  if (waiting.awards.some(award => award.bidId === bidId)) return { pending: true };
  const order = state.orders.find(row => row.bid_id === bidId && row.status !== 'cancelled');
  return order ? { order } : null;
}

/** Job 2: accept a bid in one press. Its place among the other bids comes first, then what will be ordered. */
export function BidAccept({ bid, rfq, bids, member, onSaved, onReject, onOpenBid }: {
  bid: SupplierBid; rfq: ProcurementRfq; bids: SupplierBid[]; member: Member;
  onSaved: (message: string) => Promise<void>; onReject: () => void; onOpenBid: (bidId: string) => void;
}) {
  const { t, language } = useLanguage();
  const keep = `procurement.accept:${bid.id}`;
  const forget = useForgetKept();
  const [intervention, setIntervention] = useKeptDraft(`${keep}/intervention`, '');
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<{ cause: unknown } | null>(null);
  const now = Date.now(), standing = bidStanding(bid, bids, now), unit = unitWord(rfq.unit, t);
  const supplier = bid.supplier_name ?? t('Unknown supplier', 'نامعلوم سپلائر');
  const total = orderTotal(bid.price_minor, rfq.quantity_milli), short = bid.quantity_milli < rfq.quantity_milli, ended = bid.valid_until < now;
  const goods = `${quantity(rfq.quantity_milli)} ${rfq.unit}`;
  const ordered = (reference?: string) => reference
    ? t(`Ordered ${goods} from ${supplier} at ${money(bid.price_minor, bid.currency)} a ${rfq.unit}. Purchase order ${reference}.`, `${v(supplier, language)} سے ${v(goods, language)} ${v(money(bid.price_minor, bid.currency), language)} فی ${unit} پر منگوا لیا۔ خریداری آرڈر ${v(reference, language)}۔`)
    : t('Sent to the admin for approval. The purchase order is made once they approve it.', 'منظوری کے لیے ایڈمن کو بھیج دیا گیا۔ ان کی منظوری کے بعد خریداری آرڈر بنے گا۔');
  async function accept(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setProblem(null);
    try {
      const answer = await api<{ pendingApproval?: boolean; order?: { reference: string } }>('/erp/bids/award', { id: bid.id, version: bid.version, ...(intervention ? { interventionReason: intervention } : {}) });
      forget(keep);
      await onSaved(ordered(answer.pendingApproval ? undefined : answer.order?.reference ?? ''));
    } catch (cause) {
      // The award may already stand (a second press after a lost answer is refused while it waits for the admin).
      const found = await awardState(bid.id).catch(() => null);
      if (found) { forget(keep); await onSaved('pending' in found ? ordered() : ordered(found.order.reference)); }
      else setProblem({ cause });
    } finally { setBusy(false); }
  }
  return <form className="live-panel id-form sd-form pd-accept" aria-label={t('Accept this bid', 'یہ بولی منظور کریں')} onSubmit={event => void accept(event)} noValidate>
    <p className={`pd-standing${standing.isLowest ? ' is-good' : ' is-warn'}`}>
      {standing.isLowest ? <BadgeCheck size={20} aria-hidden="true" /> : <TriangleAlert size={20} aria-hidden="true" />}
      <span>{standing.isLowest
        ? standing.count > 1 ? t(`The lowest of ${standing.count} bids.`, `${standing.count} بولیوں میں سب سے کم۔`) : t('The only bid on offer so far.', 'ابھی تک یہی ایک بولی ہے۔')
        : t(`${money(standing.aboveMinor, bid.currency)} a ${rfq.unit} more than the lowest bid, from ${standing.lowest.supplier_name ?? ''}.`, `سب سے کم بولی (${v(standing.lowest.supplier_name ?? '', language)}) سے ${v(money(standing.aboveMinor, bid.currency), language)} فی ${unit} زیادہ۔`)}</span>
    </p>
    {!standing.isLowest && <button type="button" className="button pd-quiet" onClick={() => onOpenBid(standing.lowest.id)}>{t('Open the lowest bid', 'سب سے کم بولی کھولیں')}</button>}
    {short && <p className="live-warning" role="note">{t(`This bid covers ${quantity(bid.quantity_milli)} of the ${goods} asked for, so it cannot be accepted.`, `یہ بولی مانگے گئے ${v(goods, language)} میں سے صرف ${v(`${quantity(bid.quantity_milli)} ${rfq.unit}`, language)} کی ہے، اس لیے منظور نہیں ہو سکتی۔`)}</p>}
    <InterventionField member={member} owners={[...owners]} value={intervention} onChange={setIntervention} />
    <Summary title={t('You are ordering', 'آپ آرڈر دے رہے ہیں')} rows={[
      [t('From', 'سپلائر'), supplier],
      [t('Goods', 'مال'), goods, rfq.title],
      [t('Rate', 'نرخ'), `${money(bid.price_minor, bid.currency)} / ${rfq.unit}`, t(`Offer holds until ${dateWords(bid.valid_until, 'en')}`, `پیشکش ${dateWords(bid.valid_until, 'ur')} تک`)],
      [t('Total', 'کل'), money(total, bid.currency)],
      [t('Delivery by', 'ترسیل'), dateWords(bid.delivery_at, language), bid.payment_terms],
    ]} note={t('Accepting makes the purchase order and tells the supplier in their portal. An order above the admin\'s limit waits for their approval first.', 'منظوری سے خریداری آرڈر بنتا ہے اور سپلائر کو ان کے پورٹل میں خبر ہو جاتی ہے۔ ایڈمن کی حد سے بڑا آرڈر پہلے ان کی منظوری کا انتظار کرتا ہے۔')} />
    {problem && <Problem cause={problem.cause} />}
    <div className="id-actions">
      {!short && !ended && <button type="submit" className="button primary id-send" disabled={busy}><Busy busy={busy} icon={<CheckCircle2 size={20} aria-hidden="true" />} />{t('Accept and order', 'منظور کریں اور آرڈر دیں')}</button>}
      <button type="button" className="button id-again" disabled={busy} onClick={onReject}>{t('Reject bid', 'بولی مسترد کریں')}</button>
    </div>
  </form>;
}

/** Job 3: chase a supplier from the order: call them, or send a WhatsApp reminder with the order, quantity and due date
 * written in. Nothing is sent by the app; the phone's own dialler and WhatsApp do that. */
export function SupplierFollowUp({ order, supplier, late }: { order: PurchaseOrder; supplier: Supplier | undefined; late: boolean }) {
  const { t, language } = useLanguage();
  const phone = dialable(supplier?.phone ?? '');
  const who = supplier?.contact_name || supplier?.name || order.supplier_name || '';
  const goods = `${quantity(order.quantity_milli)} ${order.terms.unit}`, due = dateWords(order.terms.delivery_at, language);
  const message = t(`Assalam o Alaikum ${who}. Our purchase order ${order.reference} for ${goods} of ${order.terms.title} ${late ? 'was due on' : 'is due on'} ${due}. Please send the goods, or tell us the dispatch date and bill of lading. Thank you.`,
    `السلام علیکم ${who}۔ ہمارا خریداری آرڈر ${order.reference} (${goods}، ${order.terms.title}) ${due} کو ${late ? 'واجب تھا' : 'واجب ہے'}۔ براہ کرم مال بھیجیں، یا روانگی کی تاریخ اور بل آف لیڈنگ بتائیں۔ شکریہ۔`);
  return <section className="live-panel sd-follow pd-follow" aria-labelledby={`pd-follow-${order.id}`}>
    <h3 id={`pd-follow-${order.id}`}>{late ? t('Chase the late delivery', 'تاخیر والی ترسیل کا پیچھا کریں') : t('Remind the supplier', 'سپلائر کو یاد دلائیں')}</h3>
    {phone ? <div className="sd-follow-actions">
      <a className="button primary" href={`tel:${phone}`}><Phone size={20} aria-hidden="true" />{t(`Call ${who}`, `${v(who, language)} کو کال کریں`)}</a>
      <a className="button" href={`https://wa.me/${phone.replace(/^\+/, '')}?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer"><MessageCircle size={20} aria-hidden="true" />{t('Reminder on WhatsApp', 'واٹس ایپ پر یاددہانی')}</a>
    </div> : <p className="live-muted">{t('No phone number on this supplier yet. Add one under Suppliers, Edit profile.', 'اس سپلائر کا فون نمبر درج نہیں۔ سپلائرز میں پروفائل میں ترمیم سے شامل کریں۔')}</p>}
    {phone && <p className="sd-hint" dir="ltr"><bdi>{phone}</bdi></p>}
  </section>;
}

const CRITERIA = [
  { key: 'delivery', en: 'Delivery (on time, as promised)', ur: 'ترسیل (وقت پر، وعدے کے مطابق)' },
  { key: 'quality', en: 'Product quality', ur: 'مصنوعات کا معیار' },
  { key: 'terms', en: 'Following agreed terms', ur: 'طے شدہ شرائط کی پابندی' },
] as const;
type Criterion = typeof CRITERIA[number]['key'];
const WORDS = [['Choose a rating', 'ریٹنگ منتخب کریں'], ['Poor', 'کمزور'], ['Fair', 'مناسب'], ['Good', 'اچھی'], ['Very good', 'بہت اچھی'], ['Excellent', 'بہترین']] as const;
export interface OrderLot { id: string; reference: string; quantity_milli: number; arrived_at: number; status: 'awaiting_inspection' | 'under_review' | 'settled'; cancelled_at: number | null }

/** Job 5: how one delivery went (arrivals against the due date, where each inspection stands) and the supplier's
 * rating for it, saved against the order. "Same as last time" offers this supplier's last rating in one tap. */
export function RateDelivery({ member, order, supplier, lots, onSaved }: { member: Member; order: PurchaseOrder; supplier: Supplier; lots: OrderLot[]; onSaved: (message: string) => Promise<void> }) {
  const { t, language } = useLanguage();
  const keep = `procurement.rate-order:${order.id}`;
  const forget = useForgetKept();
  // The form stays open after a save (a later arrival gets its own rating), so a save, a refusal or changed stars draw a new
  // id; a press again after a lost answer with nothing changed replays the same one.
  const [requestId, renew] = useKeptRequestId(`${keep}/requestId`);
  const [scores, setStars] = useKeptDraft<Record<Criterion, number>>(`${keep}/scores`, { delivery: 0, quality: 0, terms: 0 });
  const setScores = (next: Record<Criterion, number>) => { if (CRITERIA.some(c => next[c.key] !== scores[c.key])) renew(); setStars(next); };
  const [intervention, setKeptIntervention] = useKeptDraft(`${keep}/intervention`, '');
  const setIntervention = (value: string) => { renew(); setKeptIntervention(value); };
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<{ cause: unknown } | null>(null);
  const [previous, setPrevious] = useState<ReturnType<typeof lastRating>>(null);
  useEffect(() => {
    let alive = true;
    api<{ ratings: PastRating[] }>('/erp/suppliers/' + supplier.id).then(detail => { if (alive) setPrevious(lastRating(detail.ratings)); }, () => {});
    return () => { alive = false; };
  }, [supplier.id]);
  const arrived = lots.filter(lot => !lot.cancelled_at);
  const late = daysLate(arrived.map(lot => lot.arrived_at), order.terms.delivery_at);
  const arrivedMilli = arrived.reduce((sum, lot) => sum + lot.quantity_milli, 0);
  const counts = { settled: 0, under_review: 0, awaiting_inspection: 0 };
  for (const lot of arrived) counts[lot.status]++;
  const complete = CRITERIA.every(c => scores[c.key] > 0);
  const word = (n: number) => t(WORDS[n][0], WORDS[n][1]);
  const lateWords = late === null ? '' : late > 0 ? t(`${late} day${late === 1 ? '' : 's'} late`, `${late} دن دیر سے`) : late < 0 ? t(`${-late} day${late === -1 ? '' : 's'} early`, `${-late} دن پہلے`) : t('on the due day', 'مقررہ دن پر');
  const inspection = [counts.settled && t(`${counts.settled} decided`, `${counts.settled} کا فیصلہ ہو گیا`), counts.under_review && t(`${counts.under_review} with the supervisor`, `${counts.under_review} سپروائزر کے پاس`), counts.awaiting_inspection && t(`${counts.awaiting_inspection} with the inspector`, `${counts.awaiting_inspection} معائنہ کار کے پاس`)].filter(Boolean).join(t(', ', '، '));
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!complete) { setProblem({ cause: new Error(t('Rate delivery, quality and terms before saving.', 'محفوظ کرنے سے پہلے ترسیل، معیار اور شرائط کی ریٹنگ دیں۔')) }); return; }
    setBusy(true); setProblem(null);
    try {
      await api('/erp/suppliers/ratings', { id: requestId, supplierId: supplier.id, orderId: order.id, ...scores, comment: '', ...(intervention ? { interventionReason: intervention } : {}) });
      forget(keep); setScores({ delivery: 0, quality: 0, terms: 0 });
      await onSaved(t(`Rating saved for ${supplier.name} on ${order.reference}.`, `${v(supplier.name, language)} کی ریٹنگ ${v(order.reference, language)} پر محفوظ ہو گئی۔`));
    } catch (cause) { if (refused(cause)) renew(); setProblem({ cause }); } finally { setBusy(false); }
  }
  return <form className="live-panel id-form sd-form pd-rate" aria-label={t('Rate this delivery', 'اس ترسیل کی ریٹنگ دیں')} onSubmit={event => void save(event)} noValidate>
    <h3 className="sd-heading">{t(`How did ${supplier.name} do?`, `${v(supplier.name, language)} کی کارکردگی کیسی رہی؟`)}</h3>
    <dl className="pd-facts">
      <div><dt>{t('Arrived', 'پہنچا')}</dt><dd><bdi>{quantity(arrivedMilli)} / {quantity(order.quantity_milli)} {order.terms.unit}</bdi>{late !== null && <small className={late > 0 ? 'sd-bad' : undefined}>{late > 0 && <TriangleAlert size={16} aria-hidden="true" />}{t(`First arrival ${lateWords}`, `پہلی آمد ${lateWords}`)}</small>}</dd></div>
      <div><dt>{t('Inspection', 'معائنہ')}</dt><dd>{inspection || t('Nothing inspected yet', 'ابھی کوئی معائنہ نہیں')}</dd></div>
    </dl>
    {previous && <button type="button" className="id-chip sd-same" aria-pressed={CRITERIA.every(c => scores[c.key] === previous[c.key])} onClick={() => setScores({ delivery: previous.delivery, quality: previous.quality, terms: previous.terms })}>
      {t('Same as last time', 'پچھلی بار جیسی')} <small dir="ltr">{CRITERIA.map(c => previous[c.key]).join(' · ')}</small></button>}
    {CRITERIA.map(c => <fieldset className="erp-rating-row" key={c.key}>
      <legend>{t(c.en, c.ur)}</legend>
      <div className="erp-rating-stars">{[1, 2, 3, 4, 5].map(n => <button type="button" key={n} className={`erp-star-button${n <= scores[c.key] ? ' is-on' : ''}`} aria-label={t(`${n} of 5 stars`, `5 میں سے ${n} ستارے`)} aria-pressed={scores[c.key] === n} onClick={() => setScores({ ...scores, [c.key]: n })}><Star size={32} /></button>)}</div>
      <p className="pd-word" aria-live="polite">{word(scores[c.key])}</p>
    </fieldset>)}
    <InterventionField member={member} owners={[...owners]} value={intervention} onChange={setIntervention} />
    {complete && <Summary title={t('You are rating', 'آپ ریٹنگ دے رہے ہیں')} rows={CRITERIA.map(c => [t(c.en, c.ur), `${scores[c.key]}/5`, word(scores[c.key])] as [string, string, string])}
      note={t(`Saved against ${order.reference}. Ratings stay in the supplier's history and cannot be edited.`, `${v(order.reference, language)} کے ساتھ محفوظ ہوگی۔ ریٹنگ سپلائر کی تاریخ میں رہتی ہے اور بدلی نہیں جا سکتی۔`)} />}
    {problem && <Problem cause={problem.cause} />}
    <div className="id-actions"><button type="submit" className="button primary id-send" disabled={busy}><Busy busy={busy} icon={<Star size={20} aria-hidden="true" />} />{t('Save rating', 'ریٹنگ محفوظ کریں')}</button></div>
  </form>;
}
