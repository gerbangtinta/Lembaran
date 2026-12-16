/** Sliders and constants for the Scanned-look tool. No heavy imports: the hub's UI needs this,
 *  the pdf.js/pdf-lib pipeline lives in `./scan` and is reached only from the scan worker. */

export interface ScanOptions {
  /** 0–100: how much the paper bends and waves instead of lying flat. */
  shape: number;
  /** 0–100: original colours at 0, washed photocopy at 100. */
  color: number;
  /** 0–100: the raster the page is re-shot at — low is grainy, high is almost the original. */
  scale: number;
  /** 0–100: how far each page may be tilted (every page gets its own angle, like a real stack). */
  rotation: number;
  /** Base randomness: one seed per Generate, so re-generating re-shoots the scan. */
  seed: number;
  /** Black & white output: the colour wash becomes a grayscale photocopy instead. */
  mono?: boolean;
}

/** The Reset fallback — and the panel's opening state: a clean flat scan, paper undistorted. */
export const NEUTRAL_SCAN: ScanOptions = { shape: 0, color: 55, scale: 80, rotation: 0, seed: 7, mono: false };

/** Raster width in CSS pixels at the top of the scale slider (≈ 220 dpi on A4). */
export const MAX_SCAN_WIDTH = 1800;

/** Raster width at the bottom of the slider — deliberately coarse, like a cheap sensor. */
export const MIN_SCAN_WIDTH = 860;

export const MAX_SCAN_DEGREES = 3;

export function scanRasterWidth(scale: number): number {
  return Math.round(MIN_SCAN_WIDTH + (clamp01(scale / 100) * (MAX_SCAN_WIDTH - MIN_SCAN_WIDTH)));
}

/** JPEG artifacts follow the raster: a coarse re-shoot compresses like one. */
export function scanJpegQuality(options: ScanOptions): number {
  return 0.66 + clamp01(options.scale / 100) * 0.22;
}

export function scanMaxDegrees(options: ScanOptions): number {
  return clamp01(options.rotation / 100) * MAX_SCAN_DEGREES;
}

/** Film grain grows with the distortion and the colour wash together. */
export function scanNoiseAmplitude(options: ScanOptions): number {
  return 2 + (options.shape / 100) * 15 + (options.color / 100) * 8;
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function clamp100(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value)));
}

/** Clamps anything a caller patched in, keeping the seed when it is absent. */
export function clampScanOptions(patch: Partial<ScanOptions>, base: ScanOptions): ScanOptions {
  return {
    shape: clamp100(patch.shape ?? base.shape),
    color: clamp100(patch.color ?? base.color),
    scale: clamp100(patch.scale ?? base.scale),
    rotation: clamp100(patch.rotation ?? base.rotation),
    seed: Number.isFinite(patch.seed) ? Math.floor(patch.seed as number) : base.seed,
    mono: patch.mono ?? base.mono ?? false,
  };
}

/**
 * The "AI-ish" default: a random-but-tasteful setup per run, the way two scans of the same
 * document never look identical. Every value stays inside believable scanner ranges so the
 * user can always nudge from a good starting point — and Reset returns to `NEUTRAL_SCAN`.
 */
export function randomScanSetup(seed = Date.now() % 0xffffffff): ScanOptions {
  const rng = mulberry32(seed);
  const range = (min: number, span: number) => Math.round(min + rng() * span);
  return {
    shape: range(25, 50),
    color: range(35, 50),
    scale: range(45, 35),
    rotation: range(25, 50),
    seed: Math.floor(rng() * 0xffffffff),
  };
}

/** Deterministic per-page randomness: the same seed reproduces the same scan exactly. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
