import { CheckCircle2, ChevronRight, ScanLine } from 'lucide-react';
import { dateFormat, once } from './shared/intl.ts';
import { useLanguage } from './shared/i18n';
import { weight, type WorkspaceState } from './inventory-client';
import { CountUp } from './count-up';
import './home-gauge.css';

const karachiDay = once(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }));
export const dayKey = (value: number | Date) => karachiDay().format(value);

/** Share of stock (by weight) that is QC approved. Shown as a plain figure, never as a target. */
export function qcShare(state: WorkspaceState) {
  const quality = new Map(state.lots.map(lot => [lot.id, lot.quality]));
  let total = 0, approved = 0;
  for (const balance of state.balances) {
    total += balance.grams;
    if (quality.get(balance.lot_id) === 'approved') approved += balance.grams;
  }
  return { total, approved, share: total > 0 ? approved / total : 0 };
}

/** Home's opening lines: who and what day, then how much stock is on the floor and how much of it has passed QC,
 * said plainly (no dial: the share is a fact, not a target). The number shows its real value from the first paint,
 * so nothing moves while a supervisor reads it. The Scan button is for desktop; phones have it in the bottom bar. */
export function HomeGauge({ state, greeting }: { state: WorkspaceState; greeting: string }) {
  const { t, language } = useLanguage();
  const { total, approved, share } = qcShare(state);
  const date = dateFormat(language === 'ur' ? 'ur-PK-u-nu-latn' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Karachi' }).format(state.serverTime || Date.now());
  const percent = Math.round(share * 100);
  return <section className="hg" aria-labelledby="hg-title">
    <p className="hg-hello"><span>{greeting}</span><span className="hg-date">{date}</span></p>
    <h2 id="hg-title" className="hg-label">{t('Stock on the floor', 'فلور پر اسٹاک')}</h2>
    <p className="hg-big" dir="ltr"><bdi>{weight(total)}</bdi><small>kg</small></p>
    <p className="hg-sub">{total > 0
      ? <><CheckCircle2 size={16} aria-hidden="true" /><span>{t('Passed QC', 'QC منظور')} <bdi dir="ltr">{weight(approved)} kg</bdi> <span className="hg-pct" dir="ltr">({percent}%)</span></span></>
      : t('No stock yet', 'ابھی کوئی اسٹاک نہیں')}</p>
    <a className="hg-scan" href="/scan"><ScanLine size={19} aria-hidden="true" />{t('Scan fabric', 'کپڑا اسکین کریں')}</a>
  </section>;
}

/** Three counts a manager checks first. Need QC and On hold open Stock filtered to the batches that need a look;
 * Scans today opens the scanner. Under them, one calm line says whether anything waits on this person. */
export function HomeStats({ state, waiting, waitingCount }: { state: WorkspaceState; waiting: string; waitingCount: number }) {
  const { t } = useLanguage();
  const today = dayKey(state.serverTime || Date.now());
  const scansToday = state.inspections.filter(inspection => dayKey(inspection.created_at) === today).length;
  const onHold = state.lots.filter(lot => lot.quality === 'hold').length;
  // Batches not yet inspected, and arrivals still waiting for their first inspection: the same count as Stock's Needs QC filter, less holds.
  const needQc = state.lots.filter(lot => lot.quality === 'uninspected').length + (state.qcArrivals?.length ?? 0);
  const stats = [
    { href: '/scan', label: t('Scans today', 'آج کے اسکین'), value: scansToday, hint: t('Open the scanner', 'اسکینر کھولیں'), tone: '' },
    { href: '#/quality', label: t('Need QC', 'QC درکار'), value: needQc, hint: t('Show them in Stock', 'اسٹاک میں دکھائیں'), tone: needQc > 0 ? 'peach' : '' },
    { href: '#/quality', label: t('On hold', 'روکے ہوئے'), value: onHold, hint: t('Show them in Stock', 'اسٹاک میں دکھائیں'), tone: onHold > 0 ? 'bad' : '' },
  ];
  return <div className="hs">
    <ul className="hs-stats" aria-label={t('Today on the floor', 'آج فلور پر')}>
      {stats.map(stat => <li key={stat.label}><a href={stat.href} aria-label={`${stat.label}: ${stat.value}. ${stat.hint}`}>
        <span className="hs-label">{stat.label}</span>{' '}
        <b className="hs-value" data-tone={stat.tone || undefined}><CountUp id={`home-stat-${stat.href}-${stat.label}`} value={stat.value} /></b>
      </a></li>)}
    </ul>
    {waitingCount > 0
      ? <button type="button" className="hs-waiting is-busy" onClick={() => { const target = document.getElementById('home-action-title'); target?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); }}><span className="hs-dot" aria-hidden="true" />{waiting}<ChevronRight className="home-flip" size={16} aria-hidden="true" /></button>
      : <p className="hs-waiting"><CheckCircle2 size={16} aria-hidden="true" />{waiting}</p>}
  </div>;
}
