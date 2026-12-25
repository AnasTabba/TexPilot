// Reading a barcode or QR code from a photo or a saved label image (the "Read barcode photo" buttons).
//
// The reader (ZXing) misses some perfectly sharp QR codes on its first look: when the data modules happen to
// form a square that looks like a corner marker, it takes that square for a corner and gives up. About 1 batch
// label in 20 ("YF:" and a batch id, QR version 3) is affected at any size: 51 of 1000 random batch ids at 480 px,
// 81 of 1000 as the app's own 240 px label image (24 Dec). Each of those read at once when looked at as a clean,
// straight-on code, turned a quarter, or at half size, so a photo gets those looks too before the person is told
// that no code was found. With them, 0 of the same 3000 labels were missed.

/** A grey image: one byte per pixel, 0 is black, 255 is white. */
export type Gray = { data: Uint8ClampedArray; width: number; height: number };

/** The parts of @zxing/library this file uses; the app passes `await import('@zxing/library')`. */
type Zxing = Pick<typeof import('@zxing/library'), 'MultiFormatReader' | 'BinaryBitmap' | 'HybridBinarizer' | 'RGBLuminanceSource' | 'DecodeHintType' | 'BarcodeFormat'>;

/** Grey from RGBA pixels with ZXing's own weights; a fully transparent pixel counts as white, as in ZXing's browser reader. */
export function grayFromRgba(rgba: Uint8ClampedArray, width: number, height: number): Gray {
  const data = new Uint8ClampedArray(width * height);
  for (let i = 0, p = 0; p < data.length; i += 4, p++) {
    data[p] = rgba[i + 3] === 0 ? 255 : (306 * rgba[i] + 601 * rgba[i + 1] + 117 * rgba[i + 2] + 0x200) >> 10;
  }
  return { data, width, height };
}

/** A photo drawn at most `maxSide` pixels on its long side (phone photos are larger than the reader needs), as grey. Browser only. */
export async function photoPixels(file: Blob, maxSide: number): Promise<Gray> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) });
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) { bitmap.close(); throw new Error('No canvas'); }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return grayFromRgba(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
}

/** The image turned a quarter clockwise. */
export function quarterTurn({ data, width, height }: Gray): Gray {
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out[x * height + (height - 1 - y)] = data[y * width + x];
  return { data: out, width: height, height: width };
}

/** The image at half size, each pixel the average of four. */
export function halfSize({ data, width, height }: Gray): Gray {
  const w = Math.max(1, width >> 1), h = Math.max(1, height >> 1);
  const out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.min(width - 1, 2 * x), y0 = Math.min(height - 1, 2 * y), x1 = Math.min(width - 1, x0 + 1), y1 = Math.min(height - 1, y0 + 1);
    out[y * w + x] = (data[y0 * width + x0] + data[y0 * width + x1] + data[y1 * width + x0] + data[y1 * width + x1] + 2) >> 2;
  }
  return { data: out, width: w, height: h };
}

/** The looks a photo gets, in order: as it is, as a clean straight-on code, a quarter turned, and at half size. */
export function photoLooks(gray: Gray): { gray: () => Gray; pure: boolean }[] {
  return [
    { gray: () => gray, pure: false },
    { gray: () => gray, pure: true },
    { gray: () => quarterTurn(gray), pure: false },
    { gray: () => halfSize(gray), pure: false },
  ];
}

/**
 * The text of the first barcode found in any look; throws ZXing's "not found" error when no look has one.
 * `qrOnly` limits the reader to QR codes (roll labels); otherwise product barcodes are read too.
 */
export function readPhotoCode(zxing: Zxing, gray: Gray, { qrOnly = false } = {}): string {
  const { MultiFormatReader, BinaryBitmap, HybridBinarizer, RGBLuminanceSource, DecodeHintType, BarcodeFormat } = zxing;
  let last: unknown = new Error('No barcode found');
  for (const look of photoLooks(gray)) {
    const hints = new Map<import('@zxing/library').DecodeHintType, unknown>();
    if (qrOnly) hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE]);
    if (look.pure) hints.set(DecodeHintType.PURE_BARCODE, true);
    const reader = new MultiFormatReader();
    reader.setHints(hints);
    const image = look.gray();
    try { return reader.decodeWithState(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(image.data, image.width, image.height)))).getText(); }
    catch (error) { last = error; }
  }
  throw last;
}
