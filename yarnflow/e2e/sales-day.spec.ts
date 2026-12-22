import { expect, test, type Locator, type Page } from '@playwright/test';
import { origin } from './helpers';
import { ALPHA, ZEENAT, overdueInBrowser, seedSalesDay, type SalesSeed } from './sales-seed';

// The sales manager's day on a phone (22 Dec), counted from Home the way a person works, on the seeded morning of
// e2e/sales-seed.ts. Before (the 21 Dec build, same seed): a quote took 5 taps and the rate typed, with credit days left
// at 30 while the buyer asked for 45; invoicing an accepted quote 5 taps (More, Buyer requests, Quoted, the request, Note
// sale) and it landed on the list; a payment 4; holding a dispatch for an overdue buyer 6 taps and 2 typed (reason, PIN),
// with nothing on the page saying the buyer was overdue; approving one 3 with the PIN; following up an overdue invoice and
// rating the buyer 12 taps plus the phone number typed into the dialler; a new invoice on the buyer's usual terms 10 taps
// and 4 typed. Now: 2, 3, 3, 3 with the PIN, 3 with the PIN, 9 (or 7 with "Same as last time"), and 5 with 1 typed.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });
const staff = { headers: { Origin: origin } };

async function signInAs(page: Page, language: 'en' | 'ur' = 'en') {
  await page.addInitScript(l => { try { localStorage.setItem('yf-language', l); } catch { /* private mode */ } }, language);
  await page.goto('/');
  await page.locator('ul.tp-people:not(.is-loading) button').filter({ hasText: 'Sana' }).first().click();
  await page.locator('.tp-pin-input').first().fill('2468');
  await expect(page.locator('#live-main h1')).toBeVisible();
}
/** Counts every press and every field typed, the way a person would. */
function counter() {
  const count = { taps: 0, typed: 0 };
  return { count, tap: async (target: Locator) => { count.taps++; await target.click(); }, type: async (target: Locator, value: string) => { count.taps++; count.typed++; await target.fill(value); } };
}
/** On the screen as it opens: below the top, above the bottom bar, no scrolling. */
async function onFirstScreen(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  const box = (await target.boundingBox())!;
  const nav = (await page.locator('nav.live-bottom-nav').boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(nav.y);
}
async function noSideways(page: Page) { expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0); }
async function smallText(page: Page) {
  return page.evaluate(() => [...document.querySelectorAll('#live-main *')].filter(element => {
    const own = [...element.childNodes].some(node => node.nodeType === 3 && node.textContent!.trim());
    const box = element.getBoundingClientRect(), style = getComputedStyle(element);
    return own && box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && parseFloat(style.fontSize) < 14;
  }).map(element => `${element.tagName}.${element.className}: ${element.textContent!.trim().slice(0, 30)}`));
}
const homeRow = (page: Page, text: string) => page.locator('.home-action').getByRole('button').filter({ hasText: text });
const navTab = (page: Page, name: string) => page.locator('nav.live-bottom-nav').getByRole('button', { name: new RegExp('^' + name) });
const sales = async (page: Page) => (await (await page.request.get('/api/erp/sales')).json()) as { revisions: { buyer_po_id: string; status: string; price_minor: number; credit_days: number; product_id: string | null }[];
  invoices: { id: string; number: string; buyer_id: string; total_minor: number; credit_days: number; outstanding_minor: number; status: string }[]; invoicePayments: { invoice_id: string; amount_minor: number }[] };
const dispatchStatus = async (page: Page, id: string) => ((await (await page.request.get('/api/erp/dispatch')).json()).dispatches as { id: string; status: string; hold_reason: string | null }[]).find(row => row.id === id)!;
async function start(page: Page, language: 'en' | 'ur' = 'en'): Promise<SalesSeed> {
  const seed = await seedSalesDay(page.request, origin);
  await overdueInBrowser(page, seed.zeenatInvoice.id);
  await signInAs(page, language);
  return seed;
}

test('send a quote from Home: 2 taps, nothing typed; the rate is the buyer\'s last price and the credit days their own', async ({ page }) => {
  const seed = await start(page);
  const { count, tap } = counter();
  await tap(homeRow(page, seed.newRequest.reference));
  const form = page.getByRole('form', { name: 'Quote for this request' });
  await expect(form.getByLabel('Rate per kg, PKR')).toHaveValue('1180.00');
  await expect(form.getByLabel('Rate per kg, PKR')).toHaveAttribute('inputmode', 'decimal');
  await expect(form.getByLabel('Credit days')).toHaveValue('45');
  await expect(form.getByLabel('Credit days')).toHaveAttribute('inputmode', 'numeric');
  await expect(form).toContainText(`Last time ${ALPHA.company} paid PKR 1,180.00 a kg`);
  const summary = form.locator('.id-summary');
  await expect(summary).toContainText('You are sending');
  // 200 kg at PKR 1,180.00: PKR 2,36,000.00 before GST, PKR 42,480.00 GST at 18%.
  await expect(summary).toContainText('TotalPKR 2,78,480.00');
  await expect(summary).toContainText('PKR 2,36,000.00 + GST 18%');
  await expect(summary).toContainText('Credit45 days');
  // 22 Dec review bug 4: the material is taken from the buyer's last order and sent, so the summary says it and where from.
  await expect(summary).toContainText(`MaterialCombed cotton Ne 30/1From ${ALPHA.company}'s last order`);
  await tap(form.getByRole('button', { name: 'Send quote', exact: true }));
  await expect(page.getByRole('status').filter({ hasText: `Quote sent to ${ALPHA.company}: PKR 1,180.00 a kg, 45 days credit.` })).toBeVisible();
  expect(count).toEqual({ taps: 2, typed: 0 });
  const quotes = (await sales(page)).revisions.filter(row => row.buyer_po_id === seed.newRequest.id);
  expect(quotes).toEqual([expect.objectContaining({ status: 'sent', price_minor: 118_000, credit_days: 45, product_id: seed.productId })]);
});

test('a quote whose answer was lost is sent once when pressed again; offline it says nothing is lost', async ({ page }) => {
  const seed = await start(page);
  await page.goto(`/#/buyer-rfqs/open/${seed.newRequest.id}`);
  const form = page.getByRole('form', { name: 'Quote for this request' });
  await form.getByLabel('Rate per kg, PKR').fill('1195.50');
  const ids: string[] = [];
  await page.route('**/api/erp/sales/quotes', async route => {
    ids.push(JSON.parse(route.request().postData() || '{}').id);
    if (ids.length === 1) { await route.fetch(); await route.abort('connectionreset'); } else await route.fallback();
  });
  await form.getByRole('button', { name: 'Send quote', exact: true }).click();
  await expect(form.getByRole('alert')).toBeVisible();
  await form.getByRole('button', { name: 'Send quote', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Quote sent to Alpha Knits: PKR 1,195.50 a kg' })).toBeVisible();
  expect(new Set(ids).size).toBe(1);
  expect((await sales(page)).revisions.filter(row => row.buyer_po_id === seed.newRequest.id).map(row => row.status)).toEqual(['sent']);
});

test('invoice an accepted quote: 3 taps from Invoices, the exact amount and due date first, and the invoice opens', async ({ page }) => {
  const seed = await start(page);
  const { count, tap } = counter();
  await tap(navTab(page, 'Invoices'));
  await tap(page.locator('.sd-accepted').getByRole('link').filter({ hasText: seed.accepted.reference }));
  const form = page.getByRole('form', { name: 'Issue the invoice' });
  // 100 kg at PKR 1,180.00 = PKR 1,18,000.00; GST 18% = PKR 21,240.00.
  await expect(form.locator('.id-summary')).toContainText('TotalPKR 1,39,240.00');
  await expect(form.locator('.id-summary')).toContainText('PKR 1,18,000.00 + GST PKR 21,240.00');
  await expect(form.locator('.id-summary')).toContainText('45 days credit');
  await tap(form.getByRole('button', { name: 'Issue invoice', exact: true }));
  await expect(page.getByRole('status').filter({ hasText: /^Invoice INV-\S+ issued for PKR 1,39,240.00\.$/ })).toBeVisible();
  expect(count).toEqual({ taps: 3, typed: 0 });
  const issued = (await sales(page)).invoices.find(row => row.total_minor === 13_924_000)!;
  expect(issued.credit_days).toBe(45);
  await expect(page).toHaveURL(new RegExp(`invoices/${issued.id}`));
});

test('record a payment: 3 taps with the full balance chosen; a lost answer saves it once; part payments on the keypad', async ({ page }) => {
  const seed = await start(page);
  const { count, tap } = counter();
  await tap(navTab(page, 'Invoices'));
  await tap(page.getByRole('list', { name: 'Invoices' }).getByRole('button').filter({ hasText: seed.alphaInvoice.number }));
  const form = page.getByRole('form', { name: 'Record payment' });
  await expect(form.locator('.ui-choice.is-selected')).toContainText('The full balance: PKR 49,620.00');
  await expect(form.locator('.id-summary')).toContainText('Left to collectPKR 0.00Paid in full');
  const ids: string[] = [];
  await page.route('**/api/erp/sales/payments', async route => {
    ids.push(JSON.parse(route.request().postData() || '{}').id);
    if (ids.length === 1) { await route.fetch(); await route.abort('connectionreset'); } else await route.fallback();
  });
  await tap(form.getByRole('button', { name: 'Save payment', exact: true }));
  await expect(form.getByRole('alert')).toBeVisible();
  await form.getByRole('button', { name: 'Save payment', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: `Payment of PKR 49,620.00 recorded. Invoice ${seed.alphaInvoice.number} is paid in full.` })).toBeVisible();
  expect(count).toEqual({ taps: 3, typed: 0 });
  expect(new Set(ids).size).toBe(1);
  expect((await sales(page)).invoicePayments.filter(row => row.invoice_id === seed.alphaInvoice.id).map(row => row.amount_minor).sort()).toEqual([2_000_000, 4_962_000]);

  // Part of the overdue invoice: the amount on the keypad, the summary says what is left, to the paisa.
  await page.goto(`/#/invoices/owed/${seed.zeenatInvoice.id}`);
  const part = page.getByRole('form', { name: 'Record payment' });
  await part.locator('.ui-choice').filter({ hasText: 'Part of it' }).click();
  const amount = part.getByLabel('Amount received, PKR');
  await expect(amount).toHaveAttribute('inputmode', 'decimal');
  await amount.fill('50000.25');
  await part.getByRole('button', { name: 'Yesterday', exact: true }).click();
  await expect(part.locator('.id-summary')).toContainText('Left to collectPKR 64,270.95');
  await part.getByRole('button', { name: 'Save payment', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Payment of PKR 50,000.25 recorded. PKR 64,270.95 is left to collect.' })).toBeVisible();
});

// 22 Dec review bug 2: the payment panel's kept request id was forgotten only after a success. A part payment whose answer
// was lost (it was saved), then a reload, brought the spent id back, and every later payment on that invoice was refused.
test('after a lost answer on a part payment and a reload, the rest of the money is saved, not refused', async ({ page }) => {
  const seed = await start(page);
  await page.goto(`/#/invoices/owed/${seed.zeenatInvoice.id}`);
  const part = page.getByRole('form', { name: 'Record payment' });
  await part.locator('.ui-choice').filter({ hasText: 'Part of it' }).click();
  await part.getByLabel('Amount received, PKR').fill('50000.25');
  const ids: string[] = [];
  await page.route('**/api/erp/sales/payments', async route => {
    ids.push(JSON.parse(route.request().postData() || '{}').id);
    if (ids.length === 1) { await route.fetch(); await route.abort('connectionreset'); } else await route.fallback();
  });
  await part.getByRole('button', { name: 'Save payment', exact: true }).click();
  await expect(part.getByRole('alert')).toBeVisible();
  // The page is read again (refresh, idle lock): the 50,000.25 shows as paid, and the panel says so. Later the rest comes in.
  await page.reload();
  await page.goto(`/#/invoices/owed/${seed.zeenatInvoice.id}`);
  const next = page.getByRole('form', { name: 'Record payment' });
  await expect(next.getByRole('status')).toContainText('A payment of PKR 50,000.25 was already saved on this invoice.');
  await expect(next.locator('.ui-choice.is-selected')).toContainText('The full balance: PKR 64,270.95');
  await next.getByRole('button', { name: 'Save payment', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: `Payment of PKR 64,270.95 recorded. Invoice ${seed.zeenatInvoice.number} is paid in full.` })).toBeVisible();
  expect(ids).toHaveLength(2);
  expect(ids[1]).not.toBe(ids[0]);
  expect((await sales(page)).invoicePayments.filter(row => row.invoice_id === seed.zeenatInvoice.id).map(row => row.amount_minor).sort()).toEqual([5_000_025, 6_427_095]);
});

test('dispatch approval: the buyer\'s overdue money is in the summary; Hold is 2 taps and the PIN, Approve the same', async ({ page }) => {
  const seed = await start(page);
  let k = counter();
  await k.tap(homeRow(page, seed.zeenatOrder));
  const summary = page.locator('.id-summary');
  await expect(summary).toContainText('You are approving');
  await expect(summary).toContainText('Load40 kg');
  await expect(summary).toContainText(`PKR 1,14,271.20 overdue, invoice ${seed.zeenatInvoice.number}`);
  const approve = page.getByRole('button', { name: 'Approve dispatch', exact: true });
  await onFirstScreen(page, approve);
  await k.tap(page.getByRole('button', { name: 'Hold: payment overdue', exact: true }));
  await k.type(page.getByRole('dialog', { name: 'Confirm with your PIN' }).getByLabel('Your 4-digit PIN', { exact: true }), '2468');
  await expect(page.getByRole('status').filter({ hasText: 'On hold: payment overdue. The loading bay sees why.' })).toBeVisible();
  expect(k.count).toEqual({ taps: 3, typed: 1 });
  const held = await dispatchStatus(page, seed.zeenatDispatch);
  expect(held.status).toBe('on_hold');
  expect(held.hold_reason).toBe(`PKR 1,14,271.20 overdue on invoice ${seed.zeenatInvoice.number}`);

  await page.goto('/#/dashboard');
  k = counter();
  await k.tap(homeRow(page, seed.alphaOrder));
  await expect(page.locator('.id-summary')).toContainText('Nothing overdue');
  await expect(page.getByRole('button', { name: 'Hold: payment overdue', exact: true })).toHaveCount(0);
  await onFirstScreen(page, page.getByRole('button', { name: 'Approve dispatch', exact: true }));
  await k.tap(page.getByRole('button', { name: 'Approve dispatch', exact: true }));
  await k.type(page.getByRole('dialog', { name: 'Confirm with your PIN' }).getByLabel('Your 4-digit PIN', { exact: true }), '2468');
  await expect(page.getByRole('status').filter({ hasText: 'Approved. 30 kg of batch LOT-1024 can now be loaded for Alpha Knits.' })).toBeVisible();
  expect(k.count).toEqual({ taps: 3, typed: 1 });
  expect((await dispatchStatus(page, seed.alphaDispatch)).status).toBe('approved');
});

test('follow up an overdue buyer and rate them: call and WhatsApp from the invoice, Rate buyer first on the buyer page', async ({ page }) => {
  const seed = await start(page);
  const { count, tap } = counter();
  await tap(navTab(page, 'Invoices'));
  await tap(page.getByRole('list', { name: 'Invoices' }).getByRole('button').filter({ hasText: seed.zeenatInvoice.number }));
  const follow = page.locator('.sd-follow');
  await expect(follow.getByRole('heading')).toHaveText('Follow up the overdue payment');
  const call = follow.getByRole('link', { name: 'Call Zeenat Bibi', exact: true });
  await expect(call).toHaveAttribute('href', 'tel:+923217654321');
  const whatsapp = follow.getByRole('link', { name: 'Reminder on WhatsApp', exact: true });
  const href = decodeURIComponent((await whatsapp.getAttribute('href'))!);
  expect(href).toContain('https://wa.me/923217654321?text=');
  expect(href).toContain(`invoice ${seed.zeenatInvoice.number} for PKR 1,14,271.20 was due on`);
  count.taps++; // the call itself: the phone's dialler opens with the number in it
  await tap(follow.getByRole('button', { name: 'Open buyer to rate them', exact: true }));
  await tap(page.getByRole('button', { name: 'Rate buyer', exact: true }));
  const form = page.getByRole('form', { name: 'Rate buyer' });
  for (const row of ['Payment terms followed', 'Communication', 'Orders as agreed']) await tap(form.getByRole('group', { name: row }).getByRole('button', { name: '2 of 5 stars', exact: true }));
  await expect(form.locator('.id-summary')).toContainText('Payment terms followed2/5Fair');
  await tap(form.getByRole('button', { name: 'Save rating', exact: true }));
  await expect(page.getByRole('status').filter({ hasText: 'Rating saved.' })).toBeVisible();
  expect(count).toEqual({ taps: 9, typed: 0 });

  // The next time, the last rating is one tap.
  await page.getByRole('button', { name: 'Rate buyer', exact: true }).click();
  const again = page.getByRole('form', { name: 'Rate buyer' });
  await again.getByRole('button', { name: /^Same as last time/ }).click();
  await expect(again.locator('.id-summary')).toContainText('Orders as agreed2/5');
  await again.getByRole('button', { name: 'Save rating', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Rating saved.' })).toBeVisible();
  const ratings = (await (await page.request.get(`/api/erp/buyer-ratings?buyerId=${seed.zeenatId}`)).json()).ratings as { payment: number }[];
  expect(ratings.map(row => row.payment)).toEqual([2, 2]);
});

test('a new invoice for a returning buyer starts from their last order: 5 taps, the quantity typed', async ({ page }) => {
  const seed = await start(page);
  const { count, tap, type } = counter();
  await tap(navTab(page, 'Invoices'));
  await tap(page.getByRole('button', { name: 'New invoice', exact: true }));
  const form = page.getByRole('form', { name: 'New invoice' });
  count.taps++; await form.getByLabel('Buyer', { exact: true }).selectOption({ label: ALPHA.company });
  await expect(form.getByLabel(/^Rate per unit/)).toHaveValue('1180.00');
  await expect(form).toContainText(`Rate, material and terms start from ${ALPHA.company}'s last order`);
  await type(form.getByLabel('Quantity', { exact: true }), '25');
  // 25 kg at PKR 1,180.00 = PKR 29,500.00; GST 18% = PKR 5,310.00; due in 45 days.
  await expect(form.locator('.id-summary')).toContainText('TotalPKR 34,810.00');
  await expect(form.locator('.id-summary')).toContainText('45 days credit');
  await tap(form.getByRole('button', { name: 'Issue invoice', exact: true }));
  await expect(page.getByRole('status').filter({ hasText: 'Invoice issued.' })).toBeVisible();
  expect(count).toEqual({ taps: 5, typed: 1 });
  const issued = (await sales(page)).invoices.find(row => row.buyer_id === seed.alphaId && row.total_minor === 3_481_000)!;
  expect(issued.credit_days).toBe(45);
});

// After a lost answer the invoice was issued; changing the quantity and pressing again must not issue a second one, and
// the refusal must say what happened, not "request ID".
test('a new invoice whose answer was lost, changed and pressed again, says it was already issued and issues no second', async ({ page }) => {
  const seed = await start(page);
  await navTab(page, 'Invoices').click();
  await page.getByRole('button', { name: 'New invoice', exact: true }).click();
  const form = page.getByRole('form', { name: 'New invoice' });
  await form.getByLabel('Buyer', { exact: true }).selectOption({ label: ALPHA.company });
  await form.getByLabel('Quantity', { exact: true }).fill('25');
  let calls = 0;
  await page.route('**/api/erp/sales/invoices/generate', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    calls++;
    if (calls === 1) { await route.fetch(); await route.abort('connectionreset'); } else await route.fallback();
  });
  await form.getByRole('button', { name: 'Issue invoice', exact: true }).click();
  await expect(form.getByRole('alert')).toBeVisible();
  await form.getByLabel('Quantity', { exact: true }).fill('30');
  await form.getByRole('button', { name: 'Issue invoice', exact: true }).click();
  await expect(form.getByRole('alert')).toContainText('An invoice from this form was already issued when the connection dropped');
  expect(calls).toBe(2);
  expect((await sales(page)).invoices.filter(row => row.buyer_id === seed.alphaId && [2_950_000 * 1.18, 3_540_000 * 1.18].map(Math.round).includes(row.total_minor))).toHaveLength(1);
});

// 22 Dec review bug 3: switching to a buyer with no past orders kept the previous buyer's rate and credit terms, with no
// "start from" line, so they looked like the form's own and an invoice to the new buyer went out at them.
test('a new invoice: switching to a buyer with no orders clears the last buyer\'s rate and terms', async ({ page }) => {
  await seedSalesDay(page.request, origin);
  await page.request.post('/api/buyer/register', { data: { id: crypto.randomUUID(), company: 'New Buyer Co', contactName: 'Nadia', email: 'nb@example.com', phone: '+923001110000', city: 'Lahore', password: 'Nb-pass-2026-xx' }, ...staff });
  expect((await page.request.post('/api/auth/login', { data: { name: 'Sana', pin: '2468' }, ...staff })).ok()).toBeTruthy();
  const row = ((await (await page.request.get('/api/erp/sales/buyers/summary')).json()).buyers as { id: string; name: string; version: number }[]).find(b => b.name === 'New Buyer Co')!;
  expect((await page.request.post('/api/erp/sales/buyers/review', { data: { id: row.id, status: 'active', version: row.version }, ...staff })).ok()).toBeTruthy();
  await page.request.post('/api/auth/logout', staff);
  await signInAs(page);
  await navTab(page, 'Invoices').click();
  await page.getByRole('button', { name: 'New invoice', exact: true }).click();
  const form = page.getByRole('form', { name: 'New invoice' });
  await form.getByLabel('Buyer', { exact: true }).selectOption({ label: ZEENAT.company });
  await expect(form.getByLabel(/^Rate per unit/)).toHaveValue('1210.50');
  await form.getByLabel('Buyer', { exact: true }).selectOption({ label: 'New Buyer Co' });
  await expect(form).not.toContainText('start from');
  await expect(form.getByLabel(/^Rate per unit/)).toHaveValue('');
  await expect(form.getByLabel('Terms text', { exact: true })).toHaveValue('Net 30 days');
  await expect(form.getByLabel('Credit days', { exact: true })).toHaveValue('30');
  await form.getByLabel('Quantity', { exact: true }).fill('10');
  await form.getByLabel(/^Rate per unit/).fill('1000');
  await expect(form.locator('.id-summary')).toContainText('New Buyer Co');
  await expect(form.locator('.id-summary')).toContainText('PKR 1,000.00 / kg');
  await expect(form.locator('.id-summary')).toContainText('30 days credit');
});

test('in Urdu: summaries in Urdu with figures kept whole, 14 px minimum, nothing sideways', async ({ page }) => {
  const seed = await start(page, 'ur');
  for (const route of [`buyer-rfqs/open/${seed.newRequest.id}`, `invoices/owed/${seed.zeenatInvoice.id}`, `dispatch-requests/pending_approval/${seed.zeenatDispatch}`, `buyer-rfqs/all/${seed.accepted.id}`]) {
    await page.goto('/#/' + route);
    const summary = page.locator('.id-summary').first();
    await expect(summary).toBeVisible();
    await expect(summary.locator('h3')).toHaveText(/^آپ (بھیج|درج کر|منظور کر|جاری کر) رہے ہیں$/);
    await noSideways(page);
    expect(await smallText(page)).toEqual([]);
  }
  // On the dispatch: the overdue money and its invoice are set apart from the Urdu words around them.
  const overdue = await page.goto(`/#/dispatch-requests/pending_approval/${seed.zeenatDispatch}`).then(() => page.locator('.sd-bad').textContent());
  expect(overdue).toContain('\u2068PKR 1,14,271.20\u2069');
  expect(overdue).toContain(seed.zeenatInvoice.number.replace(/-/g, '\u2011'));
  await onFirstScreen(page, page.getByRole('button', { name: 'ڈسپیچ منظور کریں', exact: true }));
});

test('on a laptop the quote and the dispatch decision fit beside the list', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const seed = await seedSalesDay(page.request, origin);
  await signInAs(page);
  await page.goto(`/#/dispatch-requests/pending_approval/${seed.alphaDispatch}`);
  const approve = page.getByRole('button', { name: 'Approve dispatch', exact: true });
  await expect(approve).toBeVisible();
  expect((await approve.boundingBox())!.y + 52).toBeLessThanOrEqual(768);
  await page.goto(`/#/buyer-rfqs/open/${seed.newRequest.id}`);
  await expect(page.getByRole('button', { name: 'Send quote', exact: true })).toBeVisible();
  await noSideways(page);
  expect(await smallText(page)).toEqual([]);
});
