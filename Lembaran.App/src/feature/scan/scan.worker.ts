import { scanPdf, scanPreview } from '@lembaran/pdfkit/scan/engine';
import type { ScanOptions } from '@lembaran/pdfkit/scan';

// pdfjs-dist's display layer reads `document.baseURI` when validating same-origin fetches and
// `document.fonts` for hinted text; it also resolves its own worker URL against `window`.
// Inside a worker none of those exist — without the shims pdf.js silently falls back to
// "fake worker" mode, loading its worker script into THIS context and leaking its internal
// messages onto our channel. The same shim the PDF reader's own render worker carries, plus
// the window it needs to spawn a real nested worker.
const workerFonts = (self as unknown as { fonts?: FontFaceSet }).fonts;
if (typeof globalThis.document === 'undefined') {
  (globalThis as unknown as { document: { baseURI: string; fonts?: FontFaceSet } }).document = {
    baseURI: self.location.href,
    ...(workerFonts ? { fonts: workerFonts } : {}),
  };
}
if (typeof globalThis.window === 'undefined') {
  (globalThis as unknown as { window: unknown }).window = self;
}

type Incoming =
  | { type: 'open'; id: string; bytes: ArrayBuffer }
  | { type: 'preview'; id: string; options: ScanOptions }
  | { type: 'run'; id: string; options: ScanOptions }
  | { type: 'close'; id: string };

type Outgoing =
  | { type: 'preview'; id: string; jpeg: ArrayBuffer; width: number; height: number }
  | { type: 'progress'; id: string; page: number; total: number }
  | { type: 'done'; id: string; bytes: ArrayBuffer; before: number; after: number; pages: number }
  | { type: 'error'; id: string; message: string };

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Incoming>) => void) | null;
  postMessage(message: Outgoing, transfer?: Transferable[]): void;
};

let source: Uint8Array | null = null;

scope.onmessage = (event) => {
  const message = event.data as Incoming;
  // only our own protocol speaks here — a pdf.js fallback would leak its internal traffic
  if (!message || typeof message.type !== 'string') return;
  void (async () => {
    try {
      if (message.type === 'open') {
        source = new Uint8Array(message.bytes);
        return;
      }
      if (message.type === 'close') {
        source = null;
        return;
      }
      if (!source) throw new Error('The PDF is no longer loaded. Choose it again.');

      if (message.type === 'preview') {
        const preview = await scanPreview(source, message.options);
        const jpeg = preview.jpeg.buffer as ArrayBuffer;
        scope.postMessage(
          { type: 'preview', id: message.id, jpeg, width: preview.width, height: preview.height },
          [jpeg],
        );
        return;
      }

      const outcome = await scanPdf(source, message.options, (progress) => {
        scope.postMessage({ type: 'progress', id: message.id, page: progress.page, total: progress.total });
      });
      const bytes = outcome.bytes.buffer as ArrayBuffer;
      scope.postMessage(
        { type: 'done', id: message.id, bytes, before: outcome.before, after: outcome.after, pages: outcome.pages },
        [bytes],
      );
    } catch (reason) {
      scope.postMessage({
        type: 'error',
        id: message.id,
        message: reason instanceof Error ? reason.message : String(reason),
      });
    }
  })();
};
