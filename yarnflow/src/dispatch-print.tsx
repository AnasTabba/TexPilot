import type { ReactNode } from 'react';
import { useLanguage } from './shared/i18n';
import { PrintDoc, printDateTime } from './shared/print-sheet';
import { kg } from './PortalCommon';

export type DispatchPrintRow = {
  id: string; status: string; order_reference: string; buyer_name: string; product_name: string; lot_batch: string; grams: number;
  vehicle: string; transporter: string; delivery_proof: string; created_at: number; dispatched_at: number | null; delivered_at: number | null;
};

/** The paper number of a dispatch: its record id, short, so a guard can read it out and the office can find it. */
export const dispatchNumber = (id: string) => 'DC-' + id.replace(/-/g, '').slice(0, 8).toUpperCase();

/** Statuses a gate pass may be printed for: approved by the sales manager, or already on the road or delivered. */
export const gatePassReady = (status: string) => ['approved', 'dispatched', 'delivered'].includes(status);

/** Gate pass and delivery challan for one approved dispatch, on A4: the truck shows it at the gate, the buyer signs it
 * on delivery. Only data the dispatch already holds; a vehicle or transporter not recorded yet is a line to fill in. */
export function DispatchGatePass({ row, factory, status }: { row: DispatchPrintRow; factory: string; status: string }) {
  const { t } = useLanguage();
  const blank = <span className="pd-blank"><span className="ui-sr-only">{t('To fill in', 'بھرنا ہے')}</span></span>;
  const facts: [string, ReactNode][] = [
    [t('Buyer', 'خریدار'), <bdi>{row.buyer_name}</bdi>], [t('Sale', 'فروخت'), <bdi className="pd-code">{row.order_reference}</bdi>],
    [t('Vehicle', 'گاڑی'), row.vehicle ? <bdi dir="ltr">{row.vehicle}</bdi> : blank], [t('Transporter', 'ٹرانسپورٹر'), row.transporter ? <bdi>{row.transporter}</bdi> : blank],
    [t('Requested', 'درخواست'), <bdi>{printDateTime(row.created_at)}</bdi>], [t('Left the factory', 'فیکٹری سے روانگی'), row.dispatched_at ? <bdi>{printDateTime(row.dispatched_at)}</bdi> : blank],
  ];
  if (row.delivered_at) facts.push([t('Delivered', 'پہنچ گئی'), <bdi>{printDateTime(row.delivered_at)}</bdi>]);
  if (row.delivery_proof) facts.push([t('Delivery proof', 'ترسیل کا ثبوت'), <bdi>{row.delivery_proof}</bdi>]);
  return <PrintDoc factory={factory} title={t('Gate pass and delivery challan', 'گیٹ پاس اور ڈلیوری چالان')} numberLabel={t('Challan no.', 'چالان نمبر')}
    number={dispatchNumber(row.id)} date={row.dispatched_at ?? row.created_at} status={status} className="pd-dispatch"
    signatures={[t('Dispatch (loaded by)', 'ڈسپیچ (لوڈ کروانے والا)'), t('Driver', 'ڈرائیور'), t('Gate security', 'گیٹ سیکیورٹی'), t('Received by buyer', 'وصول کنندہ (خریدار)')]}>
    <section className="pd-block"><dl className="pd-facts">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></section>
    <table className="pd-table">
      <thead><tr><th>{t('Material', 'مٹیریل')}</th><th>{t('Batch', 'بیچ')}</th><th className="num">{t('Weight', 'وزن')}</th></tr></thead>
      <tbody><tr><td><bdi>{row.product_name}</bdi></td><td><bdi className="pd-code">{row.lot_batch}</bdi></td><td className="num"><bdi>{kg(row.grams)}</bdi></td></tr></tbody>
      <tfoot><tr><td colSpan={2}>{t('Total weight', 'کل وزن')}</td><td className="num"><bdi>{kg(row.grams)}</bdi></td></tr></tfoot>
    </table>
    <p className="pd-note">{t('Check the weight and batch at the gate. The buyer signs below on receiving the goods.', 'گیٹ پر وزن اور بیچ چیک کریں۔ مال وصول کرنے پر خریدار نیچے دستخط کرے۔')}</p>
  </PrintDoc>;
}
