import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { appendFileSync } from 'node:fs';
import type { Role } from '../src/inventory-client';
import { ROUTE_ALIASES, pagesFor } from '../src/roles';
import type { ScanResult } from '../src/scanner/scanner-client';
import { apiPost, origin, seededLot, signIn } from './helpers';
import { BUYER, SUPPLIER, seedPortals } from './portals-seed';
import { seedInspections } from './qc-seed';

// Accessibility sweep (24 Dec): every screen each seeded person can open, on a 390 x 844 phone and a 1366 x 768 laptop,
// in English and Urdu, plus the sign-in screen, the buyer and supplier portals and the fabric scanner (/scan), checked
// with axe against WCAG 2.1 A and AA. Low vision (contrast), screen readers (names, labels, landmarks, headings), big
// text and Urdu (lang and dir) all read from the same checks. Run it after any layout or colour change.
// A rule that cannot honestly pass yet is turned off for one selector only, in EXCEPTIONS, with the reason.
// Set A11Y_OUT=/some/file.jsonl to write every violation found (one line each) for grouping by rule and component.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.setTimeout(600_000);

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const PEOPLE: [string, Role][] = [['Anas', 'admin'], ['Pervaiz', 'purchase_manager'], ['Qasim', 'quality_inspector'], ['Saima', 'supervisor'], ['Sana', 'sales_manager'], ['Danish', 'dispatch']];
const SIZES = { phone: { width: 390, height: 844 }, laptop: { width: 1366, height: 768 } } as const;
const staff = { headers: { Origin: origin } };

/** One rule switched off for one selector, and why. Keep this list short and every line honest. */
const EXCEPTIONS: { rule: string; selector: string; why: string }[] = [];

/** Real work in the lists, as the desktop sweep seeds it: inspections and an escalated rejection, two invoices,
 *  a payment, a stock question and two dispatches. */
async function seed(page: Page) {
  await page.request.post('/__test/reset');
  await seedInspections(page.request, origin);
  const login = async (name: string) => expect((await page.request.post('/api/auth/login', { data: { name, pin: '2468' }, ...staff })).ok()).toBeTruthy();
  await login('Sana');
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
  await login('Danish');
  for (const [orderId, kg] of [[first.order.id, 20], [second.order.id, 12.5]] as const)
    await apiPost(page, '/erp/dispatch', { id: crypto.randomUUID(), orderId, lotId: lot.id, quantityMilli: kg * 1000, grams: kg * 1000 });
  await page.request.post('/api/auth/logout', staff);
}

/** Runs axe on what is on screen; returns one line per violation and element, minus the listed exceptions. */
async function check(page: Page, where: string): Promise<string[]> {
  // Let entrance animations finish so contrast is measured on the final colours.
  await page.waitForTimeout(150);
  const result = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const lines: string[] = [];
  // Diagnostics only: what axe could not decide (contrast over a picture or a gradient), for a person to look at.
  if (process.env.A11Y_OUT) for (const item of result.incomplete) for (const node of item.nodes)
    appendFileSync(process.env.A11Y_OUT, JSON.stringify({ where, kind: 'incomplete', rule: item.id, target: node.target.map(String).join(' '), html: node.html.slice(0, 160), summary: node.failureSummary?.split('\n').slice(1, 2).join(' ').trim() }) + '\n');
  // axe only "needs review" a name (aria-label) on a plain div or span, but screen readers drop it, so it counts here:
  // give the element a role (group, region) or put the words in visually hidden text.
  const findings = [...result.violations, ...result.incomplete.filter(item => item.id === 'aria-prohibited-attr')];
  for (const violation of findings) {
    for (const node of violation.nodes) {
      const target = node.target.map(String).join(' ');
      const excused = await page.evaluate(([selector, rules]) => {
        const element = document.querySelector(selector);
        return !!element && rules.some(rule => element.closest(rule));
      }, [String(node.target[node.target.length - 1]), EXCEPTIONS.filter(e => e.rule === violation.id).map(e => e.selector)] as [string, string[]]).catch(() => false);
      if (excused) continue;
      const line = { where, rule: violation.id, impact: violation.impact, target, html: node.html.slice(0, 160), summary: node.failureSummary?.split('\n').slice(1, 2).join(' ').trim() };
      if (process.env.A11Y_OUT) appendFileSync(process.env.A11Y_OUT, JSON.stringify(line) + '\n');
      lines.push(`${where}: ${violation.id} (${violation.impact}) ${target} :: ${line.summary}`);
    }
  }
  return lines;
}

const setLanguage = async (page: Page, language: 'en' | 'ur') => {
  if (language === 'ur') await page.addInitScript(() => { try { localStorage.setItem('yf-language', 'ur'); } catch { /* private mode */ } });
};

async function settle(page: Page) {
  await expect(page.locator('#live-main')).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(page.locator('#live-main [aria-busy="true"]')).toHaveCount(0);
  await expect(page.locator('#live-main :is(.ui-skeleton-cards, .yf-audit-skeleton, .att-skel-list)').filter({ visible: true })).toHaveCount(0, { timeout: 15_000 });
  await page.waitForLoadState('networkidle');
}

for (const language of ['en', 'ur'] as const) {
  for (const [size, viewport] of Object.entries(SIZES)) {
    test(`sign-in screen, ${size}, ${language}: no WCAG 2.1 AA violations`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await setLanguage(page, language);
      await page.request.post('/__test/reset');
      await page.goto('/');
      await expect(page.locator('ul.tp-people:not(.is-loading) button').first()).toBeVisible();
      const problems = await check(page, `sign-in ${size} ${language}`);
      // The PIN step after a name is picked.
      await page.locator('ul.tp-people:not(.is-loading) button').first().click();
      await expect(page.locator('.tp-pin-input').first()).toBeVisible();
      problems.push(...await check(page, `pin ${size} ${language}`));
      expect(problems, problems.join('\n')).toEqual([]);
    });

    for (const [person, role] of PEOPLE) {
      test(`${person} (${role}), ${size}, ${language}: every screen has no WCAG 2.1 AA violations`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await setLanguage(page, language);
        await seed(page);
        await page.goto('/');
        await page.locator('ul.tp-people:not(.is-loading) button').filter({ hasText: person }).first().click();
        await page.locator('.tp-pin-input').first().fill('2468');
        await expect(page.locator('#live-main')).toBeVisible();
        const hashes: string[] = [];
        for (const section of pagesFor(role)) {
          hashes.push(section.id);
          for (const tab of section.tabs?.slice(1) ?? []) hashes.push(`${section.id}/${tab.id}`);
        }
        for (const [alias, [target]] of Object.entries(ROUTE_ALIASES)) if (hashes.includes(target)) hashes.push(alias);
        const lots = (await (await page.request.get('/api/workspace')).json()).lots as { id: string }[];
        if (hashes.includes('inventory') && lots[0]) hashes.push(`inventory/${lots[0].id}`);
        const problems: string[] = [];
        for (const hash of hashes) {
          await page.goto('/#/' + hash);
          await settle(page);
          problems.push(...await check(page, `#/${hash} ${person} ${size} ${language}`));
        }
        if (size === 'phone') {
          // The phone's More sheet.
          await page.locator('nav.live-bottom-nav > button').last().click();
          await expect(page.locator('.mm-sheet .mm-tile').first()).toBeVisible();
          await page.waitForTimeout(400);
          problems.push(...await check(page, `More sheet ${person} ${size} ${language}`));
        }
        expect(problems, problems.join('\n')).toEqual([]);
      });
    }

    test(`buyer and supplier portals, ${size}, ${language}: no WCAG 2.1 AA violations`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await setLanguage(page, language);
      await page.request.post('/__test/reset');
      await page.addInitScript(() => { window.print = () => {}; });
      await seedPortals(page.request, origin);
      await page.request.post('/api/auth/logout', staff);
      const problems: string[] = [];
      for (const [who, email, password] of [['buyer', BUYER.email, BUYER.password], ['supplier', SUPPLIER.email, SUPPLIER.password]] as const) {
        await page.goto(`/#/${who}`);
        await expect(page.locator('input[type=email]')).toBeVisible();
        problems.push(...await check(page, `${who} portal sign-in ${size} ${language}`));
        await page.locator('input[type=email]').fill(email);
        await page.locator('input[autocomplete="current-password"]').fill(password);
        await page.locator('form button[type=submit]').click();
        await expect(page.locator('.portal-signout')).toBeVisible();
        await page.waitForLoadState('networkidle');
        problems.push(...await check(page, `${who} portal list ${size} ${language}`));
        await page.locator('.split-row').first().click();
        await page.waitForLoadState('networkidle');
        problems.push(...await check(page, `${who} portal record ${size} ${language}`));
        await page.locator('.portal-signout').click();
        await expect(page.locator('input[type=email]')).toBeVisible();
      }
      expect(problems, problems.join('\n')).toEqual([]);
    });

    test(`fabric scanner, ${size}, ${language}: no WCAG 2.1 AA violations`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.request.post('/__test/reset');
      // The scanner model is stubbed as in scanner-phone.spec.ts: the check is about the screens, not the model.
      const head = (label: string, confidence = 0.91) => ({ label, confidence, topk: [[label, confidence] as [string, number]] });
      const answer: ScanResult = {
        scan_id: 'a11y-fixture', verdict: 'INSUFFICIENT_EVIDENCE', structure: head('denim'), treatment: null, fibre_family: null, garment: null,
        stated_composition: { source: null, fibers: [], ocr_confidence: null, section: null },
        flags: [], candidates: {}, custom: { finish: head('dyed', 0.82) }, capture_quality: { blur: 150, exposure: 'normal', framing: 'good' },
        fault: {
          score: 0.61, is_fault: true, threshold: 0.4, heatmap_png_b64: null, model_version: 'fault-wfdd-v1', skipped_reason: null, reference: 'trained',
          regions: [{ box: [0.58, 0.18, 0.74, 0.34], score: 0.71 }, { box: [0.18, 0.6, 0.3, 0.72], score: 0.52 }],
          verdict: 'possible_fault', verdict_text: 'Possible fault: look at the marked area.', confidence: 'medium',
        },
        model_version: 'scanner-v8+fault=fault-wfdd-v1', kb_version: 'v5', timestamp: '2026-12-19T09:30:00Z',
      };
      await page.route('**/api/v1/model', route => route.fulfill({ json: { ready: true, model_version: answer.model_version, mode: 'scanner' } }));
      await page.route('**/api/v1/fabrics', route => route.fulfill({ json: { fabrics: ['denim_3x1', 'plain_poplin'], default: null } }));
      await page.route('**/api/v1/scan', route => route.fulfill({ json: answer }));
      await signIn(page);
      await page.evaluate(l => localStorage.setItem('yf-language', l), language);
      await page.goto('/scan');
      await expect(page.locator('.sc-ready')).toBeVisible();
      const problems = await check(page, `scan start ${size} ${language}`);
      await page.locator('input[type=file]').first().setInputFiles('src/assets/fabrics/denim.webp');
      await expect(page.locator('.sc-hero.has-photo img')).toBeVisible();
      problems.push(...await check(page, `scan photo chosen ${size} ${language}`));
      await page.locator('.sc-actions .is-ink').click();
      await expect(page.locator('.sc-result-head h2')).toBeVisible();
      problems.push(...await check(page, `scan result ${size} ${language}`));
      expect(problems, problems.join('\n')).toEqual([]);
    });
  }
}
