import { ChevronRight } from 'lucide-react';
import { useLanguage } from './shared/i18n';
import { listComma } from './shared/bidi';
import { weight, type StockLot, type WorkspaceState } from './inventory-client';
import { Cone, materialHue } from './Cone';
import { yarnName } from './WorkspaceDashboard';
import './home-batches.css';

const ORDER = { hold: 0, uninspected: 1, approved: 2 } as const;

/** Home's batch cards, in the draft's roll-card language: what is on the floor right now, the ones that need a look first.
 * Top row: the material's cone, the material on one line and the batch with its supplier on a quiet second line,
 * the weight in big type with a short status under it. Bottom row: where that weight sits, and a round chevron. */
export function HomeBatches({ state, limit = 4 }: { state: WorkspaceState; limit?: number }) {
  const { t, language } = useLanguage();
  // Balances grouped by batch once, so a mill with many batches does not rescan every balance per batch.
  const byLot = new Map<string, WorkspaceState['balances']>();
  for (const b of state.balances) { const list = byLot.get(b.lot_id); if (list) list.push(b); else byLot.set(b.lot_id, [b]); }
  const grams = (lot: StockLot, ...stages: string[]) => (byLot.get(lot.id) ?? []).reduce((sum, b) => !stages.length || stages.includes(b.stage) ? sum + b.grams : sum, 0);
  const lots = state.lots.filter(lot => grams(lot) > 0)
    .sort((a, b) => ORDER[a.quality] - ORDER[b.quality] || b.created_at - a.created_at);
  if (!lots.length) return null;
  const status = (lot: StockLot) => lot.quality === 'hold' ? [t('On hold', 'روکا ہوا'), 'bad'] as const
    : lot.quality === 'uninspected' ? [t('Needs QC', 'QC درکار'), 'warn'] as const
    : [t('Passed QC', 'QC پاس'), 'ok'] as const;
  return <section className="hb" aria-labelledby="hb-title">
    <div className="hb-head"><h2 id="hb-title">{t('On the floor', 'فلور پر')}</h2><a href="#/inventory">{t('See all', 'سب دیکھیں')}</a></div>
    <ul>{lots.slice(0, limit).map(lot => {
      const product = state.products.find(p => p.id === lot.product_id);
      const name = yarnName(product?.name ?? t('Material', 'مٹیریل'));
      // "Combed cotton Ne 30/1": the material on the title line, its count beside the batch code on the quiet line,
      // so both read whole on a 390px phone. Names without a count stay whole on the title line.
      const [, base = name, count = ''] = name.match(/^(.*?)[\s\u00a0]+((?:Ne|Nm|Tex)[\s\u00a0]*\d.*)$/) ?? [];
      const [label, tone] = status(lot);
      const total = weight(grams(lot));
      return <li key={lot.id}><a className="hb-card" href={`#/inventory/${lot.id}`}>
        <span className="hb-thumb" aria-hidden="true"><Cone hue={materialHue(state.products, lot.product_id)} size={30} /></span>
        <span className="hb-name" title={lot.supplier ? `${name}, ${lot.supplier}` : name}><strong>{base}</strong><small>{count && <><bdi dir="ltr">{count}</bdi>{listComma(language)}</>}<bdi dir="ltr">{lot.batch}</bdi>{!count && lot.supplier ? <>{listComma(language)}<bdi>{lot.supplier}</bdi></> : null}</small><span className="ui-sr-only">{lot.supplier ? `${t('Supplier', 'سپلائر')}: ${lot.supplier}` : ''}</span></span>
        <span className="hb-weight"><b dir="ltr">{total}<small>kg</small></b><em data-tone={tone}>{label}</em></span>
        <span className="hb-foot">
          <span className="hb-fig"><i>{t('Raw', 'خام')}</i><b dir="ltr" data-zero={grams(lot, 'raw') === 0 || undefined}>{weight(grams(lot, 'raw'))}</b></span>
          <span className="hb-fig"><i>{t('In production', 'زیرِ تیاری')}</i><b dir="ltr" data-zero={grams(lot, 'wip', 'cops') === 0 || undefined}>{weight(grams(lot, 'wip', 'cops'))}</b></span>
          <span className="hb-fig"><i>{t('Finished', 'تیار')}</i><b dir="ltr" data-zero={grams(lot, 'finished') === 0 || undefined}>{weight(grams(lot, 'finished'))}</b></span>
          <span className="hb-go" aria-hidden="true"><ChevronRight size={16} strokeWidth={2.4} className={language === 'ur' ? 'home-flip' : ''} /></span>
        </span>
      </a></li>;
    })}</ul>
  </section>;
}
