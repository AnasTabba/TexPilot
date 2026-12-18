import { test, expect, type Page } from '@playwright/test';
import { signIn } from './helpers';

// Change PIN and the idle lock in a real browser: where focus goes, what the warning shows over, and what the
// sign-in screen remembers. The idle minutes run on Playwright's clock.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });

const focused = (page: Page) => page.evaluate(() => {
  const element = document.activeElement as HTMLElement | null;
  return { tag: element?.tagName ?? '', label: element?.getAttribute('aria-label') ?? element?.textContent?.trim() ?? '' };
});

async function openChangePin(page: Page) {
  await page.goto('/#/profile');
  await expect(page.getByRole('heading', { name: 'My profile' })).toBeVisible();
  await page.getByRole('button', { name: /^Change PIN/ }).click();
  await expect(page.getByRole('heading', { name: 'Change your PIN' })).toBeVisible();
}

test('Change PIN: focus goes to the PIN field, and back to the button that opened it', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop-chromium', 'a mouse and keyboard: phones keep focus off the field so no keyboard pops up');
  await signIn(page);
  await openChangePin(page);
  await expect.poll(() => focused(page)).toEqual({ tag: 'INPUT', label: 'Current 4-digit PIN' });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Change your PIN' })).toBeHidden();
  await expect.poll(async () => (await focused(page)).label).toMatch(/^Change PIN/);
});

test('Change PIN from the scanner menu gives focus back to the menu button', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop-chromium', 'keyboard focus');
  await signIn(page);
  await page.goto('/scan');
  await page.getByRole('button', { name: 'More: language, PIN and sign out' }).click();
  await page.getByRole('button', { name: 'Change PIN', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Change your PIN' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { name: 'Change your PIN' })).toBeHidden();
  await expect.poll(async () => (await focused(page)).label).toBe('More: language, PIN and sign out');
});

test('a changed PIN ends on Done with focus on it, and the new PIN signs in', async ({ page }) => {
  await signIn(page);
  await openChangePin(page);
  await page.getByLabel('Current 4-digit PIN', { exact: true }).fill('2468');
  await page.getByLabel('New 4-digit PIN', { exact: true }).fill('5813');
  await page.getByLabel('New PIN again', { exact: true }).fill('5813');
  await expect(page.getByRole('heading', { name: 'PIN changed' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Done' })).toBeFocused();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('heading', { name: 'My profile' })).toBeVisible();
  const login = await page.request.post('/api/auth/login', { data: { name: 'Anas', pin: '5813' }, headers: { Origin: new URL(page.url()).origin } });
  expect(login.ok()).toBeTruthy();
});

test('the idle warning shows over the open Change PIN sheet, where it can be seen and heard', async ({ page }) => {
  await page.clock.install();
  await signIn(page);
  await openChangePin(page);
  await page.clock.fastForward('14:05');
  const bar = page.locator('.tp-idle-warning');
  await expect(bar).toBeVisible();
  // Inside the modal sheet: everything outside a modal dialog is inert and hidden from screen readers.
  expect(await bar.evaluate(element => !!element.closest('dialog[open]'))).toBe(true);
  expect(await bar.evaluate(element => {
    const box = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
  })).toBe(true);
  await expect(page.getByRole('alert').filter({ hasText: 'locks in one minute' })).toHaveCount(1);
  await page.clock.fastForward('01:00');
  await expect(page.getByText('Locked because nobody used it for 15 minutes')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Anas' })).toBeVisible();
});

test('scanner: after an idle lock, a later sign-out does not reopen on the locked person with the idle line', async ({ page, context }) => {
  await page.clock.install();
  await signIn(page);
  await page.goto('/scan');
  await expect(page.getByRole('button', { name: 'More: language, PIN and sign out' })).toBeVisible();
  await page.clock.fastForward('15:05');
  await expect(page.getByText('Locked because nobody used it for 15 minutes')).toBeVisible();
  // Someone signs in again in another tab of the same phone; the scanner tab takes that session when it is used again.
  const other = await context.newPage();
  await signIn(other);
  await other.close();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByRole('button', { name: 'More: language, PIN and sign out' }).click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.locator('.yf-people')).toBeVisible();
  await expect(page.getByText('Locked because nobody used it for 15 minutes')).toHaveCount(0);
});

for (const path of ['/', '/scan']) test(`a tab reopened after the idle time locks at once, on the same person's PIN pad (${path})`, async ({ page }) => {
  await page.clock.install();
  await signIn(page);
  await page.goto(path);
  await expect(page.locator('.tp-signin')).toHaveCount(0);
  await page.goto('about:blank');
  await page.clock.fastForward('16:00');
  await page.goto(path);
  await expect(page.getByText('Locked because nobody used it for 15 minutes')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Anas', level: 1 })).toBeVisible();
});
