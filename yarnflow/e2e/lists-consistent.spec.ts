import { expect, test, type Page } from '@playwright/test';
import { apiPost, origin, seededLot } from './helpers';
import { seedInspections } from './qc-seed';

// Every list-and-record screen (SplitView) behaves and looks the same, on a 360 px and a 390 px phone and on a desktop,
// in English and Urdu: the filter buttons wrap so every list shows, Refresh sits under the list, a row is the title,
// one line of detail, the figure at the end and the status under them, reference codes never break at a hyphen, a row
// opens from the keyboard and focus moves to the record's heading (and back to the row on Back), icon-only buttons
// are named in the reader's language and status words meet WCAG AA contrast.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.setTimeout(240_000);

const staff = { headers: { Origin: origin } };
const login = async (page: Page, name: string) => expect((await page.request.post('/api/auth/login', { data: { name, pin: '2468' }, ...staff })).ok()).toBeTruthy();

// Inspections (with photos that cannot load), purchasing, two invoices, two dispatches and a stock question.
async function seed(page: Page) {
  await page.request.post('/__test/reset');
  const qc = await seedInspections(page.request, origin);
  await login(page, 'Sana');
  expect((await page.request.post('/api/buyer/register', { data: { company: 'Alpha Knits', contactName: 'Ali Raza', email: 'alpha@example.com', phone: '+923001234567', city: 'Lahore', password: 'Str0ng-pass-1234' }, ...staff })).ok()).toBeTruthy();
  const buyer = ((await (await page.request.get('/api/erp/sales/buyers/summary')).json()).buyers as { id: string; version: number }[])[0];
  await apiPost(page, '/erp/sales/buyers/review', { id: buyer.id, status: 'active', version: buyer.version });
  const { lot } = await seededLot(page, 'LOT-1024');
  const issue = (quantity: number) => apiPost<{ invoice: { id: string; total_minor: number }; order: { id: string } }>(page, '/erp/sales/invoices/generate', {
    id: crypto.randomUUID(), buyerId: buyer.id, productId: lot.product_id, quantity, unit: 'kg', rateMinor: 120000, currency: 'PKR', paymentTerms: 'Net 30 days', creditDays: 30,
  });
  const first = await issue(20), second = await issue(50);
  await apiPost(page, '/erp/sales/payments', { id: crypto.randomUUID(), invoiceId: first.invoice.id, amountMinor: 100000, receivedAt: Date.now(), note: '' });
  await apiPost(page, '/erp/stock/queries', { id: crypto.randomUUID(), productId: lot.product_id, quantityMilli: 200000, question: 'Can we ship 200 kg of combed cotton by 10 January for Alpha Knits?' });
  await login(page, 'Danish');
  for (const [orderId, kg] of [[first.order.id, 20], [second.order.id, 12.5]] as const)
    await apiPost(page, '/erp/dispatch', { id: crypto.randomUUID(), orderId, lotId: lot.id, quantityMilli: kg * 1000, grams: kg * 1000 });
  await page.request.post('/api/auth/logout', staff);
  return qc;
}

async function signInAs(page: Page, name: string) {
  await page.goto('/');
  await page.locator('ul.tp-people:not(.is-loading) button').filter({ hasText: name }).first().click();
  await page.locator('.tp-pin-input').first().fill('2468');
  await expect(page.locator('.live-topbar')).toBeVisible();
}
const signOut = (page: Page) => page.request.post('/api/auth/logout', staff);

// The screens, who works them and what a row there must show.
const screens = [
  { name: 'invoices', who: 'Sana', hash: 'invoices', rows: 2 },
  { name: 'dispatches', who: 'Danish', hash: 'dispatches', rows: 2 },
  { name: 'review', who: 'Saima', hash: 'reviews', rows: 1 },
  { name: 'requests', who: 'Saima', hash: 'requests', rows: 1 },
  { name: 'inspections', who: 'Qasim', hash: 'lots', rows: 2 },
  { name: 'buying', who: 'Pervaiz', hash: 'procurement/buying', rows: 0 },
] as const;

/** What the list page of a split view looks like, measured in the browser. */
function listFacts(page: Page) {
  return page.evaluate(() => {
    const main = document.querySelector('#live-main')!;
    const box = (element: Element) => element.getBoundingClientRect();
    const tabs = [...main.querySelectorAll('.split-tabs button')];
    const strip = main.querySelector('.split-tabs');
    const rows = [...main.querySelectorAll('.split-list .split-row')];
    const refresh = [...main.querySelectorAll('button')].filter(button => button.getBoundingClientRect().height > 0 && /^(Refresh|تازہ کریں)$/.test(button.textContent!.trim()));
    const pane = main.querySelector('.split-list-pane');
    const last = main.querySelector('.split-list, .split-empty');
    return {
      sideways: document.documentElement.scrollWidth - window.innerWidth,
      stripWraps: strip ? getComputedStyle(strip).flexWrap === 'wrap' && getComputedStyle(strip).overflowX !== 'auto' : true,
      tabsInside: tabs.every(tab => box(tab).left >= 0 && box(tab).right <= window.innerWidth && box(tab).height >= 44),
      rows: rows.map(row => {
        const text = row.querySelector('.split-row-text'), figure = row.querySelector('.split-row-figure'), status = row.querySelector('.split-row-status');
        return {
          title: !!text?.querySelector('strong')?.textContent?.trim(), detail: !!text?.querySelector('small'),
          // The figure sits at the row's end (right in English, left in Urdu), the status under the text.
          figureAtEnd: !figure || (document.dir === 'rtl' ? box(figure).left - box(row).left < 40 : box(row).right - box(figure).right < 40),
          statusUnder: !status || box(status).top >= box(text!).bottom - 1,
          marked: row.getAttribute('aria-current') === 'true',
          height: box(row).height,
        };
      }),
      refresh: refresh.length,
      refreshUnderList: refresh.length === 1 && !!last && box(refresh[0]).top >= box(last).bottom - 1,
      refreshCentred: refresh.length === 1 && !!pane && Math.abs((box(refresh[0]).left + box(refresh[0]).right) / 2 - (box(pane).left + box(pane).right) / 2) < 8,
      // Every reference code is on one line.
      brokenCodes: [...main.querySelectorAll('.split-code')].filter(code => code.getClientRects().length > 1).map(code => code.textContent),
      empty: (() => { const e = main.querySelector('.split-empty'); return e ? { text: !!e.querySelector('p')?.textContent?.trim(), button: !!e.querySelector('button') } : null; })(),
    };
  });
}

/** Buttons with no words of their own must carry a name, in the reader's language. */
function unnamedIconButtons(page: Page, urdu: boolean) {
  return page.evaluate(urdu => [...document.querySelectorAll('#live-main button, .live-topbar button')].filter(button => {
    if (button.getBoundingClientRect().height === 0 || button.textContent!.trim()) return false;
    const name = button.getAttribute('aria-label') || [...(button.getAttribute('aria-labelledby') ?? '').split(' ')].map(id => document.getElementById(id)?.textContent ?? '').join(' ').trim() || button.getAttribute('title') || '';
    return !name || (urdu && !/[\u0600-\u06FF]/.test(name));
  }).map(button => button.outerHTML.slice(0, 120)), urdu);
}

/** Status words: contrast of the text on its chip, WCAG AA (4.5:1) for 14 px text. */
function statusContrast(page: Page) {
  return page.evaluate(() => {
    const parse = (value: string): number[] | null => {
      const rgb = value.match(/rgba?\(([^)]+)\)/);
      if (rgb) { const p = rgb[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0] / 255, p[1] / 255, p[2] / 255, p[3] ?? 1]; }
      const srgb = value.match(/color\(srgb ([^)]+)\)/);
      if (srgb) { const p = srgb[1].split(/[ /]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p[3] ?? 1]; }
      return null;
    };
    const lum = ([r, g, b]: number[]) => { const f = (c: number) => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const background = (element: Element | null): number[] => {
      for (let node = element; node; node = node.parentElement) { const c = parse(getComputedStyle(node).backgroundColor); if (c && c[3] > 0.5) return c; }
      return [1, 1, 1, 1];
    };
    return [...document.querySelectorAll('#live-main .ui-status')].filter(chip => chip.getBoundingClientRect().height > 0).map(chip => {
      const fg = parse(getComputedStyle(chip).color)!, bg = background(chip);
      const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
      return { word: chip.textContent, ratio: Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100 };
    });
  });
}

for (const lang of ['en', 'ur'] as const) {
  test(`phone ${lang}: every split view screen shares filters, Refresh, rows, codes, keyboard and focus`, async ({ page }) => {
    const qc = await seed(page);
    if (lang === 'ur') await page.addInitScript(() => { try { localStorage.setItem('yf-language', 'ur'); } catch { /* private mode */ } });
    for (const width of [360, 390]) {
      await page.setViewportSize({ width, height: width === 360 ? 780 : 844 });
      let who = '';
      for (const screen of screens) {
        if (screen.who !== who) { if (who) await signOut(page); await signInAs(page, screen.who); who = screen.who; }
        await page.goto('/#/' + screen.hash);
        await expect(page.locator('.yf-split')).toBeVisible();
        if (screen.rows) await expect(page.locator('.split-list .split-row')).toHaveCount(screen.rows);
        const facts = await listFacts(page);
        const where = `${screen.name} ${width}px ${lang}`;
        expect(facts.sideways, where).toBeLessThanOrEqual(0);
        expect(facts.stripWraps, where).toBe(true);
        expect(facts.tabsInside, where).toBe(true);
        expect(facts.refresh, where).toBe(1);
        expect(facts.refreshUnderList, where).toBe(true);
        expect(facts.refreshCentred, where).toBe(true);
        expect(facts.brokenCodes, where).toEqual([]);
        for (const row of facts.rows) {
          expect(row, where).toMatchObject({ title: true, detail: true, figureAtEnd: true, statusUnder: true, marked: false });
          expect(row.height, where).toBeGreaterThanOrEqual(48);
        }
        if (!screen.rows) { expect(facts.empty, where).toEqual({ text: true, button: expect.any(Boolean) }); continue; }
        expect(await unnamedIconButtons(page, lang === 'ur'), where).toEqual([]);
        for (const chip of await statusContrast(page)) expect(chip.ratio, `${where}: ${chip.word}`).toBeGreaterThanOrEqual(4.5);

        // Keyboard: the first row opens with Enter, focus lands on the record's heading; Back returns it to the row.
        const row = page.locator('.split-list .split-row').first();
        const id = await row.getAttribute('data-split-id');
        await row.focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('.split-record').first()).toBeVisible();
        await expect(page.locator('.split-detail :is(h2, h3)').first()).toBeFocused();
        expect((await listFacts(page)).sideways, where).toBeLessThanOrEqual(0);
        expect(await page.evaluate(() => [...document.querySelectorAll('#live-main .split-code')].filter(code => code.getClientRects().length > 1).length), where).toBe(0);
        expect(await unnamedIconButtons(page, lang === 'ur'), where).toEqual([]);
        for (const chip of await statusContrast(page)) expect(chip.ratio, `${where} record: ${chip.word}`).toBeGreaterThanOrEqual(4.5);
        await page.locator('.split-back').focus();
        await page.keyboard.press('Enter');
        await expect(page.locator(`.split-row[data-split-id="${id}"]`)).toBeFocused();
      }
      await signOut(page);
    }

    // A photo that cannot load says so, in the reader's language, instead of showing a grey square.
    await page.setViewportSize({ width: 390, height: 844 });
    await signInAs(page, 'Saima');
    await page.goto(`/#/reviews/${qc.inspections['RCV-2041']}`);
    const failed = page.locator('.split-photo-failed').first();
    await expect(failed).toBeVisible();
    await expect(failed).toContainText(lang === 'ur' ? 'تصویر لوڈ نہیں ہوئی' : 'Photo did not load');
    expect(await failed.getAttribute('aria-label')).toContain(lang === 'ur' ? 'تصویر لوڈ نہیں ہوئی' : 'Photo did not load');
  });
}

test('desktop: the same filters, Refresh and rows; the open record\'s row is marked; a decision keeps the record open', async ({ page }) => {
  const qc = await seed(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await signInAs(page, 'Saima');
  for (const hash of ['reviews', 'requests']) {
    await page.goto('/#/' + hash);
    await expect(page.locator('.split-list .split-row').first()).toBeVisible();
    const facts = await listFacts(page);
    expect(facts.sideways).toBeLessThanOrEqual(0);
    expect(facts).toMatchObject({ stripWraps: true, tabsInside: true, refresh: 1, refreshUnderList: true, brokenCodes: [] });
    // On a desktop the first record shows beside the list, and its row says so.
    expect(facts.rows[0].marked).toBe(true);
  }
  // After a decision the record stays open with its new status, in the list that now holds it.
  await page.goto(`/#/reviews/${qc.inspections['RCV-2041']}`);
  await page.locator('.split-record').getByRole('button', { name: 'Accept report', exact: true }).click();
  await page.getByRole('dialog', { name: 'Confirm with your PIN' }).getByLabel('Your 4-digit PIN', { exact: true }).fill('2468');
  await expect(page.getByRole('status').filter({ hasText: 'Report accepted' })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`#/reviews/${qc.inspections['RCV-2041']}$`));
  await expect(page.locator('.split-record .ui-status').first()).toHaveText('Rejection to decide');
});
