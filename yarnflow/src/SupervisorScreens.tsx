import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { isolate } from './shared/bidi';
import { factoryClock } from './shared/clock';
import { useForgetKept, useKeptDraft } from './shared/kept-draft';
import { CheckCheck, RefreshCw, TriangleAlert, CircleCheck, CircleX, Package, MessageSquare, PackageCheck, Factory, CircleSlash, Scale, CalendarDays, Send, LoaderCircle } from 'lucide-react';
import './erp.css';
import './supervisor-screens.css';
import './approvals-ui.css';
import './inspect-delivery.css';
import { Field, errorMessage } from './shared/forms';
import { InterventionField, StatusTag, portal } from './PortalCommon';
import { stageName, weight, type Member, type WorkspaceState } from './inventory-client';
import { quantity } from './erp-client';
import { useLanguage } from './shared/i18n';
import { ReverseControl } from './ToProduction';
import { RecordPhoto, SplitView } from './SplitView';
import { ChoiceTiles, EmptyState, ErrorState, LoadingLines, LoadingCards } from './shared/ui';

import type { SupervisorSection } from './screen-sections';
export { SUPERVISOR_SECTIONS, type SupervisorSection } from './screen-sections';

type StockQuery = { id: string; product_id: string; product_name: string; quantity_milli: number | null; question: string; status: string; available_grams: number | null; answer: string | null; asked_by_name: string; void_reason: string | null; voided_at: number | null };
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
/** The report's period as one tap: today by default (it is a daily report), else yesterday, this week, this month or two dates. */
export type ReportPeriod = 'today' | 'yesterday' | 'week' | 'month' | 'custom';
const factoryDay = (offsetDays = 0) => dayInFactory(Date.now() - offsetDays * 86400000);
export function periodDates(period: ReportPeriod, now = Date.now()): { from: string; to: string } | null {
  const today = dayInFactory(now), weekday = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7;
  if (period === 'today') return { from: today, to: today };
  if (period === 'yesterday') { const day = dayInFactory(now - 86400000); return { from: day, to: day }; }
  if (period === 'week') return { from: dayInFactory(now - weekday * 86400000), to: today };
  if (period === 'month') return { from: `${today.slice(0, 7)}-01`, to: today };
  return null;
}
const stageUr: Record<string, string> = { raw: 'خام مال', cops: 'کاپس', wip: 'زیرِ تیاری', finished: 'تیار مال' };
const kindWords: Record<string, [string, string]> = { write_off: ['Write-off', 'ضائع'], adjustment: ['Correction', 'درستگی'], shortage: ['Shortage', 'کمی'], mismatch: ['Mismatch', 'عدم مطابقت'] };
const severityUr: Record<string, string> = { minor: 'معمولی', major: 'بڑا', critical: 'سنگین' };
const pair = (table: Record<string, [string, string]>, key: string): [string, string] => table[key] ?? [key, key];
const keyOf = (type: string, id: string) => `${type}:${id}`;
const dateTime = (value: number) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', dateStyle: 'medium', timeStyle: 'short' }).format(value);
/** "22 Dec" / "22 دسمبر" for a factory day written as YYYY-MM-DD. */
const shortDay = (day: string, language: 'en' | 'ur') => new Intl.DateTimeFormat(language === 'ur' ? 'ur-PK-u-nu-latn' : 'en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(Date.parse(`${day}T00:00:00Z`));
export const dateOnly = (value: number) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', dateStyle: 'medium' }).format(value);

export function SupervisorScreens({ section, member, state, tab = '', itemId = '' }: { section: SupervisorSection; member: Member; state?: WorkspaceState; tab?: string; itemId?: string }) {
  const { t, fromServer, language } = useLanguage();
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [loaded, setLoaded] = useState(false);
  // What the supervisor types is kept across an idle lock for the same person (kept-draft.ts), and dropped once sent.
  const [intervention, setIntervention] = useKeptDraft('supervisor.intervention', '');
  const forget = useForgetKept();
  const stepIn = member.role === 'admin' ? { interventionReason: intervention } : {};
  const [queries, setQueries] = useState<StockQuery[]>([]), [issues, setIssues] = useState<StockIssue[]>([]), [thresholds, setThresholds] = useState<Threshold | null>(null);
  const [queryDrafts, setQueryDrafts] = useKeptDraft<Record<string, { kg: string; answer: string; choice?: string }>>('supervisor.queries', {});
  const [issueDrafts, setIssueDrafts] = useKeptDraft<Record<string, { correctionKg: string; reason: string; choice?: string }>>('supervisor.issues', {});
  const [period, setPeriod] = useKeptDraft<ReportPeriod>('supervisor.report/period', 'today');
  const [customFrom, setFromDate] = useKeptDraft('supervisor.report/from', () => factoryDay());
  const [customTo, setToDate] = useKeptDraft('supervisor.report/to', () => factoryDay());
  const preset = periodDates(period), fromDate = preset?.from ?? customFrom, toDate = preset?.to ?? customTo;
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
  // The report's items load as soon as the page opens, for today unless another period is chosen (22 Dec: no "Check
  // items" step). Back after an idle lock with a previewed report: the same period, its flags and its report id are kept.
  const firstPreview = useRef(true);
  useEffect(() => {
    if (section !== 'report') return;
    const keep = firstPreview.current && reportStep === 1; firstPreview.current = false;
    void previewReport(keep);
  }, [section, fromDate, toDate]); // eslint-disable-line react-hooks/exhaustive-deps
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
    if (!values.kg.trim()) { setError(t('Choose what you can offer, or type the kg.', 'منتخب کریں کہ کتنا دے سکتے ہیں، یا کلوگرام لکھیں۔')); return; }
    await finish(async () => {
      await portal('/stock/queries/answer', { id: query.id, availableGrams: kgToGrams(values.kg, { allowZero: true }), ...(values.answer.trim() ? { answer: values.answer.trim() } : {}), ...stepIn });
      setQueryDrafts(({ [query.id]: _sent, ...rest }) => rest);
      await loadRequests();
    }, (() => { const kg = `${weight(tryKgToGrams(values.kg, { allowZero: true }) ?? 0)} kg`; return t(`Stock query answered. ${query.asked_by_name} sees ${kg} available.`, `اسٹاک کی درخواست کا جواب دے دیا گیا۔ ${isolate(query.asked_by_name)} کو ${isolate(kg)} دستیاب نظر آئے گا۔`); })());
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
    }, decision === 'reject' ? t('Stock issue rejected. The stock stays as it is.', 'اسٹاک کا مسئلہ مسترد کیا گیا۔ اسٹاک جیسا ہے ویسا رہے گا۔')
      : tryKgToGrams(values.correctionKg, { signed: true }) ? (() => { const grams = tryKgToGrams(values.correctionKg, { signed: true })!, kg = `${weight(Math.abs(grams))} kg`; return grams < 0
        ? t(`Stock issue accepted. ${kg} taken off batch ${issue.lot_batch}.`, `اسٹاک کا مسئلہ قبول کیا گیا۔ بیچ ${isolate(issue.lot_batch)} سے ${isolate(kg)} کم کر دیا گیا۔`)
        : t(`Stock issue accepted. ${kg} added to batch ${issue.lot_batch}.`, `اسٹاک کا مسئلہ قبول کیا گیا۔ بیچ ${isolate(issue.lot_batch)} میں ${isolate(kg)} شامل کر دیا گیا۔`); })()
      : t('Stock issue accepted. The stock stays as it is.', 'اسٹاک کا مسئلہ قبول کیا گیا۔ اسٹاک جیسا ہے ویسا رہے گا۔'));
  }
  // A reversal refreshes the draft and keeps the flags the supervisor already set; the preview button starts them afresh.
  async function previewReport(keepFlags = false) {
    setBusy(true); setError(''); setNotice('');
    try {
      const bounds = periodBounds(fromDate, toDate);
      setDraft(await portal<ReportDraft>(`/stock/reports/draft?from=${bounds.from}&to=${bounds.to}`)); setSentNow(false); if (!keepFlags) { setFlags({}); setReportId(crypto.randomUUID()); } setReportStep(1);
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
      setFlags({}); setReportNote(''); setReportId(crypto.randomUUID()); setCorrecting(null); setReportStep(0); forget('supervisor.report'); setSentNow(true); await loadReports();
    }, t('Report submitted and saved. The admin can read it now.', 'رپورٹ جمع اور محفوظ ہو گئی۔ ایڈمن اب اسے پڑھ سکتے ہیں۔'));
  }

  const issueTab = tab === 'stock-issues';
  const startCorrection = (report: SavedReport) => {
    setCorrecting(report); setPeriod('custom'); setFromDate(dayInFactory(report.period_from)); setToDate(dayInFactory(report.period_to)); setReportNote(report.note); setFlags({});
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
  const [sentNow, setSentNow] = useState(false);
  // A report already sent for exactly this period (not voided): said before sending another.
  const alreadySent = (() => { try { const bounds = periodBounds(fromDate, toDate); return savedReports.find(report => !report.voided && report.period_from === bounds.from && report.period_to === bounds.to) ?? null; } catch { return null; } })();
  const draftCount = draft ? draft.confirmedRejections.length + draft.escalations.length + draft.adjustments.length : 0;

  // What the floor holds of a material, from the workspace the app already has: finished and in production, QC approved.
  const stockOf = (productId: string, stage: 'finished' | 'wip') => {
    if (!state) return null;
    const lots = new Set(state.lots.filter(lot => lot.product_id === productId && lot.quality === 'approved').map(lot => lot.id));
    return state.balances.filter(b => lots.has(b.lot_id) && b.stage === stage).reduce((sum, b) => sum + b.grams, 0);
  };
  const kgOf = (grams: number) => <bdi dir="ltr">{weight(grams)} kg</bdi>;
  const kgWords = (grams: number) => language === 'ur' ? isolate(`${weight(grams)} kg`) : `${weight(grams)} kg`;
  const plainKg = (grams: number) => String(grams / 1000);

  // One stock query as a record page: who asks for how much, the question, then the answer as big choices from the
  // stock on hand (22 Dec), the kg on the number keypad for anything else, a summary and Save answer.
  const queryCard = (query: StockQuery) => {
    const values = queryDrafts[query.id] || { kg: '', answer: '' };
    const set = (change: Partial<typeof values>) => setQueryDrafts(old => ({ ...old, [query.id]: { ...(old[query.id] || { kg: '', answer: '' }), ...change } }));
    const finished = stockOf(query.product_id, 'finished'), wip = stockOf(query.product_id, 'wip');
    const asked = query.quantity_milli;
    const choices = finished === null ? [] : [
      ...(finished > 0 ? [{ value: 'finished', grams: finished, title: asked !== null && finished >= asked ? t(`Yes: ${weight(finished)} kg is ready`, `جی ہاں: ${kgWords(finished)} تیار ہے`) : t(`${weight(finished)} kg is ready now`, `${kgWords(finished)} ابھی تیار ہے`), hint: t('Finished stock on hand', 'موجود تیار اسٹاک'), icon: <PackageCheck aria-hidden="true" /> }] : []),
      ...(wip && wip > 0 ? [{ value: 'with-wip', grams: finished + wip, title: t(`${weight(finished + wip)} kg with production`, `پیداوار سمیت ${kgWords(finished + wip)}`), hint: t(`${weight(wip)} kg is still in production`, `${kgWords(wip)} ابھی پیداوار میں ہے`), icon: <Factory aria-hidden="true" /> }] : []),
      { value: 'none', grams: 0, title: t('None is ready', 'کچھ تیار نہیں'), hint: t('0 kg available now', 'ابھی 0 kg دستیاب'), icon: <CircleSlash aria-hidden="true" /> },
    ];
    const typed = tryKgToGrams(values.kg, { allowZero: true });
    return <article className="split-record yf-request-record" id={query.id}>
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
    </> : <form className="live-panel yf-request-form id-form" onSubmit={event => void answer(query, event)} aria-label={t('Answer stock query', 'اسٹاک کی درخواست کا جواب')} noValidate>
      {finished !== null && <p className="live-muted yf-onhand">{t('On the floor now:', 'اس وقت فلور پر:')} {kgOf(finished)} {t('finished', 'تیار')}{wip ? <>{t(', ', '، ')}{kgOf(wip)} {t('in production', 'پیداوار میں')}</> : null}</p>}
      {choices.length > 0 && <div className="id-outcome"><ChoiceTiles name={`yf-answer-${query.id}`} label={t('What can you offer?', 'آپ کتنا دے سکتے ہیں؟')} value={values.choice && typed !== null ? values.choice : ''}
        onChange={value => { const picked = choices.find(item => item.value === value)!; set({ choice: value, kg: plainKg(picked.grams) }); }}
        options={choices.map(({ value, title, hint, icon }) => ({ value, title, hint, icon }))} /></div>}
      <div className="live-field id-count"><label htmlFor={`yf-kg-${query.id}`}>{t('Available (kg)', 'دستیاب مقدار (کلوگرام)')}</label>
        <input id={`yf-kg-${query.id}`} value={values.kg} onChange={event => set({ kg: event.target.value, choice: 'other' })} inputMode="decimal" enterKeyHint="done" dir="ltr" autoComplete="off" placeholder="0" required /></div>
      <div className="live-field"><label htmlFor={`yf-answer-text-${query.id}`}>{t('Answer (optional)', 'جواب (اختیاری)')}</label>
        <textarea id={`yf-answer-text-${query.id}`} dir="auto" value={values.answer} onChange={event => set({ answer: event.target.value })} rows={2} maxLength={1000} placeholder={t('When it can be ready, or anything sales should know', 'کب تک تیار ہو سکتا ہے، یا سیلز کو کیا معلوم ہونا چاہیے')} /></div>
      {typed !== null && <section className="id-summary" aria-label={t('You are answering', 'آپ جواب دے رہے ہیں')}>
        <h3>{t('You are answering', 'آپ جواب دے رہے ہیں')}</h3>
        <dl><div><dt>{t('Available', 'دستیاب')}</dt><dd>{kgOf(typed)}{asked !== null && <small>{typed >= asked ? t('Enough for the order', 'آرڈر کے لیے کافی') : t(`${weight(asked - typed)} kg short of the order`, `آرڈر سے ${kgWords(asked - typed)} کم`)}</small>}</dd></div></dl>
        <p>{t(`${query.asked_by_name} sees this on the sales screen.`, `${isolate(query.asked_by_name)} یہ سیلز کی اسکرین پر دیکھیں گے۔`)}</p>
      </section>}
      <button className="button primary" disabled={busy}>{busy ? <LoaderCircle className="live-spinning" size={20} aria-hidden="true" /> : <Send size={20} aria-hidden="true" />}{t('Save answer', 'جواب محفوظ کریں')}</button>
    </form>}
  </article>;
  };

  // One stock issue from dispatch as a record page: the difference first, then the decision as big choices (take the
  // difference off the stock, accept without a change, or reject), a reason as tappable words, a plain line on whether
  // an admin must approve it, a summary, then Accept or Reject, which asks for the PIN again (22 Dec).
  const issueCard = (issue: StockIssue) => {
    const values = issueDrafts[issue.id] || { correctionKg: '', reason: '' };
    const set = (change: Partial<typeof values>) => setIssueDrafts(old => ({ ...old, [issue.id]: { ...(old[issue.id] || { correctionKg: '', reason: '' }), ...change } }));
    const stage = issue.stage === 'raw' ? t('raw stock', 'خام اسٹاک') : t('finished stock', 'تیار اسٹاک');
    const reasons: Record<string, [string, string][]> = {
      correct: [['Recount confirms the shortage', 'دوبارہ گنتی نے کمی کی تصدیق کی'], ['Weighed again, the scale agrees', 'دوبارہ وزن کیا، ترازو درست ہے'], ['Cartons damaged and written off', 'خراب کارٹن ضائع کیے گئے']],
      accept: [['Checked, no stock change needed', 'جانچ لیا، اسٹاک میں تبدیلی کی ضرورت نہیں'], ['Already corrected in the ledger', 'کھاتے میں پہلے ہی درست ہے']],
      reject: [['Recount found no difference', 'دوبارہ گنتی میں کوئی فرق نہیں'], ['Wrong batch was weighed', 'غلط بیچ کا وزن کیا گیا']],
    };
    const choice = values.choice ?? '';
    const pick = (value: string) => {
      const first = reasons[value]?.[0];
      set({ choice: value, correctionKg: value === 'correct' ? `-${plainKg(issue.difference_grams)}` : '', reason: first ? t(...first) : values.reason });
    };
    const correction = choice === 'correct' ? (tryKgToGrams(values.correctionKg, { signed: true }) || 0) : 0;
    const limitFor = (amount: number, threshold: number | null) => threshold !== null && amount >= threshold;
    const needsAdmin = choice && choice !== 'reject' && thresholds && (limitFor(issue.difference_grams, thresholds.dispatchStockIssueGrams) || (correction !== 0 && limitFor(Math.abs(correction), thresholds.inventoryAdjustmentGrams)));
    const decision = choice === 'reject' ? 'reject' : 'accept';
    const reasonOk = values.reason.trim().length >= 5;
    return <article className="split-record yf-request-record" id={issue.id}>
      <header className="live-panel">
        <div className="split-title"><h2><bdi>{issue.product_name}</bdi></h2><StatusTag status={issue.status} /></div>
        <p className="split-ref">{t('Batch', 'بیچ')} <bdi className="split-code">{issue.lot_batch}</bdi>{t(', ', '، ')}{t(issue.stage === 'raw' ? 'Raw' : 'Finished', issue.stage === 'raw' ? 'خام مال' : 'تیار مال')}</p>
        <dl className="split-facts">
          <div className="is-key"><dt>{t('Difference', 'فرق')}</dt><dd><bdi>{weight(issue.difference_grams)} kg</bdi></dd></div>
          <div><dt>{t('Kind', 'قسم')}</dt><dd>{t(...pair(kindWords, issue.kind))}</dd></div>
          {issue.decision_reason && <div><dt>{t('Decision reason', 'فیصلے کی وجہ')}</dt><dd dir="auto">{issue.decision_reason}</dd></div>}
        </dl>
      </header>
      {issue.description && <p className="split-note"><Package size={20} aria-hidden="true" /><span dir="auto">{issue.description}</span></p>}
      {issue.status === 'open' && <div className="live-panel yf-request-form id-form">
        <div className="id-outcome"><ChoiceTiles name={`yf-issue-${issue.id}`} label={t('What do you decide?', 'آپ کا فیصلہ کیا ہے؟')} value={choice} onChange={pick} options={[
          { value: 'correct', title: t(`Take ${weight(issue.difference_grams)} kg off the stock`, `اسٹاک سے ${kgWords(issue.difference_grams)} کم کریں`), hint: t(`The ${stage} of batch ${issue.lot_batch} goes down to match the floor`, `بیچ ${isolate(issue.lot_batch)} کا ${stage} فلور کے مطابق کم ہوگا`), icon: <Scale aria-hidden="true" /> },
          { value: 'accept', title: t('Accept, stock stays as it is', 'قبول، اسٹاک جیسا ہے'), hint: t('The issue is recorded, no stock change', 'مسئلہ درج ہوگا، اسٹاک نہیں بدلے گا'), icon: <CircleCheck aria-hidden="true" /> },
          { value: 'reject', title: t('Reject: the stock is right', 'مسترد: اسٹاک درست ہے'), hint: t('Nothing changes', 'کچھ نہیں بدلے گا'), icon: <CircleX aria-hidden="true" /> },
        ]} /></div>
        {choice === 'correct' && <div className="live-field id-count"><label htmlFor={`yf-correction-${issue.id}`}>{t('Change to the stock (kg)', 'اسٹاک میں تبدیلی (کلوگرام)')}</label>
          <input id={`yf-correction-${issue.id}`} value={values.correctionKg} onChange={event => set({ correctionKg: event.target.value })} inputMode="decimal" dir="ltr" autoComplete="off" placeholder="-0.000" />
          <small className="live-muted">{t('Minus takes stock off; type another amount if the recount differs.', 'منفی اسٹاک کم کرتا ہے؛ دوبارہ گنتی مختلف ہو تو دوسری مقدار لکھیں۔')}</small></div>}
        {choice && <>
          <div className="id-chips" role="group" aria-label={t('Common reasons', 'عام وجوہات')}>{(reasons[choice] || []).map(pair => <button key={pair[0]} type="button" className="id-chip" aria-pressed={values.reason === t(...pair)} onClick={() => set({ reason: t(...pair) })}>{t(...pair)}</button>)}</div>
          <Field>{t('Decision reason', 'فیصلے کی وجہ')}<textarea dir="auto" value={values.reason} onChange={event => set({ reason: event.target.value })} rows={2} minLength={5} maxLength={1000} required /></Field>
          <section className="id-summary" aria-label={t('You are deciding', 'آپ فیصلہ کر رہے ہیں')}>
            <h3>{t('You are deciding', 'آپ فیصلہ کر رہے ہیں')}</h3>
            <dl>
              <div><dt>{t('Decision', 'فیصلہ')}</dt><dd>{decision === 'reject' ? t('Reject', 'مسترد') : t('Accept', 'قبول')}</dd></div>
              <div><dt>{t('Stock change', 'اسٹاک میں تبدیلی')}</dt><dd>{correction ? <bdi dir="ltr">{correction < 0 ? '−' : '+'}{weight(Math.abs(correction))} kg</bdi> : t('None', 'کوئی نہیں')}{correction !== 0 && <small>{stage}</small>}</dd></div>
            </dl>
            <p>{needsAdmin ? t('This is over your limit, so it waits for the admin to approve.', 'یہ آپ کی حد سے زیادہ ہے، اس لیے ایڈمن کی منظوری کا انتظار کرے گا۔') : t('You can decide this yourself. Your PIN is asked next.', 'آپ خود فیصلہ کر سکتے ہیں۔ اگلے قدم پر آپ کا پن پوچھا جائے گا۔')}</p>
          </section>
          <div className="live-actions"><button type="button" className="button primary" disabled={busy || !reasonOk} onClick={() => void decideIssue(issue, decision)}>{busy ? <LoaderCircle className="live-spinning" size={18} aria-hidden="true" /> : decision === 'reject' ? <CircleX size={18} aria-hidden="true" /> : <CheckCheck size={18} aria-hidden="true" />}{decision === 'reject' ? t('Reject', 'مسترد کریں') : t('Accept', 'قبول کریں')}</button></div>
        </>}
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
      <div className="yf-period id-chips" role="group" aria-label={t('Report period', 'رپورٹ کی مدت')}>
        {([['today', 'Today', 'آج'], ['yesterday', 'Yesterday', 'کل'], ['week', 'This week', 'یہ ہفتہ'], ['month', 'This month', 'یہ مہینہ'], ['custom', 'Other dates', 'دوسری تاریخیں']] as const).map(([value, en, ur]) =>
          <button key={value} type="button" className="id-chip" aria-pressed={period === value} disabled={busy} onClick={() => { setPeriod(value); setSentNow(false); }}>{value === 'custom' && <CalendarDays size={18} aria-hidden="true" />}{t(en, ur)}</button>)}
      </div>
      {period === 'custom' && <div className="live-fields"><Field>{t('From', 'سے')}<input type="date" value={customFrom} onChange={event => setFromDate(event.target.value)} required /></Field><Field>{t('To', 'تک')}<input type="date" value={customTo} onChange={event => setToDate(event.target.value)} required /></Field></div>}
      {correcting && <p className="live-muted">{t('Correcting a voided report.', 'منسوخ شدہ رپورٹ کی درستگی جاری ہے۔')} <button className="live-text-button" type="button" onClick={() => setCorrecting(null)}>{t('Cancel correction', 'درستگی منسوخ کریں')}</button></p>}
      {alreadySent && !sentNow && <p className="id-note"><CheckCheck size={20} aria-hidden="true" /><span>{t(`You already sent a report for this period at ${factoryClock(alreadySent.created_at, 'en')}. Send again only if something changed.`, `آپ اس مدت کی رپورٹ ${factoryClock(alreadySent.created_at, 'ur')} پر بھیج چکے ہیں۔ دوبارہ صرف تب بھیجیں جب کچھ بدلا ہو۔`)}</span></p>}
      {sentNow ? <p className="id-back" role="status"><CheckCheck size={20} aria-hidden="true" /><span>{t('Sent. The report is in History below.', 'بھیج دی گئی۔ رپورٹ نیچے سابقہ رپورٹس میں ہے۔')}</span></p>
        : !draft ? <LoadingLines lines={3} /> : <form onSubmit={event => void submitReport(event)} aria-label={t('Report snapshot', 'رپورٹ کا خلاصہ')}>
        <section className="id-summary" aria-label={t('You are sending', 'آپ بھیج رہے ہیں')}>
          <h3>{t('You are sending', 'آپ بھیج رہے ہیں')}</h3>
          <dl>
            <div><dt>{t('Period', 'مدت')}</dt><dd><bdi>{fromDate === toDate ? shortDay(fromDate, language) : `${shortDay(fromDate, language)} – ${shortDay(toDate, language)}`}</bdi></dd></div>
            <div><dt>{t('Items', 'آئٹمز')}</dt><dd><bdi dir="ltr">{draftCount}</bdi><small>{t(`${draft.confirmedRejections.length} rejected, ${draft.escalations.length} with the admin, ${draft.adjustments.length} stock changes`, `${draft.confirmedRejections.length} مسترد، ${draft.escalations.length} ایڈمن کے پاس، ${draft.adjustments.length} اسٹاک تبدیلیاں`)}</small></dd></div>
            <div><dt>{t('Flagged for the admin', 'ایڈمن کے لیے نشان زد')}</dt><dd><bdi dir="ltr">{Object.values(flags).filter(flag => flag.selected).length}</bdi></dd></div>
          </dl>
          <p>{t('The admin reads it in Reports. It stays on record; a mistake is fixed by voiding and sending a corrected one.', 'ایڈمن اسے رپورٹس میں پڑھتے ہیں۔ یہ ریکارڈ میں رہتی ہے؛ غلطی منسوخ کر کے درست رپورٹ بھیجنے سے ٹھیک ہوتی ہے۔')}</p>
        </section>
        <h3 className="live-subheading yf-report-items">{t('What is in it', 'اس میں کیا ہے')}</h3>
        <h3 className="live-subheading yf-report-group">{t('Confirmed rejections', 'تصدیق شدہ مسترد مقداریں')}, {draft.confirmedRejections.length}</h3>
        {draft.confirmedRejections.map(item => <ReportItem key={item.id} type="inspection" item={item} flag={flags[keyOf('inspection', item.id)]} setFlag={value => setFlags(old => ({ ...old, [keyOf('inspection', item.id)]: value }))} />)}
        <h3 className="live-subheading yf-report-group">{t('Escalations', 'ایڈمن کو بھیجی گئی')}, {draft.escalations.length}</h3>
        {draft.escalations.map(item => <ReportItem key={item.id} type="inspection" item={item} flag={flags[keyOf('inspection', item.id)]} setFlag={value => setFlags(old => ({ ...old, [keyOf('inspection', item.id)]: value }))} />)}
        <h3 className="live-subheading yf-report-group">{t('Inventory adjustments', 'انوینٹری کی درستگیاں')}, {draft.adjustments.length}</h3>
        {draft.adjustments.map(item => <ReportItem key={item.id} type="adjustment" item={item} flag={flags[keyOf('adjustment', item.id)]} setFlag={value => setFlags(old => ({ ...old, [keyOf('adjustment', item.id)]: value }))} control={reversalControl(item)} />)}
        {!draftCount && <p className="live-muted">{t('There are no report items in this period. You can still send the report, with a note if you like.', 'اس مدت میں رپورٹ کے لیے کوئی آئٹم نہیں۔ آپ پھر بھی رپورٹ بھیج سکتے ہیں، چاہیں تو نوٹ کے ساتھ۔')}</p>}
        <Field>{t('Note to admin (optional)', 'ایڈمن کے لیے نوٹ (اختیاری)')}<textarea dir="auto" value={reportNote} onChange={event => setReportNote(event.target.value)} rows={3} maxLength={1000} /></Field>
        <button className="button primary yf-send-report" disabled={busy}>{busy ? <LoaderCircle className="live-spinning" size={18} aria-hidden="true" /> : <Send size={18} aria-hidden="true" />}{t('Send report', 'رپورٹ بھیجیں')}</button>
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
