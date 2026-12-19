import { expect, test, type Page } from '@playwright/test';
import type { Role } from '../src/inventory-client';
import { pagesFor } from '../src/roles';

// The top and bottom bars on a phone and a computer, English and Urdu.
// Bottom bar: every tab name is 14px or larger and reads in full (also in bold, as the current tab shows it) at 360px and
// 390px for every role, each tab keeps a 44px target, and the dock stays on the screen (a long name used to push More off it).
// Top bar: solid, so the page never shows through it; a hairline appears only once the page scrolls under it, and the bar
// keeps its height when it does. On a phone the page title in the top bar reads in full at 360px and 390px on every page.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });

const urdu = (page: Page) => page.addInitScript(() => { try { localStorage.setItem('yf-language', 'ur'); } catch { /* private mode */ } });
async function signInAs(page: Page, name: string) {
  await page.goto('/');
  await page.locator('ul.tp-people:not(.is-loading) button').filter({ hasText: name }).first().click();
  await page.locator('.tp-pin-input').first().fill('2468');
  await expect(page.locator('.live-topbar')).toBeVisible();
}

/** Every tab of the bottom bar, measured as drawn, and again with every name in bold. */
const readDock = (page: Page) => page.evaluate(() => {
  const nav = document.querySelector('nav.live-bottom-nav')!;
  const navBox = nav.getBoundingClientRect();
  const measure = () => [...nav.querySelectorAll<HTMLElement>(':scope > button')].map(button => {
    const label = button.querySelector<HTMLElement>('.yf-dock-label')!;
    const range = document.createRange(); range.selectNodeContents(label);
    const text = range.getBoundingClientRect(), box = label.getBoundingClientRect(), tap = button.getBoundingClientRect();
    return {
      name: label.textContent, size: parseFloat(getComputedStyle(label).fontSize),
      overflow: label.scrollWidth - label.clientWidth, textInBox: text.left >= box.left - 0.5 && text.right <= box.right + 0.5,
      width: tap.width, height: tap.height, inDock: tap.left >= navBox.left - 0.5 && tap.right <= navBox.right + 0.5,
    };
  });
  const drawn = measure();
  nav.querySelectorAll<HTMLElement>('.yf-dock-label').forEach(label => { label.style.fontWeight = '700'; });
  const bold = measure();
  nav.querySelectorAll<HTMLElement>('.yf-dock-label').forEach(label => { label.style.fontWeight = ''; });
  return { drawn, bold, dockLeft: navBox.left, dockRight: navBox.right, screen: document.documentElement.clientWidth };
});

// A phone, so the page has an overlay scrollbar as on a real handset (a desktop scrollbar would take 15px off a 360px screen).
test.describe('phone bottom bar', () => { test.use({ isMobile: true, hasTouch: true });
for (const lang of ['en', 'ur'] as const) {
  test(`bottom bar names are 14px and fit at 360px and 390px for every role (${lang})`, async ({ page }) => {
    test.setTimeout(120_000);
    if (lang === 'ur') await urdu(page);
    for (const name of ['Anas', 'Pervaiz', 'Qasim', 'Saima', 'Sana', 'Danish']) {
      await page.setViewportSize({ width: 390, height: 844 });
      await signInAs(page, name);
      for (const width of [360, 390]) {
        await page.setViewportSize({ width, height: 800 });
        await expect(page.locator('nav.live-bottom-nav')).toBeVisible();
        const dock = await readDock(page);
        expect(dock.dockLeft, `${name} ${width}px: dock starts on the screen`).toBeGreaterThanOrEqual(0);
        expect(dock.dockRight, `${name} ${width}px: dock ends on the screen`).toBeLessThanOrEqual(dock.screen);
        expect(dock.drawn).toHaveLength(4);
        for (const tab of [...dock.drawn, ...dock.bold]) {
          const where = `${name} ${width}px "${tab.name}"`;
          expect(tab.size, `${where}: font size`).toBeGreaterThanOrEqual(14);
          expect(tab.overflow, `${where}: name cut`).toBeLessThanOrEqual(0);
          expect(tab.textInBox, `${where}: name drawn inside its box`).toBe(true);
          expect(tab.width, `${where}: tap width`).toBeGreaterThanOrEqual(44);
          expect(tab.height, `${where}: tap height`).toBeGreaterThanOrEqual(44);
          expect(tab.inDock, `${where}: inside the dock`).toBe(true);
        }
      }
      await page.context().clearCookies();
    }
  });
}
});

/** The top bar's background alpha, whether it carries the scrolled hairline, and its height. */
const readTop = (page: Page, selector: string) => page.evaluate(selector => {
  const bar = document.querySelector<HTMLElement>(selector)!;
  const style = getComputedStyle(bar);
  const colour = style.backgroundColor;
  const alpha = colour === 'transparent' ? 0 : Number(colour.match(/\/\s*([\d.]+)\s*\)$/)?.[1] ?? colour.match(/rgba\([^)]*,\s*([\d.]+)\)$/)?.[1] ?? 1);
  return { alpha, shadow: style.boxShadow, scrolled: bar.hasAttribute('data-scrolled'), height: bar.getBoundingClientRect().height };
}, selector);

/** Scroll the page by `y`; a short page gets room to scroll first, since the bar only cares that the page moved. */
async function scrollBy(page: Page, y: number) {
  await page.evaluate(y => {
    const room = document.documentElement.scrollHeight - innerHeight;
    if (room < y + 10) { const spacer = document.createElement('div'); spacer.style.height = `${y + 400}px`; spacer.dataset.testSpacer = ''; document.body.append(spacer); }
    scrollTo(0, y);
  }, y);
}

async function expectCleanTopBar(page: Page, selector: string, where: string) {
  await page.evaluate(() => scrollTo(0, 0));
  await expect.poll(async () => (await readTop(page, selector)).scrolled, { message: `${where}: no hairline at the top` }).toBe(false);
  const top = await readTop(page, selector);
  expect(top.alpha, `${where}: solid at the top`).toBe(1);
  expect(top.shadow, `${where}: no shade at the top`).toBe('none');
  await scrollBy(page, 300);
  await expect.poll(async () => (await readTop(page, selector)).scrolled, { message: `${where}: hairline once scrolled` }).toBe(true);
  const under = await readTop(page, selector);
  expect(under.alpha, `${where}: solid while the page is under it`).toBe(1);
  expect(under.shadow, `${where}: hairline once scrolled`).not.toBe('none');
  expect(under.height, `${where}: same height`).toBeCloseTo(top.height, 1);
  await page.evaluate(() => { document.querySelectorAll('[data-test-spacer]').forEach(node => node.remove()); scrollTo(0, 0); });
  await expect.poll(async () => (await readTop(page, selector)).scrolled, { message: `${where}: hairline goes when back at the top` }).toBe(false);
}

for (const lang of ['en', 'ur'] as const) for (const size of [{ width: 390, height: 844, kind: 'phone' }, { width: 1280, height: 800, kind: 'desktop' }]) {
  test(`top bar is solid and draws its hairline only when scrolled (${size.kind}, ${lang})`, async ({ page }) => {
    if (lang === 'ur') await urdu(page);
    await page.setViewportSize({ width: size.width, height: size.height });
    await signInAs(page, 'Anas');
    for (const hash of ['#/dashboard', '#/inventory', '#/approvals', '#/notifications']) {
      await page.evaluate(hash => { location.hash = hash; }, hash);
      await expect(page.locator('#live-main')).toBeVisible();
      await expectCleanTopBar(page, '.live-topbar', `${size.kind} ${lang} ${hash}`);
    }
    const lots = (await (await page.request.get('/api/workspace')).json()).lots as { id: string }[];
    await page.evaluate(id => { location.hash = '#/inventory/' + id; }, lots[0].id);
    await expect(page.locator('.live-content[data-page="batch"]')).toBeVisible();
    await expectCleanTopBar(page, '.live-topbar', `${size.kind} ${lang} batch`);
    await page.goto('/scan');
    await expect(page.locator('.sc-top')).toBeVisible();
    await expectCleanTopBar(page, '.sc-top', `${size.kind} ${lang} scan`);
  });
}

/** The phone top bar's page title: cut short or not, and whether its text runs under the avatar, Back, search or bell. */
const readTitle = (page: Page) => page.evaluate(() => {
  const title = document.querySelector<HTMLElement>('.live-topbar-title')!;
  const range = document.createRange(); range.selectNodeContents(title);
  const text = range.getBoundingClientRect();
  const touching = [...document.querySelectorAll<HTMLElement>('.live-topbar button, .live-topbar a')]
    .filter(button => button.checkVisibility())
    .map(button => ({ name: button.getAttribute('aria-label') || button.className, box: button.getBoundingClientRect() }))
    .filter(({ box }) => box.width > 0 && text.left < box.right - 0.5 && text.right > box.left + 0.5 && text.top < box.bottom && text.bottom > box.top)
    .map(({ name }) => name);
  return {
    name: title.innerText, cut: title.scrollWidth - title.clientWidth, size: parseFloat(getComputedStyle(title).fontSize),
    onScreen: text.left >= 0 && text.right <= document.documentElement.clientWidth, touching,
    heading: document.querySelector('#live-main .live-page-heading h1')?.textContent ?? '',
  };
});

// Every page each seeded person can open (the app's own list, pagesFor), a batch page and the stock entry form: the page
// title in the phone top bar reads in full at 360px and 390px, English and Urdu (it used to read "Batch deta…").
test.describe('phone top bar title', () => { test.use({ isMobile: true, hasTouch: true });
const PEOPLE: [string, Role][] = [['Anas', 'admin'], ['Pervaiz', 'purchase_manager'], ['Qasim', 'quality_inspector'], ['Saima', 'supervisor'], ['Sana', 'sales_manager'], ['Danish', 'dispatch']];
for (const lang of ['en', 'ur'] as const) {
  test(`page titles read in full in the top bar at 360px and 390px for every page (${lang})`, async ({ page }) => {
    test.setTimeout(240_000);
    if (lang === 'ur') await urdu(page);
    const problems: string[] = [];
    const check = async (where: string, full: string) => {
      for (const width of [360, 390]) {
        await page.setViewportSize({ width, height: 800 });
        const title = await readTitle(page);
        const at = `${where} ${width}px "${title.name}"`;
        if (title.cut > 0) problems.push(`${at}: cut short by ${title.cut}px`);
        if (!title.onScreen) problems.push(`${at}: runs off the screen`);
        if (title.touching.length) problems.push(`${at}: runs under ${title.touching.join(', ')}`);
        if (title.size < 14) problems.push(`${at}: ${title.size}px`);
        if (title.heading.trim() !== full) problems.push(`${at}: page heading reads "${title.heading}", not "${full}"`);
      }
    };
    for (const [name, role] of PEOPLE) {
      await page.setViewportSize({ width: 390, height: 844 });
      await signInAs(page, name);
      for (const section of pagesFor(role)) {
        await page.evaluate(hash => { location.hash = hash; }, `#/${section.id}`);
        await expect(page.locator(`#live-main[data-page="${section.id}"]`)).toBeVisible();
        await check(`${name} #/${section.id}`, lang === 'ur' ? section.ur : section.en);
      }
      if (pagesFor(role).some(section => section.id === 'inventory')) {
        const lots = (await (await page.request.get('/api/workspace')).json()).lots as { id: string }[];
        await page.evaluate(id => { location.hash = '#/inventory/' + id; }, lots[0].id);
        await expect(page.locator('#live-main[data-page="batch"]')).toBeVisible();
        await check(`${name} batch page`, lang === 'ur' ? 'بیچ کی تفصیل' : 'Batch details');
      }
      if (role === 'admin') {
        await page.evaluate(() => { location.hash = '#/inventory'; });
        await page.locator('.ws-add').first().click();
        await expect(page.locator('#live-main[data-page="form"]')).toBeVisible();
        await check(`${name} stock entry`, lang === 'ur' ? 'اسٹاک کا اندراج' : 'Stock entry');
      }
      await page.context().clearCookies();
    }
    expect(problems, problems.join('\n')).toEqual([]);
  });
}
});
