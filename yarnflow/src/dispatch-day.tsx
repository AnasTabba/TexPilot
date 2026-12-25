import { useState, type FormEvent, type ReactNode } from 'react';
import { CheckCheck, LoaderCircle, MessageCircle, PackageCheck, Scale, Send, TriangleAlert, Truck } from 'lucide-react';
import { isolate } from './shared/bidi';
import { useForgetKept, useKeptDraft, useKeptRequestId } from './shared/kept-draft';
import { errorMessage, refused } from './shared/forms';
import { useLanguage } from './shared/i18n';
import { ChoiceTiles } from './shared/ui';
import { InterventionField, kg } from './PortalCommon';
import type { Member, StockBalance, StockLot } from './inventory-client';
import { Summary } from './sales-day';
import { dispatchNumber } from './dispatch-print';
import './inspect-delivery.css';
import './sales-day.css';

// The dispatch clerk's day on one screen per job (22 Dec): a new load starts from the sale (batch, weight and truck
// filled in from the stock that is free and the last load to that buyer), the truck is recorded with what is on it,
// a short load goes to the supervisor from the same screen, and a delivery is confirmed with a tap for the proof. A
// "You are sending" summary sits above the one button that saves. Every create keeps its request id across an idle
// lock (kept-draft.ts), so a send whose answer was lost is saved once when pressed again.

type Lang = 'en' | 'ur';
export type Order = { id: string; reference: string; status: string; buyer_name: string; product_id: string | null; product_name: string | null; quantity_milli: number; remaining_milli: number };
export type Dispatch = { id: string; sales_order_id: string; lot_id: string; status: string; order_reference: string; buyer_name: string; product_name: string; lot_batch: string; quantity_milli: number; grams: number; vehicle: string; transporter: string; delivery_proof: string; hold_reason: string | null; cancel_reason?: string | null; approval_request_id: string | null; hold_notice_id: string | null; remaining_milli: number; created_at: number; dispatched_at: number | null; delivered_at: number | null };
/** Throws on failure (the form shows why); `done` is the outcome line, English and Urdu. */
export type Call = (path: string, data: unknown, done: readonly [string, string], next?: string) => Promise<void>;

const owner = ['dispatch'] as const;
const OPEN = ['pending_approval', 'approved', 'on_hold'];
/** A value set apart inside an Urdu sentence (kg, a code, a buyer's name); codes never break at their hyphens. */
const v = (text: string, language: Lang) => (language === 'ur' ? isolate(text.replace(/-/g, '\u2011')) : text);
/** "22 Dec, 10:05" in factory time, kept on one line. */
export const when = (time: number) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(time).replace(/ /g, '\u00a0');
const finishedIn = (lotId: string, balances: StockBalance[]) => balances.filter(b => b.lot_id === lotId && b.stage === 'finished').reduce((sum, b) => sum + b.grams, 0);
/** Finished grams of a batch that no open dispatch (asked for, approved or held) has claimed yet; `except` leaves one out. */
export function freeIn(lotId: string, balances: StockBalance[], rows: Dispatch[], except?: string) {
  return finishedIn(lotId, balances) - rows.filter(row => row.lot_id === lotId && OPEN.includes(row.status) && row.id !== except).reduce((sum, row) => sum + row.grams, 0);
}
/** The truck of the newest load to this buyer that named one. Another buyer's truck is not offered. */
export function lastTruck(rows: Dispatch[], buyer: string, except?: string) {
  const found = rows.filter(row => row.buyer_name === buyer && row.id !== except && (row.vehicle || row.transporter))
    .sort((a, b) => (b.dispatched_at ?? b.created_at) - (a.dispatched_at ?? a.created_at))[0];
  return found ? { vehicle: found.vehicle, transporter: found.transporter, at: found.dispatched_at ?? found.created_at } : null;
}
/** kg typed on the number keypad as grams, or null ("37.5", "1,200"). */
export function gramsOf(text: string) {
  const clean = text.replace(/,/g, '').trim();
  if (!/^\d+(\.\d{1,3})?$/.test(clean)) return null;
  const grams = Math.round(Number(clean) * 1000);
  return grams > 0 ? grams : null;
}

function Problem({ cause }: { cause: unknown }) {
  const { language } = useLanguage();
  return <p className="live-error" role="alert"><TriangleAlert size={20} aria-hidden="true" />{errorMessage(cause, language)}</p>;
}
const Busy = ({ busy, icon }: { busy: boolean; icon: ReactNode }) => busy ? <LoaderCircle className="live-spinning" size={20} aria-hidden="true" /> : <>{icon}</>;

/** Vehicle and transporter, filled in from the request or the buyer's last load, with a line saying where from. */
function TruckFields({ idPrefix, vehicle, transporter, setVehicle, setTransporter, from }: {
  idPrefix: string; vehicle: string; transporter: string; setVehicle: (value: string) => void; setTransporter: (value: string) => void; from: string | null;
}) {
  const { t } = useLanguage();
  return <div className="dd-truck">
    <div className="live-field"><label htmlFor={`${idPrefix}-vehicle`}>{t('Vehicle', 'گاڑی')}</label>
      <input id={`${idPrefix}-vehicle`} value={vehicle} onChange={event => setVehicle(event.target.value)} maxLength={100} dir="ltr" autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck={false} placeholder="LES-0000" /></div>
    <div className="live-field"><label htmlFor={`${idPrefix}-transporter`}>{t('Transporter', 'ٹرانسپورٹر')}</label>
      <input id={`${idPrefix}-transporter`} value={transporter} onChange={event => setTransporter(event.target.value)} maxLength={100} dir="auto" autoComplete="off" /></div>
    {from && <small className="sd-hint dd-from">{from}</small>}
  </div>;
}

/** Job 1: a new load for a confirmed sale. Choosing the sale picks the batch with free finished stock of its material,
 * the weight left on the sale (never more than the batch has free) and the truck of the buyer's last load. */
export function NewDispatchForm({ orders, lots, balances, products, rows, member, onRequest }: {
  orders: Order[]; lots: StockLot[]; balances: StockBalance[]; products: { id: string; name: string }[]; rows: Dispatch[]; member: Member;
  onRequest: (payload: Record<string, unknown>, done: readonly [string, string]) => Promise<void>;
}) {
  const { t, language } = useLanguage();
  const keep = 'dispatch.new';
  const forget = useForgetKept();
  const [requestId, renew] = useKeptRequestId(`${keep}/requestId`);
  const open = orders.filter(order => order.remaining_milli > 0);
  const [keptOrder, setOrderId] = useKeptDraft(`${keep}/orderId`, '');
  const [keptLot, setLotId] = useKeptDraft(`${keep}/lotId`, '');
  const [amount, setAmount] = useKeptDraft<'all' | 'part'>(`${keep}/amount`, 'all');
  const [quantity, setQuantity] = useKeptDraft(`${keep}/quantity`, '');
  const [vehicle, setVehicle] = useKeptDraft(`${keep}/vehicle`, ''), [transporter, setTransporter] = useKeptDraft(`${keep}/transporter`, '');
  const [intervention, setIntervention] = useKeptDraft(`${keep}/intervention`, '');
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<{ cause: unknown } | null>(null);
  // A press whose answer was lost, and the list read again since (another screen, a reload, the idle lock): the load is on
  // the list under this request id (a dispatch's id is its request id). The form says so; pressing again sends that saved
  // load's own values with the same id, so the server answers with it instead of refusing figures worked out afresh
  // ("All" is counted again from rows that now hold it). Choosing a sale or changing anything starts the next load.
  const before = rows.find(row => row.id === requestId);
  // A changed load is a new request: the kept id goes with the old values (a press again with nothing changed replays it).
  const edit = <T,>(set: (value: T) => void) => (value: T) => { renew(); set(value); };
  // A kept sale that is no longer open for dispatch is not restored.
  const order = open.find(item => item.id === keptOrder);
  const orderId = order ? order.id : '';
  const productName = (id: string) => products.find(product => product.id === id)?.name ?? '';
  // Batches of the sale's material that QC approved and that still have finished stock no other load has claimed,
  // oldest first (first in, first out).
  const candidates = order ? lots.filter(lot => lot.quality === 'approved' && (!order.product_id || lot.product_id === order.product_id))
    .map(lot => ({ lot, free: freeIn(lot.id, balances, rows) })).filter(item => item.free > 0).sort((a, b) => a.lot.created_at - b.lot.created_at) : [];
  const chosen = candidates.find(item => item.lot.id === keptLot) ?? candidates.find(item => order && item.free >= order.remaining_milli) ?? [...candidates].sort((a, b) => b.free - a.free)[0];
  const sameMaterial = (lot: StockLot) => !order?.product_id || order.product_id === lot.product_id;
  const heldIn = (lotId: string, stage: string) => balances.some(item => item.lot_id === lotId && item.stage === stage && item.grams > 0);
  const notReady = order ? lots.filter(lot => sameMaterial(lot) && !heldIn(lot.id, 'finished') && (heldIn(lot.id, 'raw') || heldIn(lot.id, 'wip'))).length : 0;
  const most = order && chosen ? Math.min(order.remaining_milli, chosen.free) : 0;
  const typed = gramsOf(quantity);
  const grams = amount === 'all' ? most : typed;
  const over = amount === 'part' && typed !== null && typed > most;
  const ready = !!order && !!chosen && grams !== null && grams > 0 && !over;
  const truck = order ? lastTruck(rows, order.buyer_name) : null;

  function choose(id: string) {
    if (id === orderId && !before) return;
    renew();
    setOrderId(id); setLotId(''); setAmount('all'); setQuantity('');
    const next = open.find(item => item.id === id);
    const last = next ? lastTruck(rows, next.buyer_name) : null;
    setVehicle(last?.vehicle ?? ''); setTransporter(last?.transporter ?? '');
  }
  async function send(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (before) {
      setBusy(true); setProblem(null);
      try {
        await onRequest({ id: before.id, orderId: before.sales_order_id, lotId: before.lot_id, quantityMilli: before.quantity_milli, grams: before.grams, vehicle: before.vehicle, transporter: before.transporter, ...(intervention ? { interventionReason: intervention } : {}) },
          [`Already sent for approval: ${kg(before.grams)} for ${before.buyer_name}.`, `منظوری کے لیے پہلے ہی بھیج دیا گیا تھا: ${v(before.buyer_name, 'ur')} کے لیے ${v(kg(before.grams), 'ur')}۔`]);
        forget(keep); renew();
      } catch (cause) { if (refused(cause)) renew(); setProblem({ cause }); } finally { setBusy(false); }
      return;
    }
    if (!ready) {
      setProblem({ cause: new Error(!order ? t('Choose the sale this load is for.', 'پہلے وہ فروخت منتخب کریں جس کا یہ مال ہے۔')
        : !chosen ? t('No finished batch of this material is free to send.', 'اس مٹیریل کا کوئی تیار بیچ بھیجنے کے لیے دستیاب نہیں۔')
        : over ? t(`This batch can give at most ${kg(most)} to this sale.`, `یہ بیچ اس فروخت کو زیادہ سے زیادہ ${v(kg(most), language)} دے سکتا ہے۔`)
        : t('Type the kg to send.', 'بھیجنے کے کلو درج کریں۔')) });
      return;
    }
    setBusy(true); setProblem(null);
    try {
      await onRequest({ id: requestId, orderId: order!.id, lotId: chosen!.lot.id, quantityMilli: grams, grams, vehicle: vehicle.trim(), transporter: transporter.trim(), ...(intervention ? { interventionReason: intervention } : {}) },
        [`Sent for approval: ${kg(grams!)} for ${order!.buyer_name}. The sales manager decides next.`, `منظوری کے لیے بھیج دیا: ${v(order!.buyer_name, 'ur')} کے لیے ${v(kg(grams!), 'ur')}۔ اب سیلز مینیجر فیصلہ کریں گے۔`]);
      forget(keep); renew();
    } catch (cause) { if (refused(cause)) renew(); setProblem({ cause }); } finally { setBusy(false); }
  }

  if (!open.length) return null;
  const left = order && grams !== null ? order.remaining_milli - grams : null;
  return <form className="live-panel id-form sd-form dd-form" aria-label={t('New dispatch request', 'نئی ڈسپیچ درخواست')} onSubmit={event => void send(event)} noValidate>
    {before && <p className="live-success" role="status"><CheckCheck size={20} aria-hidden="true" /><span>{t(`Already sent for approval: ${kg(before.grams)} for ${before.buyer_name}. Request approval opens it; choose a sale for the next load.`, `منظوری کے لیے پہلے ہی بھیج دیا گیا: ${v(before.buyer_name, language)} کے لیے ${v(kg(before.grams), language)}۔ "منظوری مانگیں" اسے کھولے گا؛ اگلے مال کے لیے فروخت منتخب کریں۔`)}</span></p>}
    <div className="id-outcome dd-sales"><ChoiceTiles name="dd-sale" label={t('Which sale is this load for?', 'یہ مال کس فروخت کا ہے؟')} value={orderId} onChange={choose}
      options={open.map(item => ({ value: item.id, icon: <Truck aria-hidden="true" />,
        title: t(`${item.buyer_name}: ${kg(item.remaining_milli)} to send`, `${v(item.buyer_name, language)}: ${v(kg(item.remaining_milli), language)} بھیجنا ہے`),
        hint: `${item.product_name ? `${item.product_name} · ` : ''}${v(item.reference, language)}` }))} /></div>
    {order && !chosen && <p className="id-note"><TriangleAlert size={20} aria-hidden="true" /><span>{t('No finished batch of this material is free to send. Every finished kg is already on another load, or none is finished yet.', 'اس مٹیریل کا کوئی تیار بیچ بھیجنے کے لیے دستیاب نہیں۔ ہر تیار کلو کسی اور ڈسپیچ میں ہے، یا ابھی کچھ تیار نہیں۔')}</span></p>}
    {order && notReady > 0 && <p className="sd-hint dd-hint">{t(`${notReady} more ${notReady === 1 ? 'batch' : 'batches'} of this material are still raw or in production; they appear once the supervisor marks them finished.`, `اس مٹیریل کے ${notReady} مزید بیچ ابھی خام یا پیداوار میں ہیں؛ سپروائزر کے تیار درج کرنے پر یہاں آئیں گے۔`)}</p>}
    {order && chosen && <>
      {candidates.length > 1 ? <div className="sd-chips" role="group" aria-label={t('From batch', 'بیچ')}>
        <span className="id-label">{t('From batch', 'بیچ')}</span>
        <div className="id-chips">{candidates.map(item => <button type="button" key={item.lot.id} className="id-chip" aria-pressed={item.lot.id === chosen.lot.id} onClick={() => { if (item.lot.id === chosen.lot.id) return; renew(); setLotId(item.lot.id); setAmount('all'); setQuantity(''); }}>
          <bdi>{item.lot.batch}</bdi><small><bdi>{kg(item.free)}</bdi> {t('free', 'دستیاب')}</small></button>)}</div>
      </div> : <p className="sd-hint dd-hint">{t(`From batch ${chosen.lot.batch}: ${kg(chosen.free)} finished and free.`, `بیچ ${v(chosen.lot.batch, language)} سے: ${v(kg(chosen.free), language)} تیار اور دستیاب۔`)}</p>}
      <div className="id-outcome"><ChoiceTiles name="dd-amount" label={t('How much goes on this load?', 'اس گاڑی میں کتنا جائے گا؟')} value={amount}
        onChange={value => { if (value === amount) return; renew(); setAmount(value as 'all' | 'part'); if (value === 'all') setQuantity(''); }}
        options={[
          { value: 'all', icon: <PackageCheck aria-hidden="true" />,
            title: most === order.remaining_milli ? t(`All ${kg(most)} left on the sale`, `فروخت پر باقی سارا ${v(kg(most), language)}`) : t(`All this batch can give: ${kg(most)}`, `جتنا یہ بیچ دے سکتا ہے: ${v(kg(most), language)}`),
            hint: most === order.remaining_milli ? t('Nothing stays on the sale', 'فروخت پر کچھ باقی نہیں رہے گا') : t(`${kg(order.remaining_milli - most)} stays on the sale for a later load`, `${v(kg(order.remaining_milli - most), language)} بعد کی گاڑی کے لیے فروخت پر رہے گا`) },
          { value: 'part', icon: <Scale aria-hidden="true" />, title: t('Part of it', 'اس کا کچھ حصہ'), hint: t('Type the kg', 'کلو درج کریں') },
        ]} /></div>
      {amount === 'part' && <div className="live-field id-count"><label htmlFor="dd-new-kg">{t('Kg on this load', 'اس گاڑی میں کلو')}</label>
        <input id="dd-new-kg" value={quantity} onChange={event => edit(setQuantity)(event.target.value)} inputMode="decimal" enterKeyHint="done" dir="ltr" autoComplete="off" placeholder="0" />
        {over && <small className="sd-bad">{t(`At most ${kg(most)}.`, `زیادہ سے زیادہ ${v(kg(most), language)}۔`)}</small>}</div>}
      <TruckFields idPrefix="dd-new" vehicle={vehicle} transporter={transporter} setVehicle={edit(setVehicle)} setTransporter={edit(setTransporter)}
        from={truck && (vehicle || transporter) && vehicle === truck.vehicle && transporter === truck.transporter
          ? t(`Same truck as the last load for ${order.buyer_name} (${when(truck.at)}). Change it if another comes.`, `${v(order.buyer_name, language)} کی پچھلی گاڑی (${v(when(truck.at), language)})۔ دوسری آئے تو بدل دیں۔`)
          : vehicle.trim() || transporter.trim() ? null
          // No truck known for this buyer (25 Dec): the request goes without one, and the truck is added when it comes.
          : t('Not known yet? Leave it empty and add it later, on the truck screen when the truck comes.', 'ابھی معلوم نہیں؟ خالی چھوڑ دیں اور بعد میں گاڑی آنے پر گاڑی والی اسکرین پر درج کریں۔')} />
      <InterventionField member={member} owners={[...owner]} value={intervention} onChange={edit(setIntervention)} />
      {ready && !before && <Summary title={t('You are sending', 'آپ بھیج رہے ہیں')} rows={[
        [t('Load', 'مال'), kg(grams!), t(`${productName(chosen.lot.product_id) || order.product_name || ''}, batch ${chosen.lot.batch}`, `${v(productName(chosen.lot.product_id) || order.product_name || '', language)}، بیچ ${v(chosen.lot.batch, language)}`)],
        [t('To', 'بنام'), order.buyer_name, left === 0 ? t(`Sale ${order.reference}: nothing left after it`, `فروخت ${v(order.reference, language)}: اس کے بعد کچھ باقی نہیں`) : t(`Sale ${order.reference}: ${kg(left!)} left after it`, `فروخت ${v(order.reference, language)}: اس کے بعد ${v(kg(left!), language)} باقی`)],
        [t('Truck', 'گاڑی'), vehicle.trim() || t('Add later', 'بعد میں درج کریں'), transporter.trim() || (vehicle.trim() ? undefined : t('On the truck screen, when the truck comes', 'گاڑی آنے پر، گاڑی والی اسکرین پر'))],
      ]} note={t('The sales manager approves it first. Stock comes off only when you mark the truck sent.', 'پہلے سیلز مینیجر منظوری دیں گے۔ اسٹاک تب ہی کم ہوگا جب آپ گاڑی روانہ درج کریں گے۔')} />}
    </>}
    {problem && <Problem cause={problem.cause} />}
    <div className="id-actions"><button type="submit" className="button primary id-send" disabled={busy}><Busy busy={busy} icon={<Send size={20} aria-hidden="true" />} />{t('Request approval', 'منظوری مانگیں')}</button></div>
  </form>;
}

const shortCauses: [string, string][] = [['Weight short on the scale', 'کانٹے پر وزن کم'], ['Cartons missing', 'کارٹن کم'], ['Wet or damaged cones', 'گیلی یا خراب کونز']];

/** Jobs 2 and 5: the truck at the gate. "All of it is on the truck" records it sent (the truck from the request, else the
 * buyer's last load); "Less" says how much is on the truck and sends the shortage to the supervisor instead. */
export function LoadForm({ row, rows, balances, member, call }: { row: Dispatch; rows: Dispatch[]; balances: StockBalance[]; member: Member; call: Call }) {
  const { t, language } = useLanguage();
  const keep = `dispatch.row:${row.id}/dispatched`, keepShort = `dispatch.row:${row.id}/short`;
  const forget = useForgetKept();
  const last = row.vehicle || row.transporter ? null : lastTruck(rows, row.buyer_name, row.id);
  const startVehicle = row.vehicle || last?.vehicle || '', startTransporter = row.transporter || last?.transporter || '';
  const [vehicle, setVehicle] = useKeptDraft(`${keep}/vehicle`, startVehicle), [transporter, setTransporter] = useKeptDraft(`${keep}/transporter`, startTransporter);
  const [intervention, setIntervention] = useKeptDraft(`${keep}/intervention`, '');
  const [loaded, setLoaded] = useKeptDraft<'all' | 'short'>(`${keepShort}/loaded`, 'all');
  const [onTruck, setOnTruck] = useKeptDraft(`${keepShort}/onTruck`, ''), [cause, setCause] = useKeptDraft(`${keepShort}/cause`, '');
  // The shortage keeps its request id from the first kg typed, across an idle lock: sent again, it is raised once.
  const [shortId, renewShortId] = useKeptRequestId(onTruck ? `${keepShort}/requestId` : null);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<{ cause: unknown } | null>(null), [reported, setReported] = useState('');
  const after = finishedIn(row.lot_id, balances) - row.grams;
  const truckGrams = gramsOf(onTruck);
  const short = truckGrams === null ? null : row.grams - truckGrams;
  const shortReady = truckGrams !== null && short !== null && short > 0;
  const from = row.vehicle || row.transporter ? (vehicle === row.vehicle && transporter === row.transporter ? t('From the request.', 'درخواست سے۔') : null)
    : last && vehicle === last.vehicle && transporter === last.transporter ? t(`Same truck as the last load for ${row.buyer_name} (${when(last.at)}). Change it if another came.`, `${v(row.buyer_name, language)} کی پچھلی گاڑی (${v(when(last.at), language)})۔ دوسری آئی ہو تو بدل دیں۔`)
    : !vehicle.trim() && !transporter.trim() ? t('No truck named yet. Type it now: it goes on the gate pass.', 'ابھی کوئی گاڑی درج نہیں۔ ابھی لکھ دیں: یہ گیٹ پاس پر جائے گی۔') : null;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setProblem(null);
    if (loaded === 'short') {
      if (!shortReady) { setProblem({ cause: new Error(truckGrams !== null && short !== null && short <= 0 ? t(`That is not less than ${kg(row.grams)}. Choose "All of it" instead.`, `یہ ${v(kg(row.grams), language)} سے کم نہیں۔ "سارا مال" منتخب کریں۔`) : t('Type how many kg are on the truck.', 'گاڑی میں کتنے کلو ہیں، درج کریں۔')) }); return; }
      const facts = t(`Loading for ${row.buyer_name} (${row.order_reference}): ${kg(truckGrams!)} on the truck of ${kg(row.grams)} approved, ${kg(short!)} short.`, `${row.buyer_name} (${row.order_reference}) کی لوڈنگ: منظور شدہ ${kg(row.grams)} میں سے گاڑی میں ${kg(truckGrams!)}، ${kg(short!)} کم۔`);
      setBusy(true);
      try {
        await call('/stock-issues', { id: shortId, dispatchId: row.id, lotId: row.lot_id, stage: 'finished', kind: 'shortage', differenceGrams: short, description: cause ? `${facts} ${cause}.` : facts, ...(member.role === 'admin' && intervention ? { interventionReason: intervention } : {}) },
          [`Sent to the supervisor: ${kg(short!)} short on batch ${row.lot_batch}. This load waits until they decide.`, `سپروائزر کو بھیج دیا: بیچ ${v(row.lot_batch, 'ur')} میں ${v(kg(short!), 'ur')} کم۔ ان کے فیصلے تک یہ مال رکا رہے گا۔`]);
        forget(keepShort);
        // The kg are cleared (a second press cannot raise the same shortage twice) and "Less" stays chosen, so the same
        // spot pressed again never sends the truck.
        setReported(t(`Sent to the supervisor: ${kg(short!)} short.`, `سپروائزر کو بھیج دیا: ${v(kg(short!), language)} کم۔`));
        setOnTruck(''); setCause(''); renewShortId();
      } catch (cause) { setProblem({ cause }); } finally { setBusy(false); }
      return;
    }
    setBusy(true);
    try {
      const truck = vehicle.trim();
      await call('/dispatched', { dispatchId: row.id, vehicle: truck, transporter: transporter.trim(), ...(member.role === 'admin' && intervention ? { interventionReason: intervention } : {}) },
        truck ? [`Sent. ${kg(row.grams)} for ${row.buyer_name} left on ${truck}. Print the gate pass for the guard.`, `روانہ۔ ${v(row.buyer_name, 'ur')} کا ${v(kg(row.grams), 'ur')} گاڑی ${v(truck, 'ur')} پر روانہ ہو گیا۔ گارڈ کے لیے گیٹ پاس پرنٹ کریں۔`]
          : [`Sent. ${kg(row.grams)} for ${row.buyer_name} left the factory. Print the gate pass for the guard.`, `روانہ۔ ${v(row.buyer_name, 'ur')} کا ${v(kg(row.grams), 'ur')} فیکٹری سے روانہ ہو گیا۔ گارڈ کے لیے گیٹ پاس پرنٹ کریں۔`]);
      forget(keep); forget(keepShort);
    } catch (cause) { setProblem({ cause }); } finally { setBusy(false); }
  }

  return <form className="live-panel id-form sd-form dd-form" aria-label={t('Record dispatch', 'روانگی درج کریں')} onSubmit={event => void save(event)} noValidate>
    <h2 className="dd-heading">{t('Load the truck', 'گاڑی لوڈ کریں')}</h2>
    <div className="id-outcome"><ChoiceTiles name={`dd-loaded-${row.id}`} label={t('What is on the truck?', 'گاڑی میں کیا ہے؟')} value={loaded}
      onChange={value => { setLoaded(value as 'all' | 'short'); setProblem(null); setReported(''); }}
      options={[
        { value: 'all', icon: <CheckCheck aria-hidden="true" />, title: t(`All of it: ${kg(row.grams)}`, `سارا مال: ${v(kg(row.grams), language)}`), hint: t(`Batch ${row.lot_batch}, as approved`, `بیچ ${v(row.lot_batch, language)}، جیسا منظور ہوا`) },
        { value: 'short', icon: <TriangleAlert aria-hidden="true" />, title: t('Less: the load is short', 'کم: مال پورا نہیں'), hint: t('The supervisor checks the stock first', 'پہلے سپروائزر اسٹاک دیکھیں گے') },
      ]} /></div>
    {reported && <p className="id-back" role="status"><CheckCheck size={20} aria-hidden="true" /><span>{reported}</span></p>}
    {loaded === 'all' ? <>
      <TruckFields idPrefix={`dd-load-${row.id}`} vehicle={vehicle} transporter={transporter} setVehicle={setVehicle} setTransporter={setTransporter} from={from} />
      <InterventionField member={member} owners={[...owner]} value={intervention} onChange={setIntervention} />
      <Summary title={t('You are sending', 'آپ بھیج رہے ہیں')} rows={[
        [t('Load', 'مال'), kg(row.grams), t(`${row.product_name}, batch ${row.lot_batch}`, `${v(row.product_name, language)}، بیچ ${v(row.lot_batch, language)}`)],
        [t('To', 'بنام'), row.buyer_name, t(`Sale ${row.order_reference}`, `فروخت ${v(row.order_reference, language)}`)],
        [t('Truck', 'گاڑی'), vehicle.trim() || t('Not named', 'درج نہیں'), transporter.trim() || undefined],
        [t('Finished stock after', 'اس کے بعد تیار اسٹاک'), kg(Math.max(0, after)), t(`in batch ${row.lot_batch}`, `بیچ ${v(row.lot_batch, language)} میں`)],
      ]} note={t(`${kg(row.grams)} comes off finished stock when you press Mark dispatched.`, `مارک کرنے پر ${v(kg(row.grams), language)} تیار اسٹاک سے کم ہو جائے گا۔`)} />
    </> : <>
      <div className="live-field id-count"><label htmlFor={`dd-truck-kg-${row.id}`}>{t('Kg on the truck', 'گاڑی میں کلو')}</label>
        <input id={`dd-truck-kg-${row.id}`} value={onTruck} onChange={event => setOnTruck(event.target.value)} inputMode="decimal" enterKeyHint="done" dir="ltr" autoComplete="off" placeholder="0" /></div>
      <div className="sd-chips" role="group" aria-label={t('Why is it short? (optional)', 'کمی کیوں ہے؟ (اختیاری)')}>
        <span className="id-label">{t('Why is it short?', 'کمی کیوں ہے؟')} <small>{t('(optional)', '(اختیاری)')}</small></span>
        <div className="id-chips">{shortCauses.map(([en, ur]) => { const word = t(en, ur); return <button type="button" key={en} className="id-chip" aria-pressed={cause === word} onClick={() => setCause(cause === word ? '' : word)}>{word}</button>; })}</div>
      </div>
      <InterventionField member={member} owners={[...owner]} value={intervention} onChange={setIntervention} />
      {shortReady && <Summary title={t('You are reporting', 'آپ رپورٹ کر رہے ہیں')} rows={[
        [t('Short', 'کمی'), kg(short!), t(`${kg(truckGrams!)} on the truck of ${kg(row.grams)}`, `${v(kg(row.grams), language)} میں سے گاڑی میں ${v(kg(truckGrams!), language)}`), 'bad'],
        [t('Batch', 'بیچ'), row.lot_batch, row.product_name],
      ]} note={t('The supervisor checks the stock and decides. This load stays ready to send until then; nothing comes off stock now.', 'سپروائزر اسٹاک دیکھ کر فیصلہ کریں گے۔ تب تک یہ مال روانگی کے لیے تیار رہے گا؛ ابھی اسٹاک کم نہیں ہوگا۔')} />}
    </>}
    {problem && <Problem cause={problem.cause} />}
    <div className="id-actions"><button type="submit" className="button primary id-send" disabled={busy}>
      <Busy busy={busy} icon={loaded === 'all' ? <Truck size={20} aria-hidden="true" /> : <Send size={20} aria-hidden="true" />} />
      {loaded === 'all' ? t('Mark dispatched', 'روانہ درج کریں') : t('Send to the supervisor', 'سپروائزر کو بھیجیں')}</button></div>
  </form>;
}

const proofs: [string, string][] = [['Signed challan back', 'دستخط شدہ چالان واپس آ گیا'], ['Buyer phoned to confirm', 'خریدار نے فون پر تصدیق کی'], ['Photo of the signed challan', 'دستخط شدہ چالان کی تصویر']];

/** Job 4: the buyer has the goods. The proof is one tap (or a line typed); the summary says what is being confirmed. */
export function DeliveredForm({ row, member, call }: { row: Dispatch; member: Member; call: Call }) {
  const { t, language } = useLanguage();
  const keep = `dispatch.row:${row.id}/delivered`;
  const forget = useForgetKept();
  const [proof, setProof] = useKeptDraft(`${keep}/proof`, ''), [intervention, setIntervention] = useKeptDraft(`${keep}/intervention`, '');
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<{ cause: unknown } | null>(null);
  const words = proofs.map(([en, ur]) => t(en, ur));
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setProblem(null);
    try {
      await call('/delivered', { dispatchId: row.id, deliveryProof: proof.trim(), ...(member.role === 'admin' && intervention ? { interventionReason: intervention } : {}) },
        [`Delivered: ${kg(row.grams)} to ${row.buyer_name}.`, `پہنچ گیا: ${v(row.buyer_name, 'ur')} کو ${v(kg(row.grams), 'ur')}۔`]);
      forget(keep);
    } catch (cause) { setProblem({ cause }); } finally { setBusy(false); }
  }
  return <form className="live-panel id-form sd-form dd-form" aria-label={t('Confirm delivery', 'ترسیل کی تصدیق')} onSubmit={event => void save(event)} noValidate>
    <h2 className="dd-heading">{t('Has it reached the buyer?', 'کیا مال خریدار تک پہنچ گیا؟')}</h2>
    <div className="sd-chips" role="group" aria-label={t('How do you know? (optional)', 'آپ کو کیسے معلوم ہوا؟ (اختیاری)')}>
      <span className="id-label">{t('How do you know?', 'آپ کو کیسے معلوم ہوا؟')} <small>{t('(optional)', '(اختیاری)')}</small></span>
      <div className="id-chips">{words.map(word => <button type="button" key={word} className="id-chip" aria-pressed={proof === word} onClick={() => setProof(proof === word ? '' : word)}>{word}</button>)}</div>
    </div>
    <details className="id-more" open={(!!proof && !words.includes(proof)) || undefined}><summary>{t('Write something else', 'کچھ اور لکھیں')}</summary>
      <div className="id-fields"><div className="live-field"><label htmlFor={`dd-proof-${row.id}`}>{t('Delivery proof (optional)', 'ترسیل کا ثبوت (اختیاری)')}</label>
        <textarea id={`dd-proof-${row.id}`} dir="auto" value={proof} onChange={event => setProof(event.target.value)} maxLength={500} rows={2} placeholder={t('Challan number, who received it', 'چالان نمبر، کس نے وصول کیا')} /></div>
        <InterventionField member={member} owners={[...owner]} value={intervention} onChange={setIntervention} /></div>
    </details>
    <Summary title={t('You are confirming', 'آپ تصدیق کر رہے ہیں')} rows={[
      [t('Delivered', 'پہنچا'), kg(row.grams), t(`to ${row.buyer_name}`, `${v(row.buyer_name, language)} کو`)],
      [t('Truck', 'گاڑی'), row.vehicle || t('Not named', 'درج نہیں'), row.dispatched_at ? t(`left ${when(row.dispatched_at)}`, `روانگی ${v(when(row.dispatched_at), language)}`) : undefined],
      [t('Proof', 'ثبوت'), proof.trim() || t('None', 'کوئی نہیں')],
    ]} note={t('The sales manager and the buyer see it as delivered.', 'سیلز مینیجر اور خریدار اسے پہنچا ہوا دیکھیں گے۔')} />
    {problem && <Problem cause={problem.cause} />}
    <div className="id-actions"><button type="submit" className="button primary id-send" disabled={busy}><Busy busy={busy} icon={<PackageCheck size={20} aria-hidden="true" />} />{t('Mark delivered', 'پہنچائی گئی درج کریں')}</button></div>
  </form>;
}

/** The gate pass as a WhatsApp message, for a guard or driver with no printer nearby: the phone's own WhatsApp sends it. */
export function GatePassMessage({ row, factory }: { row: Dispatch; factory: string }) {
  const { t } = useLanguage();
  const left = row.dispatched_at ? when(row.dispatched_at) : '';
  const text = t(
    `${factory}: gate pass ${dispatchNumber(row.id)}\nBuyer: ${row.buyer_name} (${row.order_reference})\nLoad: ${kg(row.grams)} ${row.product_name}, batch ${row.lot_batch}\nTruck: ${row.vehicle || '-'}${row.transporter ? `, ${row.transporter}` : ''}${left ? `\nLeft: ${left}` : ''}`,
    `${factory}: گیٹ پاس ${dispatchNumber(row.id)}\nخریدار: ${row.buyer_name} (${row.order_reference})\nمال: ${kg(row.grams)} ${row.product_name}، بیچ ${row.lot_batch}\nگاڑی: ${row.vehicle || '-'}${row.transporter ? `، ${row.transporter}` : ''}${left ? `\nروانگی: ${left}` : ''}`);
  return <a className="button" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer"><MessageCircle size={18} aria-hidden="true" />{t('Send on WhatsApp', 'واٹس ایپ پر بھیجیں')}</a>;
}
