import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Camera, CheckCircle2, CircleAlert, LoaderCircle, RotateCcw, Send, Trash2, TriangleAlert, WifiOff, XCircle } from 'lucide-react';
import { useForgetKept, useKeptDraft, useKeptRequestId } from './shared/kept-draft';
import { ChoiceTiles } from './shared/ui';
import { errorMessage } from './shared/forms';
import { useLanguage } from './shared/i18n';
import { quantity } from './erp-client';
import { isolate } from './shared/bidi';
import { inventoryRequest as api } from './inventory-client';
import './inspect-delivery.css';

/**
 * One delivery, inspected on one screen (21 Dec): what did you find (all good, some rejected, reject all), a photo,
 * the issue when something is rejected, a summary, then Send. It writes the same records as the step-by-step draft
 * (a draft inspection with its quantities, the issue, the photos, then submit), so the supervisor sees nothing new.
 *
 * Nothing typed is lost: the answers and the request ids are kept for the same person across an idle lock (useKeptDraft,
 * useKeptRequestId), so sending again after a lost answer replays the same records instead of making a second set.
 * Steps the server has already saved are remembered and not changed afterwards. Photos stay in memory only (a phone
 * is shared; originals are never written to its storage), so after an idle lock the screen asks for the photo again.
 */
export type Severity = 'minor' | 'major' | 'critical';
export interface Delivery { id: string; reference: string; supplier_name: string; product_name?: string; unit: string; open_milli: number; draft_id?: string | null; draft_accepted?: number | null; draft_rejected?: number | null; draft_has_photo?: boolean; draft_has_issue?: boolean }
/** A past issue of this inspector's, with where it came from, to suggest the issue types they use for this supplier. */
export interface PastIssue { supplier: string; product: string; type: string; severity: Severity; at: number }
type Outcome = '' | 'all' | 'some' | 'none';
interface LotRow { id: string; supplier_name: string; product_name: string }
interface InspectionRow { id: string; lot_id: string; created_at?: number; status?: string; issues: { type: string; severity: Severity }[] }

/** Phone photos are often several MB; send a JPEG of at most 2000 px so uploads are quick and fit the photo store. */
export async function shrink(file: File): Promise<File> {
  if (file.size < 1.5 * 1024 * 1024) return file;
  try {
    const image = await createImageBitmap(file), scale = Math.min(1, 2000 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas'); canvas.width = Math.round(image.width * scale); canvas.height = Math.round(image.height * scale);
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', 0.85));
    return blob ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}
async function upload(fields: Record<string, string>, file: File) {
  const form = new FormData(); for (const [key, value] of Object.entries(fields)) form.set(key, value); form.set('photo', file);
  const response = await fetch('/api/erp/qc/photos', { method: 'POST', body: form, credentials: 'same-origin', cache: 'no-store', redirect: 'error' }).catch(() => null);
  if (!response) throw new Error('Could not confirm the upload. Check the connection and pick the photo again.');
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || 'The photo was not saved. Try again.');
}
/** A rejected quantity typed in kg or tonnes as milli-units; null when it is not a number with up to 3 decimals. */
function parseQuantity(value: string): number | null {
  const v = value.trim().replace(',', '.');
  return /^\d+(\.\d{1,3})?$/.test(v) ? Math.round(Number(v) * 1000) : null;
}
function usePreview(file: File | null) {
  const [url, setUrl] = useState('');
  useEffect(() => { if (!file) { setUrl(''); return; } const next = URL.createObjectURL(file); setUrl(next); return () => URL.revokeObjectURL(next); }, [file]);
  return url;
}
/** Issue types the trade uses for yarn and cloth, offered when this inspector has none of their own for the supplier yet. */
const COMMON_ISSUES: readonly [string, string][] = [
  ['Shade variation', 'شیڈ کا فرق'], ['Count out of range', 'کاؤنٹ حد سے باہر'], ['Weak yarn', 'کمزور دھاگہ'],
  ['Short weight', 'وزن کم'], ['Wet or damaged cartons', 'گیلے یا خراب کارٹن'], ['Stains or dirt', 'داغ یا گندگی'],
];
/** The inspector's own issue types for this supplier first (newest first), then for this material, then the common ones. */
export function issueSuggestions(history: readonly PastIssue[], supplier: string, product: string, common: readonly string[]) {
  const ordered = [...history].sort((a, b) => b.at - a.at);
  const seen = new Set<string>(), types: string[] = [], severity = new Map<string, Severity>();
  const add = (type: string) => { const key = type.trim().toLowerCase(); if (!key || seen.has(key)) return; seen.add(key); types.push(type.trim()); };
  for (const row of ordered) if (!severity.has(row.type.trim().toLowerCase())) severity.set(row.type.trim().toLowerCase(), row.severity);
  // A severity this inspector gave the same type for the same supplier wins over one given elsewhere.
  for (const row of ordered.filter(item => item.supplier === supplier).reverse()) severity.set(row.type.trim().toLowerCase(), row.severity);
  ordered.filter(row => row.supplier === supplier).forEach(row => add(row.type));
  const mine = types.length;
  ordered.filter(row => row.product === product).forEach(row => add(row.type));
  common.forEach(add);
  return { types: types.slice(0, Math.max(6, mine)), fromSupplier: mine, severityOf: (type: string) => severity.get(type.trim().toLowerCase()) };
}
/** Past issues from the inspection and lot lists the Inspections page already reads. */
export function pastIssues(lots: readonly LotRow[], inspections: readonly InspectionRow[]): PastIssue[] {
  const byId = new Map(lots.map(lot => [lot.id, lot]));
  return inspections.flatMap(row => { const lot = byId.get(row.lot_id); return lot ? row.issues.map(issue => ({ supplier: lot.supplier_name, product: lot.product_name, type: issue.type, severity: issue.severity, at: row.created_at ?? 0 })) : []; });
}

function PhotoPick({ label, file, onPick, saved, required }: { label: string; file: File | null; onPick: (file: File) => void; saved: boolean; required: boolean }) {
  const { t } = useLanguage(); const preview = usePreview(file);
  const input = <input className="id-file-input" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" aria-label={file ? t('Retake the photo', 'تصویر دوبارہ لیں') : label}
    onChange={event => { const next = event.target.files?.[0]; event.target.value = ''; if (next) onPick(next); }} />;
  return <div className={`id-photo${file || saved ? ' has-photo' : ''}`}>
    <p className="id-label">{label}{!required && <small> {t('(optional)', '(اختیاری)')}</small>}</p>
    {file || saved ? <div className="id-photo-row">
      {preview ? <img className="id-preview" src={preview} alt={t('The photo you took', 'آپ کی لی گئی تصویر')} /> : <span className="id-preview is-saved" aria-hidden="true"><CheckCircle2 size={28} /></span>}
      <div className="id-photo-copy">
        <span className="id-ok"><CheckCircle2 size={18} aria-hidden="true" />{saved ? t('Photo saved', 'تصویر محفوظ ہو گئی') : t('Photo added', 'تصویر شامل ہو گئی')}</span>
        {!saved && <label className="button id-file"><RotateCcw size={18} aria-hidden="true" /><span>{t('Retake', 'دوبارہ لیں')}</span>{input}</label>}
      </div>
    </div> : <label className={`button id-file id-take${required ? ' primary' : ''}`}><Camera size={22} aria-hidden="true" /><span>{t('Take a photo', 'تصویر لیں')}</span>{input}</label>}
  </div>;
}

export default function InspectDelivery({ delivery, isAdmin, history, onDone, onCancel, children }: {
  delivery: Delivery; isAdmin: boolean; history?: readonly PastIssue[]; onDone: (message: string, inspectionId: string) => Promise<void> | void; onCancel?: () => void; children?: ReactNode;
}) {
  const { t, language } = useLanguage();
  const kept = `inspect.arrival:${delivery.id}`, forget = useForgetKept();
  const resuming = !!delivery.draft_id;
  const [inspectionId] = useKeptRequestId(resuming ? null : `${kept}/inspectionId`), [issueId] = useKeptRequestId(`${kept}/issueId`);
  const id = delivery.draft_id || inspectionId;
  const [outcome, setOutcome] = useKeptDraft<Outcome>(`${kept}/outcome`, '');
  const [rejectedText, setRejectedText] = useKeptDraft(`${kept}/rejected`, '');
  const [issueType, setIssueType] = useKeptDraft(`${kept}/issueType`, ''), [severity, setSeverity] = useKeptDraft<Severity>(`${kept}/severity`, 'major');
  const [description, setDescription] = useKeptDraft(`${kept}/description`, ''), [comment, setComment] = useKeptDraft(`${kept}/comment`, ''), [reason, setReason] = useKeptDraft(`${kept}/reason`, '');
  // What the server already holds from an earlier try; those parts are not sent or changed again.
  const [keptSaved, setSaved] = useKeptDraft(`${kept}/saved`, { counts: false, issue: false, photo: false, issuePhoto: false });
  // A draft started elsewhere (the step-by-step page) may already hold its photo or its issue.
  const saved = { ...keptSaved, photo: keptSaved.photo || !!delivery.draft_has_photo, issue: keptSaved.issue || !!delivery.draft_has_issue };
  const [file, setFile] = useState<File | null>(null), [issueFile, setIssueFile] = useState<File | null>(null);
  const photoIds = useRef({ photo: crypto.randomUUID(), issuePhoto: crypto.randomUUID() });
  const [busy, setBusy] = useState(''), [slow, setSlow] = useState(false), [error, setError] = useState(''), [problems, setProblems] = useState<string[]>([]);
  const [online, setOnline] = useState(() => navigator.onLine), [wasOffline, setWasOffline] = useState(false);
  const [past, setPast] = useState<readonly PastIssue[]>(history ?? []);
  const sendRef = useRef<HTMLDivElement>(null), photoRef = useRef<HTMLDivElement>(null);

  useEffect(() => { if (history) setPast(history); }, [history]);
  // Opened from Stock (no lists at hand): read this inspector's past issues once for the suggestions. Failing is fine.
  useEffect(() => {
    if (history) return; let alive = true;
    Promise.all([api<{ lots: LotRow[] }>('/erp/qc/lots'), api<{ inspections: InspectionRow[] }>('/erp/qc/inspections?mine=1')])
      .then(([a, b]) => { if (alive) setPast(pastIssues(a.lots, b.inspections)); }).catch(() => {});
    return () => { alive = false; };
  }, [history]);
  useEffect(() => {
    const change = () => { setOnline(navigator.onLine); if (!navigator.onLine) setWasOffline(true); };
    window.addEventListener('online', change); window.addEventListener('offline', change);
    return () => { window.removeEventListener('online', change); window.removeEventListener('offline', change); };
  }, []);

  const open = resuming ? (delivery.draft_accepted ?? 0) + (delivery.draft_rejected ?? 0) : delivery.open_milli, unit = delivery.unit;
  const fixed = resuming || saved.counts;
  const chosen: Outcome = resuming ? ((delivery.draft_rejected ?? 0) === 0 ? 'all' : (delivery.draft_accepted ?? 0) === 0 ? 'none' : 'some') : outcome;
  const typedRejected = parseQuantity(rejectedText);
  const rej = resuming ? (delivery.draft_rejected ?? 0) : chosen === 'all' ? 0 : chosen === 'none' ? open : (typedRejected ?? 0);
  const acc = open - rej;
  const amount = (milli: number) => <bdi dir="ltr">{quantity(milli)} {unit}</bdi>;
  const { types, fromSupplier, severityOf } = useMemo(() => issueSuggestions(past, delivery.supplier_name, delivery.product_name ?? '', COMMON_ISSUES.map(([en, ur]) => language === 'ur' ? ur : en)), [past, delivery.supplier_name, delivery.product_name, language]);

  const pickType = (type: string) => { setIssueType(type); const last = severityOf(type); if (last) setSeverity(last); };
  const choose = (next: string) => {
    setOutcome(next as Outcome); setProblems([]);
    // The next thing to do comes into view: the count for "some rejected", otherwise the photo.
    requestAnimationFrame(() => (next === 'some' ? document.getElementById(`id-rejected-${delivery.id}`) : photoRef.current)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
    if (next === 'some') setTimeout(() => document.getElementById(`id-rejected-${delivery.id}`)?.focus({ preventScroll: true }), 50);
  };

  function check() {
    const list = [
      !chosen ? t('Choose what you found.', 'منتخب کریں کہ آپ کو کیا ملا۔') : '',
      chosen === 'some' && typedRejected === null ? t('Type the rejected quantity as a number.', 'مسترد مقدار نمبر میں لکھیں۔') : '',
      chosen === 'some' && typedRejected !== null && (typedRejected <= 0 || typedRejected >= open) ? t(`The rejected quantity must be more than 0 and less than ${quantity(open)} ${unit}.`, `مسترد مقدار 0 سے زیادہ اور ${isolate(`${quantity(open)} ${unit}`)} سے کم ہو۔`) : '',
      chosen && acc > 0 && !file && !saved.photo ? t('Take a photo of the accepted goods.', 'قبول شدہ مال کی تصویر لیں۔') : '',
      chosen && rej > 0 && !saved.issue && issueType.trim().length < 2 ? t('Choose or type what is wrong.', 'منتخب کریں یا لکھیں کہ کیا خرابی ہے۔') : '',
      chosen && rej > 0 && !saved.issue && description.trim().length < 5 ? t('Describe the rejected goods in a few words (5 letters or more).', 'مسترد مال چند الفاظ میں بیان کریں (کم از کم 5 حروف)۔') : '',
      isAdmin && reason.trim().length < 5 ? t('Give a reason of at least 5 characters for this admin action.', 'ایڈمن کارروائی کی کم از کم 5 حروف کی وجہ لکھیں۔') : '',
    ].filter(Boolean);
    setProblems(list); return list.length === 0;
  }

  async function send() {
    if (busy || !check()) return;
    if (!navigator.onLine) { setOnline(false); setWasOffline(true); setError(''); return; }
    setError(''); setSlow(false);
    const slowTimer = setTimeout(() => setSlow(true), 8000);
    const base: Record<string, string> = isAdmin ? { interventionReason: reason.trim() } : {};
    const steps = [!fixed, rej > 0 && !saved.issue, acc > 0 && !saved.photo, rej > 0 && !!issueFile && !saved.issuePhoto, true].filter(Boolean).length;
    let step = 0; const say = (en: string, ur: string) => { step++; setBusy(t(`${en} (${step} of ${steps})`, `${ur} (${step} از ${steps})`)); };
    try {
      if (!fixed) { say('Saving the counts', 'گنتی محفوظ ہو رہی ہے'); await api('/erp/qc/inspections', { id, lotId: delivery.id, acceptedMilli: acc, rejectedMilli: rej, note: comment.trim(), ...base }); setSaved(old => ({ ...old, counts: true })); }
      if (rej > 0 && !saved.issue) { say('Saving the issue', 'مسئلہ محفوظ ہو رہا ہے'); await api('/erp/qc/issues', { id: issueId, inspectionId: id, type: issueType.trim(), severity, description: description.trim(), ...base }); setSaved(old => ({ ...old, issue: true })); }
      if (acc > 0 && !saved.photo && file) { say('Sending the photo', 'تصویر بھیجی جا رہی ہے'); await upload({ id: photoIds.current.photo, inspectionId: id, ...base }, await shrink(file)); setSaved(old => ({ ...old, photo: true })); }
      if (rej > 0 && issueFile && !saved.issuePhoto) { say('Sending the issue photo', 'مسئلے کی تصویر بھیجی جا رہی ہے'); await upload({ id: photoIds.current.issuePhoto, issueId, ...base }, await shrink(issueFile)); setSaved(old => ({ ...old, issuePhoto: true })); }
      say('Handing it to the supervisor', 'سپروائزر کو بھیجا جا رہا ہے');
      try { await api('/erp/qc/inspections/submit', { id, ...base }); }
      catch (e) {
        // The answer to an earlier try may have been lost after the server took it: then it is already with the supervisor.
        const mine = await api<{ inspections: { id: string }[] }>('/erp/qc/inspections?mine=1&status=submitted').catch(() => null);
        if (!mine?.inspections.some(row => row.id === id)) throw e;
      }
      forget(kept);
      await onDone(acc > 0 && rej > 0
        ? t(`Sent to the supervisor. ${delivery.reference}: ${quantity(acc)} ${unit} accepted, ${quantity(rej)} ${unit} rejected. The supervisor decides both.`, `سپروائزر کو بھیج دیا گیا۔ ${isolate(delivery.reference)}: ${isolate(`${quantity(acc)} ${unit}`)} قبول، ${isolate(`${quantity(rej)} ${unit}`)} مسترد۔ دونوں کا فیصلہ سپروائزر کرے گا۔`)
        : rej > 0
          ? t(`Sent to the supervisor. ${delivery.reference}: all ${quantity(rej)} ${unit} rejected. The supervisor decides the return and any claim.`, `سپروائزر کو بھیج دیا گیا۔ ${isolate(delivery.reference)}: پورا ${isolate(`${quantity(rej)} ${unit}`)} مسترد۔ واپسی اور کلیم کا فیصلہ سپروائزر کرے گا۔`)
          : t(`Sent to the supervisor. ${delivery.reference}: all ${quantity(acc)} ${unit} accepted. It goes into stock when the supervisor agrees.`, `سپروائزر کو بھیج دیا گیا۔ ${isolate(delivery.reference)}: پورا ${isolate(`${quantity(acc)} ${unit}`)} قبول۔ سپروائزر کی منظوری پر اسٹاک میں آئے گا۔`), id);
    } catch (e) {
      setError(navigator.onLine ? errorMessage(e, language) : '');
      if (!navigator.onLine) { setOnline(false); setWasOffline(true); }
    } finally { clearTimeout(slowTimer); setBusy(''); setSlow(false); }
  }

  async function startAgain() {
    if (busy) return;
    if (isAdmin && reason.trim().length < 5) { setProblems([t('Give a reason of at least 5 characters for this admin action.', 'ایڈمن کارروائی کی کم از کم 5 حروف کی وجہ لکھیں۔')]); return; }
    setBusy(t('Deleting the saved draft', 'محفوظ مسودہ حذف ہو رہا ہے')); setError('');
    try {
      await api('/erp/qc/inspections/delete', { id, ...(isAdmin ? { interventionReason: reason.trim() } : {}) });
      forget(kept);
      await onDone(t(`The draft of ${delivery.reference} was deleted. The delivery waits for inspection.`, `${isolate(delivery.reference)} کا مسودہ حذف ہو گیا۔ آمد معائنے کا منتظر ہے۔`), '');
    } catch (e) { setError(errorMessage(e, language)); } finally { setBusy(''); }
  }

  const ready = !!chosen && (chosen !== 'some' || (typedRejected !== null && typedRejected > 0 && typedRejected < open));
  const severityName = (value: Severity) => value === 'minor' ? t('Minor', 'معمولی') : value === 'major' ? t('Major', 'بڑا') : t('Critical', 'سنگین');
  return <div className="id-form" aria-busy={!!busy}>
    <fieldset className="id-fields" disabled={!!busy}>
      <legend className="ui-sr-only">{t(`Inspect ${delivery.reference}`, `${isolate(delivery.reference)} کا معائنہ`)}</legend>
      {fixed && <p className="id-note"><CheckCircle2 size={20} aria-hidden="true" /><span>{resuming
        ? t('You started this inspection earlier. The counts are saved; add what is still missing and send it.', 'آپ نے یہ معائنہ پہلے شروع کیا تھا۔ گنتی محفوظ ہے؛ جو باقی ہے شامل کر کے بھیجیں۔')
        : t('The counts are saved on the server. Add what is still missing and send it.', 'گنتی سرور پر محفوظ ہے۔ جو باقی ہے شامل کر کے بھیجیں۔')}</span></p>}
      <div className="id-outcome">
        <ChoiceTiles name={`id-outcome-${delivery.id}`} label={t('What did you find?', 'آپ کو کیا ملا؟')} value={chosen} onChange={fixed ? () => {} : choose} options={[
          { value: 'all', title: t('All good', 'سب ٹھیک ہے'), hint: t(`Accept all ${quantity(open)} ${unit}`, `پورا ${isolate(`${quantity(open)} ${unit}`)} قبول کریں`), icon: <CheckCircle2 aria-hidden="true" /> },
          { value: 'some', title: t('Some is bad', 'کچھ خراب ہے'), hint: t('Count what you reject', 'مسترد مال گنیں'), icon: <CircleAlert aria-hidden="true" /> },
          { value: 'none', title: t('Reject all', 'سب مسترد کریں'), hint: t(`Return all ${quantity(open)} ${unit}`, `پورا ${isolate(`${quantity(open)} ${unit}`)} واپس کریں`), icon: <XCircle aria-hidden="true" /> },
        ]} />
      </div>
      {chosen === 'some' && <div className="live-field id-count">
        <label htmlFor={`id-rejected-${delivery.id}`}>{t(`Rejected (${unit})`, `مسترد (${unit})`)}</label>
        <input id={`id-rejected-${delivery.id}`} inputMode="decimal" enterKeyHint="done" dir="ltr" autoComplete="off" value={fixed ? String(rej / 1000) : rejectedText} disabled={fixed} onChange={e => setRejectedText(e.target.value)} />
        <small className="live-muted">{typedRejected !== null && typedRejected > 0 && typedRejected < open
          ? <>{t('Accepted:', 'قبول:')} {amount(acc)}</>
          : t(`Out of ${quantity(open)} ${unit}. The rest is accepted.`, `${isolate(`${quantity(open)} ${unit}`)} میں سے۔ باقی قبول ہوگا۔`)}</small>
      </div>}
      {ready && acc > 0 && <div ref={photoRef}><PhotoPick label={t('Photo of the accepted goods', 'قبول شدہ مال کی تصویر')} file={file} saved={saved.photo} required onPick={next => { photoIds.current.photo = crypto.randomUUID(); setFile(next); setProblems([]); }} /></div>}
      {ready && rej > 0 && <section className="id-issue" aria-labelledby={`id-issue-${delivery.id}`}>
        <h3 id={`id-issue-${delivery.id}`}>{t('What is wrong?', 'کیا خرابی ہے؟')}</h3>
        {saved.issue ? <p className="id-ok"><CheckCircle2 size={18} aria-hidden="true" />{issueType.trim() ? <>{t('Issue saved:', 'مسئلہ محفوظ:')} <bdi>{issueType}</bdi></> : t('Issue saved', 'مسئلہ محفوظ')}</p> : <>
          <div className="id-chips" role="group" aria-label={fromSupplier ? t(`Issues you found before from ${delivery.supplier_name}`, `${isolate(delivery.supplier_name)} میں پہلے ملنے والے مسائل`) : t('Common issues', 'عام مسائل')}>
            {types.map((type, index) => <button key={type} type="button" className="id-chip" aria-pressed={issueType.trim().toLowerCase() === type.toLowerCase()} onClick={() => pickType(type)}>
              <bdi>{type}</bdi>{index < fromSupplier && <small>{t('before', 'پہلے')}</small>}</button>)}
          </div>
          {fromSupplier > 0 && <p className="live-muted id-hint">{t(`"Before" marks what you found in earlier deliveries from ${delivery.supplier_name}.`, `"پہلے" ان مسائل پر ہے جو آپ کو ${isolate(delivery.supplier_name)} کی پچھلی آمد میں ملے۔`)}</p>}
          <div className="live-field"><label htmlFor={`id-type-${delivery.id}`}>{t('Issue (or type your own)', 'مسئلہ (یا خود لکھیں)')}</label><input id={`id-type-${delivery.id}`} dir="auto" value={issueType} maxLength={80} onChange={e => setIssueType(e.target.value)} /></div>
          <div className="id-severity"><ChoiceTiles name={`id-severity-${delivery.id}`} label={t('How serious?', 'کتنا سنگین؟')} value={severity} onChange={value => setSeverity(value as Severity)} options={(['minor', 'major', 'critical'] as Severity[]).map(value => ({ value, title: severityName(value), icon: null }))} /></div>
          <div className="live-field"><label htmlFor={`id-description-${delivery.id}`}>{t('Describe the rejected goods', 'مسترد مال کی تفصیل')}</label><textarea id={`id-description-${delivery.id}`} dir="auto" rows={2} maxLength={2000} value={description} placeholder={t('Which cartons or rolls, and what you saw', 'کون سے کارٹن یا رول، اور کیا دیکھا')} onChange={e => setDescription(e.target.value)} /></div>
        </>}
        <PhotoPick label={t('Photo of the problem', 'خرابی کی تصویر')} file={issueFile} saved={saved.issuePhoto} required={false} onPick={next => { photoIds.current.issuePhoto = crypto.randomUUID(); setIssueFile(next); }} />
      </section>}
      {ready && <details className="id-more" open={!!comment || undefined}><summary>{t('Add a note (optional)', 'نوٹ شامل کریں (اختیاری)')}</summary>
        <div className="live-field"><label htmlFor={`id-comment-${delivery.id}`}>{t('Note for the supervisor', 'سپروائزر کے لیے نوٹ')}</label><textarea id={`id-comment-${delivery.id}`} dir="auto" rows={2} maxLength={2000} value={comment} disabled={fixed} onChange={e => setComment(e.target.value)} /></div>
      </details>}
      {isAdmin && <div className="live-field">
        <label htmlFor={`id-reason-${delivery.id}`}>{t('Reason for this admin action', 'ایڈمن کارروائی کی وجہ')}</label>
        <input id={`id-reason-${delivery.id}`} value={reason} maxLength={1000} onChange={e => setReason(e.target.value)} required />
        <small className="live-muted">{t('Admins record inspections as an intervention, so a reason is required.', 'ایڈمن معائنہ مداخلت کے طور پر درج کرتے ہیں، اس لیے وجہ ضروری ہے۔')}</small>
      </div>}
    </fieldset>

    {ready && <section className="id-summary" aria-labelledby={`id-summary-${delivery.id}`} ref={sendRef}>
      <h3 id={`id-summary-${delivery.id}`}>{t('You are sending', 'آپ بھیج رہے ہیں')}</h3>
      <dl>
        <div><dt><CheckCircle2 size={18} aria-hidden="true" />{t('Accepted', 'قبول')}</dt><dd>{amount(acc)}{acc > 0 && <small>{file || saved.photo ? t('with a photo', 'تصویر کے ساتھ') : t('photo still needed', 'تصویر ابھی باقی')}</small>}</dd></div>
        <div><dt><XCircle size={18} aria-hidden="true" />{t('Rejected', 'مسترد')}</dt><dd>{amount(rej)}{rej > 0 && <small>{issueType.trim() ? <><bdi>{issueType.trim()}</bdi>{t(', ', '، ')}{severityName(severity)}</> : saved.issue ? t('issue saved', 'مسئلہ محفوظ') : t('issue still needed', 'مسئلہ ابھی باقی')}</small>}</dd></div>
      </dl>
      <p>{t('The supervisor decides next. Nothing goes into stock until then.', 'اگلا فیصلہ سپروائزر کرے گا۔ تب تک کچھ اسٹاک میں نہیں جائے گا۔')}</p>
    </section>}

    {problems.length > 0 && <div className="live-error live-problems" role="alert"><TriangleAlert size={20} aria-hidden="true" /><div><p>{t('Before sending:', 'بھیجنے سے پہلے:')}</p><ul>{problems.map(item => <li key={item}>{item}</li>)}</ul></div></div>}
    {!online && <p className="id-offline" role="status"><WifiOff size={20} aria-hidden="true" /><span>{t('No signal. Nothing is lost: what you entered stays on this phone. Send when the signal is back.', 'سگنل نہیں ہے۔ کچھ ضائع نہیں ہوا: آپ کا درج کیا ہوا اسی فون پر محفوظ ہے۔ سگنل آنے پر بھیجیں۔')}</span></p>}
    {online && wasOffline && !busy && !error && <p className="id-back" role="status"><CheckCircle2 size={20} aria-hidden="true" /><span>{t('Signal is back. You can send now.', 'سگنل واپس آ گیا۔ اب بھیج سکتے ہیں۔')}</span></p>}
    {error && <p className="live-error" role="alert"><TriangleAlert size={20} aria-hidden="true" /><span>{error} {t('Everything you entered is kept; press Send again.', 'آپ کا درج کیا ہوا سب محفوظ ہے؛ دوبارہ بھیجیں دبائیں۔')}</span></p>}
    {busy && <p className="id-progress" role="status"><LoaderCircle className="live-spinning" size={20} aria-hidden="true" /><span>{busy}{slow && <> {t('Slow signal: keep this screen open, it is still sending.', 'سگنل کمزور ہے: یہ اسکرین کھلی رکھیں، بھیجا جا رہا ہے۔')}</>}</span></p>}

    <div className="id-actions">
      {/* Send shows once there is something to send, so the first screen's one job is "What did you find?". */}
      {chosen && <button type="button" className="button primary id-send" disabled={!!busy} onClick={() => void send()}>{busy ? <LoaderCircle className="live-spinning" size={20} aria-hidden="true" /> : <Send size={20} aria-hidden="true" />}{t('Send to supervisor', 'سپروائزر کو بھیجیں')}</button>}
      {onCancel && <button type="button" className="button" disabled={!!busy} onClick={onCancel}>{t('Close', 'بند کریں')}</button>}
      {fixed && <button type="button" className="live-text-button id-again" disabled={!!busy} onClick={() => void startAgain()}><Trash2 size={18} aria-hidden="true" />{t('Delete the saved draft', 'محفوظ مسودہ حذف کریں')}</button>}
      {children}
    </div>
  </div>;
}
