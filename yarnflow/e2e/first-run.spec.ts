import { expect, test, type Page } from '@playwright/test';
import { pagesFor } from '../src/roles';

// Day one for a new factory. POST /__test/reset?fresh=1 starts the test server over with only what the seed script
// gives a real factory (the workspace and its three admins, no other people, no materials, no stock, no buyers).
// The first admin's Home shows "Set up your factory"; a step ticks itself off once its records exist; hiding the list
// is remembered for that person only; and every screen an admin can open works on an empty factory, phone and laptop.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.setTimeout(180_000);
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset?fresh=1'); });
// The other specs expect the seeded test factory.
test.afterAll(async ({ request }) => { await request.post('/__test/reset'); });

const SIZES = { phone: { width: 390, height: 844 }, laptop: { width: 1366, height: 768 } } as const;
const STEPS = ['Add your team', 'Add your materials', 'Record your first delivery', 'Add your first buyer', 'Try the scanner on your cloth'];

async function signInAs(page: Page, name = 'Anas') {
  await page.goto('/');
  await page.locator('ul.tp-people:not(.is-loading) button').filter({ hasText: name }).first().click();
  await page.locator('.tp-pin-input').first().fill('2468');
  await expect(page.locator('#live-main')).toBeVisible();
}
const card = (page: Page) => page.getByRole('region', { name: /^(Set up your factory|اپنی فیکٹری تیار کریں)$/ });
const step = (page: Page, title: string) => card(page).getByRole('link', { name: new RegExp(`^${title}`) });

for (const [size, viewport] of Object.entries(SIZES)) {
  test.describe(`${size} (${viewport.width} x ${viewport.height})`, () => {
    test.use({ viewport, ...(size === 'phone' ? { isMobile: true, hasTouch: true } : {}) });

    test('the first admin sees the setup steps, and a step ticks itself off once it is done', async ({ page }) => {
      await signInAs(page);
      await expect(card(page)).toBeVisible();
      await expect(card(page).getByRole('heading', { level: 2, name: 'Set up your factory' })).toBeVisible();
      await expect(card(page).getByRole('listitem')).toHaveCount(STEPS.length);
      for (const title of STEPS) await expect(step(page, title)).toContainText('Not done yet');
      await expect(card(page)).toContainText('0 of 5 done');
      await expect(step(page, 'Add your team')).toHaveAttribute('href', '#/team');
      await expect(step(page, 'Add your materials')).toHaveAttribute('href', '#/inventory');
      await expect(step(page, 'Record your first delivery')).toHaveAttribute('href', '#/procurement');
      await expect(step(page, 'Add your first buyer')).toHaveAttribute('href', '#/buyers');
      await expect(step(page, 'Try the scanner on your cloth')).toHaveAttribute('href', '/scan');
      // An empty factory's figures say so in words, not as an empty bar and seven empty columns.
      await expect(page.getByText('No yarn on the floor', { exact: true })).toBeVisible();
      await expect(page.getByText('Nothing received this week', { exact: true })).toBeVisible();

      // Do the materials step from the card: Stock's empty card carries the button.
      await step(page, 'Add your materials').click();
      await expect(page.getByText('Start by adding your first material', { exact: false })).toBeVisible();
      await page.getByRole('button', { name: 'Add a material', exact: true }).click();
      await page.getByLabel('Material name', { exact: true }).fill('Combed cotton Ne 30/1');
      await page.getByLabel('SKU', { exact: true }).fill('CC-30');
      const stepIn = page.getByLabel('Why are you stepping in?', { exact: true });
      if (await stepIn.count()) await stepIn.fill('First day: no supervisor yet');
      await page.getByRole('button', { name: 'Review entry', exact: true }).click();
      await page.getByRole('button', { name: 'Save entry', exact: true }).click();
      await expect(page.getByRole('status').filter({ hasText: 'Saved. Everyone on the team sees it now.' })).toBeVisible();

      await page.goto('/#/dashboard');
      await expect(step(page, 'Add your materials')).toContainText('Done');
      await expect(step(page, 'Add your materials')).not.toContainText('Not done yet');
      await expect(card(page)).toContainText('1 of 5 done');
      // Opening the scanner from the card counts as trying it (a plain scan leaves no factory record).
      await page.evaluate(() => { const link = [...document.querySelectorAll<HTMLAnchorElement>('.hsu a')].find(a => a.getAttribute('href') === '/scan'); link?.addEventListener('click', e => e.preventDefault(), { once: true }); link?.click(); });
      await expect(step(page, 'Try the scanner on your cloth')).toContainText('Done');
      await expect(card(page)).toContainText('2 of 5 done');
    });

    test('hiding the list keeps it hidden for that admin only', async ({ page }) => {
      await signInAs(page);
      await expect(card(page)).toBeVisible();
      await card(page).getByRole('button', { name: 'Hide the setup list' }).click();
      await expect(card(page)).toHaveCount(0);
      await page.reload();
      await expect(page.getByRole('heading', { level: 1, name: 'Home', exact: true })).toBeVisible();
      await expect(page.getByText('Where the yarn is', { exact: true })).toBeVisible();
      await expect(card(page)).toHaveCount(0);
      // Another admin of the same factory on this device still has it.
      await page.context().clearCookies();
      await signInAs(page, 'Fahad');
      await expect(card(page)).toBeVisible();
    });

    test('no setup list once the factory has its basics, and none for other roles', async ({ page }) => {
      // The seeded test factory has people, materials and stock: a running factory never sees the list.
      await page.request.post('/__test/reset');
      await signInAs(page);
      await expect(page.getByText('Where the yarn is', { exact: true })).toBeVisible();
      await expect(card(page)).toHaveCount(0);
      await page.context().clearCookies();
      await signInAs(page, 'Saima');
      await expect(page.getByText('Where the yarn is', { exact: true })).toBeVisible();
      await expect(card(page)).toHaveCount(0);
    });

    for (const language of ['en', 'ur'] as const) {
      test(`every admin screen works on an empty factory, ${language === 'en' ? 'English' : 'Urdu'}`, async ({ page }) => {
        if (language === 'ur') await page.addInitScript(() => { try { localStorage.setItem('yf-language', 'ur'); } catch { /* private mode */ } });
        const errors: string[] = [], failed: string[] = [];
        let signedIn = false, where = 'sign-in';
        page.on('pageerror', error => errors.push(`${where}: ${error.message}`));
        // Before sign-in the app asks /api/workspace whether a session exists; that 401 is expected. After it: none.
        page.on('console', message => { if (signedIn && message.type() === 'error') errors.push(`${where}: ${message.text()}`); });
        page.on('response', response => {
          if (response.url().endsWith('/api/auth/login') && response.ok()) { signedIn = true; return; }
          if (signedIn && response.url().includes('/api/') && response.status() >= 400) failed.push(`${where}: ${response.status()} ${new URL(response.url()).pathname}`);
        });
        await signInAs(page);
        await expect(card(page)).toBeVisible();
        const hashes = pagesFor('admin').flatMap(section => [section.id, ...(section.tabs?.slice(1).map(tab => `${section.id}/${tab.id}`) ?? [])]);
        for (const hash of hashes) {
          where = `#/${hash}`;
          await page.goto('/#/' + hash);
          await expect(page.locator('#live-main')).toBeVisible();
          await page.waitForLoadState('networkidle');
          await expect(page.locator('#live-main [aria-busy="true"]')).toHaveCount(0);
          // No page or item drew as a contained crash ("This page hit a problem") on an empty factory.
          await expect(page.locator('#live-main .ui-render-problem')).toHaveCount(0);
        }
        expect(errors, 'uncaught errors and console errors after sign-in').toEqual([]);
        expect(failed, 'requests that failed after sign-in').toEqual([]);
      });
    }
  });
}
