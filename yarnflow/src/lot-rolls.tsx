import { useEffect, useState } from 'react';
import { dateFormat, numberFormat } from './shared/intl.ts';
import { ChevronRight } from 'lucide-react';
import { useLanguage } from './shared/i18n';
import { readLotRolls, type LotRoll } from './scanner/inspection';
import './lot-rolls.css';

const one = (n: number) => numberFormat('en', { maximumFractionDigits: 1, minimumFractionDigits: 1 }).format(n);
const metres = (n: number) => numberFormat('en', { maximumFractionDigits: 1 }).format(n);

/** The batch page's "Rolls inspected": fabric rolls linked to this stock batch, saved to the factory from any phone and
 * on this phone, with the grade counted on the phone that inspected them. When the factory cannot answer (no signal, or
 * rolls cannot be saved there yet) it lists this phone's rolls, as before. With none linked, nothing shows. */
export function LotRolls({ lot }: { lot: { id: string; batch: string } }) {
  const { t, language } = useLanguage();
  const [rolls, setRolls] = useState<LotRoll[]>([]);
  const [factory, setFactory] = useState(false);

  useEffect(() => {
    let live = true;
    const read = () => {
      void readLotRolls(lot).then(v => { if (live) { setRolls(v.rolls); setFactory(v.factory); } }).catch(() => { if (live) { setRolls([]); setFactory(false); } });
    };
    read();
    // Back from the scanner tab after linking or grading a roll: read again.
    const again = () => { if (!document.hidden) read(); };
    document.addEventListener('visibilitychange', again);
    window.addEventListener('pageshow', again);
    return () => { live = false; document.removeEventListener('visibilitychange', again); window.removeEventListener('pageshow', again); };
  }, [lot.id, lot.batch]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!rolls.length) return null;
  const day = (time: number) => dateFormat(language === 'ur' ? 'ur-PK' : 'en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short' }).format(time);
  const gradeText = (g: LotRoll['grade']) => g === 'R' ? t('Reject', 'مسترد') : g;
  return <section className="bp-card lr" aria-labelledby={`lr-${lot.id}`}>
    <h3 id={`lr-${lot.id}`}>{t('Rolls inspected', 'جانچے گئے رول')}<span>{rolls.length}</span></h3>
    <p className="lr-sub">{factory
      ? t('Fabric rolls linked to this batch, saved to the factory from any phone.', 'اس بیچ سے جڑے کپڑے کے رول، کسی بھی فون سے فیکٹری میں محفوظ۔')
      : t('Fabric rolls linked to this batch on this phone.', 'اس فون پر اس بیچ سے جڑے کپڑے کے رول۔')}</p>
    <ul className="lr-list">
      {rolls.map(r => <li key={r.id}>
        <a className="lr-roll" href={`/scan#rolls/${encodeURIComponent(r.id)}${r.status === 'done' ? '/report' : ''}`}>
          <span className="lr-grade" data-grade={r.grade} aria-hidden="true">{gradeText(r.grade)}</span>
          <span className="lr-text">
            <strong><bdi>{t(`Roll ${r.rollNo}`, `رول ${r.rollNo}`)}</bdi>{r.fabric ? <>, <bdi>{r.fabric}</bdi></> : null}</strong>
            <small>
              <span className="yf-sr-only">{t(`Grade ${gradeText(r.grade)}`, `گریڈ ${gradeText(r.grade)}`)}, </span>
              <bdi dir="ltr">{metres(r.lengthM)} m</bdi>, <bdi dir="ltr">{one(r.per100yd2)}</bdi> {t('pts / 100 yd²', 'پوائنٹس / 100 مربع گز')}, {r.status === 'open' ? t('In progress', 'جاری') : day(r.updatedAt)}
              {r.sample && <>, {t('Sample', 'نمونہ')}</>}
            </small>
          </span>
          <ChevronRight size={18} className="lr-chevron" aria-hidden="true" />
        </a>
      </li>)}
    </ul>
  </section>;
}
