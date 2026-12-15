import { test, expect, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });

async function signIn(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: new RegExp('^Anas\\b') }).click();
  await page.getByLabel('4-digit PIN').fill('2468');
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
}

test('Urdu selection persists through sign-in, navigation and reload', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'اردو' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ur');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { name: 'آپ کون ہیں؟' })).toBeVisible();
  await page.getByRole('button', { name: new RegExp('^Anas\\b') }).click();
  await page.getByLabel('چار ہندسوں کا پن').fill('2468');
  await expect(page.getByRole('heading', { name: 'گھر', exact: true })).toBeVisible();
  await page.goto('/scan');
  await expect(page.getByRole('button', { name: 'کپڑا', exact: true })).toBeVisible();
  await page.reload();
  // A reload keeps both the session and current route.
  await expect(page.getByRole('heading', { name: 'کپڑا اسکین کریں', exact: true })).toBeVisible();
  await page.goto('/#/profile');
  await page.getByRole('radio', { name: 'English', exact: true }).check();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.getByRole('heading', { name: 'My profile', exact: true })).toBeVisible();
});

for (const language of ['en', 'ur']) for (const [width, height] of [[375, 548], [390, 664], [1280, 633]]) {
  test(`${language}: keypad and scan inputs fit ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    if (language === 'ur') await page.getByRole('button', { name: 'اردو' }).click();
    await page.getByRole('button', { name: new RegExp('^Anas\\b') }).click();
    const keypad = page.locator('.yf-keypad');
    await expect(keypad).toBeVisible();
    const zero = await keypad.getByRole('button', { name: '0', exact: true }).boundingBox();
    expect(zero!.y + zero!.height).toBeLessThanOrEqual(height);
    expect(zero!.width).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.scrollingElement!.scrollHeight - innerHeight)).toBeLessThanOrEqual(1);
    await page.getByLabel(language === 'ur' ? 'چار ہندسوں کا پن' : '4-digit PIN').fill('2468');
    await expect(page.getByRole('heading', { name: language === 'ur' ? 'گھر' : 'Home', exact: true })).toBeVisible();
    await page.route('**/api/v1/model', route => route.fulfill({ json: { ready: true, model_version: 'scanner-v8', mode: 'scanner' } }));
    await page.goto('/scan');
    // The rebuilt scanner shows a status line only while it is not ready, so "ready" is: no offline alert,
    // and the first capture control (Take photo) is on screen.
    const open = page.getByRole('main').getByRole('button', { name: language === 'ur' ? 'تصویر لیں' : 'Take photo', exact: true });
    await expect(open).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    const limit = height;
    const fabricCamera = await open.boundingBox();
    expect(fabricCamera!.y + fabricCamera!.height).toBeLessThanOrEqual(limit - 4);
    await page.getByRole('button', { name: language === 'ur' ? 'یارن کاؤنٹ' : 'Yarn count', exact: true }).click();
    const photo = page.getByRole('main').locator('input[type=file]:visible').first();
    const box = await photo.boundingBox();
    expect(box!.y + box!.height).toBeLessThanOrEqual(limit - 4);
  });
}
