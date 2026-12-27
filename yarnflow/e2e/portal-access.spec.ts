import { test, expect, type Page } from '@playwright/test';
import { origin, signIn } from './helpers';

// "Give portal access" (src/PortalAccess.tsx, server/portal-access.mjs, SECURITY.md 3.2b): a buyer or supplier brought in
// from a list gets its portal login from the factory. The app makes the starting password and shows it once, after the
// decision PIN; it is never kept in the phone's storage; the company must choose its own password at the first sign-in.
// And registering again under that company's name is refused, so no second record appears.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });

const staff = { headers: { Origin: origin } };
const stored = (page: Page) => page.evaluate(() => JSON.stringify(sessionStorage) + JSON.stringify(localStorage));
async function importAs(page: Page, kind: 'buyers' | 'suppliers', body: object) {
  expect((await page.request.post('/api/auth/login', { data: { name: 'Anas', pin: '2468' }, ...staff })).ok()).toBeTruthy();
  const answer = await page.request.post(`/api/erp/import/${kind}`, { data: { id: crypto.randomUUID(), ...body }, ...staff });
  expect(answer.status(), await answer.text()).toBe(201);
  const id = (await answer.json())[kind === 'buyers' ? 'buyer' : 'supplier'].id as string;
  await page.request.post('/api/auth/logout', staff);
  return id;
}
/** Give the login from the open record: the form, then the PIN sheet; returns the starting password shown. */
async function giveLogin(page: Page, email: string) {
  const panel = page.locator('.pa-panel');
  await expect(panel).toContainText('No portal login yet.');
  await panel.getByRole('button', { name: 'Give portal access', exact: true }).click();
  await expect(panel.getByLabel('Sign-in email')).toHaveValue(email);
  await panel.getByRole('button', { name: 'Make the login', exact: true }).click();
  const pinSheet = page.getByRole('dialog', { name: 'Confirm with your PIN' });
  await pinSheet.getByLabel('Your 4-digit PIN', { exact: true }).fill('2468');
  const shown = panel.locator('output.pa-password');
  await expect(shown).toBeVisible();
  const starting = (await shown.textContent())!.trim();
  expect(starting).toMatch(/^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/);
  // Nothing on the phone keeps it: not a kept draft, not local storage.
  expect(await stored(page)).not.toContain(starting);
  await expect(panel).toContainText('Shown only now.');
  await panel.getByRole('button', { name: 'Done, I gave it', exact: true }).click();
  await expect(shown).toHaveCount(0);
  await expect(panel).toContainText(`Login for ${email}. Waiting for the first sign-in`);
  return starting;
}
async function portalSignIn(page: Page, email: string, password: string) {
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

test('a buyer from a list: the sales manager gives the login, the buyer must choose a password first, registering again is refused', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const buyerId = await importAs(page, 'buyers', { name: 'Ali Traders', contactName: 'Ali Khan', email: 'ali@traders.test', city: 'Faisalabad' });
  await signIn(page, 'Sana');
  await page.goto(`/#/buyers/all/${buyerId}`);
  const starting = await giveLogin(page, 'ali@traders.test');
  // The audit trail and every answer since carry no password.
  const view = await page.request.get(`/api/erp/portal-access/buyers/${buyerId}`);
  expect(await view.text()).not.toContain(starting);

  const buyer = await context.newPage();
  await buyer.setViewportSize({ width: 390, height: 844 });
  await buyer.goto('/#/buyer');
  await portalSignIn(buyer, 'ali@traders.test', starting);
  // The portal stays shut until the buyer chooses a password of their own.
  await expect(buyer.getByRole('heading', { name: 'Choose your own password' })).toBeVisible();
  await expect(buyer.getByRole('button', { name: 'Sign out', exact: true })).toHaveCount(0);
  expect((await buyer.request.get('/api/buyer/me')).status()).toBe(401);
  // Too short and not the same: the app's own list says both (no browser bubble), takes the focus, links to each field,
  // and marks both fields invalid. Nothing is sent.
  const newPassword = buyer.getByLabel('New password', { exact: true }), newAgain = buyer.getByLabel('New password again', { exact: true });
  let sent = 0;
  buyer.on('request', request => { if (request.url().endsWith('/api/buyer/password')) sent++; });
  await newPassword.fill('short');
  await newAgain.fill('shorter');
  await newAgain.press('Enter');
  const problems = buyer.locator('.live-problems');
  await expect(problems).toBeFocused();
  await expect(problems).toContainText('Check these 2 things before saving:');
  await expect(newPassword).toHaveAttribute('aria-invalid', 'true');
  await expect(newAgain).toHaveAttribute('aria-invalid', 'true');
  await problems.getByRole('button', { name: 'The two passwords are not the same. Type the same password twice.' }).click();
  await expect(newAgain).toBeFocused();
  // Each fix drops its line at once; a fixed field is no longer marked.
  await newPassword.fill('ali traders own password');
  await expect(problems).toContainText('Check this before saving:');
  await expect(newPassword).not.toHaveAttribute('aria-invalid', 'true');
  expect(sent).toBe(0);
  await newAgain.fill('ali traders own password');
  await expect(problems).toHaveCount(0);
  await buyer.getByRole('button', { name: 'Save my password', exact: true }).click();
  await expect(buyer.getByText('Your own password is saved. Use it from now on.')).toBeVisible();
  await expect(buyer.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
  expect(await stored(buyer)).not.toContain('ali traders own password');
  // Signed out, the starting password no longer works; their own does, straight into the portal.
  await buyer.getByRole('button', { name: 'Sign out', exact: true }).click();
  await portalSignIn(buyer, 'ali@traders.test', starting);
  await expect(buyer.getByRole('alert')).toContainText('That email and password do not match.');
  await portalSignIn(buyer, 'ali@traders.test', 'ali traders own password');
  await expect(buyer.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
  await expect(buyer.getByRole('heading', { name: 'Choose your own password' })).toHaveCount(0);

  // The sales manager now sees the company's own login, with nothing left to give.
  await page.reload();
  await expect(page.locator('.pa-panel')).toContainText('Signs in as ali@traders.test with the company’s own password.');
  await expect(page.locator('.pa-panel').getByRole('button')).toHaveCount(0);

  // Registering again under the same company name (any case or spacing) is refused with what to do instead.
  const again = await page.request.post('/api/buyer/register', { data: { company: 'ALI  traders', contactName: 'Someone', email: 'new@ali.test', phone: '+923001234567', city: 'Lahore', password: 'a long password 123' }, ...staff });
  expect(again.status()).toBe(409);
  expect((await again.json()).error).toBe('This company is already set up with the factory. Ask the factory sales team for your portal login.');
  const names = (await (await page.request.get('/api/erp/sales/buyers/summary')).json()).buyers.map((b: { name: string }) => b.name.toLowerCase());
  expect(names.filter((n: string) => n.replace(/\s+/g, ' ') === 'ali traders')).toHaveLength(1);
});

test('a supplier from a list, in Urdu: the purchase manager gives the login; the forced change reads in Urdu; a second registration is refused on the form', async ({ page, context }) => {
  const supplierId = await importAs(page, 'suppliers', { name: 'Noor Spinning', contactName: 'Noor Ahmed', email: 'noor@spinning.test', categories: ['cotton'] });
  await signIn(page, 'Pervaiz');
  await page.goto('/#/procurement/suppliers');
  const record = page.locator(`#pb-supplier-${supplierId}`);
  // The purchase manager opens the panel from the record.
  await record.getByRole('button', { name: 'Portal login', exact: true }).click();
  const starting = await giveLogin(page, 'noor@spinning.test');

  const supplier = await context.newPage();
  await supplier.goto('/#/supplier');
  await portalSignIn(supplier, 'noor@spinning.test', starting);
  await expect(supplier.getByRole('heading', { name: 'Choose your own password' })).toBeVisible();
  // The same screen in Urdu.
  await supplier.getByRole('button', { name: 'اردو' }).click();
  await expect(supplier.getByRole('heading', { name: 'اپنا پاس ورڈ چنیں' })).toBeVisible();
  await expect(supplier.getByRole('button', { name: 'میرا پاس ورڈ محفوظ کریں' })).toBeVisible();
  await supplier.getByLabel('نیا پاس ورڈ', { exact: true }).fill('noor spinning own password');
  await supplier.getByLabel('نیا پاس ورڈ دوبارہ', { exact: true }).fill('noor spinning own password');
  await supplier.getByRole('button', { name: 'میرا پاس ورڈ محفوظ کریں' }).click();
  await expect(supplier.getByText('آپ کا اپنا پاس ورڈ محفوظ ہو گیا۔ آئندہ یہی استعمال کریں۔')).toBeVisible();
  await expect(supplier.getByRole('button', { name: 'سائن آؤٹ' })).toBeVisible();
  await supplier.getByRole('button', { name: 'سائن آؤٹ' }).click();

  // Registering the same company again on the form: refused in Urdu, and no second record.
  await supplier.getByRole('button', { name: 'کمپنی رجسٹر کریں', exact: true }).click();
  await supplier.getByLabel('کمپنی کا نام', { exact: true }).fill('noor spinning');
  await supplier.getByLabel('رابطے کا نام', { exact: true }).fill('Someone Else');
  await supplier.getByLabel('ای میل', { exact: true }).fill('other@noor.test');
  await supplier.getByLabel('ملکی کوڈ کے ساتھ فون').fill('+923001234567');
  await supplier.getByRole('checkbox').first().check();
  await supplier.getByLabel('پاس ورڈ منتخب کریں', { exact: true }).fill('a long password 123');
  await supplier.getByLabel('پاس ورڈ دوبارہ درج کریں', { exact: true }).fill('a long password 123');
  await supplier.getByRole('button', { name: 'منظوری کی درخواست کریں', exact: true }).click();
  await expect(supplier.getByRole('alert')).toContainText('یہ کمپنی پہلے سے فیکٹری کے ساتھ درج ہے۔');
  const suppliers = (await (await page.request.get('/api/erp/suppliers')).json()).suppliers as { name: string }[];
  expect(suppliers.filter(s => s.name.toLowerCase() === 'noor spinning')).toHaveLength(1);
});

test('the sales manager cannot give a supplier a login, and a lost answer sent again shows a new starting password', async ({ page }) => {
  const buyerId = await importAs(page, 'buyers', { name: 'Hina Knits', contactName: 'Hina', email: 'hina@knits.test' });
  const supplierId = await importAs(page, 'suppliers', { name: 'Zed Mills', email: 'zed@mills.test', categories: ['cotton'] });
  await signIn(page, 'Sana');
  const refused = await page.request.post('/api/erp/portal-access/suppliers', { data: { id: crypto.randomUUID(), supplierId, email: 'zed@mills.test', pin: '2468' }, ...staff });
  expect(refused.status()).toBe(403);
  await page.goto(`/#/buyers/all/${buyerId}`);
  const panel = page.locator('.pa-panel');
  await panel.getByRole('button', { name: 'Give portal access', exact: true }).click();
  // The first answer is lost on the way back; pressing again sends the same request id and gets a new password.
  const ids: string[] = [];
  await page.route('**/api/erp/portal-access/buyers', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    ids.push(JSON.parse(route.request().postData() || '{}').id);
    if (ids.length === 1) { await route.fetch(); await route.abort('connectionreset'); } else await route.fallback();
  });
  await panel.getByRole('button', { name: 'Make the login', exact: true }).click();
  const pinSheet = page.getByRole('dialog', { name: 'Confirm with your PIN' });
  await pinSheet.getByLabel('Your 4-digit PIN', { exact: true }).fill('2468');
  await expect(panel.getByRole('alert').first()).toBeVisible();
  await panel.getByRole('button', { name: 'Make the login', exact: true }).click();
  await pinSheet.getByLabel('Your 4-digit PIN', { exact: true }).fill('2468');
  await expect(panel.locator('output.pa-password')).toBeVisible();
  await expect(panel).toContainText('New starting password');
  expect(ids).toHaveLength(2);
  expect(ids[1]).toBe(ids[0]);
  const starting = (await panel.locator('output.pa-password').textContent())!.trim();
  const login = await page.request.post('/api/buyer/login', { data: { email: 'hina@knits.test', password: starting }, ...staff });
  expect((await login.json()).mustChangePassword).toBe(true);
});

// Reset (SECURITY.md 3.2c): a company that chose its own password and forgot it. Only an admin sees "Reset password";
// the PIN sheet confirms it; the new starting password is shown once and kept nowhere on the phone; the company is
// signed out everywhere, its old password stops working and the new one forces a change, like a first sign-in.
test('an admin resets a buyer’s forgotten portal password: shown once, the buyer is signed out and must choose a new one', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const buyerId = await importAs(page, 'buyers', { name: 'Sara Weaves', contactName: 'Sara Ali', email: 'sara@weaves.test', city: 'Multan' });
  await signIn(page, 'Anas');
  const given = await page.request.post('/api/erp/portal-access/buyers', { data: { id: crypto.randomUUID(), buyerId, email: 'sara@weaves.test', pin: '2468', interventionReason: 'Sales manager is away today' }, ...staff });
  expect(given.status(), await given.text()).toBe(201);
  const first = (await given.json()).startingPassword as string;

  // The buyer moves to its own password and is in the portal.
  const buyer = await context.newPage();
  await buyer.setViewportSize({ width: 390, height: 844 });
  expect((await buyer.request.post('/api/buyer/login', { data: { email: 'sara@weaves.test', password: first }, ...staff })).ok()).toBeTruthy();
  expect((await buyer.request.post('/api/buyer/password', { data: { currentPassword: first, newPassword: 'sara weaves own password' }, ...staff })).ok()).toBeTruthy();
  await buyer.goto('/#/buyer');
  await expect(buyer.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();

  // The admin opens the buyer: the login uses the company's own password, with a Reset action that says what it does.
  await page.goto(`/#/buyers/all/${buyerId}`);
  const panel = page.locator('.pa-panel');
  await expect(panel).toContainText('Signs in as sara@weaves.test with the company’s own password.');
  await expect(panel).toContainText('Its current password stops working at once');
  const resetButton = panel.getByRole('button', { name: 'Reset password', exact: true });
  expect((await resetButton.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await resetButton.click();
  await expect(panel.getByRole('form', { name: 'Reset portal password' })).toBeVisible();
  await panel.getByLabel('Why you are resetting it', { exact: true }).fill('Sara called; the company forgot its password');
  await panel.getByRole('button', { name: 'Reset and make a starting password', exact: true }).click();
  const pinSheet = page.getByRole('dialog', { name: 'Confirm with your PIN' });
  await pinSheet.getByLabel('Your 4-digit PIN', { exact: true }).fill('2468');
  const shown = panel.locator('output.pa-password');
  await expect(shown).toBeVisible();
  await expect(panel).toContainText('Password reset. New starting password');
  await expect(panel).toContainText('Their old password no longer works');
  const starting = (await shown.textContent())!.trim();
  expect(starting).toMatch(/^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/);
  expect(await stored(page)).not.toContain(starting);
  await panel.getByRole('button', { name: 'Done, I gave it', exact: true }).click();
  await expect(shown).toHaveCount(0);
  await expect(panel).toContainText('Login for sara@weaves.test. Waiting for the first sign-in');
  await expect(panel.getByRole('button', { name: 'Reset password', exact: true })).toHaveCount(0);
  // The activity record names who reset whom, never the password.
  const audit = await page.request.get(`/api/erp/admin/audit?objectType=buyer&objectId=${buyerId}`);
  expect(audit.ok(), await audit.text()).toBeTruthy();
  const trail = await audit.text();
  expect(trail).toContain('buyer.portal_access_reset');
  expect(trail).toContain('Sara called; the company forgot its password');
  expect(trail).not.toContain(starting);

  // The buyer's session ended; the old password is refused; the new one asks for a password of their own first.
  expect((await buyer.request.get('/api/buyer/me')).status()).toBe(401);
  await buyer.reload();
  await portalSignIn(buyer, 'sara@weaves.test', 'sara weaves own password');
  await expect(buyer.getByRole('alert')).toContainText('That email and password do not match.');
  await portalSignIn(buyer, 'sara@weaves.test', starting);
  await expect(buyer.getByRole('heading', { name: 'Choose your own password' })).toBeVisible();
  await buyer.getByLabel('New password', { exact: true }).fill('sara weaves second password');
  await buyer.getByLabel('New password again', { exact: true }).fill('sara weaves second password');
  await buyer.getByRole('button', { name: 'Save my password', exact: true }).click();
  await expect(buyer.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
});

test('the reset reads in Urdu, and the sales manager sees no reset action', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const buyerId = await importAs(page, 'buyers', { name: 'Nadia Prints', contactName: 'Nadia', email: 'nadia@prints.test' });
  await signIn(page, 'Sana');
  const given = await page.request.post('/api/erp/portal-access/buyers', { data: { id: crypto.randomUUID(), buyerId, email: 'nadia@prints.test', pin: '2468' }, ...staff });
  const first = (await given.json()).startingPassword as string;
  const buyer = await context.newPage();
  expect((await buyer.request.post('/api/buyer/login', { data: { email: 'nadia@prints.test', password: first }, ...staff })).ok()).toBeTruthy();
  expect((await buyer.request.post('/api/buyer/password', { data: { currentPassword: first, newPassword: 'nadia prints own password' }, ...staff })).ok()).toBeTruthy();
  await buyer.close();
  // The sales manager can give logins but not take a company's chosen password away: no button, and the route refuses.
  await page.goto(`/#/buyers/all/${buyerId}`);
  await expect(page.locator('.pa-panel')).toContainText('with the company’s own password');
  await expect(page.locator('.pa-panel').getByRole('button')).toHaveCount(0);
  const refused = await page.request.post('/api/erp/portal-access/buyers/reset', { data: { id: crypto.randomUUID(), buyerId, pin: '2468', interventionReason: 'Trying it anyway' }, ...staff });
  expect(refused.status()).toBe(403);
  await page.request.post('/api/auth/logout', staff);

  // The admin, in Urdu.
  await signIn(page, 'Anas');
  await page.evaluate(() => localStorage.setItem('yf-language', 'ur'));
  await page.goto(`/#/buyers/all/${buyerId}`);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ur');
  const panel = page.locator('.pa-panel');
  await expect(panel).toContainText('کمپنی اپنا پاس ورڈ بھول گئی؟');
  await panel.getByRole('button', { name: 'پاس ورڈ ری سیٹ کریں', exact: true }).click();
  await panel.getByLabel('آپ اسے کیوں ری سیٹ کر رہے ہیں', { exact: true }).fill('Nadia ne phone kiya, password bhool gayi');
  await panel.getByRole('button', { name: 'ری سیٹ کریں اور ابتدائی پاس ورڈ بنائیں', exact: true }).click();
  await page.getByRole('dialog').getByRole('textbox').first().fill('2468');
  await expect(panel.locator('output.pa-password')).toBeVisible();
  await expect(panel).toContainText('پاس ورڈ ری سیٹ ہو گیا۔ نیا ابتدائی پاس ورڈ');
  // The last day for the new password, inside that Urdu sentence, is an Urdu date (not "30 Dec 2026, 14:15").
  const sentence = panel.locator('p').filter({ hasText: 'تک نیا پاس ورڈ چنیں گے' });
  await expect(sentence).toHaveText(/(جنوری|فروری|مارچ|اپریل|مئی|جون|جولائی|اگست|ستمبر|اکتوبر|نومبر|دسمبر)/);
  await expect(sentence).not.toHaveText(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/);
});
