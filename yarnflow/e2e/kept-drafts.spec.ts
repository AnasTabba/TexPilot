import { test, expect, type Page } from '@playwright/test';
import { origin, seededLot, signIn } from './helpers';

// An idle lock signs the person out. When the same person signs back in, the form they had open comes back with what
// they typed; another person on the same phone never sees it, and a PIN is never kept. The idle minutes run on
// Playwright's clock, as in idle-lock.spec.ts.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });

const addPerson = (page: Page) => page.getByRole('form', { name: 'Add a person' });
const kept = (page: Page) => page.evaluate(() => JSON.stringify(sessionStorage));

async function lock(page: Page) {
  await page.clock.fastForward('15:05');
  await expect(page.getByText('Locked because nobody used it for 15 minutes')).toBeVisible();
}
async function unlock(page: Page, pin = '2468') {
  await page.getByLabel('4-digit PIN', { exact: true }).fill(pin);
  await expect(page.getByText('Locked because nobody used it for 15 minutes')).toHaveCount(0);
}
async function startAddPerson(page: Page, name: string) {
  await page.goto('/#/team');
  await page.getByRole('button', { name: 'Add a person', exact: true }).click();
  await addPerson(page).getByLabel('Name', { exact: true }).fill(name);
}

test('the same person gets the open form and its text back after an idle lock; another person does not', async ({ page }) => {
  await page.clock.install();
  await signIn(page);
  await startAddPerson(page, 'Bilal Draft');
  await lock(page);
  await unlock(page);
  await expect(addPerson(page).getByLabel('Name', { exact: true })).toHaveValue('Bilal Draft');

  // Locked again; this time someone else signs in on the same phone.
  await lock(page);
  await page.getByRole('button', { name: 'Not Anas?' }).click();
  await page.getByRole('button', { name: /^Fahad\b/ }).click();
  await page.getByLabel('4-digit PIN', { exact: true }).fill('2468');
  await page.goto('/#/team');
  await expect(page.getByRole('button', { name: 'Add a person', exact: true })).toBeVisible();
  await expect(addPerson(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Add a person', exact: true }).click();
  await expect(addPerson(page).getByLabel('Name', { exact: true })).toHaveValue('');
  // Deleted, not just hidden: nothing of Anas's draft is left in this tab.
  expect(await kept(page)).not.toContain('Bilal Draft');
});

test('a PIN typed into an open form is never kept', async ({ page }) => {
  await page.clock.install();
  await signIn(page);
  await startAddPerson(page, 'Bilal Draft');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await addPerson(page).getByLabel('4-digit PIN', { exact: true }).fill('1357');
  await addPerson(page).getByLabel('Type it again').fill('1357');
  const stored = await kept(page);
  expect(stored).toContain('Bilal Draft');
  expect(stored).not.toContain('1357');
  await lock(page);
  await unlock(page);
  await expect(addPerson(page).getByLabel('4-digit PIN', { exact: true })).toHaveValue('');
  await expect(addPerson(page).getByLabel('Type it again')).toHaveValue('');
});

test('Cancel deletes the draft', async ({ page }) => {
  await signIn(page);
  await startAddPerson(page, 'Bilal Draft');
  expect(await kept(page)).toContain('Bilal Draft');
  await addPerson(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(addPerson(page)).toHaveCount(0);
  expect(await kept(page)).not.toContain('Bilal Draft');
  await page.getByRole('button', { name: 'Add a person', exact: true }).click();
  await expect(addPerson(page).getByLabel('Name', { exact: true })).toHaveValue('');
});

// The production sheet comes back after the lock with the note typed in it, and with the stock as it is now.
async function openFinishSheet(page: Page) {
  const { lot } = await seededLot(page, 'LOT-1023');
  await page.goto(`/#/inventory/${lot.id}`);
  await page.getByRole('button', { name: 'Mark finished', exact: true }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Finish production' });
  await expect(sheet).toContainText('2100 kg');
  await sheet.getByLabel('Note (optional)').fill('Cones counted twice');
  return { lot, sheet };
}

test('an open production sheet and its note come back for the same person after an idle lock', async ({ page }) => {
  await page.clock.install();
  await signIn(page);
  const { sheet } = await openFinishSheet(page);
  await lock(page);
  await unlock(page);
  await expect(sheet).toBeVisible();
  await expect(sheet.getByLabel('Note (optional)')).toHaveValue('Cones counted twice');
});

test('a production sheet is not reopened on stock that moved on while the phone was locked', async ({ page }) => {
  await page.clock.install();
  await signIn(page);
  const { lot, sheet } = await openFinishSheet(page);
  await lock(page);
  // While the phone is locked, another admin finishes the whole batch from another device.
  expect((await page.request.post('/api/auth/login', { data: { name: 'Fahad', pin: '2468' }, headers: { Origin: origin } })).ok()).toBeTruthy();
  const finished = await page.request.post('/api/erp/stock/finish', { data: { id: crypto.randomUUID(), lotId: lot.id, grams: 2100000, interventionReason: 'Finished on the other line' }, headers: { Origin: origin } });
  expect(finished.ok(), await finished.text()).toBeTruthy();
  await unlock(page);
  await expect(page.getByRole('button', { name: 'Sign out Anas' })).toBeVisible();
  await expect(sheet).toHaveCount(0);
});

// A previewed report keeps its request id across the lock: a send whose answer was lost, sent again after the lock, saves one report.
test('a daily report sent again after an idle lock reuses its request id', async ({ page }) => {
  await page.clock.install();
  await signIn(page, 'Saima');
  await page.goto('/#/report');
  await page.getByRole('button', { name: 'Check items', exact: true }).click();
  const send = page.getByRole('button', { name: 'Send report', exact: true });
  await expect(send).toBeVisible();
  // The first send reaches the server, but its answer never arrives.
  const ids: string[] = [];
  await page.route('**/api/erp/stock/reports', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    ids.push(JSON.parse(route.request().postData() || '{}').id);
    if (ids.length === 1) { await route.fetch(); await route.abort('connectionreset'); } else await route.fallback();
  });
  await send.click();
  await expect(page.getByRole('alert').first()).toBeVisible();
  await lock(page);
  await unlock(page);
  await send.click();
  await expect(page.getByText('Report submitted and saved.')).toBeVisible();
  expect(ids).toHaveLength(2);
  expect(ids[1]).toBe(ids[0]);
});
