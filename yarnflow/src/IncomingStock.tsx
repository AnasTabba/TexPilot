import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useForgetKept, useKeptDraft, useKeptRequestId } from './shared/kept-draft';
import { LoaderCircle, PackageCheck, PackagePlus, Plus, RefreshCw, Scale, TriangleAlert } from 'lucide-react';
import { AsyncForm, Field, errorMessage } from './shared/forms';
import { can, inventoryRequest as api, type Member, type Product } from './inventory-client';
import { useLanguage } from './shared/i18n';
import { InterventionField } from './PortalCommon';
import { ChoiceTiles, LoadingCards } from './shared/ui';
import { Summary } from './sales-day';
import { v } from './purchase-day';
import { arrivalReference } from './purchase-day-rules';
import './inspect-delivery.css';
import './sales-day.css';
import './purchase-day.css';
import { factoryInput, factoryTime, fixedInput, localFactoryInput, quantity } from './erp-client';

interface InboundOrder { id: string; reference: string; status: string; supplier_name: string; title: string; specifications: string; quantity_milli: number; arrived_milli: number; unit: string }
interface Shipment { id: string; purchase_order_id: string; bill_of_lading: string }
export interface QcLot { id: string; purchase_order_id: string; product_id?: string; supplier_name?: string; reference: string; supplier_lot: string; quantity_milli: number; unit: string; arrived_at: number; status: 'awaiting_inspection' | 'under_review' | 'settled'; product_name: string; inspection_count: number; cancelled_at: number | null; cancel_reason: string | null }
interface Receipt { id: string; purchase_order_id: string; lot_id: string; quantity_milli: number; grams: number; batch: string; supplier_lot: string; created_at: number; reversal_id: string | null }
interface InboundState { orders: InboundOrder[]; receipts: Receipt[]; products: Product[]; shipments: Shipment[]; lots: QcLot[] }
const lotStatus = { awaiting_inspection: ['Awaiting inspection', 'معائنے کا منتظر'], under_review: ['Under review', 'جائزے میں'], settled: ['Settled', 'نمٹا دیا گیا'] } as const;
export default function IncomingStock({ member, onInventoryChanged, orderId, onRegistered, stockBatches = [] }: { member: Member; onInventoryChanged: () => Promise<void>; orderId?: string; onRegistered?: (message: string) => Promise<void>; stockBatches?: readonly string[] }) {
 const { t, fromServer } = useLanguage();const [state,setState]=useState<InboundState|null>(null),[error,setError]=useState(''),[open,setOpen]=useKeptDraft(`incoming/open`,''),[notice,setNotice]=useState('');
 const load=useCallback(async()=>{try{const [inbound, { lots }] = await Promise.all([api<Omit<InboundState, 'lots'>>('/erp/inbound'), api<{ lots: QcLot[] }>('/erp/qc/lots')]);setState({ ...inbound, lots });setError('');}catch(e){setError(errorMessage(e));}},[]);
 useEffect(()=>{void load();},[load]);const [round,setRound]=useState(0);// On an order's page the page itself says what was saved: a complete order leaves "on its way", and this part with it.
 const saved=async(message?:string)=>{if(onRegistered&&message){await onRegistered(message);await load();setOpen('');setRound(n=>n+1);return;}await onInventoryChanged();await load();setOpen('');setRound(n=>n+1);setNotice(message??t('Arrival registered. Quality inspectors have been told it is ready to inspect.', 'آمد درج ہو گئی۔ کوالٹی انسپکٹرز کو بتا دیا گیا ہے کہ معائنہ تیار ہے۔'));};
 return <section className="live-panel">{!orderId && <div className="yf-head"><div><h2>{t('Incoming stock', 'آنے والا اسٹاک')}</h2><p>{t('Register each arrival against its purchase order and shipment. Quality inspectors then count, photograph and report what they accepted and rejected.', 'ہر آمد کو اس کے خریداری آرڈر اور شپمنٹ کے ساتھ درج کریں۔ پھر کوالٹی انسپکٹر قبول اور مسترد مال گنتے، تصویر لیتے اور رپورٹ کرتے ہیں۔')}</p></div><button className="button" onClick={()=>void load()}><RefreshCw size={18}/>{t('Refresh arrivals', 'آمد تازہ کریں')}</button></div>}
  {error&&<p className="live-error" role="alert">{fromServer(error)}</p>}{notice&&<p className="live-success" role="status">{notice}</p>}{!state&&!error&&<LoadingCards label={t('Loading incoming orders…','آنے والے آرڈر لوڈ ہو رہے ہیں…')} />}
  {state&&!state.orders.length&&<p className="live-muted">{t('Accepted supplier purchase orders appear here.', 'منظور شدہ سپلائر خریداری آرڈر یہاں نظر آئیں گے۔')}</p>}
  <div className="erp-records">{state?.orders.filter(o=>!orderId||o.id===orderId).map(o=>{const receipts=state.receipts.filter(r=>r.purchase_order_id===o.id),lots=state.lots.filter(l=>l.purchase_order_id===o.id),remaining=o.quantity_milli-o.arrived_milli;return <article className="erp-record" key={o.id}>{/* Inside a purchase order's own page its header already names the order. */}{!orderId&&<><h3>{o.reference}, {o.supplier_name}</h3><h4>{o.title}</h4><p className="erp-multiline">{o.specifications}</p></>}<p>{t('Still to arrive:', 'آنا باقی:')} <bdi>{quantity(remaining)} {o.unit}</bdi></p>
   {/* On an order's own page the arrival form is open (22 Dec): registering it is why the page was opened. */}
   {remaining>0&&['purchase_manager','admin'].includes(member.role)&&['accepted','dispatched'].includes(o.status)&&(orderId||open==='receive:'+o.id?<ArrivalForm key={round} member={member} order={o} remaining={remaining} products={state.products} lots={state.lots} stockBatches={stockBatches} shipments={state.shipments.filter(x=>x.purchase_order_id===o.id)} onSaved={saved} onCancel={orderId?undefined:()=>setOpen('')}/>:<button className="button primary" onClick={()=>setOpen('receive:'+o.id)}><Plus size={18}/>{t('Register arrival', 'آمد درج کریں')}</button>)}
   {lots.map(l=><div className="erp-shipment" key={l.id}><strong>{l.reference}, {l.product_name}, {quantity(l.quantity_milli)} {l.unit}</strong><span>{factoryTime(l.arrived_at)}{l.supplier_lot?', '+l.supplier_lot:''}, {l.cancelled_at?t('Cancelled','منسوخ'):t(lotStatus[l.status][0], lotStatus[l.status][1])}</span>
     {l.cancelled_at&&<span className="live-muted">{t('Cancelled, not counted on the order:','منسوخ، آرڈر میں شمار نہیں:')} {l.cancel_reason}</span>}
     {!l.cancelled_at&&!l.inspection_count&&['purchase_manager','admin'].includes(member.role)&&(open==='cancel:'+l.id?<CancelArrival lot={l} onSaved={async()=>{await onInventoryChanged();setOpen('');setNotice(t('Arrival cancelled. Register it again with the correct values.','آمد منسوخ ہو گئی۔ درست قدروں کے ساتھ دوبارہ درج کریں۔'));await load();}} onCancel={()=>setOpen('')}/>:<button className="live-text-button" onClick={()=>setOpen('cancel:'+l.id)}>{t('Cancel this arrival','یہ آمد منسوخ کریں')}</button>)}
   </div>)}
   {receipts.map(r=><div className="erp-shipment" key={r.id}><strong>{t('Earlier receipt', 'پرانی وصولی')} {r.batch}, {quantity(r.quantity_milli)} {o.unit}</strong><span>{factoryTime(r.created_at)}{r.supplier_lot?', '+r.supplier_lot:''}{r.reversal_id?', '+t('Reversed','واپس کیا گیا'):''}</span><a className="button" href={'#/inventory/'+r.lot_id}>{t('Open batch', 'بیچ کھولیں')}</a>{!r.reversal_id&&can(member,'reverse')&&(open==='reverse:'+r.id?<ReverseReceipt member={member} receipt={r} onSaved={async()=>{await onInventoryChanged();setOpen('');setNotice(t('Receipt reversed. The original remains in history.','وصولی واپس کر دی گئی۔ اصل اندراج ہسٹری میں موجود ہے۔'));await load();}} onCancel={()=>setOpen('')}/>:<button className="live-text-button" onClick={()=>setOpen('reverse:'+r.id)}>{t('Correct this receipt', 'یہ وصولی درست کریں')}</button>)}</div>)}
  </article>;})}</div>
 </section>;
}
/** Job 4: an arrival at the gate on one screen. All that is still due is chosen; the material is the one this order (or
 * this supplier) last brought; the lot reference is the factory's next arrival number (in a new factory the next after its
 * stock batches, else LOT-0001, 25 Dec); the bill of lading is the
 * order's own. A "You are registering" summary sits above the one button, and the request id is kept across a lock. */
function ArrivalForm({member,order,remaining,products,shipments,lots,stockBatches,onSaved,onCancel}:{member:Member;order:InboundOrder;remaining:number;products:Product[];shipments:Shipment[];lots:QcLot[];stockBatches:readonly string[];onSaved:(message:string)=>Promise<void>;onCancel?:()=>void}){
 const {t,language}=useLanguage(); const keep=`incoming.arrival:${order.id}`, forget=useForgetKept(), base=useId();
 // The newest arrivals first (the server lists them so): this order's own, else this supplier's.
 const live=lots.filter(l=>!l.cancelled_at&&l.product_id&&products.some(p=>p.id===l.product_id));
 const previous=live.find(l=>l.purchase_order_id===order.id)??live.find(l=>l.supplier_name===order.supplier_name);
 const startProduct=previous?.product_id??(products.length===1?products[0].id:'');
 const start=arrivalReference(lots.map(l=>l.reference),stockBatches), startReference=start.reference, all=String(remaining/1000);
 // Where the starting lot reference came from, beside the field and in the summary, while it is unchanged.
 const referenceFrom=(value:string)=>value!==startReference?undefined:start.from==='arrivals'?t(`The next arrival number (the last was ${start.last})`,`اگلا آمد نمبر (پچھلا ${v(start.last,language)} تھا)`)
  :start.from==='stock'?t(`The next number after your stock batch ${start.last}`,`آپ کے اسٹاک بیچ ${v(start.last,language)} کے بعد اگلا نمبر`)
  :t('Your first lot number. Change it if your factory numbers lots another way.','آپ کا پہلا لاٹ نمبر۔ اگر آپ کی فیکٹری لاٹ نمبر کسی اور طرح دیتی ہے تو بدل دیں۔');
 const [id]=useKeptRequestId(`${keep}/requestId`),[productId,setProduct]=useKeptDraft(`${keep}/productId`,startProduct),[shipmentId,setShipment]=useKeptDraft(`${keep}/shipmentId`,shipments[0]?.id||''),[qty,setQty]=useKeptDraft(`${keep}/qty`,all),[reference,setReference]=useKeptDraft(`${keep}/reference`,startReference),[supplierLot,setSupplierLot]=useKeptDraft(`${keep}/supplierLot`,''),[arrived,setArrived]=useKeptDraft(`${keep}/arrived`,()=>localFactoryInput(Date.now())),[intervention,setIntervention]=useKeptDraft(`${keep}/intervention`,'');
 const [busy,setBusy]=useState(false),[problem,setProblem]=useState<{cause:unknown}|null>(null);
 // A press whose answer was lost and then the phone locked: the arrival is already on the list under this request id.
 // Say so and start the next one, instead of offering the old entry again (its kg would now be more than is due).
 const before=lots.find(l=>l.id===id), finished=useRef('');
 useEffect(()=>{ if(!before||finished.current===before.id) return; forget(keep); void onSaved(t(`Arrival ${before.reference} was registered before the lock: ${quantity(before.quantity_milli)} ${before.unit}.`,`آمد ${v(before.reference,language)} لاک سے پہلے درج ہو چکی تھی: ${v(`${quantity(before.quantity_milli)} ${before.unit}`,language)}۔`)); },[before?.id]); // eslint-disable-line react-hooks/exhaustive-deps
 const choice=qty===all?'all':'part';
 const milli=(()=>{try{return fixedInput(qty,3,'Quantity');}catch{return null;}})(), over=milli!==null&&milli>remaining;
 const arrivedAt=(()=>{try{return factoryInput(arrived);}catch{return null;}})();
 const material=products.find(p=>p.id===productId), shipment=shipments.find(x=>x.id===shipmentId);
 const ready=!!material&&!!shipment&&!!reference.trim()&&milli!==null&&!over&&arrivedAt!==null;
 const goods=milli===null?'':`${quantity(milli)} ${order.unit}`;
 async function save(event:FormEvent){
  event.preventDefault(); if(busy) return;
  if(!ready){setProblem({cause:new Error(!shipment?t('Attach a bill of lading to this order first.','پہلے اس آرڈر کے ساتھ بل آف لیڈنگ لگائیں۔'):!material?t('Choose the material that arrived.','آنے والا میٹیریل منتخب کریں۔'):!reference.trim()?t('Write the lot reference.','لاٹ حوالہ لکھیں۔'):milli===null?t('Type the kg that arrived.','پہنچنے والے کلو درج کریں۔'):over?t(`Only ${quantity(remaining)} ${order.unit} is still due on this order.`,`اس آرڈر پر صرف ${quantity(remaining)} ${order.unit} باقی ہے۔`):t('Check the arrival time.','آمد کا وقت دیکھیں۔'))});return;}
  setBusy(true); setProblem(null);
  try{
   await api('/erp/qc/lots',{id,orderId:order.id,shipmentId,productId,reference:reference.trim(),quantityMilli:milli,supplierLot,arrivedAt,...(intervention?{interventionReason:intervention}:{})});
   forget(keep); finished.current=id;
   await onSaved(t(`Arrival ${reference.trim()} registered: ${goods} of ${material!.name}. The quality inspectors are told it is ready to inspect.`,`آمد ${v(reference.trim(),language)} درج ہو گئی: ${v(goods,language)} ${v(material!.name,language)}۔ کوالٹی انسپکٹرز کو بتا دیا گیا ہے کہ معائنہ تیار ہے۔`));
  }catch(cause){setProblem({cause});}finally{setBusy(false);}
 }
 return <form className="id-form sd-form pd-arrival" aria-label={t('Register arrival','آمد درج کریں')} onSubmit={event=>void save(event)} noValidate>
  <h3 className="sd-heading">{t('Register the arrival','آمد درج کریں')}</h3>
  {!products.length&&<p className="live-warning">{t('Add the material in Stock before registering it.', 'درج کرنے سے پہلے اسٹاک میں میٹیریل شامل کریں۔')}</p>}
  {!shipments.length&&<p className="live-warning">{t('Attach a bill of lading to this order before registering an arrival.', 'آمد درج کرنے سے پہلے اس آرڈر کے ساتھ بل آف لیڈنگ منسلک کریں۔')}</p>}
  <div className="id-outcome"><ChoiceTiles name={`${base}-qty`} label={t('How much arrived?','کتنا مال آیا؟')} value={choice} onChange={value=>setQty(value==='all'?all:'')}
   options={[{value:'all',title:t(`All that is due: ${quantity(remaining)} ${order.unit}`,`جتنا باقی تھا: ${v(`${quantity(remaining)} ${order.unit}`,language)}`),hint:t('The order is then complete','اس کے بعد آرڈر پورا ہو جائے گا'),icon:<PackageCheck aria-hidden="true"/>},
    {value:'part',title:t('Part of it','اس کا کچھ حصہ'),hint:t('Type the kg on the scale','ترازو کے کلو درج کریں'),icon:<Scale aria-hidden="true"/>}]}/></div>
  {choice==='part'&&<div className="live-field id-count"><label htmlFor={`${base}-qty-input`}>{t(`Arrived quantity, ${order.unit}`,`پہنچنے والی مقدار، ${order.unit}`)}</label><input id={`${base}-qty-input`} value={qty} onChange={event=>setQty(event.target.value)} inputMode="decimal" enterKeyHint="done" dir="ltr" autoComplete="off" placeholder="0" required/></div>}
  <div className="live-field"><label htmlFor={`${base}-material`}>{t('Material','میٹیریل')}</label><select id={`${base}-material`} value={productId} onChange={event=>setProduct(event.target.value)} required><option value="" disabled>{t('Choose material','میٹیریل منتخب کریں')}</option>{products.map(p=><option key={p.id} value={p.id}>{p.name}, {p.sku}</option>)}</select>
   {previous&&productId===previous.product_id&&<small className="sd-hint">{t(`As in the last arrival from ${order.supplier_name} (${previous.reference})`,`${v(order.supplier_name,language)} کی پچھلی آمد (${v(previous.reference,language)}) کی طرح`)}</small>}</div>
  <div className="live-field"><label htmlFor={`${base}-reference`}>{t('Lot reference','لاٹ حوالہ')}</label><input id={`${base}-reference`} value={reference} onChange={event=>setReference(event.target.value)} dir="ltr" autoComplete="off" required maxLength={100}/>
   {referenceFrom(reference)&&<small className="sd-hint">{referenceFrom(reference)}</small>}</div>
  <details className="id-more"><summary>{t('Change other details','دوسری تفصیلات بدلیں')}</summary><div className="id-fields">
   <div className="live-field"><label htmlFor={`${base}-shipment`}>{t('Shipment (bill of lading)','شپمنٹ (بل آف لیڈنگ)')}</label><select id={`${base}-shipment`} value={shipmentId} onChange={event=>setShipment(event.target.value)} required><option value="" disabled>{t('Choose shipment','شپمنٹ منتخب کریں')}</option>{shipments.map(x=><option key={x.id} value={x.id}>{x.bill_of_lading}</option>)}</select></div>
   <div className="live-field"><label htmlFor={`${base}-supplier-lot`}>{t('Supplier lot reference (optional)','سپلائر لاٹ حوالہ (اختیاری)')}</label><input id={`${base}-supplier-lot`} value={supplierLot} onChange={event=>setSupplierLot(event.target.value)} maxLength={100}/></div>
   <div className="live-field"><label htmlFor={`${base}-arrived`}>{t('Arrived at (factory time)','آمد کا وقت (فیکٹری وقت)')}</label><input id={`${base}-arrived`} type="datetime-local" value={arrived} onChange={event=>setArrived(event.target.value)} required/></div>
   <InterventionField member={member} owners={['purchase_manager']} value={intervention} onChange={setIntervention}/>
  </div></details>
  {ready&&<Summary title={t('You are registering','آپ درج کر رہے ہیں')} rows={[
   [t('Arrival','آمد'),reference.trim(),referenceFrom(reference)],
   [t('Goods','مال'),goods,material!.name],
   [t('From','سپلائر'),order.supplier_name,t(`Bill of lading ${shipment!.bill_of_lading}`,`بل آف لیڈنگ ${v(shipment!.bill_of_lading,language)}`)],
   [t('Arrived','آمد کا وقت'),factoryTime(arrivedAt!)],
  ]} note={t('Nothing goes into stock until the inspector checks it. The quality inspectors are told it is ready now.','معائنہ کار کی جانچ تک اسٹاک میں کچھ شامل نہیں ہوتا۔ کوالٹی انسپکٹرز کو ابھی بتا دیا جائے گا کہ معائنہ تیار ہے۔')}/>}
  {problem&&<p className="live-error" role="alert"><TriangleAlert size={20} aria-hidden="true"/>{errorMessage(problem.cause,language)}</p>}
  <div className="id-actions"><button type="submit" className="button primary id-send" disabled={busy}>{busy?<LoaderCircle className="live-spinning" size={20} aria-hidden="true"/>:<PackagePlus size={20} aria-hidden="true"/>}{t('Register arrival','آمد درج کریں')}</button>{onCancel&&<button type="button" className="button id-again" disabled={busy} onClick={()=>{forget(keep);onCancel();}}>{t('Cancel','منسوخ کریں')}</button>}</div>
 </form>;
}
function ReverseReceipt({member,receipt,onSaved,onCancel}:{member:Member;receipt:Receipt;onSaved:()=>Promise<void>;onCancel:()=>void}){
 const {t}=useLanguage();const [id]=useKeptRequestId(`incoming.reverse:${receipt.id}/requestId`),[reason,setReason]=useKeptDraft(`incoming.reverse:${receipt.id}/reason`,''),[intervention,setIntervention]=useKeptDraft(`incoming.reverse:${receipt.id}/intervention`,'');
 return <AsyncForm title={t('Reverse purchase receipt','خریداری وصولی واپس کریں')} detail={receipt.batch} submit={t('Reverse receipt','وصولی واپس کریں')} kept={`incoming.reverse:${receipt.id}`} onCancel={onCancel} note={t('A receipt cannot be reversed after its stock has been used. The original record is kept.', 'اسٹاک استعمال ہونے کے بعد وصولی واپس نہیں کی جا سکتی۔ اصل اندراج محفوظ رہتا ہے۔')} onSubmit={async()=>{await api('/erp/receipts/reverse',{id,receiptId:receipt.id,reason,...(intervention?{interventionReason:intervention}:{})});await onSaved();}}><Field>{t('Correction reason','درستگی کی وجہ')}<textarea value={reason} onChange={e=>setReason(e.target.value)} minLength={5} maxLength={1000} required/></Field><InterventionField member={member} owners={['supervisor']} value={intervention} onChange={setIntervention}/></AsyncForm>;
}
// Cancelling a wrong arrival: only while no inspection exists for it. The row stays on record; its reference is released for the correct entry.
function CancelArrival({lot,onSaved,onCancel}:{lot:QcLot;onSaved:()=>Promise<void>;onCancel:()=>void}){
 const {t}=useLanguage();const [id]=useKeptRequestId(`incoming.cancel:${lot.id}/requestId`),[reason,setReason]=useKeptDraft(`incoming.cancel:${lot.id}/reason`,'');
 return <AsyncForm title={t('Cancel this arrival','یہ آمد منسوخ کریں')} detail={lot.reference} submit={t('Cancel arrival','آمد منسوخ کریں')} kept={`incoming.cancel:${lot.id}`} onCancel={onCancel} note={t('The arrival stays on record but stops counting toward the order, and its reference is released. Only possible while no inspection exists for it.','آمد ریکارڈ میں رہتی ہے مگر آرڈر میں شمار نہیں ہوتی، اور اس کا حوالہ آزاد ہو جاتا ہے۔ صرف اس وقت ممکن ہے جب اس کا کوئی معائنہ نہ ہو۔')}
  onSubmit={async()=>{await api('/erp/qc/lots/cancel',{id,lotId:lot.id,reason});await onSaved();}}>
  <Field>{t('Reason (3 to 500 characters)','وجہ (3 سے 500 حروف)')}<textarea value={reason} onChange={e=>setReason(e.target.value)} minLength={3} maxLength={500} required rows={2}/></Field>
 </AsyncForm>;
}
