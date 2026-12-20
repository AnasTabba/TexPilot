import { useMemo } from 'react';
import { useLanguage } from './shared/i18n';
import { roleLabel, type Member, type Role } from './inventory-client';
import { kg, moneyFigure, StatusTag } from './PortalCommon';
import { RangeSelect, RANGES, useRange } from './RangeSelect';
import { factoryDateTime } from './shared/clock';
import { AnalyticsSection, BarList, KpiStrip, ReportingPeriodLabel, StackedBar, useReportingData, type AdminReport, type Kpi, type Segment, type Tone } from './AnalyticsKit';

// The admin's Analytics screen. It lives apart from AnalyticsKit.tsx so Home, which needs only the sales summary,
// does not download it; AdminScreens loads it when Analytics opens.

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
  // Empty figures read as words, not zeros: "yet" for all time, "in this period" for a chosen range.
  const none = (allEn: string, allUr: string, periodEn: string, periodUr: string) => range === 'all' ? t(allEn, allUr) : t(periodEn, periodUr);
  const refreshTime = report.savedAt === null ? '' : factoryDateTime(report.savedAt, language, { day: 'numeric', month: 'short', year: 'numeric' });
  const kpis = useMemo<Kpi[]>(() => {
    if (!d) return [];
    // Big rupee figures read the way a mill reads them ("PKR 2.94 crore"); the exact amount stays on hover and for screen readers.
    const figure = (label: string, minor: number, currency: string): Kpi => {
      const rupees = minor / 100;
      const exact = moneyFigure(minor, currency);
      if (currency !== 'PKR' || Math.abs(rupees) < 100000) return { label, value: exact, period: periodName };
      const crore = Math.abs(rupees) >= 10000000;
      const short = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(rupees / (crore ? 10000000 : 100000));
      return { label, value: `${currency} ${short} ${crore ? t('crore', 'کروڑ') : t('lakh', 'لاکھ')}`, exact, period: periodName };
    };
    // No invoices in the period shows a calm empty state instead of four zero amounts. Mixed money stays separate.
    return d.sales.totalsByCurrency.flatMap(row => [
      figure(`${t('Invoiced', 'انوائس کی گئی')}, ${row.currency}`, row.invoicedMinor, row.currency),
      figure(`${t('Collected', 'وصول شدہ')}, ${row.currency}`, row.collectedMinor, row.currency),
      figure(`${t('Outstanding', 'بقایا')}, ${row.currency}`, row.outstandingMinor, row.currency),
      figure(`${t('Overdue', 'مدت گزر گئی')}, ${row.currency}`, row.overdueMinor, row.currency),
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
  const people = d ? d.users.filter(row => row.actions > 0) : [];
  const idle = d ? d.users.length - people.length : 0;
  const claims: Segment[] = d ? ([['return', 'Return', 'واپسی', 'bad'], ['replacement', 'Replacement', 'تبدیلی', 'warn'], ['claim', 'Claim', 'دعویٰ', 'kraft']] as const).map(([key, en, ur, tone]) => ({ key, label: t(en, ur), value: d.quality.claims[key] ?? 0, text: String(d.quality.claims[key] ?? 0), tone })) : [];
  return <div className="ak-page">
    <div className="ak-toolbar">
      <label>{t('Reporting period', 'رپورٹ کی مدت')} <RangeSelect value={range} onChange={setRange} label={t('Analytics reporting period', 'تجزیات کی مدت')} /></label>
      <button className="button" onClick={report.reload} disabled={report.loading}>{report.loading ? t('Refreshing…', 'تازہ ہو رہا ہے…') : t('Refresh', 'تازہ کریں')}</button>
    </div>
    {d && <div className="ak-report-status" role="status"><ReportingPeriodLabel period={d.period} /><p className="ak-note">{report.loading || report.error ? t('Showing saved values from', 'محفوظ قدریں دکھائی جا رہی ہیں') : t('Updated', 'تازہ کیا گیا')} <bdi>{refreshTime}</bdi>{report.loading ? `, ${t('Refreshing…', 'تازہ ہو رہا ہے…')}` : ''}</p></div>}
    {report.error && <p className="live-error" role="alert">{t('Could not refresh analytics. Try again.', 'تجزیات تازہ نہیں ہو سکے۔ دوبارہ کوشش کریں۔')} <button className="live-text-button" onClick={report.reload}>{t('Retry', 'دوبارہ کوشش کریں')}</button></p>}
    {!d && report.loading && <AnalyticsSkeleton />}
    {!d && report.error && <p className="ak-note">{t('Figures are unavailable. Retry to load the report.', 'اعداد دستیاب نہیں۔ رپورٹ کے لیے دوبارہ کوشش کریں۔')}</p>}
    {d && <>
      {kpis.length ? <>
        {Array.from({ length: Math.ceil(kpis.length / 4) }, (_, index) => <KpiStrip key={kpis[index * 4].label} items={kpis.slice(index * 4, index * 4 + 4)} />)}
        <p className="ak-note">{t('Amounts cover invoices issued in the selected period, with current payments and credits.', 'رقم منتخب مدت میں جاری انوائسز کی ہے، موجودہ ادائیگیوں اور کریڈٹ کے ساتھ۔')}</p>
      </> : <div className="ak-empty-state">
        <span className="ak-empty-mark" aria-hidden="true">—</span>
        <div>
          <strong>{none('No sales recorded yet', 'ابھی تک کوئی فروخت درج نہیں ہوئی', 'No sales in this period', 'اس مدت میں کوئی فروخت نہیں')}</strong>
          <p>{none('Invoiced, collected and overdue amounts show here after the first invoice.', 'پہلی انوائس کے بعد انوائس شدہ، وصول شدہ اور واجب رقم یہاں نظر آئے گی۔', 'Choose a longer period to see earlier sales.', 'پچھلی فروخت دیکھنے کے لیے لمبی مدت منتخب کریں۔')}</p>
        </div>
      </div>}
      <KpiStrip items={[
        { label: t('Purchase orders', 'خریداری آرڈر'), value: d.purchasing.orders ? String(d.purchasing.orders) : null, hint: none('None yet', 'ابھی کوئی نہیں', 'None in this period', 'اس مدت میں کوئی نہیں'), period: periodName },
        { label: t('Finished stock', 'تیار مال'), value: d.inventory.finishedGrams ? kg(d.inventory.finishedGrams) : null, hint: t('None in stock', 'اسٹاک میں نہیں'), period: currentStock },
      ]} />
      <div className="ak-grid">
        <AnalyticsSection className="ak-money" title={t('Money', 'رقم')} note={`${periodName}, ${t('Each currency is reported separately.', 'ہر کرنسی الگ دکھائی گئی ہے۔')}`}>
          <h3 className="ak-group-title">{t('Invoiced by buyer', 'خریدار کے لحاظ سے انوائس')}, {periodName}</h3>
          <BarList rows={d.sales.byBuyer.map((row, index) => ({ key: `${row.buyer}-${row.currency}-${index}`, label: row.buyer, value: row.totalMinor, text: moneyFigure(row.totalMinor, row.currency), group: row.currency }))} empty={none('No invoices yet.', 'ابھی تک کوئی انوائس نہیں۔', 'No invoices in this period.', 'اس مدت میں کوئی انوائس نہیں۔')} />
          <h3 className="ak-group-title">{t('Balances owed', 'بقایا رقم')}, {periodName}</h3>
          <BarList rows={d.payments.byCurrency.map(row => ({ key: row.currency, label: t('Outstanding', 'بقایا'), sub: `${t('Overdue', 'مدت گزر گئی')}: ${moneyFigure(row.overdueMinor, row.currency)}`, value: row.outstandingMinor, text: moneyFigure(row.outstandingMinor, row.currency), group: row.currency }))} empty={t('Nothing owed.', 'کوئی بقایا نہیں۔')} />
          <h3 className="ak-group-title">{t('Purchase value', 'خریداری کی رقم')}, {periodName}</h3>
          <BarList rows={d.purchasing.totalsByCurrency.map(row => ({ key: row.currency, label: t('Purchase orders', 'خریداری آرڈر'), value: row.poTotalMinor, text: moneyFigure(row.poTotalMinor, row.currency), group: row.currency }))} empty={none('No purchase orders yet.', 'ابھی تک کوئی خریداری آرڈر نہیں۔', 'No purchase orders in this period.', 'اس مدت میں کوئی خریداری آرڈر نہیں۔')} />
          <h3 className="ak-group-title">{t('Claims decided', 'طے شدہ دعوے')}, {periodName}</h3>
          <BarList rows={d.quality.totalsByCurrency.map(row => ({ key: row.currency, label: t('Claims decided', 'طے شدہ دعوے'), value: row.claimMinor, text: moneyFigure(row.claimMinor, row.currency), group: row.currency }))} empty={none('No claims decided yet.', 'ابھی تک کوئی دعویٰ طے نہیں ہوا۔', 'No claims decided in this period.', 'اس مدت میں کوئی دعویٰ طے نہیں ہوا۔')} />
        </AnalyticsSection>
        <AnalyticsSection className="ak-ops" title={t('Operations', 'کاروبار')}>
          <h3 className="ak-group-title">{t('Price requests by status', 'حالت کے لحاظ سے قیمت کی درخواستیں')}, {periodName}</h3>
          <StackedBar segments={segmentsOf(d.purchasing.rfqs, rfqTone)} empty={none('No price requests yet.', 'ابھی تک قیمت کی کوئی درخواست نہیں۔', 'No price requests in this period.', 'اس مدت میں قیمت کی کوئی درخواست نہیں۔')} />
          <h3 className="ak-group-title">{t('Dispatch', 'ڈسپیچ')}, {periodName}</h3>
          <StackedBar segments={segmentsOf(d.dispatch, dispatchTone)} empty={none('No dispatches yet.', 'ابھی تک کوئی ڈسپیچ نہیں۔', 'No dispatches in this period.', 'اس مدت میں کوئی ڈسپیچ نہیں۔')} />
          <h3 className="ak-group-title">{t('Claims', 'دعوے')}, {periodName}</h3>
          <StackedBar segments={claims} empty={none('No claims yet.', 'ابھی تک کوئی دعویٰ نہیں۔', 'No claims in this period.', 'اس مدت میں کوئی دعویٰ نہیں۔')} />
          <h3 className="ak-group-title">{currentStock}</h3>
          <StackedBar segments={stock} empty={t('No stock recorded yet.', 'ابھی تک کوئی اسٹاک درج نہیں۔')} />
        </AnalyticsSection>
        <AnalyticsSection className="ak-people" title={t('People', 'عملہ')} note={`${periodName}, ${t('Recorded actions by each team member in this period.', 'اس مدت میں ہر ٹیم ممبر کے ریکارڈ شدہ اعمال۔')}`}>
          <BarList rows={people.map((row, index) => ({ key: `${row.name}-${index}`, label: row.name, sub: roleLabel[row.role as Role] ? t(...roleLabel[row.role as Role]) : row.role, value: row.actions, text: String(row.actions) }))} empty={none('No staff actions recorded yet.', 'ابھی تک عملے کا کوئی عمل درج نہیں۔', 'No staff actions in this period.', 'اس مدت میں عملے کا کوئی عمل درج نہیں۔')} />
          {people.length > 0 && idle > 0 && <p className="ak-note">{idle === 1 ? t('1 other person recorded no actions.', 'ایک اور شخص کا کوئی عمل درج نہیں۔') : t(`${idle} other people recorded no actions.`, `${idle} دیگر افراد کا کوئی عمل درج نہیں۔`)}</p>}
        </AnalyticsSection>
      </div>
    </>}
  </div>;
}
