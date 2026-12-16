import { describe, expect, it } from 'vitest';
import { applyColorPass, pageRotationDegrees, warpOffsets, type RasterImage } from './effects';
import { NEUTRAL_SCAN, clampScanOptions, mulberry32, randomScanSetup, scanRasterWidth, type ScanOptions } from './settings';

function solidImage(width: number, height: number, color: [number, number, number]): RasterImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = color[0];
    data[i * 4 + 1] = color[1];
    data[i * 4 + 2] = color[2];
    data[i * 4 + 3] = 255;
  }
  return { data, width, height };
}

/** Mean absolute difference between the red and green channels — high while colour survives. */
function channelSpread(image: RasterImage): number {
  let sum = 0;
  for (let i = 0; i < image.data.length; i += 4) sum += Math.abs(image.data[i]! - image.data[i + 1]!);
  return sum / (image.data.length / 4);
}

function variance(values: number[]): number {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
}

const options = (patch: Partial<ScanOptions>): ScanOptions => ({ ...NEUTRAL_SCAN, seed: 42, ...patch });

describe('scanned-look settings', () => {
  it('randomizes a believable setup inside scanner ranges', () => {
    for (let i = 0; i < 20; i += 1) {
      const setup = randomScanSetup(i + 1);
      expect(setup.shape).toBeGreaterThanOrEqual(25);
      expect(setup.shape).toBeLessThanOrEqual(75);
      expect(setup.color).toBeGreaterThanOrEqual(35);
      expect(setup.color).toBeLessThanOrEqual(85);
      expect(setup.scale).toBeGreaterThanOrEqual(45);
      expect(setup.scale).toBeLessThanOrEqual(80);
      expect(setup.rotation).toBeGreaterThanOrEqual(25);
      expect(setup.rotation).toBeLessThanOrEqual(75);
      expect(Number.isInteger(setup.seed)).toBe(true);
    }
    // a re-roll is actually a re-roll: two dozen setups must not all agree
    const shapes = new Set(Array.from({ length: 24 }, (_, i) => randomScanSetup(i * 97 + 5).shape));
    expect(shapes.size).toBeGreaterThan(1);
  });

  it('clamps patched sliders and keeps the seed', () => {
    const clamped = clampScanOptions({ shape: 400, color: -20 }, NEUTRAL_SCAN);
    expect(clamped.shape).toBe(100);
    expect(clamped.color).toBe(0);
    expect(clamped.scale).toBe(NEUTRAL_SCAN.scale);
    expect(clamped.rotation).toBe(NEUTRAL_SCAN.rotation);
    expect(clamped.seed).toBe(NEUTRAL_SCAN.seed);
  });

  it('maps the scale slider onto the raster width window', () => {
    expect(scanRasterWidth(0)).toBeLessThan(scanRasterWidth(100));
    expect(scanRasterWidth(100)).toBeLessThanOrEqual(1800);
    expect(scanRasterWidth(-5)).toBe(scanRasterWidth(0));
  });
});

describe('scanned-look page randomness', () => {
  it('is deterministic per seed and differs per page', () => {
    const a = pageRotationDegrees({ ...NEUTRAL_SCAN, rotation: 80 }, mulberry32(42));
    const b = pageRotationDegrees({ ...NEUTRAL_SCAN, rotation: 80 }, mulberry32(42));
    expect(a).toBeCloseTo(b, 10);
    expect(Math.abs(a)).toBeLessThanOrEqual(3 * 0.8 + 1e-9);

    const seen = new Set<number>();
    for (let page = 0; page < 8; page += 1) {
      seen.add(pageRotationDegrees({ ...NEUTRAL_SCAN, rotation: 80 }, mulberry32(42 + page * 7)));
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it('warps with bounded offsets, and zero shape means flat paper', () => {
    const strong = warpOffsets(120, 1000, { ...NEUTRAL_SCAN, shape: 100 }, mulberry32(1));
    expect(Math.max(...strong.map(Math.abs))).toBeGreaterThan(2);
    const flat = warpOffsets(120, 1000, { ...NEUTRAL_SCAN, shape: 0 }, mulberry32(1));
    expect(Math.max(...flat.map(Math.abs))).toBe(0);
  });
});

describe('scanned-look colour pass', () => {
  it('is deterministic for one seed', () => {
    const make = () => solidImage(8, 8, [200, 90, 40]);
    const first = make();
    const second = make();
    applyColorPass(first, options({ color: 60, shape: 30 }), mulberry32(9));
    applyColorPass(second, options({ color: 60, shape: 30 }), mulberry32(9));
    expect(Array.from(first.data)).toEqual(Array.from(second.data));
  });

  it('washes the colour out as the slider rises', () => {
    const low = solidImage(16, 16, [200, 60, 30]);
    const high = solidImage(16, 16, [200, 60, 30]);
    applyColorPass(low, options({ color: 0, shape: 0 }), mulberry32(5));
    applyColorPass(high, options({ color: 100, shape: 0 }), mulberry32(5));
    expect(channelSpread(high)).toBeLessThan(channelSpread(low));
    // a photocopy of a saturated page has almost no channel disagreement left
    expect(channelSpread(high)).toBeLessThan(12);
  });

  it('black & white collapses every pixel to its luma, whatever the colour slider says', () => {
    const mono = solidImage(16, 16, [200, 60, 30]);
    applyColorPass(mono, options({ color: 0, shape: 0, mono: true }), mulberry32(5));
    expect(channelSpread(mono)).toBeLessThan(3);
  });

  it('adds sensor grain that grows with the distortion', () => {
    const readNoise = (shape: number) => {
      const image = solidImage(20, 20, [128, 128, 128]);
      applyColorPass(image, options({ shape, color: 0 }), mulberry32(3));
      return variance(Array.from({ length: 400 }, (_, i) => image.data[i * 4]!));
    };
    expect(readNoise(100)).toBeGreaterThan(readNoise(0));
  });

  it('darkens the paper edges more as the scan gets rougher', () => {
    const brightness = (shape: number, at: [number, number]) => {
      const image = solidImage(40, 40, [235, 235, 235]);
      applyColorPass(image, options({ shape, color: 0 }), mulberry32(11));
      const [x, y] = at;
      return image.data[(y * 40 + x) * 4]!;
    };
    const centerDelta = brightness(100, [20, 20]) - brightness(100, [0, 0]);
    expect(centerDelta).toBeGreaterThan(0);
  });
});
