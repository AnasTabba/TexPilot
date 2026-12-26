import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { seededLot, signIn } from './helpers';

// Screens other than Home, Stock and a batch load their code when first opened (src/shared/lazy-screen.tsx).
// These tests check that this changes nothing a person sees: deep links still open them, the service worker
// keeps them for offline use, and without it a screen that cannot load says so plainly and recovers.

// Content drawn by the lazily loaded screens themselves (the page heading comes from the app shell).
const team = (page: Page, name = 'Add a person') => page.getByRole('button', { name, exact: true }).filter({ visible: true });
const procurement = (page: Page) => page.getByRole('group', { name: 'Buying stages', exact: true });
const go = (page: Page, hash: string) => page.evaluate(h => { location.hash = h; }, hash);

test.describe('lazily loaded screens', () => {
  test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

  test('deep links open lazily loaded screens, in English and Urdu', async ({ page }) => {
    await page.request.post('/__test/reset');
    await signIn(page);
    await page.goto('/#/team');
    await expect(team(page)).toBeVisible();
    await page.goto('/#/procurement');
    await expect(procurement(page)).toBeVisible();
    await page.evaluate(() => localStorage.setItem('yf-language', 'ur'));
    await page.goto('/#/team');
    await page.reload();
    await expect(team(page, 'نیا فرد شامل کریں')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  });

  // 26 Dec: a screen's first reads (src/screen-reads.ts) start with its code instead of after it has downloaded and run,
  // and the screen uses those answers: each is asked once, before the screen's code has finished downloading.
  for (const [name, hash, chunk, reads] of [
    ['Anas', '#/approvals', 'AdminScreens', ['/api/erp/admin/settings', '/api/erp/approvals', '/api/erp/admin/users', '/api/erp/admin/users?removed=1']],
    ['Qasim', '#/lots', 'Inspections', ['/api/erp/qc/lots', '/api/erp/qc/inspections?mine=1']],
    ['Saima', '#/reviews', 'Review', ['/api/erp/qc/reports', '/api/erp/qc/rejections', '/api/erp/qc/rejections?status=escalated', '/api/erp/qc/reports?status=accepted', '/api/erp/qc/reports?status=returned', '/api/erp/qc/rejections?status=dismissed']],
  ] as const) {
    test(`${hash} (${name}): its first reads start beside its code and each is asked once`, async ({ page }) => {
      await page.request.post('/__test/reset');
      await signIn(page, name);
      const events: string[] = [];
      page.on('request', request => { const url = new URL(request.url()); if (request.method() === 'GET' && url.pathname.startsWith('/api/')) events.push('read ' + url.pathname + url.search); else if (url.pathname.startsWith(`/assets/${chunk}-`)) events.push('code asked'); });
      page.on('requestfinished', request => { if (new URL(request.url()).pathname.startsWith(`/assets/${chunk}-`)) events.push('code here'); });
      await go(page, hash);
      const main = page.locator(`#live-main[data-page="${hash.slice(2)}"]`);
      await expect(main).toBeVisible();
      await expect(main.locator('[aria-busy="true"], .ui-skeleton-cards')).toHaveCount(0);
      await page.waitForTimeout(1000); // a read asked twice would show up now
      const codeHere = events.indexOf('code here');
      expect(codeHere, `${chunk} downloaded after the hash change`).toBeGreaterThan(-1);
      for (const read of reads) {
        expect(events.filter(event => event === 'read ' + read), `${read} asked once`).toHaveLength(1);
        expect(events.indexOf('read ' + read), `${read} asked before ${chunk}'s code had arrived`).toBeLessThan(codeHere);
      }
    });
  }

  test('the Urdu dictionary downloads only for Urdu, and Urdu screens use it as soon as they show', async ({ page }) => {
    await page.request.post('/__test/reset');
    await page.setViewportSize({ width: 390, height: 844 }); // the phone's top bar names the batch page
    const dictionary: string[] = [];
    page.on('request', request => { if (/\/assets\/(urdu-dictionary|translations|ui-copy)-[^/]*\.js$/.test(request.url())) dictionary.push(request.url()); });
    await signIn(page);
    const { lot } = await seededLot(page, 'LOT-1024');
    await page.goto('/#/inventory/' + lot.id);
    await expect(page.getByRole('banner')).toContainText('Batch details');
    expect(dictionary, 'an English phone never downloads the Urdu dictionary').toEqual([]);
    // Switched in the app: the page turns Urdu once the dictionary is here, with the dictionary's words.
    await page.goto('/#/app-settings');
    await page.getByRole('radio', { name: 'اردو', exact: true }).check();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await page.goto('/#/inventory/' + lot.id);
    await expect(page.getByRole('banner')).toContainText('بیچ کی تفصیل');
    // Opened again in Urdu: nothing shows until the dictionary is here, so no English flashes first.
    await page.reload();
    await expect(page.getByRole('banner')).toContainText('بیچ کی تفصیل');
    await expect(page.getByRole('banner')).not.toContainText('Batch details');
    // The Urdu words come as one dictionary file (21 Dec: the server-error Urdu joined it), fetched once switched to Urdu.
    expect(new Set(dictionary).size, 'the Urdu dictionary was downloaded once Urdu was chosen').toBeGreaterThanOrEqual(1);
  });

  test('offline without the saved app, a screen says it cannot open and opens after Try again', async ({ page, context }) => {
    await page.request.post('/__test/reset');
    await signIn(page);
    await context.setOffline(true);
    await go(page, '/team');
    // Team and, for an admin, the factory limits below it: two screens, each says it cannot open.
    await expect(page.getByRole('alert').filter({ hasText: 'This screen is not saved on this phone yet, so it cannot open offline.' })).toHaveCount(2);
    await expect(team(page)).toHaveCount(0);
    await context.setOffline(false);
    // Try again loads the screen in place; if the browser kept the failed download, the second press reloads the app.
    const retry = page.getByRole('button', { name: 'Try again', exact: true }).first();
    await retry.click();
    await expect(async () => {
      if (await retry.isVisible()) await retry.click();
      await expect(team(page)).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 15000 });
    await expect(page).toHaveURL(/#\/team$/);
  });
});

test.describe('lazily loaded screens with the production service worker', () => {
  test.use({ serviceWorkers: 'allow', reducedMotion: 'reduce' });
  // As in incoming-qc.spec.ts: Playwright cannot route service-worker fetches in WebKit.
  test.skip(({ browserName }) => browserName === 'webkit', 'Playwright cannot route service-worker fetches in WebKit');

  async function servedByProduction(context: BrowserContext) {
    // The dev server sends no-store for static files, which the worker rightly never caches. Serve the files
    // through the built production handler (npm run build), as Cloudflare would.
    const production = (await import('../dist/server/index.js')).default;
    await context.route(url => !url.pathname.startsWith('/api/') && !url.pathname.startsWith('/__test/'), async route => {
      const response = await production.fetch(new Request(route.request().url()), {});
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) });
    });
  }

  test('screens never opened before still open offline, in the factory app and the scanner', async ({ page, context }) => {
    test.setTimeout(90000);
    await page.request.post('/__test/reset');
    await servedByProduction(context);
    await page.goto('/icon.svg');
    await page.evaluate(() => navigator.serviceWorker.register('/sw.js'));
    await expect.poll(() => page.evaluate(async () => ({ controller: !!navigator.serviceWorker.controller, state: (await navigator.serviceWorker.getRegistration())?.active?.state })), { timeout: 30000 }).toEqual({ controller: true, state: 'activated' });
    await signIn(page);
    // Opened for the first time while offline: the code comes from the worker's cache.
    await context.setOffline(true);
    // Their data needs the network, so each screen shows its own "No connection" message: drawn by its own code.
    await go(page, '/team');
    await expect(page.getByRole('alert').filter({ hasText: 'No connection. Check the network and try again.' }).filter({ has: page.getByRole('button', { name: 'Try again', exact: true }) })).toBeVisible();
    await expect(page.getByText('Factory default limits', { exact: true })).toBeVisible();
    await go(page, '/procurement');
    await expect(procurement(page)).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: 'cannot open offline' })).toHaveCount(0);
    await context.setOffline(false);

    await page.goto('/scan');
    await expect(page.getByRole('button', { name: /Yarn count/ })).toBeVisible();
    await context.setOffline(true);
    await page.getByRole('button', { name: /Yarn count/ }).click();
    await expect(page.locator('.sc-main').getByRole('heading', { level: 1, name: 'Measure yarn count', exact: true })).toBeVisible();
    await expect(page.locator('.spec-scan')).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: 'cannot open offline' })).toHaveCount(0);
    await context.setOffline(false);
  });
});

// 26 Dec: on a phone, Home draws its first screen (greeting, counts, batches, the work waiting) and the cards below it in
// the next frame; parts a phone never shows (the laptop sidebar, Recent activity) and closed sheets' contents are not
// drawn until they can be seen. Nothing a person can see is left out.
test.describe('phone draws what it shows first', () => {
  test.use({ serviceWorkers: 'block' });

  test('phone Home: the first screen comes first, then every card below it', async ({ page }) => {
    await page.request.post('/__test/reset');
    await page.setViewportSize({ width: 390, height: 844 });
    // When the counts first appear, are the cards below them already there?
    await page.addInitScript(() => {
      const seen = new MutationObserver(() => {
        if (!document.querySelector('.hs-stats')) return;
        (window as unknown as { belowAtFirst: boolean }).belowAtFirst = !!document.getElementById('home-mix-title');
        seen.disconnect();
      });
      seen.observe(document, { childList: true, subtree: true });
    });
    await signIn(page);
    for (const name of ['Where the yarn is', 'Last 7 days']) await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    await expect(page.locator('.hf-sales')).toHaveCount(1); // drawn, and hidden on phones while nothing has been invoiced (polish.css)
    expect(await page.evaluate(() => (window as unknown as { belowAtFirst: boolean }).belowAtFirst)).toBe(false);
    await expect(page.locator('.home-recent')).toHaveCount(0);
    await expect(page.locator('.live-sidebar')).toHaveCount(0);
    await page.getByRole('navigation', { name: 'Phone navigation' }).getByRole('button', { name: /^More/ }).click();
    await expect(page.getByRole('navigation', { name: 'More sections' }).getByRole('button', { name: /^Team/ })).toBeVisible();
  });

  test('laptop Home draws everything at once, sidebar and Recent activity included', async ({ page }) => {
    await page.request.post('/__test/reset');
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.addInitScript(() => {
      const seen = new MutationObserver(() => {
        if (!document.querySelector('.hs-stats')) return;
        (window as unknown as { belowAtFirst: boolean }).belowAtFirst = !!document.getElementById('home-mix-title') && !!document.querySelector('.home-recent');
        seen.disconnect();
      });
      seen.observe(document, { childList: true, subtree: true });
    });
    await signIn(page);
    expect(await page.evaluate(() => (window as unknown as { belowAtFirst: boolean }).belowAtFirst)).toBe(true);
    await expect(page.getByRole('heading', { name: 'Recent activity', exact: true })).toBeVisible();
    await expect(page.locator('.live-sidebar')).toBeVisible();
  });

  test('a batch page fills its More actions sheet and History and details when they open', async ({ page }) => {
    await page.request.post('/__test/reset');
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);
    const { lot } = await seededLot(page, 'LOT-1024');
    await go(page, '#/inventory/' + lot.id);
    await expect(page.locator('#live-main[data-page="batch"]')).toContainText('LOT-1024');
    await expect(page.getByRole('button', { name: 'Print batch label' })).toHaveCount(0);
    await page.getByRole('button', { name: 'More actions', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Print batch label' })).toBeVisible();
    await page.getByRole('button', { name: 'Close' }).filter({ visible: true }).click();
    await expect(page.getByRole('heading', { name: 'Inspection notes' })).toHaveCount(0);
    await page.getByText('History and details', { exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Inspection notes' })).toBeVisible();
  });
});
