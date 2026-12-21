import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { origin } from './helpers';
import { seedInspections } from './qc-seed';

// The incoming-goods inspector's day on a cheap phone (21 Dec): a delivery has arrived; they open it, say what they
// found, take a photo, name the problem and send it to the supervisor, all on the lot's own page. Before, the same
// went through a draft form, a draft page, an issue form and a submit (7 taps and a typed number when all was good,
// 14 taps and 4 typed fields with a rejection). Seeded through the app's own routes (e2e/qc-seed.ts): Al-Noor's
// RCV-2045 (250 kg) waits; the inspector already found Weak yarn (major) and Count out of range (critical) there.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });

const photo = { name: 'cones.jpg', mimeType: 'image/jpeg', buffer: readFileSync(new URL('../../scanner/tests/fixtures/qc-images/swatch.jpg', import.meta.url)) };

async function signInAs(page: Page, name: string, language: 'en' | 'ur' = 'en') {
  await page.addInitScript(l => { try { localStorage.setItem('yf-language', l); } catch { /* private mode */ } }, language);
  await page.goto('/');
  await page.locator('ul.tp-people:not(.is-loading) button').filter({ hasText: name }).first().click();
  await page.locator('.tp-pin-input').first().fill('2468');
  await expect(page.locator('nav.live-bottom-nav')).toBeVisible();
}
/** Counts every press and every field typed, the way a person would. */
function counter(page: Page) {
  const count = { taps: 0, typed: 0 };
  return {
    count,
    tap: async (target: Locator) => { count.taps++; await target.click(); },
    type: async (target: Locator, value: string) => { count.taps++; count.typed++; await target.fill(value); },
    // Choosing a picture opens the camera: one press of the app's button (the camera's own shutter is not ours).
    photo: async (target: Locator) => { count.taps++; await target.setInputFiles(photo); },
  };
}
async function onFirstScreen(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  const box = (await target.boundingBox())!, bar = (await page.locator('.live-topbar').boundingBox())!, nav = (await page.locator('nav.live-bottom-nav').boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(bar.y + bar.height);
  expect(box.y + box.height).toBeLessThanOrEqual(nav.y);
}
async function noSideways(page: Page) { expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0); }
const openLot = (page: Page) => page.locator('nav.live-bottom-nav > *').nth(3); // Home, Arrival QC, Scan, To inspect, More
async function mine(page: Page) { return (await (await page.request.get('/api/erp/qc/inspections?mine=1')).json()).inspections as { id: string; lot_id: string; status: string; accepted_milli: number; rejected_milli: number; photos: unknown[]; issues: { type: string; severity: string; description: string }[] }[]; }

test('all good: from the To inspect tab to "sent to the supervisor" in 5 taps, nothing typed', async ({ page }) => {
  const seed = await seedInspections(page.request, origin);
  await signInAs(page, 'Qasim');
  const { count, tap, photo: shoot } = counter(page);
  await tap(openLot(page));
  await tap(page.locator('.split-row').filter({ hasText: 'RCV-2045' }));
  // The next action is on the first screen: three big choices, and nothing to send yet.
  const tiles = page.locator('.id-outcome .ui-choice');
  await expect(tiles).toHaveCount(3);
  for (let i = 0; i < 3; i++) { await onFirstScreen(page, tiles.nth(i)); expect((await tiles.nth(i).boundingBox())!.height).toBeGreaterThanOrEqual(48); }
  await expect(tiles.first()).toContainText('Accept all 250 kg');
  await expect(page.locator('.id-send')).toHaveCount(0);
  await tap(tiles.first());
  const take = page.locator('.id-take');
  expect((await take.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await shoot(page.locator('.id-photo input[type=file]'));
  // The picture shows with Retake, and the summary says what will be sent.
  await expect(page.locator('.id-photo img.id-preview')).toBeVisible();
  await expect(page.locator('.id-photo')).toContainText('Retake');
  const summary = page.locator('.id-summary');
  await expect(summary).toContainText('Accepted250 kgwith a photo');
  await expect(summary).toContainText('Rejected0 kg');
  await tap(page.locator('.id-send'));
  await expect(page.getByRole('status').filter({ hasText: 'Sent to the supervisor. RCV-2045: all 250 kg accepted.' })).toBeVisible();
  expect(count).toEqual({ taps: 5, typed: 0 });
  // The record opens as sent, waiting for the supervisor; the server holds one submitted inspection with its photo.
  await expect(page.locator('.split-record .split-title')).toContainText('With the supervisor');
  const sent = (await mine(page)).filter(row => row.lot_id === seed.lots['RCV-2045']);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ status: 'submitted', accepted_milli: 250_000, rejected_milli: 0 });
  expect(sent[0].photos).toHaveLength(1);
  await noSideways(page);
});

test('part rejected: number keypad, issues this supplier had before come first with their last severity, in 8 taps', async ({ page }) => {
  const seed = await seedInspections(page.request, origin);
  await signInAs(page, 'Qasim');
  const { count, tap, type, photo: shoot } = counter(page);
  await tap(openLot(page));
  await tap(page.locator('.split-row').filter({ hasText: 'RCV-2045' }));
  await tap(page.locator('.id-outcome .ui-choice').nth(1));
  const rejected = page.getByLabel('Rejected (kg)', { exact: true });
  await expect(rejected).toBeFocused();
  await expect(rejected).toHaveAttribute('inputmode', 'decimal');
  await type(rejected, '20');
  await expect(page.locator('.id-count')).toContainText('Accepted: 230 kg');
  await shoot(page.locator('.id-photo input[type=file]').first());
  // Al-Noor's own issues first, marked "before", then the trade's common ones.
  const chips = page.locator('.id-chip');
  await expect(chips.first()).toContainText('Weak yarn');
  await expect(chips.filter({ hasText: 'Count out of range' })).toContainText('before');
  for (const box of await chips.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().height))) expect(box).toBeGreaterThanOrEqual(48);
  await tap(chips.filter({ hasText: 'Count out of range' }));
  // Last time this type was critical at Al-Noor, so Critical is chosen for them.
  await expect(page.locator('.id-severity .ui-choice.is-selected')).toHaveText('Critical');
  await type(page.getByLabel('Describe the rejected goods'), 'Tested Ne 27.6 on 3 cones of carton 9');
  await expect(page.locator('.id-summary')).toContainText('Rejected20 kgCount out of range, Critical');
  await tap(page.locator('.id-send'));
  await expect(page.getByRole('status').filter({ hasText: 'Sent to the supervisor. RCV-2045: 230 kg accepted, 20 kg rejected.' })).toBeVisible();
  expect(count).toEqual({ taps: 8, typed: 2 });
  const sent = (await mine(page)).find(row => row.lot_id === seed.lots['RCV-2045'])!;
  expect(sent).toMatchObject({ status: 'submitted', accepted_milli: 230_000, rejected_milli: 20_000 });
  expect(sent.issues).toEqual([expect.objectContaining({ type: 'Count out of range', severity: 'critical', description: 'Tested Ne 27.6 on 3 cones of carton 9' })]);
});

test('a lost answer and an idle lock lose nothing: sending again saves one inspection, not two', async ({ page }) => {
  const seed = await seedInspections(page.request, origin);
  await page.clock.install();
  await signInAs(page, 'Qasim');
  await page.goto(`/#/lots/${seed.lots['RCV-2045']}`);
  await page.locator('.id-outcome .ui-choice').nth(1).click();
  await page.getByLabel('Rejected (kg)', { exact: true }).fill('20');
  await page.locator('.id-photo input[type=file]').first().setInputFiles(photo);
  await page.locator('.id-chip').filter({ hasText: 'Weak yarn' }).click();
  await page.getByLabel('Describe the rejected goods').fill('Breaks under hand test on 2 cones');
  // The counts reach the server but the answer is lost on the way back.
  const ids: string[] = [];
  await page.route('**/api/erp/qc/inspections', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    ids.push(JSON.parse(route.request().postData() || '{}').id);
    if (ids.length === 1) { await route.fetch(); await route.abort('connectionreset'); } else await route.fallback();
  });
  await page.locator('.id-send').click();
  await expect(page.getByRole('alert').filter({ hasText: 'Everything you entered is kept' })).toBeVisible();

  // Nobody touches the phone for 15 minutes: it locks. The same person signs in and finds it all where they left it.
  await page.clock.fastForward('15:05');
  await expect(page.getByText('Locked because nobody used it for 15 minutes')).toBeVisible();
  const stored = await page.evaluate(() => JSON.stringify(sessionStorage));
  expect(stored).toContain('Breaks under hand test on 2 cones');
  await page.getByLabel('4-digit PIN', { exact: true }).fill('2468');
  await expect(page.locator('.id-outcome .ui-choice.is-selected')).toContainText('Some is bad');
  await expect(page.getByLabel('Rejected (kg)', { exact: true })).toHaveValue('20');
  await expect(page.getByLabel('Issue (or type your own)')).toHaveValue('Weak yarn');
  await expect(page.getByLabel('Describe the rejected goods')).toHaveValue('Breaks under hand test on 2 cones');
  // A photo is never written to a shared phone's storage, so it is asked for again, in plain words.
  await page.locator('.id-send').click();
  await expect(page.getByRole('alert').filter({ hasText: 'Take a photo of the accepted goods.' })).toBeVisible();
  await page.locator('.id-photo input[type=file]').first().setInputFiles(photo);
  await page.locator('.id-send').click();
  await expect(page.getByRole('status').filter({ hasText: 'Sent to the supervisor. RCV-2045: 230 kg accepted, 20 kg rejected.' })).toBeVisible();
  // After the lock the lot page finds the draft the lost answer had made and finishes it, under the same id.
  expect(ids).toHaveLength(1);
  const forLot = (await mine(page)).filter(row => row.lot_id === seed.lots['RCV-2045']);
  expect(forLot).toHaveLength(1);
  expect(forLot[0].id).toBe(ids[0]);
  expect(forLot[0].status).toBe('submitted');
  expect(forLot[0].issues).toHaveLength(1);
  expect(forLot[0].photos).toHaveLength(1);
  // Sent, so nothing of it is kept any more.
  expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain('Breaks under hand test');
});

test('a lost answer, sent again at once: the same request id, so one inspection with one issue', async ({ page }) => {
  const seed = await seedInspections(page.request, origin);
  await signInAs(page, 'Qasim');
  await page.goto(`/#/lots/${seed.lots['RCV-2045']}`);
  await page.locator('.id-outcome .ui-choice').nth(2).click();
  await page.locator('.id-chip').filter({ hasText: 'Count out of range' }).click();
  await page.getByLabel('Describe the rejected goods').fill('Whole lot tested Ne 27');
  const ids: string[] = [];
  await page.route('**/api/erp/qc/issues', async route => {
    ids.push(JSON.parse(route.request().postData() || '{}').id);
    if (ids.length === 1) { await route.fetch(); await route.abort('connectionreset'); } else await route.fallback();
  });
  await page.locator('.id-send').click();
  await expect(page.getByRole('alert').filter({ hasText: 'Everything you entered is kept' })).toBeVisible();
  await page.locator('.id-send').click();
  await expect(page.getByRole('status').filter({ hasText: 'Sent to the supervisor. RCV-2045: all 250 kg rejected.' })).toBeVisible();
  expect(ids).toHaveLength(2);
  expect(ids[1]).toBe(ids[0]);
  const forLot = (await mine(page)).filter(row => row.lot_id === seed.lots['RCV-2045']);
  expect(forLot).toHaveLength(1);
  expect(forLot[0].issues).toHaveLength(1);
});

test('no signal: Send says so and keeps everything; once the signal is back it sends', async ({ page, context }) => {
  const seed = await seedInspections(page.request, origin);
  await signInAs(page, 'Qasim');
  await page.goto(`/#/lots/${seed.lots['RCV-2045']}`);
  await page.locator('.id-outcome .ui-choice').first().click();
  await page.locator('.id-photo input[type=file]').first().setInputFiles(photo);
  await context.setOffline(true);
  await page.locator('.id-send').click();
  await expect(page.locator('.id-offline')).toContainText('No signal. Nothing is lost');
  await expect(page.locator('.id-photo img.id-preview')).toBeVisible();
  await context.setOffline(false);
  await expect(page.locator('.id-back')).toContainText('Signal is back. You can send now.');
  await page.locator('.id-send').click();
  await expect(page.getByRole('status').filter({ hasText: 'Sent to the supervisor.' })).toBeVisible();
});

test('the submit answer is lost: the app finds it already with the supervisor and says it was sent, without a second try', async ({ page }) => {
  const seed = await seedInspections(page.request, origin);
  await signInAs(page, 'Qasim');
  await page.goto(`/#/lots/${seed.lots['RCV-2045']}`);
  await page.locator('.id-outcome .ui-choice').first().click();
  await page.locator('.id-photo input[type=file]').first().setInputFiles(photo);
  let tries = 0;
  await page.route('**/api/erp/qc/inspections/submit', async route => { tries++; await route.fetch(); await route.abort('connectionreset'); });
  await page.locator('.id-send').click();
  await expect(page.getByRole('status').filter({ hasText: 'Sent to the supervisor. RCV-2045: all 250 kg accepted.' })).toBeVisible();
  expect(tries).toBe(1);
  const forLot = (await mine(page)).filter(row => row.lot_id === seed.lots['RCV-2045']);
  expect(forLot).toHaveLength(1);
  expect(forLot[0].status).toBe('submitted');
  expect(forLot[0].photos).toHaveLength(1);
});

test('a photo upload that fails keeps the saved counts: they are not sent again, and Send finishes the rest', async ({ page }) => {
  const seed = await seedInspections(page.request, origin);
  await signInAs(page, 'Qasim');
  await page.goto(`/#/lots/${seed.lots['RCV-2045']}`);
  await page.locator('.id-outcome .ui-choice').first().click();
  await page.locator('.id-photo input[type=file]').first().setInputFiles(photo);
  let uploads = 0;
  await page.route('**/api/erp/qc/photos', async route => { uploads++; if (uploads === 1) await route.abort('connectionreset'); else await route.fallback(); });
  await page.locator('.id-send').click();
  await expect(page.getByRole('alert').filter({ hasText: 'Everything you entered is kept' })).toBeVisible();
  await expect(page.locator('.id-note')).toContainText('The counts are saved on the server.');
  // The choice can no longer change what the server holds; the photo is still there to send.
  await expect(page.locator('.id-photo img.id-preview')).toBeVisible();
  await page.locator('.id-send').click();
  await expect(page.getByRole('status').filter({ hasText: 'Sent to the supervisor. RCV-2045: all 250 kg accepted.' })).toBeVisible();
  expect(uploads).toBe(2);
  const forLot = (await mine(page)).filter(row => row.lot_id === seed.lots['RCV-2045']);
  expect(forLot).toHaveLength(1);
  expect(forLot[0].photos).toHaveLength(1);
});

test('Urdu: the lot page and the whole form read in Urdu, kg in order, nothing off the side', async ({ page }) => {
  const seed = await seedInspections(page.request, origin);
  await signInAs(page, 'Qasim', 'ur');
  await page.goto(`/#/lots/${seed.lots['RCV-2045']}`);
  await expect(page.locator('.id-outcome legend')).toHaveText('آپ کو کیا ملا؟');
  await expect(page.locator('.id-outcome .ui-choice').first()).toContainText('سب ٹھیک ہے');
  // "250 kg" is isolated inside the Urdu hint, so it reads "250 kg" and not "kg 250".
  expect(await page.locator('.id-outcome .ui-choice').first().innerText()).toContain('\u2068250 kg\u2069');
  await page.locator('.id-outcome .ui-choice').nth(1).click();
  await page.getByLabel('مسترد (kg)', { exact: true }).fill('20');
  await page.locator('.id-photo input[type=file]').first().setInputFiles(photo);
  await page.locator('.id-chip').filter({ hasText: 'شیڈ کا فرق' }).click();
  await expect(page.locator('.id-summary h3')).toHaveText('آپ بھیج رہے ہیں');
  await expect(page.locator('.id-summary dd bdi').first()).toHaveText('230 kg');
  expect(await page.locator('.id-form').evaluate(element => getComputedStyle(element).direction)).toBe('rtl');
  const text = await page.locator('.id-form').innerText();
  // Only names and units stay in English: none of the form's own words.
  expect(text).not.toMatch(/\b(What did you find|All good|Take a photo|Retake|Send to supervisor|How serious|Accepted|Rejected)\b/);
  await expect(page.locator('.id-send')).toHaveText('سپروائزر کو بھیجیں');
  await noSideways(page);
  await page.getByLabel('مسترد مال کی تفصیل').fill('چھ کونز نمونے سے مختلف ہیں');
  await page.locator('.id-send').click();
  await expect(page.getByRole('status').filter({ hasText: 'سپروائزر کو بھیج دیا گیا۔' })).toBeVisible();
});

test('Stock: an arrival opened from Needs QC uses the same one-screen form', async ({ page }) => {
  await seedInspections(page.request, origin);
  await signInAs(page, 'Qasim');
  await page.goto('/#/inventory');
  await page.locator('.is-arrival').filter({ hasText: 'RCV-2045' }).click();
  const sheet = page.getByRole('dialog', { name: 'Inspect arrival' });
  await expect(sheet.locator('.id-outcome .ui-choice')).toHaveCount(3);
  await sheet.locator('.id-outcome .ui-choice').first().click();
  await sheet.locator('.id-photo input[type=file]').first().setInputFiles(photo);
  await sheet.locator('.id-send').click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText('Sent to the supervisor. RCV-2045: all 250 kg accepted.').first()).toBeVisible();
});

test('an older "lot ready" notice for a lot already sent opens what was sent', async ({ page }) => {
  const seed = await seedInspections(page.request, origin);
  await signInAs(page, 'Qasim');
  await page.goto(`/#/lots/${seed.lots['RCV-2041']}`);
  await expect(page.locator('.split-tabs button[aria-pressed="true"]')).toContainText('Submitted');
  await expect(page.locator('.split-record .split-title')).toContainText('RCV-2041');
  await expect(page.locator('.split-record .split-title')).toContainText('With the supervisor');
  await expect(page.getByText('This is not in this list any more.')).toHaveCount(0);
});

test('a "lot ready" notice stops needing the inspector once its inspection is sent, and stays listed as done', async ({ page }) => {
  await seedInspections(page.request, origin);
  await signInAs(page, 'Qasim');
  const notice = (reference: string) => page.locator('.wd-notice-item').filter({ hasText: 'Lot ready for inspection' }).filter({ hasText: reference });
  await page.goto('/#/notifications');
  // Sent earlier: done. A saved draft (RCV-2043) and a delivery nobody has looked at (RCV-2045) still need the inspector.
  await expect(notice('RCV-2041')).toContainText('Done');
  await expect(notice('RCV-2041')).not.toContainText('Needs you');
  await expect(notice('RCV-2043')).toContainText('Needs you');
  await expect(notice('RCV-2045')).toContainText('Needs you');
  await expect(page.locator('.nt-group').first().locator('h2, h3').first()).toContainText('Needs action');
  await expect(page.locator('.nt-group').first()).not.toContainText('RCV-2041');
  // Send RCV-2045 the usual way; its notice then reads done, here and on Home.
  await openLot(page).click();
  await page.locator('.split-row').filter({ hasText: 'RCV-2045' }).click();
  await page.locator('.id-outcome .ui-choice').first().click();
  await page.locator('.id-photo input[type=file]').setInputFiles(photo);
  await page.locator('.id-send').click();
  await expect(page.getByRole('status').filter({ hasText: 'Sent to the supervisor.' })).toBeVisible();
  // No reload: opening the notification centre reads the inbox again.
  await page.goto('/#/notifications');
  await expect(notice('RCV-2045')).toContainText('Done');
  await expect(notice('RCV-2045')).not.toContainText('Needs you');
  await page.goto('/#/dashboard');
  await expect(page.locator('.home-action')).toContainText('RCV-2043');
  await expect(page.locator('.home-action')).not.toContainText('RCV-2045');
  await expect(page.locator('.home-action')).not.toContainText('RCV-2041');
});
