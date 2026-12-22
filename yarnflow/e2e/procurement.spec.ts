import { test, expect, devices, type Page } from '@playwright/test';
import { origin, signIn } from './helpers';
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
const phone = (page: Page) => (page.viewportSize()?.width ?? 1024) < 760;
// On a phone an opened record is its own page under the top bar. Its Back to list button must be under the top bar and
// not covered (regression proof: the old full-screen sheet hid it), and is used before reaching the list again.
const closeSheetOnPhone = async (page: Page) => {
 const back = page.getByRole('button', { name: 'Back to list', exact: true });
 if (!phone(page) || !(await back.isVisible())) return false;
 expect(await back.evaluate(el => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!hit && el.contains(hit); })).toBe(true);
 await back.click(); await expect(back).toBeHidden();
 return true;
};
const refresh = async (page: Page) => { await closeSheetOnPhone(page); await page.getByRole('button', { name: 'Refresh', exact: true }).click(); };
// The Buying stages are filter buttons above one list, named after the stage that is shown.
const stageButton = (page: Page, name: RegExp) => page.getByRole('group', { name: 'Buying stages', exact: true }).getByRole('button', { name });
const row = (page: Page, list: string, name: RegExp) => page.getByRole('list', { name: list, exact: true }).getByRole('button', { name });
// Inspections and Review are the inspector's and supervisor's queue tab on the phone bottom bar, and sit in the sidebar on desktop.
const openPage = (page: Page, name: RegExp) => page.getByRole('navigation', { name: phone(page) ? 'Phone navigation' : 'Main navigation' }).getByRole('button', { name }).click();
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });

test('supplier registers, admin approves, RFQ is bid and awarded, and supplier records its B/L', async ({ page, browser, baseURL }, info) => {
 const supplierContext = await browser.newContext({ ...(info.project.name.includes('webkit') ? devices['iPhone 13'] : devices['Desktop Chrome']), baseURL, serviceWorkers: 'block', reducedMotion: 'reduce' });
 const supplier = await supplierContext.newPage();
 try {
  await supplier.goto('/#/supplier');
  await supplier.getByRole('button', { name: 'Register company', exact: true }).click();
  await supplier.getByLabel('Company name', { exact: true }).fill('Test supplier mill');
  await supplier.getByLabel('Contact name', { exact: true }).fill('Supplier Contact');
  await supplier.getByLabel('Email', { exact: true }).fill('supplier@factory.test');
  await supplier.getByLabel('Phone with country code').fill('+923001234567');
  await supplier.getByRole('checkbox', { name: 'Pure Cotton', exact: true }).check();
  await supplier.getByLabel('Choose password').fill('Secure supplier password 2026');
  await supplier.getByLabel('Repeat password').fill('Secure supplier password 2026');
  await supplier.getByRole('button', { name: 'Request approval', exact: true }).click();
  await expect(supplier.getByRole('status').filter({ hasText: 'Registration saved' })).toBeVisible();
  const supplierLogin = async () => {
   await supplier.getByLabel('Email', { exact: true }).fill('supplier@factory.test');
   await supplier.getByLabel('Password', { exact: true }).fill('Secure supplier password 2026');
   await supplier.getByRole('button', { name: 'Sign in', exact: true }).click();
  };
  await supplierLogin();
  await expect(supplier.getByRole('heading', { name: 'Waiting for admin approval' })).toBeVisible();
  await page.goto('/');
  await page.getByRole('button', { name: new RegExp('^Anas\\b') }).click();
  await page.getByLabel('4-digit PIN', { exact: true }).fill('2468');
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  await page.goto('/#/procurement');
  await page.getByRole('button', { name: 'Suppliers', exact: true }).click();
  await page.getByRole('button', { name: 'Review supplier access', exact: true }).click();
  await page.getByLabel('Verification details (optional)', { exact: true }).fill('Contacted the supplier and checked company identity');
  await page.getByLabel('Why you are acting for this role').fill('Purchase manager not set up yet');
  await page.getByRole('checkbox', { name: 'I verified the company, contact and selected yarn categories.' }).check();
  await page.getByRole('button', { name: 'Save decision' }).click();
  await expect(page.locator('.erp-status').filter({ hasText: /^Approved$/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Call.*923001234567/ })).toHaveAttribute('href', 'tel:+923001234567');
  await page.getByRole('button', { name: 'Buying', exact: true }).click();
  await page.getByRole('button', { name: 'Ask for prices', exact: true }).click();
  await page.getByLabel('Price request title', { exact: true }).fill('Cotton 30/1 trial order');
  await page.getByLabel('Specifications (count, composition, quality)', { exact: true }).fill('Combed ring-spun cotton, count 30/1, freight included');
  await page.getByLabel('Required quantity', { exact: true }).fill('100');
  await page.getByLabel('Delivery location', { exact: true }).fill('FAZ Textile Factory Karachi');
  await page.getByLabel('Why you are acting for this role').fill('Purchase manager not set up yet');
  // 22 Dec: one press saves and publishes; the summary above it names who gets it. The saved notice says it went
  // (the price request's own note says the same, so the notice is named by its role).
  await expect(page.locator('.id-summary')).toContainText('To1 approved supplierTest supplier mill');
  await page.getByRole('button', { name: 'Send to 1 supplier', exact: true }).click();
  await expect(page.locator('.live-success[role="status"]').filter({ hasText: 'Sent to 1 supplier. Their bids come in under Bids.' })).toBeVisible();
  // The portal session lasts 12 hours: after a reload the supplier is usually still signed in.
  await supplier.reload();
  await expect(supplier.getByRole('button', { name: 'Sign out' }).or(supplier.getByLabel('Password', { exact: true }))).toBeVisible();
  if (await supplier.getByLabel('Password', { exact: true }).isVisible()) await supplierLogin();
  await supplier.getByRole('list', { name: 'Price requests' }).getByRole('button', { name: /Cotton 30\/1 trial order/ }).click();
  await supplier.getByRole('button', { name: 'Give price', exact: true }).click();
  await supplier.getByLabel('Price per kg (PKR)', { exact: true }).fill('1250.50');
  // The supplier form has no payment-terms field; the terms go in the note.
  await supplier.getByLabel('Note (optional)', { exact: true }).fill('30 days after delivery; freight and taxes included');
  await supplier.getByRole('button', { name: 'Send price', exact: true }).click();
  await expect(supplier.getByRole('button', { name: 'Change price', exact: true })).toBeVisible();
  await refresh(page);
  await stageButton(page, /^Bids\b/).click();
  await row(page, 'Bids', /Test supplier mill/).click();
  // 22 Dec: the bid opens with what accepting it orders and one Accept and order (no separate review and tick).
  await expect(page.locator('.pd-standing')).toHaveText('The only bid on offer so far.');
  await expect(page.locator('.id-summary')).toContainText('RatePKR 1,250.50 / kg');
  await page.getByLabel('Why you are acting for this role').fill('Purchase manager not set up yet');
  await page.getByRole('button', { name: 'Accept and order', exact: true }).click();
  await expect(page.locator('.split-record .ui-status').filter({ hasText: /^Accepted$/ })).toBeVisible();
  await supplier.getByRole('button', { name: 'Refresh', exact: true }).click();
  const backToList = supplier.getByRole('button', { name: 'Back to list' });
  if (await backToList.isVisible()) await backToList.click();
  await supplier.locator('.split-tabs').getByRole('button', { name: /^Orders/ }).click();
  await supplier.getByRole('list', { name: 'Orders' }).getByRole('button', { name: /Cotton 30\/1 trial order/ }).click();
  await supplier.getByRole('button', { name: 'Send goods', exact: true }).click();
  await supplier.getByLabel('Bill of lading number', { exact: true }).fill('TESTBOL-1001');
  await supplier.getByLabel('Shipping carrier', { exact: true }).fill('Test carrier');
  await supplier.getByRole('button', { name: 'Save dispatch notice' }).click();
  await expect(supplier.getByRole('status').filter({ hasText: 'Shipment recorded.' })).toBeVisible();
  // The order lists the shipment with its bill of lading; the purchase side checks it below too.
  await expect(supplier.getByRole('region', { name: 'Shipments on this order' })).toContainText('TESTBOL-1001');
  await refresh(page);
  await stageButton(page, /^Arriving\b/).click();
  await row(page, 'Arriving', /Test supplier mill/).click();
  if (await closeSheetOnPhone(page)) { await page.getByRole('button', { name: 'Refresh', exact: true }).click(); await row(page, 'Arriving', /Test supplier mill/).click(); } else await refresh(page);
  await expect(page.getByText('Bill of lading: TESTBOL-1001').first()).toBeVisible();
  await closeSheetOnPhone(page);
  await page.getByRole('button', { name: 'Tracking', exact: true }).click();
  await expect(page.getByText('Tracking is off.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Buying', exact: true }).click();
  await row(page, 'Arriving', /Test supplier mill/).click();
  await closeSheetOnPhone(page);
  // The supplier's dispatch notice already carries the bill of lading, so the purchase manager has nothing left to attach.
  await row(page, 'Arriving', /Test supplier mill/).click();
  // 22 Dec: the arrival form is open on the order. With no arrival yet there is no material or number to start from.
  const arrival = page.getByRole('form', { name: 'Register arrival' });
  await expect(arrival.getByLabel('Material', { exact: true })).toHaveValue('');
  await arrival.getByLabel('Material', { exact: true }).selectOption({ index: 1 });
  await arrival.getByLabel('Lot reference', { exact: true }).fill('ERP-RCV-001');
  await arrival.getByText('Change other details', { exact: true }).click();
  await arrival.getByLabel('Supplier lot reference (optional)', { exact: true }).fill('SUP-LOT-001');
  await arrival.getByLabel('Why you are acting for this role').fill('Purchase manager not set up yet');
  await expect(arrival.locator('.id-summary')).toContainText('ArrivalERP-RCV-001');
  await arrival.getByRole('button', { name: 'Register arrival', exact: true }).click();
  await expect(page.getByText('ERP-RCV-001,').first()).toBeVisible();
  await expect(page.getByText('Awaiting inspection').first()).toBeVisible();
  // Registering an arrival adds nothing to stock: the inspector's report, then the supervisor, decide that.
  const snapshot = await (await page.request.get('/api/workspace')).json();
  expect(snapshot.lots.some((lot: { batch: string }) => lot.batch === 'ERP-RCV-001')).toBe(false);
  expect(snapshot.movements.some((m: { action: string; note: string }) => m.action === 'receive' && m.note.includes('PO-'))).toBe(false);

  // The quality inspector counts the lot, photographs the accepted part, describes the rejected part and submits.
  const inspectorContext = await browser.newContext({ ...(info.project.name.includes('webkit') ? devices['iPhone 13'] : devices['Desktop Chrome']), baseURL, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const inspector = await inspectorContext.newPage();
  try {
   await signIn(inspector, 'Qasim');
   await openPage(inspector, /^(Inspections|To inspect)/); // the phone bar's short name for Inspections
   await expect(inspector.getByRole('heading', { level: 1, name: 'Inspections', exact: true })).toBeVisible();
   // Inspections is a list and a record page (19 Dec): on a phone the lot opens from its row; a desktop shows the first lot.
   await expect(inspector.getByText('ERP-RCV-001').first()).toBeVisible();
   if (await inspector.locator('nav.live-bottom-nav').isVisible()) await inspector.locator('.split-row').filter({ hasText: 'ERP-RCV-001' }).click();
   // The lot page inspects in one go (e2e/inspector-day.spec.ts); this test keeps the step-by-step draft, one tap away.
   await inspector.getByRole('button', { name: 'Count now, finish later (save a draft)', exact: true }).click();
   await inspector.getByLabel('Accepted quantity (kg)', { exact: true }).fill('8');
   await inspector.getByLabel('Rejected quantity (kg)', { exact: true }).fill('2');
   await inspector.getByRole('button', { name: 'Save draft', exact: true }).click();
   await expect(inspector.getByRole('status').filter({ hasText: 'Draft saved' })).toBeVisible();
   await inspector.getByRole('button', { name: 'Submit inspection', exact: true }).click();
   await expect(inspector.getByRole('alert').filter({ hasText: 'Upload at least one photo of the accepted quantity.' })).toBeVisible();
   const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
   await inspector.getByLabel('Photo of the accepted quantity').setInputFiles({ name: 'cones.jpg', mimeType: 'image/jpeg', buffer: jpeg });
   await expect(inspector.getByRole('img', { name: /^Photo taken/ })).toBeVisible();
   await inspector.getByRole('button', { name: 'Submit inspection', exact: true }).click();
   await expect(inspector.getByRole('alert').filter({ hasText: 'Describe at least one issue for the rejected quantity.' })).toBeVisible();
   await inspector.getByRole('button', { name: 'Add an issue', exact: true }).click();
   await inspector.getByLabel('Issue type', { exact: true }).fill('Shade variation');
   await inspector.getByLabel('Severity', { exact: true }).selectOption('major');
   await inspector.getByLabel('Description', { exact: true }).fill('Dye lot differs from the approved sample');
   await inspector.getByRole('button', { name: 'Save issue', exact: true }).click();
   await inspector.getByRole('button', { name: 'Submit inspection', exact: true }).click();
   await expect(inspector.getByRole('status').filter({ hasText: 'Inspection submitted' })).toBeVisible();
   await expect(inspector.getByText('waiting for the supervisor').first()).toBeVisible();
   expect(await inspector.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
   const mine = await (await inspector.request.get('/api/erp/qc/inspections?mine=1&status=submitted')).json();
   expect(mine.inspections).toHaveLength(1); expect(mine.inspections[0].photos).toHaveLength(1);
  } finally { await inspectorContext.close(); }

  // The supervisor accepts the report: only now does the accepted quantity become QC-approved raw stock. Confirming the rejection raises a claim.
  const supervisorContext = await browser.newContext({ ...(info.project.name.includes('webkit') ? devices['iPhone 13'] : devices['Desktop Chrome']), baseURL, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const supervisor = await supervisorContext.newPage();
  try {
   await signIn(supervisor, 'Saima');
   await openPage(supervisor, /^Review/);
   await expect(supervisor.getByRole('heading', { level: 1, name: 'Review', exact: true })).toBeVisible();
   // Review is a list and a record page (19 Dec): on a phone the inspection opens from its row.
   if (await supervisor.locator('nav.live-bottom-nav').isVisible()) await supervisor.locator('.split-row').filter({ hasText: 'ERP-RCV-001' }).click();
   await supervisor.getByRole('button', { name: 'Accept report', exact: true }).click();
   // A decision asks for the PIN again; a wrong one keeps the sheet open and decides nothing.
   const pinSheet = supervisor.getByRole('dialog', { name: 'Confirm with your PIN' });
   await pinSheet.getByLabel('Your 4-digit PIN', { exact: true }).fill('1357');
   await expect(pinSheet.getByRole('alert')).toHaveText('That PIN is not right. Try again.');
   await pinSheet.getByLabel('Your 4-digit PIN', { exact: true }).fill('2468');
   await expect(pinSheet).toBeHidden();
   await expect(supervisor.getByRole('status').filter({ hasText: 'Report accepted' })).toBeVisible();
   const stock = await (await supervisor.request.get('/api/workspace')).json();
   const received = stock.lots.find((lot: { batch: string }) => lot.batch === 'ERP-RCV-001');
   expect(received.quality).toBe('approved');
   expect(stock.balances.find((b: { lot_id: string; stage: string }) => b.lot_id === received.id && b.stage === 'raw').grams).toBe(8000);
   await supervisor.getByRole('button', { name: 'Confirm rejection', exact: true }).click();
   await pinSheet.getByLabel('Your 4-digit PIN', { exact: true }).fill('2468');
   await expect(supervisor.getByRole('status').filter({ hasText: 'Rejection confirmed' })).toBeVisible();
   const claims = await (await page.request.get('/api/erp/qc/claims')).json();
   expect(claims.claims).toHaveLength(1); expect(claims.claims[0]).toMatchObject({ rejected_milli: 2000, status: 'open' });
   expect(await supervisor.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  } finally { await supervisorContext.close(); }
  for (const p of [page, supplier]) expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
 } finally { await supplierContext.close(); }
});

test('supplier register and login forms support Urdu without horizontal overflow', async ({ page }) => {
 await page.goto('/#/supplier');
 await page.getByRole('button', { name: 'اردو' }).click();
 await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
 await page.getByRole('button', { name: 'کمپنی رجسٹر کریں', exact: true }).click();
 await expect(page.getByLabel('کمپنی کا نام', { exact: true })).toBeVisible();
 expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

test('admin legacy purchasing forms require intervention on every mutation, and a large award waits for approval', async ({ page }) => {
 await signIn(page);
 const post = async (path: string, data: object) => { const r = await page.request.post('/api' + path, { data, headers: { Origin: origin } }); return { status: r.status(), body: await r.json() }; };
 const supplierPassword = 'Secure supplier password 2026';
 expect((await post('/portal/register', { company: 'Gate mill', contactName: 'Gate Contact', email: 'gate@factory.test', phone: '+923001234567', categories: ['cotton'], password: supplierPassword })).status).toBe(201);
 const suppliers = await (await page.request.get('/api/erp/suppliers?status=pending')).json();
 expect((await post('/erp/suppliers/review', { id: suppliers.suppliers[0].id, version: 1, status: 'approved', reason: 'Company checked', interventionReason: 'Purchase manager not set up yet' })).status).toBe(200);
 expect((await post('/erp/admin/thresholds', { type: 'purchase', value: 1, interventionReason: 'Test the approval gate' })).status).toBe(200);
 await page.goto('/#/procurement');
 await page.getByRole('button', { name: 'Buying', exact: true }).click();
 await page.getByRole('button', { name: 'Ask for prices', exact: true }).click();
 await page.getByLabel('Price request title', { exact: true }).fill('Gate cotton order');
 await page.getByLabel('Specifications (count, composition, quality)', { exact: true }).fill('Combed cotton 20/1 for the gate test');
 await page.getByLabel('Required quantity', { exact: true }).fill('10');
 await page.getByLabel('Delivery location', { exact: true }).fill('FAZ Textile Factory');
 // Without the admin's reason nothing is saved or sent; with it, one press saves and publishes.
 await page.getByRole('button', { name: 'Send to 1 supplier', exact: true }).click();
 await expect(page.locator('.pb-form-summary')).toContainText('Why you are acting for this role');
 expect((await (await page.request.get('/api/erp/procurement')).json()).rfqs).toHaveLength(0);
 await page.getByLabel('Why you are acting for this role').fill('Purchase manager not set up yet');
 await page.getByRole('button', { name: 'Send to 1 supplier', exact: true }).click();
 await expect(page.locator('.live-success[role="status"]').filter({ hasText: 'Sent to 1 supplier. Their bids come in under Bids.' })).toBeVisible();
 expect((await (await page.request.get('/api/erp/procurement')).json()).rfqs[0].status).toBe('open');
 expect((await post('/portal/login', { email: 'gate@factory.test', password: supplierPassword })).status).toBe(200);
 const rfq = (await (await page.request.get('/api/erp/procurement')).json()).rfqs[0];
 const bid = await post('/portal/bids', { id: crypto.randomUUID(), rfqId: rfq.id, version: 0, quantityMilli: rfq.quantity_milli, priceMinor: 125000, currency: 'PKR', paymentTerms: 'Net 30 after delivery', deliveryAt: Date.now() + 7 * 86400000, validUntil: Date.now() + 3 * 86400000, note: '' });
 expect(bid.status).toBe(201);
 await refresh(page);
 await stageButton(page, /^Bids\b/).click();
 await row(page, 'Bids', /Gate mill/).click();
 await page.getByRole('button', { name: 'Accept and order', exact: true }).click();
 await expect(page.getByRole('form', { name: 'Accept this bid' }).getByRole('alert')).toBeVisible();
 await page.getByLabel('Why you are acting for this role').fill('Purchase manager not set up yet');
 await page.getByRole('button', { name: 'Accept and order', exact: true }).click();
 await expect(page.getByText('Sent to the admin for approval. The purchase order is made once they approve it.')).toBeVisible();
 await expect(page.getByText('Waiting for admin approval.', { exact: false })).toBeVisible();
 await expect(page.locator('.split-record .ui-status').filter({ hasText: /^Waiting for admin$/ })).toBeVisible();
});

test('the dark pill follows the procurement tab that is pressed', async ({ page }) => {
 await signIn(page, 'Anas');
 await page.goto(origin + '/#/procurement');
 const tabs = page.locator('.live-segments[aria-label="Procurement views"]');
 await tabs.getByRole('button', { name: 'Buying' }).click();
 await expect(tabs.getByRole('button', { name: 'Buying' })).toHaveAttribute('aria-pressed', 'true');
 await expect.poll(() => tabs.evaluate(nav => {
  const pressed = nav.querySelector<HTMLElement>('button[aria-pressed="true"]')!;
  return nav.style.getPropertyValue('--glide-x') === pressed.offsetLeft + 'px' && nav.style.getPropertyValue('--glide-w') === pressed.offsetWidth + 'px';
 })).toBe(true);
});
