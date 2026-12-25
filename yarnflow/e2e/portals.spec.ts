import { expect, test, type Page } from '@playwright/test';
import { origin } from './helpers';
import { BUYER, OTHER_BUYER, SUPPLIER, seedPortals } from './portals-seed';

// The two outside portals, as a customer and a supplier see them: the factory's name at the top, a password field with
// Show and its rule in sight, plain refusals, one next step per record, printable invoice and purchase order, an obvious
// Sign out, a clear message when the session ends, and never another company's records.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.beforeEach(async ({ page }) => {
  await page.request.post('/__test/reset');
  await page.addInitScript(() => { window.print = () => {}; });
});

const phone = { width: 390, height: 844 }, laptop = { width: 1366, height: 768 };
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
// On a phone an opened record is its own page: Back to list first, then the list's filter button.
async function showList(page: Page, name: RegExp) {
  const back = page.getByRole('button', { name: 'Back to list' });
  if (await back.isVisible()) await back.click();
  await page.locator('.split-tabs').getByRole('button', { name }).click();
}
async function signIn(page: Page, who: 'buyer' | 'supplier', email: string, password: string) {
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  // Nothing typed into the form ends up in the address bar.
  expect(page.url()).not.toContain(encodeURIComponent(email));
  expect(page.url()).not.toContain(password);
  expect(page.url()).toMatch(new RegExp(`#/${who}$`));
}

test('buyer on a phone: sign in, approve a quote, confirm a delivery, print the invoice, sign out', async ({ page }) => {
  const seed = await seedPortals(page.request, origin);
  await page.setViewportSize(phone);
  await page.goto('/#/buyer');
  // The factory's name leads the page; the sign-in says what the portal is for.
  await expect(page.locator('.portal-factory')).toHaveText('FAZ Textile Factory');
  await expect(page.getByRole('heading', { level: 1, name: 'Buy from FAZ Textile Factory' })).toBeVisible();
  // Password: hidden by default, Show reveals it, and the button is a real tap target.
  const password = page.getByLabel('Password', { exact: true });
  await expect(password).toHaveAttribute('type', 'password');
  await password.fill('not the password');
  const show = page.getByRole('button', { name: 'Show password' });
  expect((await show.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await show.click();
  await expect(password).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Hide password' }).click();
  await expect(password).toHaveAttribute('type', 'password');
  // A wrong password reads as a sentence the buyer can act on.
  await page.getByLabel('Email', { exact: true }).fill(BUYER.email);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('That email and password do not match. Check both and try again.');
  // Registration shows the password rule before anything is typed.
  await page.getByRole('button', { name: 'Register company', exact: true }).click();
  await page.getByLabel('Company name', { exact: true }).fill('New Knits');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByLabel('Contact name', { exact: true }).fill('Sara Khan');
  await page.getByLabel('Email', { exact: true }).fill('new@knits.test');
  await page.getByLabel('Phone with country code').fill('+923001234567');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('At least 12 characters.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Buyer sign in', exact: true }).click();

  await signIn(page, 'buyer', BUYER.email, BUYER.password);
  await noSideways(page);
  // The quote waiting for approval leads, with its status in words and one next step.
  const quote = page.getByRole('list', { name: 'Quotes to approve' }).getByRole('button', { name: /Quote for AK-PO-77/ });
  await expect(quote).toContainText('Waiting for your approval');
  await quote.click();
  await expect(page.getByRole('button', { name: 'Back to list' })).toBeVisible();
  await expect(page.getByText('Your approval is needed')).toBeVisible();
  await page.getByRole('button', { name: 'Review and approve' }).click();
  await page.getByRole('checkbox', { name: /I accept these specifications/ }).check();
  await page.getByRole('button', { name: 'Approve and confirm the order' }).click();
  // 25 Dec: the factory issues the invoice afterwards (the sales manager notes the sale), so the buyer is not told it is issued.
  await expect(page.getByRole('status').filter({ hasText: 'Approved. The factory confirms the order and sends its invoice here.' })).toBeVisible();

  // Orders: the one with goods on the way says so and asks for the receipt.
  await showList(page, /^Orders/);
  const sent = page.getByRole('list', { name: 'Orders' }).getByRole('button').filter({ hasText: 'On the way: confirm when it arrives' });
  await sent.click();
  await expect(page.getByText('Confirm delivery when the goods arrive')).toBeVisible();
  await page.getByRole('button', { name: 'Confirm delivery received' }).click();
  await page.getByRole('checkbox', { name: 'I have received this shipment.' }).check();
  await page.getByRole('button', { name: 'Confirm receipt' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Delivery receipt saved.' })).toBeVisible();

  // Invoices: balance in words, PDF and Print; Print fills the A4 sheet with this invoice.
  await showList(page, /^Invoices/);
  await page.getByRole('list', { name: 'Invoices' }).getByRole('button', { name: new RegExp(seed.alphaInvoice) }).click();
  await expect(page.getByText('still to pay')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download PDF' })).toBeVisible();
  // The payment the sales team recorded shows under the invoice (it used to read from a table staff never write).
  await expect(page.getByRole('region', { name: 'Payments received' })).toContainText('20,000');
  await page.getByRole('button', { name: 'Print invoice' }).click();
  await expect(page.locator('.print-sheet .pd-invoice')).toContainText(seed.alphaInvoice);
  await expect(page.locator('.print-sheet .pd-invoice')).toContainText('FAZ Textile Factory');
  await noSideways(page);

  // Sign out is in the top bar, says what happened, and leaves no record on screen.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'You are signed out.' })).toBeVisible();
  await expect(page.getByText(seed.alphaInvoice)).toHaveCount(0);
});

// 25 Dec gap: the order page showed the price before GST as "Order total" beside an invoice that adds GST, without saying so.
test('an order says its total is before GST; once invoiced it shows the GST and the total with GST, as on the invoice', async ({ page }) => {
  const seed = await seedPortals(page.request, origin);
  await page.setViewportSize(phone);
  await page.goto('/#/buyer');
  await signIn(page, 'buyer', BUYER.email, BUYER.password);
  const fact = (label: string) => page.locator('.portal-record .ui-key-facts > div').filter({ has: page.locator('dt').getByText(label, { exact: true }) }).locator('dd');
  // The invoiced order: 50 kg at PKR 1,200 = PKR 60,000 before GST, GST 18% PKR 10,800, PKR 70,800 with GST.
  const invoice = ((await (await page.request.get('/api/buyer/workspace')).json()).invoices as { number: string; subtotal_minor: number; tax_minor: number; total_minor: number }[]).find(i => i.number === seed.alphaInvoice)!;
  expect([invoice.subtotal_minor, invoice.tax_minor, invoice.total_minor]).toEqual([6_000_000, 1_080_000, 7_080_000]);
  await showList(page, /^Orders/);
  const invoiced = page.getByRole('list', { name: 'Orders' }).getByRole('button').filter({ hasText: 'On the way' });
  await expect(invoiced).toContainText(/PKR\s70,800(\.00)?with GST/);
  await invoiced.click();
  await expect(fact('Before GST')).toHaveText(/^PKR\s60,000(\.00)?$/);
  await expect(fact('GST 18%')).toHaveText(/^PKR\s10,800(\.00)?$/);
  await expect(fact('Total with GST')).toHaveText(/^PKR\s70,800(\.00)?$/);
  await expect(page.locator('.portal-record')).not.toContainText('Order total');
  // The invoice says the same total, to the paisa.
  await page.getByRole('button', { name: `Open invoice ${seed.alphaInvoice}` }).click();
  await expect(fact('Invoice total')).toHaveText(/^PKR\s70,800(\.00)?$/);

  // A quote waiting for approval says that its total is before GST (the sale and its invoice with GST come later).
  await showList(page, /^Quotes to approve/);
  await page.getByRole('list', { name: 'Quotes to approve' }).getByRole('button', { name: /Quote for AK-PO-77/ }).click();
  // 200 kg at PKR 1,180.
  await expect(fact('Total before GST')).toHaveText(/^PKR\s2,36,000(\.00)?\s*GST is added on the invoice\.$/);
});

test('a second buyer never sees the first buyer’s orders, quotes or invoices', async ({ page }) => {
  const seed = await seedPortals(page.request, origin);
  await page.setViewportSize(laptop);
  await page.goto('/#/buyer');
  await signIn(page, 'buyer', BUYER.email, BUYER.password);
  await expect(page.getByRole('heading', { level: 1, name: BUYER.company })).toBeVisible();
  await page.getByRole('button', { name: /^Invoices/ }).click();
  await expect(page.getByRole('list', { name: 'Invoices' })).toContainText(seed.alphaInvoice);
  await expect(page.locator('main')).not.toContainText(seed.zeenatInvoice);
  await page.getByRole('button', { name: 'Sign out' }).click();

  // Same browser, the other company: none of Alpha's records, in any list.
  await signIn(page, 'buyer', OTHER_BUYER.email, OTHER_BUYER.password);
  await expect(page.getByRole('heading', { level: 1, name: OTHER_BUYER.company })).toBeVisible();
  for (const list of ['Quotes to approve', 'Orders', 'Your purchase orders', 'Invoices']) {
    await page.locator('.split-tabs').getByRole('button', { name: new RegExp(`^${list}`) }).click();
    const main = page.locator('main');
    await expect(main).not.toContainText(seed.alphaInvoice);
    await expect(main).not.toContainText(seed.quoteReference);
    await expect(main).not.toContainText('AK-PO-78');
    await expect(main).not.toContainText(BUYER.company);
  }
  await expect(page.getByRole('list', { name: 'Invoices' })).toContainText(seed.zeenatInvoice);
  // Asking for Alpha's invoice directly with Zeenat's session is refused, and the workspace holds Zeenat's alone.
  expect((await page.request.get(`/api/buyer/invoices/${seed.alphaInvoiceId}?format=json`)).status()).toBe(404);
  const invoices = (await (await page.request.get('/api/buyer/workspace')).json()).invoices as { number: string }[];
  expect(invoices.map(i => i.number)).toEqual([seed.zeenatInvoice]);
});

test('a session that ends while signed in says so and goes back to sign-in', async ({ page, context }) => {
  await seedPortals(page.request, origin);
  await page.setViewportSize(phone);
  await page.goto('/#/buyer');
  await signIn(page, 'buyer', BUYER.email, BUYER.password);
  await context.clearCookies();
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Your session has ended. Sign in again to continue.');
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
  await expect(page.locator('main')).not.toContainText(BUYER.company);
});

test('supplier on a laptop in Urdu: price a request, print the purchase order, record a shipment', async ({ page }) => {
  const seed = await seedPortals(page.request, origin);
  await page.setViewportSize(laptop);
  await page.addInitScript(() => localStorage.setItem('yf-language', 'ur'));
  await page.goto('/#/supplier');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('.portal-factory')).toHaveText('FAZ Textile Factory');
  await page.getByLabel('ای میل', { exact: true }).fill(SUPPLIER.email);
  await page.getByLabel('پاس ورڈ', { exact: true }).fill(SUPPLIER.password);
  await page.getByRole('button', { name: 'سائن اِن', exact: true }).click();
  await expect(page.getByRole('button', { name: 'سائن آؤٹ' })).toBeVisible();
  await noSideways(page);
  // The open request waits for a price; status words are Urdu, not codes.
  const list = page.getByRole('list', { name: 'قیمت کی درخواستیں' });
  await list.getByRole('button', { name: /Carded cotton/ }).click();
  for (const status of await page.locator('main .ui-status').allTextContents()) expect(status).not.toMatch(/[a-z]/i);
  await page.getByRole('button', { name: 'قیمت دیں', exact: true }).click();
  await page.getByLabel('فی کلو قیمت (روپے)').fill('1190');
  await page.getByRole('button', { name: 'قیمت بھیجیں' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'قیمت فیکٹری کو بھیج دی گئی۔' })).toBeVisible();
  await expect(list.getByRole('button', { name: /Carded cotton/ })).toContainText('قیمت بھیج دی، فیکٹری موازنہ کر رہی ہے');

  // The order ready to send: print it, then record the shipment.
  await page.locator('.split-tabs').getByRole('button', { name: /^آرڈرز/ }).click();
  await page.getByRole('list', { name: 'آرڈرز' }).getByRole('button', { name: /Polyester cotton/ }).click();
  await page.getByRole('button', { name: 'پرچیز آرڈر پرنٹ کریں' }).click();
  await expect(page.locator('.print-sheet .pd-po')).toContainText('Polyester cotton');
  await expect(page.locator('.print-sheet .pd-po')).toContainText(SUPPLIER.company);
  await page.getByRole('button', { name: 'مال بھیجیں', exact: true }).click();
  await page.getByLabel('بل آف لیڈنگ نمبر').fill('KHI-BL-7781');
  await page.getByLabel('شپنگ کمپنی').fill('Daewoo Cargo');
  // A refusal from the server reads in Urdu, not as the server's English (21 Dec).
  const containers = page.getByLabel('کنٹینر نمبر (اختیاری، کوما سے الگ کریں)');
  await containers.fill('ABC');
  await page.getByRole('button', { name: 'روانگی محفوظ کریں' }).click();
  const refusal = page.locator('form .live-error[role="alert"]');
  await expect(refusal).toContainText('کنٹینر نمبر چار بڑے انگریزی حروف اور سات ہندسوں میں لکھیں');
  await expect(refusal).not.toContainText('Use container numbers');
  await containers.fill('');
  await page.getByRole('button', { name: 'روانگی محفوظ کریں' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'کھیپ درج ہو گئی۔' })).toBeVisible();
  await page.locator('.split-tabs').getByRole('button', { name: /^روانگیاں/ }).click();
  const shipments = page.getByRole('list', { name: 'روانگیاں' });
  await expect(shipments.getByRole('button')).toHaveCount(2);
  await expect(shipments).toContainText(seed.sentBill);
  await expect(shipments).toContainText('KHI-BL-7781');
});

test('portal buttons on a phone are at least 44 px tall, in English and Urdu', async ({ page }) => {
  await seedPortals(page.request, origin);
  await page.setViewportSize(phone);
  for (const language of ['en', 'ur']) {
    await page.evaluate(l => localStorage.setItem('yf-language', l), language).catch(() => {});
    for (const [who, email, password] of [['buyer', BUYER.email, BUYER.password], ['supplier', SUPPLIER.email, SUPPLIER.password]] as const) {
      await page.goto(`/#/${who}`);
      await page.evaluate(l => localStorage.setItem('yf-language', l), language);
      await page.reload();
      await page.locator('input[type=email]').fill(email);
      await page.locator('input[autocomplete="current-password"]').fill(password);
      await page.locator('form button[type=submit]').click();
      await expect(page.locator('.portal-signout')).toBeVisible();
      await page.locator('.split-row').first().click();
      await noSideways(page);
      const small = await page.locator('main button:visible, header button:visible').evaluateAll(buttons => buttons
        .map(b => ({ text: b.textContent?.trim() || b.getAttribute('aria-label') || '', height: b.getBoundingClientRect().height }))
        .filter(b => b.height < 44));
      expect(small, `${who} ${language}`).toEqual([]);
      await page.locator('.portal-signout').click();
      await expect(page.locator('input[type=email]')).toBeVisible();
    }
  }
});
