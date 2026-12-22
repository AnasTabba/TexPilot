import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useKeptDraft } from './shared/kept-draft';
import { LoadingCards, StatusTag, type StatusTone } from './shared/ui';
import { ArrowUpRight, Ban, Check, CheckCheck, CircleX, MessageSquare, RotateCcw, TriangleAlert } from 'lucide-react';
import { AsyncForm, Field, errorMessage } from './shared/forms';
import { inventoryRequest as api } from './inventory-client';
import { useLanguage } from './shared/i18n';
import { quantity, rate } from './erp-client';
import { factoryDateTime } from './shared/clock';
import { joinParts, listComma } from './shared/bidi';
import { SplitView, type SplitItem } from './SplitView';
import { IssueCard, PhotoStrip } from './qc-evidence';
import './review-inspect.css';

interface Photo { id: string; issue_id: string | null; taken_at: number }
interface Issue { id: string; type: string; severity: string; description: string }
interface Submission { id: string; lot_reference: string; product_name: string; supplier_name: string; unit: string; accepted_milli: number; rejected_milli: number; note: string; submitted_at: number; photos: Photo[]; issues: Issue[]; claim_minor?: number }
type Decision = { kind: 'report-reject' | 'dismiss'; id: string } | null;
type Decided = { kind: 'accepted' | 'returned' | 'dismissed'; item: Submission };
type View = 'pending' | 'escalated' | 'decided';
/** One inspection waiting for the supervisor: its accepted quantity (a report), its rejected quantity, or both. */
interface Pending { item: Submission; report: boolean; rejection: boolean }
// Each decided kind is undone through the endpoint that made it: a report decision or a rejection decision.
const undoPath = { accepted: '/erp/qc/reports/undo', returned: '/erp/qc/reports/undo', dismissed: '/erp/qc/rejections/undo' } as const;
const decidedId = (row: Decided) => `${row.kind}:${row.item.id}`;
/** The supervisor's work: accept or return each inspection report, confirm, dismiss or escalate each rejection. Every
 * action is one server decision. A list of inspections and the chosen one as its own page (#/reviews/<inspection id>,
 * the route a notice opens); on a phone the record replaces the list, with Back under the top bar. */
export default function Review({ itemId = '' }: { itemId?: string }) {
  const { t, language, fromServer } = useLanguage();
  const [reports, setReports] = useState<Submission[] | null>(null), [rejections, setRejections] = useState<Submission[]>([]), [currency, setCurrency] = useState('PKR');
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [form, setForm] = useKeptDraft<Decision>(`review.decision/form`, null), [busy, setBusy] = useState(false);
  const [reason, setReason] = useKeptDraft(`review.decision/reason`, ''), [outcome, setOutcome] = useKeptDraft(`review.decision/outcome`, 're_inspect');
  const [view, setView] = useKeptDraft<View>(`review/view`, 'pending'), [escalated, setEscalated] = useState<Submission[] | null>(null);
  const [decided, setDecided] = useState<Decided[] | null>(null), [undo, setUndo] = useKeptDraft<(Decided & { id: string }) | null>(`review.undo/undo`, null), [undoReason, setUndoReason] = useKeptDraft(`review.undo/undoReason`, '');
  const load = useCallback(async () => {
    try {
      const [a, b, c] = await Promise.all([api<{ reports: Submission[] }>('/erp/qc/reports'), api<{ rejections: Submission[]; currency: string }>('/erp/qc/rejections'), api<{ rejections: Submission[] }>('/erp/qc/rejections?status=escalated')]);
      const [acc, ret, dis] = await Promise.all([api<{ reports: Submission[] }>('/erp/qc/reports?status=accepted'), api<{ reports: Submission[] }>('/erp/qc/reports?status=returned'), api<{ rejections: Submission[] }>('/erp/qc/rejections?status=dismissed')]);
      setReports(a.reports); setRejections(b.rejections); setEscalated(c.rejections); setCurrency(b.currency); setError('');
      setDecided([...acc.reports.map(item => ({ kind: 'accepted' as const, item })), ...ret.reports.map(item => ({ kind: 'returned' as const, item })), ...dis.rejections.map(item => ({ kind: 'dismissed' as const, item }))]
        .sort((x, y) => y.item.submitted_at - x.item.submitted_at));
    } catch (e) { setError(errorMessage(e, language)); }
  }, [language]);
  useEffect(() => { void load(); }, [load]);

  // A report and a rejection of the same inspection are one record: the supervisor sees the whole lot at once.
  const pending = useMemo(() => {
    const byId = new Map<string, Pending>();
    for (const item of reports || []) byId.set(item.id, { item, report: true, rejection: false });
    for (const item of rejections) {
      const known = byId.get(item.id);
      const photos = known ? [...known.item.photos, ...item.photos.filter(p => !known.item.photos.some(q => q.id === p.id))] : item.photos;
      byId.set(item.id, { item: { ...(known?.item || item), ...item, photos, issues: item.issues.length ? item.issues : known?.item.issues || [] }, report: !!known, rejection: true });
    }
    // The oldest waiting first: it has waited longest.
    return [...byId.values()].sort((a, b) => a.item.submitted_at - b.item.submitted_at);
  }, [reports, rejections]);

  const select = (id: string) => { location.hash = `#/reviews${id ? `/${id}` : ''}`; };
  const decidedNow = useRef('');
  // A notice opens #/reviews/<inspection id>: show the list that holds it.
  useEffect(() => {
    if (!itemId || !reports) return;
    const where: View | null = pending.some(row => row.item.id === itemId) ? 'pending' : escalated?.some(row => row.id === itemId) ? 'escalated'
      : decided?.some(row => decidedId(row) === itemId || row.item.id === itemId) ? 'decided' : null;
    if (where && where !== view) setView(where);
    // A decision that took the inspection out of every list (a confirmed rejection, say): back to the list.
    if (!where && decidedNow.current === itemId) { decidedNow.current = ''; select(''); }
  }, [itemId, reports, pending, escalated, decided, view, setView]);

  const decide = async (path: string, body: Record<string, string>, message: string) => {
    setBusy(true); setError('');
    try {
      decidedNow.current = body.inspectionId; select(body.inspectionId);
      await api(path, body); setNotice(message); setForm(null); setReason(''); setOutcome('re_inspect'); await load();
      // Like every list-and-record screen, the record stays open with its new status (in the list that now holds it,
      // with the notice above); Back returns to the list. Only when no list holds it any more does the list come back.
    } catch (e) { await load(); setError(errorMessage(e, language)); } finally { setBusy(false); }
  };

  const kg = (milli: number, unit: string) => <bdi>{quantity(milli)} {unit}</bdi>;
  const productAndSupplier = (i: Submission) => joinParts([i.product_name, i.supplier_name], language);
  const pendingStatus = (row: Pending) => <StatusTag tone="warn" label={row.report && row.rejection ? t('Report and rejection', 'رپورٹ اور مسترد مال') : row.report ? t('Report to accept', 'رپورٹ قبول کرنی ہے') : t('Rejection to decide', 'مسترد مال کا فیصلہ')} />;
  const decidedWords: Record<Decided['kind'], [string, StatusTone]> = { accepted: [t('Accepted', 'قبول'), 'ok'], returned: [t('Returned for re-inspection', 'دوبارہ معائنے کے لیے واپس'), 'neutral'], dismissed: [t('Rejection dismissed', 'مسترد کرنا خارج'), 'neutral'] };
  const withAdmin = <StatusTag tone="progress" label={t('With the admin', 'ایڈمن کے پاس')} />;

  const items: SplitItem[] = view === 'pending'
    ? pending.map(row => ({ id: row.item.id, title: row.item.lot_reference, meta: productAndSupplier(row.item), text: row.item.issues.map(x => `${x.type} ${x.description}`).join(' '),
      figure: row.report ? <>{kg(row.item.accepted_milli, row.item.unit)}<small>{t('accepted', 'قبول')}</small></> : <>{kg(row.item.rejected_milli, row.item.unit)}<small>{t('rejected', 'مسترد')}</small></>,
      status: pendingStatus(row) }))
    : view === 'escalated'
      ? (escalated || []).map(i => ({ id: i.id, title: i.lot_reference, meta: productAndSupplier(i), figure: <>{kg(i.rejected_milli, i.unit)}<small>{t('rejected', 'مسترد')}</small></>, status: withAdmin }))
      : (decided || []).map(row => ({ id: decidedId(row), title: row.item.lot_reference, meta: productAndSupplier(row.item),
        figure: kg(row.kind === 'dismissed' ? row.item.rejected_milli : row.item.accepted_milli, row.item.unit), status: <StatusTag tone={decidedWords[row.kind][1]} label={decidedWords[row.kind][0]} /> }));

  // The header card: the lot, what the inspector found, and when.
  const header = (i: Submission, status: ReactNode, facts: ReactNode) => <header className="live-panel">
    <div className="split-title"><h2><bdi className="split-code">{i.lot_reference}</bdi></h2>{status}</div>
    <p className="split-ref"><bdi>{i.product_name}</bdi>{listComma(language)}<bdi>{i.supplier_name}</bdi></p>
    <p className="split-ref">{t('Submitted', 'جمع ہوا')} <bdi>{factoryDateTime(i.submitted_at, language)}</bdi></p>
    <dl className="split-facts">{facts}</dl>
    {i.note && <p className="ri-note"><MessageSquare size={18} aria-hidden="true" /><span><span className="ui-sr-only">{t('Inspector’s note', 'انسپکٹر کا نوٹ')}: </span><span dir="auto">{i.note}</span></span></p>}
  </header>;
  const issueList = (i: Submission) => i.issues.length > 0 && <ul className="ri-issues" aria-label={t('Issues the inspector found', 'انسپکٹر کو ملنے والے مسائل')}>{i.issues.map(x => <IssueCard key={x.id} issue={x}><PhotoStrip photos={i.photos.filter(p => p.issue_id === x.id)} label={t('Photos of this issue', 'اس مسئلے کی تصاویر')} /></IssueCard>)}</ul>;
  const reasonForm = (i: Submission, kind: 'report-reject' | 'dismiss') => <AsyncForm title={kind === 'dismiss' ? t('Dismiss the rejection', 'مسترد کرنا خارج کریں') : t('Return the report', 'رپورٹ واپس کریں')} detail={i.lot_reference} submit={t('Save decision', 'فیصلہ محفوظ کریں')} onCancel={() => { setForm(null); setReason(''); setOutcome('re_inspect'); }}
    onSubmit={() => decide(kind === 'dismiss' ? '/erp/qc/rejections/decide' : '/erp/qc/reports/decide', kind === 'dismiss' ? { inspectionId: i.id, decision: 'dismiss', dismissOutcome: outcome, reason } : { inspectionId: i.id, decision: 'reject', reason }, kind === 'dismiss' ? t('Rejection dismissed.', 'مسترد کرنا خارج ہو گیا۔') : t('Report returned for re-inspection.', 'رپورٹ دوبارہ معائنے کے لیے واپس کر دی گئی۔'))}>
    {kind === 'dismiss' && <Field>{t('What happens to the rejected quantity', 'مسترد مقدار کا کیا ہوگا')}<select value={outcome} onChange={e => setOutcome(e.target.value)}><option value="re_inspect">{t('Inspect it again', 'دوبارہ معائنہ')}</option><option value="accept_with_deviation">{t('Accept it with a deviation', 'انحراف کے ساتھ قبول کریں')}</option></select></Field>}
    <Field>{t('Reason', 'وجہ')}<textarea value={reason} onChange={e => setReason(e.target.value)} rows={3} minLength={5} maxLength={1000} required /></Field>
  </AsyncForm>;

  const pendingRecord = (row: Pending) => {
    const i = row.item;
    return <article className="split-record ri-record">
      {header(i, pendingStatus(row), <>
        {row.report && <div className="is-key"><dt>{t('Accepted', 'قبول')}</dt><dd>{kg(i.accepted_milli, i.unit)}</dd></div>}
        {i.rejected_milli > 0 && <div className={row.report ? undefined : 'is-key'}><dt>{t('Rejected', 'مسترد')}</dt><dd className="is-bad">{kg(i.rejected_milli, i.unit)}</dd></div>}
        {row.rejection && <div><dt>{t('Claim if confirmed', 'تصدیق پر دعویٰ')}</dt><dd><bdi>{rate(i.claim_minor ?? 0, currency)}</bdi></dd></div>}
      </>)}
      {row.report && <section className="live-panel ri-decide" aria-labelledby={`ri-report-${i.id}`}>
        <h3 id={`ri-report-${i.id}`}>{t('Accepted quantity', 'قبول شدہ مقدار')}<span>{kg(i.accepted_milli, i.unit)}</span></h3>
        <p className="ri-hint">{t('Accepting puts it in the raw store as QC-approved stock.', 'قبول کرنے سے یہ کوالٹی منظور اسٹاک کے طور پر خام اسٹور میں چلا جائے گا۔')}</p>
        {form?.id === i.id && form.kind === 'report-reject' ? reasonForm(i, 'report-reject') : <div className="ri-actions">
          <button className="button primary" disabled={busy} onClick={() => void decide('/erp/qc/reports/decide', { inspectionId: i.id, decision: 'accept' }, t('Report accepted. The stock is in the raw store.', 'رپورٹ قبول۔ اسٹاک خام اسٹور میں ہے۔'))}><Check size={18} aria-hidden="true" />{t('Accept report', 'رپورٹ قبول کریں')}</button>
          <button className="button" disabled={busy} onClick={() => { setReason(''); setForm({ kind: 'report-reject', id: i.id }); }}><CircleX size={18} aria-hidden="true" />{t('Return for re-inspection', 'دوبارہ معائنے کے لیے واپس')}</button>
        </div>}
        <PhotoStrip photos={i.photos.filter(p => !p.issue_id)} label={t('Photos of the accepted quantity', 'قبول شدہ مقدار کی تصاویر')} />
      </section>}
      {row.rejection && <section className="live-panel ri-decide" aria-labelledby={`ri-reject-${i.id}`}>
        <h3 id={`ri-reject-${i.id}`}>{t('Rejected quantity', 'مسترد مقدار')}<span>{kg(i.rejected_milli, i.unit)}</span></h3>
        <p className="ri-hint">{t('Confirming raises a claim on the supplier. Dismissing sends it back for inspection or accepts it with a deviation.', 'تصدیق سے سپلائر پر دعویٰ درج ہوگا۔ خارج کرنے سے یہ دوبارہ معائنے میں جائے گا یا انحراف کے ساتھ قبول ہوگا۔')}</p>
        {issueList(i)}
        {form?.id === i.id && form.kind === 'dismiss' ? reasonForm(i, 'dismiss') : <div className="ri-actions">
          <button className={row.report ? 'button' : 'button primary'} disabled={busy} onClick={() => void decide('/erp/qc/rejections/decide', { inspectionId: i.id, decision: 'confirm' }, t('Rejection confirmed. A claim was raised.', 'مسترد کرنا تصدیق شدہ۔ دعویٰ درج ہو گیا۔'))}><CheckCheck size={18} aria-hidden="true" />{t('Confirm rejection', 'مسترد کرنا تصدیق کریں')}</button>
          <button className="button" disabled={busy} onClick={() => { setReason(''); setOutcome('re_inspect'); setForm({ kind: 'dismiss', id: i.id }); }}><Ban size={18} aria-hidden="true" />{t('Dismiss', 'خارج کریں')}</button>
          <button className="button" disabled={busy} onClick={() => void decide('/erp/qc/rejections/decide', { inspectionId: i.id, decision: 'escalate' }, t('Sent to the admin to decide.', 'ایڈمن کو فیصلے کے لیے بھیج دیا گیا۔'))}><ArrowUpRight size={18} aria-hidden="true" />{t('Escalate to admin', 'ایڈمن کو بھیجیں')}</button>
        </div>}
      </section>}
    </article>;
  };

  const escalatedRecord = (i: Submission) => <article className="split-record ri-record">
    {header(i, withAdmin, <>
      <div className="is-key"><dt>{t('Rejected', 'مسترد')}</dt><dd className="is-bad">{kg(i.rejected_milli, i.unit)}</dd></div>
      <div><dt>{t('Claim if confirmed', 'تصدیق پر دعویٰ')}</dt><dd><bdi>{rate(i.claim_minor ?? 0, currency)}</bdi></dd></div>
    </>)}
    <p className="split-note"><ArrowUpRight size={20} aria-hidden="true" /><span>{t('Waiting for the admin decision.', 'ایڈمن کے فیصلے کا انتظار ہے۔')}</span></p>
    {issueList(i)}
  </article>;

  const decidedRecord = (row: Decided) => {
    const { kind, item } = row;
    return <article className="split-record ri-record">
      {header(item, <StatusTag tone={decidedWords[kind][1]} label={decidedWords[kind][0]} />, <div className="is-key"><dt>{kind === 'dismissed' ? t('Rejected', 'مسترد') : t('Accepted', 'قبول')}</dt><dd>{kg(kind === 'dismissed' ? item.rejected_milli : item.accepted_milli, item.unit)}</dd></div>)}
      {undo?.item.id === item.id && undo.kind === kind ? <AsyncForm title={t('Undo this decision', 'یہ فیصلہ واپس لیں')} detail={item.lot_reference} submit={t('Undo decision', 'فیصلہ واپس لیں')} onCancel={() => { setUndo(null); setUndoReason(''); }}
        note={kind === 'accepted' ? t('The stock received for this report is reversed. Refused once any of that stock has moved or been used.', 'اس رپورٹ کا وصول شدہ اسٹاک واپس ہوگا۔ اگر اس اسٹاک میں سے کچھ حرکت یا استعمال ہو چکا ہو تو منظور نہیں ہوگا۔') : kind === 'returned' ? t('The report goes back to waiting for a decision.', 'رپورٹ دوبارہ فیصلے کے انتظار میں چلی جائے گی۔') : t('The rejected quantity goes back to waiting for a decision. Refused if the lot was inspected again.', 'مسترد مقدار دوبارہ فیصلے کے انتظار میں چلی جائے گی۔ اگر لاٹ دوبارہ معائنہ ہو چکی ہو تو منظور نہیں ہوگا۔')}
        onSubmit={async () => { await api(undoPath[kind], { id: undo.id, inspectionId: item.id, reason: undoReason }); setUndo(null); setUndoReason(''); setNotice(t('Decision undone. It is waiting for a decision again.', 'فیصلہ واپس ہو گیا۔ دوبارہ فیصلے کے انتظار میں ہے۔')); decidedNow.current = item.id; select(item.id); await load(); }}>
        <Field>{t('Reason (3 to 500 characters)', 'وجہ (3 سے 500 حروف)')}<textarea value={undoReason} onChange={e => setUndoReason(e.target.value)} minLength={3} maxLength={500} required rows={3} /></Field>
      </AsyncForm> : <div className="ri-actions"><button className="button" disabled={busy} onClick={() => { setUndoReason(''); setUndo({ kind, item, id: crypto.randomUUID() }); }}><RotateCcw size={18} aria-hidden="true" />{t('Undo decision', 'فیصلہ واپس لیں')}</button></div>}
    </article>;
  };

  const renderDetail = (id: string) => {
    if (view === 'pending') { const row = pending.find(r => r.item.id === id); if (row) return pendingRecord(row); }
    else if (view === 'escalated') { const row = escalated?.find(r => r.id === id); if (row) return escalatedRecord(row); }
    else { const row = decided?.find(r => decidedId(r) === id) ?? decided?.find(r => r.item.id === id); if (row) return decidedRecord(row); }
    return <p className="split-none">{t('This inspection is not in this list any more.', 'یہ معائنہ اب اس فہرست میں نہیں۔')}</p>;
  };
  const tabs = [
    { id: 'pending', label: t('To decide', 'فیصلہ باقی'), count: pending.length },
    { id: 'escalated', label: t('With the admin', 'ایڈمن کے پاس'), count: escalated?.length },
    { id: 'decided', label: t('Decided', 'فیصلہ شدہ') },
  ];
  const loaded = reports !== null && escalated !== null && decided !== null;
  return <section className="yf-review-screen" aria-label={t('Inspection review', 'معائنے کا جائزہ')}>
    {error && <p className="live-error" role="alert"><TriangleAlert size={18} aria-hidden="true" />{fromServer(error)}</p>}
    {notice && <p className="live-success" role="status"><CheckCheck size={18} aria-hidden="true" />{notice}</p>}
    {!loaded && !error ? <LoadingCards label={t('Loading…', 'لوڈ ہو رہا ہے…')} /> : <SplitView label={t('Inspections to review', 'جائزے کے لیے معائنے')} tabsLabel={t('Review lists', 'جائزے کی فہرستیں')}
      tabs={tabs} tab={view} onTab={id => { setView(id as View); if (itemId) select(''); }}
      items={items} selectedId={itemId} onSelect={select} renderDetail={renderDetail}
      empty={view === 'pending' ? t('Nothing is waiting for you. Inspections appear here when the inspector submits them.', 'آپ کا کوئی کام منتظر نہیں۔ انسپکٹر کے جمع کرنے پر معائنے یہاں آئیں گے۔') : view === 'escalated' ? t('Nothing is with the admin. Rejections you escalate wait here for the admin’s decision.', 'ایڈمن کے پاس کچھ نہیں۔ آپ کی بھیجی ہوئی مسترد مقدار یہاں ایڈمن کے فیصلے کا انتظار کرتی ہے۔') : t('Nothing decided yet. Reports you accept or return appear here, where a decision can be undone.', 'ابھی کوئی فیصلہ نہیں ہوا۔ آپ کی قبول یا واپس کی گئی رپورٹس یہاں آتی ہیں، جہاں فیصلہ واپس لیا جا سکتا ہے۔')}
      emptyDetail={t('Choose an inspection to decide it.', 'فیصلے کے لیے معائنہ منتخب کریں۔')}
      onRefresh={() => void load()} />}
  </section>;
}
