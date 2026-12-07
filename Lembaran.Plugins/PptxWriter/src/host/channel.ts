/**
 * The seam Cendekia uses to have an editable `.pptx` presentation written by `@lembaran/pptx`.
 *
 * Mirrors `Lembaran.Plugins/DocxWriter/src/host/channel.ts`: `hello` answers with the contract version,
 * `pptx-write` runs `serializePptx(deck)` from `@lembaran/pptx/writer` and returns real editable `.pptx` bytes.
 */

import { serializePptx, type PptxDeck } from '@lembaran/pptx/writer';

export const HOST_CONTRACT_VERSION = 1;

const SOURCE = 'cendekia';
const REPLY = 'pptx';

export interface PptxApi {
  write(deck: PptxDeck): Uint8Array;
}

export interface PptxApiRef {
  current: PptxApi | null;
}

interface Incoming {
  source?: string;
  type?: string;
  id?: number;
  deck?: PptxDeck;
}

interface Outgoing {
  source: string;
  type: string;
  id?: number;
  contractVersion?: number;
  bytes?: Uint8Array;
  message?: string;
}

function reply(target: Window, message: Outgoing): void {
  target.postMessage(message, location.origin);
}

export function attachHostChannel(apiRef: PptxApiRef): () => void {
  apiRef.current = { write: (deck) => serializePptx(deck) };

  const onMessage = (event: MessageEvent) => {
    if (event.origin !== location.origin) return;
    if (event.source !== window.parent) return;
    const data = event.data as Incoming | null;
    if (!data || data.source !== SOURCE) return;

    const send = (message: Outgoing) => reply(event.source as Window, message);
    const id = typeof data.id === 'number' ? data.id : undefined;

    if (data.type === 'cendekia:hello') {
      send({ source: REPLY, type: 'pptx:ready', id, contractVersion: HOST_CONTRACT_VERSION });
      return;
    }

    if (data.type === 'cendekia:pptx-write') {
      const api = apiRef.current;
      if (!api) {
        send({ source: REPLY, type: 'pptx:error', id, message: 'The presentation writer is still opening.' });
        return;
      }
      try {
        const bytes = api.write(data.deck as PptxDeck);
        send({ source: REPLY, type: 'pptx:file', id, bytes });
      } catch (error) {
        send({
          source: REPLY,
          type: 'pptx:error',
          id,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
  };

  window.addEventListener('message', onMessage);
  return () => window.removeEventListener('message', onMessage);
}
