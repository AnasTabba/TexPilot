import { CheckCircle2, ChevronRight, ScanLine, Zap } from 'lucide-react';
import { useLanguage } from './shared/i18n';
import { weight, type WorkspaceState } from './inventory-client';
import { CountUp } from './count-up';
import './home-gauge.css';

const SEGMENTS = 11;
export const dayKey = (value: number | Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(value);

/** Segments of a 230° arc: chunky rounded blocks, the first `filled` in peach. Pure geometry, no state. */
function arcSegments(filled: number) {
  const cx = 160, cy = 150, r = 116, start = 205, end = -25;
  const step = (start - end) / SEGMENTS;
  return Array.from({ length: SEGMENTS }, (_, i) => {
    const deg = start - step * i - step / 2;
    const a = (deg * Math.PI) / 180;
    const x = cx + r * Math.cos(a), y = cy - r * Math.sin(a);
    return { i, x, y, rot: 90 - deg, on: i < filled };
  });
}

/** Share of stock (by weight) that is QC approved. No goal: the arc is that share, and only that. */
export function qcShare(state: WorkspaceState) {
  const quality = new Map(state.lots.map(lot => [lot.id, lot.quality]));
  let total = 0, approved = 0;
  for (const balance of state.balances) {
    total += balance.grams;
    if (quality.get(balance.lot_id) === 'approved') approved += balance.grams;
  }
  return { total, approved, share: total > 0 ? approved / total : 0 };
}

/** Home's hero: how much stock is on the floor, and how much of it has passed quality checks. */
export function HomeGauge({ state, greeting }: { state: WorkspaceState; greeting: string }) {
  const { t, language } = useLanguage();
  const { total, approved, share } = qcShare(state);
  const filled = total > 0 ? Math.max(approved > 0 ? 1 : 0, Math.round(share * SEGMENTS)) : 0;
  const date = new Intl.DateTimeFormat(language === 'ur' ? 'ur-PK-u-nu-latn' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Karachi' }).format(state.serverTime || Date.now());
  const percent = Math.round(share * 100);
  return <section className="hg" aria-labelledby="hg-title">
    <p className="hg-hello">{greeting}</p>
    <div className="hg-dial">
      <svg viewBox="0 0 320 216" role="img" aria-label={total > 0 ? t(`${percent}% of stock has passed QC`, `${percent}٪ اسٹاک QC سے منظور ہے`) : t('No stock yet', 'ابھی کوئی اسٹاک نہیں')}>
        {arcSegments(filled).map(s => <g key={s.i} transform={`rotate(${s.rot} ${s.x} ${s.y})`}><rect className={s.on ? 'hg-seg on' : 'hg-seg'} style={{ animationDelay: `${s.i * 45}ms` }}
          x={s.x - 20} y={s.y - 24} width={40} height={48} rx={14} /></g>)}
      </svg>
      <div className="hg-read">
        <Zap className="hg-bolt" size={15} aria-hidden="true" />
        <span className="hg-date">{date}</span>
        <h2 id="hg-title" className="hg-big" dir="ltr"><bdi><CountUp id="home-total" value={total} step={1000} format={weight} /></bdi><small>kg</small></h2>
        <span className="hg-sub">{total > 0 ? t(`${percent}% passed QC`, `${percent}٪ QC منظور`) : t('Stock on the floor', 'فلور پر اسٹاک')}</span>
      </div>
    </div>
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
