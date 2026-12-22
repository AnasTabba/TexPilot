import { useEffect, useState, type ReactNode } from 'react';
import { useLanguage } from './shared/i18n';
import { inventoryRequest, InventoryError, type Member } from './inventory-client';
import { reportingWindow, type Range } from './RangeSelect';
import { isOwnerPeriod, ownerWindow, toCsv, type OwnerPeriod } from './owner-analytics';
import './analytics.css';
import './sales-ui.css';
import { factoryDateTime } from './shared/clock';

/** A headline figure. With no value and a hint, the figure reads as a dash with the hint beneath it ("None yet"). */
export type Kpi = { label: string; value: string | null; period?: string; hint?: string; exact?: string };
export type BarRow = { key: string; label: string; sub?: string; value: number; text: string; group?: string };
export type Tone = 'ok' | 'warn' | 'bad' | 'kraft' | 'ink' | 'stone' | 'pale';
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
  return <dl className="ak-kpis">{items.map(item => <div className="ak-kpi" key={item.label}><dt>{item.label}{item.period && <span className="ak-period">{item.period}</span>}</dt>{item.value === null && item.hint
    ? <dd className="is-none"><span aria-hidden="true">—</span><small>{item.hint}</small></dd>
    : item.exact
      ? <dd title={item.exact}><span aria-hidden="true">{item.value}</span><span className="ui-sr-only">{item.exact}</span></dd>
      : <dd aria-label={item.value === null ? t('Unavailable', 'دستیاب نہیں') : undefined}>{item.value ?? '—'}</dd>}</div>)}</dl>;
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
        <span className="ak-bar-value"><bdi>{row.text}</bdi></span>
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
      <dt><span className={`ak-swatch is-${segment.tone}`} aria-hidden="true" /><span className="ak-legend-label">{segment.label}</span></dt>
      <dd><bdi>{segment.text}</bdi></dd>
    </div>)}</dl>
  </div>;
}

export type ReportingPeriod = { from: number; to: number; allTime: boolean; timeZone: string };
export type InvoiceMetric = { currency: string; invoiceCount: number; invoicedMinor: number; collectedMinor: number; outstandingMinor: number; overdueMinor: number };
export type ReportingSummary = { period: ReportingPeriod; currency: string; byCurrency: InvoiceMetric[] };
type MoneyRow = { currency: string; totalMinor: number };
export type AdminReport = {
  period: ReportingPeriod; currency: string;
  sales: { totalsByCurrency: InvoiceMetric[]; byBuyer: (MoneyRow & { buyer: string })[] };
  payments: { byCurrency: { currency: string; outstandingMinor: number; overdueMinor: number }[] };
  purchasing: { orders: number; rfqs: Record<string, number>; totalsByCurrency: { currency: string; poTotalMinor: number }[] };
  quality: { inspectedMilli: number; acceptedMilli: number; rejectedMilli: number; passRate: number | null; claims: Record<string, number>; totalsByCurrency: { currency: string; claimMinor: number }[] };
  inventory: { rawGrams: number; copsGrams: number; wipGrams: number; finishedGrams: number; adjustments: number; adjustedGrams: number };
  dispatch: Record<string, number>;
  users: { name: string; role: string; actions: number }[];
};
type CachedReport<T> = { savedAt: number; value: T };

/** Sign-out clears every cached reporting response, so figures do not stay in this tab's storage. */
export function clearReportingCache() {
  sourceCache.clear();
  try {
    for (const key of Object.keys(sessionStorage)) if (key.startsWith('yf-report-v1:')) sessionStorage.removeItem(key);
  } catch { /* Storage is optional. */ }
}

/** Cache only this signed-in person's reporting response and selected range. Storage is optional. */
export function useReportingData<T extends { period: ReportingPeriod }>(member: Member, resource: 'admin' | 'summary', range: Range | OwnerPeriod) {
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
    const { from, to } = isOwnerPeriod(range) ? ownerWindow(range, Date.now()) : reportingWindow(range, Date.now());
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
  const format = { format: (value: number) => factoryDateTime(value, language, { day: 'numeric', month: 'short', year: 'numeric' }) };
  return <span className="ak-period">{period.allTime ? t('All time', 'تمام وقت') : format.format(period.from)}, {t('through', 'تک')} <bdi>{format.format(period.to)}</bdi>, {t('Factory time', 'فیکٹری کا وقت')}</span>;
}

// ---- The owner's other sources: lists the app already loads elsewhere, read once per visit ------------------------
const sourceCache = new Map<string, unknown>();
export type Source<T> = { value: T | null; error: string; loading: boolean };

/** Loads several read-only lists in parallel. A list read earlier in this tab by the same person shows at once and is
 * refreshed behind it; each list fails on its own, so one slow or refused list never blanks the others. */
export function useSources<T extends Record<string, unknown>>(member: Member, loaders: { [K in keyof T]: () => Promise<T[K]> }) {
  const keys = Object.keys(loaders) as (keyof T)[];
  const cacheKey = (key: keyof T) => `${member.user_id}:${member.role}:${String(key)}`;
  const initial = () => Object.fromEntries(keys.map(key => [key, { value: (sourceCache.get(cacheKey(key)) as T[typeof key] | undefined) ?? null, error: '', loading: true }])) as { [K in keyof T]: Source<T[K]> };
  const [state, setState] = useState(initial);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setState(previous => Object.fromEntries(keys.map(key => [key, { ...previous[key], loading: true, error: '' }])) as typeof previous);
    for (const key of keys) {
      loaders[key]().then(value => {
        sourceCache.set(cacheKey(key), value);
        if (active) setState(previous => ({ ...previous, [key]: { value, error: '', loading: false } }));
      }).catch(error => {
        if (active) setState(previous => ({ ...previous, [key]: { value: previous[key].value, error: error instanceof Error ? error.message || 'error' : 'error', loading: false } }));
      });
    }
    return () => { active = false; };
    // The loaders are fixed per screen; identity lives in the cache key.
  }, [member.user_id, member.role, revision]);
  return { sources: state, reload: () => setRevision(value => value + 1) };
}

/** Saves rows as a CSV file the phone or laptop opens in a spreadsheet. The byte-order mark keeps Urdu readable in Excel. */
export function downloadCsv(name: string, rows: (string | number | null | undefined)[][]) {
  const url = URL.createObjectURL(new Blob(['\ufeff' + toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url; link.download = name; link.rel = 'noopener';
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
