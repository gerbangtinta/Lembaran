/**
 * The seam Cendekia uses to have a document written.
 *
 * One versioned vocabulary, like the reader's: `hello` answers with the contract, `write` answers with the file.
 * A message that did not come from our parent on our own origin is ignored rather than answered.
 */

// The writer subpath only: the framework's index would drag the whole engine into this frame.
import { serializeDocx, type DocxDocument } from '@lembaran/framework/docs';
import { needsRichOoxml, serializeRichDocx, type RichDocxDocument } from '../ooxml';

export const HOST_CONTRACT_VERSION = 1;

const SOURCE = 'cendekia';
const REPLY = 'docs';

export interface DocsApi {
  write(document: DocxDocument): Uint8Array;
}

export interface DocsApiRef {
  current: DocsApi | null;
}

interface Incoming {
  source?: string;
  type?: string;
  id?: number;
  document?: DocxDocument;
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

export function attachHostChannel(apiRef: DocsApiRef): () => void {
  apiRef.current = {
    write: (document) => {
      const rich = document as unknown as RichDocxDocument;
      return needsRichOoxml(rich) ? serializeRichDocx(rich) : serializeDocx(document);
    },
  };

  const onMessage = (event: MessageEvent) => {
    if (event.origin !== location.origin) return;
    if (event.source !== window.parent) return;
    const data = event.data as Incoming | null;
    if (!data || data.source !== SOURCE) return;

    const send = (message: Outgoing) => reply(event.source as Window, message);
    const id = typeof data.id === 'number' ? data.id : undefined;

    if (data.type === 'cendekia:hello') {
      send({ source: REPLY, type: 'docs:ready', id, contractVersion: HOST_CONTRACT_VERSION });
      return;
    }

    if (data.type === 'cendekia:docs-write') {
      const api = apiRef.current;
      if (!api) {
        send({ source: REPLY, type: 'docs:error', id, message: 'The writer is still opening.' });
        return;
      }
      try {
        const bytes = api.write(data.document as DocxDocument);
        send({ source: REPLY, type: 'docs:file', id, bytes });
      } catch (error) {
        send({
          source: REPLY,
          type: 'docs:error',
          id,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
  };

  window.addEventListener('message', onMessage);
  return () => window.removeEventListener('message', onMessage);
}
