import { ArrowRight, ChevronRight, History } from 'lucide-react';
import { Cone, materialHue } from './Cone';
import { moveIcon } from './icons';
import { pagesFor } from './roles';
import { useLanguage } from './shared/i18n';
import { joinParts, listComma } from './shared/bidi';
import { factoryDateTime } from './shared/clock';
import { stageName, weight, type WorkspaceState } from './inventory-client';
import { movedName, yarnName } from './WorkspaceDashboard';
import { isOpening } from './opening-move';
import './home-recent.css';

/**
 * Desktop Home: the five newest stock movements (what came in, moved to production, went out), from the workspace the
 * app already holds, so an owner sees what the floor did without opening History. Each opens its batch. Phones keep
 * their own Home (this card is hidden there; History is one tap away in More).
 */
export function HomeRecent({ state }: { state: WorkspaceState }) {
  const { t, language } = useLanguage();
  const lots = new Map(state.lots.map(lot => [lot.id, lot]));
  const products = new Map(state.products.map(product => [product.id, product]));
  const recent = [...state.movements].sort((a, b) => b.created_at - a.created_at).slice(0, 5);
  const pages = pagesFor(state.member.role).map(section => section.id);
  const all = pages.includes('activity') ? '#/activity' : pages.includes('admin-activity') ? '#/admin-activity' : '';
  return <section className="home-recent" aria-labelledby="home-recent-title">
    <div className="home-recent-head">
      <h2 id="home-recent-title">{t('Recent activity', 'حالیہ سرگرمی')}</h2>
      {all && <a className="home-recent-all" href={all}>{t('All history', 'پوری ہسٹری')}<ChevronRight size={16} aria-hidden="true" className="home-flip" /></a>}
    </div>
    {recent.length ? <ol className="home-recent-list">{recent.map(move => {
      const lot = lots.get(move.lot_id);
      const product = lot ? products.get(lot.product_id) : undefined;
      const Icon = moveIcon[move.action] || ArrowRight;
      const where = `${move.from_stage ? t(stageName[move.from_stage]) : isOpening(move) ? t('Before TexPilot', 'ٹیکس پائلٹ سے پہلے') : t('External')} ${language === 'ur' ? '←' : '→'} ${move.to_stage ? t(stageName[move.to_stage]) : move.action === 'waste' ? t('Waste') : t('Dispatched')}`;
      return <li key={move.id}><a href={`#/inventory/${move.lot_id}`}>
        <span className="home-recent-cone" aria-hidden="true"><Cone hue={materialHue(state.products, lot?.product_id)} size={22} /><span><Icon size={12} /></span></span>
        <span className="home-recent-text">
          <strong>{isOpening(move) ? t('Opening stock', 'شروع کا اسٹاک') : t(movedName[move.action] || move.action)}<span className="home-recent-kg"><bdi>{weight(move.grams)}</bdi> kg</span></strong>
          <small>{product && <><bdi>{yarnName(product.name)}</bdi>{listComma(language)}</>}{lot && <><bdi className="home-recent-code">{lot.batch}</bdi>{listComma(language)}</>}{where}</small>
          <small>{joinParts([move.actor_name, factoryDateTime(move.created_at, language)], language)}</small>
        </span>
      </a></li>;
    })}</ol> : <p className="home-recent-none"><History size={20} aria-hidden="true" />{t('No stock has moved yet. Receiving a delivery shows here.', 'ابھی تک کوئی اسٹاک نہیں ہلا۔ ڈیلیوری وصول کرنے پر یہاں نظر آئے گی۔')}</p>}
  </section>;
}
