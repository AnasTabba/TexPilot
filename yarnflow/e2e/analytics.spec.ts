import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { apiPost, origin } from './helpers';
import { seedAnalytics, type AnalyticsSeed } from './analytics-seed';
import { ownerWindow } from '../src/owner-analytics';

// The owner's Analytics (#/analytics) on a laptop and a phone, English and Urdu. Data is entered through the app's own
// routes (e2e/analytics-seed.ts) on the in-memory test database, then the browser's clock is set ten days ahead: the
// server stamps every record "now", so ten days on makes invoices overdue, wanted dates pass and stock age, all without
// writing to a table. The figures on screen must match what was entered; each CSV holds the rows the section shows;
// the period switch changes the figures; nothing runs off the side; Urdu reads in order.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.afterAll(async ({ request }) => { await request.post('/__test/reset'); });

const LATER = 10 * 86400000;
const rupees = (minor: number) => `PKR ${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Math.round(minor / 100))}`;

async function signInAs(page: Page, name = 'Anas') {
  await page.goto('/');
  await page.locator('ul.tp-people:not(.is-loading) button').filter({ hasText: name }).first().click();
  await page.locator('.tp-pin-input').first().fill('2468');
  await expect(page.locator('#live-main')).toBeVisible();
}
async function openAnalytics(page: Page, { urdu = false, seed = true } = {}): Promise<AnalyticsSeed | null> {
  await page.request.post(seed ? '/__test/reset' : '/__test/reset?fresh=1');
  const data = seed ? await seedAnalytics(page.request, origin) : null;
  await page.clock.setFixedTime(Date.now() + LATER);
  await page.addInitScript(language => { try { localStorage.setItem('yf-language', language); } catch { /* private mode */ } }, urdu ? 'ur' : 'en');
  await signInAs(page);
  await page.goto('/#/analytics');
  await expect(page.locator('#ak-q-quality .ak-takeaway')).toBeVisible();
  await expect(page.locator('.ak-q[aria-busy="true"]')).toHaveCount(0);
  return data;
}
const question = (page: Page, id: string) => page.locator(`#ak-q-${id}`);
// In the last ten days of a month the jump lands in the next month (factory time), where "This month" rightly holds
// none of the seeded checks. Then the empty month is checked as it stands, and the seeded figures are read under
// "Last 3 months", which holds every record either way.
const monthTurned = () => ownerWindow('month', Date.now() + LATER).from > Date.now();
async function showSeededChecks(page: Page, urdu = false) {
  if (!monthTurned()) return;
  await expect(question(page, 'quality').locator('.ak-figure')).toHaveCount(0);
  await page.getByRole('button', { name: urdu ? 'پچھلے 3 مہینے' : 'Last 3 months', exact: true }).click();
  await expect(page.locator('.ak-q[aria-busy="true"]')).toHaveCount(0);
}
async function noSideways(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 'page is wider than the screen').toBeLessThanOrEqual(0);
  const width = page.viewportSize()!.width;
  for (const box of await page.locator('.ak-q, .ak-glance-tile, .ak-period-button').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()))) {
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);
  }
}
async function smallestText(page: Page) {
  return page.locator('.ak-owner').evaluate(root => {
    let smallest = 99;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const element = node.parentElement!;
      if (!node.textContent?.trim() || element.closest('.ui-sr-only, details:not([open]) > :not(summary)') || !element.getClientRects().length) continue;
      smallest = Math.min(smallest, parseFloat(getComputedStyle(element).fontSize));
    }
    return smallest;
  });
}
async function csvOf(page: Page, section: string) {
  const [download] = await Promise.all([page.waitForEvent('download'), question(page, section).getByRole('button', { name: /^Download CSV/ }).click()]);
  return { name: download.suggestedFilename(), rows: readFileSync((await download.path())!, 'utf8').replace(/^\ufeff/, '').trim().split('\r\n') };
}

test.describe('laptop (1366 x 768)', () => {
  test.use({ viewport: { width: 1366, height: 768 } });

  test('figures match the seeded month; each CSV holds the rows shown; the period switch changes the figures', async ({ page }) => {
    const seed = (await openAnalytics(page))!;
    await expect(page.getByRole('button', { name: 'This month', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await showSeededChecks(page);

    // Quality: the server's settled lots; 2,830 kg passed, 270 kg rejected; RCV-3103's 30 kg still waits.
    const quality = question(page, 'quality');
    await expect(quality.locator('.ak-figure')).toHaveText('91% passed');
    await expect(quality.locator('.ak-figure-sub')).toHaveText(`${seed.acceptedKg.toLocaleString('en')} kg passed, ${seed.rejectedKg} kg rejected, of ${(seed.acceptedKg + seed.rejectedKg).toLocaleString('en')} kg checked`);
    await expect(quality.locator('.ak-takeaway')).toHaveText('Rejected most often for Count out of range (200 kg).');
    await expect(quality.locator('.ak-flag')).toHaveText(`1 rejection waits for a decision (${seed.pendingRejectedKg} kg), not counted above.`);
    await expect(quality.getByRole('listitem').filter({ hasText: 'Shade variation' })).toContainText('50 kg');

    // Suppliers: Al-Noor 250 kg in 2 lots, Crescent 20 kg.
    const suppliers = question(page, 'suppliers');
    await expect(suppliers.locator('.ak-figure')).toHaveText('Al-Noor Spinning Mills');
    await expect(suppliers.locator('.ak-takeaway')).toHaveText(`Al-Noor Spinning Mills caused ${Math.round(250 / 270 * 100)}% of the rejected kg. Talk to them first.`);
    for (const [name, kg] of Object.entries(seed.rejectedBySupplier)) await expect(suppliers.getByRole('listitem').filter({ hasText: name })).toContainText(`${kg} kg`);

    // Money owed now: every unpaid rupee; overdue = the invoices whose credit days ran out (3 and 5 days).
    const owed = seed.invoices.reduce((sum, row) => sum + row.totalMinor - row.paidMinor, 0);
    const overdue = seed.invoices.filter(row => row.creditDays < 10).reduce((sum, row) => sum + row.totalMinor - row.paidMinor, 0);
    const money = question(page, 'money');
    await expect(money.locator('.ak-figure')).toHaveText(rupees(owed));
    await expect(money.locator('.ak-figure-sub')).toHaveText(`${rupees(overdue)} overdue`);
    await expect(page.locator('.ak-glance-tile').filter({ hasText: 'Overdue from buyers' })).toContainText(rupees(overdue));
    const zeenat = seed.invoices.find(row => row.buyer === 'Zeenat Garments')!;
    await expect(money.locator('.ak-takeaway')).toContainText(`owes the most overdue: ${rupees(zeenat.totalMinor)}, 5 days late`);

    // Dispatch: 40 kg went out; all three sales are past their wanted date ten days on, Zeenat's the longest.
    const dispatch = question(page, 'dispatch');
    await expect(dispatch.locator('.ak-figure')).toHaveText(`${seed.dispatchedKg} kg dispatched`);
    await expect(dispatch.locator('.ak-takeaway')).toHaveText(`3 orders are past the delivery date. Most late: ${seed.lateOrderBuyer}, 13 days late.`);
    await expect(dispatch.locator('.ak-legend > div').filter({ hasText: 'Waiting for approval' })).toContainText(`${seed.waitingKg} kg`);
    await expect(page.locator('.ak-glance-tile').filter({ hasText: 'Orders past delivery date' })).toContainText('3');

    // Stock: the seeded batches, ten days old.
    const stock = question(page, 'stock');
    await expect(stock.locator('.ak-takeaway')).toContainText('All stock is under 60 days old. Oldest:');
    await expect(stock.locator('.ak-takeaway')).toContainText('10 days');

    // CSVs: the rows the section shows, nothing else.
    const owedCsv = await csvOf(page, 'money');
    expect(owedCsv.name).toMatch(/^texpilot-owed-by-buyers-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(owedCsv.rows[0]).toBe('Buyer,Invoice,Currency,Issued,Due,Owed,Days late');
    expect(owedCsv.rows).toHaveLength(1 + seed.invoices.length);
    expect(owedCsv.rows.slice(1).map(row => Number(row.split(',')[5])).reduce((a, b) => a + b, 0)).toBe(owed / 100);
    expect(owedCsv.rows.find(row => row.startsWith('Zeenat Garments'))!.split(',').at(-1)).toBe('5');
    const supplierCsv = await csvOf(page, 'suppliers');
    expect(supplierCsv.rows).toEqual(['Supplier,Rejected,Unit,Lots,Reasons', 'Al-Noor Spinning Mills,250,kg,2,Shade variation; Count out of range', 'Crescent Yarns,20,kg,1,Wet cartons']);
    const qualityCsv = await csvOf(page, 'quality');
    expect(qualityCsv.rows.slice(0, 3)).toEqual(['What,Quantity,Unit,Lots', `Passed,${seed.acceptedKg},kg,`, `Rejected,${seed.rejectedKg},kg,`]);
    const dispatchCsv = await csvOf(page, 'dispatch');
    expect(dispatchCsv.rows.filter(row => row.startsWith('Dispatched,'))).toHaveLength(1);
    expect(dispatchCsv.rows.filter(row => row.startsWith('Waiting,'))).toHaveLength(1);
    expect(dispatchCsv.rows.filter(row => row.startsWith('Late order,'))).toHaveLength(3);
    const stockCsv = await csvOf(page, 'stock');
    expect(stockCsv.rows[0]).toBe('Batch,Material,Days in stock,On hand kg,Raw kg,In production kg,Finished kg');
    expect(stockCsv.rows.slice(1).every(row => row.split(',')[2] === '10')).toBeTruthy();

    // This week (Monday on) holds none of the decisions or loads made ten days ago; the last three months hold all.
    await page.getByRole('button', { name: 'This week', exact: true }).click();
    await expect(page.getByRole('button', { name: 'This week', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(quality.locator('.ak-figure')).toHaveCount(0);
    await expect(quality.locator('.ak-takeaway')).toHaveText('No delivery was decided in this period. Choose a longer period to see earlier checks.');
    await expect(suppliers.locator('.ak-takeaway')).toContainText('No supplier had a lot rejected in this period.');
    await expect(dispatch.locator('.ak-figure')).toHaveText('0 kg dispatched');
    // Money owed and stock are "now" figures: the period does not change them.
    await expect(money.locator('.ak-figure')).toHaveText(rupees(owed));
    await page.getByRole('button', { name: 'Last 3 months', exact: true }).click();
    await expect(quality.locator('.ak-figure')).toHaveText('91% passed');
    await expect(dispatch.locator('.ak-figure')).toHaveText(`${seed.dispatchedKg} kg dispatched`);
    // The choice is remembered.
    await page.reload();
    await expect(page.getByRole('button', { name: 'Last 3 months', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(question(page, 'quality').locator('.ak-figure')).toHaveText('91% passed');

    await noSideways(page);
    expect(await smallestText(page)).toBeGreaterThanOrEqual(14);
    // An at-a-glance tile takes you to its question.
    await page.locator('.ak-glance-tile').filter({ hasText: 'Stock on hand' }).click();
    await expect(question(page, 'stock').getByRole('heading', { level: 2 })).toBeFocused();
  });

  test('a new factory sees what will appear, not empty charts or zeros', async ({ page }) => {
    await openAnalytics(page, { seed: false });
    await expect(question(page, 'quality').locator('.ak-takeaway')).toHaveText(/^No delivery was decided in this period|^Nothing checked yet/);
    await page.getByRole('button', { name: 'All time', exact: true }).click();
    await expect(question(page, 'quality').locator('.ak-takeaway')).toContainText('Nothing checked yet.');
    await expect(question(page, 'money').locator('.ak-takeaway')).toContainText('No invoices yet.');
    await expect(question(page, 'stock').locator('.ak-takeaway')).toContainText('No stock yet.');
    await expect(question(page, 'dispatch').locator('.ak-takeaway')).toContainText('Nothing dispatched yet.');
    await expect(question(page, 'rolls').getByRole('link', { name: 'Inspect a roll' })).toBeVisible();
    await expect(page.locator('.ak-questions .ak-stack, .ak-questions .ak-bars, .ak-questions .ak-figure')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Download CSV/ })).toHaveCount(0);
    // At a glance: a dash for each figure with nothing behind it yet, never "0 kg" or a green "None".
    await expect(page.locator('.ak-glance-value')).toHaveText(['—', '—', '—', '—']);
    await noSideways(page);
  });

  test('opening stock has no age: its own bucket, not among the oldest, and the CSV says the age is not known', async ({ page }) => {
    // Review 27 Dec: opening stock was aged from the import day, so years-old yarn read "under 30 days".
    await openAnalytics(page, { seed: false });
    const product = crypto.randomUUID();
    await apiPost(page, '/products', { id: product, sku: 'OC-30', name: 'Opening Cotton 30/1', interventionReason: 'Setting up the factory for the test' });
    await apiPost(page, '/erp/import/opening-stock', { id: crypto.randomUUID(), pin: '2468', rows: [[product, 'OPENING', 'raw', 1_250_000, 0, 0, '', null]] });
    await page.reload();
    await expect(page.locator('.ak-q[aria-busy="true"]')).toHaveCount(0);
    const stock = question(page, 'stock');
    await expect(stock.locator('.ak-takeaway')).toHaveText('All stock on hand is opening stock. It was in the store before TexPilot, so its age is not known.');
    await expect(stock.locator('.ak-legend')).toContainText('Opening stock, age unknown');
    await expect(stock.locator('.ak-legend > div', { hasText: 'Under 30 days' })).toContainText('0 kg');
    await expect(stock.getByText('Oldest batches')).toHaveCount(0);
    const csv = await csvOf(page, 'stock');
    expect(csv.rows[1].split(',').slice(0, 4)).toEqual(['OPENING', 'Opening Cotton 30/1', 'Not known (opening stock)', '1250']);
  });
});

test.describe('phone (390 x 844)', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('English: nothing runs off the side, text is 14 px or more, controls are big enough to tap', async ({ page }) => {
    await openAnalytics(page);
    await noSideways(page);
    expect(await smallestText(page)).toBeGreaterThanOrEqual(14);
    for (const box of await page.locator('.ak-period-button, .ak-csv, .ak-glance-tile, .ak-refresh').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()))) expect(box.height).toBeGreaterThanOrEqual(44);
    // Figures sit at the end of their row (right in English).
    const row = question(page, 'money').locator('.ak-bar-row').first();
    const value = (await row.locator('.ak-bar-value').boundingBox())!, label = (await row.locator('.ak-bar-label').boundingBox())!;
    expect(value.x).toBeGreaterThan(label.x);
  });

  test('passed and rejected read apart without colour: rejected is hatched and much lighter, each with an icon and a word', async ({ page }) => {
    await openAnalytics(page);
    await showSeededChecks(page);
    const quality = question(page, 'quality');
    const look = (selector: string) => quality.locator(selector).first().evaluate(element => {
      const style = getComputedStyle(element);
      const [r, g, b] = style.backgroundColor.match(/\d+(\.\d+)?/g)!.map(Number);
      // Relative luminance of the ground colour (sRGB), the part that stays when hue is lost.
      const lin = (c: number) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      return { pattern: style.backgroundImage, luminance: 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b) };
    });
    const passed = await look('.ak-seg.is-ok'), rejected = await look('.ak-seg.is-bad');
    expect(passed.pattern).toBe('none');
    expect(rejected.pattern).toContain('repeating-linear-gradient');
    // Contrast between the two grounds at least 3:1, so they differ in lightness, not only in hue.
    const ratio = (Math.max(passed.luminance, rejected.luminance) + 0.05) / (Math.min(passed.luminance, rejected.luminance) + 0.05);
    expect(ratio).toBeGreaterThanOrEqual(3);
    // The legend swatch matches its segment, and each row names its status with an icon and a word.
    expect((await look('.ak-swatch.is-bad')).pattern).toContain('repeating-linear-gradient');
    await expect(quality.locator('.ak-legend > div').filter({ hasText: 'Passed' }).locator('svg')).toHaveCount(1);
    await expect(quality.locator('.ak-legend > div').filter({ hasText: 'Rejected' }).locator('svg')).toHaveCount(1);
  });

  test('Urdu: every question reads in Urdu, numbers keep their order, nothing runs off the side', async ({ page }) => {
    const seed = (await openAnalytics(page, { urdu: true }))!;
    await expect(page.getByRole('button', { name: 'اس مہینے', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await showSeededChecks(page, true);
    await expect(question(page, 'quality').getByRole('heading', { level: 2 })).toHaveText('کتنا مال کوالٹی جانچ میں پاس ہوا؟');
    await expect(question(page, 'quality').locator('.ak-figure')).toHaveText('91% پاس');
    await expect(question(page, 'money').getByRole('heading', { level: 2 })).toHaveText('خریداروں پر کتنا بقایا ہے، اور کتنا واجب الادا ہے؟');
    // Values inside Urdu sentences are isolated, so "2,830 kg" and "PKR 1,18,000" keep their own order.
    const isolated = await page.locator('.ak-takeaway bdi, .ak-figure-sub bdi, .ak-legend dd bdi, .ak-bar-value bdi').allTextContents();
    expect(isolated).toContain(`${seed.acceptedKg.toLocaleString('en')} kg`);
    expect(isolated).toContain(rupees(seed.invoices.find(row => row.buyer === 'Zeenat Garments')!.totalMinor));
    expect(await page.locator('.ak-owner').evaluate(element => getComputedStyle(element).direction)).toBe('rtl');
    const text = await page.locator('.ak-owner').innerText();
    expect(text).not.toMatch(/\b(passed|rejected|overdue|This month|Download CSV)\b/);
    await noSideways(page);
    expect(await smallestText(page)).toBeGreaterThanOrEqual(14);
  });
});
