/// <reference lib="webworker" />
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PooledCanvasFactory } from './canvasPool';

GlobalWorkerOptions.workerSrc = workerUrl;

// pdfjs-dist's display layer reads `document.baseURI` when validating same-origin
// fetches and `document.fonts` when registering embedded FontFaces for hinted text.
const workerFonts = (self as unknown as { fonts?: FontFaceSet }).fonts;
if (typeof globalThis.document === 'undefined') {
  (globalThis as unknown as { document: { baseURI: string; fonts?: FontFaceSet } }).document = {
    baseURI: self.location.href,
    ...(workerFonts ? { fonts: workerFonts } : {}),
  };
}

export type RenderPriority = 0 | 1 | 2 | 3;
export type RenderKind = 'base' | 'tile' | 'thumb';

export interface RenderJobRequest {
  type: 'render';
  id: number;
  priority: RenderPriority;
  kind: RenderKind;
  pageNumber: number;
  scale: number;
  rotation: number;
  width: number;
  height: number;
  transform?: [number, number, number, number, number, number];
}

export type WorkerRequest =
  | { type: 'init'; data: ArrayBuffer; assetBase: string }
  | RenderJobRequest
  | { type: 'cancel'; id: number }
  | { type: 'dispose' };

export type WorkerResponse =
  | { type: 'ready' }
  | { type: 'initError'; message: string }
  | { type: 'done'; id: number; bitmap: ImageBitmap }
  | { type: 'error'; id: number; message: string; cancelled?: boolean };

interface ActiveJob {
  req: RenderJobRequest;
  cancel(): void;
  preempted: boolean;
}

const THUMB_CACHE_MAX = 24;
const THUMB_PREVIEW_EDGE = 260;

let docPromise: Promise<PDFDocumentProxy> | null = null;
let loadingTask: ReturnType<typeof getDocument> | null = null;
const pageCache = new Map<number, Promise<PDFPageProxy>>();
/** Small cached preview per `${pageNumber}:${rotation}` so thumbnails never re-render 124 MP pages. */
const previewCache = new Map<string, ImageBitmap>();
const queue: RenderJobRequest[] = [];
const cancelledIds = new Set<number>();
let active: ActiveJob | null = null;
let scratchCanvas: OffscreenCanvas | null = null;

function isCancelledError(reason: unknown): boolean {
  return (
    typeof reason === 'object' &&
    reason !== null &&
    'name' in reason &&
    (reason as { name?: unknown }).name === 'RenderingCancelledException'
  );
}

function acquireScratch(w: number, h: number): OffscreenCanvas {
  const width = Math.max(1, Math.floor(w));
  const height = Math.max(1, Math.floor(h));
  if (!scratchCanvas) {
    scratchCanvas = new OffscreenCanvas(width, height);
  } else {
    if (scratchCanvas.width !== width) scratchCanvas.width = width;
    if (scratchCanvas.height !== height) scratchCanvas.height = height;
  }
  return scratchCanvas;
}

function getPageCached(doc: PDFDocumentProxy, pageNumber: number): Promise<PDFPageProxy> {
  let pending = pageCache.get(pageNumber);
  if (!pending) {
    pending = doc.getPage(pageNumber);
    pageCache.set(pageNumber, pending);
  }
  return pending;
}

function savePreview(key: string, source: ImageBitmap): void {
  const existing = previewCache.get(key);
  if (existing) {
    existing.close();
    previewCache.delete(key);
  }
  while (previewCache.size >= THUMB_CACHE_MAX) {
    const oldest = previewCache.keys().next().value;
    if (oldest === undefined) break;
    previewCache.get(oldest)?.close();
    previewCache.delete(oldest);
  }
  const maxDim = Math.max(source.width, source.height);
  const ratio = maxDim > THUMB_PREVIEW_EDGE ? THUMB_PREVIEW_EDGE / maxDim : 1;
  const w = Math.max(1, Math.round(source.width * ratio));
  const h = Math.max(1, Math.round(source.height * ratio));
  const mini = new OffscreenCanvas(w, h);
  const ctx = mini.getContext('2d', { alpha: false });
  if (!ctx) return;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(source, 0, 0, w, h);
  previewCache.set(key, mini.transferToImageBitmap());
}

function enqueue(req: RenderJobRequest): void {
  // Insert ordered by priority (0 = highest, 3 = lowest).
  let idx = queue.length;
  for (let i = 0; i < queue.length; i += 1) {
    if (queue[i]!.priority > req.priority) {
      idx = i;
      break;
    }
  }
  queue.splice(idx, 0, req);

  // If a priority-0 active base arrives while a lower-priority neighbor/thumb is running, preempt it.
  if (active && req.priority === 0 && active.req.priority >= 2) {
    active.preempted = true;
    active.cancel();
  }
  void pump();
}

async function pump(): Promise<void> {
  if (active || queue.length === 0 || !docPromise) return;
  const req = queue.shift()!;
  if (cancelledIds.delete(req.id)) {
    void pump();
    return;
  }

  // Fast-path: thumbnail can scale down an already-rendered base preview in <0.5 ms!
  const previewKey = `${req.pageNumber}:${req.rotation}`;
  if (req.kind === 'thumb') {
    const cached = previewCache.get(previewKey);
    if (cached) {
      const w = Math.max(1, Math.floor(req.width));
      const h = Math.max(1, Math.floor(req.height));
      const canvas = acquireScratch(w, h);
      const ctx = canvas.getContext('2d', { alpha: false });
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(cached, 0, 0, w, h);
        const bitmap = canvas.transferToImageBitmap();
        self.postMessage({ type: 'done', id: req.id, bitmap } satisfies WorkerResponse, [bitmap]);
        void pump();
        return;
      }
    }
  }

  let task: { cancel(): void; promise: Promise<void> } | null = null;
  const current: ActiveJob = {
    req,
    preempted: false,
    cancel: () => task?.cancel(),
  };
  active = current;

  try {
    const doc = await docPromise;
    if (cancelledIds.delete(req.id) || current.preempted) {
      if (current.preempted) enqueue(req);
      return;
    }

    const page = await getPageCached(doc, req.pageNumber);
    if (cancelledIds.delete(req.id) || current.preempted) {
      if (current.preempted) enqueue(req);
      return;
    }

    const viewport = page.getViewport({ scale: req.scale, rotation: req.rotation });
    const w = Math.max(1, Math.floor(req.width));
    const h = Math.max(1, Math.floor(req.height));
    const canvas = acquireScratch(w, h);

    task = page.render({
      canvas: canvas as unknown as HTMLCanvasElement,
      viewport,
      ...(req.transform ? { transform: req.transform } : {}),
    });

    await task.promise;
    if (cancelledIds.delete(req.id)) return;
    if (current.preempted) {
      enqueue(req);
      return;
    }

    const bitmap = canvas.transferToImageBitmap();
    if (req.kind === 'base') {
      savePreview(previewKey, bitmap);
    }
    self.postMessage({ type: 'done', id: req.id, bitmap } satisfies WorkerResponse, [bitmap]);
  } catch (reason) {
    if (current.preempted) {
      enqueue(req);
    } else if (cancelledIds.delete(req.id) || isCancelledError(reason)) {
      self.postMessage({
        type: 'error',
        id: req.id,
        message: 'cancelled',
        cancelled: true,
      } satisfies WorkerResponse);
    } else {
      self.postMessage({
        type: 'error',
        id: req.id,
        message: reason instanceof Error ? reason.message : String(reason),
      } satisfies WorkerResponse);
    }
  } finally {
    if (active === current) active = null;
    void pump();
  }
}

function disposeAll(): void {
  queue.length = 0;
  cancelledIds.clear();
  if (active) {
    active.cancel();
    active = null;
  }
  for (const bmp of previewCache.values()) bmp.close();
  previewCache.clear();
  pageCache.clear();
  if (scratchCanvas) {
    scratchCanvas.width = 0;
    scratchCanvas.height = 0;
    scratchCanvas = null;
  }
  docPromise = null;
  if (loadingTask) {
    void loadingTask.destroy();
    loadingTask = null;
  }
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  if (msg.type === 'init') {
    disposeAll();
    const base = msg.assetBase.replace(/\/$/, '');
    loadingTask = getDocument({
      data: new Uint8Array(msg.data),
      standardFontDataUrl: `${base}/standard_fonts/`,
      cMapUrl: `${base}/cmaps/`,
      cMapPacked: true,
      wasmUrl: `${base}/wasm/`,
      disableFontFace: !workerFonts,
      useSystemFonts: false,
      CanvasFactory: PooledCanvasFactory,
    });
    docPromise = loadingTask.promise;
    void docPromise
      .then(() => {
        self.postMessage({ type: 'ready' } satisfies WorkerResponse);
        void pump();
      })
      .catch((reason: unknown) => {
        self.postMessage({
          type: 'initError',
          message: reason instanceof Error ? reason.message : String(reason),
        } satisfies WorkerResponse);
      });
    return;
  }

  if (msg.type === 'render') {
    enqueue(msg);
    return;
  }

  if (msg.type === 'cancel') {
    const idx = queue.findIndex((item) => item.id === msg.id);
    if (idx !== -1) {
      queue.splice(idx, 1);
      return;
    }
    cancelledIds.add(msg.id);
    if (active && active.req.id === msg.id) {
      active.cancel();
    }
    return;
  }

  if (msg.type === 'dispose') {
    disposeAll();
  }
};
