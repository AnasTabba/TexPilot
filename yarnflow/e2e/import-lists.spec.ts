import { test, expect, type Page } from '@playwright/test';
import { apiPost, signIn, workspace } from './helpers';

// "Bring in your lists" (ImportLists.tsx, server/import-lists.mjs): an admin brings buyers, suppliers and materials in
// from the factory's own CSV file or rows pasted from Excel. Nothing is saved before the one Add press; each row goes on
// its own with a kept request id, so a lost answer pressed again adds nothing twice.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });

const csv = (text: string) => ({ name: 'list.csv', mimeType: 'text/csv', buffer: Buffer.from(text, 'utf8') });
const tally = (page: Page) => page.locator('.imp-summary .imp-tally');
async function buyers(page: Page): Promise<{ name: string; status: string; city: string; phone: string }[]> {
  return (await (await page.request.get('/api/erp/sales/buyers/summary')).json()).buyers;
}
async function suppliers(page: Page): Promise<{ name: string; status: string; categories: string[] }[]> {
  return (await (await page.request.get('/api/erp/suppliers')).json()).suppliers;
}
const noSidewaysScroll = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

test('a buyers CSV with a row already in TexPilot, a repeated row and a bad row: only the good rows are added', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await signIn(page);
  await apiPost(page, '/erp/import/buyers', { id: crypto.randomUUID(), name: 'Existing Exports', city: 'Karachi' });
  // The entry on the buyers list.
  await page.goto('/#/buyers/active');
  await page.getByRole('link', { name: 'Bring in buyers from Excel' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Bring in your lists' })).toBeVisible();
  await page.locator('input[type=file]').setInputFiles(csv('\ufeffParty Name,Mobile No.,City,Email\r\nAli Traders,0300-1234567,Faisalabad,ALI@traders.pk\r\nNoor Fabrics,0321 7654321,Lahore,\r\nEXISTING EXPORTS,,Karachi,\r\nali traders,0300 1111111,Karachi,\r\nBad Buyer,12ab,Multan,\r\n=Formula Mills,,Lahore,\r\n'));
  await expect(tally(page)).toContainText('3 to add');
  await expect(tally(page)).toContainText('2 already there');
  await expect(tally(page)).toContainText('1 with problems');
  await expect(page.getByText('Already in TexPilot.')).toBeVisible();
  await expect(page.getByText('Same name as row 2 of this list.')).toBeVisible();
  await expect(page.getByText(/The phone number "12ab" cannot be read/)).toBeVisible();
  await expect(page.getByText('Formula signs (= + - @) at the start of a cell were removed.')).toBeVisible();
  // Nothing is saved before the press.
  expect((await buyers(page)).map(b => b.name)).not.toContain('Ali Traders');
  await page.getByRole('button', { name: 'Add 3 buyers' }).click();
  await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible();
  await expect(page.locator('.imp-tally')).toContainText('3 added');
  const saved = await buyers(page);
  expect(saved.filter(b => b.name.toLowerCase() === 'ali traders')).toHaveLength(1);
  expect(saved.find(b => b.name === 'Ali Traders')).toMatchObject({ status: 'active', city: 'Faisalabad', phone: '+923001234567' });
  expect(saved.map(b => b.name)).toContain('Formula Mills');
  expect(saved.map(b => b.name)).not.toContain('Bad Buyer');
  // The result can be copied; the copied text is safe to paste into a spreadsheet.
  await page.getByRole('button', { name: 'Copy the result' }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('Ali Traders\tAdded');
  expect(copied).toContain('Bad Buyer\tNot added');
  expect(copied.split(/\r?\n/).every(line => line.split('\t').every(cell => !/^[=+\-@]/.test(cell)))).toBe(true);
  // Bringing the same file in again adds nothing.
  await page.getByRole('button', { name: 'Bring in another list' }).click();
  await page.getByRole('button', { name: /^Buyers/ }).click();
  await page.locator('input[type=file]').setInputFiles(csv('Party Name,City\nAli Traders,Faisalabad\nNoor Fabrics,Lahore\n'));
  await expect(tally(page)).toContainText('0 to add');
  await expect(page.getByRole('button', { name: 'Add 0 buyers' })).toBeDisabled();
});

test('suppliers pasted from Excel, with a category for the rows without one', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/import');
  await page.getByRole('button', { name: /^Suppliers/ }).click();
  await page.getByLabel(/Select the rows in Excel/).fill('Supplier\tPhone\tCategory\tWebsite\nNoor Spinning\t042-35761234\tCotton\tnoor.pk\nAhmed Mills\t03001234567\t\t\n');
  await page.getByRole('button', { name: 'Read these rows' }).click();
  await expect(tally(page)).toContainText('1 to add');
  await expect(page.getByText('No yarn category. Choose one above for rows without one.')).toBeVisible();
  await page.getByLabel('Yarn category for rows without one').selectOption({ label: 'Blended (PC/CVC/PV)' });
  await expect(tally(page)).toContainText('2 to add');
  await page.getByRole('button', { name: 'Add 2 suppliers' }).click();
  await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible();
  const saved = await suppliers(page);
  expect(saved.find(s => s.name === 'Noor Spinning')).toMatchObject({ status: 'approved', categories: ['cotton'] });
  expect(saved.find(s => s.name === 'Ahmed Mills')).toMatchObject({ status: 'approved', categories: ['blended'] });
  await page.getByRole('link', { name: 'Open suppliers' }).click();
  await expect(page.getByRole('heading', { name: 'Noor Spinning' })).toBeVisible();
});

test('materials from Stock: a code made from the name, an existing material skipped, no opening stock', async ({ page }) => {
  await signIn(page);
  const before = await workspace(page);
  const existing = before.products[0].name as string;
  await page.goto('/#/inventory');
  await page.getByRole('link', { name: 'Bring in materials from Excel' }).click();
  await expect(page.getByText(/Opening stock is not brought in/).first()).toBeVisible();
  await page.locator('input[type=file]').setInputFiles(csv(`Material,Code\nCotton combed 40/1,\nPoly 150D,P-150\n${existing},\n`));
  await expect(tally(page)).toContainText('2 to add');
  await expect(tally(page)).toContainText('1 already there');
  await expect(page.getByText('No SKU in the list: made one from the name, COTTON-COMBED-40-1.')).toBeVisible();
  await page.getByRole('button', { name: 'Add 2 materials' }).click();
  await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible();
  const after = await workspace(page);
  expect(after.products.find((p: { name: string }) => p.name === 'Cotton combed 40/1')).toMatchObject({ sku: 'COTTON-COMBED-40-1' });
  expect(after.products.find((p: { name: string }) => p.name === 'Poly 150D')).toMatchObject({ sku: 'P-150' });
  expect(after.lots.length).toBe(before.lots.length);
});

test('a lost answer midway, an idle lock, then Try again: every buyer is added once', async ({ page }) => {
  await page.clock.install();
  await signIn(page);
  await page.goto('/#/import/buyers');
  await page.locator('input[type=file]').setInputFiles(csv('Name,City\nFirst Buyer,Lahore\nSecond Buyer,Karachi\nThird Buyer,Multan\n'));
  const ids: string[] = [];
  await page.route('**/api/erp/import/buyers', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    ids.push(JSON.parse(route.request().postData() || '{}').id);
    // The second row reaches the server and is saved, but its answer never comes back.
    if (ids.length === 2) { await route.fetch(); await route.abort('connectionreset'); } else await route.fallback();
  });
  await page.getByRole('button', { name: 'Add 3 buyers' }).click();
  await expect(page.getByRole('heading', { name: 'Stopped part-way' })).toBeVisible();
  await expect(page.locator('.imp-tally')).toContainText('1 added');
  await expect(page.getByText(/No answer from the server/)).toBeVisible();
  // The phone locks; the same person signs back in to the same page and its rows.
  await page.clock.fastForward('15:05');
  await expect(page.getByText('Locked because nobody used it for 15 minutes')).toBeVisible();
  await page.getByLabel('4-digit PIN', { exact: true }).fill('2468');
  await expect(page.getByRole('heading', { name: 'Stopped part-way' })).toBeVisible();
  await page.getByRole('button', { name: 'Try again (2)' }).click();
  await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible();
  await expect(page.locator('.imp-tally')).toContainText('3 added');
  await page.unroute('**/api/erp/import/buyers');
  expect(ids).toHaveLength(4);
  expect(ids[2]).toBe(ids[1]);
  const names = (await buyers(page)).map(b => b.name);
  for (const name of ['First Buyer', 'Second Buyer', 'Third Buyer']) expect(names.filter(n => n === name)).toHaveLength(1);
});

test('a file Excel saved in the Urdu code page blocks Add and says how to save it; a UTF-16 file is read', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/import/buyers');
  // "Name,City\nعلی,Lahore" as Excel's plain CSV writes it on an Urdu Windows (code page 1256): not UTF-8.
  const ansi = Buffer.concat([Buffer.from('Name,City\r\n'), Buffer.from([0xda, 0xe1, 0xed]), Buffer.from(',Lahore\r\nNoor Fabrics,Karachi\r\n')]);
  await page.locator('input[type=file]').setInputFiles({ name: 'list.csv', mimeType: 'text/csv', buffer: ansi });
  await expect(page.getByRole('alert').filter({ hasText: 'This file was not saved as "CSV UTF-8"' })).toBeVisible();
  await expect(tally(page)).toContainText('2 to add');
  await expect(page.getByRole('button', { name: 'Add 2 buyers' })).toBeDisabled();
  await expect(page.getByText('Save the file as "CSV UTF-8" and choose it again to add these rows.')).toBeVisible();
  // Excel's "Unicode Text" (UTF-16 with a byte order mark, tab-separated) is read as it is.
  await page.getByRole('button', { name: 'Start again' }).click();
  await page.getByRole('button', { name: /^Buyers/ }).click();
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Name\tCity\r\nعلی ٹریڈرز\tفیصل آباد\r\n', 'utf16le')]);
  await page.locator('input[type=file]').setInputFiles({ name: 'list.txt', mimeType: 'text/plain', buffer: utf16 });
  await expect(tally(page)).toContainText('1 to add');
  await expect(page.locator('.imp-name').filter({ hasText: 'علی ٹریڈرز' })).toBeVisible();
  await page.getByRole('button', { name: 'Add 1 buyer' }).click();
  await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible();
  expect((await buyers(page)).find(b => b.name === 'علی ٹریڈرز')).toMatchObject({ city: 'فیصل آباد' });
});

test('a server error on a row is "Not added" with Try again, never "Already in TexPilot"', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/import/buyers');
  await page.locator('input[type=file]').setInputFiles(csv('Name,City\nFirst Buyer,Lahore\nSecond Buyer,Karachi\n'));
  let calls = 0;
  await page.route('**/api/erp/import/buyers', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    if (++calls === 1) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'The server could not complete this request. No success was confirmed. Refresh and try again.' }) });
    return route.fallback();
  });
  await page.getByRole('button', { name: 'Add 2 buyers' }).click();
  await expect(page.getByRole('heading', { name: 'Stopped part-way' })).toBeVisible();
  await expect(page.getByText('Already in TexPilot.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Try again (2)' }).click();
  await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible();
  await expect(page.locator('.imp-tally')).toContainText('2 added');
  await page.unroute('**/api/erp/import/buyers');
});

test('a name written with an Arabic yeh is the buyer already in TexPilot', async ({ page }) => {
  await signIn(page);
  await apiPost(page, '/erp/import/buyers', { id: crypto.randomUUID(), name: 'علی ٹریڈرز', city: 'Lahore' });
  await page.goto('/#/import/buyers');
  await page.locator('input[type=file]').setInputFiles(csv('Name,City\nعلي ٹریڈرز,Lahore\nNoor Fabrics,Karachi\n'));
  await expect(tally(page)).toContainText('1 to add');
  await expect(tally(page)).toContainText('1 already there');
  await page.getByRole('button', { name: 'Add 1 buyer' }).click();
  await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible();
  expect((await buyers(page)).filter(b => b.name.includes('ٹریڈرز'))).toHaveLength(1);
});

test('only admins see it: another role has no entry, no page and a 403 from the server', async ({ page }) => {
  await signIn(page, 'Sana');
  await page.goto('/#/buyers/active');
  await expect(page.getByRole('heading', { level: 1, name: 'Sales portal' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Bring in buyers from Excel' })).toHaveCount(0);
  await page.goto('/#/import/buyers');
  await expect(page.getByRole('heading', { level: 1, name: 'Home', exact: true })).toBeVisible();
  await expect(page.getByText('Bring in your lists')).toHaveCount(0);
  const refused = await page.request.post('/api/erp/import/buyers', { data: { id: crypto.randomUUID(), name: 'Sneaky Buyer' }, headers: { Origin: new URL(page.url()).origin } });
  expect(refused.status()).toBe(403);
  await page.goto('/#/inventory');
  await expect(page.getByRole('link', { name: 'Bring in materials from Excel' })).toHaveCount(0);
});

test.describe('phone, 390 px', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('a new factory: from the setup card, in Urdu, with Urdu headers, without sideways scroll', async ({ page }) => {
    await page.request.post('/__test/reset?fresh=1');
    await page.addInitScript(() => localStorage.setItem('yf-language', 'ur'));
    await page.goto('/');
    await page.locator('ul.tp-people:not(.is-loading) button').filter({ hasText: 'Anas' }).first().click();
    await page.locator('.tp-pin-input').first().fill('2468');
    await expect(page.locator('nav.live-bottom-nav')).toBeVisible();
    await page.getByRole('link', { name: /اپنی فہرستیں لائیں/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'اپنی فہرستیں لائیں' })).toBeVisible();
    await noSidewaysScroll(page);
    for (const kind of await page.locator('.imp-kind').all()) expect((await kind.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.getByRole('button', { name: /^خریدار/ }).click();
    await page.getByLabel(/ایکسل میں سرخی والی قطار سمیت/).fill('نام,فون نمبر,شہر\nعلی ٹریڈرز,0300-1234567,فیصل آباد\nنور فیبرکس,,لاہور\n');
    await page.getByRole('button', { name: 'یہ قطاریں پڑھیں' }).click();
    await expect(tally(page)).toContainText('شامل ہوں گے');
    await expect(page.locator('.imp-name').filter({ hasText: 'علی ٹریڈرز' })).toBeVisible();
    await noSidewaysScroll(page);
    const add = page.getByRole('button', { name: /خریدار شامل کریں/ });
    expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await add.click();
    await expect(page.getByRole('heading', { name: 'مکمل' })).toBeVisible();
    await noSidewaysScroll(page);
    const saved = await buyers(page);
    expect(saved.find(b => b.name === 'علی ٹریڈرز')).toMatchObject({ city: 'فیصل آباد', phone: '+923001234567', status: 'active' });
  });

  test('the column picker on a list without column names', async ({ page }) => {
    await signIn(page);
    await page.goto('/#/import/buyers');
    await page.getByLabel(/Select the rows in Excel/).fill('Ali Traders\t0300 1234567\tLahore\nNoor Fabrics\t0321 7654321\tKarachi\n');
    await page.getByRole('button', { name: 'Read these rows' }).click();
    await expect(page.getByText('Check which column holds what.')).toBeVisible();
    await expect(page.getByLabel('The first row holds column names')).not.toBeChecked();
    await expect(tally(page)).toContainText('2 with problems');
    await page.getByLabel('Buyer name (needed)').selectOption({ index: 1 });
    await page.getByLabel('Phone', { exact: true }).selectOption({ index: 2 });
    await page.getByLabel('City', { exact: true }).selectOption({ index: 3 });
    await expect(tally(page)).toContainText('2 to add');
    await noSidewaysScroll(page);
    await page.getByRole('button', { name: 'Add 2 buyers' }).click();
    await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible();
    expect((await buyers(page)).find(b => b.name === 'Noor Fabrics')).toMatchObject({ city: 'Karachi', phone: '+923217654321' });
  });
});

test.describe('laptop, 1366 px', () => {
  test.use({ viewport: { width: 1366, height: 800 } });

  test('the preview and the result fit without sideways scroll', async ({ page }) => {
    await signIn(page);
    await page.goto('/#/import/buyers');
    const rows = Array.from({ length: 80 }, (_, i) => `Buyer Number ${i + 1} With A Rather Long Company Name Private Limited,0300 12345${String(i).padStart(2, '0')},Faisalabad,buyer${i}@example.pk`).join('\n');
    await page.locator('input[type=file]').setInputFiles(csv(`Company,Phone,City,Email\n${rows}\n`));
    await expect(tally(page)).toContainText('80 to add');
    await expect(page.getByRole('button', { name: 'Show all 80' })).toBeVisible();
    await noSidewaysScroll(page);
    await page.getByRole('button', { name: 'Add 80 buyers' }).click();
    await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.imp-tally')).toContainText('80 added');
    await noSidewaysScroll(page);
  });
});
