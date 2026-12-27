import { Fragment, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { withoutIsolates } from './shared/bidi';
import { displayText } from './shared/display-text';
import { ItemBoundary } from './shared/render-boundary';
import { ArrowLeft, BadgeCheck, ClipboardList, FileCheck, FileText, Gavel, ImageOff, Inbox, PackageCheck, RefreshCw, ScanSearch, Search, Truck, type LucideIcon } from 'lucide-react';
import { useLanguage } from './shared/i18n';
import { stageState, type StageIconName } from './iso/StageIcons';
import './sales-ui.css';

export type SplitTab = { id: string; label: string; count?: number };
/** `figure`: an optional key number (a weight, say) shown in its own column so the figures of the rows line up. */
export type SplitItem = { id: string; title: string; meta: string; status?: ReactNode; text?: string; figure?: ReactNode };

/** The phone layout: the list and the record are two pages (the same breakpoint as sales-ui.css). */
const PHONE = '(max-width: 860px)';
function usePhoneLayout() {
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia(PHONE).matches);
  useEffect(() => {
    const query = window.matchMedia(PHONE), change = () => setPhone(query.matches);
    query.addEventListener('change', change); change();
    return () => query.removeEventListener('change', change);
  }, []);
  return phone;
}

// A reference code such as "RFQ-2026-0012", "INV-2026-0001" or "SO-2026-4C0D1C8E": capitals or digits joined by hyphens.
const CODE = /[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+/g;
/** Text with each reference code kept on one line: a browser may otherwise break "RFQ-2026-" / "0012" at a hyphen. */
function codes(text: string, at: string): ReactNode[] {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(CODE)) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    parts.push(<span key={`${at}:${match.index}`} className="split-code">{match[0]}</span>);
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}
/** Each isolated value (shared/bidi isolate, "Combed cotton Ne 30/1") becomes its own <bdi>: on an Urdu line it moves to the
 * next line whole (sales-ui.css), instead of splitting so that half of it reads on the far side of an order number. */
export function keepCodes(value: string): ReactNode {
  // Typed as text, but it comes from the server: a missing reference or name shows as nothing, not a blank app.
  const text = displayText(value);
  if (!text.includes('\u2068') && !text.match(CODE)) return text;
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(/\u2068([^\u2068\u2069]*)\u2069/g)) {
    if (match.index > last) parts.push(...codes(text.slice(last, match.index), `t${last}`));
    parts.push(<bdi key={`b${match.index}`} className="split-value">{codes(match[1], `b${match.index}`)}</bdi>);
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(...codes(text.slice(last), `t${last}`));
  return <>{parts.map((part, i) => <Fragment key={i}>{part}</Fragment>)}</>;
}

function SplitRow({ item, current, onSelect }: { item: SplitItem; current: boolean; onSelect: (id: string) => void }) {
  return <button type="button" className={item.figure != null ? 'split-row has-figure' : 'split-row'} data-split-id={item.id} aria-current={current ? 'true' : undefined} onClick={() => onSelect(item.id)}>
    <span className="split-row-text"><strong>{keepCodes(item.title)}</strong><small>{keepCodes(item.meta)}</small></span>
    {item.figure != null && <span className="split-row-figure">{item.figure}</span>}
    {item.status && <span className="split-row-status">{item.status}</span>}
  </button>;
}
/** The screen's record, drawn as its own component so an error while drawing it stops at its ItemBoundary. */
function SplitDetail({ id, render }: { id: string; render: (id: string) => ReactNode }) { return <>{render(id)}</>; }

/** Filterable list on the left, the selected record on the right. On phones the list and the record are two pages:
 * the record opens under the top bar with a Back button, and its main button stays above the bottom bar (sales-ui.css).
 * Every screen on it behaves the same way:
 * - the filter buttons wrap onto a second line on a narrow screen, so every list and its count stays in sight;
 * - Refresh (`onRefresh`) sits under the list, centred; `foot` adds anything else there;
 * - an empty list says what it waits for or what to do (`empty`) and carries the button for it (`emptyAction`);
 * - a row is the title, one line of detail, the key figure at the end and the status in words under them;
 * - opening a record moves focus to its heading; Back returns focus to the row it came from.
 * `head`: an optional block above the filters (a total, the list's main button).
 * `tabsLabel` names the filter buttons when they are not the list itself (stages of one flow); it defaults to `label`. */
export function SplitView({ label, tabsLabel, head, foot, onRefresh, refreshing, tabs, tab, onTab, items, selectedId, onSelect, renderDetail, empty, emptyAction, emptyDetail }: {
  label: string; tabsLabel?: string; head?: ReactNode; foot?: ReactNode; onRefresh?: () => void; refreshing?: boolean;
  tabs?: SplitTab[]; tab?: string; onTab?: (id: string) => void;
  items: SplitItem[]; selectedId: string; onSelect: (id: string) => void;
  renderDetail: (id: string) => ReactNode; empty: string; emptyAction?: ReactNode; emptyDetail: string;
}) {
  const { t } = useLanguage();
  const phone = usePhoneLayout();
  const [query, setQuery] = useState('');
  const detailRef = useRef<HTMLElement>(null), listRef = useRef<HTMLDivElement>(null), lastOpened = useRef('');
  const needle = query.trim().toLowerCase();
  const shown = needle ? items.filter(item => withoutIsolates(`${item.title} ${item.meta} ${item.text ?? ''}`).toLowerCase().includes(needle)) : items;
  // Desktop always shows a record (the first one by default); a phone only opens one on an explicit choice, so no
  // row there is marked as the open one until it is.
  const active = selectedId || shown[0]?.id || '';
  const marked = phone ? selectedId : active;

  // Opening a record moves focus to its heading, so keyboard and screen reader users land on what opened; Back moves
  // it to the row the record came from. Desktop's default first record is not "opened" and takes no focus.
  useEffect(() => {
    let frame = 0, retry = 0;
    if (selectedId) {
      // On a phone the record is its own page: it starts at the top, with Back under the top bar.
      if (selectedId !== lastOpened.current && window.matchMedia(PHONE).matches) window.scrollTo({ top: 0 });
      lastOpened.current = selectedId;
      const focusHeading = (again: boolean) => {
        const heading = detailRef.current?.querySelector<HTMLElement>('h2, h3') ?? (again ? null : detailRef.current);
        if (!heading) { retry = window.setTimeout(() => focusHeading(false), 300); return; }
        if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
        heading.focus({ preventScroll: true });
      };
      frame = requestAnimationFrame(() => focusHeading(true));
    } else if (lastOpened.current) {
      const id = lastOpened.current;
      lastOpened.current = '';
      frame = requestAnimationFrame(() => {
        const row = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-split-id]') ?? [])].find(element => element.dataset.splitId === id);
        row?.focus();
      });
    }
    return () => { cancelAnimationFrame(frame); window.clearTimeout(retry); };
  }, [selectedId]);

  // Up and down arrows move between rows (Enter opens one), as in a desktop mail list; Tab still walks every row.
  function moveInList(event: KeyboardEvent<HTMLOListElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-split-id]')];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    const next = rows[at + (event.key === 'ArrowDown' ? 1 : -1)];
    if (next) { event.preventDefault(); next.focus(); }
  }

  // The total or main button (`head`) and the filters sit above the list and the record together: on a desktop they run
  // across the page in one line instead of wrapping to three or four rows in the list column; on a phone they stay
  // above the list as before.
  return <div className={`yf-split${selectedId ? ' has-detail' : ''}${shown.length ? '' : ' is-empty'}`}>
    {(head || (tabs && tabs.length > 0)) && <div className="split-top">
      {head}
      {tabs && tabs.length > 0 && <div className="split-tabs" role="group" aria-label={tabsLabel ?? label}>
        {tabs.map(item => <button key={item.id} type="button" aria-pressed={item.id === tab} onClick={() => onTab?.(item.id)}>
          {item.label}{item.count !== undefined && <span className="split-count">{item.count}</span>}
        </button>)}
      </div>}
    </div>}
    <div className="split-list-pane" ref={listRef}>
      <div className="split-search">
        <Search size={18} aria-hidden="true" />
        <input type="search" value={query} onChange={event => setQuery(event.target.value)} aria-label={t('Search this list', 'اس فہرست میں تلاش کریں')} placeholder={t('Search', 'تلاش')} />
      </div>
      {shown.length ? <ol className="split-list" aria-label={label} onKeyDown={moveInList}>{shown.map(item => <li key={item.id}>
        <ItemBoundary name="list row"><SplitRow item={item} current={item.id === marked} onSelect={onSelect} /></ItemBoundary>
      </li>)}</ol>
        : <div className="split-none split-empty">
          <Inbox size={28} aria-hidden="true" />
          <p>{needle ? t('Nothing matches this search.', 'اس تلاش سے کچھ نہیں ملا۔') : empty}</p>
          {needle ? <button type="button" className="button" onClick={() => setQuery('')}>{t('Clear search', 'تلاش صاف کریں')}</button> : emptyAction}
        </div>}
      {(foot || onRefresh) && <div className="split-foot">
        {foot}
        {onRefresh && <button type="button" className="button split-refresh" disabled={refreshing} onClick={onRefresh}>
          <RefreshCw size={18} aria-hidden="true" />{refreshing ? t('Refreshing…', 'تازہ ہو رہا ہے…') : t('Refresh', 'تازہ کریں')}
        </button>}
      </div>}
    </div>
    <section className="split-detail" ref={detailRef} tabIndex={-1} aria-label={t('Selected record', 'منتخب ریکارڈ')}>
      <button type="button" className="button split-back" onClick={() => onSelect('')}><ArrowLeft size={18} aria-hidden="true" />{t('Back to list', 'فہرست پر واپس')}</button>
      {/* A record that cannot be drawn says so here; the list and Back to list keep working. */}
      {active ? <ItemBoundary resetKey={active} name="record"><SplitDetail id={active} render={renderDetail} /></ItemBoundary> : <p className="split-none">{emptyDetail}</p>}
    </section>
  </div>;
}

/** A record photo as a thumbnail that opens the full picture. One that cannot load shows a marked placeholder in
 * words ("Photo did not load") instead of an empty grey square; its description stays for screen readers. */
export function RecordPhoto({ src, alt, size = 88 }: { src: string; alt: string; size?: number }) {
  const { t } = useLanguage();
  const [failed, setFailed] = useState('');
  if (failed === src) return <span className="split-photo-failed" role="img" aria-label={`${alt}. ${t('Photo did not load', 'تصویر لوڈ نہیں ہوئی')}`} style={{ inlineSize: size, blockSize: size }}>
    <ImageOff size={22} aria-hidden="true" /><span aria-hidden="true">{t('Photo did not load', 'تصویر لوڈ نہیں ہوئی')}</span>
  </span>;
  return <a href={src} target="_blank" rel="noreferrer"><img src={src} alt={alt} width={size} height={size} loading="lazy" onError={() => setFailed(src)} /></a>;
}

/** The line icon for each stage: the same icon family as the rest of the app (lucide), not the isometric stage art. */
const stepIcon: Record<StageIconName, LucideIcon> = {
  rfq: FileText, request: ClipboardList, bid: Gavel, po: FileCheck, incoming: Truck, inspect: ScanSearch, approve: BadgeCheck, dispatch: Truck, deliver: PackageCheck,
};

/** Step flow for a request: each stage a round marker with its icon, joined by a rule, the current step marked by text
 * as well as shape. Done steps are filled in ink, the current one in peach, waiting ones are hollow (23 Dec: the
 * isometric art showed waiting steps as solid dark blocks and done ones as pale grey, so it read backwards). On a
 * phone the steps run down the card as a timeline; on a wider screen across it. */
export function StepFlow({ label, steps, current }: { label: string; steps: { icon: StageIconName; label: string; note?: string }[]; current: number }) {
  const { t } = useLanguage();
  return <div className="yf-dispatch-thread" role="group" aria-label={label}>
    <ol style={{ '--steps': steps.length } as CSSProperties}>{steps.map((step, i) => {
      const state = stageState(i, current);
      const Icon = stepIcon[step.icon];
      return <li key={step.label} className={`st-${state}${i <= current ? ' done' : ''}`} aria-current={state === 'current' ? 'step' : undefined}>
        <span className="yf-step-node" aria-hidden="true"><Icon size={20} strokeWidth={2} /></span>
        <strong>{step.label}</strong>
        <small>{step.note ?? (state === 'done' ? t('Done', 'مکمل') : state === 'current' ? t('Now', 'اب') : t('Waiting', 'منتظر'))}</small>
      </li>;
    })}</ol>
  </div>;
}
