import { useState } from 'react';
import { Download } from 'lucide-react';
import { useLanguage } from './shared/i18n';
import { money } from './PortalCommon';
import { factoryDate } from './sales-client';
import { downloadInvoicePdf, type InvoiceDocData } from './invoice-pdf';
import { PrintButton, PrintDoc, printDate, usePrintSheet } from './shared/print-sheet';
import './invoice.css';

const quantityText = (milli: number) => new Intl.NumberFormat('en', { maximumFractionDigits: 3 }).format(milli / 1000);
const gstLabel = (bp: number | null) => `${(bp ?? 0) / 100}%`;

/** Creates the PDF for one invoice and says so when that fails. */
export function PdfDownloadButton({ build, primary = false }: { build: () => InvoiceDocData | Promise<InvoiceDocData>; primary?: boolean }) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  const download = async () => {
    setBusy(true); setFailed(false);
    try { await downloadInvoicePdf(await build()); } catch { setFailed(true); } finally { setBusy(false); }
  };
  return <>
    <button className={`button${primary ? ' primary' : ''}`} onClick={() => void download()} disabled={busy}><Download size={18} aria-hidden="true" />{busy ? t('Preparing PDF…', 'PDF تیار ہو رہا ہے…') : t('Download PDF', 'PDF ڈاؤن لوڈ کریں')}</button>
    {failed && <p role="alert" className="live-error">{t('The PDF could not be created. Try again.', 'PDF نہیں بن سکا۔ دوبارہ کوشش کریں۔')}</p>}
  </>;
}

/** Paid, part paid or not paid yet, in words: a printed copy is often black and white. */
function invoiceState(doc: InvoiceDocData, t: (en: string, ur: string) => string) {
  if (doc.voidedAt !== null) return t('Void', 'منسوخ');
  if (doc.balanceMinor <= 0) return t('Paid', 'ادا شدہ');
  return doc.paidMinor + doc.creditedMinor > 0 ? t('Part paid', 'جزوی ادا شدہ') : t('Not paid yet', 'ابھی ادا نہیں ہوا');
}

/** The invoice on A4: the same figures as on screen, to the paisa, with the table header repeated on each page. */
export function InvoicePrint({ doc }: { doc: InvoiceDocData }) {
  const { t } = useLanguage();
  const facts: [string, string][] = [
    [t('Buyer order', 'خریدار کا آرڈر'), doc.orderReference || '—'], [t('Payment terms', 'ادائیگی کی شرائط'), doc.paymentTerms || '—'],
    [t('Credit days', 'ادھار کے دن'), doc.creditDays === null ? '—' : String(doc.creditDays)], [t('Due date', 'آخری تاریخ'), doc.dueAt === null ? '—' : printDate(doc.dueAt)],
  ];
  return <PrintDoc factory={doc.factoryName} title={t('Invoice', 'انوائس')} numberLabel={t('Invoice no.', 'انوائس نمبر')} number={doc.number}
    dateLabel={t('Issued', 'جاری')} date={doc.issuedAt} status={invoiceState(doc, t)} className="pd-invoice">
    <section className="pd-block pd-two">
      <div>
        <h2 className="pd-h2">{t('Bill to', 'بل بھیجا گیا')}</h2>
        <p className="pd-lines"><strong>{doc.buyer.name}</strong>{[doc.buyer.contact, doc.buyer.city, doc.buyer.email].filter(Boolean).map(line => <span key={line}><bdi>{line}</bdi></span>)}
          {doc.buyer.phone && <span><bdi dir="ltr">{doc.buyer.phone}</bdi></span>}</p>
      </div>
      <dl className="pd-totals pd-terms">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd><bdi>{value}</bdi></dd></div>)}</dl>
    </section>
    {doc.voidedAt !== null && <p className="pd-stamp">{t('VOID: this invoice is cancelled', 'منسوخ: یہ انوائس منسوخ ہے')}<small>{t('Voided', 'منسوخ')} <bdi>{printDate(doc.voidedAt)}</bdi>{doc.voidReason ? <>{t(', ', '، ')}<bdi>{doc.voidReason}</bdi></> : null}</small></p>}
    <table className="pd-table">
      <thead><tr><th>{t('Product', 'مصنوعات')}</th><th>{t('Type', 'قسم')}</th><th className="num">{t('Quantity', 'مقدار')}</th><th className="num">{t('Rate', 'شرح')}</th><th className="num">{t('Amount', 'رقم')}</th></tr></thead>
      <tbody>{doc.lines.map((line, index) => <tr key={index}>
        <td><bdi>{line.product}</bdi></td><td><bdi>{line.type}</bdi></td>
        <td className="num"><bdi>{quantityText(line.quantityMilli)} {line.unit}</bdi></td>
        <td className="num"><bdi>{money(line.priceMinor, doc.currency)}</bdi></td><td className="num"><bdi>{money(line.amountMinor, doc.currency)}</bdi></td>
      </tr>)}</tbody>
    </table>
    <dl className="pd-totals">
      {doc.subtotalMinor !== null && <div><dt>{t('Subtotal', 'ذیلی کل')}</dt><dd><bdi>{money(doc.subtotalMinor, doc.currency)}</bdi></dd></div>}
      {doc.taxMinor !== null && <div><dt>{t('GST', 'جی ایس ٹی')} (<bdi dir="ltr">{gstLabel(doc.taxRateBp)}</bdi>)</dt><dd><bdi>{money(doc.taxMinor, doc.currency)}</bdi></dd></div>}
      <div className="is-total"><dt>{t('Total due', 'کل واجب')}</dt><dd><bdi>{money(doc.totalMinor, doc.currency)}</bdi></dd></div>
      <div><dt>{t('Amount paid', 'ادا شدہ رقم')}</dt><dd><bdi>{money(doc.paidMinor, doc.currency)}</bdi></dd></div>
      {doc.creditedMinor > 0 && <div><dt>{t('Credit notes', 'کریڈٹ نوٹس')}</dt><dd><bdi>{money(doc.creditedMinor, doc.currency)}</bdi></dd></div>}
      <div className="is-total"><dt>{t('Balance', 'بقایا')}</dt><dd><bdi>{money(doc.balanceMinor, doc.currency)}</bdi></dd></div>
    </dl>
    <p className="pd-note">{t(`Terms: ${doc.paymentTerms || '—'}.`, `شرائط: ${doc.paymentTerms || '—'}۔`)}</p>
  </PrintDoc>;
}

/** The printable invoice for any invoice: PDF download, Print, and the document on screen. */
export function InvoiceDocument({ doc }: { doc: InvoiceDocData }) {
  const { t } = useLanguage();
  const { print, sheet } = usePrintSheet();
  return <section className="invoice-screen" aria-label={t('Invoice document', 'انوائس کی دستاویز')}>
    <div className="invoice-toolbar" role="group" aria-label={t('Invoice actions', 'انوائس کے کام')}>
      <PdfDownloadButton build={() => doc} primary />
      <PrintButton onPrint={() => void print()} />
    </div>
    {sheet(<InvoicePrint doc={doc} />)}
    <article className="invoice-doc">
      <header className="invoice-doc-head">
        <div><p className="invoice-kicker">{t('Invoice', 'انوائس')}</p><h3>{doc.factoryName}</h3></div>
        <div className="invoice-doc-number"><strong>{doc.number}</strong><span>{t('Issued', 'جاری')} {factoryDate(doc.issuedAt)}</span></div>
      </header>
      <div className="invoice-doc-grid">
        <div>
          <h4>{t('Bill to', 'بل بھیجا گیا')}</h4>
          <p><strong>{doc.buyer.name}</strong></p>
          {doc.buyer.contact && <p>{doc.buyer.contact}</p>}
          {doc.buyer.city && <p>{doc.buyer.city}</p>}
          {doc.buyer.email && <p>{doc.buyer.email}</p>}
          {doc.buyer.phone && <p dir="ltr">{doc.buyer.phone}</p>}
        </div>
        <dl className="invoice-doc-facts">
          <div><dt>{t('Buyer order', 'خریدار کا آرڈر')}</dt><dd>{doc.orderReference || '—'}</dd></div>
          <div><dt>{t('Payment terms', 'ادائیگی کی شرائط')}</dt><dd>{doc.paymentTerms || '—'}</dd></div>
          <div><dt>{t('Credit days', 'ادھار کے دن')}</dt><dd>{doc.creditDays ?? '—'}</dd></div>
          <div><dt>{t('Due date', 'آخری تاریخ')}</dt><dd>{doc.dueAt === null ? '—' : factoryDate(doc.dueAt)}</dd></div>
        </dl>
      </div>
      {doc.voidedAt !== null && <div className="invoice-void-stamp" role="img" aria-label={t('Voided invoice', 'منسوخ انوائس')}>
        VOID<small>{t('Voided', 'منسوخ')} {factoryDate(doc.voidedAt)}{doc.voidReason ? `, ${doc.voidReason}` : ''}</small>
      </div>}
      <div className="invoice-doc-scroll">
      <table className="invoice-doc-table" aria-label={t('Invoice items', 'انوائس کی اشیا')}>
        <thead><tr>
          <th>{t('Product', 'مصنوعات')}</th><th>{t('Type', 'قسم')}</th><th className="num">{t('Quantity', 'مقدار')}</th><th>{t('Unit', 'اکائی')}</th><th className="num">{t('Rate', 'شرح')}</th><th className="num">{t('Amount', 'رقم')}</th>
        </tr></thead>
        <tbody>{doc.lines.map((line, index) => <tr key={index}>
          <td data-label={t('Product', 'مصنوعات')}>{line.product}</td><td data-label={t('Type', 'قسم')}>{line.type}</td><td className="num" data-label={t('Quantity', 'مقدار')}>{quantityText(line.quantityMilli)}</td><td data-label={t('Unit', 'اکائی')}>{line.unit}</td>
          <td className="num" data-label={t('Rate', 'شرح')}>{money(line.priceMinor, doc.currency)}</td><td className="num" data-label={t('Amount', 'رقم')}>{money(line.amountMinor, doc.currency)}</td>
        </tr>)}</tbody>
      </table>
      </div>
      <dl className="invoice-doc-totals">
        {doc.subtotalMinor !== null && <div><dt>{t('Subtotal', 'ذیلی کل')}</dt><dd>{money(doc.subtotalMinor, doc.currency)}</dd></div>}
        {doc.taxMinor !== null && <div><dt>{t('GST', 'جی ایس ٹی')} (<bdi dir="ltr">{gstLabel(doc.taxRateBp)}</bdi>)</dt><dd>{money(doc.taxMinor, doc.currency)}</dd></div>}
        <div className="is-total"><dt>{t('Total due', 'کل واجب')}</dt><dd>{money(doc.totalMinor, doc.currency)}</dd></div>
        <div><dt>{t('Amount paid', 'ادا شدہ رقم')}</dt><dd>{money(doc.paidMinor, doc.currency)}</dd></div>
        {doc.creditedMinor > 0 && <div><dt>{t('Credit notes', 'کریڈٹ نوٹس')}</dt><dd>{money(doc.creditedMinor, doc.currency)}</dd></div>}
        <div className="is-total"><dt>{t('Balance', 'بقایا')}</dt><dd>{money(doc.balanceMinor, doc.currency)}</dd></div>
      </dl>
      <p className="invoice-doc-note">{t(`Terms: ${doc.paymentTerms || '—'}.`, `شرائط: ${doc.paymentTerms || '—'}۔`)}</p>
    </article>
  </section>;
}
