import { useEffect, useState } from 'react';
import { once } from './shared/intl.ts';
import { ChevronRight, PauseCircle, Plus, Truck } from 'lucide-react';
import { isolate } from './shared/bidi';
import { useLanguage } from './shared/i18n';
import { inventoryRequest } from './inventory-client';
import { kg } from './figures';
import type { Dispatch } from './dispatch-day';
import './home-loads.css';

const whenFormat = once(() => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
const when = (time: number) => whenFormat().format(time).replace(/ /g, '\u00a0');

/** Home for the dispatch clerk (22 Dec): trucks on the road waiting for "delivered", loads on hold, and New dispatch.
 * Loads ready to go come as "Dispatch approved" rows above, from the notices. */
export function HomeLoads() {
  const { t, language } = useLanguage();
  const [rows, setRows] = useState<Dispatch[] | null>(null);
  useEffect(() => {
    let live = true;
    inventoryRequest<{ dispatches: Dispatch[] }>('/erp/dispatch').then(data => { if (live) setRows(data.dispatches); }).catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, []);
  const v = (text: string) => (language === 'ur' ? isolate(text) : text);
  const way = (rows ?? []).filter(row => row.status === 'dispatched').sort((a, b) => (a.dispatched_at ?? 0) - (b.dispatched_at ?? 0));
  const held = (rows ?? []).filter(row => row.status === 'on_hold');
  const card = (row: Dispatch, title: string, detail: string, status: string, held: boolean) => <li key={row.id}>
    <a className="wh-act" href={`#/dispatches/${row.status}/${row.id}`}>
      <span className="wh-act-tile" aria-hidden="true">{held ? <PauseCircle size={20} /> : <Truck size={20} />}</span>
      <span className="wh-act-copy"><strong>{title}</strong><small>{detail}</small></span>
      <span className="wh-act-status"><span className="wh-act-dot" aria-hidden="true" />{status}</span>
      <span className="wh-act-go" aria-hidden="true"><ChevronRight size={16} strokeWidth={2.4} className="home-flip" /></span>
    </a></li>;
  return <section className="home-loads" aria-labelledby="home-loads-title">
    <div className="home-head"><h2 id="home-loads-title">{t('Your loads', 'آپ کا مال')}</h2></div>
    {(way.length > 0 || held.length > 0) && <ul className="wh-act-list">
      {way.map(row => card(row, t(`${row.buyer_name}: ${kg(row.grams)} on the way`, `${v(row.buyer_name)}: ${v(kg(row.grams))} راستے میں`),
        [row.vehicle && v(row.vehicle), row.dispatched_at && t(`left ${when(row.dispatched_at)}`, `روانگی ${v(when(row.dispatched_at))}`)].filter(Boolean).join(' · '),
        t('Confirm delivery', 'ترسیل کی تصدیق کریں'), false))}
      {held.map(row => card(row, t(`${row.buyer_name}: ${kg(row.grams)} on hold`, `${v(row.buyer_name)}: ${v(kg(row.grams))} روکا ہوا`), row.hold_reason ?? '', t('Ask again', 'دوبارہ منظوری مانگیں'), true))}
    </ul>}
    {rows !== null && !way.length && !held.length && <p className="home-loads-none">{t('No truck is on the road and nothing is on hold.', 'کوئی گاڑی راستے میں نہیں اور کچھ روکا ہوا نہیں۔')}</p>}
    <a className="button primary home-loads-new" href="#/new-dispatch"><Plus size={20} aria-hidden="true" />{t('New dispatch', 'نئی ڈسپیچ')}</a>
  </section>;
}
