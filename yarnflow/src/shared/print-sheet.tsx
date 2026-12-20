// Printed paper: invoices, gate passes, purchase orders, labels. The page on screen is never what prints. A document
// is drawn into its own sheet, a direct child of <body>, and print.css shows only that sheet: no top bar, sidebar,
// bottom bar, toast or error card can reach the paper, and the document flows over as many A4 pages as it needs, with
// table headers repeated on each page.
//
// A sheet is filled only when it is printed (the Print button, or the browser's own Print, through `beforeprint`), so
// the screen never carries a hidden second copy of a document. Once filled it stays until the record closes: a phone's
// print preview can be built after `window.print()` has returned.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Printer } from 'lucide-react';
import { useLanguage } from './i18n';
import './print.css';

export type PrintKind = 'a4' | 'label';

/** A sheet for one document. `sheet(content)` goes anywhere in the component's output; `print()` prints it. */
export function usePrintSheet(kind: PrintKind = 'a4') {
  const [host] = useState(() => {
    if (typeof document === 'undefined') return null;
    const element = document.createElement('div');
    element.className = 'print-sheet';
    return element;
  });
  const [filled, setFilled] = useState(false);
  useEffect(() => {
    if (!host) return;
    host.dataset.kind = kind;
    document.body.appendChild(host);
    // The browser's own Print (Ctrl+P, the phone's share menu): fill the sheet before the page is laid out for paper.
    const before = () => { if (!host.childElementCount) flushSync(() => setFilled(true)); };
    window.addEventListener('beforeprint', before);
    return () => { window.removeEventListener('beforeprint', before); host.remove(); };
  }, [host, kind]);
  const print = useCallback(async () => {
    if (!host) return;
    // The last sheet in <body> is the one that prints (print.css), so the sheet whose button was pressed moves last.
    document.body.appendChild(host);
    flushSync(() => setFilled(true));
    // QR codes are images: wait until they are drawn, or the paper gets an empty square.
    await Promise.all([...host.querySelectorAll('img')].map(image => image.decode().catch(() => undefined)));
    window.print();
  }, [host]);
  const sheet = (content: ReactNode) => host && filled ? createPortal(content, host) : null;
  return { print, sheet };
}

/** The Print button every printable record uses. */
export function PrintButton({ onPrint, label, primary = false, disabled = false }: { onPrint: () => void; label?: string; primary?: boolean; disabled?: boolean }) {
  const { t } = useLanguage();
  return <button type="button" className={`button${primary ? ' primary' : ''}`} disabled={disabled} onClick={onPrint}>
    <Printer size={18} aria-hidden="true" />{label ?? t('Print', 'پرنٹ کریں')}
  </button>;
}

// "20 Dec 2026" and "20 Dec 2026, 14:05" in factory time. Digits stay Latin in Urdu, as on screen.
export const printDate = (time: number) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', year: 'numeric' }).format(time);
export const printDateTime = (time: number) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(time);

export type PrintFact = [label: string, value: ReactNode];

/** One printed A4 document: factory name, title, number and date at the top; the body; signature lines; when and by
 * whom it was printed at the foot. Black on white, status in words, nothing that needs colour to be read. */
export function PrintDoc({ factory, title, number, numberLabel, date, dateLabel, status, children, signatures = [], className = '' }: {
  factory: string; title: string; number: string; numberLabel?: string; date: number; dateLabel?: string; status?: string;
  children: ReactNode; signatures?: string[]; className?: string;
}) {
  const { t, language } = useLanguage();
  return <article className={`pd ${className}`} lang={language} dir={language === 'ur' ? 'rtl' : 'ltr'}>
    <header className="pd-head">
      <div className="pd-from">
        <p className="pd-factory">{factory}</p>
        <h1 className="pd-title">{title}</h1>
      </div>
      <dl className="pd-ids">
        <div><dt>{numberLabel ?? t('No.', 'نمبر')}</dt><dd><bdi className="pd-code">{number}</bdi></dd></div>
        <div><dt>{dateLabel ?? t('Date', 'تاریخ')}</dt><dd><bdi>{printDate(date)}</bdi></dd></div>
        {status && <div><dt>{t('Status', 'حالت')}</dt><dd className="pd-status">{status}</dd></div>}
      </dl>
    </header>
    {children}
    {signatures.length > 0 && <section className="pd-signs" aria-label={t('Signatures', 'دستخط')}>
      {signatures.map(who => <div className="pd-sign" key={who}><span className="pd-sign-line" aria-hidden="true" /><span>{who}</span>
        <small>{t('Name, signature and date', 'نام، دستخط اور تاریخ')}</small></div>)}
    </section>}
    <p className="pd-printed">{t('Printed', 'پرنٹ کیا گیا')} <bdi>{printDateTime(Date.now())}</bdi>{t(', from TexPilot', '، ٹیکس پائلٹ سے')}</p>
  </article>;
}

/** Facts in two columns: label above value. */
export function PrintFacts({ facts, title }: { facts: PrintFact[]; title?: string }) {
  return <section className="pd-block">
    {title && <h2 className="pd-h2">{title}</h2>}
    <dl className="pd-facts">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  </section>;
}
