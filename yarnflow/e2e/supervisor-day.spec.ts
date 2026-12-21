import { expect, test, type Locator, type Page } from '@playwright/test';
import { origin } from './helpers';
import { seedSupervisorDay } from './supervisor-seed';

// The floor supervisor's day on a cheap phone (22 Dec), counted from Home the way a person works: send a batch to
// production, record finished yarn, answer a stock question from sales, decide a shortage the loading bay found (the
// supervisor's part of a dispatch; approving the dispatch itself is the sales manager's) and send the daily report.
// Before (measured on the 21 Dec build): 2 taps, but the second, "Review amount", sent the batch without showing the
// review (the button became the form's submit button during its own press); 5 taps and a typed number (from Stock);
// 3 taps and a typed number; 5 taps and 3 typed fields (correction, reason, PIN); 5 taps and a typed date. Now: 2 with a
// summary on screen; 3 with one number from Home (2 and nothing typed the next time); 3; 4 with only the PIN; 3.
// Seeded through the app's own routes (e2e/supervisor-seed.ts).
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });

async function signInAs(page: Page, name: string, language: 'en' | 'ur' = 'en') {
  await page.addInitScript(l => { try { localStorage.setItem('yf-language', l); } catch { /* private mode */ } }, language);
  await page.goto('/');
  await page.locator('ul.tp-people:not(.is-loading) button').filter({ hasText: name }).first().click();
  await page.locator('.tp-pin-input').first().fill('2468');
  await expect(page.locator('nav.live-bottom-nav')).toBeVisible();
}
/** Counts every press and every field typed, the way a person would. */
function counter() {
  const count = { taps: 0, typed: 0 };
  return {
    count,
    tap: async (target: Locator) => { count.taps++; await target.click(); },
    type: async (target: Locator, value: string) => { count.taps++; count.typed++; await target.fill(value); },
  };
}
async function onScreen(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  const box = (await target.boundingBox())!;
  const nav = page.locator('nav.live-bottom-nav');
  const bottom = await nav.isVisible() && !(await page.locator('dialog[open]').count()) ? (await nav.boundingBox())!.y : 844;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(bottom);
}
async function noSideways(page: Page) { expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0); }
/** Every visible text on the page is 14 px or more. */
async function smallText(page: Page) {
  return page.evaluate(() => [...document.querySelectorAll('#live-main *, dialog[open] *')].filter(element => {
    const own = [...element.childNodes].some(node => node.nodeType === 3 && node.textContent!.trim());
    const box = element.getBoundingClientRect(), style = getComputedStyle(element);
    return own && box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && parseFloat(style.fontSize) < 14;
  }).map(element => `${element.tagName}.${element.className}: ${element.textContent!.trim().slice(0, 30)}`));
}
const balance = async (page: Page, lotId: string, stage: string) => ((await (await page.request.get('/api/workspace')).json()).balances as { lot_id: string; stage: string; grams: number }[])
  .filter(b => b.lot_id === lotId && b.stage === stage).reduce((sum, b) => sum + b.grams, 0);
const lotOf = async (page: Page, batch: string) => ((await (await page.request.get('/api/workspace')).json()).lots as { id: string; batch: string }[]).find(lot => lot.batch === batch)!.id;
const homeAction = (page: Page, name: RegExp) => page.locator('.home-action').getByRole('button', { name });
const sheet = (page: Page) => page.locator('dialog.to-production[open]');

test('send a batch to production from Home: 2 taps, nothing typed, with a summary first', async ({ page }) => {
  const seed = await seedSupervisorDay(page.request, origin);
  await signInAs(page, 'Saima');
  const { count, tap } = counter();
  await tap(homeAction(page, new RegExp(`To production: Batch ${seed.readyBatch}`)));
  await expect(sheet(page)).toBeVisible();
  // The whole batch is the default; the summary says what moves, and the button is on the first screen.
  await expect(sheet(page).locator('.ui-choice.is-selected')).toContainText('All 500 kg');
  const summary = sheet(page).locator('.id-summary');
  await expect(summary).toContainText('You are sending');
  await expect(summary).toContainText('To production500 kg');
  await expect(summary).toContainText('Left in raw stock0 kg');
  const send = sheet(page).getByRole('button', { name: 'Send to production', exact: true });
  await onScreen(page, send);
  expect((await send.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await expect(sheet(page).locator('#tp-kg-' + seed.readyLot)).toHaveAttribute('inputmode', 'decimal');
  await tap(send);
  await expect(page.getByRole('status').filter({ hasText: `Sent. 500 kg of batch ${seed.readyBatch} is now in production.` })).toBeVisible();
  expect(count).toEqual({ taps: 2, typed: 0 });
  expect(await balance(page, seed.readyLot, 'raw')).toBe(0);
  expect(await balance(page, seed.readyLot, 'wip')).toBe(500_000);
  // It now waits on Home under In production, ready to record finished yarn.
  await expect(homeAction(page, new RegExp(`Record finished: Batch ${seed.readyBatch}`))).toBeVisible();
});

test('record finished yarn from Home: 3 taps with one number; the next time "same as last time" makes it 2 taps', async ({ page }) => {
  await seedSupervisorDay(page.request, origin);
  await signInAs(page, 'Saima');
  const lot = await lotOf(page, 'LOT-1023');
  const first = counter();
  await first.tap(homeAction(page, /Record finished: Batch LOT-1023/));
  await expect(sheet(page).getByRole('heading', { name: 'Record finished yarn' })).toBeVisible();
  await expect(sheet(page)).toContainText('In production now: 2,100 kg');
  // Nothing finished from this batch before: nothing is chosen for them; the number field opens the number keypad.
  await expect(sheet(page).locator('.ui-choice.is-selected')).toHaveCount(0);
  const field = sheet(page).getByLabel('Or type the finished kg');
  await expect(field).toHaveAttribute('inputmode', 'decimal');
  await first.type(field, '700');
  await expect(sheet(page).locator('.id-summary')).toContainText('Finished700 kg');
  await expect(sheet(page).locator('.id-summary')).toContainText('Still in production1,400 kg');
  await first.tap(sheet(page).getByRole('button', { name: 'Record finished yarn', exact: true }));
  await expect(page.getByRole('status').filter({ hasText: 'Recorded. 700 kg of batch LOT-1023 is now finished stock, ready to dispatch.' })).toBeVisible();
  expect(first.count).toEqual({ taps: 3, typed: 1 });
  expect(await balance(page, lot, 'wip')).toBe(1_400_000);

  // The next shift: the same amount is offered and chosen, so recording it is a tap and Send.
  const second = counter();
  await second.tap(homeAction(page, /Record finished: Batch LOT-1023/));
  await expect(sheet(page).locator('.ui-choice.is-selected')).toContainText('700 kg');
  await expect(sheet(page).locator('.ui-choice.is-selected')).toContainText('Same as last time for this batch');
  await second.tap(sheet(page).getByRole('button', { name: 'Record finished yarn', exact: true }));
  await expect(page.getByRole('status').filter({ hasText: 'Recorded. 700 kg of batch LOT-1023' })).toBeVisible();
  expect(second.count).toEqual({ taps: 2, typed: 0 });
  expect(await balance(page, lot, 'wip')).toBe(700_000);
});

test('answer a stock question: 3 taps from the Home notice, the kg chosen from the stock on hand', async ({ page }) => {
  const seed = await seedSupervisorDay(page.request, origin);
  await signInAs(page, 'Saima');
  const { count, tap } = counter();
  await tap(page.locator('.home-action').getByRole('button', { name: /Stock query/ }).first());
  await expect(page).toHaveURL(new RegExp(`#/requests/queries/${seed.queryId}`));
  const form = page.getByRole('form', { name: 'Answer stock query' });
  await expect(form).toContainText('On the floor now: 1,500 kg finished');
  const yes = form.locator('.ui-choice').filter({ hasText: 'Yes: 1,500 kg is ready' });
  await onScreen(page, yes);
  await tap(yes);
  await expect(form.getByLabel('Available (kg)')).toHaveValue('1500');
  await expect(form.getByLabel('Available (kg)')).toHaveAttribute('inputmode', 'decimal');
  await expect(form.locator('.id-summary')).toContainText('Available1,500 kgEnough for the order');
  await tap(form.getByRole('button', { name: 'Save answer', exact: true }));
  await expect(page.getByRole('status').filter({ hasText: 'Stock query answered. Sana sees 1,500 kg available.' })).toBeVisible();
  expect(count).toEqual({ taps: 3, typed: 0 });
  const query = ((await (await page.request.get('/api/erp/stock/queries')).json()).queries as { id: string; status: string; available_grams: number }[]).find(row => row.id === seed.queryId)!;
  expect(query).toMatchObject({ status: 'answered', available_grams: 1_500_000 });
});

test('decide a shortage from the loading bay: 4 taps, only the PIN typed; the stock is corrected once', async ({ page }) => {
  const seed = await seedSupervisorDay(page.request, origin);
  await signInAs(page, 'Saima');
  const lot = await lotOf(page, 'LOT-1024');
  const before = await balance(page, lot, 'finished');
  const { count, tap, type } = counter();
  await tap(page.locator('.home-action').getByRole('button', { name: /Stock issue/ }).first());
  await expect(page).toHaveURL(new RegExp(`#/requests/stock-issues/${seed.issueId}`));
  const take = page.locator('.ui-choice').filter({ hasText: 'Take 12.5 kg off the stock' });
  await onScreen(page, take);
  await tap(take);
  // The correction and a reason are filled in from the choice; a reason is one tap to change, and the summary says
  // whether the admin must approve it before anything is decided.
  await expect(page.getByLabel('Change to the stock (kg)')).toHaveValue('-12.5');
  await expect(page.getByLabel('Decision reason', { exact: true })).toHaveValue('Recount confirms the shortage');
  const summary = page.locator('.id-summary');
  await expect(summary).toContainText('DecisionAccept');
  await expect(summary).toContainText('Stock change−12.5 kg');
  await expect(summary).toContainText('You can decide this yourself. Your PIN is asked next.');
  const accept = page.getByRole('button', { name: 'Accept', exact: true });
  await onScreen(page, accept);
  await tap(accept);
  const pin = page.getByRole('dialog', { name: 'Confirm with your PIN' });
  await type(pin.getByLabel('Your 4-digit PIN', { exact: true }), '2468');
  await expect(page.getByRole('status').filter({ hasText: 'Stock issue accepted. 12.5 kg taken off batch LOT-1024.' })).toBeVisible();
  expect(count).toEqual({ taps: 4, typed: 1 });
  expect(await balance(page, lot, 'finished')).toBe(before - 12_500);
  const issue = ((await (await page.request.get('/api/erp/dispatch/stock-issues')).json()).issues as { id: string; status: string }[]).find(row => row.id === seed.issueId)!;
  expect(issue.status).toBe('accepted');
});

test('send the daily report: 3 taps, today chosen and its items loaded without a "Check items" step', async ({ page }) => {
  await seedSupervisorDay(page.request, origin);
  await signInAs(page, 'Saima');
  const { count, tap } = counter();
  await tap(page.locator('nav.live-bottom-nav').getByRole('button', { name: /^More/ }));
  await tap(page.getByRole('navigation', { name: 'More sections' }).getByRole('button', { name: /Report/ }));
  await expect(page.getByRole('button', { name: 'Today', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const summary = page.locator('.yf-report-flow .id-summary');
  await expect(summary).toContainText('You are sending');
  await expect(summary).toContainText('Items');
  const send = page.getByRole('button', { name: 'Send report', exact: true });
  await onScreen(page, send);
  await tap(send);
  await expect(page.getByRole('status').filter({ hasText: 'Report submitted and saved. The admin can read it now.' })).toBeVisible();
  expect(count).toEqual({ taps: 3, typed: 0 });
  const reports = (await (await page.request.get('/api/erp/stock/reports')).json()).reports as { period_from: number; period_to: number }[];
  expect(reports).toHaveLength(1);
  expect(reports[0].period_to - reports[0].period_from).toBe(86400000 - 1);
  // Opening the report again says it was already sent for today.
  await page.reload();
  await expect(page.locator('.yf-report-flow .id-note')).toContainText('You already sent a report for this period');
});

test('nothing is lost: no signal says so, a lost answer is sent once, an idle lock keeps the amount or says it went', async ({ page, context }) => {
  await page.clock.install();
  const seed = await seedSupervisorDay(page.request, origin);
  await signInAs(page, 'Saima');
  const lock = async () => {
    await page.clock.fastForward('15:05');
    await expect(page.getByText('Locked because nobody used it for 15 minutes')).toBeVisible();
    await page.getByLabel('4-digit PIN', { exact: true }).fill('2468');
    await expect(page.getByText('Locked because nobody used it for 15 minutes')).toHaveCount(0);
  };
  await homeAction(page, new RegExp(`To production: Batch ${seed.readyBatch}`)).click();
  await sheet(page).getByLabel('Or type the kg to send').fill('320');
  // The phone locks before anything is sent: the same person gets the sheet back with 320 kg.
  await lock();
  await expect(sheet(page).getByLabel('Or type the kg to send')).toHaveValue('320');
  // No signal: nothing is sent, and the screen says the amount is kept.
  await context.setOffline(true);
  await sheet(page).getByRole('button', { name: 'Send to production', exact: true }).click();
  await expect(sheet(page).locator('.id-offline')).toContainText('No signal. Nothing is lost');
  await context.setOffline(false);
  await expect(sheet(page).locator('.id-back')).toContainText('Signal is back');
  // The first send reaches the server, but its answer never arrives; Send again replays the same request id.
  const ids: string[] = [];
  await page.route('**/api/erp/stock/production', async route => {
    ids.push(JSON.parse(route.request().postData() || '{}').id);
    if (ids.length === 1) { await route.fetch(); await route.abort('connectionreset'); } else await route.fallback();
  });
  await sheet(page).getByRole('button', { name: 'Send to production', exact: true }).click();
  await expect(sheet(page).getByRole('alert')).toContainText('The amount is kept');
  await sheet(page).getByRole('button', { name: 'Send to production', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: `Sent. 320 kg of batch ${seed.readyBatch} is now in production.` })).toBeVisible();
  expect(ids).toHaveLength(2);
  expect(ids[1]).toBe(ids[0]);
  expect(await balance(page, seed.readyLot, 'wip')).toBe(320_000);

  // Finishing: the answer is lost and the phone locks before Send is pressed again. Back in, the app says it went.
  const lot = await lotOf(page, 'LOT-1023');
  await page.route('**/api/erp/stock/finish', async route => { await route.fetch(); await route.abort('connectionreset'); });
  await homeAction(page, /Record finished: Batch LOT-1023/).click();
  await sheet(page).getByLabel('Or type the finished kg').fill('250');
  await sheet(page).getByRole('button', { name: 'Record finished yarn', exact: true }).click();
  await expect(sheet(page).getByRole('alert')).toBeVisible();
  await lock();
  await expect(page.getByRole('status').filter({ hasText: 'Recorded before the lock. 250 kg of batch LOT-1023 is finished stock.' })).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);
  expect(await balance(page, lot, 'wip')).toBe(1_850_000);
});

test('Urdu: the same screens read right to left, kg kept in order, nothing under 14 px, nothing off the side', async ({ page }) => {
  const seed = await seedSupervisorDay(page.request, origin);
  await signInAs(page, 'Saima', 'ur');
  await homeAction(page, new RegExp(`پیداوار کے لیے`)).first().click();
  await expect(sheet(page).getByRole('heading', { name: 'پیداوار کے لیے بھیجیں' })).toBeVisible();
  await expect(sheet(page).locator('.id-summary')).toContainText('آپ بھیج رہے ہیں');
  await expect(sheet(page).locator('.id-summary dd bdi').first()).toHaveText('500 kg');
  expect(await smallText(page)).toEqual([]);
  await sheet(page).getByRole('button', { name: 'منسوخ کریں', exact: true }).click();
  for (const hash of [`requests/queries/${seed.queryId}`, `requests/stock-issues/${seed.issueId}`, 'report']) {
    await page.goto(`/#/${hash}`);
    await expect(page.locator('#live-main .id-outcome, #live-main .yf-period').first()).toBeVisible();
    await noSideways(page);
    expect(await smallText(page), hash).toEqual([]);
  }
  await page.goto(`/#/requests/queries/${seed.queryId}`);
  const tile = page.locator('.ui-choice').first();
  await expect(tile).toContainText('1,500 kg');
  // "1,500 kg" sits inside the Urdu words as one isolated run, so it reads "1,500 kg", never "kg 1,500".
  expect(await tile.locator('strong').evaluate(element => element.textContent!.includes('\u20681,500 kg\u2069'))).toBeTruthy();
  await tile.click();
  await page.getByRole('button', { name: 'جواب محفوظ کریں', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'اسٹاک کی درخواست کا جواب دے دیا گیا۔' })).toBeVisible();
});
