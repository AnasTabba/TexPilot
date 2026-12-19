import { expect, test, type Page } from '@playwright/test';
import { origin } from './helpers';

// The admin's Security view (SECURITY.md 3.12) on a phone: after five wrong PINs for Saima, the admin finds it from
// More, reads today's counts and who is locked in plain words, filters to locks, opens the lock and follows its link
// straight to Saima's new-PIN form in Team. In Urdu the same screen reads right to left. Nobody else can reach it.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });

const staff = { headers: { Origin: origin } };
async function wrongPins(page: Page, name: string, times: number) {
  for (let i = 0; i < times; i++) expect((await page.request.post('/api/auth/login', { data: { name, pin: '9753' }, ...staff })).ok()).toBeFalsy();
}
async function signInAs(page: Page, name: string) {
  await page.goto('/');
  await page.locator('ul.tp-people:not(.is-loading) button').filter({ hasText: name }).first().click();
  await page.locator('.tp-pin-input').first().fill('2468');
  await expect(page.locator('nav.live-bottom-nav')).toBeVisible();
}

test('an admin sees wrong sign-in PINs and the lock, and the lock links to the new-PIN form', async ({ page }) => {
  await wrongPins(page, 'Saima', 5);
  await signInAs(page, 'Anas');
  await page.locator('nav.live-bottom-nav').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('navigation', { name: 'More sections' }).getByRole('button', { name: 'Security', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Security', level: 1 })).toBeVisible();
  await expect(page.locator('.sec-summary')).toContainText('Today: 5 wrong PINs at sign-in, 1 account locked.');
  const locked = page.getByRole('list', { name: 'Locked now' });
  await expect(locked).toContainText('Saima');
  await expect(locked).toContainText(/Locked for about [1-5] more minutes?/);
  const list = page.getByRole('list', { name: 'Security events' });
  await expect(list.getByRole('button', { name: /Wrong PIN at sign-in/ })).toHaveCount(5);

  await page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Locks', exact: true }).click();
  await expect(page).toHaveURL(/#\/security\/locks$/);
  await expect(list.getByRole('button')).toHaveCount(1);
  await list.getByRole('button', { name: /Account locked/ }).click();
  const record = page.getByRole('region', { name: 'Selected record' });
  await expect(record.getByRole('heading', { name: 'Account locked', level: 2 })).toBeVisible();
  await expect(record).toContainText('Saima’s account locked for 5 minutes after 5 wrong PINs.');
  await expect(record.getByRole('heading', { name: 'If this looks wrong' })).toBeVisible();
  // Nothing on the page shows a PIN.
  await expect(page.locator('body')).not.toContainText('9753');
  await record.getByRole('link', { name: 'Set a new PIN for Saima' }).click();
  await expect(page).toHaveURL(/#\/team\/[^/]+\/pin$/);
  await expect(page.getByText('Locked after wrong PINs. Set a new PIN to unlock')).toBeVisible();
});

test('the Security view reads in Urdu, names kept in their place', async ({ page }) => {
  await wrongPins(page, 'Saima', 2);
  await page.addInitScript(() => { try { localStorage.setItem('yf-language', 'ur'); } catch { /* private mode */ } });
  await signInAs(page, 'Anas');
  await page.goto('/#/security');
  await expect(page.getByRole('heading', { name: 'سیکیورٹی', level: 1 })).toBeVisible();
  await expect(page.locator('.sec-summary')).toContainText('آج: سائن اِن پر');
  await expect(page.getByRole('list', { name: 'سیکیورٹی کے واقعات' }).getByRole('button', { name: /سائن اِن پر غلط پن/ })).toHaveCount(2);
});

test('nobody but an admin can reach the Security view or its data', async ({ page }) => {
  await signInAs(page, 'Sana');
  await page.goto('/#/security');
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();
  await expect(page.locator('.sec-summary')).toHaveCount(0);
  await page.locator('nav.live-bottom-nav').getByRole('button', { name: 'More', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'More sections' }).getByRole('button', { name: 'Security', exact: true })).toHaveCount(0);
  const answer = await page.request.get('/api/erp/admin/security');
  expect(answer.status()).toBe(403);
  expect(await answer.text()).not.toContain('Saima');
});
