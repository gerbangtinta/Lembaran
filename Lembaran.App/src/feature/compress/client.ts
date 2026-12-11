import type { CompressOptions, CompressOutcome } from '@lembaran/pdfkit';

type Outgoing =
  | {
      type: 'done';
      id: string;
      bytes: ArrayBuffer;
      images: CompressOutcome['images'];
      before: number;
      after: number;
    }
  | { type: 'error'; id: string; message: string };

export interface CompressionClient {
  run(options: CompressOptions): Promise<CompressOutcome>;
  dispose(): void;
}

function sessionId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }
}

/**
 * One worker per chosen PDF. The file is written once with `open`; every "Check the size" or
 * "Save" pass sends only the options, so the target-size ladder does not copy the document six times.
 */
export function startCompression(bytes: Uint8Array): CompressionClient {
  const worker = new Worker(new URL('./compress.worker.ts', import.meta.url), { type: 'module' });
  const id = sessionId();
  let seq = 0;
  const waiting = new Map<
    number,
    { resolve(outcome: CompressOutcome): void; reject(reason: unknown): void }
  >();

  const settle = (message: Outgoing) => {
    const request = Number(message.id);
    const pending = waiting.get(request);
    if (!pending) return;
    waiting.delete(request);
    if (message.type === 'error') {
      pending.reject(new Error(message.message));
      return;
    }
    pending.resolve({
      bytes: new Uint8Array(message.bytes),
      images: message.images,
      before: message.before,
      after: message.after,
    });
  };

  worker.onmessage = (event) => settle(event.data as Outgoing);
  worker.onerror = (event) => {
    for (const pending of waiting.values()) {
      pending.reject(new Error(event.message || 'The compression worker stopped.'));
    }
    waiting.clear();
  };

  // the dialog keeps the original for its size readout; the worker gets its own copy
  const copy = new Uint8Array(bytes);
  worker.postMessage({ type: 'open', id, bytes: copy.buffer }, [copy.buffer]);

  return {
    run(options) {
      seq += 1;
      const request = seq;
      return new Promise<CompressOutcome>((resolve, reject) => {
        waiting.set(request, { resolve, reject });
        worker.postMessage({ type: 'run', id: String(request), options });
      });
    },
    dispose() {
      worker.postMessage({ type: 'close', id });
      for (const pending of waiting.values()) pending.reject(new Error('Compression was cancelled.'));
      waiting.clear();
      worker.terminate();
    },
  };
}
