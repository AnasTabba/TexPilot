import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLanguage } from './shared/i18n';
import { inventoryRequest, InventoryError, roleLabel, type Member, type Role } from './inventory-client';
import { kg, money, StatusTag } from './PortalCommon';
import { RangeSelect, RANGES, reportingWindow, useRange, type Range } from './RangeSelect';
import './analytics.css';
import './sales-ui.css';

export type Kpi = { label: string; value: string | null; period?: string };
export type BarRow = { key: string; label: string; sub?: string; value: number; text: string; group?: string };
export type Tone = 'ok' | 'warn' | 'bad' | 'kraft' | 'ink' | 'stone';
export type Segment = { key: string; label: ReactNode; value: number; text: string; tone: Tone };

/** Money never converts between currencies, so headline figures read one currency: the first one alphabetically. */
export function firstCurrency(...lists: (readonly { currency?: string | null }[] | undefined)[]): string | undefined {
  return lists.flatMap(list => list ?? []).map(row => row.currency).filter((code): code is string => !!code).sort()[0];
}

function EmptyLine({ text }: { text?: string }) {
  const { t } = useLanguage();
  return <p className="ak-empty">{text ?? t('No data for this period.', 'اس مدت کا کوئی ڈیٹا نہیں۔')}</p>;
}

export function AnalyticsSection({ title, note, className, children }: { title: string; note?: string; className?: string; children: ReactNode }) {
  return <section className={className ? `ak-section ${className}` : 'ak-section'}>
    <h2>{title}</h2>
    {note && <p className="ak-note">{note}</p>}
    {children}
  </section>;
}

/** Headline figures on one sheet line, separated by hairlines rather than boxed cards. */
export function KpiStrip({ items }: { items: Kpi[] }) {
  const { t } = useLanguage();
  if (!items.length) return <EmptyLine />;
  return <dl className="ak-kpis">{items.map(item => <div className="ak-kpi" key={item.label}><dt>{item.label}{item.period && <span className="ak-period">{item.period}</span>}</dt><dd aria-label={item.value === null ? t('Unavailable', 'دستیاب نہیں') : undefined}>{item.value ?? '—'}</dd></div>)}</dl>;
}

/** Ranked rows. Bars scale within a group (one currency), so amounts in different currencies never share a scale. */
export function BarList({ rows, empty }: { rows: BarRow[]; empty?: string }) {
  if (!rows.length) return <EmptyLine text={empty} />;
  const groups = [...new Set(rows.map(row => row.group ?? ''))];
  const max = new Map<string, number>();
  for (const row of rows) max.set(row.group ?? '', Math.max(max.get(row.group ?? '') ?? 0, row.value));
  return <div className="ak-bars">{groups.map(group => <div className="ak-group" key={group || 'all'}>
    {group && <h3 className="ak-group-title">{group}</h3>}
    <ol className="ak-bar-list">{rows.filter(row => (row.group ?? '') === group).map(row => {
      const top = max.get(group) ?? 0;
      const ratio = top > 0 ? Math.max(0, row.value) / top : 0;
      return <li className="ak-bar-row" key={row.key}>
        <div className="ak-bar-label"><span>{row.label}</span>{row.sub && <small>{row.sub}</small>}</div>
        <span className="ak-bar-value">{row.text}</span>
        <span className="ak-bar-track" aria-hidden="true"><span className="ak-bar-fill" style={{ width: `${ratio * 100}%` }} /></span>
      </li>;
    })}</ol>
  </div>)}</div>;
}

/** One segmented bar for a set of counts or weights, with a legend beneath that carries the real figures. */
export function StackedBar({ segments, empty, showZero = false }: { segments: Segment[]; empty?: string; showZero?: boolean }) {
  const total = segments.reduce((sum, segment) => sum + Math.max(0, segment.value), 0);
  if (!total && !showZero) return <EmptyLine text={empty} />;
  return <div className="ak-stack">
    <div className="ak-stack-bar" aria-hidden="true">{segments.filter(segment => segment.value > 0).map(segment => <span key={segment.key} className={`ak-seg is-${segment.tone}`} style={{ flexGrow: segment.value }} />)}</div>
    <dl className="ak-legend">{segments.map(segment => <div key={segment.key}>
      <dt><span className={`ak-swatch is-${segment.tone}`} aria-hidden="true" />{segment.label}</dt>
      <dd>{segment.text}</dd>
    </div>)}</dl>
  </div>;
}

export type ReportingPeriod = { from: number; to: number; allTime: boolean; timeZone: string };
export type InvoiceMetric = { currency: string; invoiceCount: number; invoicedMinor: number; collectedMinor: number; outstandingMinor: number; overdueMinor: number };
export type ReportingSummary = { period: ReportingPeriod; currency: string; byCurrency: InvoiceMetric[] };
type MoneyRow = { currency: string; totalMinor: number };
type AdminReport = {
  period: ReportingPeriod; currency: string;
  sales: { totalsByCurrency: InvoiceMetric[]; byBuyer: (MoneyRow & { buyer: string })[] };
  payments: { byCurrency: { currency: string; outstandingMinor: number; overdueMinor: number }[] };
  purchasing: { orders: number; rfqs: Record<string, number>; totalsByCurrency: { currency: string; poTotalMinor: number }[] };
  quality: { claims: Record<string, number>; totalsByCurrency: { currency: string; claimMinor: number }[] };
  inventory: { rawGrams: number; copsGrams: number; wipGrams: number; finishedGrams: number; adjustments: number; adjustedGrams: number };
  dispatch: Record<string, number>;
  users: { name: string; role: string; actions: number }[];
};
type CachedReport<T> = { savedAt: number; value: T };

/** Sign-out clears every cached reporting response, so figures do not stay in this tab's storage. */
export function clearReportingCache() {
  try {
    for (const key of Object.keys(sessionStorage)) if (key.startsWith('yf-report-v1:')) sessionStorage.removeItem(key);
  } catch { /* Storage is optional. */ }
}

/** Cache only this signed-in person's reporting response and selected range. Storage is optional. */
function useReportingData<T extends { period: ReportingPeriod }>(member: Member, resource: 'admin' | 'summary', range: Range) {
  const cacheKey = `yf-report-v1:${member.user_id}:${member.role}:${resource}:${range}`;
  const readCache = (): CachedReport<T> | null => {
    try {
      const entry = JSON.parse(sessionStorage.getItem(cacheKey) ?? 'null');
      return entry && Number.isFinite(entry.savedAt) && Number.isFinite(entry.value?.period?.to)
        && Array.isArray(resource === 'admin' ? entry.value.sales?.totalsByCurrency : entry.value.byCurrency) ? entry : null;
    } catch { return null; }
  };
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ key: string; report: CachedReport<T> | null; loading: boolean; error: string }>(() => ({ key: cacheKey, report: readCache(), loading: true, error: '' }));
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setState(previous => ({ key: cacheKey, report: previous.key === cacheKey ? previous.report : readCache(), loading: true, error: '' }));
    const { from, to } = reportingWindow(range, Date.now());
    inventoryRequest<T>(`/erp/analytics/${resource}?from=${from}&to=${to}`, undefined, controller.signal).then(value => {
      if (!active) return;
      const report = { savedAt: Date.now(), value };
      try { sessionStorage.setItem(cacheKey, JSON.stringify(report)); } catch { /* Quota/private mode: live values still work. */ }
      setState({ key: cacheKey, report, loading: false, error: '' });
    }).catch(error => {
      if (!active) return;
      const denied = error instanceof InventoryError && [401, 403].includes(error.status);
      if (denied) { try { sessionStorage.removeItem(cacheKey); } catch { /* Optional cache. */ } }
      setState(previous => ({ key: cacheKey, report: denied ? null : previous.report, loading: false, error: error instanceof Error ? error.message : '' }));
    });
    return () => { active = false; controller.abort(); };
    // The identity/range/resource are represented in the cache key. Refresh never changes the selected range.
  }, [cacheKey, revision]);
  const current = state.key === cacheKey ? state : { report: null, loading: true, error: '' };
  return { data: current.report?.value ?? null, savedAt: current.report?.savedAt ?? null, loading: current.loading, error: current.error, reload: () => setRevision(value => value + 1) };
}

/** Home can consume exactly the same invoice aggregate as Analytics, with the same optional range. */
export function useReportingSummary(member: Member, range: Range = 'all') {
  return useReportingData<ReportingSummary>(member, 'summary', range);
}

export function ReportingPeriodLabel({ period }: { period: ReportingPeriod }) {
  const { language, t } = useLanguage();
  const format = new Intl.DateTimeFormat(language === 'ur' ? 'ur-PK' : 'en-GB', { timeZone: 'Asia/Karachi', dateStyle: 'medium', timeStyle: 'short' });
  return <span className="ak-period">{period.allTime ? t('All time', 'تمام وقت') : format.format(period.from)} · {t('through', 'تک')} <bdi>{format.format(period.to)}</bdi> · {t('Factory time', 'فیکٹری کا وقت')}</span>;
}

export function AnalyticsSkeleton() {
  const { t } = useLanguage();
  return <div className="ak-skeleton" role="status" aria-label={t('Loading analytics', 'تجزیات لوڈ ہو رہے ہیں')}>
    <span>{t('Loading analytics…', 'تجزیات لوڈ ہو رہے ہیں…')}</span>
    <div className="ak-skeleton-kpis" aria-hidden="true">{[0, 1, 2, 3].map(i => <span key={i} />)}</div>
    <div className="ak-skeleton-rows" aria-hidden="true">{[0, 1, 2, 3].map(i => <span key={i} />)}</div>
  </div>;
}

/** Reporting-only screen; all actions and ledger rules remain in their existing modules. */
export function AdminAnalytics({ member }: { member: Member }) {
  const { language, t } = useLanguage();
  const [range, setRange] = useRange('yf-range-analytics', 'all');
  const report = useReportingData<AdminReport>(member, 'admin', range);
  const d = report.data;
  const rangeName = RANGES.find(item => item.value === range)!;
  const periodName = t(rangeName.en, rangeName.ur);
  const currentStock = t('Current stock', 'موجودہ اسٹاک');
  const refreshTime = report.savedAt === null ? '' : new Intl.DateTimeFormat(language === 'ur' ? 'ur-PK' : 'en-GB', { timeZone: 'Asia/Karachi', dateStyle: 'medium', timeStyle: 'short' }).format(report.savedAt);
  const kpis = useMemo<Kpi[]>(() => {
    if (!d) return [];
    // A successful empty result is a real zero in the factory currency. Mixed money stays separate.
    const totals = d.sales.totalsByCurrency.length ? d.sales.totalsByCurrency : [{ currency: d.currency, invoicedMinor: 0, collectedMinor: 0, outstandingMinor: 0, overdueMinor: 0, invoiceCount: 0 }];
    return totals.flatMap(row => [
      { label: `${t('Invoiced', 'انوائس کی گئی')} · ${row.currency}`, value: money(row.invoicedMinor, row.currency), period: periodName },
      { label: `${t('Collected', 'وصول شدہ')} · ${row.currency}`, value: money(row.collectedMinor, row.currency), period: periodName },
      { label: `${t('Outstanding', 'بقایا')} · ${row.currency}`, value: money(row.outstandingMinor, row.currency), period: periodName },
      { label: `${t('Overdue', 'مدت گزر گئی')} · ${row.currency}`, value: money(row.overdueMinor, row.currency), period: periodName },
    ]);
  }, [d, t, periodName]);
  const rfqTone: Record<string, Tone> = { draft: 'stone', open: 'warn', closed: 'ink', awarded: 'ok', cancelled: 'bad' };
  const dispatchTone: Record<string, Tone> = { pending_approval: 'warn', approved: 'kraft', on_hold: 'bad', dispatched: 'ink', delivered: 'ok' };
  const segmentsOf = (counts: Record<string, number>, tones: Record<string, Tone>): Segment[] => Object.entries(counts).map(([status, count]) => ({ key: status, label: <StatusTag status={status} />, value: count, text: String(count), tone: tones[status] ?? 'stone' }));
  const stock: Segment[] = d ? [
    { key: 'raw', label: t('Raw material', 'خام مال'), value: d.inventory.rawGrams, text: kg(d.inventory.rawGrams), tone: 'kraft' },
    { key: 'cops', label: t('Cops', 'کاپس'), value: d.inventory.copsGrams, text: kg(d.inventory.copsGrams), tone: 'stone' },
    { key: 'wip', label: t('Work in progress', 'زیرِ تیاری'), value: d.inventory.wipGrams, text: kg(d.inventory.wipGrams), tone: 'stone' },
    { key: 'finished', label: t('Finished stock', 'تیار مال'), value: d.inventory.finishedGrams, text: kg(d.inventory.finishedGrams), tone: 'ink' },
  ] : [];
  const claims: Segment[] = d ? ([['return', 'Return', 'واپسی', 'bad'], ['replacement', 'Replacement', 'تبدیلی', 'warn'], ['claim', 'Claim', 'دعویٰ', 'kraft']] as const).map(([key, en, ur, tone]) => ({ key, label: t(en, ur), value: d.quality.claims[key] ?? 0, text: String(d.quality.claims[key] ?? 0), tone })) : [];
  return <div className="ak-page">
    <div className="ak-toolbar">
      <label>{t('Reporting period', 'رپورٹ کی مدت')} <RangeSelect value={range} onChange={setRange} label={t('Analytics reporting period', 'تجزیات کی مدت')} /></label>
      <button className="button" onClick={report.reload} disabled={report.loading}>{report.loading ? t('Refreshing…', 'تازہ ہو رہا ہے…') : t('Refresh', 'تازہ کریں')}</button>
    </div>
    {d && <div className="ak-report-status" role="status"><ReportingPeriodLabel period={d.period} /><p className="ak-note">{report.loading || report.error ? t('Showing saved values from', 'محفوظ قدریں دکھائی جا رہی ہیں') : t('Updated', 'تازہ کیا گیا')} <bdi>{refreshTime}</bdi>{report.loading ? ` · ${t('Refreshing…', 'تازہ ہو رہا ہے…')}` : ''}</p></div>}
    {report.error && <p className="live-error" role="alert">{t('Could not refresh analytics. Try again.', 'تجزیات تازہ نہیں ہو سکے۔ دوبارہ کوشش کریں۔')} <button className="live-text-button" onClick={report.reload}>{t('Retry', 'دوبارہ کوشش کریں')}</button></p>}
    {!d && report.loading && <AnalyticsSkeleton />}
    {!d && report.error && <p className="ak-note">{t('Figures are unavailable. Retry to load the report.', 'اعداد دستیاب نہیں۔ رپورٹ کے لیے دوبارہ کوشش کریں۔')}</p>}
    {d && <>
      {Array.from({ length: Math.ceil(kpis.length / 4) }, (_, index) => <KpiStrip key={kpis[index * 4].label} items={kpis.slice(index * 4, index * 4 + 4)} />)}
      <p className="ak-note">{t('Amounts cover invoices issued in the selected period, with current payments and credits.', 'رقم منتخب مدت میں جاری انوائسز کی ہے، موجودہ ادائیگیوں اور کریڈٹ کے ساتھ۔')}</p>
      <KpiStrip items={[{ label: t('Purchase orders', 'خریداری آرڈر'), value: String(d.purchasing.orders), period: periodName }, { label: t('Finished stock', 'تیار مال'), value: kg(d.inventory.finishedGrams), period: currentStock }]} />
      <div className="ak-grid">
        <AnalyticsSection className="ak-money" title={t('Money', 'رقم')} note={`${periodName} · ${t('Each currency is reported separately.', 'ہر کرنسی الگ دکھائی گئی ہے۔')}`}>
          <h3 className="ak-group-title">{t('Invoiced by buyer', 'خریدار کے لحاظ سے انوائس')} · {periodName}</h3>
          <BarList rows={d.sales.byBuyer.map((row, index) => ({ key: `${row.buyer}-${row.currency}-${index}`, label: row.buyer, value: row.totalMinor, text: money(row.totalMinor, row.currency), group: row.currency }))} empty={t('0 invoices in this period.', 'اس مدت میں 0 انوائسز۔')} />
          <h3 className="ak-group-title">{t('Balances owed', 'بقایا رقم')} · {periodName}</h3>
          <BarList rows={d.payments.byCurrency.map(row => ({ key: row.currency, label: t('Outstanding', 'بقایا'), sub: `${t('Overdue', 'مدت گزر گئی')}: ${money(row.overdueMinor, row.currency)}`, value: row.outstandingMinor, text: money(row.outstandingMinor, row.currency), group: row.currency }))} empty={t('0 outstanding for invoices in this period.', 'اس مدت کی انوائسز کا بقایا 0 ہے۔')} />
          <h3 className="ak-group-title">{t('Purchase value', 'خریداری کی رقم')} · {periodName}</h3>
          <BarList rows={d.purchasing.totalsByCurrency.map(row => ({ key: row.currency, label: t('Purchase orders', 'خریداری آرڈر'), value: row.poTotalMinor, text: money(row.poTotalMinor, row.currency), group: row.currency }))} empty={t('0 purchase value in this period.', 'اس مدت میں خریداری کی رقم 0 ہے۔')} />
          <h3 className="ak-group-title">{t('Claims decided', 'طے شدہ دعوے')} · {periodName}</h3>
          <BarList rows={d.quality.totalsByCurrency.map(row => ({ key: row.currency, label: t('Claims decided', 'طے شدہ دعوے'), value: row.claimMinor, text: money(row.claimMinor, row.currency), group: row.currency }))} empty={t('0 claims decided in this period.', 'اس مدت میں 0 دعوے طے ہوئے۔')} />
        </AnalyticsSection>
        <AnalyticsSection className="ak-ops" title={t('Operations', 'کاروبار')}>
          <h3 className="ak-group-title">{t('Price requests by status', 'حالت کے لحاظ سے قیمت کی درخواستیں')} · {periodName}</h3>
          <StackedBar segments={segmentsOf(d.purchasing.rfqs, rfqTone)} showZero />
          <h3 className="ak-group-title">{t('Dispatch', 'ڈسپیچ')} · {periodName}</h3>
          <StackedBar segments={segmentsOf(d.dispatch, dispatchTone)} showZero />
          <h3 className="ak-group-title">{t('Claims', 'دعوے')} · {periodName}</h3>
          <StackedBar segments={claims} showZero />
          <h3 className="ak-group-title">{currentStock}</h3>
          <StackedBar segments={stock} showZero />
        </AnalyticsSection>
        <AnalyticsSection className="ak-people" title={t('People', 'عملہ')} note={`${periodName} · ${t('Recorded actions by each team member in this period.', 'اس مدت میں ہر ٹیم ممبر کے ریکارڈ شدہ اعمال۔')}`}>
          <BarList rows={d.users.map((row, index) => ({ key: `${row.name}-${index}`, label: row.name, sub: roleLabel[row.role as Role] ? t(...roleLabel[row.role as Role]) : row.role, value: row.actions, text: String(row.actions) }))} empty={t('0 staff actions in this period.', 'اس مدت میں عملے کے 0 اعمال۔')} />
        </AnalyticsSection>
      </div>
    </>}
  </div>;
}
