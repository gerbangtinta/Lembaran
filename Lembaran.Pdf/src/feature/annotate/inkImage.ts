/**
 * Uploaded-signature conditioning, all of it offline: the paper behind the ink is detected and
 * dropped (a flood fill from the photo's edges — no model, no network), the ink's tones are
 * remapped by a slider, and the stroke's edge is feathered by another. The blend slider is not
 * an image operation — it becomes the placement opacity, because how ink melts into a page
 * depends on the page under it.
 */

export interface InkAdjust {
  /** 0–100: 0 keeps the uploaded ink exactly; 100 pulls every tone toward dark ink. */
  ramp: number;
  /** 0–100: 0 keeps soft scanner fringes; 100 cleans faint halos and tightens the stroke edge. */
  edge: number;
  /** When true, converts surviving ink pixels to grayscale (B&W). */
  mono?: boolean;
}

export interface InkSliderSettings {
  /** 0–100: 0 is a pasted sticker (opacity 1); 100 sinks into the paper (opacity 0.5). */
  blend: number;
  /** 0–100: 0 keeps the uploaded ink exactly; 100 pulls every tone toward dark ink. */
  ramp: number;
  /** 0–100: 0 keeps soft fringes; 100 cleans faint paper halos / tightens stroke edge. */
  cease: number;
  /** Convert ink to black & white (grayscale). */
  mono: boolean;
}

export const DEFAULT_INK_SLIDERS: InkSliderSettings = { blend: 35, ramp: 70, cease: 40, mono: false };
export const INK_SLIDERS_STORAGE_KEY = 'lembaran.pdf.inkAdjust';

const clampSlider = (value: unknown, fallback: number): number => {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : fallback;
};

/** Read persisted signature ink sliders, clamping to 0–100 and falling back to defaults. */
export function readInkSliders(
  storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null,
): InkSliderSettings {
  if (!storage) return { ...DEFAULT_INK_SLIDERS };
  try {
    const raw = storage.getItem(INK_SLIDERS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_INK_SLIDERS };
    const parsed = JSON.parse(raw) as Partial<InkSliderSettings & { edge?: number }> | null;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_INK_SLIDERS };
    return {
      blend: clampSlider(parsed.blend, DEFAULT_INK_SLIDERS.blend),
      ramp: clampSlider(parsed.ramp, DEFAULT_INK_SLIDERS.ramp),
      cease: clampSlider(parsed.cease ?? parsed.edge, DEFAULT_INK_SLIDERS.cease),
      mono: typeof parsed.mono === 'boolean' ? parsed.mono : DEFAULT_INK_SLIDERS.mono,
    };
  } catch {
    return { ...DEFAULT_INK_SLIDERS };
  }
}

/** Persist signature ink sliders for this device; ignores storage quota or privacy-mode errors. */
export function writeInkSliders(
  value: InkSliderSettings,
  storage: Pick<Storage, 'setItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null,
): void {
  if (!storage) return;
  try {
    const normalised: InkSliderSettings = {
      blend: clampSlider(value.blend, DEFAULT_INK_SLIDERS.blend),
      ramp: clampSlider(value.ramp, DEFAULT_INK_SLIDERS.ramp),
      cease: clampSlider(value.cease, DEFAULT_INK_SLIDERS.cease),
      mono: Boolean(value.mono),
    };
    storage.setItem(INK_SLIDERS_STORAGE_KEY, JSON.stringify(normalised));
  } catch {
    // ignore storage quota / private mode failures
  }
}

export interface RasterImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** How much ink sinks into the page when placed: a sticker at 0, printed-on-paper at 100. */
export function blendOpacity(blend: number): number {
  const b = Math.min(100, Math.max(0, Number.isFinite(blend) ? blend : 0)) / 100;
  return 1 - b * 0.5;
}

function distance2(pixel: Uint8ClampedArray, i: number, color: Rgb): number {
  const dr = pixel[i]! - color.r;
  const dg = pixel[i + 1]! - color.g;
  const db = pixel[i + 2]! - color.b;
  return dr * dr + dg * dg + db * db;
}

/** The paper's colour: the most common border colour, so a stroke touching the photo's edge cannot pull it. */
function borderColor(image: RasterImage): Rgb {
  const { data, width, height } = image;
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
  const visit = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    const key = ((data[i]! >> 4) << 8) | ((data[i + 1]! >> 4) << 4) | (data[i + 2]! >> 4);
    const bin = bins.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    bin.n += 1;
    bin.r += data[i]!;
    bin.g += data[i + 1]!;
    bin.b += data[i + 2]!;
    bins.set(key, bin);
  };
  for (let x = 0; x < width; x += 1) {
    visit(x, 0);
    if (height > 1) visit(x, height - 1);
  }
  for (let y = 1; y < height - 1; y += 1) {
    visit(0, y);
    if (width > 1) visit(width - 1, y);
  }
  let best: { n: number; r: number; g: number; b: number } | null = null;
  for (const bin of bins.values()) {
    if (!best || bin.n > best.n) best = bin;
  }
  if (!best || best.n === 0) return { r: 255, g: 255, b: 255 };
  // a stroke that runs off the photo's edge can be the most frequent border colour; the paper is
  // still the lighter one, so among the frequent bins the lightest is the background
  let paper: { n: number; r: number; g: number; b: number } = best;
  let paperLuma = (0.299 * paper.r + 0.587 * paper.g + 0.114 * paper.b) / paper.n;
  for (const bin of bins.values()) {
    if (bin.n < best.n * 0.25) continue;
    const luma = (0.299 * bin.r + 0.587 * bin.g + 0.114 * bin.b) / bin.n;
    if (luma > paperLuma) {
      paper = bin;
      paperLuma = luma;
    }
  }
  return { r: paper.r / paper.n, g: paper.g / paper.n, b: paper.b / paper.n };
}

/**
 * Build a coarse 16x16 local paper-colour map from the brightest quartile of each cell,
 * smoothed twice so dark ink strokes disappear and uneven lighting/shadows across a
 * photographed sheet are tracked accurately.
 */
function buildLocalPaperGrid(image: RasterImage, gridSize = 16): {
  cols: number;
  rows: number;
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
} {
  const { data, width, height } = image;
  const cols = Math.min(gridSize, Math.max(2, Math.floor(width / 4)));
  const rows = Math.min(gridSize, Math.max(2, Math.floor(height / 4)));
  const count = cols * rows;
  const r = new Float32Array(count);
  const g = new Float32Array(count);
  const b = new Float32Array(count);
  const fallback = borderColor(image);

  for (let gy = 0; gy < rows; gy += 1) {
    const y0 = Math.floor((gy * height) / rows);
    const y1 = Math.max(y0 + 1, Math.floor(((gy + 1) * height) / rows));
    for (let gx = 0; gx < cols; gx += 1) {
      const x0 = Math.floor((gx * width) / cols);
      const x1 = Math.max(x0 + 1, Math.floor(((gx + 1) * width) / cols));
      const samples: Array<{ luma: number; r: number; g: number; b: number }> = [];
      const stepY = Math.max(1, Math.floor((y1 - y0) / 8));
      const stepX = Math.max(1, Math.floor((x1 - x0) / 8));
      for (let y = y0; y < y1; y += stepY) {
        for (let x = x0; x < x1; x += stepX) {
          const i = (y * width + x) * 4;
          const pr = data[i]!;
          const pg = data[i + 1]!;
          const pb = data[i + 2]!;
          samples.push({ luma: 0.299 * pr + 0.587 * pg + 0.114 * pb, r: pr, g: pg, b: pb });
        }
      }
      const idx = gy * cols + gx;
      if (samples.length === 0) {
        r[idx] = fallback.r;
        g[idx] = fallback.g;
        b[idx] = fallback.b;
        continue;
      }
      samples.sort((a, c) => c.luma - a.luma);
      const take = Math.max(1, Math.ceil(samples.length * 0.25));
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let k = 0; k < take; k += 1) {
        sr += samples[k]!.r;
        sg += samples[k]!.g;
        sb += samples[k]!.b;
      }
      r[idx] = sr / take;
      g[idx] = sg / take;
      b[idx] = sb / take;
    }
  }

  for (let pass = 0; pass < 2; pass += 1) {
    const nr = new Float32Array(count);
    const ng = new Float32Array(count);
    const nb = new Float32Array(count);
    for (let gy = 0; gy < rows; gy += 1) {
      for (let gx = 0; gx < cols; gx += 1) {
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let n = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          const ny = Math.min(rows - 1, Math.max(0, gy + dy));
          for (let dx = -1; dx <= 1; dx += 1) {
            const nx = Math.min(cols - 1, Math.max(0, gx + dx));
            const k = ny * cols + nx;
            sr += r[k]!;
            sg += g[k]!;
            sb += b[k]!;
            n += 1;
          }
        }
        const idx = gy * cols + gx;
        nr[idx] = sr / n;
        ng[idx] = sg / n;
        nb[idx] = sb / n;
      }
    }
    r.set(nr);
    g.set(ng);
    b.set(nb);
  }
  return { cols, rows, r, g, b };
}

function sampleLocalPaper(
  grid: ReturnType<typeof buildLocalPaperGrid>,
  x: number,
  y: number,
  width: number,
  height: number,
): Rgb {
  const fx = (x / Math.max(1, width - 1)) * (grid.cols - 1);
  const fy = (y / Math.max(1, height - 1)) * (grid.rows - 1);
  const x0 = Math.min(grid.cols - 1, Math.max(0, Math.floor(fx)));
  const y0 = Math.min(grid.rows - 1, Math.max(0, Math.floor(fy)));
  const x1 = Math.min(grid.cols - 1, x0 + 1);
  const y1 = Math.min(grid.rows - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const i00 = y0 * grid.cols + x0;
  const i10 = y0 * grid.cols + x1;
  const i01 = y1 * grid.cols + x0;
  const i11 = y1 * grid.cols + x1;
  const bilerp = (arr: Float32Array) =>
    (arr[i00]! * (1 - tx) + arr[i10]! * tx) * (1 - ty) +
    (arr[i01]! * (1 - tx) + arr[i11]! * tx) * ty;
  return { r: bilerp(grid.r), g: bilerp(grid.g), b: bilerp(grid.b) };
}

/**
 * Auto background removal in place: a queue flood fill from every border pixel whose colour is
 * within tolerance of the local paper removes the page (tracking shadows/lighting gradients on
 * real photos), and a soft pass feathers the halo next to the strokes.
 */
export function removePaperBackground(image: RasterImage, tolerance = 44): void {
  const { data, width, height } = image;
  const useLocal = width >= 24 && height >= 24;
  const grid = useLocal ? buildLocalPaperGrid(image) : null;
  const flatBg = useLocal ? null : borderColor(image);
  const tol2 = tolerance * tolerance * 3;
  const soft2 = tol2 * 2.8;
  const visited = new Uint8Array(width * height);
  const queue: number[] = [];

  const paperAt = (x: number, y: number): Rgb =>
    grid ? sampleLocalPaper(grid, x, y, width, height) : flatBg!;

  const enqueue = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const p = y * width + x;
    if (visited[p]) return;
    visited[p] = 1;
    if (distance2(data, p * 4, paperAt(x, y)) <= tol2) queue.push(p);
  };

  for (let x = 0; x < width; x += 1) {
    enqueue(x, 0);
    enqueue(x, height - 1);
  }
  for (let y = 0; y < height; y += 1) {
    enqueue(0, y);
    enqueue(width - 1, y);
  }

  while (queue.length > 0) {
    const p = queue.pop()!;
    data[p * 4 + 3] = 0;
    const x = p % width;
    const y = (p - x) / width;
    enqueue(x + 1, y);
    enqueue(x - 1, y);
    enqueue(x, y + 1);
    enqueue(x, y - 1);
  }

  // soft halo: only pixels that TOUCH the removed paper get feathered — a paper pocket enclosed
  // by a stroke (the inside of an "o") never neighbours removed paper and must survive intact
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      if (data[p * 4 + 3] === 0) continue;
      const touchesRemoved =
        (x > 0 && data[(p - 1) * 4 + 3] === 0) ||
        (x < width - 1 && data[(p + 1) * 4 + 3] === 0) ||
        (y > 0 && data[(p - width) * 4 + 3] === 0) ||
        (y < height - 1 && data[(p + width) * 4 + 3] === 0);
      if (!touchesRemoved) continue;
      const d = distance2(data, p * 4, paperAt(x, y));
      if (d <= soft2) {
        const keep = Math.min(1, Math.max(0, (d - tol2) / (soft2 - tol2)));
        data[p * 4 + 3] = data[p * 4 + 3]! * keep;
      }
    }
  }
}

/** The ink's tones move toward dark: a gamma on each channel that keeps pure black and pure white. */
export function applyInkRamp(image: RasterImage, ramp: number): void {
  const k = Math.min(100, Math.max(0, Number.isFinite(ramp) ? ramp : 0)) / 100;
  if (k <= 0) return;
  const gamma = 1 + k * 1.4;
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v += 1) lut[v] = 255 * (v / 255) ** gamma;
  const { data } = image;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    data[i] = lut[data[i]!]!;
    data[i + 1] = lut[data[i + 1]!]!;
    data[i + 2] = lut[data[i + 2]!]!;
  }
}

/** Feather the stroke's edge: a box blur over the alpha channel only, radius from the slider. */
export function featherEdge(image: RasterImage, edge: number): void {
  const k = Math.min(100, Math.max(0, Number.isFinite(edge) ? edge : 0)) / 100;
  if (k <= 0) return;
  const { data, width, height } = image;
  const radius = Math.max(1, Math.round((k * Math.min(width, height)) / 60));
  const alpha = new Float32Array(width * height);
  for (let p = 0; p < width * height; p += 1) alpha[p] = data[p * 4 + 3]!;

  // two 1-D box passes (horizontal then vertical) are a blur fast enough to run per slider move
  const horizontal = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    let sum = 0;
    for (let x = -radius; x <= radius; x += 1) sum += alpha[y * width + Math.min(width - 1, Math.max(0, x))]!;
    for (let x = 0; x < width; x += 1) {
      horizontal[y * width + x] = sum / (radius * 2 + 1);
      const leaving = alpha[y * width + Math.min(width - 1, Math.max(0, x - radius))]!;
      const arriving = alpha[y * width + Math.min(width - 1, Math.max(0, x + radius + 1))]!;
      sum += arriving - leaving;
    }
  }
  for (let x = 0; x < width; x += 1) {
    let sum = 0;
    for (let y = -radius; y <= radius; y += 1) sum += horizontal[Math.min(height - 1, Math.max(0, y)) * width + x]!;
    for (let y = 0; y < height; y += 1) {
      data[(y * width + x) * 4 + 3] = sum / (radius * 2 + 1);
      const leaving = horizontal[Math.min(height - 1, Math.max(0, y - radius)) * width + x]!;
      const arriving = horizontal[Math.min(height - 1, Math.max(0, y + radius + 1)) * width + x]!;
      sum += arriving - leaving;
    }
  }
}

/** Convert surviving ink pixels to black & white (grayscale) while preserving alpha. */
export function applyInkMono(image: RasterImage, mono: boolean): void {
  if (!mono) return;
  const { data } = image;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const luma = Math.round(0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!);
    data[i] = luma;
    data[i + 1] = luma;
    data[i + 2] = luma;
  }
}

/** Cease faint edge halos / residual paper fringes: 0 keeps soft edges, 100 cuts off low-alpha fringes. */
export function ceaseInkEdge(image: RasterImage, cease: number): void {
  const k = Math.min(100, Math.max(0, Number.isFinite(cease) ? cease : 0)) / 100;
  if (k <= 0) return;
  const cutoff = Math.round(k * 160);
  const { data } = image;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3]!;
    if (a === 0 || a === 255) continue;
    data[i + 3] = a <= cutoff ? 0 : Math.min(255, Math.round(((a - cutoff) / (255 - cutoff)) * 255));
  }
}

/** The whole pipeline over an uploaded picture, returning a transparent PNG ready to place. */
export async function processInkImage(
  source: Blob,
  adjust: InkAdjust,
): Promise<{ blob: Blob; aspect: number }> {
  const bitmap = await createImageBitmap(source);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    bitmap.close();
    throw new Error('The picture could not be processed.');
  }
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();

  const raster = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const image: RasterImage = { data: raster.data, width: canvas.width, height: canvas.height };
  removePaperBackground(image, 44 + Math.round((Math.min(100, Math.max(0, adjust.edge)) / 100) * 32));
  applyInkMono(image, Boolean(adjust.mono));
  applyInkRamp(image, adjust.ramp);
  ceaseInkEdge(image, adjust.edge);
  ctx.putImageData(raster, 0, 0);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((value) => resolve(value), 'image/png'),
  );
  if (!blob) throw new Error('The processed picture could not be read.');
  return { blob, aspect: canvas.width / Math.max(1, canvas.height) };
}
