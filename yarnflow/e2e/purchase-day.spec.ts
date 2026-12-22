import { expect, test, type Locator, type Page } from '@playwright/test';
import { origin } from './helpers';
import { ALNOOR, FAISALABAD, LAHORE, lateInBrowser, seedPurchaseDay, type PurchaseSeed } from './purchase-seed';

// The purchase manager's day on a phone (22 Dec), counted from Home the way a person works, on the seeded morning of
// e2e/purchase-seed.ts. Before (the 21 Dec build, same seed): asking suppliers for prices again took 9 taps with 4 fields
// typed (title, specifications, quantity, place), Save draft, a tick and Publish; accepting the lowest bid 6 (Bids, the
// bid, Review and accept, a tick, Accept); chasing a late order 6 with no number on the order (Back, Suppliers, find the
// card, Call) and no reminder text; registering an arrival 7 with the lot reference typed and a review step; seeing how a
// delivery went in inspection and rating the supplier 10 (the order, Back, Suppliers, Rate supplier, three stars, Save).
// Now: 3, 4, 4, 4 and 5 (7 with new stars), nothing typed.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });

async function signInAs(page: Page, language: 'en' | 'ur' = 'en') {
  await page.addInitScript(l => { try { localStorage.setItem('yf-language', l); } catch { /* private mode */ } }, language);
  await page.goto('/');
  await page.locator('ul.tp-people:not(.is-loading) button').filter({ hasText: 'Pervaiz' }).first().click();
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
async function lock(page: Page) {
  await page.clock.fastForward('15:05');
  await expect(page.getByText('Locked because nobody used it for 15 minutes')).toBeVisible();
}
async function unlock(page: Page) {
  await page.getByLabel('4-digit PIN', { exact: true }).fill('2468');
  await expect(page.getByText('Locked because nobody used it for 15 minutes')).toHaveCount(0);
}
const navTab = (page: Page, name: string) => page.locator('nav.live-bottom-nav').getByRole('button', { name: new RegExp('^' + name) });
const stage = (page: Page, name: RegExp) => page.getByRole('group', { name: 'Buying stages', exact: true }).getByRole('button', { name });
const rowIn = (page: Page, list: string, text: string) => page.getByRole('list', { name: list, exact: true }).getByRole('button').filter({ hasText: text });
const notice = (page: Page, text: string | RegExp) => page.locator('.live-success[role="status"]').filter({ hasText: text });
type Rfq = { id: string; title: string; status: string; recipient_count: number; quantity_milli: number };
const procurement = async (page: Page) => (await (await page.request.get('/api/erp/procurement')).json()) as { rfqs: Rfq[]; orders: { id: string; bid_id: string; rfq_id: string; reference: string; status: string; bill_of_lading: string }[] };
async function start(page: Page, language: 'en' | 'ur' = 'en'): Promise<PurchaseSeed> {
  const seed = await seedPurchaseDay(page.request, origin);
  await lateInBrowser(page, seed.late.id);
  await signInAs(page, language);
  return seed;
}

test('ask suppliers for prices again: 3 taps, nothing typed; the last request fills it in and Send publishes it', async ({ page }) => {
  await start(page);
  const before = (await procurement(page)).rfqs.length;
  const { count, tap } = counter();
  await tap(navTab(page, 'Buying'));
  await tap(page.getByRole('button', { name: 'Ask for prices', exact: true }));
  await expect(page.locator('.pd-from')).toContainText(/Filled in from your last price request, RFQ-\S+ \(\d+ \w+ \d{4}\)/);
  // The fields are folded away; the summary says what goes to whom.
  await expect(page.getByLabel('Price request title', { exact: true })).toBeHidden();
  const summary = page.locator('.id-summary');
  await expect(summary).toContainText('You are sending');
  await expect(summary).toContainText('YarnCombed cotton Ne 30/1, top-upPure Cotton');
  await expect(summary).toContainText('Quantity800 kg');
  // 22 Dec review bug 6: the specifications copied from the last request go to every supplier, so the summary says them.
  await expect(summary).toContainText('SpecificationsCombed ring-spun cotton, count 30/1, 2% moisture at most');
  await expect(summary).toContainText(`To3 approved suppliers${ALNOOR.company}, ${FAISALABAD.company}, ${LAHORE.company}`);
  await tap(page.getByRole('button', { name: 'Send to 3 suppliers', exact: true }));
  await expect(notice(page, 'Sent to 3 suppliers. Their bids come in under Bids.')).toBeVisible();
  expect(count).toEqual({ taps: 3, typed: 0 });
  const rfqs = (await procurement(page)).rfqs;
  expect(rfqs).toHaveLength(before + 1);
  expect(rfqs[0]).toEqual(expect.objectContaining({ title: 'Combed cotton Ne 30/1, top-up', status: 'open', recipient_count: 3, quantity_milli: 800_000 }));
});

test('a price request sent again after a lost answer and an idle lock is made and published once', async ({ page }) => {
  await page.clock.install();
  await start(page);
  await page.goto('/#/procurement/buying/price-requests');
  await page.getByRole('button', { name: 'Ask for prices', exact: true }).click();
  // A different quantity this time: one field opened, one typed; the summary follows it.
  await page.getByText('Change the details', { exact: true }).click();
  await page.getByLabel('Required quantity', { exact: true }).fill('1000');
  await expect(page.locator('.id-summary')).toContainText('Quantity1,000 kg');
  const ids: string[] = [];
  await page.route('**/api/erp/rfqs/publish', async route => {
    ids.push(JSON.parse(route.request().postData() || '{}').id);
    if (ids.length === 1) { await route.fetch(); await route.abort('connectionreset'); } else await route.fallback();
  });
  await page.getByRole('button', { name: 'Send to 3 suppliers', exact: true }).click();
  await expect(page.locator('.pb-rfq-form').getByRole('alert')).toBeVisible();
  await lock(page);
  await unlock(page);
  await expect(page.getByLabel('Required quantity', { exact: true })).toHaveValue('1000');
  await page.getByRole('button', { name: 'Send to 3 suppliers', exact: true }).click();
  await expect(notice(page, 'Sent to 3 suppliers.')).toBeVisible();
  expect(new Set(ids).size).toBe(1);
  expect((await procurement(page)).rfqs.filter(r => r.quantity_milli === 1_000_000 && r.title === 'Combed cotton Ne 30/1, top-up').map(r => r.status)).toEqual(['open']);
});

test('accept the lowest bid: 4 taps; it says where it stands and what will be ordered, to the paisa', async ({ page }) => {
  const seed = await start(page);
  // A dearer bid says how much dearer, and leads to the lowest.
  await page.goto(`/#/procurement/buying/bids/bid:${seed.january.bids.alnoor}`);
  await expect(page.locator('.pd-standing')).toHaveText(`PKR 24.50 a kg more than the lowest bid, from ${LAHORE.company}.`);
  await page.getByRole('button', { name: 'Open the lowest bid', exact: true }).click();
  await expect(page.locator('.pd-standing')).toHaveText('The lowest of 3 bids.');
  await page.goto('/#/dashboard');
  await expect(page.locator('#live-main h1')).toBeVisible();

  const { count, tap } = counter();
  await tap(navTab(page, 'Buying'));
  await tap(stage(page, /^Bids/));
  // The list keeps the paisa: PKR 1,215.50, not PKR 1,216.
  await expect(rowIn(page, 'Bids', LAHORE.company)).toContainText('PKR 1,215.50 / kg');
  await tap(rowIn(page, 'Bids', LAHORE.company));
  const form = page.getByRole('form', { name: 'Accept this bid' });
  await expect(form.locator('.pd-standing')).toHaveText('The lowest of 3 bids.');
  const summary = form.locator('.id-summary');
  await expect(summary).toContainText('You are ordering');
  await expect(summary).toContainText(`From${LAHORE.company}`);
  await expect(summary).toContainText('Goods1,000 kgCombed cotton Ne 30/1, January');
  await expect(summary).toContainText('RatePKR 1,215.50 / kg');
  await expect(summary).toContainText('TotalPKR 12,15,500.00');
  await expect(summary).toContainText('30 days after delivery');
  await tap(form.getByRole('button', { name: 'Accept and order', exact: true }));
  await expect(notice(page, new RegExp(`^Ordered 1,000 kg from ${LAHORE.company} at PKR 1,215.50 a kg\\. Purchase order PO-\\S+\\.$`))).toBeVisible();
  expect(count).toEqual({ taps: 4, typed: 0 });
  const orders = (await procurement(page)).orders.filter(o => o.rfq_id === seed.january.id);
  expect(orders.map(o => o.bid_id)).toEqual([seed.january.bids.lahore]);
});

test('an award whose answer was lost says it waits for the admin instead of refusing the second press', async ({ page }) => {
  const seed = await seedPurchaseDay(page.request, origin);
  // The owner's limit: every purchase order waits for the admin.
  await page.request.post('/api/auth/login', { data: { name: 'Anas', pin: '2468' }, headers: { Origin: origin } });
  expect((await page.request.post('/api/erp/admin/thresholds', { data: { type: 'purchase', value: 1 }, headers: { Origin: origin } })).ok()).toBeTruthy();
  await page.request.post('/api/auth/logout', { headers: { Origin: origin } });
  await signInAs(page);
  await page.goto(`/#/procurement/buying/bids/bid:${seed.january.bids.lahore}`);
  await page.route('**/api/erp/bids/award', async route => { await route.fetch(); await route.abort('connectionreset'); });
  const form = page.getByRole('form', { name: 'Accept this bid' });
  await form.getByRole('button', { name: 'Accept and order', exact: true }).click();
  // The award stood and waits for the admin (a second press is refused by the server while it waits): the screen
  // asks the server before it shows an error, and says where it is.
  await expect(notice(page, 'Sent to the admin for approval. The purchase order is made once they approve it.')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  const waiting = (await (await page.request.get('/api/erp/orders/pending-approvals')).json()).awards as { bidId: string }[];
  expect(waiting.map(award => award.bidId)).toEqual([seed.january.bids.lahore]);
});

// 21 Dec bug: a rejection whose answer was lost showed an error, and pressed again showed the server's refusal ("This
// bid was already rejected."), although the rejection had been saved. Now the screen asks the server first.
test('a rejection whose answer was lost says it is done, not refused', async ({ page }) => {
  const seed = await start(page);
  await page.goto(`/#/procurement/buying/bids/bid:${seed.january.bids.faisalabad}`);
  await page.getByRole('button', { name: 'Reject bid', exact: true }).click();
  const form = page.getByRole('form', { name: 'Reject this bid' });
  await form.getByLabel('Rejection reason', { exact: true }).fill('Price above the market this week');
  await page.route('**/api/erp/bids/reject', async route => { await route.fetch(); await route.abort('connectionreset'); });
  await form.getByRole('button', { name: 'Confirm rejection', exact: true }).click();
  await expect(page.locator('[role="status"]').filter({ hasText: 'This bid is rejected. The supplier sees the reason.' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  const bids = (await (await page.request.get('/api/erp/procurement')).json()).bids as { id: string; status: string }[];
  expect(bids.find(bid => bid.id === seed.january.bids.faisalabad)!.status).toBe('rejected');
});

test('a late order leads with Call and a WhatsApp reminder: 4 taps, the number never typed', async ({ page }) => {
  const seed = await start(page);
  const { count, tap } = counter();
  await tap(navTab(page, 'Buying'));
  await tap(stage(page, /^Orders/));
  await expect(rowIn(page, 'Orders awaiting dispatch', FAISALABAD.company)).toContainText('Late from supplier');
  await tap(rowIn(page, 'Orders awaiting dispatch', FAISALABAD.company));
  const follow = page.locator('.pd-follow');
  await expect(follow.getByRole('heading')).toHaveText('Chase the late delivery');
  const call = follow.getByRole('link', { name: `Call ${FAISALABAD.contact}`, exact: true });
  await expect(call).toHaveAttribute('href', `tel:${FAISALABAD.phone}`);
  await onFirstScreen(page, call);
  const href = decodeURIComponent((await follow.getByRole('link', { name: 'Reminder on WhatsApp', exact: true }).getAttribute('href'))!);
  expect(href).toContain(`https://wa.me/${FAISALABAD.phone.slice(1)}?text=`);
  expect(href).toContain(`Our purchase order ${seed.late.reference} for 600 kg of Carded cotton Ne 20/1 for towels was due on`);
  count.taps++; // the call itself: the phone's dialler opens with the number in it
  expect(count).toEqual({ taps: 4, typed: 0 });
});

test('register an arrival: 4 taps, nothing typed; all that is due, the material and the next number are filled in', async ({ page }) => {
  const seed = await start(page);
  const { count, tap } = counter();
  await tap(navTab(page, 'Buying'));
  await tap(stage(page, /^Arriving/));
  await tap(rowIn(page, 'Arriving', '800 kg'));
  const form = page.getByRole('form', { name: 'Register arrival' });
  await expect(form.locator('.ui-choice.is-selected')).toContainText('All that is due: 800 kg');
  await expect(form.getByLabel('Material', { exact: true })).toHaveValue(seed.product);
  await expect(form).toContainText(`As in the last arrival from ${ALNOOR.company} (RCV-2045)`);
  await expect(form.getByLabel('Lot reference', { exact: true })).toHaveValue('RCV-2046');
  const summary = form.locator('.id-summary');
  await expect(summary).toContainText('You are registering');
  await expect(summary).toContainText('ArrivalRCV-2046');
  await expect(summary).toContainText('Goods800 kgCombed cotton Ne 30/1');
  await expect(summary).toContainText(`From${ALNOOR.company}Bill of lading KHI-BL-20577`);
  await tap(form.getByRole('button', { name: 'Register arrival', exact: true }));
  await expect(notice(page, 'Arrival RCV-2046 registered: 800 kg of Combed cotton Ne 30/1. The quality inspectors are told it is ready to inspect.')).toBeVisible();
  expect(count).toEqual({ taps: 4, typed: 0 });
  const lots = (await (await page.request.get('/api/erp/qc/lots')).json()).lots as { reference: string; purchase_order_id: string; product_id: string; quantity_milli: number }[];
  expect(lots.filter(l => l.purchase_order_id === seed.topUp.id)).toEqual([expect.objectContaining({ reference: 'RCV-2046', product_id: seed.product, quantity_milli: 800_000 })]);
});

test('part of an arrival on the keypad; one whose answer was lost and then locked is registered once', async ({ page }) => {
  await page.clock.install();
  const seed = await start(page);
  await page.goto(`/#/procurement/buying/arriving/order:${seed.topUp.id}`);
  const form = page.getByRole('form', { name: 'Register arrival' });
  await form.locator('.ui-choice').filter({ hasText: 'Part of it' }).click();
  const kg = form.getByLabel('Arrived quantity, kg', { exact: true });
  await expect(kg).toHaveAttribute('inputmode', 'decimal');
  await kg.fill('900');
  await form.getByRole('button', { name: 'Register arrival', exact: true }).click();
  await expect(form.getByRole('alert')).toHaveText('Only 800 kg is still due on this order.');
  await kg.fill('450.5');
  await expect(form.locator('.id-summary')).toContainText('Goods450.5 kg');
  const ids: string[] = [];
  await page.route('**/api/erp/qc/lots', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    ids.push(JSON.parse(route.request().postData() || '{}').id);
    if (ids.length === 1) { await route.fetch(); await route.abort('connectionreset'); } else await route.fallback();
  });
  await form.getByRole('button', { name: 'Register arrival', exact: true }).click();
  await expect(form.getByRole('alert')).toBeVisible();
  await lock(page);
  await unlock(page);
  // The arrival had been saved before the lock: it is found by its request id and reported, not offered again
  // (450.5 kg would now be more than the 349.5 kg still due).
  await expect(notice(page, 'Arrival RCV-2046 was registered before the lock: 450.5 kg.')).toBeVisible();
  expect(new Set(ids).size).toBe(1);
  const lots = (await (await page.request.get('/api/erp/qc/lots')).json()).lots as { purchase_order_id: string }[];
  expect(lots.filter(l => l.purchase_order_id === seed.topUp.id)).toHaveLength(1);
  // The rest is still due, and the form is ready for it with the next number.
  await expect(page.getByRole('form', { name: 'Register arrival' }).locator('.ui-choice.is-selected')).toContainText('All that is due: 349.5 kg');
  await expect(page.getByRole('form', { name: 'Register arrival' }).getByLabel('Lot reference', { exact: true })).toHaveValue('RCV-2047');
});

test('rate a delivery from its order: arrivals and inspections beside the stars, Same as last time: 5 taps', async ({ page }) => {
  const seed = await start(page);
  const { count, tap } = counter();
  await tap(navTab(page, 'Buying'));
  await tap(stage(page, /^Arriving/));
  await tap(rowIn(page, 'Arriving', '2,500 kg'));
  const form = page.getByRole('form', { name: 'Rate this delivery' });
  await expect(form.getByRole('heading')).toHaveText(`How did ${ALNOOR.company} do?`);
  // Five arrivals of 2,450 kg; one decided, the rest with the supervisor or the inspector; the first came early.
  await expect(form.locator('.pd-facts')).toContainText('Arrived2,450 / 2,500 kgFirst arrival');
  await expect(form.locator('.pd-facts')).toContainText('early');
  await expect(form.locator('.pd-facts')).toContainText(/Inspection1 decided, \d with the supervisor, \d with the inspector/);
  await tap(form.getByRole('button', { name: /^Same as last time/ }));
  await expect(form.locator('.id-summary')).toContainText('Delivery (on time, as promised)4/5Very good');
  await expect(form.locator('.id-summary')).toContainText('Following agreed terms5/5Excellent');
  await tap(form.getByRole('button', { name: 'Save rating', exact: true }));
  await expect(notice(page, /^Rating saved for Al-Noor Spinning Mills on PO-\S+\.$/)).toBeVisible();
  expect(count).toEqual({ taps: 5, typed: 0 });
  const ratings = (await (await page.request.get(`/api/erp/suppliers/${seed.alnoorId}`)).json()).ratings as { delivery: number; quality: number; terms: number }[];
  expect(ratings.map(r => [r.delivery, r.quality, r.terms])).toEqual([[4, 4, 5], [4, 4, 5]]);
  // From an arrival waiting for inspection, the order and its rating are one tap away.
  await page.goto(`/#/procurement/buying/to-inspect/lot:${seed.lots['RCV-2045']}`);
  await page.getByRole('button', { name: 'Open the purchase order and rate the supplier', exact: true }).click();
  await expect(page.getByRole('form', { name: 'Rate this delivery' })).toBeVisible();
});

// 22 Dec review bug 5: after a save the form cleared the stars but kept the saved rating's id, so a second rating on the
// same order page was refused ("already used for a different rating"), or, with the same stars, said saved and saved nothing.
test('a second rating on the same order page is saved as its own rating', async ({ page }) => {
  const seed = await start(page);
  await navTab(page, 'Buying').click();
  await stage(page, /^Arriving/).click();
  await rowIn(page, 'Arriving', '2,500 kg').click();
  const form = page.getByRole('form', { name: 'Rate this delivery' });
  const ids: string[] = [];
  page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/erp/suppliers/ratings')) ids.push(JSON.parse(r.postData() || '{}').id); });
  const star = (row: number, n: number) => form.locator('fieldset.erp-rating-row').nth(row).getByRole('button', { name: `${n} of 5 stars` });
  for (const r of [0, 1, 2]) await star(r, 3).click();
  await form.getByRole('button', { name: 'Save rating', exact: true }).click();
  await expect(notice(page, /^Rating saved/)).toBeVisible();
  // Same page, a second rating for the same order (a later arrival), different stars.
  for (const r of [0, 1, 2]) await star(r, 2).click();
  await form.getByRole('button', { name: 'Save rating', exact: true }).click();
  await expect(form.locator('.id-summary')).toHaveCount(0);
  await expect(form.getByRole('alert')).toHaveCount(0);
  expect(ids).toHaveLength(2);
  expect(ids[1]).not.toBe(ids[0]);
  const ratings = (await (await page.request.get(`/api/erp/suppliers/${seed.alnoorId}`)).json()).ratings as { delivery: number; quality: number; terms: number }[];
  expect(ratings.map(r => [r.delivery, r.quality, r.terms])).toEqual(expect.arrayContaining([[3, 3, 3], [2, 2, 2]]));
});

test('in Urdu: summaries in Urdu with figures kept whole, 14 px minimum, nothing sideways', async ({ page }) => {
  const seed = await start(page, 'ur');
  for (const [route, title] of [['procurement/buying/price-requests', 'آپ بھیج رہے ہیں'], [`procurement/buying/bids/bid:${seed.january.bids.lahore}`, 'آپ آرڈر دے رہے ہیں'], [`procurement/buying/arriving/order:${seed.topUp.id}`, 'آپ درج کر رہے ہیں']] as const) {
    await page.goto('/#/' + route);
    if (route.endsWith('price-requests')) await page.getByRole('button', { name: 'قیمت پوچھیں', exact: true }).click();
    const summary = page.locator('.id-summary').first();
    await expect(summary.locator('h3')).toHaveText(title);
    await noSideways(page);
    expect(await smallText(page)).toEqual([]);
  }
  // The arrival's message keeps its code and kg apart from the Urdu words around them.
  await page.getByRole('form', { name: 'آمد درج کریں' }).getByRole('button', { name: 'آمد درج کریں', exact: true }).click();
  const done = await page.locator('.live-success[role="status"]').textContent();
  expect(done).toContain('\u2068RCV\u20112046\u2069');
  expect(done).toContain('\u2068800 kg\u2069');
  await page.goto(`/#/procurement/buying/orders/order:${seed.late.id}`);
  await expect(page.locator('.pd-follow h3')).toHaveText('تاخیر والی ترسیل کا پیچھا کریں');
  await expect(page.locator('.pd-follow').getByRole('link', { name: 'واٹس ایپ پر یاددہانی', exact: true })).toBeVisible();
  await noSideways(page);
});

test('on a laptop the bid and the arrival sit beside the list with nothing sideways', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const seed = await seedPurchaseDay(page.request, origin);
  await signInAs(page);
  await page.goto(`/#/procurement/buying/bids/bid:${seed.january.bids.lahore}`);
  await expect(page.getByRole('list', { name: 'Bids', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Accept and order', exact: true })).toBeVisible();
  await noSideways(page);
  expect(await smallText(page)).toEqual([]);
  await page.goto(`/#/procurement/buying/arriving/order:${seed.topUp.id}`);
  await expect(page.getByRole('button', { name: 'Register arrival', exact: true })).toBeVisible();
  await noSideways(page);
  expect(await smallText(page)).toEqual([]);
});
