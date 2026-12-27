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

test('materials from Stock: a code made from the name, an existing material skipped; a materials list adds no stock', async ({ page }) => {
  await signIn(page);
  const before = await workspace(page);
  const existing = before.products[0].name as string;
  await page.goto('/#/inventory');
  await page.getByRole('link', { name: 'Bring in materials from Excel' }).click();
  // Stock comes in afterwards, on its own (Opening stock, tested below); a materials list brings names and codes only.
  await expect(page.getByText(/Only names and codes come in. What is in your store comes in afterwards, with Opening stock./).first()).toBeVisible();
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

test('the address names the list: a link to Opening stock opens it while a buyers list is part-way, and that list is kept', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/import/buyers');
  await page.locator('input[type=file]').setInputFiles(csv('Name,City\nKept Buyer,Lahore\nOther Buyer,Karachi\n'));
  await expect(tally(page)).toContainText('2 to add');
  // The link from Stock lands on Opening stock, not on the buyers list that was waiting.
  await page.goto('/#/inventory');
  await page.getByRole('link', { name: 'Bring in opening stock from Excel' }).click();
  await expect(page.getByRole('heading', { name: 'Your stock list' })).toBeVisible();
  await expect(page).toHaveURL(/#\/import\/stock$/);
  // The buyers list is not dropped: the screen says so and goes back to it, rows and all.
  const kept = page.getByRole('status').filter({ hasText: 'Your buyers list from before is kept as you left it.' });
  await expect(kept).toBeVisible();
  await kept.getByRole('button', { name: 'Go back to buyers' }).click();
  await expect(page).toHaveURL(/#\/import\/buyers$/);
  await expect(tally(page)).toContainText('2 to add');
  await expect(page.locator('.imp-name').filter({ hasText: 'Kept Buyer' })).toBeVisible();
  // Typed in the address while the screen is already open: the address wins again (a pasted or bookmarked link).
  await page.evaluate(() => { location.hash = '#/import/suppliers'; });
  await expect(page.locator('.imp-kind-chip')).toHaveText('Suppliers');
  await expect(page.getByRole('status').filter({ hasText: 'Your buyers list from before is kept' })).toBeVisible();
  // Through an idle lock and a fresh load on the buyers address, the list is still there.
  await page.reload();
  await page.goto('/#/import/buyers');
  await expect(tally(page)).toContainText('2 to add');
  await expect(page.getByRole('status').filter({ hasText: /list from before is kept/ })).toHaveCount(0);
  // Start again drops this list only; nothing else is kept, so the picker shows with no note, on the plain address.
  await page.getByRole('button', { name: 'Start again' }).click();
  await expect(page.getByRole('heading', { name: 'What do you want to bring in?' })).toBeVisible();
  await expect(page).toHaveURL(/#\/import$/);
  await expect(page.getByRole('status').filter({ hasText: /list from before is kept/ })).toHaveCount(0);
  expect((await buyers(page)).map(b => b.name)).not.toContain('Kept Buyer');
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
  await expect(page.getByRole('link', { name: 'Bring in opening stock from Excel' })).toHaveCount(0);
  const product = (await workspace(page)).products[0].id as string;
  const stock = await page.request.post('/api/erp/import/opening-stock', { data: { id: crypto.randomUUID(), pin: '2468', rows: [[product, 'SNEAKY', 'raw', 1000, 0, 0, '', null]] }, headers: { Origin: new URL(page.url()).origin } });
  expect(stock.status()).toBe(403);
});

// Opening stock (OpeningStock.tsx, server/opening-stock.mjs): what is already in the store, the whole list in one
// PIN-confirmed request, all or nothing, once per material.
async function newMaterial(page: Page, name: string, sku: string): Promise<string> {
  const id = crypto.randomUUID();
  await apiPost(page, '/products', { id, sku, name, interventionReason: 'Setting up the factory for the test' });
  return id;
}
const pinSheet = (page: Page) => page.getByRole('dialog', { name: 'Confirm with your PIN' });

test('opening stock from Stock: preview, materials not in TexPilot left out on request, PIN, marked in the history', async ({ page }) => {
  await signIn(page);
  const cotton = await newMaterial(page, 'Opening Cotton 30/1', 'OC-30'), poly = await newMaterial(page, 'Opening Poly 150D', 'OP-150');
  const before = await workspace(page);
  const stockedLot = before.lots[0];
  const stocked = before.products.find((p: { id: string }) => p.id === stockedLot.product_id).name as string;
  await page.goto('/#/inventory');
  await page.getByRole('link', { name: 'Bring in opening stock from Excel' }).click();
  await expect(page.getByRole('heading', { name: 'Your stock list' })).toBeVisible();
  await page.locator('input[type=file]').setInputFiles(csv('Item Name,Code,Qty,UOM,Lot No,Stage,Godown,Rate\r\n'
    + 'Opening Cotton 30/1,,"1,250",kg,B-1,raw,Godown 2,450\r\n'
    + ',OC-30,300,kg,,Kacha,,\r\n'
    + 'Opening Poly 150D,,100,lbs,,FG,Rack A,\r\n'
    + `${stocked},,50,kg,,,,\r\n`
    + 'Silk 20D,,10,kg,,,,\r\n'));
  await expect(tally(page)).toContainText('3 to add');
  await expect(tally(page)).toContainText('1 skipped');
  await expect(tally(page)).toContainText('1 not in TexPilot');
  await expect(page.getByText('This material already has stock in TexPilot. Change it with a stock adjustment on its batch, not opening stock.')).toBeVisible();
  await expect(page.getByText('No batch in the list: named it OPENING.').first()).toBeVisible();
  await expect(page.getByText('Changed from lb to kg (1 lb = 0.4536 kg).')).toBeVisible();
  // A material not in TexPilot blocks the send until the admin leaves its rows out. Nothing is saved before the press.
  const add = page.getByRole('button', { name: 'Add opening stock (3 batches)' });
  await expect(add).toBeDisabled();
  await expect(page.getByText(/Some materials are not in TexPilot/)).toBeVisible();
  await page.getByLabel('Leave these rows out').check();
  await expect(page.getByText(/You are adding 3 batches of 2 materials: 1,550 kg raw and 45\.359 kg finished/)).toBeVisible();
  expect((await workspace(page)).lots.length).toBe(before.lots.length);
  await add.click();
  // Cancel at the PIN saves nothing; the PIN then saves it all.
  await pinSheet(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText('Nothing was saved. The PIN was not entered.')).toBeVisible();
  expect((await workspace(page)).lots.length).toBe(before.lots.length);
  await add.click();
  await pinSheet(page).getByLabel('Your 4-digit PIN', { exact: true }).fill('2468');
  await expect(page.getByRole('heading', { name: 'Opening stock added' })).toBeVisible();
  await expect(page.locator('.imp-tally')).toContainText('3 batches');
  const after = await workspace(page);
  const lots = after.lots.filter((l: { product_id: string }) => l.product_id === cotton || l.product_id === poly);
  expect(lots.map((l: { batch: string }) => l.batch).sort()).toEqual(['B-1', 'OPENING', 'OPENING']);
  expect(lots.every((l: { quality: string }) => l.quality === 'approved')).toBe(true);
  const b1 = lots.find((l: { batch: string }) => l.batch === 'B-1');
  expect(after.balances.find((b: { lot_id: string; stage: string }) => b.lot_id === b1.id && b.stage === 'raw').grams).toBe(1_250_000);
  // The batch page names it opening stock, from before TexPilot, with its place and cost, and offers no Reverse.
  await page.getByRole('link', { name: 'Open stock' }).click();
  // The Stock list calls them opening stock from before TexPilot, not "QC approved" from an unrecorded supplier.
  await expect(page.locator('.ws-status', { hasText: 'Opening stock' })).toHaveCount(3);
  await expect(page.getByText('Before TexPilot').first()).toBeVisible();
  await page.goto(`/#/inventory/${b1.id}`);
  const history = page.locator('.bp-move').filter({ hasText: 'Opening stock' });
  await expect(history).toContainText('Before TexPilot');
  await expect(history).toContainText('Godown 2 · PKR 450.00/kg');
  await expect(history.getByRole('button', { name: 'Reverse' })).toHaveCount(0);
  // Never inspected or QC approved in TexPilot, so the page does not say it was: it is opening stock, from before
  // TexPilot, brought in on this day by this admin, with no inspection step (review 27 Dec 2026).
  const hero = page.locator('.bp-hero');
  await expect(hero.locator('.ui-status')).toHaveText('Opening stock');
  await expect(hero.locator('.bp-meta')).toContainText('Opening stock, before TexPilot');
  await expect(hero.locator('.bp-meta')).toContainText(/Brought in by Anas, \d{1,2} \w{3}/);
  await expect(hero).not.toContainText(/QC approved|Received/);
  await expect(page.locator('.bp-next')).not.toContainText('passed QC');
  await expect(page.locator('.bp-next')).toContainText('Opening stock, not inspected in TexPilot');
  await page.locator('.bp-more > summary').click();
  await expect(page.locator('.bp-more')).toContainText('Opening stock was in the store before TexPilot, so it has no inspection here.');
  await expect(page.locator('.bp-more')).not.toContainText('before approving the batch');
  // Bringing the same list in again adds nothing: those materials now have stock.
  await page.goto('/#/import/stock');
  await page.getByRole('button', { name: 'Start again' }).click();
  await page.getByRole('button', { name: /^Opening stock/ }).click();
  await page.locator('input[type=file]').setInputFiles(csv('Material,Qty\nOpening Cotton 30/1,10\n'));
  await expect(tally(page)).toContainText('0 to add');
  await expect(tally(page)).toContainText('1 skipped');
});

test('opening stock: a quantity column named in lb is read in lb, and one named in bags is a problem', async ({ page }) => {
  await signIn(page);
  await newMaterial(page, 'Opening Cotton 30/1', 'OC-30');
  await page.goto('/#/import/stock');
  await page.getByLabel(/Select the rows in Excel/).fill('Material\tWeight (lbs)\nOpening Cotton 30/1\t1000\n');
  await page.getByRole('button', { name: 'Read these rows' }).click();
  await expect(tally(page)).toContainText('1 to add');
  await expect(page.getByText("The quantity column's name says lb, so its numbers are read in lb.")).toBeVisible();
  await expect(page.getByLabel('Unit of the quantities')).toHaveCount(0);
  await expect(page.locator('.imp-detail').first()).toContainText('453.592 kg');
  await page.getByRole('button', { name: 'Start again' }).click();
  await page.getByRole('button', { name: /^Opening stock/ }).click();
  await page.getByLabel(/Select the rows in Excel/).fill('Material\tQty (bags)\nOpening Cotton 30/1\t40\n');
  await page.getByRole('button', { name: 'Read these rows' }).click();
  await expect(tally(page)).toContainText('1 with problems');
  await expect(page.getByText(/counts bags or pieces, not weight/)).toBeVisible();
});

test('opening stock is all or nothing: a problem row blocks it; a lost answer, then Try again, saves it once', async ({ page }) => {
  await signIn(page);
  await newMaterial(page, 'Opening Cotton 30/1', 'OC-30'); await newMaterial(page, 'Opening Poly 150D', 'OP-150');
  const before = (await workspace(page)).lots.length;
  await page.goto('/#/import/stock');
  await page.getByLabel(/Select the rows in Excel/).fill('Material\tQty\tBatch\nOpening Cotton 30/1\t12,5\tA\nOpening Poly 150D\t40\tP\n');
  await page.getByRole('button', { name: 'Read these rows' }).click();
  await expect(tally(page)).toContainText('1 with problems');
  await expect(page.getByText(/The number "12,5" can be read two ways/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add opening stock (1 batch)' })).toBeDisabled();
  await expect(page.getByText(/Opening stock goes in all at once, so nothing is added while a row has a problem/)).toBeVisible();
  // Fixed in Excel and pasted again.
  await page.getByRole('button', { name: 'Start again' }).click();
  await page.getByRole('button', { name: /^Opening stock/ }).click();
  await page.getByLabel(/Select the rows in Excel/).fill('Material\tQty\tBatch\nOpening Cotton 30/1\t12.5\tA\nOpening Poly 150D\t40\tP\n');
  await page.getByRole('button', { name: 'Read these rows' }).click();
  await expect(tally(page)).toContainText('2 to add');
  const ids: string[] = [];
  await page.route('**/api/erp/import/opening-stock', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    ids.push(JSON.parse(route.request().postData() || '{}').id);
    // The first send reaches the server and is saved, but its answer never comes back.
    if (ids.length === 1) { await route.fetch(); await route.abort('connectionreset'); } else await route.fallback();
  });
  await page.getByRole('button', { name: 'Add opening stock (2 batches)' }).click();
  await pinSheet(page).getByLabel('Your 4-digit PIN', { exact: true }).fill('2468');
  await expect(page.getByText(/No answer from the server, so nothing is confirmed/)).toBeVisible();
  await page.getByRole('button', { name: 'Try again' }).click();
  await pinSheet(page).getByLabel('Your 4-digit PIN', { exact: true }).fill('2468');
  await expect(page.getByRole('heading', { name: 'Opening stock added' })).toBeVisible();
  await page.unroute('**/api/erp/import/opening-stock');
  expect(ids).toHaveLength(2); expect(ids[1]).toBe(ids[0]);
  expect((await workspace(page)).lots.length).toBe(before + 2);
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

  test('opening stock in Urdu, pasted with Urdu headers and digits, without sideways scroll', async ({ page }) => {
    await signIn(page);
    await apiPost(page, '/products', { id: crypto.randomUUID(), sku: 'D-SAFED', name: 'دھاگہ سفید', interventionReason: 'Setting up the factory for the test' });
    await page.evaluate(() => localStorage.setItem('yf-language', 'ur'));
    await page.goto('/#/import');
    await page.reload();
    await page.getByRole('button', { name: /^شروع کا اسٹاک/ }).click();
    await page.getByLabel(/ایکسل میں سرخی والی قطار سمیت/).fill('مٹیریل\tوزن\tاکائی\tگودام\nدھاگہ سفید\t۱,۲۰۰\tکلو\tگودام ۲\n');
    await page.getByRole('button', { name: 'یہ قطاریں پڑھیں' }).click();
    await expect(tally(page)).toContainText('شامل ہوں گے');
    await expect(page.locator('.imp-name').filter({ hasText: 'دھاگہ سفید' })).toBeVisible();
    await noSidewaysScroll(page);
    const add = page.getByRole('button', { name: /شروع کا اسٹاک شامل کریں/ });
    expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    for (const select of await page.locator('.imp select').all()) expect((await select.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await add.click();
    await page.getByRole('dialog').locator('.tp-pin-input').fill('2468');
    await expect(page.getByRole('heading', { name: 'شروع کا اسٹاک شامل ہو گیا' })).toBeVisible();
    await noSidewaysScroll(page);
    const state = await workspace(page);
    const product = state.products.find((p: { name: string }) => p.name === 'دھاگہ سفید');
    const lot = state.lots.find((l: { product_id: string }) => l.product_id === product.id);
    expect(lot.batch).toBe('OPENING');
    expect(state.balances.find((b: { lot_id: string }) => b.lot_id === lot.id).grams).toBe(1_200_000);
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
