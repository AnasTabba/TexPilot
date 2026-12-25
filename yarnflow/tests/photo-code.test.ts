import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { grayFromRgba, halfSize, quarterTurn, readPhotoCode, type Gray } from '../src/shared/photo-code.ts';

// The same reader the app loads in the browser (@zxing/library comes with @zxing/browser), and the QR maker the app uses for labels.
const require = createRequire(import.meta.url);
const zxing = require('@zxing/library');
const QRCode = require('qrcode');
console.warn = () => {}; // ZXing prints a warning for every format that does not match.

/** A sharp batch label as a picture: black modules on white, `scale` pixels each, with a white border. */
function label(text: string, scale = 10, margin = 4): Gray {
  const modules = QRCode.create(text, { errorCorrectionLevel: 'M' }).modules;
  const side = (modules.size + 2 * margin) * scale;
  const rgba = new Uint8ClampedArray(side * side * 4).fill(255);
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const row = Math.floor(y / scale) - margin, column = Math.floor(x / scale) - margin;
    if (row >= 0 && column >= 0 && row < modules.size && column < modules.size && modules.get(row, column)) rgba.fill(0, (y * side + x) * 4, (y * side + x) * 4 + 3);
  }
  return grayFromRgba(rgba, side, side);
}

function firstLookOnly(gray: Gray) {
  const reader = new zxing.MultiFormatReader(); reader.setHints(new Map());
  return reader.decodeWithState(new zxing.BinaryBitmap(new zxing.HybridBinarizer(new zxing.RGBLuminanceSource(gray.data, gray.width, gray.height)))).getText();
}

// Batch ids whose sharp label ZXing misses on its first look: the data forms a false corner marker. The first is the
// batch from a failed e2e run on 24 Dec ("a real generated QR photo is decoded..."); about 1 label in 20 is like this.
const missedAtFirstLook = [
  'YF:406bf99e-c283-454a-afbc-8e13ec7810c3',
  'YF:00000000-0000-4000-8000-000000000000',
  'YF:690a4925-1c65-4783-8127-c60a377fe64c',
  'YF:cb098870-4de0-496b-bb44-9dfd633cc2c5',
  'YF:c1e984b4-9b4a-42cd-8934-43bfafa36a1d',
  'YF:5567ddef-a372-47be-9df4-2c0029ab20cd',
];

test('a sharp batch label that the reader misses on its first look is still read', () => {
  for (const text of missedAtFirstLook) {
    const gray = label(text);
    assert.throws(() => firstLookOnly(gray), undefined, `${text}: this label should be one the first look misses`);
    assert.equal(readPhotoCode(zxing, gray), text);
    assert.equal(readPhotoCode(zxing, gray, { qrOnly: true }), text);
  }
});

test('ordinary labels, small saved label images and a turned photo read as before', () => {
  for (const text of ['YF:1b4e28ba-2fa1-41d2-883f-0016d3cca427', 'YF:9f8c7c1e-6d1b-4a59-8f8e-3c0b2a1d4e5f']) {
    assert.equal(readPhotoCode(zxing, label(text)), text);
    assert.equal(readPhotoCode(zxing, label(text, 7, 2)), text);
    assert.equal(readPhotoCode(zxing, quarterTurn(label(text))), text);
  }
});

test('a picture with no code still reports that nothing was found', () => {
  const blank = grayFromRgba(new Uint8ClampedArray(200 * 120 * 4).fill(255), 200, 120);
  assert.throws(() => readPhotoCode(zxing, blank), (error: Error) => error.constructor.name === 'NotFoundException');
});

test('grey, quarter turn and half size keep the picture', () => {
  // Transparent pixels are white, as in ZXing's own browser reader; others use its weights.
  const gray = grayFromRgba(new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 10, 20, 30, 0, 200, 100, 50, 255, 0, 0, 0, 255, 255, 255, 255, 255]), 3, 2);
  assert.deepEqual([...gray.data], [0, 255, 255, 124, 0, 255]);
  const turned = quarterTurn(gray);
  assert.deepEqual([turned.width, turned.height, ...turned.data], [2, 3, 124, 0, 0, 255, 255, 255]);
  const half = halfSize({ data: new Uint8ClampedArray([0, 255, 255, 255, 0, 0, 255, 255]), width: 4, height: 2 });
  assert.deepEqual([half.width, half.height, ...half.data], [2, 1, 64, 255]);
});
