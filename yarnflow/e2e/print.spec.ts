import { expect, test, type Page } from '@playwright/test';
import { apiPost, origin, seededLot, signIn } from './helpers';
import { seedInspections } from './qc-seed';

// Paper: the documents a factory prints and signs. Each prints from its own sheet (shared/print-sheet.tsx), so no top
// bar, sidebar or bottom bar reaches the paper; it fits the A4 width; it carries the factory, the number, the date and
// the figures; and in Urdu it reads right to left. Labels print on their own 70 x 40 mm page.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.beforeEach(async ({ page }) => {
  // The print dialog itself is the browser's; the test prints with page.pdf instead.
  await page.addInitScript(() => { window.print = () => {}; });
  await page.request.post('/__test/reset');
});

const staff = { headers: { Origin: origin } };
const login = async (page: Page, name: string) => expect((await page.request.post('/api/auth/login', { data: { name, pin: '2468' }, ...staff })).ok()).toBeTruthy();
// A4 less the 14 mm side margins, in CSS pixels: what the printed page has to fit in.
const A4_CONTENT = Math.floor((210 - 28) / 25.4 * 96);

/** A buyer, an invoice with paisa (120 kg at PKR 1,234.57 plus GST), a part payment, and an approved dispatch. */
async function sale(page: Page) {
  await login(page, 'Sana');
  expect((await page.request.post('/api/buyer/register', { data: { company: 'Alpha Knits', contactName: 'Ali Raza', email: 'alpha@example.com', phone: '+923001234567', city: 'Lahore', password: 'Str0ng-pass-1234' }, ...staff })).ok()).toBeTruthy();
  const buyer = ((await (await page.request.get('/api/erp/sales/buyers/summary')).json()).buyers as { id: string; version: number }[])[0];
  expect((await page.request.post('/api/erp/sales/buyers/review', { data: { id: buyer.id, status: 'active', version: buyer.version }, ...staff })).ok()).toBeTruthy();
  const { lot } = await seededLot(page, 'LOT-1024');
  const issued = await apiPost<{ invoice: { id: string; number: string; total_minor: number }; order: { id: string } }>(page, '/erp/sales/invoices/generate', {
    id: crypto.randomUUID(), buyerId: buyer.id, productId: lot.product_id, quantity: 120, unit: 'kg', rateMinor: 123457, currency: 'PKR', paymentTerms: 'Net 30 days', creditDays: 30,
  });
  await apiPost(page, '/erp/sales/payments', { id: crypto.randomUUID(), invoiceId: issued.invoice.id, amountMinor: 5000050, receivedAt: Date.now(), note: '' });
  await login(page, 'Danish');
  const request = (kg: number, vehicle = '') => apiPost<{ dispatch: { id: string }; requestId: string }>(page, '/erp/dispatch', { id: crypto.randomUUID(), orderId: issued.order.id, lotId: lot.id, quantityMilli: kg * 1000, grams: kg * 1000, vehicle, transporter: vehicle ? 'Daewoo Cargo' : '' });
  const ready = await request(40, 'LES-4521'), waiting = await request(12.5);
  await login(page, 'Sana');
  await apiPost(page, '/erp/dispatch/requests/decide', { requestId: ready.requestId, decision: 'approve', pin: '2468' });
  await page.request.post('/api/auth/logout', staff);
  return { invoice: issued.invoice, ready: ready.dispatch.id, waiting: waiting.dispatch.id };
}

async function asUrdu(page: Page) {
  await page.evaluate(() => localStorage.setItem('yf-language', 'ur'));
  await page.reload();
}

/** Prints like the browser would: print media at the A4 content width. Then: no app chrome on show, the document
 * visible and inside the width, and a PDF whose first page has the expected size (points). */
async function expectPrinted(page: Page, size: 'a4' | 'label' = 'a4') {
  await page.setViewportSize({ width: size === 'a4' ? A4_CONTENT : 300, height: 1000 });
  await page.emulateMedia({ media: 'print' });
  for (const chrome of ['.live-topbar', '.live-sidebar', '.live-bottom-nav', '.notice-toast-wrap', '.sc-top', '#live-main'])
    await expect(page.locator(chrome)).toBeHidden();
  const sheet = page.locator('body > .print-sheet:not(:empty)');
  await expect(sheet).toHaveCount(1);
  await expect(sheet).toBeVisible();
  // The paper's edge: the sheet on A4, the sticker's own 70 x 40 mm border on a label.
  const overflow = await sheet.evaluate((root, kind) => {
    const paper = kind === 'label' ? root.firstElementChild ?? root : root;
    const edge = paper.getBoundingClientRect();
    const out = [...root.querySelectorAll('*')].filter(element => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && (box.right > edge.right + 1 || box.left < edge.left - 1);
    }).map(element => `${element.tagName}.${element.className}: ${element.textContent?.slice(0, 40)}`);
    return { scroll: document.documentElement.scrollWidth, width: document.documentElement.clientWidth, out, paper: [edge.width, edge.height] };
  }, size);
  if (size === 'label') { expect(Math.abs(overflow.paper[0] - 264.6)).toBeLessThan(2); expect(Math.abs(overflow.paper[1] - 151.2)).toBeLessThan(2); }
  expect(overflow.out, 'nothing past the edge of the paper').toEqual([]);
  expect(overflow.scroll).toBeLessThanOrEqual(overflow.width);
  const pdf = (await page.pdf({ preferCSSPageSize: true, printBackground: true })).toString('latin1');
  const box = pdf.match(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/);
  expect(box, 'a page size in the PDF').toBeTruthy();
  const [width, height] = [Number(box![1]), Number(box![2])];
  if (size === 'a4') { expect(Math.abs(width - 595)).toBeLessThan(2); expect(Math.abs(height - 842)).toBeLessThan(2); }
  else { expect(Math.abs(width - 198)).toBeLessThan(2); expect(Math.abs(height - 113)).toBeLessThan(2); }
  return sheet;
}

/** Right to left: the sheet's direction, and the factory name on the right of the number. */
async function expectRightToLeft(page: Page) {
  const doc = page.locator('.print-sheet .pd');
  await expect(doc).toHaveAttribute('dir', 'rtl');
  expect(await doc.evaluate(element => getComputedStyle(element).direction)).toBe('rtl');
  const factory = await page.locator('.print-sheet .pd-factory').boundingBox(), number = await page.locator('.print-sheet .pd-ids').boundingBox();
  expect(factory!.x).toBeGreaterThan(number!.x);
}

test('invoice: prints alone on A4 with its number, buyer, figures to the paisa and status in words; Urdu right to left', async ({ page }) => {
  const { invoice } = await sale(page);
  await signIn(page, 'Sana');
  await page.goto(`/#/invoices/all/${invoice.id}`);
  await page.locator('.invoice-toolbar').getByRole('button', { name: 'Print', exact: true }).click();
  const sheet = await expectPrinted(page);
  await expect(sheet).toContainText('FAZ Textile Factory');
  await expect(sheet).toContainText(invoice.number);
  await expect(sheet).toContainText('Alpha Knits');
  await expect(sheet).toContainText('PKR 1,48,148.40');
  await expect(sheet).toContainText('PKR 1,24,814.61');
  await expect(sheet.locator('.pd-status')).toHaveText('Part paid');
  await expect(sheet.locator('thead')).toHaveCSS('display', 'table-header-group');
  await expect(sheet.locator('tbody tr').first()).toHaveCSS('break-inside', 'avoid');

  await page.emulateMedia({ media: 'screen' });
  await asUrdu(page);
  await page.locator('.invoice-toolbar').getByRole('button', { name: 'پرنٹ کریں', exact: true }).click();
  const urdu = await expectPrinted(page);
  await expect(urdu).toContainText('انوائس');
  await expect(urdu).toContainText('PKR 1,24,814.61');
  await expectRightToLeft(page);
});

test('gate pass: an approved dispatch prints a challan with signature lines; one waiting for approval has no print', async ({ page }) => {
  const { ready, waiting } = await sale(page);
  await signIn(page, 'Danish');
  await page.goto(`/#/dispatches/all/${waiting}`);
  await expect(page.locator('.yf-dispatch-detail')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Print gate pass', exact: true })).toHaveCount(0);
  await page.goto(`/#/dispatches/all/${ready}`);
  await page.getByRole('button', { name: 'Print gate pass', exact: true }).click();
  const sheet = await expectPrinted(page);
  await expect(sheet.locator('.pd-title')).toHaveText('Gate pass and delivery challan');
  await expect(sheet.locator('.pd-code').first()).toHaveText(/^DC-[0-9A-F]{8}$/);
  for (const text of ['FAZ Textile Factory', 'Alpha Knits', 'LES-4521', 'Daewoo Cargo', 'LOT-1024', '40 kg']) await expect(sheet).toContainText(text);
  await expect(sheet.locator('.pd-status')).toHaveText('Ready to load');
  await expect(sheet.locator('.pd-sign')).toHaveCount(4);

  await page.emulateMedia({ media: 'screen' });
  await asUrdu(page);
  await page.getByRole('button', { name: 'گیٹ پاس پرنٹ کریں', exact: true }).click();
  const urdu = await expectPrinted(page);
  await expect(urdu).toContainText('گیٹ پاس اور ڈلیوری چالان');
  await expectRightToLeft(page);
});

test('purchase order: prints the supplier, terms, total and signature lines', async ({ page }) => {
  await seedInspections(page.request, origin);
  await page.request.post('/api/auth/logout', staff);
  await signIn(page, 'Pervaiz');
  await page.goto('/#/procurement/buying/arriving');
  await page.getByRole('list', { name: 'Arriving', exact: true }).getByRole('button').first().click();
  await page.getByRole('button', { name: 'Print purchase order', exact: true }).click();
  const sheet = await expectPrinted(page);
  await expect(sheet.locator('.pd-title')).toHaveText('Purchase order');
  await expect(sheet.locator('.pd-code').first()).toHaveText(/^PO-/);
  for (const text of ['Al-Noor Spinning Mills', 'Combed cotton Ne 30/1', '2,500 kg', 'PKR 1,250.50 / kg', 'PKR 31,26,250.00', '30 days after delivery', 'FAZ Textile, Karachi'])
    await expect(sheet).toContainText(text);
  await expect(sheet.locator('.pd-sign')).toHaveCount(3);

  await page.emulateMedia({ media: 'screen' });
  await asUrdu(page);
  await page.getByRole('button', { name: 'خریداری آرڈر پرنٹ کریں', exact: true }).click();
  await expectPrinted(page);
  await expectRightToLeft(page);
});

test('batch label: one 70 x 40 mm page with the QR, material, batch and factory', async ({ page }) => {
  await signIn(page);
  const { lot } = await seededLot(page, 'LOT-1024');
  await page.goto('/#/inventory');
  await page.locator('.yf-stock-row', { hasText: 'LOT-1024' }).first().click();
  await page.getByRole('button', { name: 'More actions', exact: true }).click();
  await page.getByRole('button', { name: 'Print batch label', exact: true }).click();
  const sheet = await expectPrinted(page, 'label');
  await expect(sheet.locator('.pl-qr')).toBeVisible();
  expect(await sheet.locator('.pl-qr').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  for (const text of ['FAZ Textile Factory', 'LOT-1024', `YF:${lot.id}`]) await expect(sheet).toContainText(text);
});

test('a page printed from the browser menu leaves out the app around it', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/inventory');
  await expect(page.locator('.yf-stock-row').first()).toBeVisible();
  await page.setViewportSize({ width: A4_CONTENT, height: 1000 });
  await page.emulateMedia({ media: 'print' });
  for (const chrome of ['.live-topbar', '.live-sidebar', '.live-bottom-nav']) await expect(page.locator(chrome)).toBeHidden();
  await expect(page.locator('.yf-stock-row').first()).toBeVisible();
  await expect(page.locator('.live-page-heading h1')).toBeVisible();
});

test('roll label: the inspected roll prints one 70 x 40 mm sticker', async ({ page }) => {
  await signIn(page, 'Qasim');
  await page.goto('/scan#rolls/new');
  await page.getByLabel('Roll number', { exact: true }).fill('R-2041/7');
  await page.getByLabel('Length (m)', { exact: true }).fill('120');
  await page.getByLabel('Cuttable width', { exact: true }).fill('58');
  await page.getByRole('button', { name: 'Start inspecting', exact: true }).click();
  await page.getByRole('button', { name: 'Finish roll', exact: true }).click();
  await page.getByLabel('Length inspected (m)', { exact: true }).fill('118');
  await page.getByRole('button', { name: 'Finish and grade', exact: true }).click();
  await page.getByRole('button', { name: /^Print roll label/ }).click();
  await page.locator('.rl-label-box').getByRole('button', { name: 'Print', exact: true }).click();
  const sheet = await expectPrinted(page, 'label');
  await expect(sheet).toContainText('R-2041/7');
});

for (const opening of ['session already open', 'signed in on the scanner'] as const)
test(`cut plan (${opening}): prints with the factory, its title, roll and a signature line, without the scanner bar; the piece table repeats its header`, async ({ page }) => {
  const head = (label: string) => ({ label, confidence: 0.91, topk: [[label, 0.91]] });
  const answer = {
    scan_id: 'print', verdict: 'INSUFFICIENT_EVIDENCE', structure: head('denim'), treatment: null, fibre_family: null, garment: null, flat_fabric: true,
    stated_composition: { source: null, fibers: [], ocr_confidence: null, section: null }, flags: [], candidates: {}, custom: {},
    capture_quality: { blur: 150, exposure: 'normal', framing: 'good' },
    fault: { score: 0.2, is_fault: false, threshold: 0.4, heatmap_png_b64: null, model_version: 'fault-wfdd-v1', skipped_reason: null, reference: 'trained', regions: [], verdict: 'no_fault', verdict_text: 'No fault found.', confidence: 'high' },
    model_version: 'scanner-v8+fault=fault-wfdd-v1', kb_version: 'v5', timestamp: '2026-12-19T09:30:00Z',
  };
  await page.route('**/api/v1/model', route => route.fulfill({ json: { ready: true, model_version: answer.model_version, mode: 'scanner' } }));
  await page.route('**/api/v1/fabrics', route => route.fulfill({ json: { fabrics: ['denim_3x1'], default: null } }));
  await page.route('**/api/v1/scan', route => route.fulfill({ json: answer }));
  // The factory's name comes with the names list the scanner reads anyway (sign-in screen, or its early read beside
  // the session read): no extra request for it.
  const people: string[] = [];
  if (opening === 'session already open') await signIn(page);
  page.on('request', request => { if (new URL(request.url()).pathname === '/api/auth/people') people.push(request.url()); });
  await page.goto('/scan');
  if (opening === 'signed in on the scanner') {
    await page.getByRole('button', { name: /^Anas\b/ }).click();
    await page.getByLabel('4-digit PIN', { exact: true }).fill('2468');
  }
  await page.locator('input[type=file]').first().setInputFiles('src/assets/fabrics/denim.webp');
  await page.getByRole('switch').check();
  await page.locator('.sc-actions .is-ink').click();
  await page.locator('.sc-result-actions .is-ink').click();
  for (const [name, value] of Object.entries({ roll: 'R-12', width: '1500', height: '3000', pieceWidth: '150', pieceHeight: '200', clearance: '0' }))
    await page.locator(`input[name="${name}"]`).fill(value);
  await page.locator('.cut-planner form button.primary').click();
  await page.locator('.cut-check input').check();
  await page.getByRole('button', { name: 'Compare layouts', exact: true }).click();
  await expect(page.locator('.cut-table')).toBeVisible();
  await page.setViewportSize({ width: A4_CONTENT, height: 1000 });
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.sc-top')).toBeHidden();
  await expect(page.locator('.cut-top')).toBeHidden();
  await expect(page.locator('.cut-print-head')).toContainText('Roll R-12');
  await expect(page.locator('.cut-print-head .cut-print-factory')).toHaveText('FAZ Textile Factory');
  await expect(page.locator('.cut-print-head')).toContainText('TexPilot cut plan');
  expect(people, 'the names list (with the factory name) is read once').toHaveLength(1);
  await expect(page.locator('.cut-print-sign')).toBeVisible();
  await expect(page.locator('.cut-table thead')).toHaveCSS('display', 'table-header-group');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
  expect(pdf.match(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/)?.slice(1).map(Number).map(Math.round)).toEqual([595, 842]);
});
