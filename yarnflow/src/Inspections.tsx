import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type ReactNode } from 'react';
import { useKeptDraft, useKeptRequestId } from './shared/kept-draft';
import { LoadingCards, StatusTag, type StatusTone } from './shared/ui';
import { Camera, CheckCheck, MessageSquare, Pencil, Plus, RotateCcw, Send, Trash2, TriangleAlert } from 'lucide-react';
import { AsyncForm, Field, errorMessage } from './shared/forms';
import { inventoryRequest as api } from './inventory-client';
import { useLanguage } from './shared/i18n';
import { fixedInput, quantity } from './erp-client';
import { factoryDateTime } from './shared/clock';
import { joinParts, listComma } from './shared/bidi';
import { SplitView, type SplitItem } from './SplitView';
import { IssueCard, PhotoStrip } from './qc-evidence';
import InspectDelivery, { pastIssues } from './inspect-delivery';
import './review-inspect.css';

type Severity = 'minor' | 'major' | 'critical';
interface Lot { id: string; reference: string; product_name: string; supplier_name: string; order_reference: string; quantity_milli: number; open_milli: number; unit: string; arrived_at: number; status: 'awaiting_inspection' | 'under_review' | 'settled' }
interface Photo { id: string; issue_id: string | null; taken_at: number }
interface Issue { id: string; type: string; severity: Severity; description: string; status: string }
interface Inspection { id: string; lot_id: string; created_at?: number; lot_reference: string; product_name: string; unit: string; accepted_milli: number; rejected_milli: number; note: string; status: 'draft' | 'submitted'; report_status: string | null; rejection_status: string | null; submitted_at: number | null; photos: Photo[]; issues: Issue[] }
type View = 'lots' | 'drafts' | 'sent';
const decision = (status: string | null) => status === null ? null : ({ pending: ['waiting for the supervisor', 'سپروائزر کے فیصلے کا منتظر'], accepted: ['accepted', 'قبول'], returned: ['returned for re-inspection', 'دوبارہ معائنے کے لیے واپس'], confirmed: ['rejection confirmed', 'مسترد کرنا تصدیق شدہ'], dismissed: ['rejection dismissed', 'مسترد کرنا خارج'], escalated: ['sent to the admin', 'ایڈمن کو بھیجا گیا'] } as Record<string, [string, string]>)[status];
// Undo and void requests carry their own ID so a retry after a dropped response replays the same change.
const newId = () => crypto.randomUUID();
const undecided = (value: string | null) => value === null || value === 'pending';
export async function upload(fields: Record<string, string>, file: File) {
  const form = new FormData(); for (const [key, value] of Object.entries(fields)) form.set(key, value); form.set('photo', file);
  const response = await fetch('/api/erp/qc/photos', { method: 'POST', body: form, credentials: 'same-origin', cache: 'no-store', redirect: 'error' }).catch(() => null);
  if (!response) throw new Error('Could not confirm the upload. Check the connection and pick the photo again.');
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || 'The photo was not saved. Try again.');
}
/** What a draft still needs before it can be submitted, in the order the inspector does it. */
function draftNeeds(i: Inspection) {
  if (i.accepted_milli > 0 && !i.photos.some(p => !p.issue_id)) return 'photo';
  if (i.rejected_milli > 0 && !i.issues.length) return 'issue';
  return '';
}
const kg = (milli: number, unit: string) => <bdi>{quantity(milli)} {unit}</bdi>;

/** A photo picker that reads as a button ("Choose File" and "No file chosen" were the browser's own English words). */
function PhotoButton({ label, onChange, primary = false }: { label: string; onChange: (e: ChangeEvent<HTMLInputElement>) => void; primary?: boolean }) {
  return <label className={`button ri-file${primary ? ' primary' : ''}`}><Camera size={18} aria-hidden="true" /><span>{label}</span>
    <input className="ri-file-input" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={onChange} /></label>;
}

/** The inspector's work: count what arrived, photograph the accepted quantity, describe every rejection, then submit.
 * Lots to inspect, drafts and submitted inspections are three lists; the chosen one is its own page (#/lots/<lot or
 * inspection id>, the route a notice opens). On a phone the record replaces the list, with Back under the top bar. */
export default function Inspections({ itemId = '' }: { itemId?: string }) {
  const { t, language, fromServer } = useLanguage();
  const [lots, setLots] = useState<Lot[] | null>(null), [inspections, setInspections] = useState<Inspection[]>([]), [error, setError] = useState(''), [open, setOpen] = useKeptDraft(`inspect/open`, ''), [notice, setNotice] = useState('');
  const [view, setView] = useKeptDraft<View>(`inspect/view`, 'lots');
  const load = useCallback(async () => {
    try { const [a, b] = await Promise.all([api<{ lots: Lot[] }>('/erp/qc/lots'), api<{ inspections: Inspection[] }>('/erp/qc/inspections?mine=1')]); setLots(a.lots); setInspections(b.inspections); setError(''); } catch (e) { setError(errorMessage(e, language)); }
  }, [language]);
  useEffect(() => { void load(); }, [load]);
  const select = (id: string) => { location.hash = `#/lots${id ? `/${id}` : ''}`; };
  const show = (next: View, id: string) => { setView(next); select(id); };
  const saved = (message: string, next?: View, id = '') => async () => { setOpen(''); setNotice(message); await load(); if (next) show(next, id); };
  const toInspect = (lots || []).filter(l => l.open_milli > 0).sort((a, b) => a.arrived_at - b.arrived_at);
  // The inspector's own past issues by supplier and material: the lot page offers them first.
  const history = useMemo(() => pastIssues(lots ?? [], inspections), [lots, inspections]);
  const drafts = inspections.filter(i => i.status === 'draft'), sent = inspections.filter(i => i.status === 'submitted').sort((a, b) => (b.submitted_at ?? 0) - (a.submitted_at ?? 0));

  // A notice opens #/lots/<lot id> or #/lots/<inspection id>: show the list that holds it.
  useEffect(() => {
    if (!itemId || !lots) return;
    const where: View | null = toInspect.some(l => l.id === itemId) ? 'lots' : drafts.some(i => i.id === itemId) ? 'drafts' : sent.some(i => i.id === itemId) ? 'sent'
      // An older "lot ready" notice for a lot that has since been sent opens what was sent, not "not in this list".
      : (lots.some(l => l.id === itemId && l.open_milli === 0) && !drafts.some(i => i.lot_id === itemId) && sent.some(i => i.lot_id === itemId)) ? 'sent' : null;
    if (where && where !== view) setView(where);
  });

  const draftStatus = (i: Inspection) => { const needs = draftNeeds(i); return needs === 'photo' ? <StatusTag tone="warn" label={t('Needs a photo', 'تصویر درکار')} /> : needs === 'issue' ? <StatusTag tone="warn" label={t('Needs an issue', 'مسئلہ درکار')} /> : <StatusTag tone="ok" label={t('Ready to submit', 'جمع کے لیے تیار')} />; };
  const sentTag = (i: Inspection) => {
    const [label, tone]: [string, StatusTone] = i.report_status === 'returned' ? [t('Returned for re-inspection', 'دوبارہ معائنے کے لیے واپس'), 'bad']
      : !undecided(i.report_status) || !undecided(i.rejection_status) ? (i.rejection_status === 'escalated' ? [t('With the admin', 'ایڈمن کے پاس'), 'progress'] : [t('Decided', 'فیصلہ ہو گیا'), 'ok'])
        : [t('With the supervisor', 'سپروائزر کے پاس'), 'progress'];
    return <StatusTag tone={tone} label={label} />;
  };
  const lotStatus = (l: Lot) => drafts.some(i => i.lot_id === l.id) ? <StatusTag tone="progress" label={t('Draft started', 'مسودہ شروع')} />
    : l.open_milli < l.quantity_milli ? <StatusTag tone="warn" label={t('Part inspected', 'جزوی معائنہ')} /> : <StatusTag tone="warn" label={t('To inspect', 'معائنہ باقی')} />;

  const items: SplitItem[] = view === 'lots'
    ? toInspect.map(l => ({ id: l.id, title: l.reference, meta: joinParts([l.product_name, l.supplier_name], language), text: l.order_reference, figure: <>{kg(l.open_milli, l.unit)}<small>{t('to inspect', 'معائنہ باقی')}</small></>, status: lotStatus(l) }))
    : view === 'drafts'
      ? drafts.map(i => ({ id: i.id, title: i.lot_reference, meta: i.product_name, figure: <>{kg(i.accepted_milli + i.rejected_milli, i.unit)}<small>{t('counted', 'گنا گیا')}</small></>, status: draftStatus(i) }))
      : sent.map(i => ({ id: i.id, title: i.lot_reference, meta: joinParts([i.product_name, i.submitted_at ? factoryDateTime(i.submitted_at, language) : ''], language), figure: <>{kg(i.accepted_milli, i.unit)}<small>{t('accepted', 'قبول')}</small></>, status: sentTag(i) }));

  // `resume`: a lot whose whole quantity is in a draft of this inspector's that the one-screen form started (its answer
  // was lost, or the phone locked): the lot page finishes that draft instead of saying the lot left the list.
  const lotRecord = (l: Lot, resume?: Inspection) => {
    const draft = resume ? undefined : drafts.find(i => i.lot_id === l.id);
    const delivery = resume ? { ...l, draft_id: resume.id, draft_accepted: resume.accepted_milli, draft_rejected: resume.rejected_milli, draft_has_photo: resume.photos.some(p => !p.issue_id), draft_has_issue: resume.issues.length > 0 } : l;
    return <article className="split-record ri-record">
      <header className="live-panel">
        <div className="split-title"><h2><bdi className="split-code">{l.reference}</bdi></h2>{resume ? <StatusTag tone="progress" label={t('Draft started', 'مسودہ شروع')} /> : lotStatus(l)}</div>
        <p className="split-ref"><bdi>{l.product_name}</bdi>{listComma(language)}<bdi>{l.supplier_name}</bdi>{listComma(language)}{t('order', 'آرڈر')} <bdi className="split-code">{l.order_reference}</bdi></p>
        <dl className="split-facts">
          <div className="is-key"><dt>{t('Still to inspect', 'معائنہ باقی')}</dt><dd>{kg(resume ? resume.accepted_milli + resume.rejected_milli : l.open_milli, l.unit)}</dd></div>
          {l.quantity_milli !== (resume ? resume.accepted_milli + resume.rejected_milli : l.open_milli) && <div><dt>{t('Arrived', 'آمد')}</dt><dd>{kg(l.quantity_milli, l.unit)}</dd></div>}
          <div><dt>{t('Arrived on', 'آمد کی تاریخ')}</dt><dd>{factoryDateTime(l.arrived_at, language)}</dd></div>
        </dl>
      </header>
      {draft && <p className="split-note"><Pencil size={20} aria-hidden="true" /><span>{t('You have a draft for this lot.', 'اس لاٹ کا آپ کا ایک مسودہ موجود ہے۔')} <button type="button" className="live-text-button" onClick={() => show('drafts', draft.id)}>{t('Open the draft', 'مسودہ کھولیں')}</button></span></p>}
      {/* 21 Dec: the inspection itself is on the lot's own page (what you found, photo, issue, summary, Send). Counting now
          and finishing later stays one tap away as a draft. */}
      {open === 'new:' + l.id ? <NewInspection lot={l} onSaved={id => saved(t('Draft saved. Add photos and issues, then submit it.', 'مسودہ محفوظ ہو گیا۔ تصاویر اور مسائل شامل کریں، پھر جمع کریں۔'), 'drafts', id)()} onCancel={() => setOpen('')} />
        : <InspectDelivery key={resume ? `resume:${l.id}` : l.id} delivery={delivery} isAdmin={false} history={history} onDone={(message, id) => saved(message, id ? 'sent' : 'lots', id)()}>
          {!resume && <button type="button" className="live-text-button ri-later" onClick={() => setOpen('new:' + l.id)}><Pencil size={16} aria-hidden="true" /> {t('Count now, finish later (save a draft)', 'ابھی گنیں، بعد میں مکمل کریں (مسودہ محفوظ کریں)')}</button>}
        </InspectDelivery>}
    </article>;
  };

  const sentRecord = (i: Inspection) => <article className="split-record ri-record">
    <header className="live-panel">
      <div className="split-title"><h2><bdi className="split-code">{i.lot_reference}</bdi></h2>{sentTag(i)}</div>
      <p className="split-ref"><bdi>{i.product_name}</bdi></p>
      <dl className="split-facts">
        <div className="is-key"><dt>{t('Accepted', 'قبول')}</dt><dd>{kg(i.accepted_milli, i.unit)}{decision(i.report_status) && <small className="ri-decision">{t(...decision(i.report_status)!)}</small>}</dd></div>
        <div><dt>{t('Rejected', 'مسترد')}</dt><dd className={i.rejected_milli > 0 ? 'is-bad' : undefined}>{kg(i.rejected_milli, i.unit)}{decision(i.rejection_status) && <small className="ri-decision">{t(...decision(i.rejection_status)!)}</small>}</dd></div>
        {i.submitted_at && <div><dt>{t('Submitted', 'جمع ہوا')}</dt><dd>{factoryDateTime(i.submitted_at, language)}</dd></div>}
      </dl>
    </header>
    {i.note && <p className="split-note"><MessageSquare size={20} aria-hidden="true" /><span dir="auto">{i.note}</span></p>}
    <PhotoStrip photos={i.photos.filter(p => !p.issue_id)} label={t('Photos of the accepted quantity', 'قبول شدہ مقدار کی تصاویر')} />
    {i.issues.length > 0 && <ul className="ri-issues" aria-label={t('Issues', 'مسائل')}>{i.issues.map(x => <IssueCard key={x.id} issue={x}><PhotoStrip photos={i.photos.filter(p => p.issue_id === x.id)} label={t('Photos of this issue', 'اس مسئلے کی تصاویر')} /></IssueCard>)}</ul>}
    {open === 'reopen:' + i.id ? <Reopen inspection={i} onSaved={saved(t('Inspection reopened. Correct it, then submit again.', 'معائنہ دوبارہ کھولا گیا۔ درست کریں، پھر دوبارہ جمع کریں۔'), 'drafts', i.id)} onCancel={() => setOpen('')} />
      : undecided(i.report_status) && undecided(i.rejection_status) && <div className="ri-actions"><button className="button" onClick={() => setOpen('reopen:' + i.id)}><RotateCcw size={18} aria-hidden="true" />{t('Reopen to correct', 'درست کرنے کے لیے دوبارہ کھولیں')}</button></div>}
  </article>;

  const renderDetail = (id: string) => {
    const lot = view === 'lots' && toInspect.find(l => l.id === id); if (lot) return lotRecord(lot);
    const started = view === 'lots' && (lots || []).find(l => l.id === id && l.open_milli === 0), resume = started && drafts.find(i => i.lot_id === started.id);
    if (started && resume) return lotRecord(started, resume);
    const draft = view === 'drafts' && drafts.find(i => i.id === id);
    if (draft) return <Draft key={draft.id} inspection={draft} open={open} setOpen={setOpen} onChanged={load}
      onSubmitted={saved(t('Inspection submitted. Supervisors have been told.', 'معائنہ جمع ہو گیا۔ سپروائزرز کو بتا دیا گیا ہے۔'), 'sent', draft.id)} onDeleted={saved(t('Draft deleted.', 'مسودہ حذف ہو گیا۔'), 'drafts')} />;
    const done = view === 'sent' && (sent.find(i => i.id === id) ?? sent.find(i => i.lot_id === id)); if (done) return sentRecord(done);
    return <p className="split-none">{t('This is not in this list any more.', 'یہ اب اس فہرست میں نہیں۔')}</p>;
  };
  const tabs = [
    { id: 'lots', label: t('To inspect', 'معائنہ باقی'), count: toInspect.length },
    { id: 'drafts', label: t('Drafts', 'مسودے'), count: drafts.length },
    { id: 'sent', label: t('Submitted', 'جمع شدہ') },
  ];
  return <section className="yf-inspect-screen" aria-label={t('Inspections', 'معائنے')}>
    {error && <p className="live-error" role="alert"><TriangleAlert size={18} aria-hidden="true" />{fromServer(error)}</p>}
    {notice && <p className="live-success" role="status"><CheckCheck size={18} aria-hidden="true" />{notice}</p>}
    {!lots && !error ? <LoadingCards label={t('Loading lots…', 'لاٹس لوڈ ہو رہی ہیں…')} /> : <SplitView label={t('Inspection lists', 'معائنے کی فہرستیں')} tabsLabel={t('Inspection lists', 'معائنے کی فہرستیں')}
      tabs={tabs} tab={view} onTab={id => { setView(id as View); if (itemId) select(''); }}
      items={items} selectedId={itemId} onSelect={select} renderDetail={renderDetail}
      empty={view === 'lots' ? t('Nothing to inspect. Lots appear here when the purchase manager registers an arrival.', 'معائنے کے لیے کچھ نہیں۔ خریداری مینیجر کی آمد درج کرنے پر لاٹس یہاں نظر آئیں گی۔') : view === 'drafts' ? t('No drafts. Record an inspection from a lot to start one.', 'کوئی مسودہ نہیں۔ مسودہ شروع کرنے کے لیے کسی لاٹ کا معائنہ درج کریں۔') : t('Nothing submitted yet. A draft moves here when you submit it.', 'ابھی کچھ جمع نہیں ہوا۔ مسودہ جمع کرنے پر یہاں آ جاتا ہے۔')}
      emptyDetail={t('Choose a lot to inspect it.', 'معائنے کے لیے لاٹ منتخب کریں۔')}
      onRefresh={() => void load()} />}
  </section>;
}
function NewInspection({ lot, onSaved, onCancel }: { lot: Lot; onSaved: (id: string) => Promise<void>; onCancel: () => void }) {
  const { t } = useLanguage(); const [id] = useKeptRequestId(`inspect.new:${lot.id}/requestId`), [accepted, setAccepted] = useKeptDraft(`inspect.new:${lot.id}/accepted`, ''), [rejected, setRejected] = useKeptDraft(`inspect.new:${lot.id}/rejected`, ''), [note, setNote] = useKeptDraft(`inspect.new:${lot.id}/note`, '');
  const milli = (value: string, name: string) => value.trim() === '' || /^0(\.0+)?$/.test(value.trim()) ? 0 : fixedInput(value, 3, name);
  return <AsyncForm title={t('Record inspection', 'معائنہ درج کریں')} detail={lot.reference} submit={t('Save draft', 'مسودہ محفوظ کریں')} kept={`inspect.new:${lot.id}`} onCancel={onCancel} note={t('Nothing is final until you submit. Accepted quantity needs a photo; rejected quantity needs an issue.', 'جمع کرنے تک کچھ حتمی نہیں۔ قبول شدہ مقدار کے لیے تصویر اور مسترد مقدار کے لیے مسئلہ درکار ہے۔')}
    onSubmit={async () => { await api('/erp/qc/inspections', { id, lotId: lot.id, acceptedMilli: milli(accepted, t('Accepted quantity')), rejectedMilli: milli(rejected, t('Rejected quantity')), note }); await onSaved(id); }}>
    <div className="live-fields"><Field>{t(`Accepted quantity (${lot.unit})`, `قبول شدہ مقدار (${lot.unit})`)}<input inputMode="decimal" dir="ltr" value={accepted} onChange={e => setAccepted(e.target.value)} /></Field><Field>{t(`Rejected quantity (${lot.unit})`, `مسترد مقدار (${lot.unit})`)}<input inputMode="decimal" dir="ltr" value={rejected} onChange={e => setRejected(e.target.value)} /></Field></div>
    <Field>{t('Note (optional)', 'نوٹ (اختیاری)')}<textarea dir="auto" value={note} onChange={e => setNote(e.target.value)} rows={2} maxLength={2000} /></Field>
  </AsyncForm>;
}
/** A draft as its own page: the counts, then what it still needs (the photo, the issues), then Submit. */
function Draft({ inspection: i, open, setOpen, onChanged, onSubmitted, onDeleted }: { inspection: Inspection; open: string; setOpen: (value: string) => void; onChanged: () => Promise<void>; onSubmitted: () => Promise<void>; onDeleted: () => Promise<void> }) {
  const { t, language, fromServer } = useLanguage(); const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<void>) => { setBusy(true); setError(''); try { await action(); } catch (e) { setError(errorMessage(e, language)); } finally { setBusy(false); } };
  const attach = (target: Record<string, string>) => (e: ChangeEvent<HTMLInputElement>) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void run(async () => { await upload({ id: crypto.randomUUID(), ...target }, file); await onChanged(); }); };
  const shots = (issueId: string | null) => i.photos.filter(p => p.issue_id === issueId);
  // Each photo can be voided with a reason; the form opens under the photos.
  const voiding = i.photos.find(p => open === 'void:' + p.id);
  const gallery = (issueId: string | null, label: string): ReactNode => <>
    <PhotoStrip photos={shots(issueId)} label={label}>{p => <button type="button" className="live-text-button ri-void" onClick={() => setOpen('void:' + p.id)}>{t('Void', 'منسوخ')}<span className="ui-sr-only"> {t('this photo', 'یہ تصویر')}</span></button>}</PhotoStrip>
    {voiding && voiding.issue_id === issueId && <VoidPhoto photo={voiding} onSaved={async () => { setOpen(''); await onChanged(); }} onCancel={() => setOpen('')} />}
  </>;
  const needs = draftNeeds(i);
  return <article className="split-record ri-record">
    <header className="live-panel">
      <div className="split-title"><h2><bdi className="split-code">{i.lot_reference}</bdi></h2><StatusTag tone={needs ? 'warn' : 'ok'} label={needs === 'photo' ? t('Needs a photo', 'تصویر درکار') : needs === 'issue' ? t('Needs an issue', 'مسئلہ درکار') : t('Ready to submit', 'جمع کے لیے تیار')} /></div>
      <p className="split-ref"><bdi>{i.product_name}</bdi></p>
      <dl className="split-facts">
        <div className="is-key"><dt>{t('Accepted', 'قبول')}</dt><dd>{kg(i.accepted_milli, i.unit)}</dd></div>
        <div><dt>{t('Rejected', 'مسترد')}</dt><dd className={i.rejected_milli > 0 ? 'is-bad' : undefined}>{kg(i.rejected_milli, i.unit)}</dd></div>
      </dl>
    </header>
    {i.note && <p className="split-note"><MessageSquare size={20} aria-hidden="true" /><span dir="auto">{i.note}</span></p>}
    <fieldset className="ri-draft" disabled={busy}>
      <legend className="ui-sr-only">{t('Draft inspection', 'معائنے کا مسودہ')}</legend>
      {i.accepted_milli > 0 && <section className="live-panel ri-decide" aria-labelledby={`ri-photos-${i.id}`}>
        <h3 id={`ri-photos-${i.id}`}>{t('Photos of the accepted quantity', 'قبول شدہ مقدار کی تصاویر')}</h3>
        {!shots(null).length && <p className="ri-hint is-warn"><Camera size={16} aria-hidden="true" /> {t('At least one photo is required.', 'کم از کم ایک تصویر ضروری ہے۔')}</p>}
        {gallery(null, t('Photos of the accepted quantity', 'قبول شدہ مقدار کی تصاویر'))}
        <div className="ri-actions"><PhotoButton primary={needs === 'photo'} label={t('Add a photo of the accepted quantity', 'قبول شدہ مقدار کی تصویر لیں')} onChange={attach({ inspectionId: i.id })} /></div>
      </section>}
      {(i.rejected_milli > 0 || i.issues.length > 0) && <section className="live-panel ri-decide" aria-labelledby={`ri-issues-${i.id}`}>
        <h3 id={`ri-issues-${i.id}`}>{t('Issues', 'مسائل')}<span>{kg(i.rejected_milli, i.unit)}</span></h3>
        {i.rejected_milli > 0 && !i.issues.length && <p className="ri-hint is-warn">{t('Describe at least one issue for the rejected quantity.', 'مسترد مقدار کے لیے کم از کم ایک مسئلہ بیان کریں۔')}</p>}
        {i.issues.length > 0 && <ul className="ri-issues">{i.issues.map(x => <IssueCard key={x.id} issue={x}>
          {gallery(x.id, t('Photos of this issue', 'اس مسئلے کی تصاویر'))}
          {open === 'remove:' + x.id ? <DiscardForm title={t('Remove this issue', 'یہ مسئلہ ہٹائیں')} note={t('The issue and its photos are removed from this draft. Nothing has been submitted.', 'یہ مسئلہ اور اس کی تصاویر مسودے سے ہٹ جائیں گی۔ کچھ بھی جمع نہیں ہوا۔')} submit={t('Remove issue', 'مسئلہ ہٹائیں')} path="/erp/qc/issues/delete" body={{ id: x.id }} onDone={async () => { setOpen(''); await onChanged(); }} onCancel={() => setOpen('')} />
            : <div className="ri-actions"><PhotoButton label={t('Photo of this issue (optional)', 'اس مسئلے کی تصویر (اختیاری)')} onChange={attach({ issueId: x.id })} />
              <button type="button" className="live-text-button" onClick={() => setOpen('remove:' + x.id)}><Trash2 size={16} aria-hidden="true" /> {t('Remove issue', 'مسئلہ ہٹائیں')}</button></div>}
        </IssueCard>)}</ul>}
        {open === 'issue:' + i.id ? <NewIssue inspectionId={i.id} onSaved={async () => { setOpen(''); await onChanged(); }} onCancel={() => setOpen('')} />
          : <div className="ri-actions"><button type="button" className={needs === 'issue' ? 'button primary' : 'button'} onClick={() => setOpen('issue:' + i.id)}><Plus size={18} aria-hidden="true" />{t('Add an issue', 'مسئلہ شامل کریں')}</button></div>}
      </section>}
      {open === 'edit:' + i.id ? <EditDraft inspection={i} onSaved={async () => { setOpen(''); await onChanged(); }} onCancel={() => setOpen('')} />
        : open === 'delete:' + i.id ? <DiscardForm title={t('Delete this draft', 'یہ مسودہ حذف کریں')} note={t('The draft, its photos and its issues are deleted. Nothing has been submitted, so nothing on record is lost.', 'مسودہ، اس کی تصاویر اور مسائل حذف ہو جائیں گے۔ کچھ بھی جمع نہیں ہوا، اس لیے ریکارڈ میں کچھ کھوئے گا نہیں۔')} submit={t('Delete draft', 'مسودہ حذف کریں')} path="/erp/qc/inspections/delete" body={{ id: i.id }} onDone={onDeleted} onCancel={() => setOpen('')} />
        : <div className="ri-actions ri-submit">
          <button type="button" className={needs ? 'button' : 'button primary'} onClick={() => void run(async () => { await api('/erp/qc/inspections/submit', { id: i.id }); await onSubmitted(); })}><Send size={18} aria-hidden="true" />{t('Submit inspection', 'معائنہ جمع کریں')}</button>
          <button type="button" className="button" onClick={() => setOpen('edit:' + i.id)}><Pencil size={18} aria-hidden="true" />{t('Edit quantities', 'مقداریں بدلیں')}</button>
          <button type="button" className="live-text-button" onClick={() => setOpen('delete:' + i.id)}><Trash2 size={16} aria-hidden="true" /> {t('Delete draft', 'مسودہ حذف کریں')}</button>
        </div>}
    </fieldset>
    {error && <p className="live-error" role="alert"><TriangleAlert size={18} aria-hidden="true" />{fromServer(error)}</p>}
  </article>;
}
function NewIssue({ inspectionId, onSaved, onCancel }: { inspectionId: string; onSaved: () => Promise<void>; onCancel: () => void }) {
  const { t } = useLanguage(); const [id] = useKeptRequestId(`inspect.issue:${inspectionId}/requestId`), [type, setType] = useKeptDraft(`inspect.issue:${inspectionId}/type`, ''), [severity, setSeverity] = useKeptDraft<Severity>(`inspect.issue:${inspectionId}/severity`, 'minor'), [description, setDescription] = useKeptDraft(`inspect.issue:${inspectionId}/description`, '');
  return <AsyncForm title={t('Add an issue', 'مسئلہ شامل کریں')} submit={t('Save issue', 'مسئلہ محفوظ کریں')} kept={`inspect.issue:${inspectionId}`} onCancel={onCancel} note={t('Describe what is wrong so the supervisor can decide without seeing the lot.', 'بتائیں کیا خرابی ہے تاکہ سپروائزر لاٹ دیکھے بغیر فیصلہ کر سکے۔')} onSubmit={async () => { await api('/erp/qc/issues', { id, inspectionId, type, severity, description }); await onSaved(); }}>
    <Field>{t('Issue type', 'مسئلے کی قسم')}<input value={type} onChange={e => setType(e.target.value)} required minLength={2} maxLength={80} /></Field>
    <Field>{t('Severity', 'شدت')}<select value={severity} onChange={e => setSeverity(e.target.value as Severity)}><option value="minor">{t('Minor', 'معمولی')}</option><option value="major">{t('Major', 'بڑا')}</option><option value="critical">{t('Critical', 'سنگین')}</option></select></Field>
    <Field>{t('Description', 'تفصیل')}<textarea value={description} onChange={e => setDescription(e.target.value)} required minLength={5} maxLength={2000} rows={3} /></Field>
  </AsyncForm>;
}
// Changing a draft's quantities: the server keeps them within the lot's uninspected quantity.
function EditDraft({ inspection: i, onSaved, onCancel }: { inspection: Inspection; onSaved: () => Promise<void>; onCancel: () => void }) {
  const { t } = useLanguage(); const [accepted, setAccepted] = useKeptDraft(`inspect.edit:${i.id}/accepted`, String(i.accepted_milli / 1000)), [rejected, setRejected] = useKeptDraft(`inspect.edit:${i.id}/rejected`, String(i.rejected_milli / 1000)), [note, setNote] = useKeptDraft(`inspect.edit:${i.id}/note`, i.note);
  const milli = (value: string, name: string) => value.trim() === '' || /^0(\.0+)?$/.test(value.trim()) ? 0 : fixedInput(value, 3, name);
  return <AsyncForm title={t('Edit the draft quantities', 'مسودے کی مقداریں بدلیں')} detail={i.lot_reference} submit={t('Save changes', 'تبدیلیاں محفوظ کریں')} kept={`inspect.edit:${i.id}`} onCancel={onCancel} note={t('Still a draft: nothing is final until you submit. Changing the quantities keeps the photos and issues already added.', 'ابھی مسودہ ہے: جمع کرنے تک کچھ حتمی نہیں۔ مقداریں بدلنے سے پہلے سے شامل تصاویر اور مسائل برقرار رہتے ہیں۔')}
    onSubmit={async () => { await api('/erp/qc/inspections/update', { id: i.id, acceptedMilli: milli(accepted, t('Accepted quantity')), rejectedMilli: milli(rejected, t('Rejected quantity')), note }); await onSaved(); }}>
    <div className="live-fields"><Field>{t(`Accepted quantity (${i.unit})`, `قبول شدہ مقدار (${i.unit})`)}<input inputMode="decimal" value={accepted} onChange={e => setAccepted(e.target.value)} /></Field><Field>{t(`Rejected quantity (${i.unit})`, `مسترد مقدار (${i.unit})`)}<input inputMode="decimal" value={rejected} onChange={e => setRejected(e.target.value)} /></Field></div>
    <Field>{t('Note (optional)', 'نوٹ (اختیاری)')}<textarea value={note} onChange={e => setNote(e.target.value)} rows={2} maxLength={2000} /></Field>
  </AsyncForm>;
}
// Voiding a photo needs a reason; the photo stays on record and leaves the report.
function VoidPhoto({ photo, onSaved, onCancel }: { photo: Photo; onSaved: () => Promise<void>; onCancel: () => void }) {
  const { t } = useLanguage(); const [id] = useState(newId), [reason, setReason] = useKeptDraft(`inspect.void:${photo.id}/reason`, '');
  return <AsyncForm title={t('Void this photo', 'یہ تصویر منسوخ کریں')} submit={t('Void photo', 'تصویر منسوخ کریں')} kept={`inspect.void:${photo.id}`} onCancel={onCancel}
    note={t('The photo is hidden from the report and kept on record. Upload the right photo afterwards.', 'تصویر رپورٹ سے ہٹ جائے گی اور ریکارڈ میں محفوظ رہے گی۔ بعد میں درست تصویر شامل کریں۔')}
    onSubmit={async () => { await api('/erp/qc/photos/void', { id, photoId: photo.id, reason }); await onSaved(); }}>
    <Field>{t('Reason (3 to 500 characters)', 'وجہ (3 سے 500 حروف)')}<textarea value={reason} onChange={e => setReason(e.target.value)} minLength={3} maxLength={500} required rows={2} /></Field>
  </AsyncForm>;
}
// Reopening a submitted inspection needs a reason; the supervisor's decision must not have been made yet.
function Reopen({ inspection: i, onSaved, onCancel }: { inspection: Inspection; onSaved: () => Promise<void>; onCancel: () => void }) {
  const { t } = useLanguage(); const [id] = useState(newId), [reason, setReason] = useKeptDraft(`inspect.reopen:${i.id}/reason`, '');
  return <AsyncForm title={t('Reopen to correct', 'درست کرنے کے لیے دوبارہ کھولیں')} detail={i.lot_reference} submit={t('Reopen inspection', 'معائنہ دوبارہ کھولیں')} kept={`inspect.reopen:${i.id}`} onCancel={onCancel}
    note={t('It returns to a draft you can edit, photograph and submit again. Only possible before the supervisor decides.', 'یہ مسودے میں واپس آ جائے گا جسے آپ بدل، تصویر لے اور دوبارہ جمع کر سکتے ہیں۔ صرف سپروائزر کے فیصلے سے پہلے ممکن ہے۔')}
    onSubmit={async () => { await api('/erp/qc/inspections/reopen', { id, inspectionId: i.id, reason }); await onSaved(); }}>
    <Field>{t('Reason (3 to 500 characters)', 'وجہ (3 سے 500 حروف)')}<textarea value={reason} onChange={e => setReason(e.target.value)} minLength={3} maxLength={500} required rows={2} /></Field>
  </AsyncForm>;
}
// A confirmation for removing a draft or one of its issues: nothing has been submitted, so no reason is asked.
function DiscardForm({ title, note, submit, path, body, onDone, onCancel }: { title: string; note: string; submit: string; path: string; body: Record<string, string>; onDone: () => Promise<void>; onCancel: () => void }) {
  return <AsyncForm title={title} submit={submit} note={note} onCancel={onCancel} onSubmit={async () => { await api(path, body); await onDone(); }}><></></AsyncForm>;
}
