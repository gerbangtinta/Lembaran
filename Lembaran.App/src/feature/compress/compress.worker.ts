import { compress, type CompressOptions, type CompressOutcome } from '@lembaran/pdfkit';

type Incoming =
  | { type: 'open'; id: string; bytes: ArrayBuffer }
  | { type: 'run'; id: string; options: CompressOptions }
  | { type: 'close'; id: string };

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

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Incoming>) => void) | null;
  postMessage(message: Outgoing, transfer?: Transferable[]): void;
};

let source: Uint8Array | null = null;

scope.onmessage = (event) => {
  const message = event.data;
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

      const outcome = await compress(source, message.options);
      const bytes = outcome.bytes.buffer as ArrayBuffer;
      scope.postMessage(
        {
          type: 'done',
          id: message.id,
          bytes,
          images: outcome.images,
          before: outcome.before,
          after: outcome.after,
        },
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
