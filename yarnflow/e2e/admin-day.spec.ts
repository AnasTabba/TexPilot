import { expect, test, type Locator, type Page } from '@playwright/test';
import { origin } from './helpers';
import { seedAdminDay, type AdminSeed } from './admin-seed';

// The factory admin's (owner's) day on a phone (22 Dec), counted from Home the way a person works, on the seeded morning
// of e2e/admin-seed.ts; typed fields (the PIN too) count as taps. Before (the 22 Dec build before this work, same seed,
// 390 x 844): approving a request 3 taps with the PIN (Home row, Approve, PIN), with "Why you are acting for this role"
// left empty on every card although the server keeps nothing typed there; rejecting one 5 with 2 typed (Reject, a reason,
// Confirm reject, PIN); settling a claim 3 with the PIN and it never saved ("Unexpected request fields."); adding a person
// 12 with 3 typed (More, Team, Add a person, name, Next, role, Next, PIN, PIN again, Next, Review entry, Add person); one
// person's work today 8 with 2 dates typed (More, Activity, Audit log, Filter, person, from, to, Show results); the
// supervisor's report 3 (More, Reports, the report) and their note to the admin was never shown. Now: 3, 5 with 1 typed,
// 3, 7 with 1 typed, 3 and 2, each with what the decision does on the screen before its button.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });
const staff = { headers: { Origin: origin } };

async function signInAs(page: Page, name = 'Anas', language: 'en' | 'ur' = 'en') {
  await page.addInitScript(l => { try { localStorage.setItem('yf-language', l); } catch { /* private mode */ } }, language);
  await page.goto('/');
  await page.locator('ul.tp-people:not(.is-loading) button').filter({ hasText: name }).first().click();
  await page.locator('.tp-pin-input').first().fill('2468');
  await expect(page.locator('#live-main h1')).toBeAttached();
}
/** Counts every press and every field typed, the way a person would. */
function counter() {
  const count = { taps: 0, typed: 0 };
  return { count, tap: async (target: Locator) => { count.taps++; await target.click(); }, type: async (target: Locator, value: string) => { count.taps++; count.typed++; await target.fill(value); } };
}
async function noSideways(page: Page) { expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0); }
async function smallText(page: Page) {
  return page.evaluate(() => [...document.querySelectorAll('#live-main *')].filter(element => {
    const own = [...element.childNodes].some(node => node.nodeType === 3 && node.textContent!.trim());
    const box = element.getBoundingClientRect(), style = getComputedStyle(element);
    return own && box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && parseFloat(style.fontSize) < 14;
  }).map(element => `${element.tagName}.${element.className}: ${element.textContent!.trim().slice(0, 30)}`));
}
/** Every button, link-button and choice in the main area is at least 44 px tall. */
async function smallTargets(page: Page) {
  return page.evaluate(() => [...document.querySelectorAll('#live-main :is(button, a.button, a.id-chip, label.ui-choice, summary)')].filter(element => {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && box.height < 44;
  }).map(element => `${element.tagName}.${element.className}: ${element.textContent!.trim().slice(0, 30)}`));
}
/** On the screen as it opens: below the top, above the bottom bar, no scrolling. */
async function onFirstScreen(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  const box = (await target.boundingBox())!;
  const nav = (await page.locator('nav.live-bottom-nav').boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(nav.y);
}
const pinSheet = (page: Page) => page.getByRole('dialog', { name: 'Confirm with your PIN' });
const homeRow = (page: Page, text: string | RegExp) => page.locator('.home-action').locator(':is(a, button)').filter({ hasText: text }).first();
const more = (page: Page, name: string) => ({ open: page.locator('nav.live-bottom-nav').getByRole('button', { name: /^More/ }), item: page.getByRole('navigation', { name: 'More sections' }).getByRole('button', { name: new RegExp('^' + name) }) });
const card = (page: Page, headline: string) => page.locator('.ad-card').filter({ has: page.getByRole('heading', { name: headline }) });
const approvals = async (page: Page, status = 'pending') => (await (await page.request.get(`/api/erp/approvals?status=${status}`)).json()).approvals as { id: string; type: string; status: string; reason: string | null; decided_by: string }[];
const claims = async (page: Page) => (await (await page.request.get('/api/erp/qc/claims')).json()).claims as { id: string; status: string; outcome: string | null; adjusted_minor: number | null }[];
async function lock(page: Page) {
  await page.clock.fastForward('15:05');
  await expect(page.getByText('Locked because nobody used it for 15 minutes')).toBeVisible();
}
async function unlock(page: Page) {
  await page.getByLabel('4-digit PIN', { exact: true }).fill('2468');
  await expect(page.getByText('Locked because nobody used it for 15 minutes')).toHaveCount(0);
}
async function start(page: Page, language: 'en' | 'ur' = 'en'): Promise<AdminSeed> {
  const seed = await seedAdminDay(page.request, origin);
  await signInAs(page, 'Anas', language);
  return seed;
}

test('approve a write-off from Home: 3 taps with the PIN, what it does on the screen first, the PIN still asked', async ({ page }) => {
  const seed = await start(page);
  const { count, tap, type } = counter();
  await tap(homeRow(page, '3 approvals are waiting'));
  const writeOff = card(page, 'Take 25 kg off LOT-1024');
  const summary = writeOff.locator('.id-summary');
  await expect(summary.locator('h3')).toHaveText('If you approve');
  await expect(summary).toContainText('Change25 kg offWet cartons found in store room 2, 25 kg damaged');
  await expect(summary).toContainText('Stock after6,725 kg6,750 kg now');
  await expect(summary).toContainText('25 kg comes off batch LOT-1024 now, in the stock and its history.');
  // The admin owns approvals: nothing asks why they are "acting for this role" (the server kept nothing typed there).
  await expect(page.getByLabel('Why you are acting for this role')).toHaveCount(0);
  await tap(writeOff.getByRole('button', { name: 'Approve', exact: true }));
  await type(pinSheet(page).getByLabel('Your 4-digit PIN', { exact: true }), '2468');
  await expect(page.getByRole('status').filter({ hasText: 'Approved: 25 kg taken off batch LOT-1024.' })).toBeVisible();
  expect(count).toEqual({ taps: 3, typed: 1 });
  expect((await approvals(page, 'approved')).map(row => row.id)).toEqual([seed.adjustment]);
  await expect(writeOff).toHaveCount(0);
  // The first request's Approve is on the first phone screen, under its summary.
  await onFirstScreen(page, page.locator('.ad-card').first().getByRole('button', { name: 'Approve', exact: true }));
});

test('reject an award: a tapped reason, what rejecting does, then the PIN; a Cancel on the PIN decides nothing', async ({ page }) => {
  const seed = await start(page);
  const { count, tap, type } = counter();
  await tap(homeRow(page, '3 approvals are waiting'));
  const award = card(page, 'Order 1,000 kg of Combed cotton Ne 30/1, February from Al-Noor Spinning Mills');
  await expect(award.locator('.id-summary')).toContainText('TotalPKR 12,40,000.00Over the PKR 5,00,000.00 limit');
  await expect(award.locator('.id-summary')).toContainText('A purchase order goes to Al-Noor Spinning Mills for PKR 12,40,000.00.');
  await tap(award.getByRole('button', { name: 'Reject', exact: true }));
  await tap(award.getByRole('button', { name: 'Ask for more bids first', exact: true }));
  const rejecting = award.locator('.id-summary');
  await expect(rejecting.locator('h3')).toHaveText('You are rejecting');
  await expect(rejecting).toContainText('ReasonAsk for more bids first');
  await expect(rejecting).toContainText('No order is placed. The purchase manager is told why.');
  // Cancel on the PIN sheet: nothing is decided, and the card stays as it was.
  await award.getByRole('button', { name: 'Reject request', exact: true }).click();
  await pinSheet(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(award.getByRole('alert')).toContainText('Nothing was decided.');
  expect((await approvals(page)).map(row => row.id)).toContain(seed.award);
  await tap(award.getByRole('button', { name: 'Reject request', exact: true }));
  await type(pinSheet(page).getByLabel('Your 4-digit PIN', { exact: true }), '2468');
  await expect(page.getByRole('status').filter({ hasText: 'Rejected: no order to Al-Noor Spinning Mills. The purchase manager is told.' })).toBeVisible();
  expect(count).toEqual({ taps: 5, typed: 1 });
  expect((await approvals(page, 'rejected')).find(row => row.id === seed.award)?.reason).toBe('Ask for more bids first');
});

test('a decision whose answer was lost is made once: pressed again it says how it was decided, by whom', async ({ page }) => {
  const seed = await start(page);
  await page.goto(`/#/approvals/${seed.escalation}`);
  const escalation = card(page, 'Confirm the rejection of 200 kg from Al-Noor Spinning Mills');
  await expect(escalation.locator('.id-summary')).toContainText('a claim of PKR 2,50,100.00 against Al-Noor Spinning Mills opens under Claims.');
  let calls = 0;
  await page.route('**/api/erp/approvals/decide', async route => {
    calls++;
    if (calls === 1) { await route.fetch(); await route.abort('connectionreset'); } else await route.fallback();
  });
  await escalation.getByRole('button', { name: 'Approve', exact: true }).click();
  await pinSheet(page).getByLabel('Your 4-digit PIN', { exact: true }).fill('2468');
  await expect(escalation.getByRole('alert')).toBeVisible();
  await escalation.getByRole('button', { name: 'Approve', exact: true }).click();
  await pinSheet(page).getByLabel('Your 4-digit PIN', { exact: true }).fill('2468');
  await expect(page.getByRole('status').filter({ hasText: /^This was already approved by Anas at \d{1,2}:\d{2}.*\. Nothing was done twice\.$/ })).toBeVisible();
  expect(calls).toBe(2);
  expect((await approvals(page, 'approved')).filter(row => row.id === seed.escalation)).toHaveLength(1);
  // One claim came of it, not two.
  expect((await claims(page)).filter(row => row.status === 'open')).toHaveLength(2);
});

test('a reason chosen before an idle lock is back after it, and the reject is made once', async ({ page }) => {
  await page.clock.install();
  const seed = await start(page);
  await page.goto(`/#/approvals/${seed.adjustment}`);
  const writeOff = card(page, 'Take 25 kg off LOT-1024');
  await writeOff.getByRole('button', { name: 'Reject', exact: true }).click();
  await writeOff.getByRole('button', { name: 'Count it again first', exact: true }).click();
  await lock(page);
  await unlock(page);
  await expect(writeOff.getByLabel('Reason for rejection')).toHaveValue('Count it again first');
  await writeOff.getByRole('button', { name: 'Reject request', exact: true }).click();
  await pinSheet(page).getByLabel('Your 4-digit PIN', { exact: true }).fill('2468');
  await expect(page.getByRole('status').filter({ hasText: 'Rejected: batch LOT-1024 stays as it is. The supervisor is told.' })).toBeVisible();
  expect((await approvals(page, 'rejected')).filter(row => row.id === seed.adjustment)).toEqual([expect.objectContaining({ reason: 'Count it again first' })]);
});

test('settle a claim from Home: 3 taps with the PIN; it is saved (it was refused before), and once', async ({ page }) => {
  const seed = await start(page);
  const { count, tap, type } = counter();
  await tap(homeRow(page, 'Claim raised'));
  const claim = page.locator('.ad-card').filter({ hasText: 'RCV-2041' });
  await expect(claim.locator('.ui-choice.is-selected')).toContainText('Money back: PKR 62,525.00');
  await expect(claim.locator('.ui-choice.is-selected')).toContainText('50 kg at the order’s PKR 1,250.50 a kg');
  const summary = claim.locator('.id-summary');
  await expect(summary.locator('h3')).toHaveText('You are settling');
  await expect(summary).toContainText('OutcomePKR 62,525.00Al-Noor Spinning Mills pays back PKR 62,525.00');
  await expect(summary).toContainText('The purchase manager is told');
  await tap(claim.getByRole('button', { name: 'Settle claim', exact: true }));
  await type(pinSheet(page).getByLabel('Your 4-digit PIN', { exact: true }), '2468');
  await expect(page.getByRole('status').filter({ hasText: 'Settled: Al-Noor Spinning Mills pays back PKR 62,525.00 (batch RCV-2041).' })).toBeVisible();
  expect(count).toEqual({ taps: 3, typed: 1 });
  expect((await claims(page)).find(row => row.id === seed.claim)).toEqual(expect.objectContaining({ status: 'decided', outcome: 'claim', adjusted_minor: null }));
  // Settled, it is a line under Settled with no button: it cannot be decided twice from here.
  await expect(page.locator('.ad-card')).toHaveCount(0);
  await page.locator('details').filter({ hasText: 'Settled (1)' }).locator('summary').click();
  await expect(page.locator('.ad-claim-line')).toContainText('Money back: PKR 62,525.00');
});

test('a claim for a different amount asks why, and sends the amount with the reason', async ({ page }) => {
  const seed = await start(page);
  await page.goto(`/#/claims/${seed.claim}`);
  const claim = page.locator('.ad-card');
  await claim.getByText('Claim a different amount').click();
  await claim.getByLabel('Amount, PKR').fill('60000');
  await claim.getByRole('button', { name: 'Settle claim', exact: true }).click();
  await expect(claim.getByRole('alert')).toContainText('Say why the amount changed');
  await claim.getByLabel('Why the amount changed').fill('Supplier credited part in advance');
  await expect(claim.locator('.id-summary')).toContainText('OutcomePKR 60,000.00');
  await claim.getByRole('button', { name: 'Settle claim', exact: true }).click();
  await pinSheet(page).getByLabel('Your 4-digit PIN', { exact: true }).fill('2468');
  await expect(page.getByRole('status').filter({ hasText: 'Settled: Al-Noor Spinning Mills pays back PKR 60,000.00' })).toBeVisible();
  expect((await claims(page)).find(row => row.id === seed.claim)).toEqual(expect.objectContaining({ outcome: 'claim', adjusted_minor: 6_000_000 }));
});

test('add a person: 7 taps, the name typed; the app makes the starting PIN, and it works only once to choose their own', async ({ page, browser }, info) => {
  await start(page);
  const { count, tap, type } = counter();
  const nav = more(page, 'Team');
  await tap(nav.open);
  await tap(nav.item);
  await tap(page.getByRole('button', { name: 'Add a person', exact: true }));
  const form = page.getByRole('form', { name: 'Add a person' });
  await type(form.getByLabel('Name', { exact: true }), 'Bilal');
  await tap(form.locator('.ui-choice').filter({ hasText: /^Dispatch/ }));
  await tap(form.getByRole('button', { name: 'Make one for me', exact: true }));
  const pin = await form.getByLabel('4-digit PIN', { exact: true }).inputValue();
  expect(pin).toMatch(/^\d{4}$/);
  const summary = form.locator('.id-summary');
  await expect(summary.locator('h3')).toHaveText('You are adding');
  await expect(summary).toContainText(`Starting PIN${pin}They choose their own at the first sign-in`);
  // A PIN is never kept in the tab's drafts, made or typed.
  expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain(`"${pin}"`);
  await tap(form.getByRole('button', { name: 'Add person', exact: true }));
  await expect(page.getByRole('status').filter({ hasText: `Bilal is on the team. Tell Bilal the PIN ${pin}.` })).toBeVisible();
  expect(count).toEqual({ taps: 7, typed: 1 });
  await expect(page.locator('.yf-member', { hasText: 'Bilal' })).toContainText('Dispatch');
  // The made PIN is a starting PIN like a typed one: Bilal must choose their own before anything opens.
  const other = await browser.newContext({ baseURL: info.project.use.baseURL, serviceWorkers: 'block' });
  const bilal = await other.newPage();
  await bilal.goto('/');
  await bilal.getByRole('button', { name: /^Bilal\b/ }).click();
  await bilal.getByLabel('4-digit PIN', { exact: true }).fill(pin);
  await expect(bilal.getByRole('heading', { name: 'Choose your own PIN', exact: true })).toBeVisible();
  await other.close();
});

test('a locked person gets a new PIN in 5 taps, nothing typed; changing your own role says you lose admin', async ({ page }) => {
  await start(page);
  // Five wrong PINs lock Saima's account.
  for (let i = 0; i < 5; i++) await page.request.post('/api/auth/login', { data: { name: 'Saima', pin: '1357' }, ...staff });
  await page.goto('/#/dashboard');
  const { count, tap } = counter();
  const nav = more(page, 'Team');
  await tap(nav.open);
  await tap(nav.item);
  await tap(page.getByRole('button', { name: /^Saima\b/ }));
  const sheet = page.getByRole('dialog', { name: 'Saima' });
  await tap(sheet.getByRole('button', { name: 'Make one for me', exact: true }));
  await expect(sheet.locator('.ad-pin-made')).toContainText('Saima is signed out everywhere, the lock is cleared, and chooses their own PIN at the next sign-in.');
  const pin = await sheet.getByLabel('Locked after wrong PINs. Set a new PIN to unlock').inputValue();
  await tap(sheet.getByRole('button', { name: 'Set PIN', exact: true }));
  await expect(sheet.getByRole('status').filter({ hasText: `New PIN set for Saima: ${pin}.` })).toBeVisible();
  expect(count).toEqual({ taps: 5, typed: 0 });

  // Anas's own sheet: choosing another role warns before Save that he stops being an admin at once.
  const me = ((await (await page.request.get('/api/erp/admin/users')).json()).users as { id: string; name: string }[]).find(person => person.name === 'Anas')!;
  await page.goto(`/#/team/${me.id}`);
  const mine = page.getByRole('dialog', { name: 'Anas' });
  await mine.locator('.ui-choice').filter({ hasText: /^Supervisor/ }).click();
  await expect(mine.getByRole('alert')).toContainText('You would stop being an admin at once');
  // The new PIN opens Saima's account (the lock is gone) only to choose their own PIN.
  const signIn = await page.request.post('/api/auth/login', { data: { name: 'Saima', pin }, ...staff });
  expect(signIn.ok()).toBeTruthy();
  expect((await signIn.json()).mustChangePin).toBe(true);
});

test('who did what today: 3 taps from Home to one person\'s work of today', async ({ page }) => {
  await start(page);
  const { count, tap } = counter();
  const nav = more(page, 'Activity');
  await tap(nav.open);
  await tap(nav.item);
  const people = page.getByRole('navigation', { name: 'Who did what today' });
  await expect(people.getByRole('link')).toContainText(['Pervaiz', 'Saima']);
  await tap(people.getByRole('link').filter({ hasText: 'Saima' }));
  await expect(page.getByRole('heading', { name: 'Audit log' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Active filters' })).toContainText('Person: Saima');
  const rows = page.locator('.yf-admin-list .yf-activity-row');
  await expect(rows.first()).toBeVisible();
  for (const text of await rows.allInnerTexts()) expect(text).toMatch(/^Saima /m);
  expect(count).toEqual({ taps: 3, typed: 0 });
});

test('the supervisor\'s report: 2 taps, their note and what they flagged first', async ({ page }) => {
  await start(page);
  const { count, tap } = counter();
  const nav = more(page, 'Reports');
  await tap(nav.open);
  await tap(nav.item);
  const report = page.locator('.ad-report');
  await expect(report.getByRole('heading').first()).toContainText('Newest report');
  await expect(report.locator('.ad-report-note')).toContainText('Please approve the write-off today; the roof needs fixing before the rain.');
  await expect(report.locator('.id-summary')).toContainText('Flagged for you1');
  await expect(report).toContainText('25 kg off LOT-1024');
  await expect(report).toContainText('Flagged: Roof leak over store room 2 again');
  await expect(report).toContainText('50 kg rejected on RCV-2041');
  await expect(report).toContainText('200 kg rejected on RCV-2044');
  expect(count).toEqual({ taps: 2, typed: 0 });
});

test('the admin\'s screens on a phone: 44 px targets, 14 px text, nothing sideways', async ({ page }) => {
  const seed = await start(page);
  for (const hash of ['approvals', `claims/${seed.claim}`, 'reports', 'admin-activity']) {
    await page.goto(`/#/${hash}`);
    await expect(page.locator('#live-main .ad-card, #live-main .ad-report, #live-main .ad-people').first()).toBeVisible();
    await noSideways(page);
    expect(await smallText(page), hash).toEqual([]);
    expect(await smallTargets(page), hash).toEqual([]);
  }
  await page.goto('/#/approvals');
  await page.locator('.ad-card').first().getByRole('button', { name: 'Reject', exact: true }).click();
  expect(await smallTargets(page)).toEqual([]);
  await page.goto('/#/team');
  await page.getByRole('button', { name: 'Add a person', exact: true }).click();
  await page.getByRole('button', { name: 'Make one for me', exact: true }).click();
  await noSideways(page);
});

test('in Urdu: approvals, the claim, adding a person and the report read in Urdu with figures kept whole', async ({ page }) => {
  const seed = await start(page, 'ur');
  await page.goto('/#/approvals');
  const first = page.locator('.ad-card').filter({ has: page.getByRole('heading', { name: /LOT.1024/ }) });
  await expect(first.locator('.id-summary h3')).toHaveText('اگر آپ منظور کریں');
  // Batches inside Urdu lines are set apart and never break at the hyphen.
  expect(await first.locator('.ad-headline').textContent()).toContain('\u2068LOT\u20111024\u2069');
  await expect(first.getByRole('button', { name: 'منظور کریں', exact: true })).toBeVisible();
  await first.getByRole('button', { name: 'مسترد کریں', exact: true }).click();
  await expect(first.getByRole('button', { name: 'پہلے دوبارہ گنتی کریں', exact: true })).toBeVisible();
  await expect(first.locator('.id-summary h3')).toHaveText('آپ مسترد کر رہے ہیں');
  await noSideways(page);
  expect(await smallText(page)).toEqual([]);
  await page.goto(`/#/claims/${seed.claim}`);
  await expect(page.locator('.ad-card .id-summary h3')).toHaveText('آپ طے کر رہے ہیں');
  await expect(page.getByRole('button', { name: 'دعویٰ طے کریں', exact: true })).toBeVisible();
  await noSideways(page);
  expect(await smallText(page)).toEqual([]);
  await page.goto('/#/team');
  await page.getByRole('button', { name: 'نیا فرد شامل کریں', exact: true }).click();
  await page.getByRole('button', { name: 'میرے لیے بنائیں', exact: true }).click();
  await page.getByRole('form', { name: 'نیا فرد شامل کریں' }).getByLabel('نام', { exact: true }).fill('بلال');
  await expect(page.locator('.id-summary h3')).toHaveText('آپ شامل کر رہے ہیں');
  await noSideways(page);
  await page.goto('/#/reports');
  await expect(page.locator('.ad-report h3').first()).toContainText('تازہ ترین رپورٹ');
  await expect(page.locator('.ad-report .id-summary h3')).toHaveText('اس رپورٹ میں');
  await noSideways(page);
  expect(await smallText(page)).toEqual([]);
});

test('on a laptop the approvals, the claim and the report fit the page', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const seed = await start(page);
  for (const hash of ['approvals', `claims/${seed.claim}`, 'reports', 'admin-activity']) {
    await page.goto(`/#/${hash}`);
    await expect(page.locator('#live-main .ad-card, #live-main .ad-report, #live-main .ad-people').first()).toBeVisible();
    await noSideways(page);
    expect(await smallText(page), hash).toEqual([]);
  }
  await page.goto('/#/approvals');
  await expect(page.locator('.ad-card').first().getByRole('button', { name: 'Approve', exact: true })).toBeInViewport();
});
