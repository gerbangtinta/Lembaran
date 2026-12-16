import { describe, expect, it } from 'vitest';
import {
  applyInkMono,
  applyInkRamp,
  blendOpacity,
  ceaseInkEdge,
  DEFAULT_INK_SLIDERS,
  featherEdge,
  INK_SLIDERS_STORAGE_KEY,
  readInkSliders,
  removePaperBackground,
  writeInkSliders,
  type RasterImage,
} from './inkImage';

function image(width: number, height: number, paint: (x: number, y: number) => [number, number, number]): RasterImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = paint(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return { data, width, height };
}

const alphaAt = (image: RasterImage, x: number, y: number): number => image.data[(y * image.width + x) * 4 + 3]!;

describe('uploaded-signature background removal', () => {
  it('drops the paper and keeps the ink', () => {
    // white paper with a dark stroke through the middle
    const ink: RasterImage = image(9, 7, (x) => (x >= 4 ? [30, 30, 30] : [250, 250, 250]));
    removePaperBackground(ink, 44);
    expect(alphaAt(ink, 0, 0)).toBe(0);
    expect(alphaAt(ink, 3, 3)).toBe(0);
    expect(alphaAt(ink, 4, 3)).toBeGreaterThan(0);
    expect(alphaAt(ink, 8, 6)).toBeGreaterThan(0);
  });

  it('does not punch holes inside closed letters: only edge-connected paper is removed', () => {
    // paper outside, but the enclosed center is also paper-coloured — it must survive a flood fill
    const loop: RasterImage = image(9, 9, (x, y) => {
      const ring = x >= 3 && x <= 5 && y >= 2 && y <= 6;
      const inner = x === 4 && y >= 3 && y <= 5;
      if (ring && !inner) return [20, 20, 20];
      return [250, 250, 250];
    });
    removePaperBackground(loop, 44);
    expect(alphaAt(loop, 0, 0)).toBe(0);
    expect(alphaAt(loop, 8, 8)).toBe(0);
    // the ring stroke survives…
    expect(alphaAt(loop, 4, 2)).toBeGreaterThan(0);
    // …and the enclosed pocket survives too, because the fill never reached it
    expect(alphaAt(loop, 4, 4)).toBeGreaterThan(0);
  });

  it('tolerates a photographed, slightly grey page', () => {
    const photo: RasterImage = image(8, 8, (x, y) => (x >= 5 ? [40, 42, 40] : [205 + (y % 3), 206, 204]));
    removePaperBackground(photo, 60);
    expect(alphaAt(photo, 0, 0)).toBe(0);
    expect(alphaAt(photo, 7, 7)).toBeGreaterThan(0);
  });
});

describe('ink sliders', () => {
  it('ramp 0 keeps the bytes, ramp 100 darkens mid-tones and keeps the extremes', () => {
    const before = image(3, 1, (x) => [[0, 0, 0], [128, 128, 128], [255, 255, 255]][x] as [number, number, number]);
    const untouched = image(3, 1, (x) => [[0, 0, 0], [128, 128, 128], [255, 255, 255]][x] as [number, number, number]);
    applyInkRamp(before, 0);
    expect(Array.from(before.data)).toEqual(Array.from(untouched.data));

    const ramped = image(3, 1, (x) => [[0, 0, 0], [128, 128, 128], [255, 255, 255]][x] as [number, number, number]);
    applyInkRamp(ramped, 100);
    expect(ramped.data[0]).toBe(0);
    expect(ramped.data[4]).toBeLessThan(128);
    expect(ramped.data[8]).toBe(255);
  });

  it('edge 0 is a no-op and edge 100 spreads the alpha', () => {
    // a stroke with its paper already removed: only the ink column keeps its alpha
    const paint = (x: number): [number, number, number] => (x === 30 ? [0, 0, 0] : [250, 250, 250]);
    const sharp: RasterImage = image(61, 21, paint);
    const keep: RasterImage = image(61, 21, paint);
    removePaperBackground(sharp, 44);
    removePaperBackground(keep, 44);
    featherEdge(sharp, 0);
    expect(Array.from(sharp.data)).toEqual(Array.from(keep.data));

    const soft: RasterImage = image(61, 21, paint);
    removePaperBackground(soft, 44);
    featherEdge(soft, 100);
    expect(alphaAt(soft, 30, 10)).toBeLessThan(255);
    expect(alphaAt(soft, 29, 10)).toBeGreaterThan(0);
    expect(alphaAt(soft, 31, 10)).toBeGreaterThan(0);
  });

  it('blend maps onto placement opacity inside a printable range', () => {
    expect(blendOpacity(0)).toBe(1);
    expect(blendOpacity(100)).toBeCloseTo(0.5, 10);
    expect(blendOpacity(-10)).toBe(1);
    expect(blendOpacity(120)).toBeCloseTo(0.5, 10);
  });

  it('persists ink slider settings per device with clamping and safe fallback', () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
    };
    expect(readInkSliders(storage)).toEqual(DEFAULT_INK_SLIDERS);
    writeInkSliders({ blend: 60, ramp: 85, cease: 15, mono: true }, storage);
    expect(readInkSliders(storage)).toEqual({ blend: 60, ramp: 85, cease: 15, mono: true });

    map.set(INK_SLIDERS_STORAGE_KEY, '{"blend":150,"ramp":-5,"cease":"bad","mono":"yes"}');
    expect(readInkSliders(storage)).toEqual({
      blend: 100,
      ramp: 0,
      cease: DEFAULT_INK_SLIDERS.cease,
      mono: DEFAULT_INK_SLIDERS.mono,
    });

    map.set(INK_SLIDERS_STORAGE_KEY, '{not-json');
    expect(readInkSliders(storage)).toEqual(DEFAULT_INK_SLIDERS);
  });

  it('removes shadowed paper across uneven lighting and supports mono and cease', () => {
    // 48x48 photo with strong lighting gradient (245 on left -> 140 on right) and blue ink stroke in the center
    const shadowed: RasterImage = image(48, 48, (x, y) => {
      const paper = Math.round(245 - (x / 47) * 105);
      const isInk = x >= 20 && x <= 28 && y >= 18 && y <= 30;
      return isInk ? [20, 40, 150] : [paper, paper, paper - 4];
    });
    removePaperBackground(shadowed, 44);
    expect(alphaAt(shadowed, 2, 2)).toBe(0);
    expect(alphaAt(shadowed, 45, 45)).toBe(0);
    expect(alphaAt(shadowed, 24, 24)).toBe(255);

    applyInkMono(shadowed, true);
    const mid = (24 * 48 + 24) * 4;
    expect(shadowed.data[mid]).toBe(shadowed.data[mid + 1]);
    expect(shadowed.data[mid + 1]).toBe(shadowed.data[mid + 2]);

    // cease cleans low-alpha fringes while preserving solid ink
    shadowed.data[(1 * 48 + 1) * 4 + 3] = 40;
    ceaseInkEdge(shadowed, 50);
    expect(alphaAt(shadowed, 1, 1)).toBe(0);
    expect(alphaAt(shadowed, 24, 24)).toBe(255);
  });
});
