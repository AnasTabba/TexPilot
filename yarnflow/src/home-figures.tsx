import { RotateCw } from 'lucide-react';
import { useLanguage } from './shared/i18n';
import { useReportingSummary, ReportingPeriodLabel, type InvoiceMetric } from './AnalyticsKit';
import { weight, type Member, type WorkspaceState } from './inventory-client';
import { money } from './PortalCommon';

/** One figure: what it is, the number with its unit, and nothing decorative. The group above names the period. */
function Figure({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return <div className="home-figure"><span className="home-figure-label">{label}</span><strong><bdi>{value}</bdi>{unit && <span className="home-figure-unit"> {unit}</span>}</strong></div>;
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
      <div className="home-figure-row home-figure-skeleton" role="status" aria-label={t('Loading sales figures', 'فروخت کے اعداد لوڈ ہو رہے ہیں')}>{[0, 1, 2].map(i => <span key={i} />)}</div>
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
  return <section className="home-figures" aria-labelledby="home-sales-title">
    <div className="home-figures-head"><h2 id="home-sales-title">{t('Sales', 'فروخت')}</h2><p className="home-period"><ReportingPeriodLabel period={data.period} /></p></div>
    {saved && <p className="home-figures-note" role="status">{t(`Could not refresh. Showing the figures from ${saved}.`, `تازہ نہیں ہو سکا۔ ${saved} کے اعداد دکھائے جا رہے ہیں۔`)}</p>}
    {rows.map(row => <div className="home-figure-row" key={row.currency}>
      <Figure label={t('Invoiced', 'انوائس کی گئی')} value={money(row.invoicedMinor, row.currency)} />
      <Figure label={t('Collected', 'وصول شدہ')} value={money(row.collectedMinor, row.currency)} />
      <Figure label={t('Outstanding', 'باقی رقم')} value={money(row.outstandingMinor, row.currency)} />
      <Figure label={t('Overdue', 'مدت گزر گئی')} value={money(row.overdueMinor, row.currency)} />
    </div>)}
  </section>;
}

/** Stock from the workspace balances (every lot, every stage): the same ledger as Analytics inventory. Current, not a period. */
function StockFigures({ state }: { state: WorkspaceState }) {
  const { t, language } = useLanguage();
  const sum = (stage?: string) => state.balances.reduce((total, balance) => (!stage || balance.stage === stage ? total + balance.grams : total), 0);
  const at = new Intl.DateTimeFormat(language === 'ur' ? 'ur-PK' : 'en-GB', { timeZone: 'Asia/Karachi', dateStyle: 'medium', timeStyle: 'short' }).format(state.serverTime || Date.now());
  return <section className="home-figures" aria-labelledby="home-stock-title">
    <div className="home-figures-head"><h2 id="home-stock-title">{t('Stock', 'اسٹاک')}</h2><p className="home-period">{t('Current stock', 'موجودہ اسٹاک')} · {t('as of', 'بمطابق')} <bdi>{at}</bdi></p></div>
    <div className="home-figure-row">
      <Figure label={t('Stock on hand', 'موجودہ اسٹاک')} value={weight(sum())} unit="kg" />
      <Figure label={t('In production', 'زیرِ تیاری')} value={weight(sum('wip'))} unit="kg" />
      <Figure label={t('Finished stock', 'تیار مال')} value={weight(sum('finished'))} unit="kg" />
    </div>
  </section>;
}

/** Home's figures for this role: sales money for the roles that may read it, and current stock for everyone. */
export function HomeFigures({ member, state }: { member: Member; state: WorkspaceState }) {
  const moneyRole = member.role === 'admin' || member.role === 'sales_manager';
  return <div className="home-figure-groups">
    {moneyRole && <MoneyFigures member={member} />}
    <StockFigures state={state} />
  </div>;
}
