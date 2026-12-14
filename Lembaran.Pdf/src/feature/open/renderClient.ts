import type { PDFDocumentProxy } from 'pdfjs-dist';
import type {
  RenderJobRequest,
  RenderKind,
  RenderPriority,
  WorkerRequest,
  WorkerResponse,
} from './render.worker';

export type { RenderKind, RenderPriority };

export interface RenderParams {
  priority: RenderPriority;
  kind: RenderKind;
  pageNumber: number;
  scale: number;
  rotation: number;
  width: number;
  height: number;
  transform?: [number, number, number, number, number, number];
}

export interface RenderHandle {
  promise: Promise<ImageBitmap | HTMLCanvasElement>;
  cancel(): void;
}

export interface PdfRenderClient {
  render(params: RenderParams): RenderHandle;
  destroy(): void;
}

export class RenderCancelledError extends Error {
  override readonly name = 'RenderingCancelledException';
  constructor() {
    super('Render cancelled');
  }
}

/**
 * Main-thread client for `render.worker.ts`.
 *
 * Transfers the PDF bytes once as a Transferable ArrayBuffer and receives rendered
 * ImageBitmaps back zero-copy. Falls back transparently to main-thread rendering
 * when Web Workers or OffscreenCanvas are unavailable (e.g. jsdom unit tests).
 */
export function createPdfRenderClient(
  bytes: Uint8Array,
  assetBase: string,
  fallbackDoc: PDFDocumentProxy | (() => PDFDocumentProxy | null),
): PdfRenderClient {
  const canUseWorker =
    typeof Worker !== 'undefined' &&
    typeof OffscreenCanvas !== 'undefined' &&
    typeof window !== 'undefined';

  if (!canUseWorker) {
    return createMainThreadFallback(fallbackDoc);
  }

  let worker: Worker | null = null;
  try {
    worker = new Worker(new URL('./render.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return createMainThreadFallback(fallbackDoc);
  }

  let nextId = 1;
  let disposed = false;
  const pending = new Map<
    number,
    { resolve: (bmp: ImageBitmap) => void; reject: (err: unknown) => void }
  >();

  worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
    const msg = event.data;
    if (msg.type === 'done') {
      const entry = pending.get(msg.id);
      if (!entry) {
        msg.bitmap.close();
        return;
      }
      pending.delete(msg.id);
      entry.resolve(msg.bitmap);
      return;
    }
    if (msg.type === 'error') {
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      entry.reject(msg.cancelled ? new RenderCancelledError() : new Error(msg.message));
      return;
    }
    if (msg.type === 'initError') {
      for (const entry of pending.values()) {
        entry.reject(new Error(msg.message));
      }
      pending.clear();
    }
  };

  worker.onerror = () => {
    for (const entry of pending.values()) {
      entry.reject(new Error('PDF render worker crashed'));
    }
    pending.clear();
  };

  // Resolve assetBase to an absolute same-origin URL so nested module workers resolve it cleanly.
  const absoluteBase = new URL(assetBase, window.location.origin).href;
  // Transfer a single ArrayBuffer once; main thread retains `bytes` for save/compress.
  const transferBuf = new Uint8Array(bytes).buffer;
  worker.postMessage(
    { type: 'init', data: transferBuf, assetBase: absoluteBase } satisfies WorkerRequest,
    [transferBuf],
  );

  return {
    render(params) {
      if (disposed || !worker) {
        return {
          promise: Promise.reject(new RenderCancelledError()),
          cancel: () => undefined,
        };
      }
      const id = nextId++;
      const promise = new Promise<ImageBitmap>((resolve, reject) => {
        pending.set(id, { resolve, reject });
      });
      const req: RenderJobRequest = { type: 'render', id, ...params };
      worker.postMessage(req);

      return {
        promise,
        cancel() {
          const entry = pending.get(id);
          if (!entry) return;
          pending.delete(id);
          entry.reject(new RenderCancelledError());
          if (!disposed && worker) {
            worker.postMessage({ type: 'cancel', id } satisfies WorkerRequest);
          }
        },
      };
    },
    destroy() {
      if (disposed) return;
      disposed = true;
      for (const entry of pending.values()) {
        entry.reject(new RenderCancelledError());
      }
      pending.clear();
      if (worker) {
        worker.postMessage({ type: 'dispose' } satisfies WorkerRequest);
        worker.terminate();
        worker = null;
      }
    },
  };
}

function createMainThreadFallback(fallbackDoc: PDFDocumentProxy | (() => PDFDocumentProxy | null)): PdfRenderClient {
  return {
    render(params) {
      let cancelled = false;
      let task: { cancel(): void } | null = null;
      const promise = (async () => {
        const doc = typeof fallbackDoc === 'function' ? fallbackDoc() : fallbackDoc;
        if (!doc) throw new Error('PDF document not ready');
        const page = await doc.getPage(params.pageNumber);
        if (cancelled) throw new RenderCancelledError();
        const viewport = page.getViewport({ scale: params.scale, rotation: params.rotation });
        const scratch = document.createElement('canvas');
        scratch.width = Math.max(1, Math.floor(params.width));
        scratch.height = Math.max(1, Math.floor(params.height));
        const renderTask = page.render({
          canvas: scratch,
          viewport,
          ...(params.transform ? { transform: params.transform } : {}),
        });
        task = renderTask;
        await renderTask.promise;
        if (cancelled) throw new RenderCancelledError();
        return scratch;
      })();
      return {
        promise,
        cancel() {
          cancelled = true;
          task?.cancel();
        },
      };
    },
    destroy() {
      // fallback borrows doc owned by usePdfDocument
    },
  };
}
