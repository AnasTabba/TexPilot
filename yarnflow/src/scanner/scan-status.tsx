import { useEffect, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { useLanguage } from '../shared/i18n';

export function useSlowScanner(busy: boolean) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!busy) { setSlow(false); return; }
    const timer = setTimeout(() => setSlow(true), 5000);
    return () => clearTimeout(timer);
  }, [busy]);
  return busy && slow;
}

export function ScanProgress({ slow, opening = false }: { slow: boolean; opening?: boolean }) {
  const { t } = useLanguage();
  const waking = opening || slow;
  return <p className="texpilot-progress" role="status"><LoaderCircle className="spin" size={18} aria-hidden="true" />{waking
    ? <span>{t('Waking the scanner, this can take up to a minute', 'اسکینر کو جگایا جا رہا ہے، اس میں ایک منٹ تک لگ سکتا ہے')}{opening && <span className="texpilot-wake-bar" aria-hidden="true" />}</span>
    : t('Analyzing photo…', 'تصویر کا تجزیہ ہو رہا ہے…')}</p>;
}
