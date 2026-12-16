/**
 * The Scanned-look pipeline: every page of a PDF is rasterised with pdf.js, given the
 * re-photographed look (tilt, feeder warp, colour wash, sensor grain, edge falloff), and
 * re-embedded as one JPEG into a fresh pdf-lib document at the original page size. Text becomes
 * pixels on purpose — that is what a scan is. Reached only from a worker: this module pulls
 * pdf.js and pdf-lib, and nothing else may grow that chunk.
 */

import { PDFDocument } from 'pdf-lib';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { applyColorPass, pageRotationDegrees, warpOffsets, type RasterImage } from './effects';
import { mulberry32, clamp01, scanJpegQuality, scanRasterWidth, type ScanOptions } from './settings';

GlobalWorkerOptions.workerSrc = workerUrl;

export interface ScanProgress {
  page: number;
  total: number;
}

export interface ScanOutcome {
  bytes: Uint8Array;
  before: number;
  after: number;
  pages: number;
}

export interface ScanPreview {
  /** the finished JPEG of the page, ready for an <img> */
  jpeg: Uint8Array;
  width: number;
  height: number;
}

const STRIP_WIDTH = 3;

function pageRng(options: ScanOptions, pageIndex: number): () => number {
  return mulberry32(((options.seed >>> 0) ^ ((pageIndex + 1) * 0x9e3779b9)) >>> 0);
}

/** Rasterise one page and give it the scanned look; returns the JPEG and the paper's point size. */
async function renderScanPage(
  doc: PDFDocumentProxy,
  pageIndex: number,
  options: ScanOptions,
): Promise<{ jpeg: Uint8Array; ptWidth: number; ptHeight: number }> {
  const page = await doc.getPage(pageIndex + 1);
  const base = page.getViewport({ scale: 1 });
  const ptWidth = base.width;
  const ptHeight = base.height;
  const rasterWidth = scanRasterWidth(options.scale);
  const rasterHeight = Math.max(1, Math.round((rasterWidth * ptHeight) / ptWidth));
  const scale = rasterWidth / ptWidth;
  const rng = pageRng(options, pageIndex);
  const angle = pageRotationDegrees(options, rng);

  // 1. the plain raster, on white paper
  const plain = new OffscreenCanvas(rasterWidth, rasterHeight);
  const plainCtx = plain.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
  plainCtx.fillStyle = '#ffffff';
  plainCtx.fillRect(0, 0, rasterWidth, rasterHeight);
  // pdf.js v6 renders onto a canvas; its types say DOM canvas, the OffscreenCanvas a worker
  // has is API-identical for everything render touches — same cast the PDF reader's worker makes.
  await page.render({
    canvas: plain as unknown as HTMLCanvasElement,
    viewport: page.getViewport({ scale }),
  }).promise;

  // 2. tilt: the sheet lies a little rotated, paper filling the exposed corners
  const slack = 1 + (Math.abs(angle) > 0.01 ? 0.05 : 0);
  const wide = Math.ceil(rasterWidth * slack);
  const tall = Math.ceil(rasterHeight * slack);
  const tilted = new OffscreenCanvas(wide, tall);
  const tiltedCtx = tilted.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
  tiltedCtx.fillStyle = '#ffffff';
  tiltedCtx.fillRect(0, 0, wide, tall);
  tiltedCtx.translate(wide / 2, tall / 2);
  tiltedCtx.rotate((angle * Math.PI) / 180);
  tiltedCtx.drawImage(plain, -rasterWidth / 2, -rasterHeight / 2);

  // 3. feeder warp: the paper is drawn column by column with slow sinusoidal offsets
  const warped = new OffscreenCanvas(wide, tall);
  const warpedCtx = warped.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
  const stripCount = Math.ceil(wide / STRIP_WIDTH);
  const offsets = warpOffsets(stripCount, rasterHeight, options, rng);
  for (let strip = 0; strip < stripCount; strip += 1) {
    const sx = strip * STRIP_WIDTH;
    const sw = Math.min(STRIP_WIDTH, wide - sx);
    const dy = offsets[strip]!;
    warpedCtx.drawImage(tilted, sx, 0, sw, tall, sx, dy, sw, tall);
  }

  // 4. tonal pass: colour wash, softening, sensor grain, light falloff toward the edges
  const raster = warpedCtx.getImageData(0, 0, wide, tall);
  const image: RasterImage = { data: raster.data, width: wide, height: tall };
  applyColorPass(image, options, rng);
  warpedCtx.putImageData(raster, 0, 0);

  // 5. the scanner's crop: back to the page's own frame, edges trimmed like a real scan.
  //    A low Scale is a cheap sensor: the shot is also softly out of focus, which is what makes
  //    the slider read at a glance instead of only changing an invisible pixel count.
  const shot = new OffscreenCanvas(rasterWidth, rasterHeight);
  const shotCtx = shot.getContext('2d') as OffscreenCanvasRenderingContext2D;
  shotCtx.fillStyle = '#ffffff';
  shotCtx.fillRect(0, 0, rasterWidth, rasterHeight);
  const softness = (1 - clamp01(options.scale / 100)) * 1.8;
  if (softness > 0.05) shotCtx.filter = `blur(${softness.toFixed(2)}px)`;
  const cover = Math.max(rasterWidth / wide, rasterHeight / tall);
  const dw = wide * cover;
  const dh = tall * cover;
  shotCtx.drawImage(warped, (rasterWidth - dw) / 2, (rasterHeight - dh) / 2, dw, dh);
  shotCtx.filter = 'none';

  const blob = await shot.convertToBlob({ type: 'image/jpeg', quality: scanJpegQuality(options) });
  const jpeg = new Uint8Array(await blob.arrayBuffer());
  page.cleanup();
  return { jpeg, ptWidth, ptHeight };
}

/** One page is all the preview needs: it returns the raw JPEG instead of a whole PDF. */
export async function scanPreview(bytes: Uint8Array, options: ScanOptions): Promise<ScanPreview> {
  const task = getDocument({ data: new Uint8Array(bytes) });
  const doc = await task.promise;
  try {
    const { jpeg, ptWidth, ptHeight } = await renderScanPage(doc, 0, options);
    const width = scanRasterWidth(options.scale);
    return { jpeg, width, height: Math.round((width * ptHeight) / ptWidth) };
  } finally {
    await task.destroy();
  }
}

/** The whole document, every page re-shot with its own tilt and warp phase. */
export async function scanPdf(
  bytes: Uint8Array,
  options: ScanOptions,
  onProgress?: (progress: ScanProgress) => void,
): Promise<ScanOutcome> {
  const before = bytes.byteLength;
  const task = getDocument({ data: new Uint8Array(bytes) });
  const doc = await task.promise;
  const dest = await PDFDocument.create();
  try {
    const total = doc.numPages;
    for (let pageIndex = 0; pageIndex < total; pageIndex += 1) {
      const { jpeg, ptWidth, ptHeight } = await renderScanPage(doc, pageIndex, options);
      const image = await dest.embedJpg(jpeg);
      const page = dest.addPage([ptWidth, ptHeight]);
      page.drawImage(image, { x: 0, y: 0, width: ptWidth, height: ptHeight });
      onProgress?.({ page: pageIndex + 1, total });
    }
  } finally {
    await task.destroy();
  }
  const out = await dest.save({ useObjectStreams: true });
  return { bytes: out, before, after: out.byteLength, pages: dest.getPageCount() };
}
