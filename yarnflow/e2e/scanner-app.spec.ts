import { expect, test, type Page } from '@playwright/test';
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
  await page.getByRole('button', { name: 'Analyze material' }).click();
  await expect(page.locator('.scan-rows')).toContainText('Denim');
  result = abstention;
  await page.getByRole('button', { name: 'New scan', exact: true }).click();
  await page.getByRole('button', { name: 'Analyze material' }).click();
  await expect(page.getByRole('heading', { name: 'No fabric found' })).toBeVisible();
  await expect(page.locator('.scan-rows')).toHaveCount(0);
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
    await expect(page.getByRole('status').filter({ hasText: 'Starting the scanner, this can take up to a minute.' })).toBeVisible({ timeout: 8000 });
    await expect(page.getByRole('alert')).toHaveCount(0);
  } finally {
    ready();
  }
  await expect(page.getByText('Scanner connected', { exact: true })).toBeVisible();
});
