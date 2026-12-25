import { useEffect, useRef, useState, type FormEvent } from 'react';
import { dateFormat } from './shared/intl.ts';
import { useForgetKept, useKeptDraft, useKeptRequestId } from './shared/kept-draft';
import { CheckCircle2, Factory, Layers, LoaderCircle, PackageCheck, RotateCcw, TriangleAlert, WifiOff } from 'lucide-react';
import { Field, FormProblems, ProblemList, errorMessage } from './shared/forms';
import { ChoiceTiles } from './shared/ui';
import { useLanguage } from './shared/i18n';
import { isolate } from './shared/bidi';
import { ReasonField, portal } from './PortalCommon';
import { gramsFromKg, weight, type StockMovement } from './inventory-client';
import { productionProblems, textProblem } from './stock-validation';
import './inspect-arrival.css';
import './inspect-delivery.css';
import './attention-widget.css';

export type ProductionMode = 'start' | 'finish';
/** The last time this step was recorded, for the same batch or else the same material: offered as "Same as last time". */
export interface LastMove { grams: number; at: number; sameBatch: boolean }
// rawGrams is the stock on hand for the mode: raw stock when starting production, work-in-progress stock when finishing it.
export interface ProductionJob { lotId: string; batch: string; productName: string; rawGrams: number; mode?: ProductionMode; last?: LastMove | null }
interface Props extends ProductionJob { isAdmin: boolean; onClose: () => void; onDone: (message: string) => Promise<void> }
type Amount = '' | 'all' | 'last' | 'half' | 'other';

/** Whole grams as kg text: 1234 becomes "1.234". */
export const kgText = (grams: number) => String(grams / 1000);

/** The last raw-to-production (start) or production-to-finished (finish) move of this batch, or else of another batch of the
 * same material, from the movements the app already holds. Reversed moves are left out. */
export function lastMove(movements: readonly StockMovement[], lotId: string, sameMaterial: (lotId: string) => boolean, mode: ProductionMode): LastMove | null {
  const [from, to] = mode === 'finish' ? ['wip', 'finished'] : ['raw', 'wip'];
  const reversed = new Set(movements.flatMap(row => row.reverses ? [row.reverses] : []));
  const moves = movements.filter(row => row.action === 'transfer' && row.from_stage === from && row.to_stage === to && !reversed.has(row.id) && row.grams > 0)
    .sort((a, b) => b.created_at - a.created_at);
  const own = moves.find(row => row.lot_id === lotId);
  if (own) return { grams: own.grams, at: own.created_at, sameBatch: true };
  const other = moves.find(row => sameMaterial(row.lot_id));
  return other ? { grams: other.grams, at: other.created_at, sameBatch: false } : null;
}
const dayMonth = (time: number, language: 'en' | 'ur' = 'en') => dateFormat(language === 'ur' ? 'ur-PK-u-nu-latn' : 'en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short' }).format(time);

/**
 * Moves raw stock of one batch into production (start), or work-in-progress stock into finished stock (finish), on one
 * screen (22 Dec): how much as big choices (all of it, the same as last time, half, or another amount on the number
 * keypad), a "You are sending" summary, then one button. On a phone it fills the screen like a page.
 * Nothing is lost: the amount, note and request id are kept for the same person across an idle lock, and sending again
 * after a lost answer replays the same request id, so the stock moves once.
 */
export default function ToProduction({ lotId, batch, productName, rawGrams, mode = 'start', last = null, isAdmin, onClose, onDone }: Props) {
  const { t, language } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const finishing = mode === 'finish';
  const kept = `production.${mode}:${lotId}`;
  const half = Math.floor(rawGrams / 2);
  const lastFits = !!last && last.grams > 0 && last.grams < rawGrams;
  // Starting production usually sends the whole batch; finishing usually records part of it, like last time.
  const firstChoice: Amount = finishing ? (lastFits ? 'last' : '') : 'all';
  const gramsFor = (choice: Amount) => choice === 'all' ? rawGrams : choice === 'half' ? half : choice === 'last' && last ? last.grams : null;
  const [choice, setChoice] = useKeptDraft<Amount>(`${kept}/choice`, firstChoice);
  const [kg, setKg] = useKeptDraft(`${kept}/kg`, () => { const g = gramsFor(firstChoice); return g === null ? '' : kgText(g); });
  const [note, setNote] = useKeptDraft(`${kept}/note`, ''), [reason, setReason] = useKeptDraft(`${kept}/reason`, '');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [online, setOnline] = useState(() => navigator.onLine), [wasOffline, setWasOffline] = useState(false);
  const forget = useForgetKept();
  // Kept with the sheet's draft, so a send whose answer was lost, sent again after an idle lock, moves the stock once.
  const [id, renewId] = useKeptRequestId(`${kept}/requestId`);
  // Every problem at once, with the server's own rules (stock-validation.ts); shown after the first blocked attempt and kept up to date.
  const [checked, setChecked] = useState(false), [attempt, setAttempt] = useState(0);
  const problems = productionProblems({ kg, availableGrams: rawGrams, finishing, note, isAdmin, reason });
  useEffect(() => { const d = dialog.current; if (d && !d.open) d.showModal(); }, []);
  useEffect(() => {
    const change = () => { setOnline(navigator.onLine); if (!navigator.onLine) setWasOffline(true); };
    window.addEventListener('online', change); window.addEventListener('offline', change);
    return () => { window.removeEventListener('online', change); window.removeEventListener('offline', change); };
  }, []);
  // Any change to the values makes a new request id, so an edited request is never mistaken for the old one.
  const edit = (change: () => void) => { renewId(); change(); };
  const choose = (next: string) => edit(() => {
    const value = next as Amount; setChoice(value); setChecked(false);
    const grams = gramsFor(value);
    if (grams !== null) setKg(kgText(grams));
  });
  let grams: number | null = null;
  try { grams = choice && kg.trim() ? gramsFromKg(kg) : null; } catch { grams = null; }
  const ready = grams !== null && grams <= rawGrams;
  const left = ready ? rawGrams - grams! : rawGrams;
  const amount = (value: number) => <bdi dir="ltr">{weight(value)} kg</bdi>;
  const kgWords = (value: number) => isolate(`${weight(value)} kg`);

  async function submit(event: FormEvent) {
    event.preventDefault(); if (busy) return;
    const why = reason.trim(), text = note.trim();
    if (!choice || problems.length) { setChecked(true); setAttempt(value => value + 1); return; }
    let sent: number;
    try { sent = gramsFromKg(kg); } catch (caught) { setError(errorMessage(caught, language)); return; }
    if (isAdmin && textProblem(why, ['Reason', 'وجہ'], 5, 1000, 'multiline')) { setError(t('Give a reason of at least 5 characters for this admin action.', 'ایڈمن کارروائی کی کم از کم 5 حروف کی وجہ لکھیں۔')); return; }
    if (!navigator.onLine) { setOnline(false); setWasOffline(true); setError(''); return; }
    setBusy(true); setError('');
    try {
      await portal(finishing ? '/stock/finish' : '/stock/production', { id, lotId, grams: sent, ...(text ? { note: text } : {}), ...(isAdmin ? { interventionReason: why } : {}) });
      forget(kept);
      await onDone(finishing
        ? t(`Recorded. ${weight(sent)} kg of batch ${batch} is now finished stock, ready to dispatch.`, `درج ہو گیا۔ بیچ ${isolate(batch)} کا ${kgWords(sent)} اب تیار اسٹاک ہے، ڈسپیچ کے لیے تیار۔`)
        : t(`Sent. ${weight(sent)} kg of batch ${batch} is now in production.`, `بھیج دیا گیا۔ بیچ ${isolate(batch)} کا ${kgWords(sent)} اب پیداوار میں ہے۔`));
    } catch (caught) {
      setError(navigator.onLine ? errorMessage(caught, language) : '');
      if (!navigator.onLine) { setOnline(false); setWasOffline(true); }
    } finally { setBusy(false); }
  }

  const options = [
    { value: 'all', title: t(`All ${weight(rawGrams)} kg`, `پورا ${kgWords(rawGrams)}`), hint: finishing ? t('Everything in production is done', 'پیداوار میں موجود سب تیار ہے') : t('The whole batch', 'پورا بیچ'), icon: <Layers aria-hidden="true" /> },
    ...(lastFits && last ? [{ value: 'last', title: t(`${weight(last.grams)} kg`, kgWords(last.grams)), hint: last.sameBatch
      ? t(`Same as last time for this batch (${dayMonth(last.at)})`, `اس بیچ کے لیے پچھلی بار جتنا (${isolate(dayMonth(last.at, 'ur'))})`)
      : t(`Same as last time for ${productName} (${dayMonth(last.at)})`, `${isolate(productName)} کے لیے پچھلی بار جتنا (${isolate(dayMonth(last.at, 'ur'))})`), icon: <RotateCcw aria-hidden="true" /> }] : []),
    ...(half > 0 && half !== rawGrams && !(lastFits && last?.grams === half) ? [{ value: 'half', title: t(`Half: ${weight(half)} kg`, `آدھا: ${kgWords(half)}`), hint: t('Half of what is on hand', 'موجود کا آدھا'), icon: <Factory aria-hidden="true" /> }] : []),
  ];
  const title = finishing ? t('Record finished yarn', 'تیار دھاگہ درج کریں') : t('Send to production', 'پیداوار کے لیے بھیجیں');
  return <dialog ref={dialog} className="inspect-arrival to-production" aria-labelledby="to-production-title" onClose={() => { forget(kept); onClose(); }}
    onCancel={e => { if (busy) e.preventDefault(); }} onClick={e => { if (e.target === e.currentTarget && !busy) dialog.current?.close(); }}>
    <form className="inspect-arrival-form id-form" onSubmit={submit} noValidate>
      <header><h2 id="to-production-title">{title}</h2>
        <p><bdi>{productName}</bdi>{t(', ', '، ')}{t('Batch', 'بیچ')} <bdi className="split-code">{batch}</bdi></p>
        <p>{finishing ? t('In production now:', 'اس وقت پیداوار میں:') : t('Raw stock on hand:', 'موجود خام اسٹاک:')} <strong>{amount(rawGrams)}</strong></p></header>
      <fieldset disabled={busy} className="inspect-arrival-fields id-fields"><FormProblems.Provider value={checked ? problems : []}>
        <div className="id-outcome tp-amount">
          <ChoiceTiles name={`tp-amount-${lotId}`} label={finishing ? t('How much is finished?', 'کتنا تیار ہوا؟') : t('How much goes to production?', 'کتنا پیداوار میں جائے؟')} value={choice === 'other' ? '' : choice} onChange={choose} options={options} />
        </div>
        <div className="live-field id-count">
          <label htmlFor={`tp-kg-${lotId}`}>{finishing ? t('Or type the finished kg', 'یا تیار کلوگرام لکھیں') : t('Or type the kg to send', 'یا بھیجے جانے والے کلوگرام لکھیں')}</label>
          <input id={`tp-kg-${lotId}`} name="kg" inputMode="decimal" enterKeyHint="done" dir="ltr" autoComplete="off" value={kg} onChange={e => edit(() => { setChoice('other'); setKg(e.target.value); })} />
          <small className="live-muted">{t(`Up to ${weight(rawGrams)} kg.`, `زیادہ سے زیادہ ${kgWords(rawGrams)}۔`)}</small>
        </div>
        {ready && <section className="id-summary" aria-labelledby={`tp-summary-${lotId}`}>
          <h3 id={`tp-summary-${lotId}`}>{finishing ? t('You are recording', 'آپ درج کر رہے ہیں') : t('You are sending', 'آپ بھیج رہے ہیں')}</h3>
          <dl>
            <div><dt>{finishing ? <PackageCheck size={18} aria-hidden="true" /> : <Factory size={18} aria-hidden="true" />}{finishing ? t('Finished', 'تیار') : t('To production', 'پیداوار میں')}</dt><dd>{amount(grams!)}</dd></div>
            <div><dt><Layers size={18} aria-hidden="true" />{finishing ? t('Still in production', 'ابھی پیداوار میں') : t('Left in raw stock', 'باقی خام اسٹاک')}</dt><dd>{amount(left)}</dd></div>
          </dl>
          <p>{finishing ? t('It moves to finished stock and can be dispatched.', 'یہ تیار اسٹاک میں جائے گا اور ڈسپیچ ہو سکے گا۔') : t('It moves from raw stock to work in progress.', 'یہ خام اسٹاک سے زیرِ کار میں جائے گا۔')}</p>
        </section>}
        <Field>{t('Note (optional)', 'نوٹ (اختیاری)')}<textarea name="note" rows={2} maxLength={1000} dir="auto" value={note} onChange={e => edit(() => setNote(e.target.value))} /></Field>
        {isAdmin && <ReasonField label={t('Reason for this admin action', 'ایڈمن کارروائی کی وجہ')} value={reason} onChange={value => edit(() => setReason(value))} />}
      </FormProblems.Provider></fieldset>
      {checked && (problems.length > 0 || !choice) && <ProblemList problems={choice ? problems : [[finishing ? 'Choose how much is finished.' : 'Choose how much to send.', finishing ? 'منتخب کریں کہ کتنا تیار ہوا۔' : 'منتخب کریں کہ کتنا بھیجنا ہے۔']]} attempt={attempt} />}
      {!online && <p className="id-offline" role="status"><WifiOff size={20} aria-hidden="true" /><span>{t('No signal. Nothing is lost: the amount stays on this phone. Send when the signal is back.', 'سگنل نہیں ہے۔ کچھ ضائع نہیں ہوا: مقدار اسی فون پر محفوظ ہے۔ سگنل آنے پر بھیجیں۔')}</span></p>}
      {online && wasOffline && !busy && !error && <p className="id-back" role="status"><CheckCircle2 size={20} aria-hidden="true" /><span>{t('Signal is back. You can send now.', 'سگنل واپس آ گیا۔ اب بھیج سکتے ہیں۔')}</span></p>}
      {error && <p className="live-error" role="alert"><TriangleAlert size={20} aria-hidden="true" /><span>{error} {t('The amount is kept; press the button again. The stock moves only once.', 'مقدار محفوظ ہے؛ بٹن دوبارہ دبائیں۔ اسٹاک صرف ایک بار منتقل ہوگا۔')}</span></p>}
      <div className="live-actions">
        <button type="submit" className="button primary id-send" disabled={busy}>{busy ? <LoaderCircle className="live-spinning" size={20} aria-hidden="true" /> : finishing ? <PackageCheck size={20} aria-hidden="true" /> : <Factory size={20} aria-hidden="true" />}{busy ? t('Sending…', 'بھیجا جا رہا ہے…') : title}</button>
        <button type="button" className="button" disabled={busy} onClick={() => dialog.current?.close()}>{t('Cancel', 'منسوخ کریں')}</button>
      </div>
    </form>
  </dialog>;
}

export interface ReverseControlProps {
  label: string; // the secondary button, already translated
  impact: string; // what will happen, shown before anything is saved
  confirm: string; // the save button, already translated
  isAdmin: boolean; // an admin also gives the intervention reason
  minLength?: number; // the server minimum: 3 for reversals, 5 for stock adjustments
  /** When the admin's reason is also sent as `interventionReason`, the server checks it as one (5–1000 characters). Opt in per route after checking the server handler. */
  adminIntervention?: boolean;
  run: (request: { id: string; reason: string; interventionReason?: string }) => Promise<void>; // throws on failure
  /** Keeps the open form and its reason across an idle lock for the same person, under this key (kept-draft.ts). */
  keepAs?: string;
}

/** A secondary button that opens an inline form: the reason is required and the effect is shown first. The request id changes whenever the reason changes, and stays the same when a failed save is retried (after an idle lock too, with `keepAs`), so one reversal is never applied twice. */
export function ReverseControl({ label, impact, confirm, isAdmin, minLength = 3, adminIntervention = false, run, keepAs }: ReverseControlProps) {
  const { t, language } = useLanguage();
  const [open, setOpen] = useKeptDraft(keepAs ? `${keepAs}/open` : null, false), [why, setWhy] = useKeptDraft(keepAs ? `${keepAs}/why` : null, ''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const forget = useForgetKept();
  // The id is kept only while the form is open (this control stays mounted as a button on every row).
  const [id, renewId] = useKeptRequestId(keepAs && open ? `${keepAs}/requestId` : null);
  const close = () => { setOpen(false); setWhy(''); setError(''); renewId(); forget(keepAs); };
  async function submit(event: FormEvent) {
    event.preventDefault(); if (busy) return;
    const reason = why.trim();
    if (reason.length < minLength || reason.length > 500) { setError(t(`Give a reason of ${minLength} to 500 characters.`, `${minLength} سے 500 حروف کی وجہ لکھیں۔`)); return; }
    const asIntervention = isAdmin && adminIntervention ? textProblem(why, ['The reason', 'وجہ'], 5, 1000, 'multiline') : null;
    if (asIntervention) { setError(t('An admin reversal needs a reason of at least 5 characters.', 'ایڈمن کو الٹنے کے لیے کم از کم 5 حروف کی وجہ لکھنی ہوگی۔')); return; }
    setBusy(true); setError('');
    try { await run({ id, reason, ...(isAdmin ? { interventionReason: reason } : {}) }); close(); }
    catch (caught) { setError(errorMessage(caught, language)); }
    finally { setBusy(false); }
  }
  if (!open) return <button className="button" type="button" onClick={() => setOpen(true)}>{label}</button>;
  return <form className="reverse-form live-panel" onSubmit={event => void submit(event)} aria-label={label} noValidate>
    <p className="live-muted">{impact}</p>
    <Field>{t('Reason for this reversal', 'اس الٹنے کی وجہ')}<textarea rows={2} maxLength={500} value={why} onChange={event => { renewId(); setWhy(event.target.value); }} required /></Field>
    {error && <p className="live-error" role="alert"><TriangleAlert size={18} aria-hidden="true" />{error}</p>}
    <div className="live-actions"><button className="button primary" disabled={busy}>{busy ? <LoaderCircle className="live-spinning" size={20} aria-hidden="true" /> : null}{busy ? t('Saving…', 'محفوظ ہو رہا ہے…') : confirm}</button><button className="button" type="button" disabled={busy} onClick={close}>{t('Cancel', 'منسوخ کریں')}</button></div>
  </form>;
}
