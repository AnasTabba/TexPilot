import { expect, test, type Locator, type Page } from '@playwright/test';
import { apiPost, signIn } from './helpers';

// On a phone the purchasing lists lead with what needs doing, in words, with their prices and weights lined up on the
// right. An opened bid, order or price request is its own page: Back sits under the top bar, and the main action sits
// on the first screen, above the bottom bar, not behind it. Before, a record was a full-screen sheet whose Save
// floated over its own fields and whose main action was several screens down.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });

const why = { interventionReason: 'Purchase manager not set up yet' };
const day = 86400000;
const password = 'Supplier password 2026 strong';

// Two approved suppliers bid on one open price request; a second request is awarded and its goods are sent.
async function purchasing(page: Page) {
  await signIn(page, 'Anas');
  for (const [company, email] of [['Lahore Cotton Mills', 'lcm@factory.test'], ['Faisalabad Spinning Co', 'fsc@factory.test']])
    await apiPost(page, '/portal/register', { company, contactName: 'Contact person', email, phone: '+923001234567', categories: ['cotton'], password });
  const pending = (await (await page.request.get('/api/erp/suppliers?status=pending')).json()).suppliers as { id: string; version?: number }[];
  for (const supplier of pending) await apiPost(page, '/erp/suppliers/review', { id: supplier.id, version: supplier.version ?? 1, status: 'approved', reason: 'Checked company identity', ...why });
  const request = async (title: string, kg: number) => {
    const { rfq } = await apiPost<{ rfq: { id: string } }>(page, '/erp/rfqs', { id: crypto.randomUUID(), title, categoryId: 'cotton', specifications: 'Combed ring-spun cotton, count 30/1', quantityMilli: kg * 1000, unit: 'kg', deliveryLocation: 'FAZ Textile, Karachi', deadlineAt: Date.now() + 2 * day, requestedDeliveryAt: Date.now() + 10 * day, ...why });
    await apiPost(page, '/erp/rfqs/publish', { id: rfq.id, ...why });
    return rfq;
  };
  const bid = async (email: string, rfqId: string, priceMinor: number, kg: number) => {
    await apiPost(page, '/portal/login', { email, password });
    const answer = await apiPost<{ bid?: { id: string; version: number } }>(page, '/portal/bids', { id: crypto.randomUUID(), rfqId, version: 0, quantityMilli: kg * 1000, priceMinor, currency: 'PKR', paymentTerms: '30 days after delivery', deliveryAt: Date.now() + 9 * day, validUntil: Date.now() + 5 * day, note: '' });
    return answer.bid ?? answer as unknown as { id: string; version: number };
  };
  const trial = await request('Cotton 30/1 trial order', 1200);
  await bid('lcm@factory.test', trial.id, 125000, 1200);
  await bid('fsc@factory.test', trial.id, 119900, 1200);
  const december = await request('Cotton 30/1 combed, December', 3000);
  const won = await bid('lcm@factory.test', december.id, 121000, 3000);
  const { order } = await apiPost<{ order: { id: string } }>(page, '/erp/bids/award', { id: won.id, version: won.version ?? 1, ...why });
  await apiPost(page, '/portal/login', { email: 'lcm@factory.test', password });
  await apiPost(page, '/portal/dispatches', { id: crypto.randomUUID(), orderId: order.id, billOfLading: 'LCM-BL-20931', carrier: 'TCS Freight', containers: ['MSCU1234567'], quantityMilli: 3000000, dispatchedAt: Date.now() - 3600000, note: '' });
}

async function topBarBottom(page: Page) {
  const bar = await page.locator('.live-topbar').boundingBox();
  expect(bar).toBeTruthy();
  return bar!.y + bar!.height;
}
async function navTop(page: Page) {
  const nav = await page.locator('nav.live-bottom-nav').boundingBox();
  expect(nav).toBeTruthy();
  return nav!.y;
}
// Visible on the screen as it is, above the bottom bar, and nothing else is drawn over its middle.
async function expectReachable(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  const box = await target.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.y).toBeGreaterThanOrEqual(await topBarBottom(page));
  expect(box!.y + box!.height).toBeLessThanOrEqual(await navTop(page));
  expect(await target.evaluate(element => {
    const rect = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
  })).toBeTruthy();
}
async function expectBackUnderTopBar(page: Page) {
  const back = page.getByRole('button', { name: 'Back to list', exact: true });
  await expectReachable(page, back);
  return back;
}
const stage = (page: Page, name: RegExp) => page.getByRole('group', { name: 'Buying stages', exact: true }).getByRole('button', { name });

test('bids: the cheaper bid leads with its price on the right; opened, accepting it stays above the bottom bar', async ({ page }) => {
  await purchasing(page);
  await page.goto('/#/procurement/buying/bids');
  const rows = page.getByRole('list', { name: 'Bids', exact: true }).getByRole('button');
  await expect(rows).toHaveCount(2);
  // Both wait for a decision; the lower price comes first, and each row names the supplier once.
  await expect(rows.nth(0)).toContainText('Faisalabad Spinning Co');
  await expect(rows.nth(0)).toContainText('PKR 1,199 / kg');
  await expect(rows.nth(0)).toContainText('To review');
  await expect(rows.nth(1)).toContainText('Lahore Cotton Mills');
  await expect(rows.nth(1)).toContainText('PKR 1,250 / kg');
  const figures = rows.locator('.split-row-figure');
  const [first, second, row] = [await figures.nth(0).boundingBox(), await figures.nth(1).boundingBox(), await rows.nth(0).boundingBox()];
  expect(Math.abs(first!.x + first!.width - (second!.x + second!.width))).toBeLessThan(2);
  expect(first!.x).toBeGreaterThan(row!.x + row!.width / 2);
  // The stages are a strip that scrolls sideways: each name is whole and, scrolled to, fits on the screen.
  for (const button of await page.getByRole('group', { name: 'Buying stages', exact: true }).getByRole('button').all()) {
    await button.scrollIntoViewIfNeeded();
    expect(await button.evaluate(element => element.scrollWidth <= element.clientWidth)).toBeTruthy();
    const box = await button.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  }

  await rows.nth(0).click();
  await expect(page.getByRole('list', { name: 'Bids', exact: true })).toBeHidden();
  await expectBackUnderTopBar(page);
  await expect(page.locator('.split-record .split-facts .is-key')).toContainText('PKR 1,199 / kg');
  const accept = page.getByRole('button', { name: 'Review and accept bid', exact: true });
  await expectReachable(page, accept);
  await accept.click();
  const form = page.getByRole('form', { name: 'Accept this supplier bid' });
  await expect(form).toBeVisible();
  // Opened low on the page, the form is brought up to just under the top bar.
  const top = await topBarBottom(page);
  await expect.poll(async () => { const y = (await form.boundingBox())!.y; return y >= top && y <= top + 64; }).toBe(true);
  // The form's buttons stay above the bottom bar, even with the form running past the screen.
  await expectReachable(page, form.getByRole('button', { name: 'Accept and create purchase order', exact: true }));
  await expectReachable(page, form.getByRole('button', { name: 'Cancel', exact: true }));
  await form.getByRole('button', { name: 'Cancel', exact: true }).click();
  // The phone's own Back returns to the list, not out of purchasing.
  await page.goBack();
  await expect(rows).toHaveCount(2);
  await expect(page).toHaveURL(/#\/procurement\/buying\/bids$/);
});

test('arriving: the order on its way says so; opened, Register arrival is on the first screen', async ({ page }) => {
  await purchasing(page);
  await page.goto('/#/procurement/buying/arriving');
  const rows = page.getByRole('list', { name: 'Arriving', exact: true }).getByRole('button');
  await expect(rows).toHaveCount(1);
  await expect(rows.nth(0)).toContainText('Lahore Cotton Mills');
  await expect(rows.nth(0)).toContainText('On the way');
  await expect(rows.nth(0).locator('.split-row-figure')).toContainText('3,000 kg');
  await rows.nth(0).click();
  const back = await expectBackUnderTopBar(page);
  await expect(page.locator('.split-record')).toContainText('LCM-BL-20931');
  await expectReachable(page, page.getByRole('button', { name: 'Register arrival', exact: true }));
  await back.click();
  await expect(rows).toHaveCount(1);
});

test('a new price request opens as a page whose Save and Cancel stay above the bottom bar, in Urdu too', async ({ page }) => {
  await purchasing(page);
  await page.goto('/#/procurement/buying/price-requests');
  const rows = page.getByRole('list', { name: 'Price requests', exact: true }).getByRole('button');
  await expect(rows).toHaveCount(1);
  await expect(rows.nth(0)).toContainText('Taking bids');
  await expect(rows.nth(0)).toContainText('2 bids');
  await page.getByRole('button', { name: 'Ask for prices', exact: true }).click();
  await expectBackUnderTopBar(page);
  await page.getByLabel('Price request title', { exact: true }).fill('Polyester 40/1 for spring');
  await expectReachable(page, page.getByRole('button', { name: 'Save draft price request', exact: true }));
  await expectReachable(page, page.getByRole('button', { name: 'Cancel', exact: true }));
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(rows).toHaveCount(1);

  // Urdu: the open request's page keeps the date in its own order ("20 Dec 2026", not "Dec 2026 ... 20").
  await page.evaluate(() => localStorage.setItem('yf-language', 'ur'));
  await page.reload();
  const urduRows = page.getByRole('list', { name: 'قیمت کی درخواستیں', exact: true }).getByRole('button');
  await expect(urduRows.nth(0)).toContainText('بولیاں آ رہی ہیں');
  await urduRows.nth(0).click();
  await expectReachable(page, page.getByRole('button', { name: 'فہرست پر واپس', exact: true }));
  const deadline = page.locator('.split-record .split-facts bdi').nth(1);
  await expect(deadline).toHaveText(/^\d{1,2} [A-Z][a-z]{2} \d{4}, \d{2}:\d{2}$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});
