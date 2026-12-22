import { cloneElement, useContext, useEffect, useId, useRef, useState, type FormEvent, type ReactElement } from 'react';
import { KeptDraftOwner, keptKey, type DraftOwner } from './shared/kept-draft';
import { CheckCheck, LoaderCircle, Send, TriangleAlert } from 'lucide-react';
import { inventoryRequest as api, type Member } from './inventory-client';
import { afterPress, errorMessage } from './shared/forms';
import { useLanguage } from './shared/i18n';
import { factoryInput, fixedInput, localFactoryInput, quantity, type Supplier, type SupplierCategory } from './erp-client';
import { lastRequest, repeatValues, type RfqRow } from './purchase-day-rules';
import { Summary, dateWords } from './sales-day';
import { v } from './purchase-day';
import { RFQ_FIELDS, factoryDate, rfqProblems, type Msg, type RfqField, type RfqValues } from './procurement-rules';
import './procurement-layout.css';

/** One labelled control with its hint and its error, wired for screen readers. */
export function CheckedField({ label, error, hint, id, children, className = '' }: { label: string; error?: string; hint?: string; id: string; children: ReactElement<Record<string, unknown>>; className?: string }) {
 const hintId = `${id}-hint`, errorId = `${id}-error`;
 const describedBy = [hint ? hintId : '', error ? errorId : ''].filter(Boolean).join(' ') || undefined;
 return <div className={`live-field pb-field ${className}`}>
  <label htmlFor={id}>{label}</label>
  {cloneElement(children, { id, 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy })}
  {hint && <span id={hintId} className="pb-field-hint">{hint}</span>}
  {error && <span id={errorId} className="pb-field-error"><TriangleAlert size={18} aria-hidden="true" />{error}</span>}
 </div>;
}

// Kept with the other idle-lock drafts (kept-draft.ts): under the workspace and user id, deleted by another person's
// sign-in and by an explicit sign-out. Without a signed-in owner nothing is kept.
const draftKey = (owner: DraftOwner | null) => owner ? keptKey(owner, 'procurement.rfq') : null;
const blank = (categories: SupplierCategory[]): RfqValues => ({ title: '', categoryId: categories[0]?.id || '', specifications: '', qty: '', unit: 'kg', deliveryLocation: '', deadline: localFactoryInput(Date.now() + 2 * 86400000), delivery: localFactoryInput(Date.now() + 14 * 86400000), intervention: '' });
// The entries stay in this tab (not on the server) until saved, so closing the sheet or reloading never loses them.
// The request ID and whether it was already sent are kept with them: if the server created the price request but
// the answer was lost, saving again after a reload resends the same ID, which the server answers with the stored
// record instead of creating a second one.
interface Draft { values: RfqValues; id: string; sent: boolean }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function readDraft(owner: DraftOwner | null): Draft | null {
 const key = draftKey(owner);
 if (!key) return null;
 try {
  const value = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Partial<Draft> | null;
  if (!value || typeof value !== 'object' || !value.values || typeof value.id !== 'string' || !UUID.test(value.id)) return null;
  const values = value.values as Partial<RfqValues>;
  return RFQ_FIELDS.every(field => typeof values[field] === 'string') ? { values: values as RfqValues, id: value.id, sent: value.sent === true } : null;
 } catch { return null; }
}
const writeDraft = (owner: DraftOwner | null, draft: Draft | null) => { const key = draftKey(owner); if (!key) return; try { if (draft) sessionStorage.setItem(key, JSON.stringify(draft)); else sessionStorage.removeItem(key); } catch { /* Without storage the form still works; entries last while it is open. */ } };

/**
 * New price request. The record page around it carries the heading; Cancel (and Back on a phone) closes it.
 * Every field is checked with the server's own rules at once, so one save shows every problem.
 * 22 Dec: it starts from the newest price request (same yarn, quantity and place, dates moved to today) with the
 * fields folded away under "Change the details", and a "You are sending" summary above one Send button that saves
 * and publishes to the approved suppliers of that yarn with the same kept request id. Save as draft stays.
 */
export function RfqForm({ member, categories, labelledBy, onSaved, onCancel, rfqs = [], suppliers = [] }: { member: Member; categories: SupplierCategory[]; labelledBy: string; onSaved: (id: string, sentTo: number | null) => Promise<void>; onCancel?: () => void; rfqs?: readonly RfqRow[]; suppliers?: readonly Supplier[] }) {
 const { language, t } = useLanguage();
 const owner = useContext(KeptDraftOwner);
 const [restored] = useState(() => readDraft(owner));
 const [last] = useState(() => restored ? null : lastRequest(rfqs));
 const [id, setId] = useState(() => restored?.id ?? crypto.randomUUID());
 const [values, setValues] = useState<RfqValues>(() => restored?.values ?? (last ? repeatValues(last, Date.now(), categories.map(c => c.id)) : blank(categories)));
 const [fromLast, setFromLast] = useState(!!last);
 const [editing, setEditing] = useState(!last);
 const [showRestored, setShowRestored] = useState(!!restored);
 const [edited, setEdited] = useState<ReadonlySet<RfqField>>(() => new Set(restored || last ? RFQ_FIELDS : []));
 const [touched, setTouched] = useState<ReadonlySet<RfqField>>(() => new Set());
 const [sent, setSent] = useState(() => restored?.sent ?? false);
 const [submitted, setSubmitted] = useState(false), [busy, setBusy] = useState<'' | 'send' | 'draft'>(''), [serverError, setServerError] = useState('');
 const summary = useRef<HTMLDivElement>(null), base = useId();
 const needsIntervention = member.role === 'admin';
 const problems = rfqProblems(values, { now: Date.now(), needsIntervention, categoryIds: categories.map(c => c.id), retry: sent });
 const fieldId = (field: RfqField) => `${base}-${field}`;
 const message = (problem?: Msg) => problem ? t(problem[0], problem[1]) : undefined;
 const shown = (field: RfqField) => submitted || touched.has(field) ? message(problems[field]) : undefined;
 useEffect(() => { if (edited.size || sent) writeDraft(owner, { values, id, sent }); }, [values, edited, owner, id, sent]);
 const change = (field: RfqField) => (event: { target: { value: string } }) => { const value = event.target.value; setValues(old => ({ ...old, [field]: value })); setEdited(old => old.has(field) ? old : new Set(old).add(field)); setServerError(''); };
 // A field is judged when the person leaves it after typing, not on a blur from an untouched field (that shifted the form under the pointer).
 const leave = (field: RfqField) => () => { if (edited.has(field)) afterPress(() => setTouched(old => old.has(field) ? old : new Set(old).add(field))); };
 const bind = (field: RfqField) => ({ value: values[field], onChange: change(field), onBlur: leave(field) });
 const labels: Record<RfqField, string> = {
  title: t('Price request title', 'قیمت کی درخواست کا عنوان'), categoryId: t('Yarn category', 'دھاگے کی قسم'), specifications: t('Specifications (count, composition, quality)', 'تفصیلات (کاؤنٹ، مرکب، معیار)'),
  qty: t('Required quantity', 'مطلوبہ مقدار'), unit: t('Unit', 'اکائی'), deliveryLocation: t('Delivery location', 'ترسیل کی جگہ'),
  deadline: t('Bid deadline (PKT)', 'بولی کی آخری تاریخ (پاکستان)'), delivery: t('Requested delivery (PKT)', 'مطلوبہ ترسیل (پاکستان)'), intervention: t('Why you are acting for this role', 'آپ اس کردار کی جگہ کیوں کام کر رہے ہیں'),
 };
 const listed = RFQ_FIELDS.filter(field => problems[field] && (field !== 'intervention' || needsIntervention));
 function startAgain() { const fresh = blank(categories); setValues(fresh); setEdited(new Set()); setTouched(new Set()); setSubmitted(false); setServerError(''); setShowRestored(false); setFromLast(false); setEditing(true); setSent(false); setId(crypto.randomUUID()); writeDraft(owner, null); }
 // The approved suppliers of the chosen yarn: the price request reaches them when it is published.
 const reach = suppliers.filter(s => s.status === 'approved' && s.categories.includes(values.categoryId));
 async function save(publish: boolean, event?: FormEvent) {
  event?.preventDefault(); if (busy) return;
  setSubmitted(true); setServerError('');
  if (listed.length) { setEditing(true); requestAnimationFrame(() => summary.current?.focus()); return; }
  setBusy(publish ? 'send' : 'draft'); setSent(true);
  try {
   // The same request id every time: a send whose answer was lost returns the stored request, and publishing again is a no-op.
   await api('/erp/rfqs', { id, title: values.title, categoryId: values.categoryId, specifications: values.specifications, quantityMilli: fixedInput(values.qty, 3, 'Quantity'), unit: values.unit, deliveryLocation: values.deliveryLocation, deadlineAt: factoryInput(values.deadline), requestedDeliveryAt: factoryInput(values.delivery), ...(values.intervention ? { interventionReason: values.intervention } : {}) });
   const published = publish ? await api<{ recipients: number }>('/erp/rfqs/publish', { id, ...(values.intervention ? { interventionReason: values.intervention } : {}) }) : null;
   writeDraft(owner, null);
   await onSaved(id, published ? published.recipients : null);
  } catch (error) { setServerError(errorMessage(error, language)); } finally { setBusy(''); }
 }
 const now = localFactoryInput(Date.now());
 const category = categories.find(c => c.id === values.categoryId);
 const deadlineAt = factoryDate(values.deadline), deliveryAt = factoryDate(values.delivery);
 const unit = values.unit === 'kg' ? t('kg', 'کلو') : t('tonne', 'ٹن');
 const specLines = values.specifications.split('\n').map(line => line.trim()).filter(Boolean);
 return <form className="live-form pb-rfq-form id-form sd-form" onSubmit={event => void save(reach.length > 0, event)} noValidate aria-labelledby={labelledBy}>
  {showRestored && <p className="pb-draft-note" role="status">{t('Your unsaved entries are back.', 'آپ کے غیر محفوظ اندراجات واپس آ گئے ہیں۔')}<button type="button" className="live-text-button" onClick={startAgain}>{t('Start again', 'دوبارہ شروع کریں')}</button></p>}
  {fromLast && last && <p className="pd-from" role="status"><span>{t(`Filled in from your last price request, ${last.reference} (${dateWords(last.created_at ?? Date.now(), 'en')}). Change what is different.`, `آپ کی پچھلی قیمت کی درخواست ${v(last.reference, language)} (${dateWords(last.created_at ?? Date.now(), 'ur')}) سے بھرا گیا۔ جو مختلف ہو وہ بدلیں۔`)}</span><button type="button" className="live-text-button" onClick={startAgain}>{t('Start empty', 'خالی شروع کریں')}</button></p>}
  {submitted && listed.length > 0 && <div className="pb-form-summary" role="alert" tabIndex={-1} ref={summary}>
   <p><TriangleAlert size={20} aria-hidden="true" />{listed.length === 1 ? t('Fix 1 thing before saving:', 'محفوظ کرنے سے پہلے 1 چیز درست کریں:') : t(`Fix ${listed.length} things before saving:`, `محفوظ کرنے سے پہلے ${listed.length} چیزیں درست کریں:`)}</p>
   <ul>{listed.map(field => <li key={field}><button type="button" className="live-text-button" onClick={() => document.getElementById(fieldId(field))?.focus()}>{labels[field]}</button>: {message(problems[field])}</li>)}</ul>
  </div>}
  <details className="id-more pd-details" open={editing} onToggle={event => setEditing(event.currentTarget.open)}><summary>{t('Change the details', 'تفصیلات بدلیں')}</summary>
  <fieldset disabled={!!busy}>
   <CheckedField id={fieldId('title')} label={labels.title} error={shown('title')}><input {...bind('title')} maxLength={120} required autoComplete="off" /></CheckedField>
   <CheckedField id={fieldId('categoryId')} label={labels.categoryId} error={shown('categoryId')}><select {...bind('categoryId')} required>{!categories.length && <option value="">{t('No yarn categories yet', 'ابھی دھاگے کی کوئی قسم نہیں')}</option>}{categories.map(c => <option value={c.id} key={c.id}>{language === 'ur' ? c.urdu_name : c.name}</option>)}</select></CheckedField>
   <CheckedField id={fieldId('specifications')} label={labels.specifications} error={shown('specifications')}><textarea {...bind('specifications')} maxLength={4000} required /></CheckedField>
   <div className="live-fields pb-pair">
    <CheckedField id={fieldId('qty')} label={labels.qty} error={shown('qty')} hint={t('For example 100 or 12.5', 'مثلاً 100 یا 12.5')}><input {...bind('qty')} inputMode="decimal" autoComplete="off" required /></CheckedField>
    <CheckedField id={fieldId('unit')} label={labels.unit} error={shown('unit')}><select {...bind('unit')}><option value="kg">kg</option><option value="tonne">tonne</option></select></CheckedField>
   </div>
   <CheckedField id={fieldId('deliveryLocation')} label={labels.deliveryLocation} error={shown('deliveryLocation')}><input {...bind('deliveryLocation')} maxLength={200} required /></CheckedField>
   <div className="live-fields pb-pair">
    <CheckedField id={fieldId('deadline')} label={labels.deadline} error={shown('deadline')}><input type="datetime-local" {...bind('deadline')} min={now} required /></CheckedField>
    <CheckedField id={fieldId('delivery')} label={labels.delivery} error={shown('delivery')} hint={t('On or after the bid deadline', 'بولی کی آخری تاریخ کے دن یا بعد')}><input type="datetime-local" {...bind('delivery')} min={values.deadline || now} required /></CheckedField>
   </div>
   {needsIntervention && <CheckedField id={fieldId('intervention')} label={labels.intervention} error={shown('intervention')}><textarea {...bind('intervention')} maxLength={1000} required /></CheckedField>}
  </fieldset>
  </details>
  {!listed.length && <Summary title={t('You are sending', 'آپ بھیج رہے ہیں')} rows={[
   [t('Yarn', 'دھاگا'), values.title.trim(), language === 'ur' ? category?.urdu_name : category?.name],
   [t('Quantity', 'مقدار'), `${quantity(Math.round(Number(values.qty) * 1000))} ${values.unit}`],
   // What every supplier is asked to quote for, though it may be folded under "Change the details": its first line.
   [t('Specifications', 'تفصیلات'), specLines[0] ?? '', specLines.length > 1 ? t(`and ${specLines.length - 1} more line${specLines.length === 2 ? '' : 's'}`, `اور ${specLines.length - 1} مزید ${specLines.length === 2 ? 'سطر' : 'سطریں'}`) : undefined],
   [t('Bids by', 'بولی کی آخری تاریخ'), deadlineAt ? dateWords(deadlineAt, language) : ''],
   [t('Delivery', 'ترسیل'), deliveryAt ? dateWords(deliveryAt, language) : '', values.deliveryLocation.trim()],
   [t('To', 'کسے'), reach.length ? t(`${reach.length} approved supplier${reach.length === 1 ? '' : 's'}`, `${reach.length} منظور شدہ سپلائرز`) : t('No approved supplier yet', 'ابھی کوئی منظور شدہ سپلائر نہیں'), reach.length ? reach.map(s => s.name).join(t(', ', '، ')) : t('Approve a supplier of this yarn under Suppliers first. You can save it as a draft now.', 'پہلے سپلائرز میں اس دھاگے کا سپلائر منظور کریں۔ ابھی مسودہ محفوظ کر سکتے ہیں۔'), reach.length ? undefined : 'bad'],
  ]} note={t(`They see it in the supplier portal and bid there until the deadline, per ${values.unit}. A sent price request cannot be changed.`, `وہ اسے سپلائر پورٹل میں دیکھ کر آخری تاریخ تک فی ${unit} بولی دیتے ہیں۔ بھیجی گئی درخواست بدلی نہیں جا سکتی۔`)} />}
  {serverError && <p className="live-error" role="alert"><TriangleAlert size={20} aria-hidden="true" />{serverError}</p>}
  <div className="id-actions">
   {reach.length > 0 && <button type="submit" className="button primary id-send" disabled={!!busy}>{busy === 'send' ? <LoaderCircle className="live-spinning" size={20} aria-hidden="true" /> : <Send size={20} aria-hidden="true" />}{t(`Send to ${reach.length} supplier${reach.length === 1 ? '' : 's'}`, `${reach.length} سپلائرز کو بھیجیں`)}</button>}
   {/* Always type="button": a button never changes its type, so a press can never become a submit halfway (21 Dec bug). */}
   <button type="button" className={`button id-again${reach.length ? '' : ' primary'}`} disabled={!!busy} onClick={() => void save(false)}>{busy === 'draft' ? <LoaderCircle className="live-spinning" size={20} aria-hidden="true" /> : <CheckCheck size={20} aria-hidden="true" />}{t('Save as draft, send later', 'مسودہ محفوظ کریں، بعد میں بھیجیں')}</button>
   {onCancel && <button type="button" className="button id-again" disabled={!!busy} onClick={onCancel}>{t('Cancel', 'منسوخ کریں')}</button>}
  </div>
  <p className="live-form-note">{t('Your entries stay in this tab until you send or save them, so closing this form does not lose them.', 'بھیجنے یا محفوظ کرنے تک آپ کے اندراجات اسی ٹیب میں رہتے ہیں، اس لیے یہ فارم بند کرنے سے ضائع نہیں ہوتے۔')}</p>
 </form>;
}
