import { expect, test } from '@playwright/test';
import { apiPost, origin, seededLot, signIn } from './helpers';

// Dispatch and stock-issue decisions ask for the PIN again (SECURITY.md 3.4), through the same PIN sheet
// as the QC decisions. The dispatch approval needs a sale order, which the test database does not have;
// the server tests cover it (tests/security.test.mjs). Here the supervisor decides a stock issue.
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });

test('deciding a stock issue asks for the PIN again; Cancel and a wrong PIN decide nothing', async ({ page }) => {
  // The admin raises the issue for the dispatch clerk, then the supervisor signs in on this phone.
  expect((await page.request.post('/api/auth/login', { data: { name: 'Anas', pin: '2468' }, headers: { Origin: origin } })).ok()).toBeTruthy();
  const { lot } = await seededLot(page, 'LOT-1024');
  const raised = await apiPost<{ issue: { id: string } }>(page, '/erp/dispatch/stock-issues', {
    id: crypto.randomUUID(), lotId: lot.id, stage: 'raw', kind: 'shortage', differenceGrams: 500,
    description: 'Recount found less yarn than the ledger', interventionReason: 'Dispatch clerk is away today',
  });
  const status = async () => {
    const answer = await (await page.request.get('/api/erp/dispatch/stock-issues')).json();
    return answer.issues.find((issue: { id: string }) => issue.id === raised.issue.id).status;
  };
  await page.request.post('/api/auth/logout', { headers: { Origin: origin } });
  await signIn(page, 'Saima');
  await page.goto(`/#/requests/stock-issues/${raised.issue.id}`);
  // The decision is a big choice (22 Dec); Reject then names the button that asks for the PIN.
  await page.locator('.ui-choice').filter({ hasText: 'Reject: the stock is right' }).click();
  await page.getByLabel('Decision reason', { exact: true }).fill('Recount found no discrepancy');
  const reject = page.getByRole('button', { name: 'Reject', exact: true });
  const pinSheet = page.getByRole('dialog', { name: 'Confirm with your PIN' });

  await reject.click();
  await expect(pinSheet).toBeVisible();
  await pinSheet.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(pinSheet).toBeHidden();
  await expect(page.getByRole('alert').filter({ hasText: 'Nothing was decided. The PIN was not entered.' })).toBeVisible();
  expect(await status()).toBe('open');

  await reject.click();
  await pinSheet.getByLabel('Your 4-digit PIN', { exact: true }).fill('1357');
  await expect(pinSheet.getByRole('alert')).toHaveText('That PIN is not right. Try again.');
  expect(await status()).toBe('open');
  await pinSheet.getByLabel('Your 4-digit PIN', { exact: true }).fill('2468');
  await expect(pinSheet).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'Stock issue rejected. The stock stays as it is.' })).toBeVisible();
  expect(await status()).toBe('rejected');
});
