import { useEffect, useRef, useState, type ReactNode } from 'react';
import { withoutIsolates } from './shared/bidi';
import { ArrowLeft, Search } from 'lucide-react';
import { useLanguage } from './shared/i18n';
import { StageIcon, stageState, type StageIconName } from './iso/StageIcons';
import './sales-ui.css';

export type SplitTab = { id: string; label: string; count?: number };
/** `figure`: an optional key number (a weight, say) shown in its own column so the figures of the rows line up. */
export type SplitItem = { id: string; title: string; meta: string; status?: ReactNode; text?: string; figure?: ReactNode };

/** Filterable list on the left, the selected record on the right. On phones the list and the record are two pages:
 * the record opens under the top bar with a Back button, and its main button stays above the bottom bar (sales-ui.css).
 * `head`: an optional block above the filters (a total, the list's main button); `foot`: one under the list (Refresh).
 * `tabsLabel` names the filter buttons when they are not the list itself (stages of one flow); it defaults to `label`. */
export function SplitView({ label, tabsLabel, head, foot, tabs, tab, onTab, items, selectedId, onSelect, renderDetail, empty, emptyAction, emptyDetail }: {
  label: string; tabsLabel?: string; head?: ReactNode; foot?: ReactNode; tabs?: SplitTab[]; tab?: string; onTab?: (id: string) => void;
  items: SplitItem[]; selectedId: string; onSelect: (id: string) => void;
  renderDetail: (id: string) => ReactNode; empty: string; emptyAction?: ReactNode; emptyDetail: string;
}) {
  const { t } = useLanguage();
  const [query, setQuery] = useState('');
  const detailRef = useRef<HTMLElement>(null);
  const needle = query.trim().toLowerCase();
  const shown = needle ? items.filter(item => withoutIsolates(`${item.title} ${item.meta} ${item.text ?? ''}`).toLowerCase().includes(needle)) : items;
  // Desktop always shows a record (the first one by default); a phone only opens one on an explicit choice.
  const active = selectedId || shown[0]?.id || '';
  // On a phone the record replaces the list: moving focus there keeps keyboard and screen reader users with it.
  useEffect(() => {
    if (selectedId && window.matchMedia('(max-width: 860px)').matches) detailRef.current?.focus({ preventScroll: true });
  }, [selectedId]);

  return <div className={`yf-split${selectedId ? ' has-detail' : ''}`}>
    <div className="split-list-pane">
      {head}
      {tabs && tabs.length > 0 && <div className="split-tabs" role="group" aria-label={tabsLabel ?? label}>
        {tabs.map(item => <button key={item.id} type="button" aria-pressed={item.id === tab} onClick={() => onTab?.(item.id)}>
          {item.label}{item.count !== undefined && <span className="split-count">{item.count}</span>}
        </button>)}
      </div>}
      <div className="split-search">
        <Search size={18} aria-hidden="true" />
        <input type="search" value={query} onChange={event => setQuery(event.target.value)} aria-label={t('Search this list', 'اس فہرست میں تلاش کریں')} placeholder={t('Search', 'تلاش')} />
      </div>
      {shown.length ? <ol className="split-list" aria-label={label}>{shown.map(item => <li key={item.id}>
        <button type="button" className={item.figure != null ? 'split-row has-figure' : 'split-row'} aria-current={item.id === active ? 'true' : undefined} onClick={() => onSelect(item.id)}>
          <span className="split-row-text"><strong>{item.title}</strong><small>{item.meta}</small></span>
          {item.figure != null && <span className="split-row-figure">{item.figure}</span>}
          {item.status}
        </button>
      </li>)}</ol>
        : <p className="split-none">{needle ? t('Nothing matches this search.', 'اس تلاش سے کچھ نہیں ملا۔') : <>{empty}{emptyAction}</>}</p>}
      {foot}
    </div>
    <section className="split-detail" ref={detailRef} tabIndex={-1} aria-label={t('Selected record', 'منتخب ریکارڈ')}>
      <button type="button" className="button split-back" onClick={() => onSelect('')}><ArrowLeft size={18} aria-hidden="true" />{t('Back to list', 'فہرست پر واپس')}</button>
      {active ? renderDetail(active) : <p className="split-none">{emptyDetail}</p>}
    </section>
  </div>;
}

/** Step flow for a request: numbered by stage with the stage icon, the current step marked by text as well as shape. */
export function StepFlow({ label, steps, current }: { label: string; steps: { icon: StageIconName; label: string; note?: string }[]; current: number }) {
  const { t } = useLanguage();
  return <div className="yf-dispatch-thread" aria-label={label}>
    <ol>{steps.map((step, i) => {
      const state = stageState(i, current);
      return <li key={step.label} className={i <= current ? 'done' : ''} aria-current={state === 'current' ? 'step' : undefined}>
        <StageIcon name={step.icon} state={state} />
        <strong>{step.label}</strong>
        <small>{step.note ?? (state === 'done' ? t('Done', 'مکمل') : state === 'current' ? t('Now', 'اب') : t('Waiting', 'منتظر'))}</small>
      </li>;
    })}</ol>
  </div>;
}
