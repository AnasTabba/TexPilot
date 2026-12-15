import { ScanLine } from 'lucide-react';
import { useLanguage } from './shared/i18n';
import { weight, type WorkspaceState } from './inventory-client';
import './home-gauge.css';

const SEGMENTS = 11;
const dayKey = (value: number | Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(value);

/** Segments of a 230° arc: chunky rounded blocks, the first `filled` in peach. Pure geometry, no state. */
function arcSegments(filled: number) {
  const cx = 160, cy = 150, r = 116, start = 205, end = -25, gap = 4.5;
  const step = (start - end) / SEGMENTS;
  return Array.from({ length: SEGMENTS }, (_, i) => {
    const deg = start - step * i - step / 2;
    const a = (deg * Math.PI) / 180;
    const x = cx + r * Math.cos(a), y = cy - r * Math.sin(a);
    return { i, x, y, rot: 90 - deg, on: i < filled, gap };
  });
}

/** Home's hero: how much stock is on the floor, and how much of it has passed quality checks.
 * No goal by default: the arc is the share of stock (by weight) that is QC approved. */
export function HomeGauge({ state, greeting, waiting }: { state: WorkspaceState; greeting: string; waiting: string }) {
  const { t, language } = useLanguage();
  const quality = new Map(state.lots.map(lot => [lot.id, lot.quality]));
  let total = 0, approved = 0;
  for (const balance of state.balances) {
    total += balance.grams;
    if (quality.get(balance.lot_id) === 'approved') approved += balance.grams;
  }
  const share = total > 0 ? approved / total : 0;
  const filled = total > 0 ? Math.max(approved > 0 ? 1 : 0, Math.round(share * SEGMENTS)) : 0;
  const today = dayKey(state.serverTime || Date.now());
  const scansToday = state.inspections.filter(inspection => dayKey(inspection.created_at) === today).length;
  const onHold = state.lots.filter(lot => lot.quality === 'hold').length;
  const needQc = state.lots.filter(lot => lot.quality === 'uninspected').length;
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
        <span className="hg-date">{date}</span>
        <h2 id="hg-title" className="hg-big"><bdi>{weight(total)}</bdi><small> kg</small></h2>
        <span className="hg-sub">{total > 0 ? t(`${percent}% passed QC`, `${percent}٪ QC منظور`) : t('Stock on the floor', 'فرش پر اسٹاک')}</span>
      </div>
    </div>
    <a className="hg-scan" href="/scan"><ScanLine size={20} aria-hidden="true" />{t('Scan fabric', 'کپڑا اسکین کریں')}</a>
    <dl className="hg-stats">
      <div><dt>{t('Scans today', 'آج کے اسکین')}</dt><dd>{scansToday}</dd></div>
      <div><dt>{t('Need QC', 'QC درکار')}</dt><dd>{needQc}</dd></div>
      <div><dt>{t('On hold', 'روکے ہوئے')}</dt><dd className={onHold > 0 ? 'is-warn' : ''}>{onHold}</dd></div>
    </dl>
    <p className="hg-waiting">{waiting}</p>
  </section>;
}
