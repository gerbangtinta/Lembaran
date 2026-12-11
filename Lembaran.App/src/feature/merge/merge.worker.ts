import { PdfMerger } from './merge';

type Incoming =
  | { type: 'start'; id: string; total: number; evenPages: boolean }
  | { type: 'file'; id: string; name: string; bytes: ArrayBuffer }
  | { type: 'finish'; id: string };

type Outgoing =
  | { type: 'started'; id: string }
  | { type: 'progress'; id: string; done: number; total: number; name: string }
  | { type: 'done'; id: string; pages: number; padded: boolean; bytes: ArrayBuffer }
  | { type: 'error'; id: string; message: string };

/** A tiny local shape, so this file does not need the webworker lib beside the DOM lib. */
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Incoming>) => void) | null;
  postMessage(message: Outgoing, transfer?: Transferable[]): void;
};

let merger: PdfMerger | null = null;
let job = '';
let total = 0;
let evenPages = false;

scope.onmessage = (event) => {
  const message = event.data;
  void (async () => {
    try {
      if (message.type === 'start') {
        job = message.id;
        total = message.total;
        evenPages = message.evenPages;
        merger = await PdfMerger.create();
        // the main thread waits for this before it reads the first file
        scope.postMessage({ type: 'started', id: job });
        return;
      }

      if (message.id !== job) return;

      if (message.type === 'file') {
        if (!merger) throw new Error('The merge job was lost. Try again.');
        const done = await merger.add(message.name, new Uint8Array(message.bytes));
        scope.postMessage({ type: 'progress', id: job, done, total, name: message.name });
        return;
      }

      if (message.type === 'finish') {
        if (!merger) throw new Error('The merge job was lost. Try again.');
        const result = await merger.finish({ evenPages });
        const bytes = result.bytes.buffer as ArrayBuffer;
        scope.postMessage(
          { type: 'done', id: job, pages: result.pages, padded: result.padded, bytes },
          [bytes],
        );
        merger = null;
      }
    } catch (reason) {
      scope.postMessage({
        type: 'error',
        id: job,
        message: reason instanceof Error ? reason.message : String(reason),
      });
      merger = null;
    }
  })();
};
