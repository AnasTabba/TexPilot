import { expect, test, type Page } from '@playwright/test';
import { apiPost, onPhone, origin, seededLot, signIn } from './helpers';

// The dispatch list leads with what the loading bay can act on: a dispatch ready to load comes before one still
// waiting for the sales manager, whatever the order they were requested in. Statuses read in words.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });

async function twoDispatches(page: Page) {
  const staff = { headers: { Origin: origin } };
  const login = async (name: string) => expect((await page.request.post('/api/auth/login', { data: { name, pin: '2468' }, ...staff })).ok()).toBeTruthy();
  await login('Sana');
  expect((await page.request.post('/api/buyer/register', { data: { company: 'Alpha Knits', contactName: 'Ali Raza', email: 'alpha@example.com', phone: '+923001234567', city: 'Lahore', password: 'Str0ng-pass-1234' }, ...staff })).ok()).toBeTruthy();
  const buyer = ((await (await page.request.get('/api/erp/sales/buyers/summary')).json()).buyers as { id: string; version: number }[])[0];
  expect((await page.request.post('/api/erp/sales/buyers/review', { data: { id: buyer.id, status: 'active', version: buyer.version }, ...staff })).ok()).toBeTruthy();
  const { lot } = await seededLot(page, 'LOT-1024');
  const order = () => apiPost<{ order: { id: string } }>(page, '/erp/sales/invoices/generate', {
    id: crypto.randomUUID(), buyerId: buyer.id, productId: lot.product_id, quantity: 50, unit: 'kg', rateMinor: 120000, currency: 'PKR', paymentTerms: 'Net 30 days', creditDays: 30,
  });
  const first = await order(), second = await order();
  await login('Danish');
  const request = (orderId: string, kg: number) => apiPost<{ dispatch: { id: string }; requestId: string }>(page, '/erp/dispatch', { id: crypto.randomUUID(), orderId, lotId: lot.id, quantityMilli: kg * 1000, grams: kg * 1000 });
  // Requested first, approved: it must still come first although the waiting one is newer.
  const ready = await request(first.order.id, 40);
  const waiting = await request(second.order.id, 12.5);
  await login('Sana');
  await apiPost(page, '/erp/dispatch/requests/decide', { requestId: ready.requestId, decision: 'approve', pin: '2468' });
  await page.request.post('/api/auth/logout', staff);
  return { ready: ready.dispatch.id, waiting: waiting.dispatch.id };
}

test('ready to load comes first, with its weight; an opened dispatch leads with its weight and action', async ({ page }) => {
  await twoDispatches(page);
  await signIn(page, 'Danish');
  await page.goto('/#/dispatches');
  const rows = page.getByRole('list', { name: 'Dispatches' }).getByRole('button');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Ready to load');
  await expect(rows.nth(0)).toContainText('40 kg');
  await expect(rows.nth(1)).toContainText('Waiting for approval');
  await expect(rows.nth(1)).toContainText('12.5 kg');

  await rows.nth(0).click();
  const form = page.getByRole('form', { name: 'Record dispatch' });
  await expect(form.getByRole('button', { name: 'Mark dispatched', exact: true })).toBeVisible();
  await expect(page.getByRole('term').filter({ hasText: 'Weight' })).toBeVisible();
  if (await onPhone(page)) {
    // On a phone the dispatch is its own page: Back is under the top bar, not hidden behind it.
    const back = page.getByRole('button', { name: 'Back to list', exact: true });
    const box = await back.boundingBox();
    const bar = await page.locator('.live-topbar').boundingBox();
    expect(box && bar && box.y >= bar.y + bar.height).toBeTruthy();
    await back.click();
    await expect(rows).toHaveCount(2);
  }
});

test('an empty filter says what it waits for and offers a new dispatch', async ({ page }) => {
  await signIn(page, 'Danish');
  await page.goto('/#/dispatches/dispatched');
  await expect(page.getByText('No truck is on the way.')).toBeVisible();
  await page.locator('#live-main').getByRole('button', { name: 'New dispatch', exact: true }).click();
  await expect(page).toHaveURL(/#\/new-dispatch/);
});
