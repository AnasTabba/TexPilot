import { ChevronRight } from 'lucide-react';
import { useLanguage } from './shared/i18n';
import { weight, type StockLot, type WorkspaceState } from './inventory-client';
import { Cone, materialHue } from './Cone';
import { yarnName } from './WorkspaceDashboard';
import './home-batches.css';

const ORDER = { hold: 0, uninspected: 1, approved: 2 } as const;

/** Home's batch cards: what is on the floor right now, the ones that need a look first.
 * Each card carries its material's cone, the weight in big type, and where that weight sits (raw, in production, finished). */
export function HomeBatches({ state, limit = 4 }: { state: WorkspaceState; limit?: number }) {
  const { t, language } = useLanguage();
  const grams = (lot: StockLot, stage?: string) => state.balances.reduce((sum, b) => b.lot_id === lot.id && (!stage || b.stage === stage) ? sum + b.grams : sum, 0);
  const lots = state.lots.filter(lot => grams(lot) > 0)
    .sort((a, b) => ORDER[a.quality] - ORDER[b.quality] || b.created_at - a.created_at);
  if (!lots.length) return null;
  const ago = (at: number) => {
    const days = Math.floor(((state.serverTime || Date.now()) - at) / 86400000);
    return days <= 0 ? t('Today', 'آج') : days === 1 ? t('Yesterday', 'کل') : t(`${days} days ago`, `${days} دن پہلے`);
  };
  const status = (lot: StockLot) => lot.quality === 'hold' ? [t('On QC hold', 'کیو سی ہولڈ پر'), 'bad'] as const
    : lot.quality === 'uninspected' ? [t('Needs QC', 'کیو سی درکار'), 'warn'] as const
    : [t('Passed QC', 'کیو سی پاس'), 'ok'] as const;
  return <section className="hb" aria-labelledby="hb-title">
    <div className="hb-head"><h2 id="hb-title">{t('On the floor', 'فلور پر')}</h2><a href="#/inventory">{t('See all', 'سب دیکھیں')}</a></div>
    <ul>{lots.slice(0, limit).map(lot => {
      const product = state.products.find(p => p.id === lot.product_id);
      const [label, tone] = status(lot);
      return <li key={lot.id}><a className="hb-card" href={`#/inventory/${lot.id}`}>
        <span className="hb-thumb" aria-hidden="true"><Cone hue={materialHue(state.products, lot.product_id)} size={34} /></span>
        <span className="hb-name"><strong>{lot.batch} · {yarnName(product?.name ?? t('Material', 'مٹیریل'))}</strong><small>{ago(lot.created_at)}{lot.supplier ? ` · ${lot.supplier}` : ''}</small></span>
        <span className="hb-weight"><b dir="ltr">{weight(grams(lot))}<small> kg</small></b><em data-tone={tone}>{label}</em></span>
        <dl className="hb-split">
          <div><dt>{t('Raw', 'خام')}</dt><dd dir="ltr">{weight(grams(lot, 'raw'))}</dd></div>
          <div><dt>{t('In production', 'زیرِ تیاری')}</dt><dd dir="ltr">{weight(grams(lot, 'wip') + grams(lot, 'cops'))}</dd></div>
          <div><dt>{t('Finished', 'تیار')}</dt><dd dir="ltr">{weight(grams(lot, 'finished'))}</dd></div>
        </dl>
        <span className="hb-go" aria-hidden="true"><ChevronRight size={18} className={language === 'ur' ? 'home-flip' : ''} /></span>
      </a></li>;
    })}</ul>
  </section>;
}
