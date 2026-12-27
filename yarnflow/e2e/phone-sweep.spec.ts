import { expect, test, type Page } from '@playwright/test';
import type { Role } from '../src/inventory-client';
import { ROUTE_ALIASES, pagesFor } from '../src/roles';

// Every screen each seeded person can open, on a 360 x 780 phone, in English and in Urdu. The list of screens is the
// app's own (pagesFor: the role's sections, Stock, chat, notifications, help, profile, settings), plus each section's
// tabs, the old filtered Stock routes and one batch page. On every screen: the page never scrolls sideways, no visible
// text runs off the screen (a filter strip that scrolls sideways hides its last chips) or out of its box, no visible text is
// under 14 px (DESIGN.md: "Nothing under 14 px"; no exceptions needed), the top bar's page title is not cut short, no uncaught or console error, and no request the
// server refuses as signed out or not allowed. The sign-in screen and the More sheet are measured too.
const WIDTH = 360;
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: WIDTH, height: 780 }, isMobile: true, hasTouch: true });
test.setTimeout(240_000);
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });

const PEOPLE: [string, Role][] = [['Anas', 'admin'], ['Pervaiz', 'purchase_manager'], ['Qasim', 'quality_inspector'], ['Saima', 'supervisor'], ['Sana', 'sales_manager'], ['Danish', 'dispatch']];

/** The hashes to open for one role, from the app's own route list. */
async function screensFor(page: Page, role: Role): Promise<string[]> {
  const hashes: string[] = [];
  for (const section of pagesFor(role)) {
    hashes.push(section.id);
    for (const tab of section.tabs?.slice(1) ?? []) hashes.push(`${section.id}/${tab.id}`);
  }
  // The old routes that open Stock (or Home, Procurement) with a filter, for the sections this role has.
  for (const [alias, [target]] of Object.entries(ROUTE_ALIASES)) if (hashes.includes(target)) hashes.push(alias);
  // One batch page: the first seeded batch.
  if (hashes.includes('inventory')) {
    const lots = (await (await page.request.get('/api/workspace')).json()).lots as { id: string }[];
    if (lots[0]) hashes.push(`inventory/${lots[0].id}`);
  }
  return hashes;
}

// Sign in whatever the language: tap the name, type the PIN, wait for the phone bar.
async function signInAs(page: Page, name: string) {
  await page.goto('/');
  await page.locator('ul.tp-people:not(.is-loading) button').filter({ hasText: name }).first().click();
  await page.locator('.tp-pin-input').first().fill('2468');
  await expect(page.locator('nav.live-bottom-nav')).toBeVisible();
}

interface Finding { overflow: number; offScreen: string[]; spills: string[]; small: string[] }
/** Measures the open screen: sideways page scroll, text outside the screen or spilling out of its box, text under 14 px. */
function measure([width, root]: [number, string]): Finding {
  const describe = (element: Element) => {
    const name = element.tagName.toLowerCase() + (element.className && typeof element.className === 'string' ? '.' + element.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
    return name;
  };
  const offScreen = new Set<string>(), spills = new Set<string>(), small = new Set<string>();
  const walker = document.createTreeWalker(document.querySelector(root) ?? document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.trim();
    const parent = node.parentElement;
    if (!text || !parent || !parent.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const range = document.createRange(); range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) continue;
    // Clipped away by an ancestor that hides its overflow (a visually hidden label, a cut-off ellipsis is still inside).
    let clipped = false;
    for (let up: Element | null = parent; up && up !== document.body; up = up.parentElement) {
      const style = getComputedStyle(up);
      if (style.overflowX === 'visible' && style.overflowY === 'visible' && style.clipPath === 'none' && style.clip === 'auto') continue;
      const clip = up.getBoundingClientRect();
      if (style.overflowX === 'hidden' || style.overflowX === 'clip' || style.clip !== 'auto' || style.clipPath !== 'none') {
        if (clip.width < 2 || clip.height < 2 || box.left >= clip.right || box.right <= clip.left) { clipped = true; break; }
      }
    }
    if (clipped) continue;
    const label = `${describe(parent)} "${text.slice(0, 30)}"`;
    // A word wider than its box (a tile, a pill) runs over its neighbours: measured against the nearest block box.
    let block: Element = parent;
    while (block.parentElement && getComputedStyle(block).display.startsWith('inline') && !getComputedStyle(block).display.includes('-')) block = block.parentElement;
    const own = block.getBoundingClientRect();
    // A name cut short on purpose with an ellipsis is not a spill.
    let ellipsis = false;
    for (let up: Element | null = parent; up && !ellipsis; up = up === block ? null : up.parentElement) ellipsis = getComputedStyle(up).textOverflow === 'ellipsis';
    if (!ellipsis && (box.left < own.left - 1 || box.right > own.right + 1)) spills.add(label);
    if (!ellipsis && (box.left < -1 || box.right > width + 1)) offScreen.add(label);
    const size = parseFloat(getComputedStyle(parent).fontSize);
    if (size < 14) small.add(`${label} ${size}px`);
  }
  return { overflow: document.documentElement.scrollWidth - window.innerWidth, offScreen: [...offScreen], spills: [...spills], small: [...small] };
}

for (const language of ['en', 'ur'] as const) {
  for (const [name, role] of PEOPLE) {
    test(`${name} (${role}), ${language === 'en' ? 'English' : 'Urdu'}: every screen fits a 360 px phone with 14 px text`, async ({ page }) => {
      if (language === 'ur') await page.addInitScript(() => { try { localStorage.setItem('yf-language', 'ur'); } catch { /* private mode */ } });
      const errors: string[] = [], refused: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      // Before sign-in the app asks /api/workspace whether this browser still has a session (the cookie is HttpOnly, so
      // only the server knows); a signed-out browser gets 401 there, which the browser logs. After sign-in: no errors.
      page.on('console', message => { if (signedIn && message.type() === 'error') errors.push(message.text()); });
      let signedIn = false;
      page.on('response', response => {
        if (response.url().endsWith('/api/auth/login') && response.ok()) { signedIn = true; return; }
        if (signedIn && response.url().includes('/api/') && [401, 403].includes(response.status())) refused.push(`${response.status()} ${new URL(response.url()).pathname}`);
      });
      const problems: string[] = [];
      // The sign-in screen: the people to pick from.
      await page.goto('/');
      await expect(page.locator('ul.tp-people:not(.is-loading) button').first()).toBeVisible();
      const signInScreen = await page.evaluate(measure, [WIDTH, 'body'] as [number, string]);
      if (signInScreen.overflow > 0) problems.push(`sign-in: page scrolls sideways by ${signInScreen.overflow}px`);
      for (const item of [...signInScreen.offScreen, ...signInScreen.spills]) problems.push(`sign-in: does not fit: ${item}`);
      for (const item of signInScreen.small) problems.push(`sign-in: under 14 px: ${item}`);
      // From the moment the login answers, every request goes with a session: none should be refused.
      await signInAs(page, name);
      for (const hash of await screensFor(page, role)) {
        await page.goto('/#/' + hash);
        await expect(page.locator('#live-main')).toBeVisible();
        await page.waitForLoadState('networkidle');
        await expect(page.locator('#live-main [aria-busy="true"]')).toHaveCount(0);
        const found = await page.evaluate(measure, [WIDTH, 'body'] as [number, string]);
        if (found.overflow > 0) problems.push(`#/${hash}: page scrolls sideways by ${found.overflow}px`);
        for (const item of found.offScreen) problems.push(`#/${hash}: off the screen: ${item}`);
        for (const item of found.spills) problems.push(`#/${hash}: spills out of its box: ${item}`);
        for (const item of found.small) problems.push(`#/${hash}: under 14 px: ${item}`);
        // The page title in the top bar reads in full (it used to be cut: "Batch deta…", "Dispatch r…").
        const title = await page.locator('.live-topbar-title').evaluate(node => ({ text: (node as HTMLElement).innerText, cut: node.scrollWidth - node.clientWidth }));
        if (title.cut > 0) problems.push(`#/${hash}: top bar title "${title.text}" cut short by ${title.cut}px`);
      }
      // The phone's More sheet: every other section as a tile with its name.
      await page.locator('nav.live-bottom-nav > button').last().click();
      await expect(page.locator('.mm-sheet .mm-tile').first()).toBeVisible();
      await page.waitForTimeout(400);
      const more = await page.evaluate(measure, [WIDTH, '.mm-sheet'] as [number, string]);
      for (const item of [...more.offScreen, ...more.spills]) problems.push(`More sheet: does not fit: ${item}`);
      for (const item of more.small) problems.push(`More sheet: under 14 px: ${item}`);
      expect(problems, problems.join('\n')).toEqual([]);
      expect(errors, 'uncaught errors and console errors after sign-in').toEqual([]);
      expect(refused, 'requests refused after sign-in').toEqual([]);
    });
  }
}

// Review 27 Dec 2026: on Home's "Last 7 days" in Urdu the day names جمعرات and جمعہ sat almost touching at 360 px.
// Each day's name is measured as drawn (its glyphs, not its box): names on the same line keep a clear gap, at 14 px.
test('Urdu Home, 360 px: the week chart\'s day names keep apart, at 14 px or more', async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.setItem('yf-language', 'ur'); } catch { /* private mode */ } });
  await signInAs(page, 'Anas');
  // A week with something in it, so the chart is drawn: a finished batch entered today counts as received.
  const products = (await (await page.request.get('/api/workspace')).json()).products as { id: string }[];
  const saved = await page.request.post('/api/erp/stock/finished', { data: { id: crypto.randomUUID(), productId: products[0].id, batch: 'WEEK-1', grams: 25_000, interventionReason: 'Test week chart' }, headers: { Origin: new URL(page.url()).origin } });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  await page.reload();
  const days = page.locator('.hf-week:not([data-zero]) .hf-col-day');
  await expect(days).toHaveCount(7);
  await page.locator('.hf-week').screenshot({ path: test.info().outputPath('week-ur-360.png') });
  const drawn = await days.evaluateAll(nodes => nodes.map(node => {
    const range = document.createRange(); range.selectNodeContents(node);
    return { rects: [...range.getClientRects()].filter(r => r.width > 0).map(r => r.toJSON() as DOMRect), size: parseFloat(getComputedStyle(node).fontSize), text: node.textContent };
  }));
  const rects = drawn.flatMap((day, i) => day.rects.map(rect => ({ ...rect, i, text: day.text })));
  for (const day of drawn) expect(day.size, day.text ?? '').toBeGreaterThanOrEqual(14);
  let closest = Infinity;
  for (const a of rects) for (const b of rects) {
    if (a.i >= b.i || Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) <= 2) continue; // other days, on the same line
    closest = Math.min(closest, Math.max(a.left, b.left) - Math.min(a.right, b.right));
  }
  expect(closest, 'the smallest gap between two day names on one line, in px').toBeGreaterThanOrEqual(12);
});
