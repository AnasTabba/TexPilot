import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portalFixture, PIN } from './portal-fixture.mjs';
import { noteSale } from '../server/sales.mjs';
import { reportingPeriod } from '../server/analytics.mjs';
import { RANGES, reportingWindow } from '../src/range-buckets.ts';

const uuid = () => crypto.randomUUID(), DAY = 86400000;
async function get(f, path, as = 'Anas') {
  const result = await f.call(path, undefined, as);
  assert.equal(result.status, 200, result.text);
  return result.data;
}
async function issue(f, at) {
  const quote = await f.acceptedQuote();
  return noteSale(f.env.DB, await f.member('Sana'), { id: uuid(), revisionId: quote.revisionId }, at);
}
function rawTotals(invoices) {
  const byCurrency = new Map();
  for (const row of invoices.filter(row => row.status !== 'void')) {
    const total = byCurrency.get(row.currency) ?? { currency: row.currency, invoiceCount: 0, invoicedMinor: 0, collectedMinor: 0, outstandingMinor: 0 };
    total.invoiceCount++;
    total.invoicedMinor += row.total_minor - row.credited_minor;
    total.collectedMinor += row.paid_minor;
    total.outstandingMinor += row.outstanding_minor;
    byCurrency.set(row.currency, total);
  }
  return [...byCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}
const withoutOverdue = rows => rows.map(({ overdueMinor, ...row }) => row);

test('missing date bounds return All time: Home summary, invoice screen, Sales and Analytics agree', async () => {
  const f = await portalFixture();
  await f.person('Sana', 'sales_manager');
  const now = Date.now(), old = await issue(f, now - 90 * DAY), recent = await issue(f, now - 2 * DAY);
  const voided = await issue(f, now - DAY);
  const credit = await f.call('/erp/sales/credit-notes', { pin: PIN, id: uuid(), invoiceId: recent.invoice.id, amountMinor: 50000, reason: 'Short delivery agreed with buyer' }, 'Sana');
  assert.equal(credit.status, 201, credit.text);
  const payment = await f.call('/erp/sales/payments', { id: uuid(), invoiceId: old.invoice.id, amountMinor: 250000, receivedAt: now, note: '' }, 'Sana');
  assert.equal(payment.status, 201, payment.text);
  const reverse = await f.call('/erp/sales/payments/reverse', { id: uuid(), paymentId: payment.data.payment.id, reason: 'Payment was recorded against the wrong invoice' }, 'Sana');
  assert.equal(reverse.status, 201, reverse.text);
  const paid = await f.call('/erp/sales/payments', { id: uuid(), invoiceId: recent.invoice.id, amountMinor: 100000, receivedAt: now, note: '' }, 'Sana');
  assert.equal(paid.status, 201, paid.text);
  const cancelled = await f.call('/erp/sales/invoices/void', { id: uuid(), invoiceId: voided.invoice.id, reason: 'Invoice was created in error' }, 'Sana');
  assert.equal(cancelled.status, 201, cancelled.text);

  const home = await get(f, '/erp/analytics/summary', 'Sana');
  const admin = await get(f, '/erp/analytics/admin');
  const sales = await get(f, '/erp/analytics/sales', 'Sana');
  const invoices = (await get(f, '/erp/sales', 'Sana')).invoices;
  assert.deepEqual(home.byCurrency, admin.sales.totalsByCurrency);
  assert.deepEqual(home.byCurrency, sales.totalsByCurrency);
  assert.deepEqual(withoutOverdue(home.byCurrency), rawTotals(invoices), 'same current credits, net payments, and void exclusions as the invoice screen');
  assert.deepEqual(home.byCurrency, [{ currency: 'PKR', invoiceCount: 2, invoicedMinor: 29450000, collectedMinor: 100000, outstandingMinor: 29350000, overdueMinor: 14750000 }]);
  assert.deepEqual(admin.payments.byCurrency, home.byCurrency.map(({ currency, outstandingMinor, overdueMinor }) => ({ currency, outstandingMinor, overdueMinor })));
  for (const report of [home, admin, sales]) {
    assert.equal(report.period.from, 0);
    assert.equal(report.period.allTime, true);
    assert.equal(report.period.timeZone, 'Asia/Karachi');
    assert.ok(report.period.to >= now);
  }
});

test('explicit reporting period selects the same invoice cohort on every reporting endpoint', async () => {
  const f = await portalFixture();
  await f.person('Sana', 'sales_manager');
  const now = Date.now(), from = now - 14 * DAY;
  await issue(f, from - 1);
  const boundary = await issue(f, from);
  await issue(f, now);
  const query = `from=${from}&to=${now}`;
  const home = await get(f, `/erp/analytics/summary?${query}`, 'Sana');
  const admin = await get(f, `/erp/analytics/admin?${query}`);
  const sales = await get(f, `/erp/analytics/sales?${query}`, 'Sana');
  const invoices = (await get(f, '/erp/sales', 'Sana')).invoices.filter(row => row.issued_at >= from && row.issued_at <= now);
  assert.ok(invoices.some(row => row.id === boundary.invoice.id), 'inclusive lower boundary matches SQL BETWEEN');
  assert.deepEqual(home.byCurrency, sales.totalsByCurrency);
  assert.deepEqual(home.byCurrency, admin.sales.totalsByCurrency);
  assert.deepEqual(withoutOverdue(home.byCurrency), rawTotals(invoices));
  assert.equal(home.byCurrency[0].invoiceCount, 2);
  assert.deepEqual(admin.period, home.period);
  assert.equal(home.period.allTime, false);
  const empty = await get(f, `/erp/analytics/summary?from=${now + 1}&to=${now + DAY}`);
  assert.deepEqual(empty.byCurrency, [], 'successful empty results represent a real zero, not unavailable data');
  assert.equal(empty.currency, 'PKR', 'zero amounts have a known currency');
});

test('All time includes invoices older than chart bucket caps; ranges use Karachi day boundaries', async () => {
  const now = Date.now();
  const from = reportingWindow('14d', Date.UTC(2026, 10, 25, 0)).from;
  assert.equal(from, Date.UTC(2026, 10, 11, 19), '14 inclusive Karachi dates start at local midnight');
  assert.ok(RANGES.some(row => row.value === 'all' && row.en === 'All time'));
  assert.deepEqual(reportingWindow('all', now), { from: 0, to: now });
  assert.deepEqual(reportingPeriod(new URLSearchParams(), now), [0, now]);
  assert.deepEqual(reportingPeriod(new URLSearchParams('from=0&to=0'), now), [0, 0], 'explicit epoch bounds are not confused with missing bounds');
  const f = await portalFixture();
  await f.person('Sana', 'sales_manager');
  await issue(f, now - 6 * 366 * DAY);
  await issue(f, now - DAY);
  const all = await get(f, `/erp/analytics/summary?from=0&to=${now}`);
  const year = await get(f, `/erp/analytics/summary?from=${reportingWindow('1y', now).from}&to=${now}`);
  assert.equal(all.byCurrency[0].invoiceCount, 2);
  assert.equal(year.byCurrency[0].invoiceCount, 1);
});

test('PO totals agree with Procurement records across lifecycle stages and reporting periods', async () => {
  const f = await portalFixture();
  await f.person('Pervaiz', 'purchase_manager');
  const supplierId = await f.insertSupplier({ status: 'approved' });
  const statuses = ['accepted', 'dispatched', 'received', 'cancelled'];
  for (const status of statuses) {
    const { orderId } = await f.insertPO({ supplierId });
    f.sql.prepare('UPDATE supplier_purchase_orders SET status=? WHERE id=?').run(status, orderId);
  }
  const procurement = await get(f, '/erp/procurement', 'Pervaiz');
  const purchase = await get(f, '/erp/analytics/purchase', 'Pervaiz');
  const admin = await get(f, '/erp/analytics/admin');
  assert.equal(purchase.orders.total, procurement.orders.length);
  assert.equal(admin.purchasing.orders, procurement.orders.length);
  assert.equal(admin.purchasing.orders, 4, 'a dispatched/received/cancelled PO remains an order');
  assert.deepEqual(admin.purchasing.orderStatuses, purchase.orders.byStatus);
  assert.deepEqual(purchase.orders.byStatus, statuses.slice().sort().map(status => ({ status, count: 1 })));
  assert.equal(procurement.orders.filter(row => row.status === 'accepted').length, 1, 'awaiting-dispatch count is a current stage, distinct from total orders');
  assert.deepEqual(admin.purchasing.totalsByCurrency, purchase.orders.totalsByCurrency);
  assert.equal(purchase.orders.totalsByCurrency[0].poTotalMinor, procurement.orders.filter(row => row.status !== 'cancelled').reduce((sum, row) => sum + row.total_minor, 0));
  const to = Date.now() + 1000;
  const empty = await get(f, `/erp/analytics/purchase?from=${to}&to=${to + DAY}`, 'Pervaiz');
  assert.equal(empty.orders.total, 0);
  assert.deepEqual(empty.orders.byStatus, []);
  const emptyAdmin = await get(f, `/erp/analytics/admin?from=${to}&to=${to + DAY}`);
  assert.equal(emptyAdmin.purchasing.orders, empty.orders.total);
});

test('People count the same staff events as the audit endpoint, in period, without double-counting movements', async () => {
  const f = await portalFixture();
  await f.addFinished(); // existing stock handler writes a movement and its staff audit event
  const actor = f.sql.prepare("SELECT id FROM users WHERE name='Saima'").get().id;
  const now = Date.now(), from = now - 1000, to = now;
  const addEvent = (type, at) => f.sql.prepare('INSERT INTO erp_audit_events(id,workspace_id,actor_id,actor_type,action,record_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?,?)')
    .run(uuid(), f.workspaceId, actor, type, 'stock.test', uuid(), '{}', at);
  addEvent('staff', from - 1);
  addEvent('staff', from);
  addEvent('staff', to);
  addEvent('supplier', now);
  const admin = await get(f, `/erp/analytics/admin?from=${from}&to=${to}`);
  const audit = await get(f, `/erp/admin/audit?actor=${actor}&from=${from}&to=${to}`);
  const staffIds = f.sql.prepare("SELECT id FROM erp_audit_events WHERE actor_id=? AND workspace_id=? AND actor_type='staff' AND created_at BETWEEN ? AND ?").all(actor, f.workspaceId, from, to).map(row => row.id);
  const movements = f.sql.prepare('SELECT COUNT(*) AS n FROM movements WHERE actor=? AND created_at BETWEEN ? AND ?').get(actor, from, to).n;
  assert.equal(movements, 1);
  assert.equal(admin.users.find(row => row.name === 'Saima').actions, 3);
  assert.equal(admin.users.find(row => row.name === 'Saima').actions, audit.events.filter(row => staffIds.includes(row.id)).length);
  const all = await get(f, '/erp/analytics/admin');
  assert.equal(all.users.find(row => row.name === 'Saima').actions, 4, 'default All time includes the older staff event');
});

test('Home current stock and Analytics read the same complete balances regardless of reporting period', async () => {
  const f = await portalFixture();
  await f.addFinished({ grams: 12500 });
  const home = await get(f, '/workspace');
  const admin = await get(f, '/erp/analytics/admin?from=0&to=1');
  for (const stage of ['raw', 'cops', 'wip', 'finished']) {
    assert.equal(admin.inventory[`${stage}Grams`], home.balances.filter(row => row.stage === stage).reduce((sum, row) => sum + row.grams, 0));
  }
  assert.equal(admin.inventory.finishedGrams, 12500, 'inventory is current stock, not a period flow');
});

test('reporting summary uses existing sales viewer access and invalid periods remain errors', async () => {
  const f = await portalFixture();
  for (const [name, role] of [['Sana', 'sales_manager'], ['Pervaiz', 'purchase_manager'], ['Qasim', 'quality_inspector'], ['Saima', 'supervisor'], ['Dani', 'dispatch']]) {
    await f.person(name, role);
    assert.equal((await f.call('/erp/analytics/summary', undefined, name)).status, role === 'sales_manager' ? 200 : 403);
  }
  assert.equal((await f.call('/erp/analytics/summary')).status, 200);
  assert.equal((await f.call('/erp/analytics/summary', undefined, null)).status, 401);
  for (const query of ['from=&to=1', 'from=no&to=1', 'from=2&to=1', 'from=-1&to=1']) {
    assert.equal((await f.call(`/erp/analytics/summary?${query}`)).status, 422);
  }
});
