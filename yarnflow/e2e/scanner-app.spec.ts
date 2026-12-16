import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import type { ScanResult } from '../src/scanner/scanner-client';
import { seededLot, signIn, workspace } from './helpers';

const photo = 'src/assets/fabrics/denim.webp';
const predicted: ScanResult = {
  scan_id: 'fixture-scan', verdict: 'INSUFFICIENT_EVIDENCE',
  structure: { label: 'denim', confidence: 0.9, topk: [['denim', 0.9]] },
  treatment: null, fibre_family: null, garment: null,
  stated_composition: { source: null, fibers: [], ocr_confidence: null, section: null },
  candidates: {}, custom: {}, flags: [],
  capture_quality: { blur: 100, exposure: 'normal', framing: 'good' },
  model_version: 'scanner-v8', kb_version: 'v5', timestamp: '2026-11-21T12:00:00Z',
};
const abstention: ScanResult = {
  ...predicted, structure: null, flags: [{ code: 'NO_FABRIC_FOUND', message: 'No fabric found', severity: 'warning' }],
};

async function stub(page: Page, payload: () => ScanResult) {
  await page.route('**/api/v1/model', route => route.fulfill({
    json: { ready: true, model_version: predicted.model_version, mode: 'scanner' },
  }));
  await page.route('**/api/v1/scan', route => route.fulfill({ json: payload() }));
}

test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });

test('cut planning requires a full-frame scan and physical review even with no model marks', async ({ page }) => {
  let result: ScanResult = { ...predicted, fault: {
    model_version: 'fault-wfdd-v1', score: 0.1, threshold: 0.4, is_fault: false,
    heatmap_png_b64: null, skipped_reason: null, reference: 'trained', regions: [],
  } };
  await stub(page, () => result);
  await signIn(page);
  await page.goto('/scan');
  await page.getByLabel('Upload material photo').setInputFiles(photo);
  // Flat fabric is a switch row now; the whole photo shows (contain), so every edge is checked.
  const flat = page.getByRole('switch', { name: /Flat fabric/ });
  await flat.check();
  // Its name stays put when it flips; the changing note is its description.
  await expect(flat).toHaveAccessibleName('Flat fabric for cutting');
  await expect(flat).toHaveAccessibleDescription(/Fill the frame with one flat rectangle/);
  await expect(page.locator('.sc-hero img')).toHaveCSS('object-fit', 'contain');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Check fabric').click();
  await expect(page.getByText(/Full fabric check unavailable/)).toBeVisible();
  await expect(button('Plan cuts')).toHaveCount(0);
  result = { ...result, flat_fabric: true };
  await button('New scan').click();
  await button('Check fabric').click();
  // The result sentence says nothing was marked and asks for a check of the whole piece.
  await expect(page.locator('.sc-result-head')).toContainText('No areas marked');
  await button('Plan cuts').click();
  for (const [name, value] of Object.entries({ roll: 'R-2', width: '100', height: '200',
    pieceWidth: '120', pieceHeight: '80', clearance: '4' }))
    await page.locator(`input[name="${name}"]`).fill(value);
  await button('Review marks').click();
  await expect(button('Compare layouts')).toBeDisabled();
  await page.getByRole('checkbox', { name: /I checked/ }).check();
  await button('Compare layouts').click();
  await expect(page.getByText(/No piece fits/)).toBeVisible();
  await expect(button('Print layout')).toBeDisabled();
});

test('review every mark, add a miss and export the chosen layout without changing stock', async ({ page }, testInfo) => {
  const fault: ScanResult['fault'] = {
    model_version: 'fault-wfdd-v1', score: 0.5, threshold: 0.4, is_fault: true,
    heatmap_png_b64: null, skipped_reason: null, reference: 'self_relative',
    regions: [{ box: [0, 0, 0.25, 1], score: 0.5 }, { box: [0.2, 0.2, 0.3, 0.4], score: 0.41 }],
  };
  await stub(page, () => ({ ...predicted, fault, flat_fabric: true }));
  await signIn(page);
  const before = await workspace(page);
  await page.goto('/scan');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByLabel('Upload material photo').setInputFiles(photo);
  await page.getByRole('switch', { name: /Flat fabric/ }).check();
  const request = page.waitForRequest('**/api/v1/scan');
  await button('Check fabric').click();
  expect((await request).postData()).toContain('name="flat_fabric"');
  await button('Plan cuts').click();
  for (const [name, value] of Object.entries({ 'Roll or remnant ID': 'R-12', 'Fabric width': '500',
    'Fabric length': '500', 'Piece width': '200', 'Piece length': '200', 'Extra gap around each fault (mm)': '0' }))
    await page.getByLabel(name, { exact: true }).fill(value);
  await button('Review marks').click();
  await expect(page.locator('.cut-warning')).toContainText('Check by eye');
  await expect(page.getByLabel('Fault width')).toHaveValue('125');
  await page.getByLabel('Fault width').fill('501');
  await expect(button('Exclude area')).toBeDisabled();
  await page.getByLabel('Fault width').fill('100');
  await page.screenshot({ path: testInfo.outputPath('review.png'), fullPage: true });
  await button('Exclude area').click();
  await button('Dismiss mark').click();
  await button('Add missed fault').click();
  await expect(button('Exclude area')).toBeDisabled();
  const image = page.locator('.cut-photo');
  await image.click({ position: { x: 20, y: 20 } });
  await image.click({ position: { x: 55, y: 55 } });
  await expect(button('Exclude area')).toBeEnabled();
  for (const [name, value] of Object.entries({ 'From left': '300', 'From top': '0', 'Fault width': '200', 'Fault length': '100' }))
    await page.getByLabel(name, { exact: true }).fill(value);
  await button('Exclude area').click();
  await expect(button('Compare layouts')).toBeDisabled();
  await page.getByRole('checkbox', { name: /I checked/ }).check();
  await button('Compare layouts').click();
  await expect(page.locator('.cut-table tbody tr')).toHaveCount(1);
  await page.getByRole('button', { name: /Shifted strips/ }).click();
  await expect(page.locator('.cut-table tbody tr')).toHaveCount(4);
  await expect(page.locator('.cut-layout > svg .cut-piece')).toHaveCount(4);
  await expect(page.locator('.cut-layout > svg .cut-blocked')).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath('layout.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const download = page.waitForEvent('download');
  await button('Save review').click();
  const record = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(record.group_id).toBe('R-12');
  expect(record.photoSha256).toBe(createHash('sha256').update(await readFile(photo)).digest('hex'));
  expect(record.selected).toBe('optimized');
  expect(record.pieces).toHaveLength(4);
  expect(record.marks[0]).toMatchObject({ suggestion: fault.regions![0], measured: { width: 100 } });
  expect(record.marks[1]).toMatchObject({ decision: 'dismiss', measured: null });
  expect(record.marks[2]).toMatchObject({ suggestion: null, measured: { x: 300, y: 0 } });
  await button('Back').click();
  await expect(button('Compare layouts')).toBeDisabled();
  expect((await workspace(page)).lots).toEqual(before.lots);
});

test('sign in on TexPilot, share the session with Factory, scan and sign out', async ({ page }) => {
  let result = predicted;
  await stub(page, () => result);
  await page.goto('/scan');
  expect((await page.request.get('/api/v1/model')).status()).toBe(401);
  await page.getByRole('button', { name: /^Anas\b/ }).click();
  await page.getByLabel('4-digit PIN', { exact: true }).fill('2468');
  await expect(page.getByRole('heading', { name: 'Scan fabric', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Factory workspace' }).click();
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  await page.goto('/scan');
  await page.getByLabel('Upload material photo').setInputFiles(photo);
  const answers = page.getByRole('list', { name: 'What the fabric is' });
  await page.getByRole('button', { name: 'Check fabric', exact: true }).click();
  await expect(answers).toContainText('Denim');
  result = abstention;
  await page.getByRole('button', { name: 'New scan', exact: true }).click();
  await page.getByRole('button', { name: 'Check fabric', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'No fabric found' })).toBeVisible();
  await expect(answers).toHaveCount(0);
  // Sign out sits in the top bar's more menu.
  await page.getByRole('button', { name: /^More\b/ }).click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Who are you?' })).toBeVisible();
  expect((await page.request.get('/api/auth/session')).status()).toBe(401);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Who are you?' })).toBeVisible();
});

test('Factory attaches a scan inside an inspection and leaves approval unchanged', async ({ page }) => {
  await signIn(page);
  const { lot } = await seededLot(page, 'LOT-1022');
  let result = abstention;
  await stub(page, () => result);
  await page.goto('/#/inventory/' + lot.id);
  await page.getByRole('button', { name: 'Add inspection', exact: true }).click();
  await page.getByLabel('Choose a photo', { exact: true }).setInputFiles(photo);
  await page.getByRole('button', { name: 'Analyze photo' }).click();
  await expect(page.getByRole('alert')).toContainText('No fabric found');
  result = predicted;
  await page.getByRole('button', { name: 'Analyze photo' }).click();
  await expect(page.getByText('Scan ready to attach')).toBeVisible();
  await page.getByLabel('Notes', { exact: true }).fill('Physical check recorded for the batch.');
  await page.getByRole('button', { name: 'Review entry' }).click();
  await page.getByRole('button', { name: 'Save inspection', exact: true }).click();
  await expect(page.getByText('Inspection saved. QC approval is still required.', { exact: true })).toBeVisible();
  const after = await workspace(page);
  expect(after.lots.find((item: { id: string }) => item.id === lot.id).quality).toBe(lot.quality);
  expect(after.inspections).toEqual(expect.arrayContaining([expect.objectContaining({
    lot_id: lot.id, source: 'client-texpilot', result_json: expect.stringContaining(predicted.scan_id),
  })]));
});

test('a cold scanner shows a waiting state, then becomes ready', async ({ page }) => {
  await signIn(page);
  let ready!: () => void;
  const warmup = new Promise<void>(resolve => { ready = resolve; });
  await page.route('**/api/v1/model', async route => {
    await warmup;
    await route.fulfill({ json: { ready: true, model_version: predicted.model_version, mode: 'scanner' } });
  });
  try {
    await page.goto('/scan');
    await expect(page.getByRole('status').filter({ hasText: 'Waking the scanner, this can take up to a minute' })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
  } finally {
    ready();
  }
  await expect(page.getByText('Scanner connected', { exact: true })).toBeVisible();
});
