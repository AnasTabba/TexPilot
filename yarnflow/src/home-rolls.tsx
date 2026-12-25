import { useEffect, useId, useState, type FormEvent } from 'react';
import { numberFormat } from './shared/intl.ts';
import { useKeptDraft } from './shared/kept-draft';
import { ChevronRight, Info, ScanLine } from 'lucide-react';
import { useLanguage } from './shared/i18n';
import { CUT_PER_FAULT_M, readRollTally, type RollTally } from './scanner/inspection';
import './home-rolls.css';

/** The price per metre the user typed on this card. Never a default: with none set, no money figure is shown. */
const PRICE_KEY = 'tp-home-cloth-price-per-m';
function savedPrice(): number | null {
  try { const v = Number(localStorage.getItem(PRICE_KEY)); return Number.isFinite(v) && v > 0 ? v : null; } catch { return null; }
}

const metres = (n: number) => numberFormat('en', { maximumFractionDigits: n >= 100 ? 0 : 1 }).format(n);
const whole = (n: number) => numberFormat('en').format(n);

/** Rupees the way a Karachi mill reads them: "1.9 lakh", "1.35 crore"; smaller sums with lakh grouping. */
function Rupees({ value }: { value: number }) {
  const { t } = useLanguage();
  const exact = numberFormat('en-IN', { maximumFractionDigits: 0 }).format(value);
  if (value >= 100000) {
    const crore = value >= 10000000;
    const short = numberFormat('en-IN', { maximumFractionDigits: 2 }).format(value / (crore ? 10000000 : 100000));
    return <><span className="hr-unit">Rs</span> <bdi title={`PKR ${exact}`}>{short}</bdi> <span className="hr-unit">{crore ? t('crore', 'کروڑ') : t('lakh', 'لاکھ')}</span><span className="ui-sr-only"> (PKR {exact})</span></>;
  }
  return <><span className="hr-unit">Rs</span> <bdi>{exact}</bdi></>;
}

/** Home's "Caught before cutting": what the rolls inspected add up to, saved to the factory from any phone plus this
 * phone's own. When the factory cannot answer it counts this phone's rolls, and says so. Real rolls only, never the
 * sample. With none yet, one calm line that opens a new roll. */
export function HomeRolls() {
  const { t } = useLanguage();
  const [tally, setTally] = useState<RollTally | null>(null);
  const [factory, setFactory] = useState(false);
  const [price, setPrice] = useState<number | null>(savedPrice);
  const [editing, setEditing] = useKeptDraft(`home.roll-price/editing`, false);
  const [draft, setDraft] = useKeptDraft(`home.roll-price/draft`, '');
  const [bad, setBad] = useState(false);
  const id = useId();

  useEffect(() => {
    let live = true;
    const read = () => {
      void readRollTally().then(v => { if (live) { setTally(v.tally); setFactory(v.factory); } })
        .catch(() => { if (live) { setTally({ rolls: 0, metres: 0, faults: 0, flaggedM: 0 }); setFactory(false); } });
    };
    read();
    // Back from inspecting a roll in the other tab: count again.
    const again = () => { if (!document.hidden) read(); };
    document.addEventListener('visibilitychange', again);
    window.addEventListener('pageshow', again);
    return () => { live = false; document.removeEventListener('visibilitychange', again); window.removeEventListener('pageshow', again); };
  }, []);

  if (!tally) return null;
  if (tally.rolls === 0) {
    return <a className="hr hr-empty" href="/scan#rolls/new">
      <span className="hr-empty-tile" aria-hidden="true"><ScanLine size={20} /></span>
      <span className="hr-empty-text"><strong>{t('Inspect a roll', 'رول جانچیں')}</strong><small>{t('Faults you catch before cutting add up here.', 'کٹائی سے پہلے پکڑی گئی خرابیاں یہاں جمع ہوں گی۔')}</small></span>
      <ChevronRight size={18} className="hr-flip" aria-hidden="true" />
    </a>;
  }

  function startEdit() { setDraft(price ? String(price) : ''); setBad(false); setEditing(true); }
  function submit(e: FormEvent) {
    e.preventDefault();
    const v = Number(draft.replace(/,/g, '').trim());
    if (!(v > 0 && v < 1000000)) { setBad(true); return; }
    try { localStorage.setItem(PRICE_KEY, String(v)); } catch { /* this visit only */ }
    setPrice(v); setEditing(false); setDraft('');
  }
  function remove() {
    try { localStorage.removeItem(PRICE_KEY); } catch { /* nothing kept */ }
    setPrice(null); setEditing(false); setDraft('');
  }

  const cut = String(CUT_PER_FAULT_M);
  const scope = factory ? t('Whole factory', 'پوری فیکٹری') : t('On this phone', 'اس فون پر');
  // The rupee figure uses the metres as shown, so the sum on the card adds up.
  const shownM = Number(metres(tally.flaggedM).replace(/,/g, ''));
  const value = price ? shownM * price : null;
  return <section className="hr hr-card" aria-labelledby={`${id}-title`}>
    <div className="home-figures-head">
      <h2 id={`${id}-title`}>{t('Caught before cutting', 'کٹائی سے پہلے پکڑی گئیں')}</h2>
      <span className="hf-period">{scope}</span>
    </div>
    <dl className="hr-figures">
      <div><dt>{t('Rolls inspected', 'جانچے گئے رول')}</dt><dd dir="ltr">{whole(tally.rolls)}</dd></div>
      <div><dt>{t('Metres inspected', 'جانچے گئے میٹر')}</dt><dd dir="ltr">{metres(tally.metres)}<small>m</small></dd></div>
      <div><dt>{t('Faults confirmed', 'تصدیق شدہ خرابیاں')}</dt><dd dir="ltr">{whole(tally.faults)}</dd></div>
      <div className="hr-flagged"><dt>{t('Metres flagged', 'نشان زد میٹر')}</dt><dd dir="ltr">{metres(tally.flaggedM)}<small>m</small></dd></div>
    </dl>
    <div className="hr-side">
      {value !== null && !editing && <p className="hr-value">
        <span>{t('Cloth flagged, at your price', 'نشان زد کپڑا، آپ کی قیمت پر')}</span>
        <strong dir="ltr">≈ <Rupees value={value} /></strong>
      </p>}
      {editing ? <form className="hr-price" onSubmit={submit} noValidate>
        <label htmlFor={`${id}-price`}>{t('Price per metre (Rs)', 'فی میٹر قیمت (روپے)')}</label>
        <div className="hr-price-row">
          <input id={`${id}-price`} inputMode="decimal" dir="ltr" value={draft} onChange={e => { setDraft(e.target.value); setBad(false); }} placeholder="640"
            autoComplete="off" aria-invalid={bad || undefined} aria-describedby={bad ? `${id}-price-err` : undefined} autoFocus />
          <button type="submit" className="hr-pill is-ink">{t('Save', 'محفوظ کریں')}</button>
          <button type="button" className="hr-pill" onClick={() => { setEditing(false); setDraft(''); }}>{t('Cancel', 'منسوخ')}</button>
        </div>
        {bad && <small id={`${id}-price-err`} className="hr-error">{t('Enter a price above zero.', 'صفر سے زیادہ قیمت لکھیں۔')}</small>}
        {price && <button type="button" className="hr-link" onClick={remove}>{t('Remove the price', 'قیمت ہٹائیں')}</button>}
      </form> : <button type="button" className="hr-link hr-price-btn" onClick={startEdit}>
        {price ? t(`Price Rs ${whole(price)} per metre, Change`, `قیمت ${whole(price)} روپے فی میٹر، بدلیں`) : t('Add a price per metre to see a rupee value', 'روپوں میں قیمت دیکھنے کے لیے فی میٹر قیمت لکھیں')}
      </button>}
    </div>
    <details className="hr-how">
      <summary><Info size={17} aria-hidden="true" />{t('How metres flagged is counted', 'نشان زد میٹر کیسے گنے جاتے ہیں')}</summary>
      <p>{t(`Metres flagged = ${cut} m of cloth around each confirmed fault, or the fault’s measured length if that is longer. Where those stretches overlap, they count once.`,
        `نشان زد میٹر = ہر تصدیق شدہ خرابی کے گرد ${cut} میٹر کپڑا، یا خرابی کی ناپی گئی لمبائی اگر وہ زیادہ ہو۔ جہاں یہ حصے ایک دوسرے پر آئیں، ایک ہی بار گنے جاتے ہیں۔`)}</p>
      <p className="hr-formula">
        <span>{scope}</span>
        <bdi>{t(`${whole(tally.faults)} faults: ${metres(tally.flaggedM)} m`, `${whole(tally.faults)} خرابیاں: ${metres(tally.flaggedM)} میٹر`)}</bdi>
        {price && value !== null && <bdi dir="ltr">{metres(tally.flaggedM)} m × Rs {whole(price)} = Rs {numberFormat('en-IN', { maximumFractionDigits: 0 }).format(value)}</bdi>}
      </p>
      <p>{t('Sample rolls are never counted. This is cloth caught before cutting, not money saved.', 'نمونے کے رول کبھی نہیں گنے جاتے۔ یہ کٹائی سے پہلے پکڑا گیا کپڑا ہے، بچائی گئی رقم نہیں۔')}</p>
    </details>
  </section>;
}
