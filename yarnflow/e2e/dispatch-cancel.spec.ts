import { expect, test, type Page } from '@playwright/test';
import { origin } from './helpers';
import { overdueInBrowser, seedSalesDay, type SalesSeed } from './sales-seed';

// Cancelling a load nobody has approved yet (22 Dec, migration 0036): on the dispatch request the sales manager picks
// a reason, sees what the cancel frees, confirms with the PIN, and the dispatch lists as Cancelled; its batch's stock is
// free for other orders. An approved dispatch offers no cancel.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });
const staff = { headers: { Origin: origin } };

type Row = { id: string; status: string; cancel_reason?: string | null; approval_request_id: string | null };
const dispatches = async (page: Page) => (await (await page.request.get('/api/erp/dispatch')).json()) as { dispatches: Row[]; orders: { id: string; reference: string; remaining_milli: number }[] };
async function start(page: Page, language: 'en' | 'ur' = 'en'): Promise<SalesSeed> {
  const seed = await seedSalesDay(page.request, origin);
  // Zeenat's load is held for overdue money, as a sales manager would before calling the buyer.
  expect((await page.request.post('/api/auth/login', { data: { name: 'Sana', pin: '2468' }, ...staff })).ok()).toBeTruthy();
  const zeenat = (await dispatches(page)).dispatches.find(row => row.id === seed.zeenatDispatch)!;
  const held = await page.request.post('/api/erp/dispatch/requests/decide', { data: { requestId: zeenat.approval_request_id, decision: 'hold', term: 'payment_overdue', reason: 'Invoice overdue, buyer not answering', pin: '2468' }, ...staff });
  expect(held.ok(), await held.text()).toBeTruthy();
  await page.request.post('/api/auth/logout', staff);
  await overdueInBrowser(page, seed.zeenatInvoice.id);
  await page.addInitScript(l => { try { localStorage.setItem('yf-language', l); } catch { /* private mode */ } }, language);
  await page.goto('/');
  await page.locator('ul.tp-people:not(.is-loading) button').filter({ hasText: 'Sana' }).first().click();
  await page.locator('.tp-pin-input').first().fill('2468');
  await expect(page.locator('#live-main h1')).toBeVisible();
  return seed;
}
const pinDialog = (page: Page, name = 'Confirm with your PIN') => page.getByRole('dialog', { name });
async function noSideways(page: Page) { expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0); }

test('cancel a held load: a reason chip, the summary, the PIN; it lists as Cancelled and frees its stock', async ({ page }) => {
  const seed = await start(page);
  const before = (await dispatches(page)).orders.find(row => row.reference === seed.zeenatOrder)!.remaining_milli;
  await page.goto(`/#/dispatch-requests/all/${seed.zeenatDispatch}`);
  const cancel = page.getByRole('button', { name: 'Cancel load', exact: true });
  await expect(cancel).toBeVisible();
  expect((await cancel.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await cancel.click();
  const form = page.getByRole('form', { name: 'Cancel this load' });
  const submit = form.getByRole('button', { name: 'Cancel load', exact: true });
  await expect(submit).toBeDisabled();
  const chip = form.getByRole('button', { name: 'Payment is still overdue', exact: true });
  expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(form.getByRole('textbox')).toHaveValue('Payment is still overdue');
  const summary = form.locator('.id-summary');
  await expect(summary).toContainText('You are cancelling');
  await expect(summary).toContainText('Load40 kg');
  await expect(summary).toContainText('Zeenat Garments');
  await expect(summary).toContainText('Your PIN is asked next.');
  await noSideways(page);
  await submit.click();
  // A wrong PIN cancels nothing and keeps the sheet open; the right one cancels.
  await pinDialog(page).getByLabel('Your 4-digit PIN', { exact: true }).fill('1111');
  await expect(pinDialog(page)).toContainText('That PIN is not right');
  expect((await dispatches(page)).dispatches.find(row => row.id === seed.zeenatDispatch)!.status).toBe('on_hold');
  await pinDialog(page).getByLabel('Your 4-digit PIN', { exact: true }).fill('2468');
  await expect(page.getByRole('status').filter({ hasText: 'Load cancelled. 40 kg of batch LOT-1024 is free for other orders.' })).toBeVisible();
  const after = await dispatches(page);
  const row = after.dispatches.find(item => item.id === seed.zeenatDispatch)!;
  expect(row.status).toBe('cancelled');
  expect(row.cancel_reason).toBe('Payment is still overdue');
  expect(after.orders.find(item => item.reference === seed.zeenatOrder)!.remaining_milli).toBe(before + 40_000);
  // The record says so and offers nothing more; the list shows the Cancelled badge.
  await expect(page.locator('.split-record')).toContainText('Cancelled: Payment is still overdue');
  await expect(page.getByRole('button', { name: 'Cancel load', exact: true })).toHaveCount(0);
  await page.goto('/#/dispatch-requests/all');
  await expect(page.getByRole('list', { name: 'Dispatch requests' }).getByRole('button').filter({ hasText: 'Zeenat Garments' })).toContainText('Cancelled');
});

test('a pending load offers Cancel beside Approve; an approved one does not; Keep the load closes the form', async ({ page }) => {
  const seed = await start(page);
  await page.goto(`/#/dispatch-requests/pending_approval/${seed.alphaDispatch}`);
  await expect(page.getByRole('button', { name: 'Approve dispatch', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel load', exact: true }).click();
  await page.getByRole('form', { name: 'Cancel this load' }).getByRole('button', { name: 'Keep the load', exact: true }).click();
  await expect(page.getByRole('form', { name: 'Cancel this load' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Approve dispatch', exact: true }).click();
  await pinDialog(page).getByLabel('Your 4-digit PIN', { exact: true }).fill('2468');
  await expect(page.getByRole('status').filter({ hasText: 'Approved.' })).toBeVisible();
  await page.goto(`/#/dispatch-requests/all/${seed.alphaDispatch}`);
  await expect(page.locator('.split-record').getByRole('heading', { name: 'Alpha Knits' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'More actions' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel load', exact: true })).toHaveCount(0);
});

test('in Urdu: the cancel form, summary and Cancelled badge read in Urdu, right to left', async ({ page }) => {
  const seed = await start(page, 'ur');
  await page.goto(`/#/dispatch-requests/all/${seed.zeenatDispatch}`);
  await page.getByRole('button', { name: 'لوڈ منسوخ کریں', exact: true }).click();
  const form = page.getByRole('form', { name: 'یہ لوڈ منسوخ کریں' });
  await form.getByRole('button', { name: 'خریدار نے آرڈر منسوخ کر دیا', exact: true }).click();
  await expect(form.locator('.id-summary')).toContainText('آپ منسوخ کر رہے ہیں');
  expect(await page.evaluate(() => document.documentElement.dir)).toBe('rtl');
  await noSideways(page);
  await form.getByRole('button', { name: 'لوڈ منسوخ کریں', exact: true }).click();
  await page.getByRole('dialog').getByRole('textbox').first().fill('2468');
  await expect(page.getByRole('status').filter({ hasText: 'لوڈ منسوخ ہو گیا' })).toBeVisible();
  await page.goto('/#/dispatch-requests/all');
  await expect(page.getByRole('list').getByRole('button').filter({ hasText: 'Zeenat Garments' })).toContainText('منسوخ');
  // On a 360 px phone the material stays whole on one line, not split so that half of it reads beyond the order number.
  await page.setViewportSize({ width: 360, height: 800 });
  const materials = page.locator('.split-row-text small .split-value').filter({ hasText: /Ne 30\/1/ });
  await expect(materials.first()).toBeVisible();
  for (const height of await materials.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().height))) expect(height).toBeLessThan(28);
  await noSideways(page);
});
