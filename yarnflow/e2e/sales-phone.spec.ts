import { expect, test, type Locator, type Page } from '@playwright/test';
import { apiPost, origin, seededLot, signIn } from './helpers';

// On a phone the sales lists lead with what still needs doing, in words, with their figures lined up on the right. An
// opened invoice or dispatch request is its own page: Back sits under the top bar, and the main action sits on the
// first screen, above the bottom bar, not behind it.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });

const staff = { headers: { Origin: origin } };
const login = async (page: Page, name: string) => expect((await page.request.post('/api/auth/login', { data: { name, pin: '2468' }, ...staff })).ok()).toBeTruthy();

// One active buyer and two invoices for the seeded cotton, made as Sana. The first one issued is then paid in full.
async function twoInvoices(page: Page) {
  await login(page, 'Sana');
  expect((await page.request.post('/api/buyer/register', { data: { company: 'Alpha Knits', contactName: 'Ali Raza', email: 'alpha@example.com', phone: '+923001234567', city: 'Lahore', password: 'Str0ng-pass-1234' }, ...staff })).ok()).toBeTruthy();
  const buyer = ((await (await page.request.get('/api/erp/sales/buyers/summary')).json()).buyers as { id: string; version: number }[])[0];
  expect((await page.request.post('/api/erp/sales/buyers/review', { data: { id: buyer.id, status: 'active', version: buyer.version }, ...staff })).ok()).toBeTruthy();
  const { lot } = await seededLot(page, 'LOT-1024');
  const issue = (quantity: number) => apiPost<{ invoice: { id: string; number: string; total_minor: number }; order: { id: string } }>(page, '/erp/sales/invoices/generate', {
    id: crypto.randomUUID(), buyerId: buyer.id, productId: lot.product_id, quantity, unit: 'kg', rateMinor: 120000, currency: 'PKR', paymentTerms: 'Net 30 days', creditDays: 30,
  });
  const paid = await issue(20), owed = await issue(50);
  await apiPost(page, '/erp/sales/payments', { id: crypto.randomUUID(), invoiceId: paid.invoice.id, amountMinor: paid.invoice.total_minor, receivedAt: Date.now(), note: '' });
  return { lot, paid, owed };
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
  await expect(back).toBeVisible();
  const box = await back.boundingBox();
  expect(box!.y).toBeGreaterThanOrEqual(await topBarBottom(page));
  return back;
}

test('invoices: money still owed comes first, in words; an opened invoice has Back and Record payment on its first screen', async ({ page }) => {
  const { paid, owed } = await twoInvoices(page);
  await page.request.post('/api/auth/logout', staff);
  await signIn(page, 'Sana');
  await page.goto('/#/invoices/all');
  const rows = page.getByRole('list', { name: 'Invoices' }).getByRole('button');
  await expect(rows).toHaveCount(2);
  // The newer, unpaid invoice leads; the paid one, issued first, comes last.
  await expect(rows.nth(0)).toContainText(owed.invoice.number);
  await expect(rows.nth(0)).toContainText('Not paid yet');
  await expect(rows.nth(0)).toContainText('Alpha Knits');
  await expect(rows.nth(1)).toContainText(paid.invoice.number);
  await expect(rows.nth(1)).toContainText('Paid');
  // The figure column lines up on the right of each row.
  const figures = rows.locator('.split-row-figure');
  const [first, second, row] = [await figures.nth(0).boundingBox(), await figures.nth(1).boundingBox(), await rows.nth(0).boundingBox()];
  expect(Math.abs(first!.x + first!.width - (second!.x + second!.width))).toBeLessThan(2);
  expect(first!.x).toBeGreaterThan(row!.x + row!.width / 2);

  await rows.nth(0).click();
  await expect(page).toHaveURL(new RegExp(owed.invoice.id));
  await expect(page.getByRole('list', { name: 'Invoices' })).toBeHidden();
  const back = await expectBackUnderTopBar(page);
  const record = page.getByRole('button', { name: 'Record payment', exact: true });
  await expectReachable(page, record);
  await record.click();
  const form = page.getByRole('form', { name: 'Record payment' });
  await expect(form).toBeVisible();
  // The form's Save stays above the bottom bar, even with the form running past the screen.
  await expectReachable(page, form.getByRole('button', { name: 'Save payment', exact: true }));
  await expectReachable(page, form.getByRole('button', { name: 'Cancel', exact: true }));
  await form.getByRole('button', { name: 'Cancel', exact: true }).click();
  await back.click();
  await expect(rows).toHaveCount(2);
});

test('dispatch requests: one waiting for approval leads; opened, Approve dispatch sits above the bottom bar', async ({ page }) => {
  const { lot, owed, paid } = await twoInvoices(page);
  await login(page, 'Danish');
  const request = (orderId: string, kg: number) => apiPost<{ dispatch: { id: string }; requestId: string }>(page, '/erp/dispatch', { id: crypto.randomUUID(), orderId, lotId: lot.id, quantityMilli: kg * 1000, grams: kg * 1000 });
  const approved = await request(paid.order.id, 20);
  await request(owed.order.id, 40);
  await login(page, 'Sana');
  await apiPost(page, '/erp/dispatch/requests/decide', { requestId: approved.requestId, decision: 'approve', pin: '2468' });
  await page.request.post('/api/auth/logout', staff);

  await signIn(page, 'Sana');
  await page.goto('/#/dispatch-requests/all');
  const rows = page.getByRole('list', { name: 'Dispatch requests' }).getByRole('button');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Needs your approval');
  await expect(rows.nth(0)).toContainText('40 kg');
  await expect(rows.nth(1)).toContainText('Ready to load');
  await expect(rows.nth(1)).toContainText('20 kg');

  await rows.nth(0).click();
  await expectBackUnderTopBar(page);
  await expectReachable(page, page.getByRole('button', { name: 'Approve dispatch', exact: true }));
});
