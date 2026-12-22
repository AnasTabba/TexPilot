import { expect, test, type Locator, type Page } from '@playwright/test';
import { origin } from './helpers';
import { ALPHA, ZEENAT, seedDispatchDay, type DispatchSeed } from './dispatch-seed';

// The dispatch clerk's day on a phone (22 Dec), counted from Home the way a person works, on the seeded morning of
// e2e/dispatch-seed.ts. Before (the 21-22 Dec build, same seed, 390 x 844): a new load took 7 taps and 2 typed (More, New
// dispatch, the sale, the batch, vehicle, transporter, Request approval); loading the truck 4 taps and 2 typed (the
// vehicle and transporter, though the buyer's last load named them; a truck named at the request was wiped); printing a
// gate pass for a truck on the road 3 (Dispatch, the row, Print); confirming a delivery 4 and 1 typed; a short load 5 and
// 2 typed (Raise a stock issue, the kg, the words, Send), and Send pressed again raised the same issue twice. Now: 3, 2,
// 2, 3 and 4 with one number typed, each with a summary before the button.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
test.beforeEach(async ({ page }) => {
  await page.request.post('/__test/reset');
  // The print dialog is the browser's; count the calls instead.
  await page.addInitScript(() => { (window as unknown as { printed: number }).printed = 0; window.print = () => { (window as unknown as { printed: number }).printed++; }; });
});
const staff = { headers: { Origin: origin } };

async function signInAs(page: Page, name = 'Danish', language: 'en' | 'ur' = 'en') {
  await page.addInitScript(l => { try { localStorage.setItem('yf-language', l); } catch { /* private mode */ } }, language);
  await page.goto('/');
  await page.locator('ul.tp-people:not(.is-loading) button').filter({ hasText: name }).first().click();
  await page.locator('.tp-pin-input').first().fill('2468');
  await expect(page.locator('#live-main h1')).toBeAttached();
  await expect(page.locator('.home-loads')).toBeVisible();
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
/** Every button and choice in the main area is at least 44 px tall. */
async function smallTargets(page: Page) {
  return page.evaluate(() => [...document.querySelectorAll('#live-main :is(button, a.button, label.ui-choice)')].filter(element => {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && box.height < 44;
  }).map(element => `${element.tagName}.${element.className}: ${element.textContent!.trim().slice(0, 30)}`));
}
const homeRow = (page: Page, text: string) => page.locator('.home-action').getByRole('button').filter({ hasText: text });
const loads = (page: Page) => page.locator('.home-loads');
type Row = { id: string; sales_order_id: string; status: string; grams: number; vehicle: string; transporter: string; delivery_proof: string; lot_id: string };
const dispatches = async (page: Page) => (await (await page.request.get('/api/erp/dispatch')).json()).dispatches as Row[];
async function issues(page: Page) {
  expect((await page.request.post('/api/auth/login', { data: { name: 'Saima', pin: '2468' }, ...staff })).ok()).toBeTruthy();
  return (await (await page.request.get('/api/erp/dispatch/stock-issues')).json()).issues as { id: string; difference_grams: number; description: string; dispatch_id: string }[];
}
async function start(page: Page, language: 'en' | 'ur' = 'en'): Promise<DispatchSeed> {
  const seed = await seedDispatchDay(page.request, origin);
  await signInAs(page, 'Danish', language);
  return seed;
}
async function lock(page: Page) {
  await page.clock.fastForward('15:05');
  await expect(page.getByText('Locked because nobody used it for 15 minutes')).toBeVisible();
}
async function unlock(page: Page) {
  await page.getByLabel('4-digit PIN', { exact: true }).fill('2468');
  await expect(page.getByText('Locked because nobody used it for 15 minutes')).toHaveCount(0);
}

test('a new load from Home: 3 taps, nothing typed; batch, weight and the buyer\'s last truck filled in, summary first', async ({ page }) => {
  const seed = await start(page);
  const { count, tap } = counter();
  await tap(loads(page).getByRole('link', { name: 'New dispatch', exact: true }));
  const form = page.getByRole('form', { name: 'New dispatch request' });
  // Every open sale is a big choice with what is left to send: Alpha's new sale B, the rest of sale A, Zeenat's.
  await expect(form.locator('.ui-choice')).toHaveCount(3);
  await tap(form.locator('.ui-choice').filter({ hasText: `${ALPHA.company}: 50 kg to send` }).filter({ hasText: seed.saleB.reference }));
  // 1,500 kg finished, 50 kg already left the factory, 40 kg claimed by the load ready at the gate: 1,410 kg free.
  await expect(form).toContainText('From batch LOT-1024: 1,410 kg finished and free.');
  await expect(form.locator('.id-outcome .ui-choice.is-selected').last()).toContainText('All 50 kg left on the sale');
  await expect(form.getByLabel('Vehicle', { exact: true })).toHaveValue('LES-4521');
  await expect(form.getByLabel('Transporter', { exact: true })).toHaveValue('Daewoo Cargo');
  await expect(form).toContainText(`Same truck as the last load for ${ALPHA.company}`);
  const summary = form.locator('.id-summary');
  await expect(summary.locator('h3')).toHaveText('You are sending');
  await expect(summary).toContainText('Load50 kgCombed cotton Ne 30/1, batch LOT-1024');
  await expect(summary).toContainText(`To${ALPHA.company}Sale ${seed.saleB.reference}: nothing left after it`);
  await expect(summary).toContainText('TruckLES-4521Daewoo Cargo');
  expect(await smallTargets(page)).toEqual([]);
  await tap(form.getByRole('button', { name: 'Request approval', exact: true }));
  await expect(page.getByRole('status').filter({ hasText: `Sent for approval: 50 kg for ${ALPHA.company}. The sales manager decides next.` })).toBeVisible();
  expect(count).toEqual({ taps: 3, typed: 0 });
  const made = (await dispatches(page)).filter(row => row.sales_order_id === seed.saleB.id);
  expect(made).toEqual([expect.objectContaining({ status: 'pending_approval', grams: 50_000, lot_id: seed.lotId, vehicle: 'LES-4521', transporter: 'Daewoo Cargo' })]);
  // It opens on the new load, waiting for the sales manager.
  await expect(page).toHaveURL(new RegExp(`#/dispatches/all/${made[0].id}`));
  await expect(page.locator('.yf-dispatch-detail')).toContainText('Waiting for the sales manager to approve this request.');
});

test('a load never asks for more than the batch has free; a request whose answer was lost is made once', async ({ page }) => {
  const seed = await seedDispatchDay(page.request, origin);
  // A big order: 2,000 kg for Zeenat, more than the 1,410 kg free in the batch.
  expect((await page.request.post('/api/auth/login', { data: { name: 'Sana', pin: '2468' }, ...staff })).ok()).toBeTruthy();
  const buyers = (await (await page.request.get('/api/erp/sales/buyers/summary')).json()).buyers as { id: string; name: string }[];
  const big = await (await page.request.post('/api/erp/sales/invoices/generate', { data: { id: crypto.randomUUID(), buyerId: buyers.find(b => b.name === ZEENAT.company)!.id, productId: seed.productId, quantity: 2000, unit: 'kg', rateMinor: 118_000, currency: 'PKR', paymentTerms: 'Net 30 days', creditDays: 30 }, ...staff })).json();
  await page.request.post('/api/auth/logout', staff);
  await signInAs(page);
  await page.goto('/#/new-dispatch');
  const form = page.getByRole('form', { name: 'New dispatch request' });
  await form.locator('.ui-choice').filter({ hasText: big.order.reference }).click();
  const all = form.locator('.id-outcome .ui-choice').filter({ hasText: 'All this batch can give: 1,410 kg' });
  await expect(all).toHaveClass(/is-selected/);
  await expect(all).toContainText('590 kg stays on the sale for a later load');
  // Part of it, more than the batch has free: refused before anything is sent.
  await form.locator('.ui-choice').filter({ hasText: 'Part of it' }).click();
  const kgField = form.getByLabel('Kg on this load');
  await expect(kgField).toHaveAttribute('inputmode', 'decimal');
  await kgField.fill('1500');
  await expect(form).toContainText('At most 1,410 kg.');
  const sent: string[] = [];
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/api/erp/dispatch')) sent.push(JSON.parse(request.postData() || '{}').id); });
  await form.getByRole('button', { name: 'Request approval', exact: true }).click();
  await expect(form.getByRole('alert')).toContainText('This batch can give at most 1,410 kg to this sale.');
  expect(sent).toEqual([]);
  // 1,200 kg: the answer is lost on the way back, and pressing again makes one request, not two.
  await kgField.fill('1200');
  await expect(form.locator('.id-summary')).toContainText(`Sale ${big.order.reference}: 800 kg left after it`);
  let first = true;
  await page.route('**/api/erp/dispatch', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    if (first) { first = false; await route.fetch(); await route.abort('connectionreset'); } else await route.fallback();
  });
  await form.getByRole('button', { name: 'Request approval', exact: true }).click();
  await expect(form.getByRole('alert')).toBeVisible();
  await form.getByRole('button', { name: 'Request approval', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: `Sent for approval: 1,200 kg for ${ZEENAT.company}.` })).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(sent[1]).toBe(sent[0]);
  expect((await dispatches(page)).filter(row => row.sales_order_id === big.order.id).map(row => row.grams)).toEqual([1_200_000]);
});

// 22 Dec review bug 1: the kept request id was cleared only after a success. After a lost answer, leaving the screen (or
// a reload, or the idle lock) and coming back sent every later load with the spent id, and the server refused each one.
test('after a lost answer the load already on the list is said, and the next load is not refused', async ({ page }) => {
  const seed = await start(page);
  await page.goto('/#/new-dispatch');
  const form = page.getByRole('form', { name: 'New dispatch request' });
  await form.locator('.ui-choice').filter({ hasText: seed.saleB.reference }).click();
  const ids: string[] = [];
  await page.route('**/api/erp/dispatch', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    ids.push(JSON.parse(route.request().postData() || '{}').id);
    if (ids.length === 1) { await route.fetch(); await route.abort('connectionreset'); } else await route.fallback();
  });
  await form.getByRole('button', { name: 'Request approval', exact: true }).click();
  await expect(form.getByRole('alert')).toBeVisible();
  // The clerk looks at the list (the load is there), then comes back for Zeenat's sale.
  await page.goto('/#/dispatches');
  await page.goto('/#/new-dispatch');
  const again = page.getByRole('form', { name: 'New dispatch request' });
  await expect(again.getByRole('status')).toContainText(`Already sent for approval: 50 kg for ${ALPHA.company}. Request approval opens it; choose a sale for the next load.`);
  await again.locator('.ui-choice').filter({ hasText: seed.saleZ.reference }).click();
  await expect(again.getByRole('status')).toHaveCount(0);
  await again.getByRole('button', { name: 'Request approval', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: `Sent for approval: 50 kg for ${ZEENAT.company}.` })).toBeVisible();
  expect(ids).toHaveLength(2);
  expect(ids[1]).not.toBe(ids[0]);
  const made = await dispatches(page);
  expect(made.filter(row => row.sales_order_id === seed.saleB.id).map(row => row.id)).toEqual([ids[0]]);
  expect(made.find(row => row.id === ids[1])).toEqual(expect.objectContaining({ sales_order_id: seed.saleZ.id, grams: 50_000, status: 'pending_approval' }));
  // A full reload of the tab keeps nothing spent either: the next load goes out with a new id.
  await page.reload();
  await page.goto('/#/new-dispatch');
  const third = page.getByRole('form', { name: 'New dispatch request' });
  await third.locator('.ui-choice').filter({ hasText: seed.saleA.reference }).click();
  await third.getByRole('button', { name: 'Request approval', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: `Sent for approval:` })).toBeVisible();
  expect(new Set(ids).size).toBe(3);
});

test('after a lost answer, choosing another sale sends a new request instead of the spent one', async ({ page }) => {
  const seed = await start(page);
  await page.goto('/#/new-dispatch');
  const form = page.getByRole('form', { name: 'New dispatch request' });
  await form.locator('.ui-choice').filter({ hasText: seed.saleB.reference }).click();
  const ids: string[] = [];
  await page.route('**/api/erp/dispatch', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    ids.push(JSON.parse(route.request().postData() || '{}').id);
    if (ids.length === 1) { await route.fetch(); await route.abort('connectionreset'); } else await route.fallback();
  });
  await form.getByRole('button', { name: 'Request approval', exact: true }).click();
  await expect(form.getByRole('alert')).toBeVisible();
  await form.locator('.ui-choice').filter({ hasText: seed.saleZ.reference }).click();
  await form.getByRole('button', { name: 'Request approval', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: `Sent for approval: 50 kg for ${ZEENAT.company}.` })).toBeVisible();
  expect(ids).toHaveLength(2);
  expect(ids[1]).not.toBe(ids[0]);
});

test('load the truck from Home: 2 taps, nothing typed; the gate pass is the next tap, or a WhatsApp message', async ({ page }) => {
  const seed = await start(page);
  const { count, tap } = counter();
  await tap(homeRow(page, 'Dispatch approved'));
  const form = page.getByRole('form', { name: 'Record dispatch' });
  await expect(form.locator('.ui-choice.is-selected')).toContainText('All of it: 40 kg');
  // The request named no truck: the buyer's last load did.
  await expect(form.getByLabel('Vehicle', { exact: true })).toHaveValue('LES-4521');
  await expect(form.getByLabel('Transporter', { exact: true })).toHaveValue('Daewoo Cargo');
  const summary = form.locator('.id-summary');
  await expect(summary.locator('h3')).toHaveText('You are sending');
  await expect(summary).toContainText('Load40 kg');
  await expect(summary).toContainText(`To${ALPHA.company}`);
  await expect(summary).toContainText('TruckLES-4521Daewoo Cargo');
  await expect(summary).toContainText('Finished stock after1,410 kgin batch LOT-1024');
  const send = form.getByRole('button', { name: 'Mark dispatched', exact: true });
  expect((await send.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  expect(await smallTargets(page)).toEqual([]);
  await tap(send);
  await expect(page.getByRole('status').filter({ hasText: `Sent. 40 kg for ${ALPHA.company} left on LES-4521. Print the gate pass for the guard.` })).toBeVisible();
  expect(count).toEqual({ taps: 2, typed: 0 });
  const row = (await dispatches(page)).find(item => item.id === seed.ready)!;
  expect(row).toEqual(expect.objectContaining({ status: 'dispatched', vehicle: 'LES-4521', transporter: 'Daewoo Cargo' }));

  // The page is back at its top: the gate pass is one tap, on the first screen, with the truck on it.
  const print = page.getByRole('button', { name: 'Print gate pass', exact: true });
  await onFirstScreen(page, print);
  await print.click();
  expect(await page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1);
  const sheet = page.locator('body > .print-sheet:not(:empty)');
  for (const text of ['Gate pass and delivery challan', ALPHA.company, 'LES-4521', 'Daewoo Cargo', 'LOT-1024', '40 kg']) await expect(sheet).toContainText(text);
  const whatsapp = page.getByRole('link', { name: 'Send on WhatsApp', exact: true });
  const href = decodeURIComponent((await whatsapp.getAttribute('href'))!);
  expect(href).toMatch(/^https:\/\/wa\.me\/\?text=FAZ Textile Factory: gate pass DC-[0-9A-F]{8}\n/);
  expect(href).toContain('Truck: LES-4521, Daewoo Cargo');
});

test('a truck named at the request keeps its number when it is marked sent', async ({ page }) => {
  const seed = await seedDispatchDay(page.request, origin);
  const login = async (name: string) => expect((await page.request.post('/api/auth/login', { data: { name, pin: '2468' }, ...staff })).ok()).toBeTruthy();
  await login('Danish');
  const asked = await (await page.request.post('/api/erp/dispatch', { data: { id: crypto.randomUUID(), orderId: seed.saleB.id, lotId: seed.lotId, quantityMilli: 10_000, grams: 10_000, vehicle: 'LHR-9090', transporter: 'Own truck' }, ...staff })).json();
  await login('Sana');
  expect((await page.request.post('/api/erp/dispatch/requests/decide', { data: { requestId: asked.requestId, decision: 'approve', pin: '2468' }, ...staff })).ok()).toBeTruthy();
  await page.request.post('/api/auth/logout', staff);
  await signInAs(page);
  await page.goto(`/#/dispatches/all/${asked.dispatch.id}`);
  const form = page.getByRole('form', { name: 'Record dispatch' });
  await expect(form.getByLabel('Vehicle', { exact: true })).toHaveValue('LHR-9090');
  await expect(form).toContainText('From the request.');
  await form.getByRole('button', { name: 'Mark dispatched', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'left on LHR-9090' })).toBeVisible();
  // It used to be sent with the empty Vehicle field, which wiped the truck off the record and the gate pass.
  expect((await dispatches(page)).find(row => row.id === asked.dispatch.id)).toEqual(expect.objectContaining({ status: 'dispatched', vehicle: 'LHR-9090', transporter: 'Own truck' }));
});

test('a delivery from Home: 3 taps with the proof, nothing typed; the gate pass from Home is 2 taps', async ({ page }) => {
  const seed = await start(page);
  // The gate pass of a truck on the road: its row on Home, then Print.
  let k = counter();
  await k.tap(loads(page).getByRole('link', { name: new RegExp(`^${ZEENAT.company}: 30 kg on the way`) }));
  await k.tap(page.getByRole('button', { name: 'Print gate pass', exact: true }));
  expect(await page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1);
  expect(k.count).toEqual({ taps: 2, typed: 0 });

  await page.goto('/#/dashboard');
  k = counter();
  const way = loads(page).getByRole('link', { name: new RegExp(`^${ZEENAT.company}: 30 kg on the way`) });
  await expect(way).toContainText('LEB-1188');
  await expect(way).toContainText('Confirm delivery');
  await k.tap(way);
  const form = page.getByRole('form', { name: 'Confirm delivery' });
  await k.tap(form.getByRole('button', { name: 'Signed challan back', exact: true }));
  const summary = form.locator('.id-summary');
  await expect(summary.locator('h3')).toHaveText('You are confirming');
  await expect(summary).toContainText(`Delivered30 kgto ${ZEENAT.company}`);
  await expect(summary).toContainText('TruckLEB-1188');
  await expect(summary).toContainText('ProofSigned challan back');
  expect(await smallTargets(page)).toEqual([]);
  await k.tap(form.getByRole('button', { name: 'Mark delivered', exact: true }));
  await expect(page.getByRole('status').filter({ hasText: `Delivered: 30 kg to ${ZEENAT.company}.` })).toBeVisible();
  expect(k.count).toEqual({ taps: 3, typed: 0 });
  expect((await dispatches(page)).find(row => row.id === seed.onTheWay)).toEqual(expect.objectContaining({ status: 'delivered', delivery_proof: 'Signed challan back' }));
  await page.goto('/#/dashboard');
  await expect(loads(page)).toContainText('No truck is on the road and nothing is on hold.');
});

test('a short load goes to the supervisor from the truck screen: 4 taps, one number; it is raised once', async ({ page }) => {
  await page.clock.install();
  const seed = await start(page);
  const { count, tap, type } = counter();
  await tap(homeRow(page, 'Dispatch approved'));
  const form = page.getByRole('form', { name: 'Record dispatch' });
  await tap(form.locator('.ui-choice').filter({ hasText: 'Less: the load is short' }));
  const onTruck = form.getByLabel('Kg on the truck');
  await expect(onTruck).toHaveAttribute('inputmode', 'decimal');
  await type(onTruck, '37.5');
  const summary = form.locator('.id-summary');
  await expect(summary.locator('h3')).toHaveText('You are reporting');
  await expect(summary).toContainText('Short2.5 kg37.5 kg on the truck of 40 kg');
  await expect(summary).toContainText('nothing comes off stock now');
  // The phone locks before Send: the same person gets the kg back, with the same request id.
  await lock(page);
  await unlock(page);
  await expect(onTruck).toHaveValue('37.5');
  const ids: string[] = [];
  await page.route('**/api/erp/dispatch/stock-issues', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    ids.push(JSON.parse(route.request().postData() || '{}').id);
    if (ids.length === 1) { await route.fetch(); await route.abort('connectionreset'); } else await route.fallback();
  });
  await tap(form.getByRole('button', { name: 'Send to the supervisor', exact: true }));
  await expect(form.getByRole('alert')).toBeVisible();
  await form.getByRole('button', { name: 'Send to the supervisor', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Sent to the supervisor: 2.5 kg short on batch LOT-1024. This load waits until they decide.' })).toBeVisible();
  expect(count).toEqual({ taps: 4, typed: 1 });
  expect(ids).toHaveLength(2);
  expect(ids[1]).toBe(ids[0]);
  // Pressed once more: the kg are gone, so nothing is raised again, and the same spot does not send the truck.
  await expect(onTruck).toHaveValue('');
  await form.getByRole('button', { name: 'Send to the supervisor', exact: true }).click();
  await expect(form.getByRole('alert')).toContainText('Type how many kg are on the truck.');
  expect((await dispatches(page)).find(row => row.id === seed.ready)!.status).toBe('approved');
  const raised = (await issues(page)).filter(issue => issue.dispatch_id === seed.ready);
  expect(raised).toEqual([expect.objectContaining({ difference_grams: 2500 })]);
  expect(raised[0].description).toContain(`Loading for ${ALPHA.company} (${seed.saleA.reference}): 37.5 kg on the truck of 40 kg approved, 2.5 kg short.`);
});

test('a stock issue sent from "Raise a stock issue" and pressed again is raised once', async ({ page }) => {
  const seed = await start(page);
  await page.goto(`/#/dispatches/all/${seed.ready}`);
  await page.getByText('Raise a stock issue').click();
  const issue = page.getByRole('form', { name: 'Stock shortage or mismatch' });
  await issue.getByText('Mismatch', { exact: true }).click();
  await issue.getByLabel('Difference (kg)').fill('1');
  await issue.getByLabel('Describe the mismatch').fill('Label says LOT-1023 on two cartons');
  await issue.getByRole('button', { name: 'Send issue to supervisor', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Stock issue sent to the supervisor.' })).toBeVisible();
  // The form is empty again: a second press asks for the details instead of raising the same issue twice.
  await expect(issue.getByLabel('Describe the mismatch')).toHaveValue('');
  await issue.getByRole('button', { name: 'Send issue to supervisor', exact: true }).click();
  await page.waitForTimeout(500);
  expect((await issues(page)).filter(row => row.dispatch_id === seed.ready)).toHaveLength(1);
});

test('in Urdu: Home, the new load, the truck and the delivery read in Urdu with figures kept whole; 14 px, nothing sideways', async ({ page }) => {
  const seed = await start(page, 'ur');
  await expect(loads(page).getByRole('heading')).toHaveText('آپ کا مال');
  await expect(loads(page).getByRole('link').first()).toContainText('راستے میں');
  await noSideways(page);
  await page.goto('/#/new-dispatch');
  const form = page.getByRole('form', { name: 'نئی ڈسپیچ درخواست' });
  await form.locator('.ui-choice').filter({ hasText: seed.saleB.reference.replace(/-/g, '\u2011') }).click();
  await expect(form.locator('.id-summary h3')).toHaveText('آپ بھیج رہے ہیں');
  await expect(form.getByRole('button', { name: 'منظوری مانگیں', exact: true })).toBeVisible();
  await noSideways(page);
  expect(await smallText(page)).toEqual([]);
  for (const [id, title, apart] of [[seed.ready, 'آپ بھیج رہے ہیں', '\u2068LOT\u20111024\u2069'], [seed.onTheWay, 'آپ تصدیق کر رہے ہیں', `\u2068${ZEENAT.company}\u2069`]]) {
    await page.goto(`/#/dispatches/all/${id}`);
    const summary = page.locator('.id-summary');
    await expect(summary.locator('h3')).toHaveText(title);
    // Batches and names inside Urdu lines are set apart from the words around them; a batch never breaks at its hyphen.
    expect(await summary.textContent()).toContain(apart);
    await noSideways(page);
    expect(await smallText(page)).toEqual([]);
  }
  await expect(page.getByRole('button', { name: 'پہنچائی گئی درج کریں', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'واٹس ایپ پر بھیجیں', exact: true })).toBeVisible();
  await page.goto(`/#/dispatches/all/${seed.ready}`);
  await page.locator('.ui-choice').filter({ hasText: 'کم: مال پورا نہیں' }).click();
  await page.getByLabel('گاڑی میں کلو').fill('38');
  await expect(page.locator('.id-summary h3')).toHaveText('آپ رپورٹ کر رہے ہیں');
  await expect(page.getByRole('button', { name: 'سپروائزر کو بھیجیں', exact: true })).toBeVisible();
});

test('on a laptop the truck form sits beside the list and the new load fits the page', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const seed = await seedDispatchDay(page.request, origin);
  await signInAs(page);
  await page.goto(`/#/dispatches/all/${seed.ready}`);
  const list = page.getByRole('list', { name: 'Dispatches' });
  const form = page.getByRole('form', { name: 'Record dispatch' });
  await expect(list).toBeVisible();
  await expect(form).toBeVisible();
  expect((await form.boundingBox())!.x).toBeGreaterThan((await list.boundingBox())!.x + (await list.boundingBox())!.width - 1);
  await noSideways(page);
  expect(await smallText(page)).toEqual([]);
  await page.goto('/#/new-dispatch');
  await page.getByRole('form', { name: 'New dispatch request' }).locator('.ui-choice').first().click();
  await expect(page.locator('.id-summary')).toBeVisible();
  await noSideways(page);
  expect(await smallText(page)).toEqual([]);
});
