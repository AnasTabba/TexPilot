import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Boxes, Check, ChevronDown, LoaderCircle, RefreshCw, Search, X } from 'lucide-react';
import { inventoryRequest } from '../../shared/session';
import type { RollLot } from './roll-store';

type T = (en: string, ur?: string) => string;

/** One stock batch as the picker shows it. */
export type StockLotOption = { id: string; code: string; product: string; supplier: string };

type Workspace = {
  lots: { id: string; batch: string; product_id: string; supplier?: string | null }[];
  products: { id: string; name: string }[];
};

// The factory's stock batches, read once per visit from the same workspace read the factory pages use.
// The scanner is signed in with the same session, so no new endpoint is needed. A failed read is not kept,
// so the next open tries again.
let reading: Promise<StockLotOption[]> | null = null;
export function readStockLots(): Promise<StockLotOption[]> {
  if (!reading) {
    reading = inventoryRequest<Workspace>('/workspace').then(w => {
      const names = new Map((w.products ?? []).map(p => [p.id, p.name]));
      return (w.lots ?? []).filter(l => l && l.id && l.batch).map(l => ({
        id: l.id, code: String(l.batch), product: names.get(l.product_id) ?? '', supplier: l.supplier ?? '',
      }));
    });
    reading.catch(() => { reading = null; });
  }
  return reading;
}

const SHOWN = 8;
const fold = (s: string) => s.toLocaleLowerCase().replace(/\s+/g, ' ').trim();

/** "Stock batch": a row that opens a searchable list of the factory's batches. Without a connection to the
 * factory it falls back to typing the batch number by hand. Optional: a roll needs no batch. */
export function LotPicker({ t, value, onChange }: { t: T; value: RollLot | null; onChange: (lot: RollLot | null) => void }) {
  const [open, setOpen] = useState(false);
  const [lots, setLots] = useState<StockLotOption[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [typed, setTyped] = useState('');
  const [attempt, setAttempt] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    let live = true;
    setFailed(false);
    readStockLots().then(v => { if (live) setLots(v); }).catch(() => { if (live) { setLots(null); setFailed(true); } });
    return () => { live = false; };
  }, [open, attempt]);
  useEffect(() => { if (open && lots) search.current?.focus({ preventScroll: true }); }, [open, lots]);

  const matches = useMemo(() => {
    if (!lots) return [];
    const q = fold(query);
    return q ? lots.filter(l => fold(`${l.code} ${l.product} ${l.supplier}`).includes(q)) : lots;
  }, [lots, query]);
  const exact = matches.some(l => fold(l.code) === fold(query));

  function pick(lot: RollLot | null) {
    onChange(lot);
    setOpen(false);
    setQuery('');
    setTyped('');
  }
  const typedLot = (code: string): RollLot => ({ id: null, code: code.trim().slice(0, 80) });

  return (
    <div className="sc-row-details rl-lot" data-open={open || undefined}>
      <button type="button" className="sc-row" aria-expanded={open} aria-controls={`${id}-body`} onClick={() => setOpen(v => !v)}>
        <span className="sc-row-icon" aria-hidden="true"><Boxes size={19} /></span>
        <span className="sc-row-text">
          <strong>{t('Stock batch', 'اسٹاک بیچ')}</strong>
          <small>{value
            ? <><bdi>{value.code}</bdi>{value.product ? <> · <bdi>{value.product}</bdi></> : null}{value.id ? null : <> · {t('typed by hand', 'ہاتھ سے لکھا')}</>}</>
            : t('Optional. Links this roll to a batch in stock.', 'اختیاری۔ اس رول کو اسٹاک کے کسی بیچ سے جوڑتا ہے۔')}</small>
        </span>
        <ChevronDown size={20} className="sc-row-chevron" aria-hidden="true" />
      </button>
      {open && (
        <div className="sc-row-body rl-lot-body" id={`${id}-body`}>
          {failed ? (
            <>
              <label className="rl-field">
                <span>{t('Batch / lot no.', 'بیچ / لاٹ نمبر')}</span>
                <input value={typed} onChange={e => setTyped(e.target.value)} placeholder="24-118" autoComplete="off" dir="auto" maxLength={80} />
                <small>{t('The stock list could not be reached, so type the batch number.', 'اسٹاک کی فہرست تک رسائی نہیں ہو سکی، اس لیے بیچ نمبر لکھیں۔')}</small>
              </label>
              <div className="rl-lot-actions">
                <button type="button" className="sc-pill is-ink is-small" disabled={!typed.trim()} onClick={() => pick(typedLot(typed))}>
                  <Check size={16} aria-hidden="true" />{t('Use this batch', 'یہ بیچ لیں')}
                </button>
                <button type="button" className="rl-link" onClick={() => setAttempt(a => a + 1)}>
                  <RefreshCw size={16} aria-hidden="true" />{t('Try the list again', 'فہرست دوبارہ آزمائیں')}
                </button>
              </div>
            </>
          ) : !lots ? (
            <p className="rl-loading is-inline"><LoaderCircle className="spin" size={18} aria-hidden="true" />{t('Loading stock batches…', 'اسٹاک بیچ لوڈ ہو رہے ہیں…')}</p>
          ) : (
            <>
              <label className="rl-lot-search">
                <Search size={18} aria-hidden="true" />
                <span className="rl-sr">{t('Search batches', 'بیچ تلاش کریں')}</span>
                <input ref={search} type="search" value={query} onChange={e => setQuery(e.target.value)} autoComplete="off" dir="auto"
                  placeholder={t('Batch no. or material', 'بیچ نمبر یا میٹیریل')} aria-controls={`${id}-list`} />
              </label>
              {matches.length > 0 ? (
                <ul className="rl-lot-list" id={`${id}-list`} aria-label={t('Stock batches', 'اسٹاک بیچ')}>
                  {matches.slice(0, SHOWN).map(l => {
                    const on = value?.id === l.id;
                    return (
                      <li key={l.id}>
                        <button type="button" className="rl-lot-opt" aria-pressed={on}
                          onClick={() => pick({ id: l.id, code: l.code, ...(l.product ? { product: l.product } : {}) })}>
                          <span className="rl-lot-opt-text">
                            <strong><bdi>{l.code}</bdi></strong>
                            {(l.product || l.supplier) && <small><bdi>{[l.product, l.supplier].filter(Boolean).join(' · ')}</bdi></small>}
                          </span>
                          {on && <Check size={18} aria-hidden="true" />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="rl-hint is-start">{lots.length ? t('No batch matches that.', 'اس سے کوئی بیچ نہیں ملتا۔') : t('No batches in stock yet.', 'ابھی اسٹاک میں کوئی بیچ نہیں۔')}</p>
              )}
              {matches.length > SHOWN && <p className="rl-hint is-start">{t(`${matches.length - SHOWN} more. Type to narrow the list.`, `${matches.length - SHOWN} مزید۔ فہرست چھوٹی کرنے کے لیے لکھیں۔`)}</p>}
              {query.trim() && !exact && (
                <button type="button" className="rl-link" onClick={() => pick(typedLot(query))}>
                  {t(`Use “${query.trim()}” as typed`, `“${query.trim()}” ویسے ہی لیں جیسا لکھا`)}
                </button>
              )}
            </>
          )}
          {value && (
            <button type="button" className="rl-link" onClick={() => pick(null)}>
              <X size={16} aria-hidden="true" />{t('Remove the batch', 'بیچ ہٹائیں')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
