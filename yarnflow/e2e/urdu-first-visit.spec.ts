import { test, expect } from '@playwright/test';

// A phone left in Urdu, first visit (nothing saved, no service worker), on a slow link and a slow CPU: the page is
// never blank for more than a moment while the app and its Urdu dictionary download (vite-urdu-start.ts, the loading
// state in index.html and src/shared/i18n.tsx), no English sign-in shows first, and the sign-in comes up in Urdu.
test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
test.skip(({ browserName }) => browserName !== 'chromium', 'throttling uses the Chrome DevTools protocol');

test('an Urdu first visit under throttling never shows a blank page for long and reaches the Urdu sign-in', async ({ page, context }) => {
  test.setTimeout(60000);
  await page.request.post('/__test/reset');
  await context.addInitScript(() => {
    localStorage.setItem('yf-language', 'ur');
    // Every 20 ms from the start of the page, and on every change: is the body blank (no text), did the English
    // sign-in show, and when did the app's own code first replace the page's loading state.
    const watch = { longestBlank: 0, blankSince: -1, englishSeen: false, samples: 0, appRanAt: -1 };
    (window as unknown as { __watch: typeof watch }).__watch = watch;
    const sample = () => {
      if (!document.body) return;
      watch.samples++;
      const text = document.body.innerText.trim(), now = performance.now();
      if (!text) { if (watch.blankSince < 0) watch.blankSince = now; watch.longestBlank = Math.max(watch.longestBlank, now - watch.blankSince); }
      else watch.blankSince = -1;
      if (/Who are you\?|Tap your name/.test(text)) watch.englishSeen = true;
    };
    setInterval(sample, 20);
    new MutationObserver(records => {
      if (watch.appRanAt < 0 && records.some(record => [...record.removedNodes].some(node => node instanceof Element && node.classList.contains('tp-boot')))) watch.appRanAt = performance.now();
      sample();
    }).observe(document, { childList: true, subtree: true });
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

  await page.goto('/', { waitUntil: 'commit' });
  await expect(page.getByRole('heading', { level: 1, name: 'آپ کون ہیں؟', exact: true })).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole('button', { name: /^Anas\b/ })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ur');

  const watch = await page.evaluate(() => (window as unknown as { __watch: { longestBlank: number; englishSeen: boolean; samples: number; appRanAt: number } }).__watch);
  expect(watch.samples, 'the page was watched while it loaded').toBeGreaterThan(10);
  expect(watch.longestBlank, 'the body is never blank for more than a moment').toBeLessThan(250);
  expect(watch.englishSeen, 'no English sign-in shows first').toBe(false);
  // What showed first was the page's own loading state (drawn before the app's code runs), which the app replaced.
  // (When it paints depends on the style sheets; e2e serves them uncompressed, so scripts/slow-phone-timings.mjs
  // measures first paint the way Cloudflare serves the page.)
  expect(watch.appRanAt, 'the page\'s loading state was there until the app replaced it').toBeGreaterThan(0);
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
});
