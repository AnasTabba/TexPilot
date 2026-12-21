import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { isolate } from './shared/bidi';
import { useForgetKept, useKeptDraft } from './shared/kept-draft';
import { CheckCheck, RefreshCw, TriangleAlert, CircleCheck, CircleX, Package, MessageSquare } from 'lucide-react';
import './erp.css';
import './supervisor-screens.css';
import './approvals-ui.css';
import { Field, errorMessage } from './shared/forms';
import { InterventionField, StatusTag, portal } from './PortalCommon';
import { stageName, weight, type Member, type WorkspaceState } from './inventory-client';
import { quantity } from './erp-client';
import { useLanguage } from './shared/i18n';
import { ReverseControl } from './ToProduction';
import { RecordPhoto, SplitView } from './SplitView';
import { ChoiceTiles, EmptyState, ErrorState, LoadingLines, Step, Steps, LoadingCards } from './shared/ui';

import type { SupervisorSection } from './screen-sections';
export { SUPERVISOR_SECTIONS, type SupervisorSection } from './screen-sections';

type StockQuery = { id: string; product_name: string; quantity_milli: number | null; question: string; status: string; available_grams: number | null; answer: string | null; asked_by_name: string; void_reason: string | null; voided_at: number | null };
type StockIssue = { id: string; lot_id: string; lot_batch: string; product_name: string; stage: 'raw' | 'finished'; kind: string; difference_grams: number; description: string; status: string; decision_reason: string | null; created_at: number };
type Threshold = { dispatchStockIssueGrams: number | null; inventoryAdjustmentGrams: number | null };
type QcItem = { id: string; lot_reference: string; product_name: string; rejected_milli: number; unit: string; rejection_reason: string | null; issues: { type: string; severity: string; description: string }[]; photos: (string | { id: string; taken_at: number })[] };
type Adjustment = { id: string; lot_id: string; batch: string; product_name: string; stage: string; kind: string; delta_grams: number; reason: string; status: string; created_at: number; compensates_id: string | null };
type ReportDraft = { confirmedRejections: QcItem[]; escalations: QcItem[]; adjustments: Adjustment[] };
type SavedReport = { id: string; period_from: number; period_to: number; content: ReportDraft; flagged: { objectType: string; objectId: string; note: string }[]; note: string; created_by_name: string; created_at: number; supersedes: string | null; voided: { reason: string; at: number; by: string } | null };

const kgToGrams = (value: string, { signed = false, allowZero = false } = {}) => {
  const trimmed = value.trim();
  if (!(signed ? /^-?\d+(?:\.\d{1,3})?$/ : /^\d+(?:\.\d{1,3})?$/).test(trimmed)) throw new Error('Enter kilograms with up to three decimal places.');
  const negative = trimmed.startsWith('-'), [whole, part = ''] = (negative ? trimmed.slice(1) : trimmed).split('.');
  const grams = Number(whole) * 1000 + Number(part.padEnd(3, '0'));
  const result = negative ? -grams : grams;
  if (!Number.isSafeInteger(result) || Math.abs(result) > 9e12 || (!allowZero && result === 0)) throw new Error('Enter a supported weight in kilograms.');
  return result;
};
const tryKgToGrams = (value: string, options: { signed?: boolean; allowZero?: boolean } = {}) => {
  if (!value.trim()) return null;
  try { return kgToGrams(value, options); } catch { return null; }
};
const dayInFactory = (time: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(time);
// Factory days (UTC+5) become a whole-day window: the server stores decided_at in epoch milliseconds.
const periodBounds = (from: string, to: string) => {
  const start = Date.parse(`${from}T00:00:00+05:00`), end = Date.parse(`${to}T00:00:00+05:00`) + 86400000 - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) throw new Error('Choose a valid report period.');
  return { from: start, to: end };
};
const stageUr: Record<string, string> = { raw: 'خام مال', cops: 'کاپس', wip: 'زیرِ تیاری', finished: 'تیار مال' };
const kindWords: Record<string, [string, string]> = { write_off: ['Write-off', 'ضائع'], adjustment: ['Correction', 'درستگی'], shortage: ['Shortage', 'کمی'], mismatch: ['Mismatch', 'عدم مطابقت'] };
const severityUr: Record<string, string> = { minor: 'معمولی', major: 'بڑا', critical: 'سنگین' };
const pair = (table: Record<string, [string, string]>, key: string): [string, string] => table[key] ?? [key, key];
const keyOf = (type: string, id: string) => `${type}:${id}`;
const dateTime = (value: number) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', dateStyle: 'medium', timeStyle: 'short' }).format(value);
export const dateOnly = (value: number) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', dateStyle: 'medium' }).format(value);

export function SupervisorScreens({ section, member, tab = '', itemId = '' }: { section: SupervisorSection; member: Member; state?: WorkspaceState; tab?: string; itemId?: string }) {
  const { t, fromServer } = useLanguage();
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [loaded, setLoaded] = useState(false);
  // What the supervisor types is kept across an idle lock for the same person (kept-draft.ts), and dropped once sent.
  const [intervention, setIntervention] = useKeptDraft('supervisor.intervention', '');
  const forget = useForgetKept();
  const stepIn = member.role === 'admin' ? { interventionReason: intervention } : {};
  const [queries, setQueries] = useState<StockQuery[]>([]), [issues, setIssues] = useState<StockIssue[]>([]), [thresholds, setThresholds] = useState<Threshold | null>(null);
  const [queryDrafts, setQueryDrafts] = useKeptDraft<Record<string, { kg: string; answer: string }>>('supervisor.queries', {});
  const [issueDrafts, setIssueDrafts] = useKeptDraft<Record<string, { correctionKg: string; reason: string }>>('supervisor.issues', {});
  const [fromDate, setFromDate] = useKeptDraft('supervisor.report/from', () => `${dayInFactory(Date.now()).slice(0, 7)}-01`);
  const [toDate, setToDate] = useKeptDraft('supervisor.report/to', () => dayInFactory(Date.now()));
  const [draft, setDraft] = useState<ReportDraft | null>(null), [savedReports, setSavedReports] = useState<SavedReport[]>([]);
  const [reportStep, setReportStep] = useKeptDraft('supervisor.report/step', 0);
  const [flags, setFlags] = useKeptDraft<Record<string, { selected: boolean; note: string }>>('supervisor.report/flags', {});
  const [reportNote, setReportNote] = useKeptDraft('supervisor.report/note', '');
  // The report id is kept with a previewed report, so a send whose answer was lost resends the same id after a lock.
  // A fresh preview draws a new id: a value equal to the hook's first one would count as "nothing typed" and not be kept.
  const [reportId, setReportId] = useKeptDraft(reportStep === 1 ? 'supervisor.report/id' : null, () => crypto.randomUUID());
  // A correction replaces a voided report: its period and note are copied, and the submitted report names what it corrects.
  const [correcting, setCorrecting] = useKeptDraft<SavedReport | null>('supervisor.report/correcting', null);

  const loadRequests = useCallback(async () => {
    const [q, i] = await Promise.all([
      portal<{ queries: StockQuery[] }>('/stock/queries'),
      portal<{ issues: StockIssue[]; thresholds: Threshold }>('/dispatch/stock-issues'),
    ]);
    setQueries(q.queries); setIssues(i.issues); setThresholds(i.thresholds);
  }, []);
  const loadReports = useCallback(async () => setSavedReports((await portal<{ reports: SavedReport[] }>('/stock/reports')).reports), []);
  const loadCurrent = useCallback(() => section === 'requests' ? loadRequests() : loadReports(), [section, loadRequests, loadReports]);

  useEffect(() => {
    setError(''); setNotice(''); setLoaded(false);
    void loadCurrent().catch(caught => setError(errorMessage(caught))).finally(() => setLoaded(true));
  }, [loadCurrent]);
  // Back after an idle lock with a previewed report: fetch the items again and keep the flags already set.
  useEffect(() => { if (section === 'report' && reportStep === 1) void previewReport(true); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // On a phone an opened record starts at the top of the page (SplitView).

  const refresh = async () => {
    setBusy(true); setError('');
    try { await loadCurrent(); } catch (caught) { setError(errorMessage(caught)); } finally { setLoaded(true); setBusy(false); }
  };
  const finish = async (action: () => Promise<string | void>, message: string) => {
    setBusy(true); setError(''); setNotice('');
    try { setNotice((await action()) || message); }
    catch (caught) { setError(errorMessage(caught)); }
    finally { setBusy(false); }
  };

  // Shared list status: loading, error with a retry, or the empty message. Null when there are rows to show.
  const listStatus = (count: number, empty: string) => {
    if (!loaded) return <LoadingCards label={t('Loading…', 'لوڈ ہو رہا ہے…')} />;
    if (error && !count) return <button className="button" type="button" disabled={busy} onClick={() => void refresh()}><RefreshCw size={18} aria-hidden="true" />{t('Try again', 'دوبارہ کوشش کریں')}</button>;
    if (!count) return <EmptyState emptyIso="inbox" message={empty} />;
    return null;
  };

  async function answer(query: StockQuery, event: FormEvent) {
    event.preventDefault(); const values = queryDrafts[query.id] || { kg: '', answer: '' };
    await finish(async () => {
      await portal('/stock/queries/answer', { id: query.id, availableGrams: kgToGrams(values.kg, { allowZero: true }), ...(values.answer.trim() ? { answer: values.answer.trim() } : {}), ...stepIn });
      setQueryDrafts(({ [query.id]: _sent, ...rest }) => rest);
      await loadRequests();
    }, t('Stock query answered.', 'اسٹاک کی درخواست کا جواب دے دیا گیا۔'));
  }
  async function decideIssue(issue: StockIssue, decision: 'accept' | 'reject') {
    const values = issueDrafts[issue.id] || { correctionKg: '', reason: '' };
    await finish(async () => {
      // Only an accepted issue can carry a stock correction; the server ignores one sent with a rejection.
      const correctionGrams = decision === 'accept' && values.correctionKg.trim() ? kgToGrams(values.correctionKg, { signed: true }) : undefined;
      const result = await portal<{ pendingApproval?: boolean }>('/dispatch/stock-issues/decide', { id: issue.id, decision, reason: values.reason, ...(correctionGrams === undefined ? {} : { correctionGrams }), ...stepIn });
      setIssueDrafts(({ [issue.id]: _decided, ...rest }) => rest);
      await loadRequests();
      if (result.pendingApproval) return t('The decision and stock correction are waiting for admin approval.', 'فیصلہ اور اسٹاک کی درستگی ایڈمن کی منظوری کے منتظر ہیں۔');
    }, t(decision === 'accept' ? 'Stock issue accepted.' : 'Stock issue rejected.', decision === 'accept' ? 'اسٹاک کا مسئلہ قبول کیا گیا۔' : 'اسٹاک کا مسئلہ مسترد کیا گیا۔'));
  }
  // A reversal refreshes the draft and keeps the flags the supervisor already set; the preview button starts them afresh.
  async function previewReport(keepFlags = false) {
    setBusy(true); setError(''); setNotice('');
    try {
      const bounds = periodBounds(fromDate, toDate);
      setDraft(await portal<ReportDraft>(`/stock/reports/draft?from=${bounds.from}&to=${bounds.to}`)); if (!keepFlags) { setFlags({}); setReportId(crypto.randomUUID()); } setReportStep(1);
    } catch (caught) { setError(errorMessage(caught)); }
    finally { setBusy(false); }
  }
  async function submitReport(event: FormEvent) {
    event.preventDefault(); if (!draft) return;
    await finish(async () => {
      const bounds = periodBounds(fromDate, toDate);
      const flagged = [...draft.confirmedRejections.map(row => ({ objectType: 'inspection', objectId: row.id })), ...draft.escalations.map(row => ({ objectType: 'inspection', objectId: row.id })), ...draft.adjustments.map(row => ({ objectType: 'adjustment', objectId: row.id }))]
        .flatMap(item => { const value = flags[keyOf(item.objectType, item.objectId)]; return value?.selected ? [{ ...item, note: value.note }] : []; });
      await portal('/stock/reports', { id: reportId, ...bounds, flagged, note: reportNote, ...(correcting ? { supersedes: correcting.id } : {}), ...stepIn });
      setDraft(null); setFlags({}); setReportNote(''); setReportId(crypto.randomUUID()); setCorrecting(null); setReportStep(0); forget('supervisor.report'); await loadReports();
    }, t('Report submitted and saved.', 'رپورٹ جمع اور محفوظ ہو گئی۔'));
  }

  const thresholdText = (amount: number, threshold: number | null) => threshold === null
    ? t(`${weight(amount)} kg, no approval threshold configured`, `${weight(amount)} کلوگرام، منظوری کی حد مقرر نہیں`)
    : t(`${weight(amount)} kg against ${weight(threshold)} kg, ${amount >= threshold ? 'Needs admin approval' : 'Supervisor can decide this'}`, `${weight(amount)} کلوگرام، حد ${weight(threshold)} کلوگرام، ${amount >= threshold ? 'ایڈمن کی منظوری درکار' : 'سپروائزر خود فیصلہ کر سکتے ہیں'}`);
  const issueTab = tab === 'stock-issues';
  const startCorrection = (report: SavedReport) => {
    setCorrecting(report); setFromDate(dayInFactory(report.period_from)); setToDate(dayInFactory(report.period_to)); setReportNote(report.note); setDraft(null); setFlags({});
    setNotice(t('Correcting the voided report. Preview the period, then submit the corrected report.', 'منسوخ شدہ رپورٹ کی درستگی جاری ہے۔ مدت کا جائزہ لیں، پھر درست شدہ رپورٹ جمع کریں۔'));
  };
  const voidReport = (report: SavedReport) => async ({ id, reason, interventionReason }: { id: string; reason: string; interventionReason?: string }) => {
    await portal('/stock/reports/void', { id, reportId: report.id, reason, ...(interventionReason ? { interventionReason } : {}) });
    await loadReports(); setNotice(t('Report voided. It stays on record, struck through.', 'رپورٹ منسوخ ہو گئی۔ یہ ریکارڈ میں رہے گی، لکیر کے ساتھ۔'));
  };
  // An applied adjustment can be reversed once; the reversal is a new adjustment that names it.
  const reversalControl = (item: Adjustment) => {
    if (item.status !== 'applied' || item.compensates_id || draft?.adjustments.some(other => other.compensates_id === item.id)) return null;
    const amount = weight(Math.abs(item.delta_grams)), stage = t(stageName[item.stage as 'raw'] || item.stage, stageUr[item.stage] || item.stage);
    return <ReverseControl keepAs={`supervisor.reverse:${item.id}`} label={t('Reverse adjustment', 'درستگی الٹیں')} confirm={t('Reverse adjustment', 'درستگی الٹیں')} isAdmin={member.role === 'admin'} minLength={5}
      impact={item.delta_grams < 0 ? t(`Puts ${amount} kg back into ${stage}, batch ${item.batch}.`, `بیچ ${isolate(item.batch)} کے ${amount} کلوگرام واپس ${stage} میں جائیں گے۔`) : t(`Takes ${amount} kg out of ${stage}, batch ${item.batch}.`, `بیچ ${isolate(item.batch)} سے ${amount} کلوگرام ${stage} سے نکل جائیں گے۔`)}
      run={async ({ id, reason, interventionReason }) => {
        const result = await portal<{ pendingApproval?: boolean }>('/stock/adjustments', { id, lotId: item.lot_id, stage: item.stage, kind: item.delta_grams < 0 ? 'adjustment' : 'write_off', deltaGrams: -item.delta_grams, reason, compensatesId: item.id, ...(interventionReason ? { interventionReason } : {}) });
        await previewReport(true);
        setNotice(result.pendingApproval ? t('The reversal waits for admin approval.', 'الٹنے کا عمل ایڈمن کی منظوری کا منتظر ہے۔') : t('Adjustment reversed.', 'درستگی الٹ دی گئی۔'));
      }} />;
  };
  const draftCount = draft ? draft.confirmedRejections.length + draft.escalations.length + draft.adjustments.length : 0;

  // One stock query as a record page: who asks for how much, the question, then the answer form until it is answered.
  const queryCard = (query: StockQuery) => <article className="split-record yf-request-record" id={query.id}>
    <header className="live-panel">
      <div className="split-title"><h2><bdi>{query.product_name}</bdi></h2><StatusTag status={query.status} /></div>
      <p className="split-ref">{t('Asked by', 'پوچھنے والا')} <bdi>{query.asked_by_name}</bdi></p>
      <dl className="split-facts">
        {query.quantity_milli !== null && <div className="is-key"><dt>{t('Asked for', 'مطلوبہ مقدار')}</dt><dd><bdi>{quantity(query.quantity_milli)} kg</bdi></dd></div>}
        {query.status === 'answered' && <div><dt>{t('Available', 'دستیاب')}</dt><dd style={query.void_reason ? { textDecoration: 'line-through' } : undefined}><bdi>{weight(query.available_grams || 0)} kg</bdi></dd></div>}
      </dl>
    </header>
    <p className="split-note"><MessageSquare size={20} aria-hidden="true" /><span dir="auto">{query.question}</span></p>
    {query.status === 'answered' ? <>
      {query.answer && <p className="split-note" style={query.void_reason ? { textDecoration: 'line-through' } : undefined}><CheckCheck size={20} aria-hidden="true" /><span dir="auto">{query.answer}</span></p>}
      {query.void_reason ? <p className="live-error">{t('Voided', 'منسوخ')}: {query.void_reason}</p> : <ReverseControl keepAs={`supervisor.void-answer:${query.id}`} label={t('Void answer', 'جواب منسوخ کریں')} confirm={t('Void answer', 'جواب منسوخ کریں')} isAdmin={member.role === 'admin'}
        impact={t('The answer is struck through and kept on record. Sales can ask the question again.', 'جواب پر لکیر لگ جائے گی اور ریکارڈ میں رہے گا۔ سیلز دوبارہ سوال کر سکتی ہے۔')}
        run={async ({ id, reason, interventionReason }) => { await portal('/stock/queries/void', { id, queryId: query.id, reason, ...(interventionReason ? { interventionReason } : {}) }); await loadRequests(); setNotice(t('Answer voided. Sales can ask again.', 'جواب منسوخ ہو گیا۔ سیلز دوبارہ پوچھ سکتی ہے۔')); }} />}
    </> : <form className="live-panel yf-request-form" onSubmit={event => void answer(query, event)} aria-label={t('Answer stock query', 'اسٹاک کی درخواست کا جواب')}>
      <Field>{t('Available (kg)', 'دستیاب مقدار (کلوگرام)')}<input value={queryDrafts[query.id]?.kg || ''} onChange={event => setQueryDrafts(old => ({ ...old, [query.id]: { ...(old[query.id] || { kg: '', answer: '' }), kg: event.target.value } }))} inputMode="decimal" placeholder="0.000" required /></Field>
      <Field>{t('Answer', 'جواب')}<textarea value={queryDrafts[query.id]?.answer || ''} onChange={event => setQueryDrafts(old => ({ ...old, [query.id]: { ...(old[query.id] || { kg: '', answer: '' }), answer: event.target.value } }))} rows={2} maxLength={1000} /></Field>
      <button className="button primary" disabled={busy}>{t('Save answer', 'جواب محفوظ کریں')}</button>
    </form>}
  </article>;

  // One stock issue from dispatch as a record page: the difference first, the gate previews, then accept or reject.
  const issueCard = (issue: StockIssue) => {
    const values = issueDrafts[issue.id] || { correctionKg: '', reason: '' };
    const correction = tryKgToGrams(values.correctionKg, { signed: true }) || 0;
    return <article className="split-record yf-request-record" id={issue.id}>
      <header className="live-panel">
        <div className="split-title"><h2><bdi>{issue.product_name}</bdi></h2><StatusTag status={issue.status} /></div>
        <p className="split-ref">{t('Batch', 'بیچ')} <bdi className="split-code">{issue.lot_batch}</bdi>, {t(issue.stage === 'raw' ? 'Raw' : 'Finished', issue.stage === 'raw' ? 'خام مال' : 'تیار مال')}</p>
        <dl className="split-facts">
          <div className="is-key"><dt>{t('Difference', 'فرق')}</dt><dd><bdi>{weight(issue.difference_grams)} kg</bdi></dd></div>
          <div><dt>{t('Kind', 'قسم')}</dt><dd>{t(...pair(kindWords, issue.kind))}</dd></div>
          {issue.decision_reason && <div><dt>{t('Decision reason', 'فیصلے کی وجہ')}</dt><dd dir="auto">{issue.decision_reason}</dd></div>}
        </dl>
      </header>
      {issue.description && <p className="split-note"><Package size={20} aria-hidden="true" /><span dir="auto">{issue.description}</span></p>}
      {issue.status === 'open' && thresholds && <div className="live-muted" aria-label={t('Approval previews', 'منظوری کا پیش نظارہ')}>
        <p>{t('Dispatch issue approval limit', 'ڈسپیچ مسئلے کی منظوری کی حد')}: {thresholdText(issue.difference_grams, thresholds.dispatchStockIssueGrams)}</p>
        <p>{correction ? t('Inventory correction approval limit', 'انوینٹری کی درستگی کی منظوری کی حد') : t('Inventory correction approval limit: no stock change proposed', 'انوینٹری کی درستگی کی منظوری کی حد: اسٹاک میں تبدیلی تجویز نہیں کی گئی')}{correction ? `: ${thresholdText(Math.abs(correction), thresholds.inventoryAdjustmentGrams)}` : ''}</p>
      </div>}
      {issue.status === 'open' && <div className="live-panel yf-request-form">
        <Field>{t('Correction (kg, optional)', 'درستگی (کلوگرام، اختیاری)')}<input value={values.correctionKg} onChange={event => setIssueDrafts(old => ({ ...old, [issue.id]: { ...values, correctionKg: event.target.value } }))} inputMode="decimal" placeholder="+0.000 / -0.000" /></Field>
        <Field>{t('Decision reason', 'فیصلے کی وجہ')}<textarea value={values.reason} onChange={event => setIssueDrafts(old => ({ ...old, [issue.id]: { ...values, reason: event.target.value } }))} rows={2} minLength={5} maxLength={1000} required /></Field>
        <div className="live-actions"><button className="button primary" disabled={busy || values.reason.trim().length < 5} onClick={() => void decideIssue(issue, 'accept')}><CheckCheck size={18} aria-hidden="true" />{t('Accept', 'قبول کریں')}</button><button className="button" disabled={busy || values.reason.trim().length < 5} onClick={() => void decideIssue(issue, 'reject')}>{t('Reject', 'مسترد کریں')}</button></div>
      </div>}
    </article>;
  };

  // Requests are a split view: stock queries or stock issues, open ones first; on a phone the chosen one is its own page.
  const requestTabs = [
    { id: 'queries', label: t('Stock queries', 'اسٹاک کی درخواستیں'), count: queries.filter(row => row.status === 'open').length },
    { id: 'stock-issues', label: t('Stock issues', 'اسٹاک کے مسائل'), count: issues.filter(row => row.status === 'open').length },
  ];
  // The route carries the tab and the chosen request (#/requests/queries/<id>, #/requests/stock-issues/<id>).
  const openRequest = (next: string) => { location.hash = `#/requests/${issueTab ? 'stock-issues' : 'queries'}${next ? `/${next}` : ''}`; };
  const openFirst = <T extends { status: string }>(rows: T[]) => [...rows].sort((a, b) => Number(b.status === 'open') - Number(a.status === 'open'));
  const refreshButton = <button className="button" type="button" disabled={busy} onClick={() => void refresh()}><RefreshCw size={18} aria-hidden="true" />{t('Refresh', 'تازہ کریں')}</button>;
  const requestItems = issueTab
    ? openFirst(issues).map(row => ({ id: row.id, title: row.product_name, meta: `${row.lot_batch} · ${t(...pair(kindWords, row.kind))}`, text: row.description, figure: <bdi>{weight(row.difference_grams)} kg</bdi>, status: <StatusTag status={row.status} /> }))
    : openFirst(queries).map(row => ({ id: row.id, title: row.product_name, meta: `${row.asked_by_name}: ${row.question}`, figure: row.quantity_milli === null ? undefined : <bdi>{quantity(row.quantity_milli)} kg</bdi>, status: <StatusTag status={row.status} /> }));
  if (section === 'requests') return <section className="yf-supervisor-screen yf-requests" aria-label={t('Supervisor workspace', 'سپروائزر کا کام')}>
    <InterventionField member={member} owners={['supervisor']} value={intervention} onChange={setIntervention} />
    {error && <p className="live-error" role="alert"><TriangleAlert size={18} aria-hidden="true" />{fromServer(error)}</p>}
    {notice && <p className="live-success" role="status"><CheckCheck size={18} aria-hidden="true" />{notice}</p>}
    {!loaded ? <LoadingLines lines={3} /> : error && !(issueTab ? issues.length : queries.length) ? <ErrorState reason={fromServer(error)} onRetry={() => void refresh()} />
      : <SplitView label={issueTab ? t('Stock issues', 'اسٹاک کے مسائل') : t('Stock queries', 'اسٹاک کی درخواستیں')} tabsLabel={t('Request type', 'درخواست کی قسم')}
        tabs={requestTabs} tab={issueTab ? 'stock-issues' : 'queries'} onTab={value => { location.hash = `#/requests/${value}`; }}
        items={requestItems} selectedId={itemId} onSelect={openRequest}
        renderDetail={id => { const row = issueTab ? issues.find(item => item.id === id) : queries.find(item => item.id === id); return row ? (issueTab ? issueCard(row as StockIssue) : queryCard(row as StockQuery)) : <p className="split-none">{t('This request is not in the list.', 'یہ درخواست فہرست میں نہیں۔')}</p>; }}
        empty={issueTab ? t('Nothing to review. The dispatch desk raises a stock issue here when a load is short or does not match.', 'جائزے کے لیے کچھ نہیں۔ لوڈ کم ہو یا میل نہ کھائے تو ڈسپیچ ڈیسک یہاں اسٹاک کا مسئلہ درج کرتا ہے۔') : t('Nothing to answer. Stock questions from the sales manager appear here.', 'جواب دینے کو کچھ نہیں۔ سیلز مینیجر کے اسٹاک کے سوال یہاں آتے ہیں۔')}
        emptyDetail={issueTab ? t('Choose a stock issue to decide it.', 'فیصلے کے لیے اسٹاک کا مسئلہ منتخب کریں۔') : t('Choose a stock query to answer it.', 'جواب کے لیے اسٹاک کی درخواست منتخب کریں۔')}
        onRefresh={() => void refresh()} refreshing={busy} />}
  </section>;

  const actions = refreshButton;
  return <section className="live-panel yf-supervisor-screen" aria-label={t('Supervisor workspace', 'سپروائزر کا کام')}>
    <div className="live-panel-heading"><h2>{t('Report to admin', 'ایڈمن کو رپورٹ')}</h2>{actions}</div>
    <InterventionField member={member} owners={['supervisor']} value={intervention} onChange={setIntervention} />
    {error && <p className="live-error" role="alert"><TriangleAlert size={18} aria-hidden="true" />{fromServer(error)}</p>}
    {notice && <p className="live-success" role="status"><CheckCheck size={18} aria-hidden="true" />{notice}</p>}

    {section === 'report' && <div className="yf-report-flow">
      <p className="live-muted">{t('Choose dates, check the items, then save the report.', 'تاریخیں چنیں، آئٹمز دیکھیں، پھر رپورٹ محفوظ کریں۔')}</p>
      <Steps label={t('Daily report', 'روزانہ رپورٹ')}><Step title={t('Choose dates', 'تاریخیں چنیں')} state={reportStep === 0 ? 'current' : 'done'}>{reportStep === 0 && <div className="live-fields"><Field>{t('From', 'سے')}<input type="date" value={fromDate} onChange={event => setFromDate(event.target.value)} required /></Field><Field>{t('To', 'تک')}<input type="date" value={toDate} onChange={event => setToDate(event.target.value)} required /></Field><button className="button" type="button" disabled={busy} onClick={() => void previewReport()}>{t('Check items', 'آئٹمز دیکھیں')}</button></div>}</Step><Step title={t('Review and send', 'جائزہ لیں اور بھیجیں')} state={reportStep === 1 ? 'current' : 'later'}>{reportStep === 1 && <p>{t('Review the items below and send the report.', 'نیچے دی گئی تفصیل دیکھیں اور رپورٹ بھیجیں۔')}</p>}</Step></Steps>
      {correcting && <p className="live-muted">{t('Correcting a voided report.', 'منسوخ شدہ رپورٹ کی درستگی جاری ہے۔')} <button className="live-text-button" type="button" onClick={() => setCorrecting(null)}>{t('Cancel correction', 'درستگی منسوخ کریں')}</button></p>}
      {draft && <form onSubmit={event => void submitReport(event)} aria-label={t('Report snapshot', 'رپورٹ کا خلاصہ')}>
        <h3 className="live-subheading">{t('Confirmed rejections', 'تصدیق شدہ مسترد مقداریں')}, {draft.confirmedRejections.length}</h3>
        {draft.confirmedRejections.map(item => <ReportItem key={item.id} type="inspection" item={item} flag={flags[keyOf('inspection', item.id)]} setFlag={value => setFlags(old => ({ ...old, [keyOf('inspection', item.id)]: value }))} />)}
        <h3 className="live-subheading">{t('Escalations', 'ایڈمن کو بھیجی گئی')}, {draft.escalations.length}</h3>
        {draft.escalations.map(item => <ReportItem key={item.id} type="inspection" item={item} flag={flags[keyOf('inspection', item.id)]} setFlag={value => setFlags(old => ({ ...old, [keyOf('inspection', item.id)]: value }))} />)}
        <h3 className="live-subheading">{t('Inventory adjustments', 'انوینٹری کی درستگیاں')}, {draft.adjustments.length}</h3>
        {draft.adjustments.map(item => <ReportItem key={item.id} type="adjustment" item={item} flag={flags[keyOf('adjustment', item.id)]} setFlag={value => setFlags(old => ({ ...old, [keyOf('adjustment', item.id)]: value }))} control={reversalControl(item)} />)}
        {!draftCount && <p className="live-muted">{t('There are no report items in this period.', 'اس مدت میں رپورٹ کے لیے کوئی آئٹم نہیں۔')}</p>}
        <Field>{t('Note to admin (optional)', 'ایڈمن کے لیے نوٹ (اختیاری)')}<textarea value={reportNote} onChange={event => setReportNote(event.target.value)} rows={3} maxLength={1000} /></Field>
        <button className="button primary" disabled={busy}><CheckCheck size={18} aria-hidden="true" />{t('Send report', 'رپورٹ بھیجیں')}</button>
      </form>}
      <section className="yf-section">
        <h3 className="live-subheading">{t('History', 'سابقہ رپورٹس')}</h3>
        {listStatus(savedReports.length, t('No reports have been submitted.', 'ابھی کوئی رپورٹ جمع نہیں ہوئی۔'))}
        <div className="erp-records">{savedReports.map(report => <SavedReportView key={report.id} report={report} isAdmin={member.role === 'admin'} correcting={correcting?.id === report.id} onVoid={voidReport(report)} onCorrect={() => startCorrection(report)} />)}</div>
      </section>
    </div>}
  </section>;
}

function ReportItem({ type, item, flag, setFlag, control }: { type: 'inspection' | 'adjustment'; item: QcItem | Adjustment; flag?: { selected: boolean; note: string }; setFlag: (value: { selected: boolean; note: string }) => void; control?: ReactNode }) {
  const { t } = useLanguage(); const chosen = flag || { selected: false, note: '' };
  const flagControls = <>
    <ChoiceTiles label={t('Does this need admin attention?', 'کیا اس پر ایڈمن کی توجہ چاہیے؟')} value={chosen.selected ? 'yes' : 'no'} onChange={value => setFlag({ ...chosen, selected: value === 'yes' })} options={[{ value: 'yes', title: t('Yes', 'ہاں'), icon: <CircleCheck aria-hidden="true" /> }, { value: 'no', title: t('No', 'نہیں'), icon: <CircleX aria-hidden="true" /> }]} />
    {chosen.selected && <Field>{t('Flag note', 'نشان کی وجہ')}<textarea value={chosen.note} onChange={event => setFlag({ ...chosen, note: event.target.value })} minLength={3} maxLength={500} required /></Field>}
  </>;
  if (type === 'inspection') {
    const qc = item as QcItem;
    return <article className="erp-record"><h4>{qc.product_name}, {qc.lot_reference}, {t('Rejected', 'مسترد')}: {quantity(qc.rejected_milli)} {qc.unit}</h4>
      {qc.rejection_reason && <p>{t('Decision reason', 'فیصلے کی وجہ')}: {qc.rejection_reason}</p>}
      {qc.issues.map((issue, i) => <p key={`${issue.type}-${i}`}><strong>{issue.type}, {t(issue.severity, severityUr[issue.severity] || issue.severity)}</strong> {issue.description}</p>)}
      {qc.photos.map(photo => { const id = typeof photo === 'string' ? photo : photo.id; return <RecordPhoto key={id} src={`/api/erp/qc/photos/${id}`} alt={t('Inspection photo evidence', 'معائنے کی تصویری شہادت')} size={120} />; })}
      {flagControls}
    </article>;
  }
  const adjustment = item as Adjustment;
  return <article className="erp-record"><h4>{adjustment.product_name}, {adjustment.batch}</h4><p>{t(...pair(kindWords, adjustment.kind))}, {t(stageName[adjustment.stage as 'raw'] || adjustment.stage, stageUr[adjustment.stage] || adjustment.stage)}, {adjustment.delta_grams < 0 ? '−' : '+'}{weight(Math.abs(adjustment.delta_grams))} kg, <StatusTag status={adjustment.status} /></p><p>{adjustment.reason}</p>
    {control}
    {flagControls}
  </article>;
}

function SavedReportView({ report, isAdmin, correcting, onVoid, onCorrect }: { report: SavedReport; isAdmin: boolean; correcting: boolean; onVoid: (request: { id: string; reason: string; interventionReason?: string }) => Promise<void>; onCorrect: () => void }) {
  const { t } = useLanguage();
  const content = report.content;
  // A voided report stays on record with a line through it, and its reason beside it.
  const struck = report.voided ? { textDecoration: 'line-through' } : undefined;
  return <article className="erp-record" id={report.id}><h3 style={struck}>{report.created_by_name}, {t('Submitted', 'جمع شدہ')} {dateTime(report.created_at)}</h3>
    {report.supersedes && <p className="live-muted">{t('Corrects an earlier voided report.', 'پہلے منسوخ شدہ رپورٹ کی درستگی۔')}</p>}
    <p style={struck}>{t('Period', 'مدت')}: {dateOnly(report.period_from)} – {dateOnly(report.period_to)}</p>
    {report.note && <p style={struck}>{report.note}</p>}
    <p style={struck}>{t('Snapshot', 'خلاصہ')}: {content.confirmedRejections.length} {t('confirmed rejections', 'تصدیق شدہ مسترد مقداریں')}, {content.escalations.length} {t('escalations', 'ایڈمن کو بھیجی گئی')}, {content.adjustments.length} {t('adjustments', 'درستگیاں')}</p>
    {report.flagged.map(item => <p key={`${item.objectType}:${item.objectId}`} style={struck}><strong>{t('Flagged', 'نشان زد')}: </strong>{item.objectType === 'adjustment' ? t('Adjustment', 'درستگی') : t('Inspection', 'معائنہ')}, {item.objectId}, {item.note}</p>)}
    {report.voided && <p className="live-error">{t('Voided', 'منسوخ')}: {report.voided.reason}, {report.voided.by}, {dateTime(report.voided.at)}</p>}
    {!report.voided && <ReverseControl keepAs={`supervisor.void-report:${report.id}`} label={t('Void report', 'رپورٹ منسوخ کریں')} confirm={t('Void report', 'رپورٹ منسوخ کریں')} isAdmin={isAdmin}
      impact={t('The report stays on record, struck through. Its figures are not deleted.', 'رپورٹ ریکارڈ میں رہے گی، لکیر کے ساتھ۔ اس کے اعداد حذف نہیں ہوں گے۔')} run={onVoid} />}
    {report.voided && !correcting && <button className="button" type="button" onClick={onCorrect}>{t('Submit corrected report', 'درست شدہ رپورٹ جمع کریں')}</button>}
  </article>;
}
