import { expect, test, type Page } from '@playwright/test';
import type { Role } from '../src/inventory-client';
import { pagesFor } from '../src/roles';
import { apiPost, origin, seededLot } from './helpers';
import { seedInspections } from './qc-seed';

// Every screen each seeded person can open, on a 1366 x 768 laptop (the size most owners, managers and the jury use),
// in English and Urdu, with real work in the lists: inspections and an escalated rejection, purchasing, two invoices,
// two dispatches and a stock question. The list of screens is the app's own (pagesFor), plus each section's tabs and one
// batch page. On every screen: the page never scrolls sideways, no visible text is under 14 px, the top bar's title reads
// in full, no uncaught or console error after sign-in, and no line of the page's own text runs wider than about 80
// characters (DESIGN.md asks for 70; a desktop row of short facts can run longer, a sentence should not; 42 ems of its own font).
const WIDTH = 1366, HEIGHT = 768;
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: WIDTH, height: HEIGHT } });
test.setTimeout(300_000);

const PEOPLE: [string, Role][] = [['Anas', 'admin'], ['Pervaiz', 'purchase_manager'], ['Qasim', 'quality_inspector'], ['Saima', 'supervisor'], ['Sana', 'sales_manager'], ['Danish', 'dispatch']];
const staff = { headers: { Origin: origin } };
const login = async (page: Page, name: string) => expect((await page.request.post('/api/auth/login', { data: { name, pin: '2468' }, ...staff })).ok()).toBeTruthy();

async function seed(page: Page) {
  await page.request.post('/__test/reset');
  await seedInspections(page.request, origin);
  await login(page, 'Sana');
  expect((await page.request.post('/api/buyer/register', { data: { company: 'Alpha Knits', contactName: 'Ali Raza', email: 'alpha@example.com', phone: '+923001234567', city: 'Lahore', password: 'Str0ng-pass-1234' }, ...staff })).ok()).toBeTruthy();
  const buyer = ((await (await page.request.get('/api/erp/sales/buyers/summary')).json()).buyers as { id: string; version: number }[])[0];
  await apiPost(page, '/erp/sales/buyers/review', { id: buyer.id, status: 'active', version: buyer.version });
  const { lot } = await seededLot(page, 'LOT-1024');
  const issue = (quantity: number) => apiPost<{ invoice: { id: string }; order: { id: string } }>(page, '/erp/sales/invoices/generate', {
    id: crypto.randomUUID(), buyerId: buyer.id, productId: lot.product_id, quantity, unit: 'kg', rateMinor: 120000, currency: 'PKR', paymentTerms: 'Net 30 days', creditDays: 30,
  });
  const first = await issue(20), second = await issue(50);
  await apiPost(page, '/erp/sales/payments', { id: crypto.randomUUID(), invoiceId: first.invoice.id, amountMinor: 100000, receivedAt: Date.now(), note: '' });
  await apiPost(page, '/erp/stock/queries', { id: crypto.randomUUID(), productId: lot.product_id, quantityMilli: 200000, question: 'Can we ship 200 kg of combed cotton by 10 January for Alpha Knits?' });
  await login(page, 'Danish');
  for (const [orderId, kg] of [[first.order.id, 20], [second.order.id, 12.5]] as const)
    await apiPost(page, '/erp/dispatch', { id: crypto.randomUUID(), orderId, lotId: lot.id, quantityMilli: kg * 1000, grams: kg * 1000 });
  await page.request.post('/api/auth/logout', staff);
}

async function signInAs(page: Page, name: string) {
  await page.goto('/');
  await page.locator('ul.tp-people:not(.is-loading) button').filter({ hasText: name }).first().click();
  await page.locator('.tp-pin-input').first().fill('2468');
  await expect(page.locator('.live-sidebar')).toBeVisible();
}

interface Finding { overflow: number; small: string[]; long: string[]; title: { text: string; cut: number } }
/** Measures the open screen: sideways scroll, text under 14 px, lines of text wider than `maxEm` ems, the top bar title. */
function measure(maxEm: number): Finding {
  const small = new Set<string>(), long = new Set<string>();
  const name = (element: Element) => element.tagName.toLowerCase() + (typeof element.className === 'string' && element.className ? '.' + element.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
  const main = document.querySelector('#live-main') ?? document.body;
  const walker = document.createTreeWalker(document.querySelector('.live-app') ?? document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.trim();
    const parent = node.parentElement;
    if (!text || !parent || !parent.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    if (parent.closest('.ui-sr-only, [aria-hidden="true"]')) continue;
    const range = document.createRange(); range.selectNodeContents(node);
    const rects = [...range.getClientRects()].filter(rect => rect.width >= 1 && rect.height >= 1);
    if (!rects.length) continue;
    const style = getComputedStyle(parent), size = parseFloat(style.fontSize);
    const label = `${name(parent)} "${text.slice(0, 40)}"`;
    if (size < 14) small.add(`${label} ${size}px`);
    // The page's own sentences (not form fields): the widest line of this text, in ems of its own font size.
    if (main.contains(parent) && !parent.closest('input, textarea, select, pre, code')) {
      const widest = Math.max(...rects.map(rect => rect.width));
      if (widest / size > maxEm) long.add(`${label} ${Math.round(widest / size)}em`);
    }
  }
  const title = document.querySelector<HTMLElement>('.live-topbar-title');
  return {
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    small: [...small], long: [...long],
    title: { text: title?.innerText ?? '', cut: title ? title.scrollWidth - title.clientWidth : 0 },
  };
}

for (const language of ['en', 'ur'] as const) {
  for (const [person, role] of PEOPLE) {
    test(`${person} (${role}), ${language === 'en' ? 'English' : 'Urdu'}: every screen reads well on a 1366 x 768 laptop`, async ({ page }) => {
      if (language === 'ur') await page.addInitScript(() => { try { localStorage.setItem('yf-language', 'ur'); } catch { /* private mode */ } });
      await seed(page);
      const errors: string[] = [];
      let signedIn = false;
      page.on('pageerror', error => errors.push(`${page.url()}: ${error.message}`));
      page.on('console', message => { if (signedIn && message.type() === 'error') errors.push(`${page.url()}: ${message.text()}`); });
      page.on('response', response => { if (response.url().endsWith('/api/auth/login') && response.ok()) signedIn = true; });
      await signInAs(page, person);
      const hashes: string[] = [];
      for (const section of pagesFor(role)) {
        hashes.push(section.id);
        for (const tab of section.tabs?.slice(1) ?? []) hashes.push(`${section.id}/${tab.id}`);
      }
      const lots = (await (await page.request.get('/api/workspace')).json()).lots as { id: string }[];
      hashes.push(`inventory/${lots[0].id}`);
      const problems: string[] = [];
      for (const hash of hashes) {
        await page.goto('/#/' + hash);
        await expect(page.locator('#live-main')).toBeVisible();
        await page.waitForLoadState('networkidle');
        await expect(page.locator('#live-main [aria-busy="true"]')).toHaveCount(0);
        // Lazy screens and their data show skeleton cards first; measure what the person ends up looking at.
        await expect(page.locator('#live-main :is(.ui-skeleton-cards, .yf-audit-skeleton, .att-skel-list)').filter({ visible: true })).toHaveCount(0, { timeout: 15_000 });
        await page.waitForLoadState('networkidle');
        await expect(page.locator('#live-main'), `#/${hash} is still on screen once its data loaded`).toBeVisible();
        const found = await page.evaluate(measure, Number(process.env.MAX_EM || 42));
        if (found.overflow > 0) problems.push(`#/${hash}: page scrolls sideways by ${found.overflow}px`);
        for (const item of found.small) problems.push(`#/${hash}: under 14 px: ${item}`);
        for (const item of found.long) problems.push(`#/${hash}: line too long: ${item}`);
        if (found.title.cut > 0) problems.push(`#/${hash}: top bar title "${found.title.text}" cut short by ${found.title.cut}px`);
        // Sidebar (21 Dec): every item 48 px tall (DESIGN.md) on this short screen, and the current page's item in view.
        const rail = await page.evaluate(() => {
          const nav = document.querySelector('.live-sidebar nav')!, box = nav.getBoundingClientRect(), active = nav.querySelector('button.active');
          const short = [...nav.querySelectorAll('button')].filter(button => button.getBoundingClientRect().height < 48).map(button => button.textContent?.trim());
          const item = active?.getBoundingClientRect();
          return { short, hidden: !!item && (item.top < box.top - 0.5 || item.bottom > box.bottom + 0.5) ? active!.textContent?.trim() : '' };
        });
        for (const item of rail.short) problems.push(`#/${hash}: sidebar item "${item}" under 48 px`);
        if (rail.hidden) problems.push(`#/${hash}: the current page's sidebar item "${rail.hidden}" is out of view`);
      }
      expect(problems, problems.join('\n')).toEqual([]);
      expect(errors, 'uncaught errors and console errors after sign-in').toEqual([]);
    });
  }
}
