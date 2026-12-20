import type { ReactNode } from 'react';
import { isolateIn, listComma } from './shared/bidi';
import { CalendarDays, Layers, ReceiptText, RotateCw } from 'lucide-react';
import { useLanguage } from './shared/i18n';
import { useReportingSummary, ReportingPeriodLabel, type InvoiceMetric, type ReportingPeriod } from './AnalyticsKit';
import { weight, type Member, type WorkspaceState } from './inventory-client';
import { dayKey } from './home-gauge';
import { CountUp } from './count-up';

/** Money as a big number with its currency as a small unit: whole amounts drop the ".00", others keep two decimals. */
function Money({ minor, currency }: { minor: number; currency: string }) {
  const { t } = useLanguage();
  const whole = minor % 100 === 0;
  const rupees = minor / 100;
  // Rupees read the way a Karachi mill reads them: "4.2 lakh", "1.35 crore"; smaller sums in lakh grouping (99,500).
  if (currency === 'PKR' && Math.abs(rupees) >= 100000) {
    const crore = Math.abs(rupees) >= 10000000;
    const short = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(rupees / (crore ? 10000000 : 100000));
    const exact = new Intl.NumberFormat('en-IN', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 }).format(rupees);
    return <><span className="hf-unit">Rs</span> <bdi title={`PKR ${exact}`}>{short}</bdi> <span className="hf-unit">{crore ? t('crore', 'کروڑ') : t('lakh', 'لاکھ')}</span><span className="ui-sr-only"> (PKR {exact})</span></>;
  }
  const amount = new Intl.NumberFormat(currency === 'PKR' ? 'en-IN' : 'en', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 }).format(rupees);
  return <><span className="hf-unit">{currency === 'PKR' ? 'Rs' : currency}</span> <bdi>{amount}</bdi></>;
}

/** One figure: a quiet label over a big number. */
function Figure({ label, children, tone }: { label: string; children: ReactNode; tone?: 'bad' }) {
  return <div className="home-figure"><span className="home-figure-label">{label}</span><strong data-tone={tone} dir="ltr">{children}</strong></div>;
}

/** The period in a few words ("All time", or "Since 1 Dec"); the full wording stays for screen readers and on hover. */
function ShortPeriod({ period }: { period: ReportingPeriod }) {
  const { t, language } = useLanguage();
  const since = new Intl.DateTimeFormat(language === 'ur' ? 'ur-PK-u-nu-latn' : 'en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short' }).format(period.from);
  return <span className="hf-period"><span aria-hidden="true">{period.allTime ? t('All time', 'تمام وقت') : t(`Since ${since}`, `${since} سے`)}</span><span className="ui-sr-only"><ReportingPeriodLabel period={period} /></span></span>;
}

/** Sales money from /api/erp/analytics/summary, the same aggregate as Analytics (T3, B7). Admin and sales manager only:
 * other roles never mount this, so they never call an endpoint they may not read. */
function MoneyFigures({ member }: { member: Member }) {
  const { t, language } = useLanguage();
  const summary = useReportingSummary(member);
  const data = summary.data;
  if (!data) {
    if (summary.loading) return <section className="home-figures" aria-busy="true" aria-label={t('Sales', 'فروخت')}>
      <div className="home-figures-head"><h2>{t('Sales', 'فروخت')}</h2></div>
      <div className="home-figure-row home-figure-skeleton" role="status" aria-label={t('Loading sales figures', 'فروخت کے اعداد لوڈ ہو رہے ہیں')}>{[0, 1, 2, 3].map(i => <span key={i} />)}</div>
    </section>;
    // A failed read is "unavailable", never zero.
    return <section className="home-figures" aria-label={t('Sales', 'فروخت')}>
      <div className="home-figures-head"><h2>{t('Sales', 'فروخت')}</h2></div>
      <p className="home-figures-note" role="alert">{t('Sales figures are unavailable right now.', 'فروخت کے اعداد ابھی دستیاب نہیں۔')} <button type="button" className="live-text-button" onClick={summary.reload}><RotateCw size={16} aria-hidden="true" />{t('Try again', 'دوبارہ کوشش کریں')}</button></p>
    </section>;
  }
  // No invoices is a real zero in the factory currency. Each currency keeps its own row; money is never combined.
  const rows: InvoiceMetric[] = data.byCurrency.length ? data.byCurrency : [{ currency: data.currency, invoiceCount: 0, invoicedMinor: 0, collectedMinor: 0, outstandingMinor: 0, overdueMinor: 0 }];
  const saved = summary.savedAt && summary.error ? new Intl.DateTimeFormat(language === 'ur' ? 'ur-PK' : 'en-GB', { timeZone: 'Asia/Karachi', timeStyle: 'short' }).format(summary.savedAt) : '';
  // Nothing invoiced yet: one calm line instead of four big zeros. Phones hide the card altogether (polish.css).
  const empty = rows.every(row => !row.invoicedMinor && !row.collectedMinor && !row.outstandingMinor && !row.overdueMinor);
  return <section className="home-figures hf-sales" data-zero={empty || undefined} aria-labelledby="home-sales-title">
    <div className="home-figures-head"><h2 id="home-sales-title">{t('Sales', 'فروخت')}</h2><ShortPeriod period={data.period} /></div>
    {saved && <p className="home-figures-note" role="status">{t(`Could not refresh. Showing the figures from ${saved}.`, `تازہ نہیں ہو سکا۔ ${saved} کے اعداد دکھائے جا رہے ہیں۔`)}</p>}
    {empty ? <p className="hf-empty"><span className="hf-empty-mark" aria-hidden="true"><ReceiptText size={20} /></span><span><strong>{t('No sales yet', 'ابھی کوئی فروخت نہیں')}</strong><small>{t('Invoices you issue show up here.', 'جاری کی گئی انوائسز یہاں نظر آئیں گی۔')}</small></span></p>
    : rows.map(row => <div className="home-figure-row" key={row.currency}>
      <Figure label={t('Invoiced', 'انوائس کی گئی')}><Money minor={row.invoicedMinor} currency={row.currency} /></Figure>
      <Figure label={t('Collected', 'وصول شدہ')}><Money minor={row.collectedMinor} currency={row.currency} /></Figure>
      <Figure label={t('Outstanding', 'باقی رقم')}><Money minor={row.outstandingMinor} currency={row.currency} /></Figure>
      <Figure label={t('Overdue', 'مدت گزر گئی')} tone={row.overdueMinor > 0 ? 'bad' : undefined}><Money minor={row.overdueMinor} currency={row.currency} /></Figure>
    </div>)}
  </section>;
}

const STAGES = [
  { key: 'raw', stages: ['raw'], en: 'Raw', ur: 'خام' },
  { key: 'production', stages: ['wip', 'cops'], en: 'In production', ur: 'زیرِ تیاری' },
  { key: 'finished', stages: ['finished'], en: 'Finished', ur: 'تیار' },
] as const;

/** Where the yarn is right now: every balance on the floor split by stage, as one stacked bar. Current, not a period. */
function StockMix({ state }: { state: WorkspaceState }) {
  const { t, language } = useLanguage();
  const sum = (stages: readonly string[]) => state.balances.reduce((total, balance) => (stages.includes(balance.stage) ? total + balance.grams : total), 0);
  const parts = STAGES.map(stage => ({ ...stage, grams: sum(stage.stages) }));
  const total = parts.reduce((s, p) => s + p.grams, 0);
  const pct = (grams: number) => total > 0 ? Math.round((grams / total) * 100) : 0;
  const summary = parts.map(p => `${t(p.en, p.ur)} ${isolateIn(`${weight(p.grams)} kg`, language)}`).join(listComma(language));
  // Nothing on the floor (a new factory, or everything dispatched): one calm line instead of a grey bar and three 0%.
  if (total === 0) return <section className="home-figures hf-mix" data-zero aria-labelledby="home-mix-title">
    <div className="home-figures-head"><h2 id="home-mix-title">{t('Where the yarn is', 'دھاگہ کہاں ہے')}</h2><span className="hf-period">{t('Right now', 'اس وقت')}</span></div>
    <p className="hf-empty"><span className="hf-empty-mark" aria-hidden="true"><Layers size={20} /></span><span><strong>{t('No yarn on the floor', 'فلور پر کوئی دھاگہ نہیں')}</strong><small>{t('Raw, in production and finished show here once stock comes in.', 'اسٹاک آنے کے بعد خام، زیرِ تیاری اور تیار مال یہاں نظر آئے گا۔')}</small></span></p>
  </section>;
  return <section className="home-figures hf-mix" aria-labelledby="home-mix-title">
    <div className="home-figures-head"><h2 id="home-mix-title">{t('Where the yarn is', 'دھاگہ کہاں ہے')}</h2><span className="hf-period">{t('Right now', 'اس وقت')}</span></div>
    <div className="hf-bar" role="img" aria-label={total > 0 ? summary : t('No stock yet', 'ابھی کوئی اسٹاک نہیں')}>
      {total > 0 ? parts.filter(p => p.grams > 0).map(p => <span key={p.key} data-stage={p.key} style={{ flexGrow: p.grams }} />) : <span data-stage="empty" style={{ flexGrow: 1 }} />}
    </div>
    <ul className="hf-legend">{parts.map(p => <li key={p.key}>
      <span className="hf-key" data-stage={p.key} aria-hidden="true" />
      <span className="hf-legend-label">{t(p.en, p.ur)}</span>
      <b dir="ltr"><CountUp id={`home-mix-${p.key}`} value={p.grams} step={1000} format={weight} /><small>kg</small></b>
      <span className="hf-pct" dir="ltr">{pct(p.grams)}%</span>
    </li>)}</ul>
  </section>;
}

/** The last seven days, read from the workspace's own records: kg received (receive movements that were not reversed),
 * and kg that passed QC (batches whose approval was recorded that day, at their received weight).
 * The workspace carries the latest 100 movements, so a very busy week can show less than was received. */
function WeekChart({ state }: { state: WorkspaceState }) {
  const { t, language } = useLanguage();
  const now = state.serverTime || Date.now();
  const days = Array.from({ length: 7 }, (_, i) => now - (6 - i) * 86400000);
  const keys = days.map(dayKey);
  const reversed = new Set(state.movements.flatMap(m => m.reverses ? [m.reverses] : []));
  const receipts = state.movements.filter(m => m.action === 'receive' && !reversed.has(m.id));
  const receivedOf = (lotId: string) => {
    const moved = receipts.filter(m => m.lot_id === lotId).reduce((s, m) => s + m.grams, 0);
    return moved || state.balances.filter(b => b.lot_id === lotId).reduce((s, b) => s + b.grams, 0);
  };
  const received = keys.map(key => receipts.filter(m => dayKey(m.created_at) === key).reduce((s, m) => s + m.grams, 0));
  // Each batch counts once, on the day of its latest approval, and only while it is still approved.
  const latest = new Map<string, { status: string; at: number }>();
  for (const event of state.qualityEvents) { const seen = latest.get(event.lot_id); if (!seen || event.created_at > seen.at) latest.set(event.lot_id, { status: event.status, at: event.created_at }); }
  const passed = keys.map(key => [...latest].filter(([, e]) => e.status === 'approved' && dayKey(e.at) === key).reduce((s, [lotId]) => s + receivedOf(lotId), 0));
  const top = Math.max(1, ...received, ...passed);
  const weekday = new Intl.DateTimeFormat(language === 'ur' ? 'ur-PK' : 'en-GB', { weekday: language === 'ur' ? 'short' : 'narrow', timeZone: 'Asia/Karachi' });
  const longDay = new Intl.DateTimeFormat(language === 'ur' ? 'ur-PK-u-nu-latn' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'Asia/Karachi' });
  const passedWeek = passed.reduce((s, g) => s + g, 0), receivedWeek = received.reduce((s, g) => s + g, 0);
  // A week with nothing received or passed: one line instead of seven empty bars that look like a chart that failed to load.
  if (passedWeek === 0 && receivedWeek === 0) return <section className="home-figures hf-week" data-zero aria-labelledby="home-week-title">
    <div className="home-figures-head"><h2 id="home-week-title">{t('Last 7 days', 'پچھلے 7 دن')}</h2></div>
    <p className="hf-empty"><span className="hf-empty-mark" aria-hidden="true"><CalendarDays size={20} /></span><span><strong>{t('Nothing received this week', 'اس ہفتے کچھ وصول نہیں ہوا')}</strong><small>{t('Each day shows the kg received and the kg that passed QC.', 'ہر دن وصول شدہ اور QC پاس کلوگرام یہاں دکھائے جائیں گے۔')}</small></span></p>
  </section>;
  return <section className="home-figures hf-week" aria-labelledby="home-week-title">
    <div className="home-figures-head"><h2 id="home-week-title">{t('Last 7 days', 'پچھلے 7 دن')}</h2></div>
    <div className="hf-week-totals">
      <div><span className="home-figure-label"><span className="hf-key" data-series="passed" aria-hidden="true" />{t('Passed QC', 'QC پاس')}</span><strong dir="ltr"><CountUp id="home-week-passed" value={passedWeek} step={1000} format={weight} /><small>kg</small></strong></div>
      <div><span className="home-figure-label"><span className="hf-key" data-series="received" aria-hidden="true" />{t('Received', 'وصول')}</span><strong dir="ltr"><CountUp id="home-week-received" value={receivedWeek} step={1000} format={weight} /><small>kg</small></strong></div>
    </div>
    <ol className="hf-cols" aria-label={t('Kilograms per day', 'روزانہ کلوگرام')}>
      {days.map((day, i) => <li key={keys[i]} data-today={i === 6 || undefined}>
        <span className="hf-col-bars" aria-hidden="true">
          <span data-series="received" style={{ height: `${(received[i] / top) * 100}%` }} />
          <span data-series="passed" style={{ height: `${(passed[i] / top) * 100}%` }} />
        </span>
        <span className="hf-col-day" aria-hidden="true">{weekday.format(day)}</span>
        <span className="ui-sr-only">{longDay.format(day)}: {t('passed QC', 'QC پاس')} {weight(passed[i])} kg, {t('received', 'وصول')} {weight(received[i])} kg</span>
      </li>)}
    </ol>
  </section>;
}

export { MoneyFigures, StockMix, WeekChart };
