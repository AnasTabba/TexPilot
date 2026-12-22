import { test, expect, type Page } from '@playwright/test';
import { apiPost, origin, seededLot, signIn, signOutAs } from './helpers';

// An idle lock signs the person out. When the same person signs back in, the form they had open comes back with what
// they typed; another person on the same phone never sees it, and a PIN is never kept. The idle minutes run on
// Playwright's clock, as in idle-lock.spec.ts.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });

const addPerson = (page: Page) => page.getByRole('form', { name: 'Add a person' });
const kept = (page: Page) => page.evaluate(() => JSON.stringify(sessionStorage));

async function lock(page: Page) {
  await page.clock.fastForward('15:05');
  await expect(page.getByText('Locked because nobody used it for 15 minutes')).toBeVisible();
}
async function unlock(page: Page, pin = '2468') {
  await page.getByLabel('4-digit PIN', { exact: true }).fill(pin);
  await expect(page.getByText('Locked because nobody used it for 15 minutes')).toHaveCount(0);
}
async function startAddPerson(page: Page, name: string) {
  await page.goto('/#/team');
  await page.getByRole('button', { name: 'Add a person', exact: true }).click();
  await addPerson(page).getByLabel('Name', { exact: true }).fill(name);
}

test('the same person gets the open form and its text back after an idle lock; another person does not', async ({ page }) => {
  await page.clock.install();
  await signIn(page);
  await startAddPerson(page, 'Bilal Draft');
  await lock(page);
  await unlock(page);
  await expect(addPerson(page).getByLabel('Name', { exact: true })).toHaveValue('Bilal Draft');

  // Locked again; this time someone else signs in on the same phone.
  await lock(page);
  await page.getByRole('button', { name: 'Not Anas?' }).click();
  await page.getByRole('button', { name: /^Fahad\b/ }).click();
  await page.getByLabel('4-digit PIN', { exact: true }).fill('2468');
  await page.goto('/#/team');
  await expect(page.getByRole('button', { name: 'Add a person', exact: true })).toBeVisible();
  await expect(addPerson(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Add a person', exact: true }).click();
  await expect(addPerson(page).getByLabel('Name', { exact: true })).toHaveValue('');
  // Deleted, not just hidden: nothing of Anas's draft is left in this tab.
  expect(await kept(page)).not.toContain('Bilal Draft');
});

test('a PIN typed into an open form is never kept', async ({ page }) => {
  await page.clock.install();
  await signIn(page);
  await startAddPerson(page, 'Bilal Draft');
  // One screen since 22 Dec: the PIN fields sit under the name and role.
  await addPerson(page).getByLabel('4-digit PIN', { exact: true }).fill('1357');
  await addPerson(page).getByLabel('Type it again').fill('1357');
  const stored = await kept(page);
  expect(stored).toContain('Bilal Draft');
  expect(stored).not.toContain('1357');
  await lock(page);
  await unlock(page);
  await expect(addPerson(page).getByLabel('4-digit PIN', { exact: true })).toHaveValue('');
  await expect(addPerson(page).getByLabel('Type it again')).toHaveValue('');
});

test('Cancel deletes the draft', async ({ page }) => {
  await signIn(page);
  await startAddPerson(page, 'Bilal Draft');
  expect(await kept(page)).toContain('Bilal Draft');
  await addPerson(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(addPerson(page)).toHaveCount(0);
  expect(await kept(page)).not.toContain('Bilal Draft');
  await page.getByRole('button', { name: 'Add a person', exact: true }).click();
  await expect(addPerson(page).getByLabel('Name', { exact: true })).toHaveValue('');
});

// The production sheet comes back after the lock with the note typed in it, and with the stock as it is now.
async function openFinishSheet(page: Page) {
  const { lot } = await seededLot(page, 'LOT-1023');
  await page.goto(`/#/inventory/${lot.id}`);
  await page.getByRole('button', { name: 'Mark finished', exact: true }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Record finished yarn' });
  await expect(sheet).toContainText('2,100 kg');
  await sheet.getByLabel('Note (optional)').fill('Cones counted twice');
  return { lot, sheet };
}

test('an open production sheet and its note come back for the same person after an idle lock', async ({ page }) => {
  await page.clock.install();
  await signIn(page);
  const { sheet } = await openFinishSheet(page);
  await lock(page);
  await unlock(page);
  await expect(sheet).toBeVisible();
  await expect(sheet.getByLabel('Note (optional)')).toHaveValue('Cones counted twice');
});

test('a production sheet is not reopened on stock that moved on while the phone was locked', async ({ page }) => {
  await page.clock.install();
  await signIn(page);
  const { lot, sheet } = await openFinishSheet(page);
  await lock(page);
  // While the phone is locked, another admin finishes the whole batch from another device.
  expect((await page.request.post('/api/auth/login', { data: { name: 'Fahad', pin: '2468' }, headers: { Origin: origin } })).ok()).toBeTruthy();
  const finished = await page.request.post('/api/erp/stock/finish', { data: { id: crypto.randomUUID(), lotId: lot.id, grams: 2100000, interventionReason: 'Finished on the other line' }, headers: { Origin: origin } });
  expect(finished.ok(), await finished.text()).toBeTruthy();
  await unlock(page);
  await expect(page.getByRole('button', { name: 'Sign out Anas' })).toBeVisible();
  await expect(sheet).toHaveCount(0);
});

// A previewed report keeps its request id across the lock: a send whose answer was lost, sent again after the lock, saves one report.
test('a daily report sent again after an idle lock reuses its request id', async ({ page }) => {
  await page.clock.install();
  await signIn(page, 'Saima');
  await page.goto('/#/report');
  // Today's items load as the page opens (22 Dec: no "Check items" step).
  const send = page.getByRole('button', { name: 'Send report', exact: true });
  await expect(send).toBeVisible();
  // The first send reaches the server, but its answer never arrives.
  const ids: string[] = [];
  await page.route('**/api/erp/stock/reports', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    ids.push(JSON.parse(route.request().postData() || '{}').id);
    if (ids.length === 1) { await route.fetch(); await route.abort('connectionreset'); } else await route.fallback();
  });
  await send.click();
  await expect(page.getByRole('alert').first()).toBeVisible();
  await lock(page);
  await unlock(page);
  await send.click();
  await expect(page.getByText('Report submitted and saved.')).toBeVisible();
  expect(ids).toHaveLength(2);
  expect(ids[1]).toBe(ids[0]);
});

// A kept choice that is no longer on the list (a buyer suspended while the phone was locked) is not restored: the select
// would show the first approved buyer while the form still held the suspended one.
test('a new invoice restored after an idle lock never keeps a buyer suspended meanwhile', async ({ page }) => {
  await page.clock.install();
  await signIn(page, 'Sana');
  const staff = { headers: { Origin: origin } };
  for (const [company, email] of [['Alpha Knits', 'alpha@example.com'], ['Beta Mills', 'beta@example.com']]) {
    const registered = await page.request.post('/api/buyer/register', { data: { company, contactName: 'Ali Raza', email, phone: '+923001234567', city: 'Lahore', password: 'Str0ng-pass-1234' }, ...staff });
    expect(registered.ok(), await registered.text()).toBeTruthy();
  }
  const buyers = async () => (await (await page.request.get('/api/erp/sales/buyers/summary')).json()).buyers as { id: string; name: string; version: number }[];
  for (const buyer of await buyers()) expect((await page.request.post('/api/erp/sales/buyers/review', { data: { id: buyer.id, status: 'active', version: buyer.version }, ...staff })).ok()).toBeTruthy();
  const alpha = 'Alpha Knits', beta = 'Beta Mills';
  await page.goto('/#/invoices');
  await page.getByRole('button', { name: 'New invoice', exact: true }).click();
  const form = page.getByRole('form', { name: 'New invoice' });
  await form.getByLabel('Buyer', { exact: true }).selectOption({ label: beta });
  await lock(page);
  // While the phone is locked, Beta Mills is suspended from another device.
  expect((await page.request.post('/api/auth/login', { data: { name: 'Sana', pin: '2468' }, ...staff })).ok()).toBeTruthy();
  const suspended = (await buyers()).find(buyer => buyer.name === beta)!;
  expect((await page.request.post('/api/erp/sales/buyers/review', { data: { id: suspended.id, status: 'suspended', version: suspended.version, reason: 'Payments overdue for months' }, ...staff })).ok()).toBeTruthy();
  await unlock(page);
  await expect(form).toBeVisible();
  const alphaId = (await buyers()).find(buyer => buyer.name === alpha)!.id;
  await expect(form.getByLabel('Buyer', { exact: true })).toHaveValue(alphaId);
  await form.getByLabel('Quantity', { exact: true }).fill('5');
  await form.getByLabel(/^Rate per unit/).fill('1200');
  const sent = page.waitForRequest(request => request.method() === 'POST' && request.url().includes('/invoices/generate'));
  await form.getByRole('button', { name: 'Issue invoice', exact: true }).click();
  expect(JSON.parse((await sent).postData() || '{}').buyerId).toBe(alphaId);
});

// Tabs share one session, so an idle lock in another tab ends this one's too. It is still an idle lock here: the same
// person's PIN pad, and the open form comes back. (It used to count as a sign-out elsewhere and delete this tab's drafts.)
test('an idle lock in another tab keeps this tab\'s open form for the same person', async ({ page, context }) => {
  await signIn(page);
  await startAddPerson(page, 'Bilal Draft');
  // The other tab opens after the idle time and locks at once.
  await page.evaluate(() => localStorage.setItem('yarnflow.lastActive', String(Date.now() - 20 * 60_000)));
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.getByText('Locked because nobody used it for 15 minutes')).toBeVisible();
  await page.bringToFront();
  await expect(page.getByText('Locked because nobody used it for 15 minutes')).toBeVisible();
  await unlock(page);
  await expect(addPerson(page).getByLabel('Name', { exact: true })).toHaveValue('Bilal Draft');
});

// An active buyer, and a locked invoice to it for 100 kg of the seeded cotton (finished stock of LOT-1024), made as Sana.
async function invoiceForCotton(page: Page) {
  const staff = { headers: { Origin: origin } };
  expect((await page.request.post('/api/auth/login', { data: { name: 'Sana', pin: '2468' }, ...staff })).ok()).toBeTruthy();
  const registered = await page.request.post('/api/buyer/register', { data: { company: 'Alpha Knits', contactName: 'Ali Raza', email: 'alpha@example.com', phone: '+923001234567', city: 'Lahore', password: 'Str0ng-pass-1234' }, ...staff });
  expect(registered.ok(), await registered.text()).toBeTruthy();
  const buyer = ((await (await page.request.get('/api/erp/sales/buyers/summary')).json()).buyers as { id: string; version: number }[])[0];
  expect((await page.request.post('/api/erp/sales/buyers/review', { data: { id: buyer.id, status: 'active', version: buyer.version }, ...staff })).ok()).toBeTruthy();
  const { lot } = await seededLot(page, 'LOT-1024');
  const issued = await apiPost<{ invoice: { id: string }; order: { id: string } }>(page, '/erp/sales/invoices/generate', {
    id: crypto.randomUUID(), buyerId: buyer.id, productId: lot.product_id, quantity: 100, unit: 'kg', rateMinor: 120000, currency: 'PKR', paymentTerms: 'Net 30 days', creditDays: 30,
  });
  return { buyerId: buyer.id, lot, invoiceId: issued.invoice.id, orderId: issued.order.id };
}
const logOut = async (page: Page) => { expect((await page.request.post('/api/auth/logout', { headers: { Origin: origin } })).ok()).toBeTruthy(); };

// Each form on a record keeps its own draft: saving one never deletes another's, even when they sit side by side.
test('recording a payment keeps the credit note typed on the same invoice', async ({ page }) => {
  const { invoiceId } = await invoiceForCotton(page);
  await logOut(page);
  await signIn(page, 'Sana');
  await page.goto(`/#/invoices/${invoiceId}`);
  await page.getByRole('button', { name: 'Issue credit note', exact: true }).click();
  const credit = page.getByRole('form', { name: 'Credit note' });
  await credit.getByLabel(/^Credit amount/).fill('10');
  await credit.getByLabel('Reason', { exact: true }).fill('Two cones were wet on arrival');
  // The payment form is open on the invoice (22 Dec); a part payment takes the amount.
  const payment = page.getByRole('form', { name: 'Record payment' });
  await payment.locator('.ui-choice').filter({ hasText: 'Part of it' }).click();
  await payment.getByLabel(/^Amount received/).fill('1000');
  await payment.getByRole('button', { name: 'Save payment', exact: true }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'PKR 1,000.00' })).toBeVisible();
  expect(await kept(page)).toContain('Two cones were wet on arrival');
});

// A credit note is a money decision (SECURITY.md 3.4): the form says how much can still be credited, and the PIN is asked again.
test('issuing a credit note asks for the PIN again and says how much is still owed', async ({ page }) => {
  const { invoiceId } = await invoiceForCotton(page);
  await logOut(page);
  await signIn(page, 'Sana');
  await page.goto(`/#/invoices/${invoiceId}`);
  await page.getByRole('button', { name: 'Issue credit note', exact: true }).click();
  const credit = page.getByRole('form', { name: 'Credit note' });
  await expect(credit).toContainText('what is still owed. You confirm with your PIN.');
  await credit.getByLabel(/^Credit amount/).fill('10');
  await credit.getByLabel('Reason', { exact: true }).fill('Two cones were wet on arrival');
  await credit.getByRole('button', { name: 'Issue credit note', exact: true }).click();
  const pinSheet = page.getByRole('dialog', { name: 'Confirm with your PIN' });
  await pinSheet.getByLabel('Your 4-digit PIN', { exact: true }).fill('1357');
  await expect(pinSheet.getByRole('alert')).toHaveText('That PIN is not right. Try again.');
  await pinSheet.getByLabel('Your 4-digit PIN', { exact: true }).fill('2468');
  await expect(pinSheet).toBeHidden();
  await expect(page.locator('.erp-record').filter({ hasText: 'PKR 10.00' })).toContainText('Two cones were wet on arrival');
});

test('sending a stock issue keeps the vehicle typed into the same dispatch', async ({ page }) => {
  const { lot, orderId } = await invoiceForCotton(page);
  const staff = { headers: { Origin: origin } };
  expect((await page.request.post('/api/auth/login', { data: { name: 'Danish', pin: '2468' }, ...staff })).ok()).toBeTruthy();
  const requested = await apiPost<{ dispatch: { id: string }; requestId: string }>(page, '/erp/dispatch', { id: crypto.randomUUID(), orderId, lotId: lot.id, quantityMilli: 100000, grams: 100000, cartons: 0, cones: 0 });
  expect((await page.request.post('/api/auth/login', { data: { name: 'Sana', pin: '2468' }, ...staff })).ok()).toBeTruthy();
  await apiPost(page, '/erp/dispatch/requests/decide', { requestId: requested.requestId, decision: 'approve', pin: '2468' });
  await logOut(page);
  await signIn(page, 'Danish');
  await page.goto(`/#/dispatches/all/${requested.dispatch.id}`);
  await page.getByRole('form', { name: 'Record dispatch' }).getByLabel('Vehicle', { exact: true }).fill('LES-4471');
  await page.getByText('Raise a stock issue').click();
  const issue = page.getByRole('form', { name: 'Stock shortage or mismatch' });
  await issue.getByLabel('Difference (kg)').fill('2');
  await issue.getByLabel('Describe the mismatch').fill('Two cartons short at loading');
  await issue.getByRole('button', { name: 'Send issue to supervisor', exact: true }).click();
  await expect(page.getByText('Stock issue sent to the supervisor.')).toBeVisible();
  expect(await kept(page)).toContain('LES-4471');
});

// A rating keeps its request id across the lock, as the daily report does: a send whose answer was lost, sent again
// after the lock, saves one rating.
test('a buyer rating sent again after an idle lock reuses its request id', async ({ page }) => {
  await page.clock.install();
  const { buyerId } = await invoiceForCotton(page);
  await logOut(page);
  await signIn(page, 'Sana');
  await page.goto(`/#/buyers/all/${buyerId}`);
  // Rate buyer is an active buyer's main action (22 Dec).
  await page.getByRole('button', { name: 'Rate buyer', exact: true }).click();
  const form = page.getByRole('form', { name: 'Rate buyer' });
  for (const row of ['Payment terms followed', 'Communication', 'Orders as agreed']) await form.getByRole('group', { name: row }).getByRole('button', { name: '4 of 5 stars', exact: true }).click();
  const ids: string[] = [];
  await page.route('**/api/erp/buyer-ratings', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    ids.push(JSON.parse(route.request().postData() || '{}').id);
    if (ids.length === 1) { await route.fetch(); await route.abort('connectionreset'); } else await route.fallback();
  });
  await form.getByRole('button', { name: 'Save rating', exact: true }).click();
  await expect(form.getByRole('alert').first()).toBeVisible();
  await lock(page);
  await unlock(page);
  await form.getByRole('button', { name: 'Save rating', exact: true }).click();
  await expect(page.getByText('Rating saved.')).toBeVisible();
  expect(ids).toHaveLength(2);
  expect(ids[1]).toBe(ids[0]);
});

// Tabs share one session. A sign-out in another tab while this one is locked still deletes this tab's drafts.
test('an explicit sign-out in another tab deletes this locked tab\'s drafts', async ({ page, context }) => {
  await signIn(page);
  await startAddPerson(page, 'Bilal Draft');
  await page.evaluate(() => localStorage.setItem('yarnflow.lastActive', String(Date.now() - 20 * 60_000)));
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.getByText('Locked because nobody used it for 15 minutes')).toBeVisible();
  await page.bringToFront();
  await expect(page.getByText('Locked because nobody used it for 15 minutes')).toBeVisible();
  expect(await kept(page)).toContain('Bilal Draft');
  // The same person opens the other tab and signs out there.
  await other.bringToFront();
  await unlock(other);
  other.once('dialog', dialog => void dialog.accept());
  await signOutAs(other);
  await expect(other.getByRole('button', { name: /^Anas\b/ })).toBeVisible();
  await expect.poll(() => kept(page)).not.toContain('Bilal Draft');
});

// Safe retries (SECURITY.md 3.11): the dispatch clerk's two creates keep one request id per form until it is saved. A
// send whose answer was lost, sent again after the lock, reaches the server with the same id and is saved once.
async function lostThenResent(page: Page, url: string, send: () => Promise<void>, done: () => Promise<void>) {
  const ids: string[] = [];
  await page.route(url, async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    ids.push(JSON.parse(route.request().postData() || '{}').id);
    if (ids.length === 1) { await route.fetch(); await route.abort('connectionreset'); } else await route.fallback();
  });
  await send();
  await expect(page.getByRole('alert').first()).toBeVisible();
  await lock(page);
  await unlock(page);
  await send();
  await done();
  await page.unroute(url);
  expect(ids).toHaveLength(2);
  expect(ids[1]).toBe(ids[0]);
  return ids[0];
}

test('a new dispatch sent again after an idle lock is requested once', async ({ page }) => {
  await page.clock.install();
  const { orderId, lot } = await invoiceForCotton(page);
  await logOut(page);
  await signIn(page, 'Danish');
  await page.goto('/#/new-dispatch');
  const form = page.getByRole('form', { name: 'New dispatch request' });
  // The sale is a big choice; the batch with free finished stock is picked for it (22 Dec). Part of it: 40 kg.
  await form.locator('.ui-choice').first().click();
  await expect(form).toContainText(`From batch ${lot.batch}`);
  await form.locator('.ui-choice').filter({ hasText: 'Part of it' }).click();
  await form.getByLabel('Kg on this load').fill('40');
  const id = await lostThenResent(page, '**/api/erp/dispatch', () => form.getByRole('button', { name: 'Request approval', exact: true }).click(),
    () => expect(page).toHaveURL(/#\/dispatches/));
  const dispatches = (await (await page.request.get('/api/erp/dispatch')).json()).dispatches as { id: string; sales_order_id: string; lot_id: string; grams: number }[];
  expect(dispatches.filter(row => row.sales_order_id === orderId).map(row => row.id)).toEqual([id]);
  expect(dispatches.find(row => row.id === id)).toEqual(expect.objectContaining({ lot_id: lot.id, grams: 40000 }));
});

test('a stock issue sent again after an idle lock is raised once, and the next issue is a new one', async ({ page }) => {
  await page.clock.install();
  const { lot, orderId } = await invoiceForCotton(page);
  const staff = { headers: { Origin: origin } };
  expect((await page.request.post('/api/auth/login', { data: { name: 'Danish', pin: '2468' }, ...staff })).ok()).toBeTruthy();
  const requested = await apiPost<{ dispatch: { id: string } }>(page, '/erp/dispatch', { id: crypto.randomUUID(), orderId, lotId: lot.id, quantityMilli: 100000, grams: 100000 });
  await logOut(page);
  await signIn(page, 'Danish');
  await page.goto(`/#/dispatches/all/${requested.dispatch.id}`);
  await page.getByText('Raise a stock issue').click();
  const issue = page.getByRole('form', { name: 'Stock shortage or mismatch' });
  await issue.getByLabel('Difference (kg)').fill('2');
  await issue.getByLabel('Describe the mismatch').fill('Two cartons short at loading');
  const send = () => issue.getByRole('button', { name: 'Send issue to supervisor', exact: true }).click();
  const first = await lostThenResent(page, '**/api/erp/dispatch/stock-issues', send, () => expect(page.getByText('Stock issue sent to the supervisor.')).toBeVisible());
  // A second, different issue on the same dispatch is a new request.
  const sent = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/api/erp/dispatch/stock-issues'));
  await issue.getByLabel('Difference (kg)').fill('1');
  await issue.getByLabel('Describe the mismatch').fill('One more carton wet');
  await send();
  expect(JSON.parse((await sent).postData() || '{}').id).not.toBe(first);
  await expect(page.getByText('Stock issue sent to the supervisor.')).toBeVisible();
});

// The sales manager's stock question on a buyer request keeps its request id the same way.
test('a stock question sent again after an idle lock is asked once', async ({ page }) => {
  await page.clock.install();
  await invoiceForCotton(page);
  const staff = { headers: { Origin: origin } };
  expect((await page.request.post('/api/buyer/login', { data: { email: 'alpha@example.com', password: 'Str0ng-pass-1234' }, ...staff })).ok()).toBeTruthy();
  const rfq = await page.request.post('/api/buyer/pos', { data: { id: crypto.randomUUID(), reference: 'AK-PO-77', specifications: 'Combed cotton Ne 30/1, 200 kg', quantityMilli: 200000, unit: 'kg', requestedDeliveryAt: Date.now() + 21 * 86400000, paymentTerms: 'Net 30 days' }, ...staff });
  expect(rfq.ok(), await rfq.text()).toBeTruthy();
  const rfqId = (await rfq.json()).po.id as string;
  await logOut(page);
  await signIn(page, 'Sana');
  await page.goto(`/#/buyer-rfqs/all/${rfqId}`);
  await page.getByRole('button', { name: 'Ask supervisor', exact: true }).click();
  const form = page.getByRole('form', { name: 'Stock availability question' });
  await form.getByLabel('Question', { exact: true }).fill('Can we ship 200 kg of this by the 10th?');
  const id = await lostThenResent(page, '**/api/erp/stock/queries', () => form.getByRole('button', { name: 'Send to supervisor', exact: true }).click(),
    () => expect(page.getByText('Stock question sent to the supervisor.')).toBeVisible());
  expect((await page.request.get('/api/erp/stock/queries').then(r => r.json())).queries.map((q: { id: string }) => q.id)).toEqual([id]);
});
