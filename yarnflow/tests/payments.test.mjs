import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portalFixture, PIN } from './portal-fixture.mjs';
import { noteSale, dueAt, paymentStatus, creditAlertsScheduled } from '../server/sales.mjs';
const DAY=86400000, t0=Date.now(), due=dueAt(t0,30), uuid=()=>crypto.randomUUID();
const rows=(f,table)=>f.sql.prepare(`SELECT * FROM ${table}`).all();
// The payment alerts' notices only: the accepted quote in setup() also told the sales manager (quotation.accepted).
const alertNotices=f=>f.sql.prepare("SELECT * FROM notifications WHERE event LIKE 'payment.%'").all();
async function setup(){const f=await portalFixture();await f.person('Sana','sales_manager');await f.person('Danish','dispatch');const q=await f.acceptedQuote();f.invoice=(await noteSale(f.env.DB,await f.member('Sana'),{id:uuid(),revisionId:q.revisionId},t0)).invoice;assert.equal(f.invoice.total_minor,14750000);return f;}
const pay=(f,amountMinor,extra={},as='Sana')=>f.call('/erp/sales/payments',{id:uuid(),invoiceId:f.invoice.id,amountMinor,receivedAt:t0,...extra},as);
test('partial payments move an invoice from unpaid to partially paid to paid',async()=>{
 const f=await setup();assert.equal(paymentStatus({...f.invoice,credited_minor:0,paid_minor:0},t0),'unpaid');
 const a=await pay(f,5000000);assert.equal(a.status,201);assert.equal(a.data.invoice.status,'partially_paid');
 const b=await pay(f,9750000);assert.equal(b.data.invoice.status,'paid');assert.equal(b.data.invoice.outstanding_minor,0);
 const c=await pay(f,1);assert.equal(c.status,409);assert.equal(c.data.error,'This payment is more than the amount still owed.');
 const overview=(await f.call('/erp/sales',undefined,'Sana')).data.invoices[0];assert.equal(overview.paid_minor,14750000);assert.equal(overview.credited_minor,0);assert.equal(overview.status,'paid');assert.ok(Number.isInteger(overview.days_to_due));assert.deepEqual(overview.alerts,[]);
});
test('an unpaid balance after the due date is overdue',()=>{assert.equal(paymentStatus({total_minor:100,credited_minor:0,paid_minor:40,due_at:1000},1001),'overdue');assert.equal(paymentStatus({total_minor:100,credited_minor:60,paid_minor:40,due_at:1000},5000),'paid');});
test('credit notes reduce what is owed',async()=>{const f=await setup();assert.equal((await f.call('/erp/sales/credit-notes',{pin:PIN,id:uuid(),invoiceId:f.invoice.id,amountMinor:750000,reason:'Goods returned'},'Sana')).status,201);const p=await pay(f,14000000);assert.equal(p.data.invoice.status,'paid');assert.equal(p.data.invoice.credited_minor,750000);});
test('sales managers are alerted 7 and 3 days before, on the due date and when overdue, once each',async()=>{
 const f=await setup();for(const [offset,kind,event] of [[-7,'before_7','payment.due_soon'],[-3,'before_3','payment.due_soon'],[0,'due_today','payment.due_today'],[1,'overdue','payment.overdue']]){
 assert.deepEqual(await creditAlertsScheduled(f.env,due+offset*DAY),{checked:1,created:1});assert.equal(rows(f,'credit_alerts').at(-1).kind,kind);assert.equal(alertNotices(f).at(-1).event,event);assert.equal(alertNotices(f).at(-1).user_id,(await f.member('Sana')).user_id);assert.equal((await creditAlertsScheduled(f.env,due+offset*DAY)).created,0);}
 assert.equal(rows(f,'credit_alerts')[0].created_by,'system:credit_alerts');
 const g=await setup();assert.equal((await creditAlertsScheduled(g.env,due-2*DAY)).created,1);assert.deepEqual(rows(g,'credit_alerts').map(r=>r.kind),['before_3']);assert.equal((await pay(g,14750000)).status,201);assert.equal((await creditAlertsScheduled(g.env,due+DAY)).created,0);
});
test('alert days follow the admin setting',async()=>{const f=await setup();assert.equal((await f.call('/erp/admin/settings',{key:'credit_alert_days',value:[10]})).status,200);assert.equal((await creditAlertsScheduled(f.env,due-11*DAY)).created,0);assert.equal((await creditAlertsScheduled(f.env,due-10*DAY)).created,1);assert.equal(rows(f,'credit_alerts')[0].kind,'before_10');});
test('only sales managers record payments, and payments cannot be edited',async()=>{const f=await setup();assert.equal((await pay(f,1,{},'Danish')).status,403);assert.equal((await pay(f,1,{},'Anas')).status,422);assert.equal((await pay(f,1)).status,201);for(const sql of ['UPDATE invoice_payments SET amount_minor=2','DELETE FROM invoice_payments'])assert.throws(()=>f.sql.exec(sql),/immutable payment/);});
test('payment retries are idempotent and validation refuses invalid values',async()=>{const f=await setup(),id=uuid();assert.equal((await pay(f,100,{id})).status,201);assert.equal((await pay(f,100,{id})).status,200);assert.equal((await pay(f,101,{id})).status,409);for(const amount of [0,-1,1.5])assert.equal((await pay(f,amount)).status,422);assert.equal((await pay(f,1,{invoiceId:uuid()})).status,404);assert.equal(rows(f,'invoice_payments').length,1);});
test('a payment that loses the balance race rolls back its audit',async()=>{const f=await setup(),batch=f.env.DB.batch;await f.login('Sana');f.env.DB.batch=async statements=>{f.env.DB.batch=batch;assert.equal((await pay(f,14750000)).status,201);return batch(statements);};assert.equal((await pay(f,1)).status,409);assert.equal(rows(f,'invoice_payments').length,1);assert.equal(rows(f,'erp_audit_events').filter(r=>r.action==='payment.recorded').length,1);});
test('alerts losing a payment or duplicate race create no notification',async()=>{for(const winner of ['payment','alert']){const f=await setup(),batch=f.env.DB.batch;await f.login('Sana');f.env.DB.batch=async statements=>{f.env.DB.batch=batch;if(winner==='payment')assert.equal((await pay(f,14750000)).status,201);else assert.equal((await creditAlertsScheduled(f.env,due)).created,1);return batch(statements);};assert.equal((await creditAlertsScheduled(f.env,due)).created,0);assert.equal(rows(f,'credit_alerts').length,winner==='payment'?0:1);assert.equal(alertNotices(f).length,winner==='payment'?0:1);}});
test('notification failure rolls back the alert for a later retry',async()=>{const f=await setup();f.sql.exec("CREATE TRIGGER fail_notice BEFORE INSERT ON notifications BEGIN SELECT RAISE(ABORT,'notice failed'); END");await assert.rejects(creditAlertsScheduled(f.env,due),/notice failed/);assert.equal(rows(f,'credit_alerts').length,0);assert.equal(alertNotices(f).length,0);f.sql.exec('DROP TRIGGER fail_notice');assert.equal((await creditAlertsScheduled(f.env,due)).created,1);});
test('overview fetches alerts once and groups them by invoice with overdue days',async t=>{
 const f=await setup(),q=await f.acceptedQuote(),now=due+DAY;
 const second=(await noteSale(f.env.DB,await f.member('Sana'),{id:uuid(),revisionId:q.revisionId},t0-DAY)).invoice;
 await creditAlertsScheduled(f.env,due-3*DAY);await creditAlertsScheduled(f.env,now);
 const expected=rows(f,'credit_alerts').sort((a,b)=>a.created_at-b.created_at);
 t.mock.method(Date,'now',()=>now);await f.login('Sana');
 const prepare=f.env.DB.prepare,queries=[];
 f.env.DB.prepare=sql=>{if(/SELECT.*FROM credit_alerts/is.test(sql))queries.push(sql);return prepare(sql);};
 const response=await f.call('/erp/sales',undefined,'Sana');assert.equal(response.status,200);assert.equal(response.data.invoices.length,2);
 for(const invoice of response.data.invoices){assert.deepEqual(invoice.alerts,expected.filter(a=>a.invoice_id===invoice.id).map(a=>({...a})));assert.equal(invoice.status,'overdue');assert.equal(invoice.days_to_due,invoice.id===second.id?-2:-1);}
 assert.equal(queries.length,1,'one alert query regardless of invoice count');
});
test('legacy invoices have no due-day status and explain why payments are refused',async()=>{
 const f=await setup(),q=await f.acceptedQuote(),id=uuid();
 f.sql.prepare('INSERT INTO invoices(id,workspace_id,number,sales_order_id,revision_id,buyer_id,lines_json,total_minor,currency,issued_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,f.workspaceId,'LEGACY-1',f.invoice.sales_order_id,q.revisionId,q.buyerId,'[]',100,'PKR',t0-40*DAY);
 const invoice=(await f.call('/erp/sales',undefined,'Sana')).data.invoices.find(i=>i.id===id);
 assert.equal(invoice.status,'unpaid');assert.equal(invoice.days_to_due,null);assert.deepEqual(invoice.alerts,[]);
 assert.equal(paymentStatus({...invoice,paid_minor:40},t0),'partially_paid');
 const result=await pay(f,1,{invoiceId:id});assert.equal(result.status,409);assert.equal(result.data.error,'This invoice has no due date and cannot take payments.');
 assert.equal(rows(f,'invoice_payments').length,0);assert.equal(rows(f,'erp_audit_events').filter(r=>r.action==='payment.recorded').length,0);
});
test('recorded payments and scheduled alerts carry required metadata',async()=>{
 const f=await setup();assert.equal((await pay(f,100)).status,201);assert.equal((await creditAlertsScheduled(f.env,due)).created,1);
 for(const [table,status,creator] of [['invoice_payments','recorded',(await f.member('Sana')).user_id],['credit_alerts','sent','system:credit_alerts']]){
 const row=rows(f,table)[0];assert.ok(row.id);assert.equal(row.workspace_id,f.workspaceId);assert.equal(row.invoice_id,f.invoice.id);assert.equal(row.status,status);assert.equal(row.created_by,creator);assert.ok(row.created_at>0);assert.equal(row.updated_at,row.created_at);
 }
});
