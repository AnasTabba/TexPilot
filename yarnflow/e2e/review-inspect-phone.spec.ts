import { expect, test, type Locator, type Page } from '@playwright/test';
import { origin, signIn } from './helpers';
import { seedInspections } from './qc-seed';

// Review (supervisor) and Inspections (inspector) on a phone, with real inspections in them (until 19 Dec they were
// only ever seen empty), and text direction in Urdu: a batch number, an English name, kg or a date inside an Urdu
// line keeps its own order, so "RCV-2044، 19 دسمبر" no longer reads with the day stuck to the batch number.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });

const urdu = (page: Page) => page.addInitScript(() => { try { localStorage.setItem('yf-language', 'ur'); } catch { /* private mode */ } });
async function signInAs(page: Page, name: string) {
  await page.goto('/');
  await page.locator('ul.tp-people:not(.is-loading) button').filter({ hasText: name }).first().click();
  await page.locator('.tp-pin-input').first().fill('2468');
  await expect(page.locator('nav.live-bottom-nav')).toBeVisible();
}
async function topBarBottom(page: Page) { const bar = (await page.locator('.live-topbar').boundingBox())!; return bar.y + bar.height; }
async function navTop(page: Page) { return (await page.locator('nav.live-bottom-nav').boundingBox())!.y; }
// On the first screen, between the top bar and the bottom bar, and not covered by anything.
async function onFirstScreen(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  const box = (await target.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(await topBarBottom(page));
  expect(box.y + box.height).toBeLessThanOrEqual(await navTop(page));
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(await target.evaluate(element => { const r = element.getBoundingClientRect(); return element.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })).toBeTruthy();
}
async function noSideways(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}
async function tabsFit(page: Page, count: number) {
  const tabs = page.locator('.split-tabs button');
  await expect(tabs).toHaveCount(count);
  for (let i = 0; i < count; i++) {
    const box = (await tabs.nth(i).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
}
// Where the first occurrence of `needle` inside `element`'s text is laid out on the screen (its centre).
async function textAt(element: Locator, needle: string): Promise<{ x: number; y: number }> {
  return element.evaluate((root, text) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent!.indexOf(text);
      if (at < 0) continue;
      const range = document.createRange(); range.setStart(node, at); range.setEnd(node, at + text.length);
      const rect = range.getClientRects()[0]; return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    }
    throw new Error(`"${text}" not found`);
  }, needle);
}
// In a right-to-left line `first` reads before `then`: on the same line further right, or on an earlier line.
async function readsBefore(element: Locator, first: string, then: string) {
  const [a, b] = [await textAt(element, first), await textAt(element, then)];
  if (Math.abs(a.y - b.y) < 4) expect(a.x).toBeGreaterThan(b.x); else expect(a.y).toBeLessThan(b.y);
}

test('Urdu: batch numbers, names, kg and times keep their order in notifications, History and the audit log', async ({ page }) => {
  await seedInspections(page.request, origin);
  await urdu(page);
  await signInAs(page, 'Saima');

  // A notice reads "RCV-2044، 19 دسمبر، 08:25 PM" from the right: the batch number first (rightmost), then the date and time.
  await page.goto('/#/notifications');
  const detail = page.locator('.wd-notice-item .ui-row-copy > span').filter({ hasText: 'RCV-2044' }).first();
  await expect(detail).toBeVisible();
  const text = (await detail.textContent())!;
  expect(text.startsWith('\u200f\u2068RCV-2044\u2069، ')).toBeTruthy();
  await readsBefore(detail, 'RCV-2044', 'دسمبر');
  await readsBefore(detail, 'دسمبر', /\bAM\b/.test(text) ? 'AM' : 'PM'); // the seeded time follows the clock, so it can be either
  await noSideways(page);

  // History: the material name sits to the right of its batch number, the comma is the Urdu one, the note keeps its quotes.
  await page.goto('/#/activity');
  const batch = page.locator('.hx-batch').filter({ hasText: 'RCV-2042' }).first();
  await expect(batch).toBeVisible();
  expect((await batch.textContent())!.replace(/\s/g, ' ')).toBe('Combed cotton Ne 30/1، RCV-2042');
  await readsBefore(batch, 'Combed', 'RCV-2042');
  const note = page.locator('.hx-meta q').first();
  expect(await note.evaluate(element => getComputedStyle(element).direction)).toBe('ltr');
  await page.request.post('/api/auth/logout', { headers: { Origin: origin } });

  // The owner's audit log: a material name and a reference stay whole inside the Urdu sentence; an English reason is laid out left to right.
  await signInAs(page, 'Anas');
  await page.goto('/#/admin-activity/audit');
  const sentence = page.locator('.yf-row-copy strong').filter({ hasText: 'Combed cotton Ne 30/1' }).first();
  await expect(sentence).toBeVisible();
  expect(await sentence.textContent()).toContain('\u2068Combed cotton Ne 30/1\u2069');
  const reason = page.locator('.yf-audit-reason q').first();
  expect(await reason.evaluate(element => getComputedStyle(element).direction)).toBe('ltr');
  await noSideways(page);
});

test('English text is unchanged: no direction marks in a notice', async ({ page }) => {
  await seedInspections(page.request, origin);
  await signIn(page, 'Saima');
  await page.goto('/#/notifications');
  const detail = page.locator('.wd-notice-item .ui-row-copy > span').filter({ hasText: 'RCV-2044' }).first();
  await expect(detail).toHaveText(/^RCV-2044, \d{1,2} Dec, \d{2}:\d{2}$/);
});

test('supervisor: Review is a list and a record page with real inspections; the decision buttons are on the first screen', async ({ page }) => {
  const seed = await seedInspections(page.request, origin);
  await signIn(page, 'Saima');
  await page.goto('/#/reviews');
  await tabsFit(page, 3);
  const rows = page.getByRole('list', { name: 'Inspections to review' }).getByRole('button');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('RCV-2041');
  await expect(rows.first()).toContainText('1,150 kg');
  await expect(rows.first()).toContainText('Report and rejection');
  await noSideways(page);

  await rows.first().click();
  await expect(page).toHaveURL(new RegExp(`#/reviews/${seed.inspections['RCV-2041']}$`));
  const back = page.getByRole('button', { name: 'Back to list', exact: true });
  expect((await back.boundingBox())!.y).toBeGreaterThanOrEqual(await topBarBottom(page));
  const record = page.locator('.split-record');
  await expect(record.locator('.split-facts')).toContainText('1,150 kg');
  await expect(record.locator('.split-facts')).toContainText('50 kg');
  await expect(record.locator('.split-facts')).toContainText('PKR 62,525');
  // Issues read as words with their severity, not codes.
  await expect(record.locator('.ri-issue').first()).toContainText('Shade variation');
  await expect(record.locator('.ri-issue').first()).toContainText('Major');
  await onFirstScreen(page, record.getByRole('button', { name: 'Accept report', exact: true }));
  await noSideways(page);

  await record.getByRole('button', { name: 'Accept report', exact: true }).click();
  const pin = page.getByRole('dialog', { name: 'Confirm with your PIN' });
  await pin.getByLabel('Your 4-digit PIN', { exact: true }).fill('2468');
  await expect(page.getByRole('status').filter({ hasText: 'Report accepted' })).toBeVisible();
  // The record stays open with its new status, like every list-and-record screen (19 Dec): the lot now waits only for
  // its rejection. Back shows the same in the list.
  await expect(page).toHaveURL(new RegExp(`#/reviews/${seed.inspections['RCV-2041']}$`));
  await expect(record.locator('.ui-status').first()).toHaveText('Rejection to decide');
  await expect(record.getByRole('button', { name: 'Accept report', exact: true })).toHaveCount(0);
  await back.click();
  await expect(rows.first()).toContainText('Rejection to decide');
  await expect(rows.first()).toContainText('50 kg');

  // The admin's list holds the escalated lot; a notice's route opens that record directly.
  await page.goto(`/#/reviews/${seed.inspections['RCV-2044']}`);
  await expect(page.locator('.split-record')).toContainText('RCV-2044');
  await expect(page.locator('.split-record .ui-status').first()).toHaveText('With the admin');
  await expect(page.locator('.split-tabs button[aria-pressed="true"]')).toContainText('With the admin');
  await expect(page.locator('.split-record')).toContainText('Count out of range');
  await expect(page.locator('.split-record')).toContainText('Critical');
});

test('inspector: lots, drafts and submitted inspections as lists; a draft shows what it still needs, with a real photo button', async ({ page }) => {
  const seed = await seedInspections(page.request, origin);
  await signIn(page, 'Qasim');
  await page.goto('/#/lots');
  await tabsFit(page, 3);
  const rows = page.locator('.split-list .split-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: 'RCV-2045' })).toContainText('250 kg');
  await expect(rows.filter({ hasText: 'RCV-2045' })).toContainText('To inspect');
  await expect(rows.filter({ hasText: 'RCV-2043' })).toContainText('Draft started');
  await rows.filter({ hasText: 'RCV-2045' }).click();
  await expect(page).toHaveURL(new RegExp(`#/lots/${seed.lots['RCV-2045']}$`));
  // The inspection starts on the lot's own page (21 Dec): the first of its three choices is on the first screen.
  await onFirstScreen(page, page.locator('.id-outcome .ui-choice').filter({ hasText: 'All good' }));
  await noSideways(page);

  // A notice's route to a draft opens it in Drafts.
  await page.goto(`/#/lots/${seed.inspections['RCV-2043']}`);
  await expect(page.locator('.split-tabs button[aria-pressed="true"]')).toContainText('Drafts');
  const draft = page.locator('.split-record');
  await expect(draft.locator('.split-title .ui-status')).toHaveText('Ready to submit');
  await expect(draft.locator('.ri-issue')).toContainText('Weak yarn');
  // The photo picker is a button in the app's words; the browser's "Choose File" control is not shown.
  const photo = draft.locator('label.ri-file').first();
  await expect(photo).toContainText('Add a photo of the accepted quantity');
  const photoBox = (await photo.boundingBox())!;
  expect(photoBox.height).toBeGreaterThanOrEqual(44);
  // Its long label wraps inside the card instead of running past the screen's edge.
  expect(photoBox.x).toBeGreaterThanOrEqual(0);
  expect(photoBox.x + photoBox.width).toBeLessThanOrEqual(390);
  expect(await draft.locator('input[type=file]').first().evaluate(element => getComputedStyle(element).opacity)).toBe('0');
  expect(await draft.locator('fieldset').evaluate(element => getComputedStyle(element).borderTopStyle)).toBe('none');
  await expect(draft.getByRole('button', { name: 'Submit inspection', exact: true })).toBeVisible();
  await noSideways(page);

  // Submitted: what the supervisor did with each, in words.
  await page.locator('.split-back').click();
  await page.locator('.split-tabs button').nth(2).click();
  await expect(rows).toHaveCount(3);
  await expect(rows.filter({ hasText: 'RCV-2041' })).toContainText('With the supervisor');
  await expect(rows.filter({ hasText: 'RCV-2042' })).toContainText('Decided');
  await expect(rows.filter({ hasText: 'RCV-2044' })).toContainText('With the admin');
});

test('Urdu: Review and Inspections read in Urdu, with dates and kg in order and no raw codes', async ({ page }) => {
  const seed = await seedInspections(page.request, origin);
  await urdu(page);
  await signInAs(page, 'Qasim');
  await page.goto(`/#/lots/${seed.inspections['RCV-2041']}`);
  const record = page.locator('.split-record');
  await expect(record).toContainText('سپروائزر کے پاس');
  const main = await page.locator('#live-main').innerText();
  // Dates are Urdu ("19 دسمبر"), not "19 Dec 2026"; no status codes.
  expect(main).toContain('دسمبر');
  expect(main).not.toMatch(/\bDec\b|\bpending\b|\bescalated\b|\bsubmitted\b/);
  // "1,150 kg" stays one left-to-right run.
  const figure = record.locator('.split-facts .is-key dd bdi').first();
  await expect(figure).toHaveText('1,150 kg');
  await noSideways(page);
  await page.request.post('/api/auth/logout', { headers: { Origin: origin } });

  await signInAs(page, 'Saima');
  await page.goto(`/#/reviews/${seed.inspections['RCV-2041']}`);
  await expect(page.locator('.split-record .ui-status').first()).toHaveText('رپورٹ اور مسترد مال');
  await expect(page.locator('.ri-issue').first()).toContainText('بڑا');
  await onFirstScreen(page, page.getByRole('button', { name: 'رپورٹ قبول کریں', exact: true }));
  await noSideways(page);
});
