import { expect, test, type Page } from '@playwright/test';
import { origin } from './helpers';

// The admin's Security view (SECURITY.md 3.12) on a phone: after five wrong PINs for Saima, the admin finds it from
// More, reads today's counts and who is locked in plain words, filters to locks, opens the lock and follows its link
// straight to Saima's new-PIN form in Team. In Urdu the same screen reads right to left. Nobody else can reach it.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });

const staff = { headers: { Origin: origin } };
async function wrongPins(page: Page, name: string, times: number) {
  for (let i = 0; i < times; i++) expect((await page.request.post('/api/auth/login', { data: { name, pin: '9753' }, ...staff })).ok()).toBeFalsy();
}
async function signInAs(page: Page, name: string) {
  await page.goto('/');
  await page.locator('ul.tp-people:not(.is-loading) button').filter({ hasText: name }).first().click();
  await page.locator('.tp-pin-input').first().fill('2468');
  await expect(page.locator('nav.live-bottom-nav')).toBeVisible();
}

test('an admin sees wrong sign-in PINs and the lock, and the lock links to the new-PIN form', async ({ page }) => {
  await wrongPins(page, 'Saima', 5);
  await signInAs(page, 'Anas');
  await page.locator('nav.live-bottom-nav').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('navigation', { name: 'More sections' }).getByRole('button', { name: 'Security', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Security', level: 1 })).toBeVisible();
  // Sign-ins count first and are ordinary: Anas's here, and the test server's own (its reset signs Anas in once to add
  // the demo stock). The wrong PINs and the lock are what matter.
  await expect(page.locator('.sec-summary')).toContainText('Today: 2 sign-ins, 5 wrong PINs at sign-in, 1 account locked.');
  const locked = page.getByRole('list', { name: 'Locked now' });
  await expect(locked).toContainText('Saima');
  await expect(locked).toContainText(/Locked for about [1-5] more minutes?/);
  const list = page.getByRole('list', { name: 'Security events' });
  await expect(list.getByRole('button', { name: /Wrong PIN at sign-in/ })).toHaveCount(5);

  await page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Locks', exact: true }).click();
  await expect(page).toHaveURL(/#\/security\/locks$/);
  await expect(list.getByRole('button')).toHaveCount(1);
  await list.getByRole('button', { name: /Account locked/ }).click();
  const record = page.getByRole('region', { name: 'Selected record' });
  await expect(record.getByRole('heading', { name: 'Account locked', level: 2 })).toBeVisible();
  await expect(record).toContainText('Saima’s account locked for 5 minutes after 5 wrong PINs.');
  await expect(record.getByRole('heading', { name: 'If this looks wrong' })).toBeVisible();
  // Nothing on the page shows a PIN.
  await expect(page.locator('body')).not.toContainText('9753');
  await record.getByRole('link', { name: 'Set a new PIN for Saima' }).click();
  await expect(page).toHaveURL(/#\/team\/[^/]+\/pin$/);
  await expect(page.getByText('Locked after wrong PINs. Set a new PIN to unlock')).toBeVisible();
});

const ANDROID = 'Mozilla/5.0 (Linux; Android 14; SM-A146B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
// Saima signs in on two phones, then changes her PIN on the second by choice: her first phone is signed out.
async function saimaOnTwoPhones(page: Page) {
  for (const agent of [ANDROID, IPHONE]) expect((await page.request.post('/api/auth/login', { data: { name: 'Saima', pin: '2468' }, headers: { ...staff.headers, 'User-Agent': agent } })).ok()).toBeTruthy();
  expect((await page.request.post('/api/auth/pin', { data: { currentPin: '2468', newPin: '7391' }, headers: { ...staff.headers, 'User-Agent': IPHONE } })).ok()).toBeTruthy();
  await page.context().clearCookies(); // the requests share the page's cookies: the page itself starts signed out
}

test('sign-ins with the kind of phone, other phones signed out, and a PIN changed by choice', async ({ page }) => {
  await saimaOnTwoPhones(page);
  await signInAs(page, 'Anas');
  await page.goto('/#/security/sign-in');
  // Saima twice, Anas, and the test server's own sign-in at reset.
  await expect(page.locator('.sec-summary')).toContainText('Today: 4 sign-ins, 1 PIN changed.');
  const list = page.getByRole('list', { name: 'Security events' });
  // Each row names the person and the kind of phone.
  await expect(list.getByRole('button', { name: /Signed in/ }).filter({ hasText: 'Saima' })).toHaveCount(2);
  await expect(list.getByRole('button', { name: /Signed in/ }).filter({ hasText: 'a phone (Chrome)' })).toHaveCount(1);
  const record = page.getByRole('region', { name: 'Selected record' });
  await list.getByRole('button', { name: /Signed in/ }).filter({ hasText: 'a phone (Chrome)' }).click();
  await expect(record).toContainText('Saima signed in on a phone (Chrome).');
  await page.goBack();
  await list.getByRole('button', { name: /Signed out on other devices/ }).click();
  await expect(record).toContainText('Saima was signed out on one other phone or computer because they changed their PIN.');
  await expect(record.getByRole('link', { name: 'Open Saima in Team' })).toBeVisible();
  // The PIN changes filter says it was her own choice; the sign-in's record names the device and offers Team.
  await page.getByRole('button', { name: 'Back to list', exact: true }).click();
  await page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'PIN changes', exact: true }).click();
  await expect(list.getByRole('button', { name: /PIN changed by choice/ })).toHaveCount(1);
  await page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Sign-in', exact: true }).click();
  await list.getByRole('button', { name: /Signed in/ }).filter({ hasText: 'Safari' }).click();
  await expect(record).toContainText('Saima signed in on a phone (Safari).');
  await expect(record.locator('dl')).toContainText('a phone (Safari)');
  await expect(record).toContainText('If Saima was not at work then, or does not use a phone (Safari)');
  // No address, model or browser version reaches the page.
  for (const secret of ['SM-A146B', '131.0', '18_1', '2468', '7391']) await expect(page.locator('body')).not.toContainText(secret);
  await page.getByRole('button', { name: 'Back to list', exact: true }).click();
  await page.locator('summary', { hasText: 'What this screen cannot show' }).click();
  await expect(page.locator('.sec-not-recorded')).toContainText('only the kind of device and browser are kept');
});

test('an admin trying to approve their own request is refused and the refusal is listed under Approvals', async ({ page }) => {
  await signInAs(page, 'Anas');
  const post = (path: string, data: object) => page.request.post('/api' + path, { data, ...staff });
  // A write-off over the limit waits for an admin; Anas raised it, so Anas may not approve it.
  expect((await post('/erp/admin/thresholds', { type: 'inventory_adjustment', value: 1000 })).ok()).toBeTruthy();
  const { lots } = await (await page.request.get('/api/erp/stock')).json();
  const lot = lots.find((l: { raw_grams: number }) => l.raw_grams > 10_000);
  const id = crypto.randomUUID();
  const saved = await post('/erp/stock/adjustments', { id, lotId: lot.id, stage: 'raw', kind: 'write_off', deltaGrams: -5000, reason: 'Water damage in bay 3', interventionReason: 'Supervisor is away today' });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  const pending = (await (await page.request.get('/api/erp/approvals?type=inventory_adjustment')).json()).approvals;
  for (let i = 0; i < 2; i++) {
    const own = await post('/erp/approvals/decide', { id: pending[0].id, decision: 'approve', pin: '2468' });
    expect(own.status()).toBe(403);
  }
  await page.goto('/#/security/approvals');
  await expect(page.locator('.sec-summary')).toContainText('1 try to decide own work');
  const list = page.getByRole('list', { name: 'Security events' });
  await expect(list.getByRole('button', { name: /Tried to decide own work/ })).toHaveCount(1); // two tries in a row: one row
  await list.getByRole('button', { name: /Tried to decide own work/ }).click();
  const record = page.getByRole('region', { name: 'Selected record' });
  await expect(record).toContainText('Anas tried to approve a stock adjustment request they raised themselves. The app refused: another person must decide it. Nothing changed.');
  await expect(record).toContainText('Nothing was decided');
  await expect(page.locator('body')).not.toContainText(pending[0].id);
});

test('the Security view reads in Urdu, names kept in their place', async ({ page }) => {
  await wrongPins(page, 'Saima', 2);
  await page.addInitScript(() => { try { localStorage.setItem('yf-language', 'ur'); } catch { /* private mode */ } });
  await signInAs(page, 'Anas');
  await page.goto('/#/security');
  await expect(page.getByRole('heading', { name: 'سیکیورٹی', level: 1 })).toBeVisible();
  await expect(page.locator('.sec-summary')).toContainText('سائن اِن پر');
  await expect(page.getByRole('list', { name: 'سیکیورٹی کے واقعات' }).getByRole('button', { name: /سائن اِن پر غلط پن/ })).toHaveCount(2);
});

test('the new events read in Urdu too: a sign-in with its phone, and other phones signed out', async ({ page }) => {
  await saimaOnTwoPhones(page);
  await page.addInitScript(() => { try { localStorage.setItem('yf-language', 'ur'); } catch { /* private mode */ } });
  await signInAs(page, 'Anas');
  await page.goto('/#/security/sign-in');
  const list = page.getByRole('list', { name: 'سیکیورٹی کے واقعات' }), record = page.getByRole('region', { name: 'منتخب ریکارڈ' });
  // Name and browser are isolated inside the right-to-left sentence (shared/bidi.ts).
  await list.getByRole('button', { name: /سائن اِن کیا/ }).filter({ hasText: /فون.*Chrome/ }).click();
  await expect(record).toContainText('\u2068Saima\u2069 نے فون (\u2068Chrome\u2069) پر سائن اِن کیا۔');
  await page.goBack();
  await list.getByRole('button', { name: /سائن آؤٹ/ }).click();
  await expect(record).toContainText('دوسرے فون یا کمپیوٹر سے سائن آؤٹ ہو گئے، کیونکہ انہوں نے اپنا پن بدلا۔');
  await expect(page.locator('.sec-summary')).toContainText('سائن اِن');
});

test('nobody but an admin can reach the Security view or its data', async ({ page }) => {
  await signInAs(page, 'Sana');
  await page.goto('/#/security');
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();
  await expect(page.locator('.sec-summary')).toHaveCount(0);
  await page.locator('nav.live-bottom-nav').getByRole('button', { name: 'More', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'More sections' }).getByRole('button', { name: 'Security', exact: true })).toHaveCount(0);
  const answer = await page.request.get('/api/erp/admin/security');
  expect(answer.status()).toBe(403);
  expect(await answer.text()).not.toContain('Saima');
});
