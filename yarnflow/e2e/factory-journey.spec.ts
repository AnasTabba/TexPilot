import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';

// One lot of yarn walked through the whole factory, across roles, in the UI (25 Dec). Each "day" spec checks one role's
// screens on a seeded morning; this one starts from an empty factory (POST /__test/reset?fresh=1: the workspace and its
// three admins, nothing else) and hands the same yarn from person to person, each on their own phone and signed in as
// themselves. At each hand-off it checks that the next person sees the work (Home, notices, lists) and that kg and rupees
// agree to the gram and the paisa between screens and the server.
//
// Who: Anas (admin and owner) sets the factory up; Pervaiz (purchase), Qasim (inspector), Saima (supervisor), Sana (sales)
// and Danish (dispatch) are added by Anas and choose their own PINs. Al-Noor Spinning Mills sells the yarn through the
// supplier portal; Alpha Knits buys it through the buyer portal.
//
// The figures: 1,000 kg of Combed cotton Ne 30/1 ordered at PKR 1,215.50 a kg; it arrives whole; the inspector passes
// 962.5 kg and rejects 37.5 kg; the supervisor sends the 962.5 kg to production and records 940.25 kg finished; Alpha
// orders 600 kg at PKR 1,480.75 a kg (PKR 8,88,450.00 + GST 18% PKR 1,59,921.00 = PKR 10,48,371.00); 600 kg are
// dispatched and delivered; Alpha pays PKR 6,00,000.50 of it, so PKR 4,48,370.50 is still owed.
//
// Gaps found while writing it (see .orca/FYP_UPGRADE_PLAN.md, 25 Dec): a supplier or buyer brought in from a list has no
// way to sign in to its portal (portal accounts are made only by registering, which makes a new company record), so the
// companies that trade through the portals here register themselves, and the imported ones stay on the lists.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', actionTimeout: 15_000 });
test.setTimeout(Number(process.env.JOURNEY_TIMEOUT) || 600_000);
test.beforeEach(async ({ request }) => { await request.post('/__test/reset?fresh=1'); });
// The other specs expect the seeded test factory.
test.afterAll(async ({ request }) => { await request.post('/__test/reset'); });

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' as const, reducedMotion: 'reduce' as const };
const csv = (text: string) => ({ name: 'list.csv', mimeType: 'text/csv', buffer: Buffer.from(text, 'utf8') });
const photo = { name: 'cones.jpg', mimeType: 'image/jpeg', buffer: readFileSync(new URL('../../scanner/tests/fixtures/qc-images/swatch.jpg', import.meta.url)) };
const MATERIAL = 'Combed cotton Ne 30/1';
const SUPPLIER = { company: 'Al-Noor Spinning Mills', contact: 'Imran Qureshi', email: 'sales@alnoor.test', phone: '+923001112233', city: 'Faisalabad', password: 'Spinning mills 2026' };
const BUYER = { company: 'Alpha Knits', contact: 'Ali Raza', email: 'alpha@example.com', phone: '+923001234567', city: 'Lahore', password: 'Str0ng-pass-1234' };
const TEAM = [
  { name: 'Pervaiz', role: /^Purchase Manager/, pin: '4826' },
  { name: 'Qasim', role: /^Quality Inspector/, pin: '5937' },
  { name: 'Saima', role: /^Supervisor/, pin: '6048' },
  { name: 'Sana', role: /^Sales Manager/, pin: '7159' },
  { name: 'Danish', role: /^Dispatch/, pin: '8260' },
] as const;
const pinOf = (name: string) => TEAM.find(member => member.name === name)?.pin ?? '2468';

type Person = { context: BrowserContext; page: Page };
async function phone(browser: Browser, baseURL: string): Promise<Person> {
  const context = await browser.newContext({ ...PHONE, baseURL });
  context.setDefaultTimeout(15_000);
  return { context, page: await context.newPage() };
}
/** A staff member on their own phone, signed in with their own PIN. */
async function staff(browser: Browser, baseURL: string, name: string): Promise<Person> {
  const person = await phone(browser, baseURL);
  const { page } = person;
  await page.goto('/');
  await page.locator('ul.tp-people:not(.is-loading) button').filter({ hasText: name }).first().click();
  await page.locator('.tp-pin-input').first().fill(pinOf(name));
  await expect(page.locator('nav.live-bottom-nav')).toBeVisible();
  return person;
}
const navTab = (page: Page, name: string | RegExp) => page.locator('nav.live-bottom-nav').getByRole('button', { name: typeof name === 'string' ? new RegExp('^' + name) : name });
async function more(page: Page, name: string) {
  await navTab(page, 'More').click();
  await page.getByRole('navigation', { name: 'More sections' }).getByRole('button', { name: new RegExp('^' + name) }).click();
}
const notice = (page: Page, text: string | RegExp) => page.locator('[role="status"]').filter({ hasText: text });
const setupCard = (page: Page) => page.getByRole('region', { name: 'Set up your factory' });
const setupStep = (page: Page, title: string) => setupCard(page).getByRole('link', { name: new RegExp(`^${title}`) });
async function get<T>(page: Page, path: string): Promise<T> {
  const response = await page.request.get('/api' + path);
  expect(response.ok(), `${path}: ${await response.text()}`).toBeTruthy();
  return response.json() as Promise<T>;
}
/** A date and time n days from now, as a datetime-local field in Pakistan time takes it. */
function pkt(days: number) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(Date.now() + days * 86_400_000).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}
async function portalSignIn(page: Page, email: string, password: string) {
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
}
/** What waits for this person on Home ("Needs you"), when they pick up their phone. */
async function homeShows(page: Page, text: string | RegExp) {
  await page.goto('/#/dashboard');
  // A phone already open on Home reads again when the person comes back to the app (25 Dec), not at the next poll.
  await backToApp(page);
  await expect(page.locator('.home-action')).toContainText(text);
}
/** Work this person has done no longer waits on their Home. */
async function homeClear(page: Page, text: string | RegExp) {
  // Home reads the inbox again when it opens or the app comes back; wait for that read before saying what is not there.
  const read = page.waitForResponse(response => response.url().endsWith('/api/erp/notifications') && response.ok());
  await page.goto('/#/dashboard');
  await backToApp(page);
  await read;
  await expect(page.locator('.home-action')).not.toContainText('Checking what needs you');
  await expect(page.locator('.home-action')).not.toContainText(text);
}
/** A notice in this person's inbox. */
async function inboxShows(page: Page, text: string | RegExp) {
  await page.goto('/#/notifications');
  await expect(page.getByRole('region', { name: 'Notifications' })).toContainText(text);
}
/** The phone's app goes to the background and comes back, as when the person switches back to it. */
async function backToApp(page: Page) {
  for (const visible of [false, true]) await page.evaluate(visible => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => !visible });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visible ? 'visible' : 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event(visible ? 'focus' : 'blur'));
  }, visible);
}
/** Grams of one lot at one stage, from the server's ledger. */
async function grams(page: Page, lotId: string, stage: string) {
  const { balances } = await get<{ balances: { lot_id: string; stage: string; grams: number }[] }>(page, '/workspace');
  return balances.filter(b => b.lot_id === lotId && b.stage === stage).reduce((sum, b) => sum + b.grams, 0);
}

test('one lot of yarn from the supplier to the buyer\'s payment, each person on their own phone', async ({ browser }, info) => {
  const baseURL = info.project.use.baseURL!;
  const people: Person[] = [];
  const open = async (name: string) => { const person = await staff(browser, baseURL, name); people.push(person); return person.page; };
  try {

  // ── 1. Anas sets the factory up: lists from Excel, then the team ──────────────────────────────────────────────────────
  const anas = await open('Anas');
  await test.step('admin brings in a material, a supplier and a buyer from lists', async () => {
    await expect(setupCard(anas)).toContainText('0 of 5 done');
    await setupStep(anas, 'Add your materials').click();
    await anas.getByRole('link', { name: 'Bring in materials from Excel' }).click();
    await anas.locator('input[type=file]').setInputFiles(csv(`Material,Code\n${MATERIAL},CC-30\n`));
    await expect(anas.locator('.imp-summary .imp-tally')).toContainText('1 to add');
    await anas.getByRole('button', { name: 'Add 1 material' }).click();
    await expect(anas.getByRole('heading', { name: 'Done' })).toBeVisible();
    // The factory's existing supplier and buyer, kept in Excel until today.
    await anas.getByRole('button', { name: 'Bring in another list' }).click();
    await anas.getByRole('button', { name: /^Suppliers/ }).click();
    await anas.getByLabel(/Select the rows in Excel/).fill('Supplier\tPhone\tCategory\nNoor Spinning\t042-35761234\tCotton\n');
    await anas.getByRole('button', { name: 'Read these rows' }).click();
    await anas.getByRole('button', { name: 'Add 1 supplier' }).click();
    await expect(anas.getByRole('heading', { name: 'Done' })).toBeVisible();
    await anas.getByRole('button', { name: 'Bring in another list' }).click();
    await anas.getByRole('button', { name: /^Buyers/ }).click();
    await anas.locator('input[type=file]').setInputFiles(csv('Party Name,Mobile No.,City\nExisting Exports,0300-7654321,Karachi\n'));
    await anas.getByRole('button', { name: 'Add 1 buyer' }).click();
    await expect(anas.getByRole('heading', { name: 'Done' })).toBeVisible();
    await anas.goto('/#/dashboard');
    await expect(setupStep(anas, 'Add your materials')).toContainText('Done');
    await expect(setupStep(anas, 'Add your first buyer')).toContainText('Done');
  });

  const madePins: Record<string, string> = {};
  await test.step('admin adds the team; each person chooses their own PIN on their own phone', async () => {
    await setupStep(anas, 'Add your team').click();
    for (const member of TEAM) {
      await anas.getByRole('button', { name: 'Add a person', exact: true }).click();
      const form = anas.getByRole('form', { name: 'Add a person' });
      await form.getByLabel('Name', { exact: true }).fill(member.name);
      await form.locator('.ui-choice').filter({ hasText: member.role }).click();
      await form.getByRole('button', { name: 'Make one for me', exact: true }).click();
      madePins[member.name] = await form.getByLabel('4-digit PIN', { exact: true }).inputValue();
      await form.getByRole('button', { name: 'Add person', exact: true }).click();
      await expect(notice(anas, `${member.name} is on the team. Tell ${member.name} the PIN ${madePins[member.name]}.`)).toBeVisible();
    }
    for (const member of TEAM) {
      const person = await phone(browser, baseURL);
      await person.page.goto('/');
      await person.page.locator('ul.tp-people:not(.is-loading) button').filter({ hasText: member.name }).first().click();
      await person.page.getByLabel('4-digit PIN', { exact: true }).fill(madePins[member.name]);
      await expect(person.page.getByRole('heading', { name: 'Choose your own PIN', exact: true })).toBeVisible();
      await person.page.getByLabel('New 4-digit PIN', { exact: true }).fill(member.pin);
      await person.page.getByLabel('New PIN again', { exact: true }).fill(member.pin);
      await expect(person.page.locator('nav.live-bottom-nav')).toBeVisible();
      await person.context.close();
    }
    await anas.goto('/#/dashboard');
    await expect(setupStep(anas, 'Add your team')).toContainText('Done');
  });

  // ── 2. The trading partners register on their portals; the managers let them in ─────────────────────────────────────
  const supplier = await phone(browser, baseURL); people.push(supplier);
  const buyer = await phone(browser, baseURL); people.push(buyer);
  const pervaiz = await open('Pervaiz');
  const sana = await open('Sana');
  await test.step('the supplier registers on the supplier portal; the purchase manager approves it', async () => {
    const page = supplier.page;
    await page.goto('/#/supplier');
    await page.getByRole('button', { name: 'Register company', exact: true }).click();
    await page.getByLabel('Company name', { exact: true }).fill(SUPPLIER.company);
    await page.getByLabel('Contact name', { exact: true }).fill(SUPPLIER.contact);
    await page.getByLabel('City (optional)', { exact: true }).fill(SUPPLIER.city);
    await page.getByLabel('Email', { exact: true }).fill(SUPPLIER.email);
    await page.getByLabel('Phone with country code').fill(SUPPLIER.phone);
    await page.getByRole('checkbox', { name: 'Pure Cotton', exact: true }).check();
    await page.getByLabel('Choose password', { exact: true }).fill(SUPPLIER.password);
    await page.getByLabel('Repeat password', { exact: true }).fill(SUPPLIER.password);
    await page.getByRole('button', { name: 'Request approval', exact: true }).click();
    await expect(notice(page, 'Registration saved.')).toBeVisible();

    // The purchase manager is told, and finds it under Suppliers.
    await inboxShows(pervaiz, SUPPLIER.company);
    await homeShows(pervaiz, SUPPLIER.company);
    await pervaiz.goto('/#/procurement/suppliers');
    const card = pervaiz.locator('.erp-record').filter({ has: pervaiz.getByRole('heading', { name: SUPPLIER.company }) });
    await card.getByRole('button', { name: 'Review supplier access' }).click();
    await card.getByLabel('Verification details (optional)').fill('Company and contact checked by phone');
    await card.getByRole('checkbox', { name: 'I verified the company, contact and selected yarn categories.' }).check();
    await card.getByRole('button', { name: 'Save decision' }).click();
    await expect(card.locator('.erp-status')).toContainText('Approved');
    await homeClear(pervaiz, SUPPLIER.company);
  });

  await test.step('the buyer registers on the buyer portal; the sales manager activates it', async () => {
    const page = buyer.page;
    await page.goto('/#/buyer');
    await page.getByRole('button', { name: 'Register company', exact: true }).click();
    await page.getByLabel('Company name', { exact: true }).fill(BUYER.company);
    await page.getByLabel('City (optional)', { exact: true }).fill(BUYER.city);
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await page.getByLabel('Contact name', { exact: true }).fill(BUYER.contact);
    await page.getByLabel('Email', { exact: true }).fill(BUYER.email);
    await page.getByLabel('Phone with country code').fill(BUYER.phone);
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await page.getByLabel('Choose password', { exact: true }).fill(BUYER.password);
    await page.getByLabel('Repeat password', { exact: true }).fill(BUYER.password);
    await page.getByRole('button', { name: 'Request approval', exact: true }).click();
    await expect(notice(page, 'Registration saved.')).toBeVisible();

    await inboxShows(sana, BUYER.company);
    await homeShows(sana, BUYER.company);
    await sana.locator('.home-action').getByRole('button').filter({ hasText: BUYER.company }).click();
    await sana.getByRole('button', { name: 'Review buyer' }).click();
    await sana.getByRole('button', { name: 'Save decision' }).click();
    await expect(notice(sana, 'Buyer status saved.')).toBeVisible();
    await homeClear(sana, BUYER.company);
    // The buyer is in: the portal opens on its own company.
    await page.getByRole('button', { name: 'Buyer sign in', exact: true }).click();
    await portalSignIn(page, BUYER.email, BUYER.password);
    await expect(page.getByRole('heading', { level: 1, name: BUYER.company })).toBeVisible();
  });

  // ── 3. Buying: price request, bid, order, shipment, arrival ──────────────────────────────────────────────────────────
  let rfqReference = '', poReference = '', arrival = '';
  await test.step('the purchase manager asks for prices; both cotton suppliers get it, the portal one bids', async () => {
    await navTab(pervaiz, 'Buying').click();
    await pervaiz.getByRole('button', { name: 'Ask for prices', exact: true }).click();
    // The first price request: nothing to start from, so every field is open and typed.
    await pervaiz.getByLabel('Price request title', { exact: true }).fill(`${MATERIAL}, January`);
    await pervaiz.getByLabel('Yarn category', { exact: true }).selectOption({ label: 'Pure Cotton' });
    await pervaiz.getByLabel('Specifications (count, composition, quality)', { exact: true }).fill('Combed ring-spun cotton, count 30/1, 8.5% moisture at most');
    await pervaiz.getByLabel('Required quantity', { exact: true }).fill('1000');
    await pervaiz.getByLabel('Delivery location', { exact: true }).fill('FAZ Textile, Karachi');
    await pervaiz.getByLabel('Bid deadline (PKT)', { exact: true }).fill(pkt(2));
    await pervaiz.getByLabel('Requested delivery (PKT)', { exact: true }).fill(pkt(9));
    const summary = pervaiz.locator('.id-summary');
    await expect(summary).toContainText('Quantity1,000 kg');
    // The supplier brought in from Excel and the one that registered: both approved for cotton.
    await expect(summary).toContainText(/To2 approved suppliers/);
    await expect(summary).toContainText('Noor Spinning');
    await expect(summary).toContainText(SUPPLIER.company);
    await pervaiz.getByRole('button', { name: 'Send to 2 suppliers', exact: true }).click();
    await expect(notice(pervaiz, 'Sent to 2 suppliers.')).toBeVisible();
    const { rfqs } = await get<{ rfqs: { reference: string; status: string; recipient_count: number; quantity_milli: number }[] }>(pervaiz, '/erp/procurement');
    expect(rfqs).toEqual([expect.objectContaining({ status: 'open', recipient_count: 2, quantity_milli: 1_000_000 })]);
    rfqReference = rfqs[0].reference;

    // The supplier sees it waiting for a price and sends PKR 1,215.50 a kg.
    const page = supplier.page;
    await page.reload();
    await portalSignIn(page, SUPPLIER.email, SUPPLIER.password);
    await expect(page.locator('.portal-head')).toContainText('1 price request needs your price');
    await page.getByRole('list', { name: 'Price requests' }).getByRole('button', { name: new RegExp(`${MATERIAL}, January`) }).click();
    await page.getByRole('button', { name: 'Give price', exact: true }).click();
    await page.getByLabel('Price per kg (PKR)').fill('1215.50');
    // The portal writes whole rupees without the .00 the staff screens show; the amount is the same.
    await expect(page.locator('p.portal-next')).toHaveText(/^Order total at this price:\sPKR\s12,15,500(\.00)?$/);
    await page.getByRole('button', { name: 'Send price' }).click();
    await expect(notice(page, 'Price sent to the factory.')).toBeVisible();
  });

  await test.step('the purchase manager is told of the bid and accepts it; the supplier sees the order', async () => {
    await inboxShows(pervaiz, SUPPLIER.company);
    await navTab(pervaiz, 'Buying').click();
    await pervaiz.getByRole('group', { name: 'Buying stages', exact: true }).getByRole('button', { name: /^Bids/ }).click();
    const row = pervaiz.getByRole('list', { name: 'Bids', exact: true }).getByRole('button').filter({ hasText: SUPPLIER.company });
    await expect(row).toContainText('PKR 1,215.50 / kg');
    await row.click();
    const form = pervaiz.getByRole('form', { name: 'Accept this bid' });
    await expect(form.locator('.pd-standing')).toHaveText('The only bid on offer so far.');
    const summary = form.locator('.id-summary');
    await expect(summary).toContainText(`From${SUPPLIER.company}`);
    await expect(summary).toContainText(`Goods1,000 kg${MATERIAL}, January`);
    await expect(summary).toContainText('RatePKR 1,215.50 / kg');
    await expect(summary).toContainText('TotalPKR 12,15,500.00');
    await form.getByRole('button', { name: 'Accept and order', exact: true }).click();
    const ordered = notice(pervaiz, new RegExp(`^Ordered 1,000 kg from ${SUPPLIER.company} at PKR 1,215.50 a kg\\. Purchase order (PO-\\S+)\\.$`));
    await expect(ordered).toBeVisible();
    poReference = (/(PO-\S+)\.$/.exec((await ordered.textContent())!.trim()))![1];

    const page = supplier.page;
    await page.reload();
    await expect(page.locator('.portal-head')).toContainText('1 order is ready to send');
    await page.locator('.split-tabs').getByRole('button', { name: /^Orders/ }).click();
    await page.getByRole('list', { name: 'Orders' }).getByRole('button', { name: new RegExp(poReference) }).click();
    await page.getByRole('button', { name: 'Send goods', exact: true }).click();
    await expect(page.getByText('Remaining to dispatch: 1,000 kg')).toBeVisible();
    await page.getByLabel('Bill of lading number').fill('FSD-BL-25012');
    await page.getByLabel('Shipping carrier').fill('TCS Cargo');
    await page.getByRole('button', { name: 'Save dispatch notice' }).click();
    await expect(notice(page, 'Shipment recorded.')).toBeVisible();
  });

  await test.step('the purchase manager is told it is on the way and registers its arrival', async () => {
    await inboxShows(pervaiz, poReference);
    await navTab(pervaiz, 'Buying').click();
    await pervaiz.getByRole('group', { name: 'Buying stages', exact: true }).getByRole('button', { name: /^Arriving/ }).click();
    await pervaiz.getByRole('list', { name: 'Arriving', exact: true }).getByRole('button').filter({ hasText: '1,000 kg' }).click();
    const form = pervaiz.getByRole('form', { name: 'Register arrival' });
    await expect(form.locator('.ui-choice.is-selected')).toContainText('All that is due: 1,000 kg');
    // The factory's one material is chosen for them. The first arrival has no earlier number to follow, so it starts at
    // LOT-0001 and says so (25 Dec: it used to be empty and typed).
    await expect(form.getByLabel('Material', { exact: true }).locator('option:checked')).toHaveText(`${MATERIAL}, CC-30`);
    arrival = 'LOT-0001';
    await expect(form.getByLabel('Lot reference', { exact: true })).toHaveValue(arrival);
    await expect(form).toContainText('Your first lot number. Change it if your factory numbers lots another way.');
    const summary = form.locator('.id-summary');
    await expect(summary).toContainText(`Arrival${arrival}Your first lot number.`);
    await expect(summary).toContainText(`Goods1,000 kg${MATERIAL}`);
    await expect(summary).toContainText(`From${SUPPLIER.company}Bill of lading FSD-BL-25012`);
    await form.getByRole('button', { name: 'Register arrival', exact: true }).click();
    await expect(notice(pervaiz, `Arrival ${arrival} registered: 1,000 kg of ${MATERIAL}. The quality inspectors are told it is ready to inspect.`)).toBeVisible();
    // The supplier's portal says the factory has it.
    await supplier.page.reload();
    await supplier.page.locator('.split-tabs').getByRole('button', { name: /^Shipments/ }).click();
    await expect(supplier.page.getByRole('list', { name: 'Shipments' }).getByRole('button').filter({ hasText: 'FSD-BL-25012' })).toContainText('Received by the factory');
  });

  // ── 4. Quality: the inspector checks it, the supervisor confirms ──────────────────────────────────────────────────────
  const qasim = await open('Qasim');
  const saima = await open('Saima');
  let lotId = '', inspectionId = '';
  await test.step('the inspector is told it is ready, passes 962.5 kg and rejects 37.5 kg', async () => {
    await inboxShows(qasim, arrival);
    await homeShows(qasim, arrival);
    await qasim.locator('nav.live-bottom-nav > *').nth(3).click(); // Home, Arrival QC, Scan, To inspect, More
    await qasim.locator('.split-row').filter({ hasText: arrival }).click();
    const tiles = qasim.locator('.id-outcome .ui-choice');
    await expect(tiles.first()).toContainText('Accept all 1,000 kg');
    await tiles.nth(1).click();
    await qasim.getByLabel('Rejected (kg)', { exact: true }).fill('37.5');
    await expect(qasim.locator('.id-count')).toContainText('Accepted: 962.5 kg');
    await qasim.locator('.id-photo input[type=file]').first().setInputFiles(photo);
    await qasim.getByLabel('Issue (or type your own)').fill('Weak yarn');
    await qasim.locator('.id-severity .ui-choice').filter({ hasText: 'Major' }).click();
    await qasim.getByLabel('Describe the rejected goods').fill('Breaks under hand test on 3 cartons');
    const summary = qasim.locator('.id-summary');
    await expect(summary).toContainText('Accepted962.5 kg');
    await expect(summary).toContainText('Rejected37.5 kgWeak yarn, Major');
    await qasim.locator('.id-send').click();
    await expect(notice(qasim, `Sent to the supervisor. ${arrival}: 962.5 kg accepted, 37.5 kg rejected.`)).toBeVisible();
    const { inspections } = await get<{ inspections: { id: string; lot_id: string; status: string; accepted_milli: number; rejected_milli: number }[] }>(qasim, '/erp/qc/inspections?mine=1');
    expect(inspections).toEqual([expect.objectContaining({ status: 'submitted', accepted_milli: 962_500, rejected_milli: 37_500 })]);
    inspectionId = inspections[0].id;
    await homeClear(qasim, arrival);
  });

  await test.step('the supervisor is told, accepts the report and confirms the rejection; the claim is to the paisa', async () => {
    await inboxShows(saima, arrival);
    await homeShows(saima, arrival);
    await saima.goto('/#/reviews');
    const row = saima.getByRole('list', { name: 'Inspections to review' }).getByRole('button').filter({ hasText: arrival });
    await expect(row).toContainText('962.5 kgaccepted');
    await row.click();
    const record = saima.locator('.split-record');
    await expect(record.locator('.split-facts')).toContainText('962.5 kg');
    await expect(record.locator('.split-facts')).toContainText('37.5 kg');
    // 37.5 kg at PKR 1,215.50 a kg.
    await expect(record.locator('.split-facts')).toContainText('PKR 45,581.25');
    await record.getByRole('button', { name: 'Accept report', exact: true }).click();
    await saima.getByRole('dialog', { name: 'Confirm with your PIN' }).getByLabel('Your 4-digit PIN', { exact: true }).fill(pinOf('Saima'));
    await expect(notice(saima, 'Report accepted')).toBeVisible();
    await record.getByRole('button', { name: 'Confirm rejection' }).click();
    await saima.getByRole('dialog', { name: 'Confirm with your PIN' }).getByLabel('Your 4-digit PIN', { exact: true }).fill(pinOf('Saima'));
    await expect(notice(saima, 'Rejection confirmed. A claim was raised.')).toBeVisible();
    const { lots } = await get<{ lots: { id: string; batch: string }[] }>(saima, '/workspace');
    lotId = lots.find(lot => lot.batch === arrival)!.id;
    expect(await grams(saima, lotId, 'raw')).toBe(962_500);
    // The claim on the supplier waits for the admin to settle, for the same amount.
    const { claims } = await get<{ claims: { inspection_id: string; calculated_minor: number; status: string }[] }>(anas, '/erp/qc/claims');
    expect(claims).toEqual([expect.objectContaining({ inspection_id: inspectionId, calculated_minor: 4_558_125 })]);
    await homeShows(anas, `Claim raised${arrival}`);
    // The admin is told it passed; the notice opens the batch with its 962.5 kg, though Anas's phone has been open
    // since before the batch existed.
    await inboxShows(anas, 'QC passed: ready for production');
    await anas.getByRole('region', { name: 'Notifications' }).getByRole('button').filter({ hasText: 'QC passed: ready for production' }).click();
    await expect(anas.locator('#live-main')).toContainText(arrival);
    await expect(anas.locator('#live-main')).toContainText('962.5');
    // Home's week: 1,000 kg arrived today and 962.5 kg passed QC.
    await anas.goto('/#/dashboard');
    await expect(anas.locator('.hf-week')).toContainText('Passed QC962.5kg');
    await expect(anas.locator('.hf-week')).toContainText('Received1,000kg');
  });

  // ── 5. The floor: production and finished yarn ───────────────────────────────────────────────────────────────────────
  await test.step('the supervisor sends the 962.5 kg to production and records 940.25 kg finished', async () => {
    await homeShows(saima, `Ready for productionBatch ${arrival}`);
    await saima.locator('.home-action').getByRole('button', { name: new RegExp(`To production: Batch ${arrival}`) }).click();
    const sheet = saima.locator('dialog.to-production[open]');
    await expect(sheet.locator('.ui-choice.is-selected')).toContainText('All 962.5 kg');
    await expect(sheet.locator('.id-summary')).toContainText('To production962.5 kg');
    await expect(sheet.locator('.id-summary')).toContainText('Left in raw stock0 kg');
    await sheet.getByRole('button', { name: 'Send to production', exact: true }).click();
    await expect(notice(saima, `Sent. 962.5 kg of batch ${arrival} is now in production.`)).toBeVisible();
    expect(await grams(saima, lotId, 'raw')).toBe(0);
    expect(await grams(saima, lotId, 'wip')).toBe(962_500);

    await saima.locator('.home-action').getByRole('button', { name: new RegExp(`Record finished: Batch ${arrival}`) }).click();
    await expect(sheet).toContainText('In production now: 962.5 kg');
    await sheet.getByLabel('Or type the finished kg').fill('940.25');
    await expect(sheet.locator('.id-summary')).toContainText('Finished940.25 kg');
    await expect(sheet.locator('.id-summary')).toContainText('Still in production22.25 kg');
    await sheet.getByRole('button', { name: 'Record finished yarn', exact: true }).click();
    await expect(notice(saima, `Recorded. 940.25 kg of batch ${arrival} is now finished stock, ready to dispatch.`)).toBeVisible();
    expect(await grams(saima, lotId, 'wip')).toBe(22_250);
    expect(await grams(saima, lotId, 'finished')).toBe(940_250);
  });

  // ── 6. Selling: the buyer asks, the sales manager quotes, the buyer accepts, the invoice is issued ────────────────────
  const BUYER_PO = 'AK-PO-101';
  let invoiceNumber = '', invoiceId = '';
  await test.step('the buyer asks for a quote on the portal; the sales manager is told and quotes it', async () => {
    const page = buyer.page;
    await page.reload();
    await page.getByRole('button', { name: 'Ask for a quote' }).click();
    await page.getByLabel('Your PO reference').fill(BUYER_PO);
    await page.getByLabel('Specifications', { exact: true }).fill(`${MATERIAL}, raw white, on paper cones`);
    await page.getByLabel('Quantity', { exact: true }).fill('600');
    await page.getByLabel('Your payment terms').fill('Net 30 days after delivery');
    await page.getByRole('button', { name: 'Send to the factory' }).click();
    await expect(notice(page, 'Purchase order submitted to the factory.')).toBeVisible();

    await inboxShows(sana, BUYER_PO);
    await homeShows(sana, BUYER_PO);
    await sana.locator('.home-action').getByRole('button').filter({ hasText: BUYER_PO }).click();
    const form = sana.getByRole('form', { name: 'Quote for this request' });
    // A first order from this buyer: no last price to start from, so the rate is typed. The material is the one the
    // buyer's request names (25 Dec: it was "Not assigned" until "Change other terms" was opened).
    await form.getByLabel('Rate per kg, PKR').fill('1480.75');
    const summary = form.locator('.id-summary');
    await expect(summary).toContainText(`Material${MATERIAL}Named in ${BUYER.company}'s request`);
    // 600 kg at PKR 1,480.75 = PKR 8,88,450.00; GST 18% = PKR 1,59,921.00.
    await expect(summary).toContainText('TotalPKR 10,48,371.00');
    await expect(summary).toContainText('PKR 8,88,450.00 + GST 18%');
    await expect(summary).toContainText(`Material${MATERIAL}`);
    await form.getByRole('button', { name: 'Send quote', exact: true }).click();
    await expect(notice(sana, `Quote sent to ${BUYER.company}: PKR 1,480.75 a kg`)).toBeVisible();
  });

  await test.step('the buyer accepts the quote on the portal; the sales manager is told and issues the invoice', async () => {
    const page = buyer.page;
    await page.reload();
    const quote = page.getByRole('list', { name: 'Quotes to approve' }).getByRole('button', { name: new RegExp(`Quote for ${BUYER_PO}`) });
    await expect(quote).toContainText('Waiting for your approval');
    await quote.click();
    await page.getByRole('button', { name: 'Review and approve' }).click();
    await page.getByRole('checkbox', { name: /I accept these specifications/ }).check();
    await page.getByRole('button', { name: 'Approve and confirm the order' }).click();
    // 25 Dec bug: the buyer was told "Order confirmed and invoice issued" though the invoice waits on the sales manager.
    await expect(notice(page, 'Approved. The factory confirms the order and sends its invoice here.')).toBeVisible();
    await page.locator('.split-tabs').getByRole('button', { name: /^Invoices/ }).click();
    await expect(page.getByRole('list', { name: 'Invoices' })).toHaveCount(0);

    // 25 Dec bug: the sales manager was not told (Home said "Nothing needs you right now"); now it waits on Home and in
    // the inbox until the invoice is issued.
    await inboxShows(sana, 'Quote accepted: issue the invoice');
    await homeShows(sana, BUYER_PO);
    await homeShows(sana, 'Quote accepted: issue the invoice');
    await navTab(sana, 'Invoices').click();
    await sana.locator('.sd-accepted').getByRole('link').filter({ hasText: BUYER_PO }).click();
    const form = sana.getByRole('form', { name: 'Issue the invoice' });
    await expect(form.locator('.id-summary')).toContainText('TotalPKR 10,48,371.00');
    await expect(form.locator('.id-summary')).toContainText('PKR 8,88,450.00 + GST PKR 1,59,921.00');
    await form.getByRole('button', { name: 'Issue invoice', exact: true }).click();
    const issued = notice(sana, /^Invoice (INV-\S+) issued for PKR 10,48,371\.00\.$/);
    await expect(issued).toBeVisible();
    invoiceNumber = /(INV-\S+) issued/.exec((await issued.textContent())!)![1];
    const sales = await get<{ invoices: { id: string; number: string; total_minor: number; outstanding_minor: number }[] }>(sana, '/erp/sales');
    expect(sales.invoices).toEqual([expect.objectContaining({ number: invoiceNumber, total_minor: 104_837_100, outstanding_minor: 104_837_100 })]);
    invoiceId = sales.invoices[0].id;
    await homeClear(sana, 'Quote accepted');

    // The buyer sees the same invoice and the same amount owed.
    await page.reload();
    await page.locator('.split-tabs').getByRole('button', { name: /^Invoices/ }).click();
    await page.getByRole('list', { name: 'Invoices' }).getByRole('button', { name: new RegExp(invoiceNumber) }).click();
    await expect(page.getByText(/PKR\s10,48,371(\.00)? still to pay/)).toBeVisible();
  });

  // ── 7. Dispatch: the clerk asks, the sales manager approves with the PIN, the truck leaves and arrives ─────────────────
  const danish = await open('Danish');
  let dispatchId = '';
  await test.step('the dispatch clerk asks to send the 600 kg from the batch', async () => {
    await danish.goto('/#/dashboard');
    await danish.locator('.home-loads').getByRole('link', { name: 'New dispatch', exact: true }).click();
    const form = danish.getByRole('form', { name: 'New dispatch request' });
    await form.locator('.ui-choice').filter({ hasText: `${BUYER.company}: 600 kg to send` }).click();
    // 940.25 kg finished, none claimed yet.
    await expect(form).toContainText(`From batch ${arrival}: 940.25 kg finished and free.`);
    await expect(form.locator('.id-outcome .ui-choice.is-selected').last()).toContainText('All 600 kg left on the sale');
    // The first load for this buyer: no truck is known yet, so it goes without one and the truck is added when it comes
    // (25 Dec: it used to be typed here).
    await expect(form.getByLabel('Vehicle', { exact: true })).toHaveValue('');
    await expect(form).toContainText('Not known yet? Leave it empty and add it later, on the truck screen when the truck comes.');
    const summary = form.locator('.id-summary');
    await expect(summary).toContainText(`Load600 kg${MATERIAL}, batch ${arrival}`);
    await expect(summary).toContainText('TruckAdd laterOn the truck screen, when the truck comes');
    await expect(summary).toContainText(/nothing left after it/);
    await form.getByRole('button', { name: 'Request approval', exact: true }).click();
    await expect(notice(danish, `Sent for approval: 600 kg for ${BUYER.company}. The sales manager decides next.`)).toBeVisible();
    const { dispatches } = await get<{ dispatches: { id: string; status: string; grams: number; lot_id: string }[] }>(danish, '/erp/dispatch');
    expect(dispatches).toEqual([expect.objectContaining({ status: 'pending_approval', grams: 600_000, lot_id: lotId })]);
    dispatchId = dispatches[0].id;
  });

  await test.step('the sales manager is told and approves it with the PIN; the clerk sends the truck and confirms delivery', async () => {
    await inboxShows(sana, 'Dispatch needs approval');
    await homeShows(sana, 'Dispatch needs approval');
    await sana.locator('.home-action').getByRole('button').filter({ hasText: 'Dispatch needs approval' }).click();
    const summary = sana.locator('.id-summary');
    await expect(summary).toContainText('You are approving');
    await expect(summary).toContainText('Load600 kg');
    await expect(summary).toContainText('Nothing overdue');
    await sana.getByRole('button', { name: 'Approve dispatch', exact: true }).click();
    await sana.getByRole('dialog', { name: 'Confirm with your PIN' }).getByLabel('Your 4-digit PIN', { exact: true }).fill(pinOf('Sana'));
    await expect(notice(sana, /approved/i)).toBeVisible();

    await inboxShows(danish, 'Dispatch approved');
    await homeShows(danish, 'Dispatch approved');
    await danish.locator('.home-action').getByRole('button').filter({ hasText: 'Dispatch approved' }).click();
    const form = danish.getByRole('form', { name: 'Record dispatch' });
    await expect(form.locator('.ui-choice.is-selected')).toContainText('All of it: 600 kg');
    // The truck has come: it is named here, and goes on the gate pass.
    await expect(form.getByLabel('Vehicle', { exact: true })).toHaveValue('');
    await expect(form).toContainText('No truck named yet. Type it now: it goes on the gate pass.');
    await form.getByLabel('Vehicle', { exact: true }).fill('LES-4521');
    await form.getByLabel('Transporter', { exact: true }).fill('Daewoo Cargo');
    const sending = form.locator('.id-summary');
    await expect(sending).toContainText('TruckLES-4521Daewoo Cargo');
    await expect(sending).toContainText('Load600 kg');
    await expect(sending).toContainText(`To${BUYER.company}`);
    // 940.25 kg less 600 kg, to the gram.
    await expect(sending).toContainText(`Finished stock after340.25 kgin batch ${arrival}`);
    await form.getByRole('button', { name: 'Mark dispatched', exact: true }).click();
    await expect(notice(danish, `Sent. 600 kg for ${BUYER.company} left on LES-4521.`)).toBeVisible();
    expect(await grams(danish, lotId, 'finished')).toBe(340_250);

    // The buyer sees it on the way.
    await buyer.page.reload();
    await buyer.page.locator('.split-tabs').getByRole('button', { name: /^Orders/ }).click();
    await expect(buyer.page.getByRole('list', { name: 'Orders' }).getByRole('button').filter({ hasText: 'On the way: confirm when it arrives' })).toHaveCount(1);

    await danish.goto('/#/dashboard');
    const way = danish.locator('.home-loads').getByRole('link', { name: new RegExp(`^${BUYER.company}: 600 kg on the way`) });
    await expect(way).toContainText('LES-4521');
    await way.click();
    const proof = danish.getByRole('form', { name: 'Confirm delivery' });
    await proof.getByRole('button', { name: 'Signed challan back', exact: true }).click();
    await expect(proof.locator('.id-summary')).toContainText(`Delivered600 kgto ${BUYER.company}`);
    await proof.getByRole('button', { name: 'Mark delivered', exact: true }).click();
    await expect(notice(danish, `Delivered: 600 kg to ${BUYER.company}.`)).toBeVisible();
    const { dispatches } = await get<{ dispatches: { id: string; status: string; grams: number }[] }>(danish, '/erp/dispatch');
    expect(dispatches).toEqual([expect.objectContaining({ id: dispatchId, status: 'delivered', grams: 600_000 })]);
    await buyer.page.reload();
    await buyer.page.locator('.split-tabs').getByRole('button', { name: /^Orders/ }).click();
    await buyer.page.getByRole('list', { name: 'Orders' }).getByRole('button').first().click();
    await expect(buyer.page.getByText('Delivered. Nothing to do on this order.')).toBeVisible();
    // 25 Dec gap: the order showed PKR 8,88,450 as its total beside an invoice of PKR 10,48,371.00. Now it says the
    // price is before GST and shows the invoice's GST and total with GST, to the paisa.
    const fact = (label: string) => buyer.page.locator('.portal-record .ui-key-facts > div').filter({ has: buyer.page.locator('dt').getByText(label, { exact: true }) }).locator('dd');
    await expect(fact('Before GST')).toHaveText(/^PKR\s8,88,450(\.00)?$/);
    await expect(fact('GST 18%')).toHaveText(/^PKR\s1,59,921(\.00)?$/);
    await expect(fact('Total with GST')).toHaveText(/^PKR\s10,48,371(\.00)?$/);
    // Stock on every screen: 22.25 kg still in production and 340.25 kg finished, 362.5 kg in all. Another phone that
    // was already open catches up when it comes back to the foreground (25 Dec: it waited for the next 30 s read).
    for (const page of [anas, saima]) {
      await page.goto('/#/inventory');
      await backToApp(page);
      await expect(page.locator('#live-main')).toContainText(`Batch ${arrival}`);
      await expect(page.locator('#live-main')).toContainText('362.5 kg', { timeout: 5_000 });
    }
    await anas.goto('/#/dashboard');
    const where = anas.locator('.home-figures').filter({ hasText: 'Where the yarn is' });
    await expect(where).toContainText('In production22.25kg');
    await expect(where).toContainText('Finished340.25kg');
    expect(await grams(anas, lotId, 'wip') + await grams(anas, lotId, 'finished')).toBe(362_500);
  });

  // ── 8. Money: the sales manager records part of the payment; the buyer sees it ──────────────────────────────────────
  await test.step('the sales manager records PKR 6,00,000.50; the buyer portal shows the payment and the same balance', async () => {
    await navTab(sana, 'Invoices').click();
    await sana.getByRole('list', { name: 'Invoices' }).getByRole('button').filter({ hasText: invoiceNumber }).click();
    const form = sana.getByRole('form', { name: 'Record payment' });
    await expect(form.locator('.ui-choice.is-selected')).toContainText('The full balance: PKR 10,48,371.00');
    await form.locator('.ui-choice').filter({ hasText: 'Part of it' }).click();
    await form.getByLabel('Amount received, PKR').fill('600000.50');
    await expect(form.locator('.id-summary')).toContainText('Left to collectPKR 4,48,370.50');
    await form.getByRole('button', { name: 'Save payment', exact: true }).click();
    await expect(notice(sana, 'Payment of PKR 6,00,000.50 recorded. PKR 4,48,370.50 is left to collect.')).toBeVisible();
    const sales = await get<{ invoices: { id: string; outstanding_minor: number }[]; invoicePayments: { invoice_id: string; amount_minor: number }[] }>(sana, '/erp/sales');
    expect(sales.invoices.find(row => row.id === invoiceId)!.outstanding_minor).toBe(44_837_050);
    expect(sales.invoicePayments.filter(row => row.invoice_id === invoiceId).map(row => row.amount_minor)).toEqual([60_000_050]);

    const page = buyer.page;
    await page.reload();
    await page.locator('.split-tabs').getByRole('button', { name: /^Invoices/ }).click();
    await page.getByRole('list', { name: 'Invoices' }).getByRole('button', { name: new RegExp(invoiceNumber) }).click();
    await expect(page.getByRole('region', { name: 'Payments received' })).toContainText(/6,00,000\.50/);
    await expect(page.getByText(/PKR\s4,48,370\.50 still to pay/)).toBeVisible();
  });

  // ── 9. The owner's Analytics agrees with what each person entered ───────────────────────────────────────────────────
  await test.step('the owner\'s Analytics shows the kg passed and rejected, dispatched and the money owed', async () => {
    await anas.goto('/#/analytics');
    await expect(anas.locator('#ak-q-quality .ak-takeaway')).toBeVisible();
    await expect(anas.locator('.ak-q[aria-busy="true"]')).toHaveCount(0);
    const quality = anas.locator('#ak-q-quality');
    await expect(quality.locator('.ak-figure')).toHaveText('96% passed');
    await expect(quality.locator('.ak-figure-sub')).toHaveText('962.5 kg passed, 37.5 kg rejected, of 1,000 kg checked');
    await expect(anas.locator('#ak-q-suppliers').getByRole('listitem').filter({ hasText: SUPPLIER.company })).toContainText('37.5 kg');
    await expect(anas.locator('#ak-q-dispatch .ak-figure')).toHaveText('600 kg dispatched');
    const money = anas.locator('#ak-q-money');
    await expect(money.locator('.ak-figure')).toHaveText('PKR 4,48,370.50');
    await expect(money.locator('.ak-note')).toContainText('invoiced PKR 10,48,371, collected PKR 6,00,000.50');
    await expect(anas.locator('.ak-glance-tile').filter({ hasText: 'Stock on hand' })).toContainText('362.5 kg');
    // The CSV the owner downloads: the same rupees and paisa.
    const [download] = await Promise.all([anas.waitForEvent('download'), money.getByRole('button', { name: /^Download CSV/ }).click()]);
    const rows = readFileSync((await download.path())!, 'utf8').replace(/^\ufeff/, '').trim().split('\r\n');
    expect(rows).toHaveLength(2);
    expect(rows[1].split(',').slice(0, 3)).toEqual([BUYER.company, invoiceNumber, 'PKR']);
    expect(rows[1].split(',')[5]).toBe('448370.5');

  });

  } catch (error) {
    // While writing the journey: every phone's page as text (JOURNEY_DUMP=1).
    if (process.env.JOURNEY_DUMP) for (const [index, person] of people.entries()) await person.page.locator('body').ariaSnapshot().then(text => writeFileSync(`/tmp/journey-dump-${index}.txt`, `${person.page.url()}\n${text}`)).catch(() => {});
    throw error;
  } finally {
    for (const person of people) await person.context.close();
  }
});
