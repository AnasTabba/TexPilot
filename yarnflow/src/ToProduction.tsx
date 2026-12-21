import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useForgetKept, useKeptDraft, useKeptRequestId } from './shared/kept-draft';
import { CheckCheck, CheckCircle2, Factory, LoaderCircle, TriangleAlert } from 'lucide-react';
import { Field, FormProblems, ProblemList, errorMessage } from './shared/forms';
import { ActionBar, KeyFacts, NumberWithUnit } from './shared/ui';
import { useLanguage } from './shared/i18n';
import { ReasonField, portal } from './PortalCommon';
import { gramsFromKg } from './inventory-client';
import { productionProblems, textProblem } from './stock-validation';
import './inspect-arrival.css';
import './attention-widget.css';

export type ProductionMode = 'start' | 'finish';
// rawGrams is the stock on hand for the mode: raw stock when starting production, work-in-progress stock when finishing it.
export interface ProductionJob { lotId: string; batch: string; productName: string; rawGrams: number; mode?: ProductionMode }
interface Props extends ProductionJob { isAdmin: boolean; onClose: () => void; onDone: (message: string) => Promise<void> }

/** Whole grams as kg text: 1234 becomes "1.234". */
export const kgText = (grams: number) => String(grams / 1000);

/** Moves raw stock of one batch into production (start), or work-in-progress stock into finished stock (finish). Retrying with the same values replays the same request id. */
export default function ToProduction({ lotId, batch, productName, rawGrams, mode = 'start', isAdmin, onClose, onDone }: Props) {
  const { t, language } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const finishing = mode === 'finish';
  const [kg, setKg] = useKeptDraft(`production.${mode}:${lotId}/kg`, kgText(rawGrams)), [note, setNote] = useKeptDraft(`production.${mode}:${lotId}/note`, ''), [reason, setReason] = useKeptDraft(`production.${mode}:${lotId}/reason`, '');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [reviewing, setReviewing] = useState(false);
  const forget = useForgetKept(), kept = `production.${mode}:${lotId}`;
  // Kept with the sheet's draft, so a send whose answer was lost, sent again after an idle lock, moves the stock once.
  const [id, renewId] = useKeptRequestId(`${kept}/requestId`);
  // Every problem at once, with the server's own rules (stock-validation.ts); shown after the first blocked attempt and kept up to date.
  const [checked, setChecked] = useState(false), [attempt, setAttempt] = useState(0);
  const problems = productionProblems({ kg, availableGrams: rawGrams, finishing, note, isAdmin, reason });
  const review = () => { if (problems.length) { setChecked(true); setReviewing(false); setAttempt(value => value + 1); return; } setReviewing(true); setError(''); };
  useEffect(() => { const d = dialog.current; if (d && !d.open) d.showModal(); }, []);
  // Any change to the values makes a new request id, so an edited request is never mistaken for the old one.
  const edit = (change: () => void) => { renewId(); change(); };
  const quick = (share: number) => kgText(share === 1 ? rawGrams : Math.floor(rawGrams * share));
  const shares: [string, number][] = [['25%', 0.25], ['50%', 0.5], [t('All', 'سب'), 1]];

  async function submit(event: FormEvent) {
    event.preventDefault(); if (busy) return;
    const why = reason.trim(), text = note.trim();
    if (problems.length) { setChecked(true); setReviewing(false); setAttempt(value => value + 1); return; }
    let grams: number;
    try { grams = gramsFromKg(kg); } catch (caught) { setError(errorMessage(caught, language)); return; }
    if (grams > rawGrams) { setError(finishing
      ? t(`Only ${kgText(rawGrams)} kg of work in progress is on hand for this batch.`, `اس بیچ میں ${kgText(rawGrams)} کلوگرام زیرِ کار اسٹاک موجود ہے۔`)
      : t(`Only ${kgText(rawGrams)} kg of raw stock is on hand for this batch.`, `اس بیچ میں ${kgText(rawGrams)} کلوگرام خام اسٹاک موجود ہے۔`)); return; }
    if (isAdmin && why.length < 5) { setError(t('Give a reason of at least 5 characters for this admin action.', 'ایڈمن کارروائی کی کم از کم 5 حروف کی وجہ لکھیں۔')); return; }
    setBusy(true); setError('');
    try {
      await portal(finishing ? '/stock/finish' : '/stock/production', { id, lotId, grams, ...(text ? { note: text } : {}), ...(isAdmin ? { interventionReason: why } : {}) });
      forget(kept);
      await onDone(finishing
        ? t(`${kgText(grams)} kg of batch ${batch} moved to finished stock.`, `بیچ ${batch} کے ${kgText(grams)} کلوگرام تیار اسٹاک میں منتقل ہو گئے۔`)
        : t(`${kgText(grams)} kg of batch ${batch} sent to production.`, `بیچ ${batch} کے ${kgText(grams)} کلوگرام پیداوار کے لیے بھیج دیے گئے۔`));
    } catch (caught) {
      setError(errorMessage(caught, language));
    } finally { setBusy(false); }
  }

  return <dialog ref={dialog} className="inspect-arrival to-production" aria-labelledby="to-production-title" onClose={() => { forget(kept); onClose(); }}
    onCancel={e => { if (busy) e.preventDefault(); }} onClick={e => { if (e.target === e.currentTarget && !busy) dialog.current?.close(); }}>
    <form className="inspect-arrival-form" onSubmit={submit} noValidate>
      <header><h2 id="to-production-title">{finishing ? t('Finish production', 'پیداوار مکمل کریں') : t('Send to production', 'پیداوار کے لیے بھیجیں')}</h2>
        {finishing && <p>{t('Move finished yarn out of work in progress.', 'تیار دھاگہ زیرِ کار اسٹاک سے نکال کر تیار اسٹاک میں ڈالیں۔')}</p>}
        <p>{productName}, {t('Batch', 'بیچ')} {batch}</p>
        <p>{finishing ? t('Work in progress available:', 'دستیاب زیرِ کار اسٹاک:') : t('Raw stock available:', 'دستیاب خام اسٹاک:')} <strong>{kgText(rawGrams)} kg</strong></p></header>
      <fieldset disabled={busy} className="inspect-arrival-fields" hidden={reviewing}><FormProblems.Provider value={checked ? problems : []}>
        <NumberWithUnit label={finishing ? t('Finished yarn', 'تیار دھاگہ') : t('Raw stock to send', 'بھیجا جانے والا خام اسٹاک')} unit="kg" name="kg" value={kg} onChange={value => edit(() => setKg(value))} min={0.001} max={rawGrams / 1000} step={0.001} required />
        <div className="live-segments" role="group" aria-label={t('Quick amounts', 'فوری مقدار')}>
          {shares.map(([label, share]) => <button key={label} type="button" aria-pressed={kg === quick(share)} onClick={() => edit(() => setKg(quick(share)))}>{label}</button>)}
        </div>
        <Field>{t('Note (optional)', 'نوٹ (اختیاری)')}<textarea name="note" rows={2} maxLength={1000} value={note} onChange={e => edit(() => setNote(e.target.value))} /></Field>
        {isAdmin && <ReasonField label={t('Reason for this admin action', 'ایڈمن کارروائی کی وجہ')} value={reason} onChange={value => edit(() => setReason(value))} />}
      </FormProblems.Provider></fieldset>
      {reviewing && <section className="live-review" aria-label={t('Entry summary', 'اندراج کا خلاصہ')}><h3>{t('Check before sending', 'بھیجنے سے پہلے جانچیں')}</h3><KeyFacts items={[{label:t('Material and batch', 'میٹیریل اور بیچ'),value:`${productName}, ${batch}`},{label:t('Amount', 'مقدار'),value:`${kg} kg`},{label:t('Note', 'نوٹ'),value:note || t('None', 'کوئی نہیں')}]}/></section>}
      {checked && !reviewing && <ProblemList problems={problems} attempt={attempt} />}
      {error && <p className="live-error" role="alert"><TriangleAlert size={20} aria-hidden="true" />{error}</p>}
      <ActionBar primary={{label:busy?t('Sending…','بھیجا جا رہا ہے…'):reviewing?finishing?t('Mark finished','تیار نشان زد کریں'):t('Send to production','پیداوار کے لیے بھیجیں'):t('Review amount','مقدار کا جائزہ لیں'),icon:busy?<LoaderCircle className="live-spinning" size={20} aria-hidden="true"/>:reviewing?finishing?<CheckCircle2 size={20} aria-hidden="true"/>:<Factory size={20} aria-hidden="true"/>:<CheckCheck size={20} aria-hidden="true"/>,onClick:reviewing?()=>{}:review,type:reviewing?'submit':'button',disabled:busy}} secondary={reviewing?{label:t('Edit amount','مقدار بدلیں'),onClick:()=>setReviewing(false),disabled:busy}:{label:t('Cancel','منسوخ کریں'),onClick:()=>dialog.current?.close(),disabled:busy}} />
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
