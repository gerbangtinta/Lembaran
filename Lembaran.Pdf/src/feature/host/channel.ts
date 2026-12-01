import type { ExtractedText } from '../search';
import type { PdfReaderApi } from '../../state/api';
import { applyHostTheme, isHostTheme, type HostTheme } from './theme';

/**
 * The seam a host on this origin uses. Cendekia frames this page and cannot import it, so the two talk
 * over `postMessage` with one versioned vocabulary. Nothing here is a new capability: every message
 * is a call the reader already answers for its own UI.
 */

export const HOST_CONTRACT_VERSION = 5;

const SOURCE = 'cendekia';
const REPLY = 'pdf';

export const HOST_READY_TIMEOUT_MS = 5_000;
export const HOST_EXTRACT_TIMEOUT_MS = 90_000;

interface Incoming {
  source?: string;
  type?: string;
  id?: number;
  page?: number;
  maxPages?: number;
  maxChars?: number;
  theme?: HostTheme;
}

interface Outgoing {
  source: string;
  type: string;
  id?: number;
  contractVersion?: number;
  pages?: ExtractedText['pages'];
  /**
   * The PDF's own `/Info`: contract 3 added title, author and year; contract 4 adds `subject` and `keywords`,
   * where Elsevier, Wiley and AGU print the citation itself, and names the contract that produced it.
   */
  meta?: ExtractedText['meta'] & { contract: number };
  truncated?: boolean;
  message?: string;
}

function reply(target: Window, message: Outgoing): void {
  target.postMessage(message, location.origin);
}

/**
 * Answers the host. Returns a dispose function; a message that did not come from our parent on our own
 * origin is ignored rather than answered.
 */
export function attachHostChannel(apiRef: { current: PdfReaderApi | null }): () => void {
  const onMessage = (event: MessageEvent) => {
    if (event.origin !== location.origin) return;
    if (event.source !== window.parent) return;
    const data = event.data as Incoming | null;
    if (!data || data.source !== SOURCE) return;

    const send = (message: Outgoing) => reply(event.source as Window, message);
    const api = apiRef.current;
    const id = typeof data.id === 'number' ? data.id : undefined;

    if (data.type === 'cendekia:hello') {
      // A host that wants its own colours says so on the handshake, and can change them later.
      if (isHostTheme(data.theme)) applyHostTheme(data.theme);
      send({ source: REPLY, type: 'cendekia:ready', id, contractVersion: HOST_CONTRACT_VERSION });
      return;
    }

    if (data.type === 'cendekia:theme') {
      if (isHostTheme(data.theme)) applyHostTheme(data.theme);
      return;
    }

    if (!api) {
      send({ source: REPLY, type: 'cendekia:error', id, message: 'The reader is still opening.' });
      return;
    }

    if (data.type === 'cendekia:extract') {
      api
        .exportPages({ maxPages: data.maxPages, maxChars: data.maxChars })
        .then((result) =>
          send({
            source: REPLY,
            type: 'cendekia:text',
            id,
            pages: result.pages,
            // The contract is stamped on the metadata so a host can tell a contract-3 extraction, which has
            // no citation parts, from a fresh one without comparing timestamps.
            meta: { ...result.meta, contract: HOST_CONTRACT_VERSION },
            truncated: result.truncated,
          }),
        )
        .catch((reason: unknown) =>
          send({
            source: REPLY,
            type: 'cendekia:error',
            id,
            message: reason instanceof Error ? reason.message : String(reason),
          }),
        );
      return;
    }

    if (data.type === 'cendekia:go-to' && typeof data.page === 'number') {
      api.goToPage(data.page);
    }
  };

  window.addEventListener('message', onMessage);
  return () => window.removeEventListener('message', onMessage);
}
