import { useLanguage } from './shared/i18n';

/** The batch's 70 x 40 mm sticker (print.css, `@page label`): its QR (`YF:<batch id>`, read by Scan on any phone), the
 * material, the batch number and the factory, so a sticker that has come off can be put back on the right goods. */
export function BatchLabel({ qr, factory, material, batch, sku, code }: { qr: string; factory: string; material: string; batch: string; sku: string; code: string }) {
  const { t, language } = useLanguage();
  return <div className="pl-label" lang={language} dir={language === 'ur' ? 'rtl' : 'ltr'}>
    <img className="pl-qr" src={qr} alt="" />
    <div className="pl-text">
      <span className="pl-kicker"><bdi>{factory}</bdi></span>
      <span className="pl-name"><bdi>{material}</bdi></span>
      <span className="pl-small">{t('Batch', 'بیچ')}</span>
      <span className="pl-batch"><bdi>{batch}</bdi></span>
      {sku && <span className="pl-small"><bdi dir="ltr">{sku}</bdi></span>}
      <span className="pl-small"><bdi dir="ltr">{code}</bdi></span>
    </div>
  </div>;
}
