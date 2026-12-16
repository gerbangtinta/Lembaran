/** Pure scan-look math: the pixel transforms the Scanned tool applies to a rasterised page.
 *  No canvas types here — everything operates on plain arrays, so it is unit-testable in Node. */

import { scanNoiseAmplitude, type ScanOptions } from './settings';

/** The paper's own warm white, which a scanner's sensor tints the page toward. */
const PAPER_TINT = { r: 1.03, g: 1.0, b: 0.94 };

export interface RasterImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** Every page tilts a little differently: ±60–100 % of the slider's maximum, never zero-tilted at rest. */
export function pageRotationDegrees(options: ScanOptions, rng: () => number): number {
  const max = (options.rotation / 100) * 3;
  if (max <= 0.01) return 0;
  const magnitude = max * (0.55 + rng() * 0.45);
  return rng() < 0.5 ? -magnitude : magnitude;
}

/**
 * The wavy column offsets of a sheet pulled through a feeder: two slow sinusoids plus a fast
 * ripple, their phases random per page. Returns one dy (in px) for every strip position.
 */
export function warpOffsets(stripCount: number, rasterHeight: number, options: ScanOptions, rng: () => number): number[] {
  const shape = options.shape / 100;
  const a1 = shape * rasterHeight * 0.012;
  const a2 = shape * rasterHeight * 0.006;
  const p1 = rng() * Math.PI * 2;
  const p2 = rng() * Math.PI * 2;
  const period1 = Math.max(3, stripCount / (1.1 + rng() * 0.8));
  const period2 = Math.max(2, stripCount / (3 + rng() * 3));
  const offsets: number[] = new Array(stripCount);
  for (let i = 0; i < stripCount; i += 1) {
    offsets[i] = a1 * Math.sin((i / period1) * Math.PI + p1) + a2 * Math.sin((i / period2) * Math.PI * 2 + p2);
  }
  return offsets;
}

/**
 * The tonal pass in place: colour washes toward a warm photocopy, contrast softens, edges
 * darken slightly (vignette) and sensor grain lands on every pixel. A single random value is
 * reused per pixel across channels, the way sensor noise actually behaves.
 */
export function applyColorPass(image: RasterImage, options: ScanOptions, rng: () => number): void {
  const { data, width, height } = image;
  const colorMix = options.color / 100;
  const shapeMix = options.shape / 100;
  const noise = scanNoiseAmplitude(options);
  // black & white is a grayscale photocopy: every pixel collapses to its luma first
  const desat = options.mono ? 1 : colorMix;
  const soften = 0.1 + colorMix * 0.14;
  const lift = colorMix * 10;

  for (let y = 0; y < height; y += 1) {
    const ny = (y / height) * 2 - 1;
    for (let x = 0; x < width; x += 1) {
      const nx = (x / width) * 2 - 1;
      // a scanner's light falls off toward the paper edge — stronger the more "re-shot" it is
      const edge = Math.max(Math.abs(nx), Math.abs(ny));
      const vignette = 1 - shapeMix * 0.09 * edge * edge;
      const i = (y * width + x) * 4;
      const r = data[i]!;
      const g = data[i + 1]!;
      const b = data[i + 2]!;
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      const grain = (rng() * 2 - 1) * noise;
      for (let c = 0; c < 3; c += 1) {
        const original = c === 0 ? r : c === 1 ? g : b;
        const tint = PAPER_TINT[c === 0 ? 'r' : c === 1 ? 'g' : 'b']!;
        const washed = luma * tint;
        let v = original * (1 - desat) + washed * desat;
        // soften toward paper white, then multiply the sensor's falloff back in
        v = v * (1 - soften) + 255 * soften * 0.55 + lift;
        v *= vignette;
        v += grain;
        data[i + c] = v;
      }
    }
  }
}
