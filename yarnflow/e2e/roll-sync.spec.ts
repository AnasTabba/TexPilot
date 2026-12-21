import { test, expect, type Page } from '@playwright/test';
import { seededLot, signIn } from './helpers';

// Finished roll inspections go from the phone to the factory (plan .orca/plans/roll-sync.md): the report says so, and
// another device (a second browser) sees the roll on the batch page, on Home and in a read-only report. A database that
// does not have the roll table yet (the preview on the live D1 before migration 0035) keeps the roll queued on the phone
// with one quiet line, and the pages show this phone's rolls as before.
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });

async function finishRoll(page: Page, rollNo: string, batch: string) {
  await page.goto('/scan#rolls/new');
  await page.getByLabel('Roll number', { exact: true }).fill(rollNo);
  await page.getByLabel('Length (m)', { exact: true }).fill('120');
  await page.getByLabel('Cuttable width', { exact: true }).fill('58');
  await page.getByRole('button', { name: /^Stock batch/ }).click();
  await page.getByPlaceholder('Batch no. or material').fill(batch);
  await page.getByRole('list', { name: 'Stock batches' }).getByRole('button', { name: new RegExp(batch) }).click();
  await page.getByRole('button', { name: 'Start inspecting', exact: true }).click();
  await page.getByRole('button', { name: 'Finish roll', exact: true }).click();
  await page.getByLabel('Length inspected (m)', { exact: true }).fill('118');
  await page.getByRole('button', { name: 'Finish and grade', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Roll report', exact: true })).toBeVisible();
  return decodeURIComponent(new URL(page.url()).hash.split('/')[1]);
}

test('a finished roll is saved to the factory; a second device sees it on the batch page, Home and a read-only report', async ({ page, browser }) => {
  await signIn(page, 'Qasim');
  const { lot } = await seededLot(page, 'LOT-1022');
  const rollId = await finishRoll(page, '7001', 'LOT-1022');
  await expect(page.getByText('Saved to the factory', { exact: true })).toBeVisible();

  const other = await browser.newContext();
  try {
    const office = await other.newPage();
    await signIn(office, 'Saima');
    await expect(office.getByRole('region', { name: /Caught before cutting/ }).getByText('Whole factory', { exact: true }).first()).toBeVisible();
    await office.goto('/#/inventory/' + lot.id);
    const rolls = office.getByRole('region', { name: /Rolls inspected/ });
    await expect(rolls.getByText('Fabric rolls linked to this batch, saved to the factory from any phone.')).toBeVisible();
    await rolls.getByRole('link', { name: /Roll 7001/ }).click();
    await expect(office).toHaveURL(new RegExp(`/scan#rolls/${rollId}/report$`));
    await expect(office.getByRole('heading', { name: 'Roll report', exact: true })).toBeVisible();
    await expect(office.getByText('Saved to the factory. Read-only on this device.')).toBeVisible();
    await expect(office.getByRole('button', { name: 'Delete roll' })).toHaveCount(0);
    await expect(office.getByRole('button', { name: /Open the roll/ })).toHaveCount(0);
  } finally { await other.close(); }
});

test('without the roll table on the server, the roll waits on the phone quietly and goes once the factory can take it', async ({ page }) => {
  await signIn(page, 'Qasim');
  const { lot } = await seededLot(page, 'LOT-1022');
  // What a database without migration 0035 answers on every roll route (tests/rolls.test.mjs checks the server side).
  const notReady = { status: 503, json: { error: 'Rolls cannot be saved to the factory yet. They stay on the phone.', code: 'ROLLS_NOT_READY' } };
  await page.route('**/api/rolls**', route => route.fulfill(notReady));
  await finishRoll(page, '7002', 'LOT-1022');
  await expect(page.getByText('Waiting to save to the factory. The roll is safe on this phone.')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  // The batch page and Home show this phone's roll exactly as before.
  await page.goto('/#/inventory/' + lot.id);
  const rolls = page.getByRole('region', { name: /Rolls inspected/ });
  await expect(rolls.getByText('Fabric rolls linked to this batch on this phone.')).toBeVisible();
  await expect(rolls.getByRole('link', { name: /Roll 7002/ })).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('region', { name: /Caught before cutting/ }).getByText('On this phone', { exact: true }).first()).toBeVisible();
  // The table arrives: the next open of /scan sends the queued roll.
  await page.unroute('**/api/rolls**');
  await page.goto('/scan#rolls');
  await page.getByRole('button', { name: /Roll 7002/ }).click();
  await expect(page.getByText('Saved to the factory', { exact: true })).toBeVisible();
});
