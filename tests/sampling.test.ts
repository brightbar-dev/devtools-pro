import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SAMPLE_SIZE, SAMPLE_SIZES, averagePixels, imagePixel, isSampleSize, rgbToHex, sampleLabel, sampleSizeFrom, samplingWindow,
} from '../utils/sampling';

/** An RGBA image from rows of [r, g, b] triples. */
function image(rows: Array<Array<[number, number, number]>>) {
  const data: number[] = [];
  for (const row of rows) for (const [r, g, b] of row) data.push(r, g, b, 255);
  return { data: Uint8ClampedArray.from(data), width: rows[0]!.length, height: rows.length };
}

/** A w×h image where every pixel is `color`, except the pixels listed in `overrides` ("x,y"). */
function flat(w: number, h: number, color: [number, number, number], overrides: Record<string, [number, number, number]> = {}) {
  const rows = Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => overrides[`${x},${y}`] ?? color));
  return image(rows);
}

describe('sample size setting', () => {
  it('offers 1 px, 3×3 and 5×5, defaulting to 1 px', () => {
    expect(SAMPLE_SIZES).toEqual([1, 3, 5]);
    expect(DEFAULT_SAMPLE_SIZE).toBe(1);
  });

  it('reads a stored number or a form value', () => {
    expect(sampleSizeFrom(3)).toBe(3);
    expect(sampleSizeFrom(5)).toBe(5);
    expect(sampleSizeFrom('3')).toBe(3);
    expect(sampleSizeFrom('5')).toBe(5);
    expect(sampleSizeFrom(1)).toBe(1);
  });

  it('falls back to 1 px for anything that is not an offered size', () => {
    for (const bad of [undefined, null, 0, 2, 4, 7, -3, 3.5, NaN, '', ' ', '2', 'big', '3x3', [], {}, true]) {
      expect(sampleSizeFrom(bad)).toBe(1);
    }
    expect(isSampleSize('3')).toBe(false);
    expect(isSampleSize(3)).toBe(true);
  });

  it('labels each size', () => {
    expect(sampleLabel(1)).toBe('1 px');
    expect(sampleLabel(3)).toBe('3×3 average');
    expect(sampleLabel(5)).toBe('5×5 average');
  });
});

describe('samplingWindow', () => {
  it('is centred on the pixel, one pixel wider on each side per step', () => {
    expect(samplingWindow(10, 10, 1, 100, 100)).toEqual({ x0: 10, y0: 10, x1: 11, y1: 11 });
    expect(samplingWindow(10, 10, 3, 100, 100)).toEqual({ x0: 9, y0: 9, x1: 12, y1: 12 });
    expect(samplingWindow(10, 10, 5, 100, 100)).toEqual({ x0: 8, y0: 8, x1: 13, y1: 13 });
  });

  it('is cut off at the image edge rather than shifted', () => {
    expect(samplingWindow(0, 0, 5, 100, 100)).toEqual({ x0: 0, y0: 0, x1: 3, y1: 3 });
    expect(samplingWindow(99, 99, 3, 100, 100)).toEqual({ x0: 98, y0: 98, x1: 100, y1: 100 });
    expect(samplingWindow(1, 50, 5, 100, 100)).toEqual({ x0: 0, y0: 48, x1: 4, y1: 53 });
  });
});

describe('averagePixels', () => {
  it('1 px is exactly the pixel pointed at', () => {
    const img = flat(5, 5, [10, 20, 30], { '2,2': [200, 100, 50] });
    expect(averagePixels(img.data, img.width, img.height, 2, 2, 1)).toEqual({ r: 200, g: 100, b: 50 });
  });

  it('3×3 averages the nine pixels around the point', () => {
    // A black centre in a white field: 8 white + 1 black = 255 * 8 / 9 = 226.67 → 227.
    const img = flat(5, 5, [255, 255, 255], { '2,2': [0, 0, 0] });
    expect(averagePixels(img.data, img.width, img.height, 2, 2, 3)).toEqual({ r: 227, g: 227, b: 227 });
  });

  it('5×5 averages twenty-five pixels, and ignores a pixel outside its window', () => {
    const img = flat(9, 9, [100, 100, 100], { '4,4': [200, 200, 200], '0,0': [0, 0, 0] });
    // Centre (4,4) with reach 2 covers x,y in 2..6, which does not include (0,0): (24 * 100 + 200) / 25 = 104.
    expect(averagePixels(img.data, img.width, img.height, 4, 4, 5)).toEqual({ r: 104, g: 104, b: 104 });
    // 3×3 around (4,4): (8 * 100 + 200) / 9 = 111.1
    expect(averagePixels(img.data, img.width, img.height, 4, 4, 3)).toEqual({ r: 111, g: 111, b: 111 });
  });

  it('averages each channel on its own', () => {
    const img = image([
      [[255, 0, 0], [0, 255, 0], [0, 0, 255]],
      [[255, 0, 0], [0, 255, 0], [0, 0, 255]],
      [[255, 0, 0], [0, 255, 0], [0, 0, 255]],
    ]);
    expect(averagePixels(img.data, img.width, img.height, 1, 1, 3)).toEqual({ r: 85, g: 85, b: 85 });
    const gradient = image([[[0, 90, 255], [30, 60, 225], [60, 30, 195]]]);
    expect(averagePixels(gradient.data, gradient.width, gradient.height, 1, 0, 3)).toEqual({ r: 30, g: 60, b: 225 });
  });

  it('rounds to the nearest integer', () => {
    const img = image([[[0, 0, 0], [1, 1, 1], [1, 1, 1]]]);
    // (0 + 1 + 1) / 3 = 0.67 → 1
    expect(averagePixels(img.data, img.width, img.height, 1, 0, 3)).toEqual({ r: 1, g: 1, b: 1 });
    const half = image([[[0, 0, 0], [1, 1, 1]]]);
    expect(averagePixels(half.data, half.width, half.height, 0, 0, 3)).toEqual({ r: 1, g: 1, b: 1 }); // 0.5 → 1
  });

  it('averages only the pixels that exist at a corner', () => {
    const img = flat(4, 4, [40, 40, 40], { '0,0': [100, 100, 100] });
    // 5×5 at (0,0): the window is x,y in 0..2 → nine pixels: (100 + 8 * 40) / 9 = 46.67 → 47
    expect(averagePixels(img.data, img.width, img.height, 0, 0, 5)).toEqual({ r: 47, g: 47, b: 47 });
  });

  it('ignores alpha', () => {
    const data = Uint8ClampedArray.from([100, 100, 100, 0, 200, 200, 200, 255]);
    expect(averagePixels(data, 2, 1, 0, 0, 3)).toEqual({ r: 150, g: 150, b: 150 });
  });

  it('is null outside the image, off the pixel grid, or on short data', () => {
    const img = flat(3, 3, [1, 2, 3]);
    expect(averagePixels(img.data, 3, 3, -1, 0, 3)).toBeNull();
    expect(averagePixels(img.data, 3, 3, 3, 0, 3)).toBeNull();
    expect(averagePixels(img.data, 3, 3, 0, 3, 1)).toBeNull();
    expect(averagePixels(img.data, 3, 3, 1.5, 1, 1)).toBeNull();
    expect(averagePixels(img.data.slice(0, 20), 3, 3, 1, 1, 1)).toBeNull();
  });
});

describe('rgbToHex', () => {
  it('writes lower-case #rrggbb with padding', () => {
    expect(rgbToHex({ r: 0, g: 0, b: 0 })).toBe('#000000');
    expect(rgbToHex({ r: 255, g: 128, b: 1 })).toBe('#ff8001');
    expect(rgbToHex({ r: 10, g: 11, b: 12 })).toBe('#0a0b0c');
  });

  it('clamps and rounds out-of-range channels', () => {
    expect(rgbToHex({ r: 300, g: -5, b: 127.6 })).toBe('#ff0080');
  });
});

describe('imagePixel', () => {
  it('maps CSS pixels to device pixels by the size ratio', () => {
    expect(imagePixel(100, 800, 800)).toBe(100); // 1x
    expect(imagePixel(100, 800, 1600)).toBe(200); // 2x
    expect(imagePixel(100.9, 800, 1600)).toBe(201); // fractional pointer positions floor
    expect(imagePixel(100, 800, 1000)).toBe(125); // 125% zoom: the ratio, not a rounded devicePixelRatio
  });

  it('clamps into the image', () => {
    expect(imagePixel(-5, 800, 1600)).toBe(0);
    expect(imagePixel(800, 800, 1600)).toBe(1599);
    expect(imagePixel(5000, 800, 1600)).toBe(1599);
  });

  it('is null when a size is not usable', () => {
    expect(imagePixel(10, 0, 100)).toBeNull();
    expect(imagePixel(10, 100, 0)).toBeNull();
    expect(imagePixel(NaN, 100, 100)).toBeNull();
  });
});
