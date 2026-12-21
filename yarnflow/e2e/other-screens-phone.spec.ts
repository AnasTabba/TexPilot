import { expect, test, type Locator, type Page } from '@playwright/test';
import { apiPost, origin, seededLot, signIn } from './helpers';

// The screens left after Home, Stock, dispatch, sales and purchasing, on a phone. Nothing runs off the side: every tab
// of a tab strip shows (Approvals had four of six out of sight), a row's name reads in full, and a stock request opens
// as its own page with Back under the top bar and its Save above the bottom bar. In Urdu a time keeps "07:45 PM" in
// that order, statuses read in words, and the supplier portal carries the TexPilot name.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });

const staff = { headers: { Origin: origin } };
const login = async (page: Page, name: string) => expect((await page.request.post('/api/auth/login', { data: { name, pin: '2468' }, ...staff })).ok()).toBeTruthy();
const urdu = (page: Page) => page.addInitScript(() => { try { localStorage.setItem('yf-language', 'ur'); } catch { /* private mode */ } });

// An active buyer with two invoices (one part paid), and a buyer order the sales manager asks the supervisor about.
async function salesAndAStockQuestion(page: Page) {
  await login(page, 'Sana');
  expect((await page.request.post('/api/buyer/register', { data: { company: 'Alpha Knits', contactName: 'Ali Raza', email: 'alpha@example.com', phone: '+923001234567', city: 'Lahore', password: 'Str0ng-pass-1234' }, ...staff })).ok()).toBeTruthy();
  const buyer = ((await (await page.request.get('/api/erp/sales/buyers/summary')).json()).buyers as { id: string; version: number }[])[0];
  await apiPost(page, '/erp/sales/buyers/review', { id: buyer.id, status: 'active', version: buyer.version });
  const { lot } = await seededLot(page, 'LOT-1024');
  const issue = (quantity: number) => apiPost<{ invoice: { id: string; total_minor: number } }>(page, '/erp/sales/invoices/generate', {
    id: crypto.randomUUID(), buyerId: buyer.id, productId: lot.product_id, quantity, unit: 'kg', rateMinor: 120000, currency: 'PKR', paymentTerms: 'Net 30 days', creditDays: 30,
  });
  const part = await issue(20); await issue(50);
  await apiPost(page, '/erp/sales/payments', { id: crypto.randomUUID(), invoiceId: part.invoice.id, amountMinor: 100000, receivedAt: Date.now(), note: '' });
  expect((await page.request.post('/api/buyer/login', { data: { email: 'alpha@example.com', password: 'Str0ng-pass-1234' }, ...staff })).ok()).toBeTruthy();
  const order = await page.request.post('/api/buyer/pos', { data: { id: crypto.randomUUID(), reference: 'AK-PO-77', specifications: 'Combed cotton Ne 30/1, 200 kg', quantityMilli: 200000, unit: 'kg', requestedDeliveryAt: Date.now() + 21 * 86400000, paymentTerms: 'Net 30 days' }, ...staff });
  expect(order.ok(), await order.text()).toBeTruthy();
  await login(page, 'Sana');
  await apiPost(page, '/erp/stock/queries', { id: crypto.randomUUID(), productId: lot.product_id, quantityMilli: 200000, buyerRfqId: (await order.json()).po.id, question: 'Can we ship 200 kg of combed cotton by 10 January for Alpha Knits?' });
  await page.request.post('/api/auth/logout', staff);
}
// Sign in whatever the language: tap the name, type the PIN, wait for the phone bar.
async function signInAs(page: Page, name: string) {
  await page.goto('/');
  await page.locator('ul.tp-people:not(.is-loading) button').filter({ hasText: name }).first().click();
  await page.locator('.tp-pin-input').first().fill('2468');
  await expect(page.locator('nav.live-bottom-nav')).toBeVisible();
}

async function noSideways(page: Page, hash: string) {
  await page.goto('/#/' + hash);
  await page.waitForLoadState('networkidle');
  await expect(page.locator('#live-main')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, `#/${hash} is wider than the phone`).toBeLessThanOrEqual(0);
}
// Every tab of the strip sits fully on the screen.
async function tabsOnScreen(strip: Locator, count: number) {
  const tabs = strip.getByRole('tab');
  await expect(tabs).toHaveCount(count);
  for (let i = 0; i < count; i++) {
    const box = (await tabs.nth(i).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
}
async function topBarBottom(page: Page) { const bar = (await page.locator('.live-topbar').boundingBox())!; return bar.y + bar.height; }
async function navTop(page: Page) { return (await page.locator('nav.live-bottom-nav').boundingBox())!.y; }
async function expectReachable(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  const box = (await target.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(await topBarBottom(page));
  expect(box.y + box.height).toBeLessThanOrEqual(await navTop(page));
  expect(await target.evaluate(element => { const r = element.getBoundingClientRect(); return element.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })).toBeTruthy();
}

test('admin screens fit the phone; every approval tab shows; the chat send button shows its icon', async ({ page }) => {
  await signIn(page, 'Anas');
  for (const hash of ['approvals', 'claims', 'team', 'admin-activity', 'admin-activity/audit', 'security', 'security/locks', 'reports', 'analytics', 'notifications', 'chat', 'profile', 'app-settings', 'help', 'buyers/settings']) await noSideways(page, hash);
  await page.goto('/#/approvals');
  await tabsOnScreen(page.getByRole('tablist').first(), 6);
  await page.goto('/#/chat');
  const send = page.getByRole('button', { name: 'Send', exact: true });
  await expect(send).toBeVisible();
  expect((await send.locator('svg').boundingBox())!.width).toBeGreaterThanOrEqual(16);
});

test('supervisor: requests are a list and a record page; Save answer stays above the bottom bar; review tabs all show', async ({ page }) => {
  await salesAndAStockQuestion(page);
  await signIn(page, 'Saima');
  for (const hash of ['reviews', 'requests', 'requests/stock-issues', 'report', 'activity']) await noSideways(page, hash);
  // Review's three lists are SplitView filter buttons (19 Dec); each sits fully on the screen.
  await page.goto('/#/reviews');
  const reviewTabs = page.locator('.split-tabs button');
  await expect(reviewTabs).toHaveCount(3);
  for (let i = 0; i < 3; i++) { const box = (await reviewTabs.nth(i).boundingBox())!; expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(390); expect(box.height).toBeGreaterThanOrEqual(44); }

  await page.goto('/#/requests');
  const rows = page.getByRole('list', { name: 'Stock queries' }).getByRole('button');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Combed cotton Ne 30/1');
  await expect(rows.first()).toContainText('200 kg');
  await expect(rows.first()).toContainText('Open');
  // The question reads in full in the row, not cut after a few words.
  await expect(rows.first()).toContainText('for Alpha Knits?');
  await rows.first().click();
  await expect(page).toHaveURL(/#\/requests\/queries\/.+/);
  const back = page.getByRole('button', { name: 'Back to list', exact: true });
  const backBox = (await back.boundingBox())!;
  expect(backBox.y).toBeGreaterThanOrEqual(await topBarBottom(page));
  const form = page.getByRole('form', { name: 'Answer stock query' });
  await form.getByLabel('Available (kg)').fill('180');
  await form.getByLabel('Answer (optional)').fill('180 kg ready by 8 January; 20 kg the week after.');
  await expectReachable(page, form.getByRole('button', { name: 'Save answer', exact: true }));
  await form.getByRole('button', { name: 'Save answer', exact: true }).click();
  await expect(page.getByText('Stock query answered.')).toBeVisible();
  await expect(page.locator('.split-record .ui-status')).toHaveText('Answered');
  await back.click();
  await expect(rows.first()).toContainText('Answered');
});

test('Urdu: times keep their order, statuses read in words, months are named', async ({ page }) => {
  await salesAndAStockQuestion(page);
  await urdu(page);
  await signInAs(page, 'Saima');
  // History: the time is laid out left to right, so "08:03 PM" never reads "PM 08:03"; the move runs from right to left.
  await page.goto('/#/activity');
  const time = page.locator('.hx-side time').first();
  await expect(time).toBeVisible();
  expect(await time.evaluate(element => getComputedStyle(element).direction)).toBe('ltr');
  await expect(page.locator('.hx-meta').first()).toContainText('←');
  // Requests in Urdu: the status is a word, not a code.
  await page.goto('/#/requests');
  await expect(page.locator('.split-row').first()).toContainText('کھلا');
  await page.request.post('/api/auth/logout', staff);

  await signInAs(page, 'Sana');
  await page.goto('/#/analytics');
  const charts = page.locator('.ak-section');
  await expect(charts.first()).toBeVisible();
  const text = await page.locator('#live-main').innerText();
  expect(text).not.toMatch(/partially paid|\bunpaid\b|\b\d{4}-\d{2}\b/);
  expect(text).toContain('دسمبر');
  // The "as of" line keeps its time in order: the left-to-right isolate wraps it.
  expect(await page.locator('.ak-period').first().textContent()).toContain('\u2066');
  await noSideways(page, 'analytics');
});

test('portals: tabs wrap on a phone and the supplier portal carries the TexPilot name', async ({ page }) => {
  await salesAndAStockQuestion(page);
  await page.goto('/#/buyer');
  expect((await page.request.post('/api/buyer/login', { data: { email: 'alpha@example.com', password: 'Str0ng-pass-1234' }, ...staff })).ok()).toBeTruthy();
  await page.reload();
  // The buyer's lists are the staff app's split-view filter buttons (21 Dec); each sits fully on the screen.
  const strip = page.getByRole('group', { name: 'Your records' });
  await expect(strip).toBeVisible();
  const filters = strip.getByRole('button');
  await expect(filters).toHaveCount(4);
  for (let i = 0; i < 4; i++) { const box = (await filters.nth(i).boundingBox())!; expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(390); expect(box.height).toBeGreaterThanOrEqual(44); }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

  await page.goto('/#/supplier');
  await expect(page.locator('.erp-portal-header .live-brand')).toHaveText('TexPilot');
});
