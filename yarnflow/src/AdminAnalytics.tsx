import { useMemo, useState, type ReactNode } from 'react';
import { CheckCircle2, Clock, Download, Package, RotateCw, Truck, XCircle } from 'lucide-react';
import { useLanguage } from './shared/i18n';
import { inventoryRequest, roleLabel, type Member, type Role } from './inventory-client';
import { StatusTag } from './PortalCommon';
import { factoryDateTime } from './shared/clock';
import { isolateIn, joinParts } from './shared/bidi';
import { AnalyticsSection, BarList, StackedBar, downloadCsv, useReportingData, useSources, type AdminReport, type Segment, type Tone } from './AnalyticsKit';
import {
  AGE_BUCKETS, OPENING_BUCKET, OWED_BUCKETS, OWNER_PERIODS, WAITING_STATUSES, csvDate, gramsByBucket, inWindow, isOwnerPeriod, kgOf, lateOrders, openInvoices, owedByBuyer, ownerWindow,
  rejectionReasons, rejectionsBySupplier, rupeesOf, stockAgeing, type AgedLot, type Balance, type DispatchRow, type Invoice, type OpenOrder, type OwnerPeriod, type Rejection, type SalesOrder, type StockLot,
} from './owner-analytics';

// The owner's Analytics screen: the questions a factory owner asks, each answered by one figure, a line in words and,
// where it helps, a small chart and a CSV. Everything comes from routes the app already has; nothing is stored.
// It lives apart from AnalyticsKit.tsx so Home, which needs only the sales summary, does not download it.

export function AnalyticsSkeleton() {
  const { t } = useLanguage();
  return <div className="ak-skeleton" role="status" aria-label={t('Loading analytics', 'تجزیات لوڈ ہو رہے ہیں')}>
    <span>{t('Loading analytics…', 'تجزیات لوڈ ہو رہے ہیں…')}</span>
    <div className="ak-skeleton-kpis" aria-hidden="true">{[0, 1, 2, 3].map(i => <span key={i} />)}</div>
    <div className="ak-skeleton-rows" aria-hidden="true">{[0, 1, 2, 3].map(i => <span key={i} />)}</div>
  </div>;
}

type Sources = {
  confirmed: { rejections: Rejection[] };
  pending: { rejections: Rejection[] };
  escalated: { rejections: Rejection[] };
  stock: { lots: StockLot[]; balances: Balance[]; products: { id: string; name: string }[] };
  sales: { invoices: Invoice[]; buyers: { id: string; name: string }[]; orders: SalesOrder[] };
  dispatch: { dispatches: DispatchRow[]; orders: OpenOrder[] };
  rolls: { rolls: number; metres: number; faults: number; flaggedM: number; factory: boolean };
};
const loaders: { [K in keyof Sources]: () => Promise<Sources[K]> } = {
  confirmed: () => inventoryRequest('/erp/qc/rejections?status=confirmed'),
  pending: () => inventoryRequest('/erp/qc/rejections?status=pending'),
  escalated: () => inventoryRequest('/erp/qc/rejections?status=escalated'),
  stock: () => inventoryRequest('/workspace'),
  sales: () => inventoryRequest('/erp/sales'),
  dispatch: () => inventoryRequest('/erp/dispatch'),
  // Rolls inspected before cutting (this phone's plus those saved to the factory), read as Home reads them.
  rolls: () => import('./scanner/inspection').then(module => module.readRollTally()).then(({ tally, factory }) => ({ ...tally, factory })),
};
const RECEIVABLE_LIST = 500; // /erp/sales lists the newest 500 invoices
const REJECTION_LIST = 100; // /erp/qc/rejections lists 100 per status

const whole = (value: number, digits = 0) => new Intl.NumberFormat('en', { maximumFractionDigits: digits }).format(value);
/** A quantity from milli-units (grams for kg lots), to the gram as every other screen shows it. 25 Dec factory journey:
 * rounded to whole kg from 100 up, 962.5 kg passed read "963 kg passed, 37.5 kg rejected, of 1,000 kg checked". */
const qty = (milli: number, unit = 'kg') => `${whole(Math.round(milli) / 1000, 3)} ${unit}`;
/** Rupees with lakh grouping, with the paisa when there are any, as the invoice and the buyer portal show the same
 * amount (it was rounded to whole rupees: PKR 4,48,370.50 owed read PKR 4,48,371). Other currencies keep their grouping. */
const money = (minor: number, currency: string) => {
  const exact = Math.round(minor);
  return `${currency} ${new Intl.NumberFormat(currency === 'PKR' ? 'en-IN' : 'en', exact % 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 }).format(exact / 100)}`;
};
const percent = (part: number, total: number) => (total > 0 ? Math.round(part / total * 100) : 0);
/** A value inside a sentence keeps its own direction (bidi isolate), so Urdu lines read in order. */
const B = ({ children }: { children: ReactNode }) => <bdi>{children}</bdi>;
// The dispatch screen's own words for each status (DispatchScreens), so the owner reads the same names there and here.
const DISPATCH_WORDS: Record<string, readonly [string, string]> = { pending_approval: ['Waiting for approval', 'منظوری کا انتظار'], approved: ['Ready to load', 'لوڈ کے لیے تیار'], on_hold: ['On hold', 'روکا گیا'], dispatched: ['On the way', 'راستے میں'], delivered: ['Delivered', 'پہنچ گیا'] };
const passTone = (rate: number): Tone => (rate >= 95 ? 'ok' : rate >= 85 ? 'warn' : 'bad');

function usePeriod(): [OwnerPeriod, (period: OwnerPeriod) => void] {
  const key = 'yf-owner-period';
  const [period, setPeriod] = useState<OwnerPeriod>(() => { try { const saved = localStorage.getItem(key); return isOwnerPeriod(saved) ? saved : 'month'; } catch { return 'month'; } });
  return [period, next => { setPeriod(next); try { localStorage.setItem(key, next); } catch { /* remembered for this visit only */ } }];
}

type QuestionProps = {
  id: string; title: string; scope: string; source: { loading: boolean; error: string; ready: boolean }; retry: () => void;
  figure?: ReactNode; figureTone?: Tone; sub?: ReactNode; takeaway: ReactNode; empty?: boolean; csv?: () => void; children?: ReactNode;
};
/** One owner question: the answer as one figure, a plain line under it, then the detail and the CSV. */
function Question({ id, title, scope, source, retry, figure, figureTone, sub, takeaway, empty, csv, children }: QuestionProps) {
  const { t } = useLanguage();
  return <section className={`ak-q${empty ? ' is-empty' : ''}`} id={id} aria-labelledby={`${id}-title`} aria-busy={source.loading && !source.ready}>
    <header className="ak-q-head"><h2 id={`${id}-title`} tabIndex={-1}>{title}</h2><span className="ak-scope">{scope}</span></header>
    {!source.ready && source.loading && <div className="ak-q-loading" role="status"><span className="ui-sr-only">{t('Loading…', 'لوڈ ہو رہا ہے…')}</span><i aria-hidden="true" /><i aria-hidden="true" /></div>}
    {source.error && <p className="live-error ak-q-error" role="alert">{source.ready ? t('Could not refresh this. Showing what was loaded before.', 'یہ تازہ نہیں ہو سکا۔ پہلے لوڈ شدہ دکھایا جا رہا ہے۔') : t('Could not load this.', 'یہ لوڈ نہیں ہو سکا۔')} <button className="live-text-button" onClick={retry}><RotateCw size={16} aria-hidden="true" />{t('Retry', 'دوبارہ کوشش کریں')}</button></p>}
    {source.ready && <>
      {figure !== undefined && <p className={`ak-figure${figureTone ? ` is-${figureTone}` : ''}`}>{figure}</p>}
      {sub && <p className="ak-figure-sub">{sub}</p>}
      <p className="ak-takeaway">{takeaway}</p>
      {children}
      {csv && <button type="button" className="button ak-csv" onClick={csv}><Download size={18} aria-hidden="true" />{t('Download CSV', 'CSV ڈاؤن لوڈ کریں')}<span className="ui-sr-only">{t(', ', '، ')}{title}</span></button>}
    </>}
  </section>;
}

/** Ranked rows with the figure on the right; a short table that reads on a phone. */
function Rows({ rows, label }: { rows: { key: string; name: ReactNode; detail?: ReactNode; figure: ReactNode; tone?: Tone }[]; label: string }) {
  if (!rows.length) return null;
  return <ul className="ak-rows" aria-label={label}>{rows.map(row => <li key={row.key}>
    <span className="ak-rows-name"><span>{row.name}</span>{row.detail && <small>{row.detail}</small>}</span>
    <span className={`ak-rows-figure${row.tone ? ` is-${row.tone}` : ''}`}>{row.figure}</span>
  </li>)}</ul>;
}

/** Reporting-only screen; all actions and ledger rules remain in their existing modules. */
export function AdminAnalytics({ member }: { member: Member }) {
  const { language, t } = useLanguage();
  const [period, setPeriod] = usePeriod();
  const report = useReportingData<AdminReport>(member, 'admin', period);
  const { sources, reload } = useSources<Sources>(member, loaders);
  const d = report.data;
  const now = Date.now();
  const hour = Math.floor(now / 3_600_000);
  const span = ownerWindow(period, now);
  const option = OWNER_PERIODS.find(item => item.value === period)!;
  const periodName = t(option.en, option.ur);
  // A date without its time, in factory time ("1 Dec 2026", "1 دسمبر 2026").
  const day = (time: number) => new Intl.DateTimeFormat(language === 'ur' ? 'ur-PK-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Karachi' }).format(time);
  const stamp = csvDate(now);
  const state = (source: { value: unknown; loading: boolean; error: string }) => ({ loading: source.loading, error: source.error, ready: source.value !== null });
  const refreshAll = () => { report.reload(); reload(); };
  const refreshing = report.loading || Object.values(sources).some(source => source.loading);
  const sentence = (en: ReactNode, ur: ReactNode) => (language === 'ur' ? ur : en);
  const scope = period === 'all' ? t('All time', 'تمام وقت') : `${periodName}${t(', from ', '، از ')}${day(span.from)}`;
  const lotsText = (n: number) => (n === 1 ? t('1 lot', '1 لاٹ') : t(`${n} lots`, `${n} لاٹ`));
  const daysLateText = (n: number) => (n === 1 ? t('1 day late', '1 دن تاخیر') : t(`${n} days late`, `${n} دن تاخیر`));

  // ---- Quality: passed vs rejected (server: settled lots decided in the period), and why (confirmed rejections) ----
  const rejected = useMemo(() => (sources.confirmed.value?.rejections ?? []).filter(row => inWindow(row.decided_at, span)), [sources.confirmed.value, span.from, span.to]);
  const unit = useMemo(() => { const units = new Set(rejected.map(row => row.unit)); return units.size === 1 ? [...units][0] : 'kg'; }, [rejected]);
  const reasons = useMemo(() => rejectionReasons(rejected, t('No reason given', 'کوئی وجہ نہیں لکھی')), [rejected, t]);
  const suppliers = useMemo(() => rejectionsBySupplier(rejected), [rejected]);
  const supplierTotal = suppliers.reduce((sum, row) => sum + row.rejectedMilli, 0);
  const waiting = [...(sources.pending.value?.rejections ?? []), ...(sources.escalated.value?.rejections ?? [])];
  const waitingMilli = waiting.reduce((sum, row) => sum + row.rejected_milli, 0);
  const q = d?.quality;
  const inspected = q ? q.acceptedMilli + q.rejectedMilli : 0;
  // 99.6% passed reads "99%", never "100%" while anything was rejected.
  const pass = q && inspected ? (q.rejectedMilli === 0 ? 100 : Math.min(99, Math.round(q.acceptedMilli / inspected * 100))) : 0;

  // ---- Stock now, and how long it has been here ----
  const aged = useMemo(() => sources.stock.value ? stockAgeing(sources.stock.value.lots, sources.stock.value.balances, sources.stock.value.products, now) : [], [sources.stock.value, hour]);
  const onHand = aged.reduce((sum, lot) => sum + lot.grams, 0);
  const ageGrams = gramsByBucket(aged);
  const over60 = ageGrams.two + ageGrams.old;
  const stageGrams = (stage: string) => aged.reduce((sum, lot) => sum + (lot.stages[stage] ?? 0), 0);
  // Opening stock has no age in TexPilot (owner-analytics.ts OPENING_BUCKET): it is counted on hand, in its own bucket,
  // and left out of "oldest" and "under 60 days", which would be a guess.
  const dated = aged.filter((lot): lot is AgedLot & { days: number } => lot.days !== null);
  const openingGrams = ageGrams.opening;

  // ---- Dispatch in the period, what waits now, and open orders past their date ----
  const dispatches = sources.dispatch.value?.dispatches ?? [];
  const sent = dispatches.filter(row => (row.status === 'dispatched' || row.status === 'delivered') && inWindow(row.dispatched_at, span));
  const sentGrams = sent.reduce((sum, row) => sum + row.grams, 0);
  const sentBuyers = new Set(sent.map(row => row.buyer_name)).size;
  const waitingDispatch = dispatches.filter(row => (WAITING_STATUSES as readonly string[]).includes(row.status));
  const late = useMemo(() => sources.sales.value && sources.dispatch.value ? lateOrders(sources.sales.value.orders, sources.dispatch.value.orders, now) : [], [sources.sales.value, sources.dispatch.value, hour]);
  const dispatchReady = sources.dispatch.value !== null && sources.sales.value !== null;
  const anyDispatch = sent.length > 0 || waitingDispatch.length > 0 || late.length > 0;

  // ---- Money owed by buyers now ----
  const open = useMemo(() => sources.sales.value ? openInvoices(sources.sales.value.invoices, sources.sales.value.buyers, now) : [], [sources.sales.value, hour]);
  const byBuyer = useMemo(() => owedByBuyer(open), [open]);
  const currencies = [...new Set(open.map(row => row.currency))].sort((a, b) => (a === 'PKR' ? -1 : b === 'PKR' ? 1 : a.localeCompare(b)));
  const mainCurrency = currencies[0] ?? d?.currency ?? 'PKR';
  const owedIn = (currency: string) => open.filter(row => row.currency === currency);
  const owedTotal = owedIn(mainCurrency).reduce((sum, row) => sum + row.owedMinor, 0);
  const overdueTotal = owedIn(mainCurrency).filter(row => row.daysLate > 0).reduce((sum, row) => sum + row.owedMinor, 0);
  const topOverdue = byBuyer.find(row => row.currency === mainCurrency && row.overdueMinor > 0);
  const salesInPeriod = d?.sales.totalsByCurrency.find(row => row.currency === mainCurrency) ?? d?.sales.totalsByCurrency[0];

  const rolls = sources.rolls.value;
  const glance: { key: string; label: string; value: string; tone?: Tone; icon: ReactNode; target: string }[] = [
    { key: 'qc', label: t('Passed quality check', 'کوالٹی جانچ میں پاس'), value: inspected ? `${pass}%` : '—', tone: inspected ? passTone(pass) : undefined, icon: <CheckCircle2 size={18} aria-hidden="true" />, target: 'ak-q-quality' },
    { key: 'owed', label: t('Overdue from buyers', 'خریداروں کا واجب الادا'), value: sources.sales.value?.invoices.length ? (overdueTotal ? money(overdueTotal, mainCurrency) : t('None', 'کچھ نہیں')) : '—', tone: sources.sales.value?.invoices.length ? (overdueTotal ? 'bad' : 'ok') : undefined, icon: <Clock size={18} aria-hidden="true" />, target: 'ak-q-money' },
    { key: 'late', label: t('Orders past delivery date', 'تاریخ گزرنے والے آرڈر'), value: dispatchReady && sources.sales.value!.orders.length ? whole(late.length) : '—', tone: dispatchReady && sources.sales.value!.orders.length ? (late.length ? 'warn' : 'ok') : undefined, icon: <Truck size={18} aria-hidden="true" />, target: 'ak-q-dispatch' },
    { key: 'stock', label: t('Stock on hand', 'موجودہ اسٹاک'), value: aged.length ? qty(onHand) : '—', tone: over60 ? 'warn' : undefined, icon: <Package size={18} aria-hidden="true" />, target: 'ak-q-stock' },
  ];
  const jump = (target: string) => {
    const element = document.getElementById(target);
    if (!element) return;
    element.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    element.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  };

  const people = d ? d.users.filter(row => row.actions > 0) : [];
  const idle = d ? d.users.length - people.length : 0;
  const rfqTone: Record<string, Tone> = { draft: 'stone', open: 'warn', closed: 'ink', awarded: 'ok', cancelled: 'bad' };
  const segmentsOf = (counts: Record<string, number>, tones: Record<string, Tone>): Segment[] => Object.entries(counts).map(([status, count]) => ({ key: status, label: <StatusTag status={status} />, value: count, text: String(count), tone: tones[status] ?? 'stone' }));

  return <div className="ak-page ak-owner">
    <div className="ak-toolbar">
      <div className="ak-periods" role="group" aria-label={t('Reporting period', 'رپورٹ کی مدت')}>
        {OWNER_PERIODS.map(item => <button key={item.value} type="button" className="ak-period-button" aria-pressed={period === item.value} onClick={() => setPeriod(item.value)}>{t(item.en, item.ur)}</button>)}
      </div>
      <button className="button ak-refresh" onClick={refreshAll} disabled={refreshing}><RotateCw size={18} aria-hidden="true" />{refreshing ? t('Refreshing…', 'تازہ ہو رہا ہے…') : t('Refresh', 'تازہ کریں')}</button>
    </div>
    <p className="ak-note ak-as-of">{t('Factory time. Updated', 'فیکٹری کا وقت۔ تازہ کیا گیا')} <bdi>{report.savedAt ? factoryDateTime(report.savedAt, language) : '—'}</bdi></p>
    {report.error && d && <p className="live-error" role="alert">{t('Could not refresh the quality and sales figures. Showing saved ones.', 'کوالٹی اور فروخت کے اعداد تازہ نہیں ہو سکے۔ محفوظ اعداد دکھائے جا رہے ہیں۔')} <button className="live-text-button" onClick={report.reload}>{t('Retry', 'دوبارہ کوشش کریں')}</button></p>}

    <ul className="ak-glance" aria-label={t('At a glance', 'ایک نظر میں')}>
      {glance.map(item => <li key={item.key}><button type="button" className={`ak-glance-tile${item.tone ? ` is-${item.tone}` : ''}`} onClick={() => jump(item.target)}>
        <span className="ak-glance-label">{item.icon}{item.label}</span>
        <strong className="ak-glance-value"><bdi>{item.value}</bdi></strong>
      </button></li>)}
    </ul>

    <div className="ak-questions">
      <Question id="ak-q-quality" title={t('How much passed the quality check?', 'کتنا مال کوالٹی جانچ میں پاس ہوا؟')} scope={scope} source={{ loading: report.loading, error: !d ? report.error : '', ready: !!d }} retry={report.reload}
        empty={!inspected}
        figure={inspected ? <><B>{pass}%</B> {t('passed', 'پاس')}</> : undefined} figureTone={inspected ? passTone(pass) : undefined}
        sub={inspected && q ? sentence(<><B>{qty(q.acceptedMilli, unit)}</B> passed, <B>{qty(q.rejectedMilli, unit)}</B> rejected, of <B>{qty(inspected, unit)}</B> checked</>, <><B>{qty(inspected, unit)}</B> میں سے <B>{qty(q.acceptedMilli, unit)}</B> پاس، <B>{qty(q.rejectedMilli, unit)}</B> مسترد</>) : undefined}
        takeaway={!inspected
          ? (period === 'all' ? t('Nothing checked yet. When the inspector checks a delivery and the supervisor decides it, the kg passed and rejected show here, with the reasons.', 'ابھی کچھ نہیں جانچا گیا۔ جب انسپکٹر آمد جانچے اور سپروائزر فیصلہ کرے تو پاس اور مسترد کلو یہاں وجوہات کے ساتھ نظر آئیں گے۔') : t('No delivery was decided in this period. Choose a longer period to see earlier checks.', 'اس مدت میں کسی آمد کا فیصلہ نہیں ہوا۔ پچھلی جانچ دیکھنے کے لیے لمبی مدت منتخب کریں۔'))
          : q!.rejectedMilli === 0 ? t('Everything checked in this period passed.', 'اس مدت میں جانچا گیا سب مال پاس ہوا۔')
            : reasons[0] ? sentence(<>Rejected most often for <B>{reasons[0].reason}</B> (<B>{qty(reasons[0].rejectedMilli, unit)}</B>).</>, <>سب سے زیادہ <B>{reasons[0].reason}</B> کی وجہ سے مسترد (<B>{qty(reasons[0].rejectedMilli, unit)}</B>)۔</>)
              : t('The rejected lots have no reason written down.', 'مسترد لاٹ کی وجہ درج نہیں۔')}
        csv={inspected && q ? () => downloadCsv(`texpilot-quality-${stamp}.csv`, [
          [t('What', 'کیا'), t('Quantity', 'مقدار'), t('Unit', 'اکائی'), t('Lots', 'لاٹ')],
          [t('Passed', 'پاس'), kgOf(q.acceptedMilli), unit, ''], [t('Rejected', 'مسترد'), kgOf(q.rejectedMilli), unit, ''],
          ...reasons.map(row => [`${t('Reason', 'وجہ')}: ${row.reason}`, kgOf(row.rejectedMilli), unit, row.lots]),
        ]) : undefined}>
        {inspected > 0 && q && <StackedBar segments={[
          { key: 'passed', label: <><CheckCircle2 size={16} aria-hidden="true" className="ak-legend-icon is-ok" />{t('Passed', 'پاس')}</>, value: q.acceptedMilli, text: `${qty(q.acceptedMilli, unit)} (${percent(q.acceptedMilli, inspected)}%)`, tone: 'ok' },
          { key: 'rejected', label: <><XCircle size={16} aria-hidden="true" className="ak-legend-icon is-bad" />{t('Rejected', 'مسترد')}</>, value: q.rejectedMilli, text: `${qty(q.rejectedMilli, unit)} (${percent(q.rejectedMilli, inspected)}%)`, tone: 'bad' },
        ]} />}
        {reasons.length > 0 && <>
          <h3 className="ak-group-title">{t('Why lots were rejected', 'لاٹ کیوں مسترد ہوئے')}</h3>
          <BarList rows={reasons.slice(0, 5).map(row => ({ key: row.reason, label: row.reason, sub: lotsText(row.lots), value: row.rejectedMilli, text: qty(row.rejectedMilli, unit) }))} />
          {reasons.reduce((sum, row) => sum + row.lots, 0) > rejected.length && <p className="ak-note">{t('A lot with two problems counts under both.', 'دو خرابیوں والا لاٹ دونوں میں گنا گیا ہے۔')}</p>}
        </>}
        {waiting.length > 0 && <p className="ak-flag"><Clock size={18} aria-hidden="true" /><span>{sentence(<><B>{waiting.length}</B> {waiting.length === 1 ? 'rejection waits' : 'rejections wait'} for a decision (<B>{qty(waitingMilli, unit)}</B>), not counted above.</>, <><B>{waiting.length}</B> مسترد فیصلے کے منتظر ہیں (<B>{qty(waitingMilli, unit)}</B>)، اوپر شامل نہیں۔</>)}</span></p>}
      </Question>

      <Question id="ak-q-suppliers" title={t('Which suppliers cause the most rejections?', 'کون سے سپلائر سب سے زیادہ مسترد مال بھیجتے ہیں؟')} scope={scope} source={state(sources.confirmed)} retry={reload}
        empty={!suppliers.length}
        figure={suppliers[0] ? <B>{suppliers[0].supplier}</B> : undefined}
        sub={suppliers[0] ? sentence(<><B>{qty(suppliers[0].rejectedMilli, unit)}</B> rejected in <B>{lotsText(suppliers[0].lots)}</B></>, <><B>{lotsText(suppliers[0].lots)}</B> میں <B>{qty(suppliers[0].rejectedMilli, unit)}</B> مسترد</>) : undefined}
        takeaway={!suppliers.length
          ? t('No supplier had a lot rejected in this period. Rejections the supervisor confirms are counted here by supplier.', 'اس مدت میں کسی سپلائر کا لاٹ مسترد نہیں ہوا۔ سپروائزر کے تصدیق شدہ مسترد یہاں سپلائر کے حساب سے گنے جاتے ہیں۔')
          : suppliers.length === 1 ? sentence(<>All rejected material came from <B>{suppliers[0].supplier}</B>.</>, <>تمام مسترد مال <B>{suppliers[0].supplier}</B> سے آیا۔</>)
            : sentence(<><B>{suppliers[0].supplier}</B> caused <B>{percent(suppliers[0].rejectedMilli, supplierTotal)}%</B> of the rejected kg. Talk to them first.</>, <>مسترد مال کا <B>{percent(suppliers[0].rejectedMilli, supplierTotal)}%</B> <B>{suppliers[0].supplier}</B> سے آیا۔ پہلے ان سے بات کریں۔</>)}
        csv={suppliers.length ? () => downloadCsv(`texpilot-supplier-rejections-${stamp}.csv`, [
          [t('Supplier', 'سپلائر'), t('Rejected', 'مسترد'), t('Unit', 'اکائی'), t('Lots', 'لاٹ'), t('Reasons', 'وجوہات')],
          ...suppliers.map(row => [row.supplier, kgOf(row.rejectedMilli), unit, row.lots, row.reasons.join('; ')]),
        ]) : undefined}>
        {suppliers.length > 0 && <BarList rows={suppliers.slice(0, 6).map(row => ({ key: row.supplier, label: row.supplier, sub: joinParts([lotsText(row.lots), ...row.reasons], language), value: row.rejectedMilli, text: qty(row.rejectedMilli, unit) }))} />}
        {(sources.confirmed.value?.rejections.length ?? 0) >= REJECTION_LIST && <p className="ak-note">{t('Counted from the first 100 confirmed rejections.', 'پہلے 100 تصدیق شدہ مسترد سے گنا گیا۔')}</p>}
      </Question>

      <Question id="ak-q-stock" title={t('How much stock is on hand, and how old is it?', 'کتنا اسٹاک موجود ہے، اور کتنا پرانا ہے؟')} scope={t('Now', 'ابھی')} source={state(sources.stock)} retry={reload}
        empty={!aged.length}
        figure={aged.length ? <B>{qty(onHand)}</B> : undefined}
        sub={aged.length ? ([['raw', t('Raw', 'خام')], ['wip', t('In production', 'زیرِ تیاری')], ['cops', t('Cops', 'کاپس')], ['finished', t('Finished', 'تیار')]] as const).filter(([stage]) => stageGrams(stage)).map(([stage, name]) => <span key={stage} className="ak-part">{name} <B>{qty(stageGrams(stage))}</B></span>).reduce<ReactNode[]>((list, part, index) => index ? [...list, <span key={`s${index}`} aria-hidden="true" className="ak-dot"> · </span>, part] : [part], []) : undefined}
        takeaway={!aged.length ? t('No stock yet. Batches you receive show here with how long they have been in the factory.', 'ابھی کوئی اسٹاک نہیں۔ موصول ہونے والے بیچ یہاں اس کے ساتھ نظر آئیں گے کہ وہ کتنے دن سے فیکٹری میں ہیں۔')
          : !dated.length ? t('All stock on hand is opening stock. It was in the store before TexPilot, so its age is not known.', 'موجودہ سارا اسٹاک شروع کا اسٹاک ہے۔ یہ ٹیکس پائلٹ سے پہلے اسٹور میں تھا، اس لیے اس کی عمر معلوم نہیں۔')
          : <>{over60 ? sentence(<><B>{qty(over60)}</B> has been here over 60 days. Use or sell it first.</>, <><B>{qty(over60)}</B> مال 60 دن سے زیادہ پرانا ہے۔ اسے پہلے استعمال کریں یا بیچیں۔</>)
            : openingGrams ? sentence(<>All stock received in TexPilot is under 60 days old. Oldest: <B>{dated[0].batch}</B>, <B>{dated[0].days === 1 ? '1 day' : `${dated[0].days} days`}</B>.</>, <>ٹیکس پائلٹ میں موصول سارا اسٹاک 60 دن سے کم پرانا ہے۔ سب سے پرانا: <B>{dated[0].batch}</B>، <B>{dated[0].days}</B> دن۔</>)
            : sentence(<>All stock is under 60 days old. Oldest: <B>{dated[0].batch}</B>, <B>{dated[0].days === 1 ? '1 day' : `${dated[0].days} days`}</B>.</>, <>سارا اسٹاک 60 دن سے کم پرانا ہے۔ سب سے پرانا: <B>{dated[0].batch}</B>، <B>{dated[0].days}</B> دن۔</>)}
            {openingGrams > 0 && <> {sentence(<><B>{qty(openingGrams)}</B> is opening stock, age unknown.</>, <><B>{qty(openingGrams)}</B> شروع کا اسٹاک ہے، عمر معلوم نہیں۔</>)}</>}</>}
        csv={aged.length ? () => downloadCsv(`texpilot-stock-age-${stamp}.csv`, [
          [t('Batch', 'بیچ'), t('Material', 'مواد'), t('Days in stock', 'اسٹاک میں دن'), t('On hand kg', 'موجود کلو'), t('Raw kg', 'خام کلو'), t('In production kg', 'زیرِ تیاری کلو'), t('Finished kg', 'تیار کلو')],
          ...aged.map(lot => [lot.batch, lot.product, lot.days ?? t('Not known (opening stock)', 'معلوم نہیں (شروع کا اسٹاک)'), kgOf(lot.grams), kgOf(lot.stages.raw ?? 0), kgOf((lot.stages.wip ?? 0) + (lot.stages.cops ?? 0)), kgOf(lot.stages.finished ?? 0)]),
        ]) : undefined}>
        {aged.length > 0 && <StackedBar segments={[...AGE_BUCKETS.map((bucket, index) => ({ key: bucket.key, label: t(bucket.en, bucket.ur), value: ageGrams[bucket.key], text: qty(ageGrams[bucket.key]), tone: (['pale', 'stone', 'warn', 'bad'] as Tone[])[index] })),
          ...(openingGrams ? [{ key: OPENING_BUCKET.key, label: t(OPENING_BUCKET.en, OPENING_BUCKET.ur), value: openingGrams, text: qty(openingGrams), tone: 'kraft' as Tone }] : [])]} />}
        {dated.length > 0 && <>
          <h3 className="ak-group-title">{t('Oldest batches', 'سب سے پرانے بیچ')}</h3>
          <Rows label={t('Oldest batches', 'سب سے پرانے بیچ')} rows={dated.slice(0, 3).map(lot => ({ key: lot.id, name: <B>{lot.batch}</B>, detail: <><B>{lot.product}</B>{t(', ', '، ')}{lot.days === 1 ? t('1 day', '1 دن') : t(`${lot.days} days`, `${lot.days} دن`)}</>, figure: <B>{qty(lot.grams)}</B>, tone: lot.days >= 60 ? 'warn' : undefined }))} />
        </>}
      </Question>

      <Question id="ak-q-dispatch" title={t('What went out, and what is late?', 'کیا روانہ ہوا، اور کیا دیر سے ہے؟')} scope={scope} source={{ loading: sources.dispatch.loading || sources.sales.loading, error: sources.dispatch.error || sources.sales.error, ready: dispatchReady }} retry={reload}
        empty={!anyDispatch}
        figure={anyDispatch ? <><B>{qty(sentGrams)}</B> {t('dispatched', 'روانہ')}</> : undefined}
        sub={sent.length ? sentence(<>in <B>{sent.length}</B> {sent.length === 1 ? 'load' : 'loads'} to <B>{sentBuyers}</B> {sentBuyers === 1 ? 'buyer' : 'buyers'}</>, <><B>{sent.length}</B> کھیپ میں <B>{sentBuyers}</B> خریداروں کو</>) : undefined}
        takeaway={!anyDispatch
          ? t('Nothing dispatched yet. Loads that leave the gate, loads waiting and orders past their delivery date show here.', 'ابھی کچھ روانہ نہیں ہوا۔ گیٹ سے نکلنے والا مال، انتظار میں مال اور تاریخ گزرنے والے آرڈر یہاں نظر آئیں گے۔')
          : late.length ? sentence(<><B>{late.length}</B> {late.length === 1 ? 'order is' : 'orders are'} past the delivery date. Most late: <B>{late[0].buyer}</B>, <B>{daysLateText(late[0].daysLate)}</B>.</>, <><B>{late.length}</B> آرڈر کی ترسیل کی تاریخ گزر گئی۔ سب سے زیادہ دیر: <B>{late[0].buyer}</B>، <B>{daysLateText(late[0].daysLate)}</B>۔</>)
            : t('No order is past its delivery date.', 'کسی آرڈر کی ترسیل کی تاریخ نہیں گزری۔')}
        csv={anyDispatch ? () => downloadCsv(`texpilot-dispatch-${stamp}.csv`, [
          [t('Kind', 'قسم'), t('Order', 'آرڈر'), t('Buyer', 'خریدار'), t('Status', 'حالت'), t('Kg', 'کلو'), t('Date', 'تاریخ'), t('Days late', 'دن تاخیر')],
          ...sent.map(row => [t('Dispatched', 'روانہ'), row.order_reference, row.buyer_name, t(...(DISPATCH_WORDS[row.status] ?? [row.status, row.status])), kgOf(row.grams), csvDate(row.dispatched_at), '']),
          ...waitingDispatch.map(row => [t('Waiting', 'منتظر'), row.order_reference, row.buyer_name, t(...(DISPATCH_WORDS[row.status] ?? [row.status, row.status])), kgOf(row.grams), csvDate(row.created_at), '']),
          ...late.map(row => [t('Late order', 'تاخیر والا آرڈر'), row.reference, row.buyer, t('Past delivery date', 'ترسیل کی تاریخ گزر گئی'), kgOf(row.leftMilli), csvDate(row.wantedBy), row.daysLate]),
        ]) : undefined}>
        {waitingDispatch.length > 0 && <>
          <h3 className="ak-group-title">{t('Waiting to go out now', 'ابھی روانگی کے منتظر')}</h3>
          <StackedBar segments={([['pending_approval', 'warn'], ['approved', 'stone'], ['on_hold', 'bad']] as const).map(([status, tone]) => {
            const rows = waitingDispatch.filter(row => row.status === status), grams = rows.reduce((sum, row) => sum + row.grams, 0);
            return { key: status, label: <>{t(...DISPATCH_WORDS[status])} <small className="ak-count">{rows.length === 1 ? t('1 load', '1 کھیپ') : t(`${rows.length} loads`, `${rows.length} کھیپ`)}</small></>, value: grams, text: qty(grams), tone };
          })} />
        </>}
        {late.length > 0 && <>
          <h3 className="ak-group-title">{t('Past the delivery date', 'ترسیل کی تاریخ گزر گئی')}</h3>
          <Rows label={t('Orders past the delivery date', 'تاریخ گزرنے والے آرڈر')} rows={late.slice(0, 5).map(row => ({ key: row.id, name: <B>{row.buyer}</B>, detail: <><B>{row.reference}</B>{t(', wanted by ', '، مطلوب تاریخ ')}<B>{day(row.wantedBy)}</B></>, figure: <><B>{qty(row.leftMilli, row.unit)}</B><small>{daysLateText(row.daysLate)}</small></>, tone: 'warn' }))} />
        </>}
      </Question>

      <Question id="ak-q-money" title={t('How much do buyers owe, and what is overdue?', 'خریداروں پر کتنا بقایا ہے، اور کتنا واجب الادا ہے؟')} scope={t('Now', 'ابھی')} source={state(sources.sales)} retry={reload}
        empty={!open.length}
        figure={open.length ? <B>{money(owedTotal, mainCurrency)}</B> : undefined}
        sub={open.length ? (overdueTotal ? <span className="ak-bad-text">{sentence(<><B>{money(overdueTotal, mainCurrency)}</B> overdue</>, <><B>{money(overdueTotal, mainCurrency)}</B> واجب الادا</>)}</span> : t('Nothing overdue', 'کچھ واجب الادا نہیں')) : undefined}
        takeaway={!open.length
          ? (sources.sales.value?.invoices.length ? t('Every invoice is paid. Money owed and overdue shows here.', 'ہر انوائس ادا ہو چکی۔ بقایا اور واجب الادا رقم یہاں نظر آئے گی۔') : t('No invoices yet. After the first invoice, what each buyer owes and what is overdue shows here.', 'ابھی کوئی انوائس نہیں۔ پہلی انوائس کے بعد ہر خریدار کا بقایا اور واجب الادا یہاں نظر آئے گا۔'))
          : topOverdue ? sentence(<><B>{topOverdue.buyer}</B> owes the most overdue: <B>{money(topOverdue.overdueMinor, topOverdue.currency)}</B>, <B>{daysLateText(topOverdue.oldestDaysLate)}</B>. Call them first.</>, <>سب سے زیادہ واجب الادا <B>{topOverdue.buyer}</B> پر ہے: <B>{money(topOverdue.overdueMinor, topOverdue.currency)}</B>، <B>{daysLateText(topOverdue.oldestDaysLate)}</B>۔ پہلے انہیں فون کریں۔</>)
            : t('No invoice is past its due date.', 'کسی انوائس کی آخری تاریخ نہیں گزری۔')}
        csv={open.length ? () => downloadCsv(`texpilot-owed-by-buyers-${stamp}.csv`, [
          [t('Buyer', 'خریدار'), t('Invoice', 'انوائس'), t('Currency', 'کرنسی'), t('Issued', 'جاری'), t('Due', 'آخری تاریخ'), t('Owed', 'بقایا'), t('Days late', 'دن تاخیر')],
          ...open.map(row => [row.buyer, row.number, row.currency, csvDate(row.issuedAt), csvDate(row.dueAt), rupeesOf(row.owedMinor), row.daysLate]),
        ]) : undefined}>
        {open.length > 0 && <StackedBar segments={OWED_BUCKETS.map((bucket, index) => {
          const value = owedIn(mainCurrency).filter(row => row.bucket === bucket.key).reduce((sum, row) => sum + row.owedMinor, 0);
          return { key: bucket.key, label: t(bucket.en, bucket.ur), value, text: money(value, mainCurrency), tone: (['pale', 'warn', 'bad'] as Tone[])[index] };
        })} />}
        {byBuyer.length > 0 && <>
          <h3 className="ak-group-title">{t('By buyer', 'خریدار کے لحاظ سے')}</h3>
          <BarList rows={byBuyer.slice(0, 6).map(row => ({ key: `${row.buyer}-${row.currency}`, label: row.buyer, group: currencies.length > 1 ? row.currency : undefined,
            sub: row.overdueMinor ? joinParts([`${t('Overdue', 'واجب الادا')} ${isolateIn(money(row.overdueMinor, row.currency), language)}`, daysLateText(row.oldestDaysLate)], language) : t('Not due yet', 'ابھی واجب نہیں'),
            value: row.owedMinor, text: money(row.owedMinor, row.currency) }))} />
        </>}
        {salesInPeriod && salesInPeriod.invoiceCount > 0 && <p className="ak-note">{sentence(<>{periodName}: invoiced <B>{money(salesInPeriod.invoicedMinor, salesInPeriod.currency)}</B>, collected <B>{money(salesInPeriod.collectedMinor, salesInPeriod.currency)}</B>.</>, <>{periodName}: انوائس <B>{money(salesInPeriod.invoicedMinor, salesInPeriod.currency)}</B>، وصول <B>{money(salesInPeriod.collectedMinor, salesInPeriod.currency)}</B>۔</>)}</p>}
        {(sources.sales.value?.invoices.length ?? 0) >= RECEIVABLE_LIST && <p className="ak-note">{t('Counted from the newest 500 invoices.', 'تازہ ترین 500 انوائسز سے گنا گیا۔')}</p>}
      </Question>

      <Question id="ak-q-rolls" title={t('What faults were caught before cutting?', 'کٹائی سے پہلے کون سی خرابیاں پکڑی گئیں؟')} scope={rolls && !rolls.factory ? t('All time, this phone', 'تمام وقت، یہ فون') : t('All time', 'تمام وقت')} source={state(sources.rolls)} retry={reload}
        empty={!rolls?.rolls}
        figure={rolls?.rolls ? <><B>{whole(rolls.faults)}</B> {rolls.faults === 1 ? t('fault caught', 'خرابی پکڑی گئی') : t('faults caught', 'خرابیاں پکڑی گئیں')}</> : undefined}
        sub={rolls?.rolls ? sentence(<>on <B>{whole(rolls.rolls)}</B> {rolls.rolls === 1 ? 'roll' : 'rolls'}, <B>{whole(rolls.metres)} m</B> checked</>, <><B>{whole(rolls.rolls)}</B> رول، <B>{whole(rolls.metres)} m</B> جانچا گیا</>) : undefined}
        takeaway={!rolls?.rolls ? <>{t('No rolls inspected yet. Faults found on a roll before cutting add up here.', 'ابھی کوئی رول نہیں جانچا گیا۔ کٹائی سے پہلے رول پر ملنے والی خرابیاں یہاں جمع ہوں گی۔')} <a className="ak-link" href="/scan#rolls/new">{t('Inspect a roll', 'رول جانچیں')}</a></>
          : rolls.flaggedM ? sentence(<><B>{whole(rolls.flaggedM, 1)} m</B> of cloth to cut around before it reaches the cutting table.</>, <>کٹائی کی میز تک پہنچنے سے پہلے <B>{whole(rolls.flaggedM, 1)} m</B> کپڑا الگ کرنا ہے۔</>)
            : t('No faults confirmed on the rolls checked.', 'جانچے گئے رولز پر کوئی خرابی تصدیق نہیں ہوئی۔')}
        csv={rolls?.rolls ? () => downloadCsv(`texpilot-rolls-${stamp}.csv`, [
          [t('Rolls', 'رول'), t('Metres checked', 'جانچے گئے میٹر'), t('Faults', 'خرابیاں'), t('Metres to cut out', 'کاٹنے والے میٹر')],
          [rolls.rolls, Math.round(rolls.metres * 10) / 10, rolls.faults, Math.round(rolls.flaggedM * 10) / 10],
        ]) : undefined} />
    </div>

    {d && <details className="ak-more">
      <summary>{t('More figures: buying, claims and team', 'مزید اعداد: خریداری، دعوے اور ٹیم')}</summary>
      <div className="ak-grid">
        <AnalyticsSection className="ak-money" title={t('Buying', 'خریداری')} note={periodName}>
          <h3 className="ak-group-title">{t('Purchase value', 'خریداری کی رقم')}</h3>
          <BarList rows={d.purchasing.totalsByCurrency.map(row => ({ key: row.currency, label: t(`${d.purchasing.orders} purchase orders`, `${d.purchasing.orders} خریداری آرڈر`), value: row.poTotalMinor, text: money(row.poTotalMinor, row.currency), group: row.currency }))} empty={t('No purchase orders in this period.', 'اس مدت میں کوئی خریداری آرڈر نہیں۔')} />
          <h3 className="ak-group-title">{t('Price requests by status', 'حالت کے لحاظ سے قیمت کی درخواستیں')}</h3>
          <StackedBar segments={segmentsOf(d.purchasing.rfqs, rfqTone)} empty={t('No price requests in this period.', 'اس مدت میں قیمت کی کوئی درخواست نہیں۔')} />
          <h3 className="ak-group-title">{t('Claims decided', 'طے شدہ دعوے')}</h3>
          <BarList rows={d.quality.totalsByCurrency.map(row => ({ key: row.currency, label: t('Claims decided', 'طے شدہ دعوے'), value: row.claimMinor, text: money(row.claimMinor, row.currency), group: row.currency }))} empty={t('No claims decided in this period.', 'اس مدت میں کوئی دعویٰ طے نہیں ہوا۔')} />
        </AnalyticsSection>
        <AnalyticsSection className="ak-people" title={t('Team', 'ٹیم')} note={`${periodName}. ${t('Recorded actions by each team member.', 'ہر ٹیم ممبر کے ریکارڈ شدہ اعمال۔')}`}>
          <BarList rows={people.map((row, index) => ({ key: `${row.name}-${index}`, label: row.name, sub: roleLabel[row.role as Role] ? t(...roleLabel[row.role as Role]) : row.role, value: row.actions, text: String(row.actions) }))} empty={t('No staff actions in this period.', 'اس مدت میں عملے کا کوئی عمل درج نہیں۔')} />
          {people.length > 0 && idle > 0 && <p className="ak-note">{idle === 1 ? t('1 other person recorded no actions.', 'ایک اور شخص کا کوئی عمل درج نہیں۔') : t(`${idle} other people recorded no actions.`, `${idle} دیگر افراد کا کوئی عمل درج نہیں۔`)}</p>}
        </AnalyticsSection>
      </div>
    </details>}
  </div>;
}
