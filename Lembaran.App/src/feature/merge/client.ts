import type { MergeOptions, MergeOutcome, MergeProgress } from './merge';

type Outgoing =
  | { type: 'started'; id: string }
  | { type: 'progress'; id: string; done: number; total: number; name: string }
  | { type: 'done'; id: string; pages: number; padded: boolean; bytes: ArrayBuffer }
  | { type: 'error'; id: string; message: string };

export interface MergeJobInput {
  name: string;
  read(): Promise<Uint8Array>;
}

export interface MergeJob {
  promise: Promise<MergeOutcome>;
  /** Ends the worker and rejects the promise with `Merge cancelled.` */
  cancel(): void;
}

function jobId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }
}

/**
 * One merge, one worker. The main thread only reads a file and hands its bytes over; the worker
 * builds the destination and reports after each source, so at most one input is in flight.
 */
export function startMerge(
  inputs: readonly MergeJobInput[],
  onProgress: (progress: MergeProgress) => void,
  options: MergeOptions = {},
): MergeJob {
  const worker = new Worker(new URL('./merge.worker.ts', import.meta.url), { type: 'module' });
  const id = jobId();
  let finished = false;
  let wake: (() => void) | null = null;
  let openStart: (() => void) | null = null;
  let cancelRun: (reason: unknown) => void = () => undefined;

  const startGate = new Promise<void>((resolve) => {
    openStart = resolve;
  });

  const promise = new Promise<MergeOutcome>((resolve, reject) => {
    const fail = (reason: unknown) => {
      if (finished) return;
      finished = true;
      openStart?.();
      openStart = null;
      wake?.();
      wake = null;
      reject(reason);
    };
    cancelRun = fail;

    worker.onmessage = (event) => {
      const message = event.data as Outgoing;
      if (message.id !== id) return;

      if (message.type === 'started') {
        openStart?.();
        openStart = null;
        return;
      }

      if (message.type === 'progress') {
        onProgress({ done: message.done, total: message.total, name: message.name });
        wake?.();
        wake = null;
        return;
      }

      if (message.type === 'done') {
        if (finished) return;
        finished = true;
        wake?.();
        wake = null;
        resolve({
          bytes: new Uint8Array(message.bytes),
          pages: message.pages,
          sources: inputs.length,
          padded: message.padded,
        });
        return;
      }

      if (message.type === 'error') fail(new Error(message.message));
    };

    worker.onerror = (event) => fail(new Error(event.message || 'The merge worker stopped.'));

    const run = async () => {
      worker.postMessage({
        type: 'start',
        id,
        total: inputs.length,
        evenPages: Boolean(options.evenPages),
      });
      await startGate;
      if (finished) return;
      for (const input of inputs) {
        if (finished) return;
        const bytes = await input.read();
        if (finished) return;
        const progressed = new Promise<void>((done) => {
          wake = done;
        });
        const buffer = bytes.buffer as ArrayBuffer;
        worker.postMessage({ type: 'file', id, name: input.name, bytes: buffer }, [buffer]);
        await progressed;
      }
      if (!finished) worker.postMessage({ type: 'finish', id });
    };

    void run().catch(fail);
  });

  void promise.finally(() => worker.terminate()).catch(() => undefined);

  return {
    promise,
    cancel: () => {
      cancelRun(new Error('Merge cancelled.'));
      worker.terminate();
    },
  };
}
