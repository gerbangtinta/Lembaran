import type { ScanOptions } from '@lembaran/pdfkit/scan';

type Outgoing =
  | { type: 'preview'; id: string; jpeg: ArrayBuffer; width: number; height: number }
  | { type: 'progress'; id: string; page: number; total: number }
  | { type: 'done'; id: string; bytes: ArrayBuffer; before: number; after: number; pages: number }
  | { type: 'error'; id: string; message: string };

export interface ScanRunOutcome {
  bytes: Uint8Array;
  before: number;
  after: number;
  pages: number;
}

export interface ScanClient {
  preview(options: ScanOptions): Promise<{ jpeg: Uint8Array; width: number; height: number }>;
  run(options: ScanOptions, onProgress?: (page: number, total: number) => void): Promise<ScanRunOutcome>;
  dispose(): void;
}

function sessionId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }
}

/**
 * One worker per chosen PDF, written once with `open`. Every slider move asks for a one-page
 * preview; Generate sends only the options. pdf.js and pdf-lib live inside this worker's own
 * chunk — the hub's first load never fetches them.
 */
export function startScanner(bytes: Uint8Array): ScanClient {
  const worker = new Worker(new URL('./scan.worker.ts', import.meta.url), { type: 'module' });
  const id = sessionId();
  let seq = 0;
  const waiting = new Map<number, { resolve(value: unknown): void; reject(reason: unknown): void; onProgress?: (page: number, total: number) => void }>();

  const settle = (message: Outgoing) => {
    const request = Number(message.id);
    const pending = waiting.get(request);
    if (!pending) return;
    if (message.type === 'progress') {
      pending.onProgress?.(message.page, message.total);
      return;
    }
    waiting.delete(request);
    if (message.type === 'error') {
      pending.reject(new Error(message.message));
      return;
    }
    if (message.type === 'preview') {
      pending.resolve({ jpeg: new Uint8Array(message.jpeg), width: message.width, height: message.height });
      return;
    }
    pending.resolve({
      bytes: new Uint8Array(message.bytes),
      before: message.before,
      after: message.after,
      pages: message.pages,
    });
  };

  worker.onmessage = (event) => settle(event.data as Outgoing);
  worker.onerror = (event) => {
    for (const pending of waiting.values()) {
      pending.reject(new Error(event.message || 'The scanned-look worker stopped.'));
    }
    waiting.clear();
  };

  // the preview keeps its own copy; the worker gets the original
  const copy = new Uint8Array(bytes);
  worker.postMessage({ type: 'open', id, bytes: copy.buffer }, [copy.buffer]);

  const send = (kind: 'preview' | 'run', options: ScanOptions, onProgress?: (page: number, total: number) => void) => {
    seq += 1;
    const request = seq;
    return new Promise<never | { jpeg: Uint8Array; width: number; height: number } | ScanRunOutcome>((resolve, reject) => {
      waiting.set(request, { resolve, reject, onProgress });
      worker.postMessage({ type: kind, id: String(request), options });
    });
  };

  return {
    preview(options) {
      return send('preview', options) as Promise<{ jpeg: Uint8Array; width: number; height: number }>;
    },
    run(options, onProgress) {
      return send('run', options, onProgress) as Promise<ScanRunOutcome>;
    },
    dispose() {
      worker.postMessage({ type: 'close', id });
      for (const pending of waiting.values()) pending.reject(new Error('The scanned look was cancelled.'));
      waiting.clear();
      worker.terminate();
    },
  };
}
