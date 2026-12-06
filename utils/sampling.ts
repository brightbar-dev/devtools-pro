/**
 * Eyedropper sample size: one pixel, or the average of the 3×3 or 5×5 pixels around it.
 * Pure functions over RGBA bytes (the shape of `ImageData.data`), so they run in Node.
 */

export const SAMPLE_SIZES = [1, 3, 5] as const;
export type SampleSize = (typeof SAMPLE_SIZES)[number];

export const DEFAULT_SAMPLE_SIZE: SampleSize = 1;

/** The `storage.local` key the Settings page writes and the inspector reads on each pick. */
export const SAMPLE_SIZE_KEY = 'eyedropperSample';

export function isSampleSize(value: unknown): value is SampleSize {
  return typeof value === 'number' && (SAMPLE_SIZES as readonly number[]).includes(value);
}

/** The stored size (a number, or the string a form control holds), or 1 px for anything else. */
export function sampleSizeFrom(value: unknown): SampleSize {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return isSampleSize(n) ? n : DEFAULT_SAMPLE_SIZE;
}

export function sampleLabel(size: SampleSize): string {
  return size === 1 ? '1 px' : `${size}×${size} average`;
}

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** Half-open pixel bounds [x0, x1) × [y0, y1). */
export interface SampleWindow {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * The `size`×`size` window centred on pixel (x, y), cut off at the image edge. Near an edge the
 * window is smaller rather than shifted, so it stays centred on the pixel that was pointed at.
 */
export function samplingWindow(x: number, y: number, size: SampleSize, width: number, height: number): SampleWindow {
  const reach = (size - 1) / 2;
  return {
    x0: Math.max(0, x - reach),
    y0: Math.max(0, y - reach),
    x1: Math.min(width, x + reach + 1),
    y1: Math.min(height, y + reach + 1),
  };
}

/**
 * The mean colour of the window around (x, y) in an image of RGBA bytes, row by row. The mean is
 * taken over the sRGB values as stored (what a colour picker shows), rounded to the nearest
 * integer, and alpha is ignored: a tab capture is opaque. Returns null when the point is outside
 * the image or the data is too short.
 */
export function averagePixels(data: ArrayLike<number>, width: number, height: number, x: number, y: number, size: SampleSize): Rgb | null {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= width || y >= height) return null;
  if (data.length < width * height * 4) return null;
  const w = samplingWindow(x, y, size, width, height);
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (let row = w.y0; row < w.y1; row++) {
    for (let col = w.x0; col < w.x1; col++) {
      const i = (row * width + col) * 4;
      r += data[i]!;
      g += data[i + 1]!;
      b += data[i + 2]!;
      count++;
    }
  }
  return { r: Math.round(r / count), g: Math.round(g / count), b: Math.round(b / count) };
}

/** `#rrggbb`, lower case, each channel clamped to 0–255. */
export function rgbToHex({ r, g, b }: Rgb): string {
  const part = (v: number) => Math.min(255, Math.max(0, Math.round(v))).toString(16).padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`;
}

/**
 * The image pixel under a point in CSS pixels. A capture is in device pixels and the viewport in
 * CSS pixels, so the scale is the ratio of the two sizes (it also covers page zoom). Clamped
 * into the image; null when either size is not positive.
 */
export function imagePixel(clientPos: number, viewportSize: number, imageSize: number): number | null {
  if (!(viewportSize > 0) || !(imageSize > 0) || !Number.isFinite(clientPos)) return null;
  return Math.min(imageSize - 1, Math.max(0, Math.floor((clientPos * imageSize) / viewportSize)));
}
