import type { ExtractedText } from '@lembaran/pdf/src/feature/search';
import { applyHostTheme, isHostTheme, type HostTheme } from '@lembaran/pdf/src/feature/host/theme';

/**
 * The seam Cendekia uses. The plugin is a separate program, so the only thing that crosses is a versioned
 * `postMessage` vocabulary. The API is deliberately the two calls the studio needs — page text and a page
 * jump — because this plugin is a viewer, not the reader's full editor.
 */

export const HOST_CONTRACT_VERSION = 5;

const SOURCE = 'cendekia';
const REPLY = 'pdf';

export const HOST_READY_TIMEOUT_MS = 5_000;
export const HOST_EXTRACT_TIMEOUT_MS = 90_000;

export interface HostApi {
  exportPages(options?: { maxPages?: number; maxChars?: number }): Promise<ExtractedText>;
  goToPage(page: number): void;
}

export interface HostApiRef {
  current: HostApi | null;
}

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
  meta?: ExtractedText['meta'] & { contract: number };
  truncated?: boolean;
  message?: string;
}

function reply(target: Window, message: Outgoing): void {
  target.postMessage(message, location.origin);
}

/** Answers the host. A message that did not come from our parent on our own origin is ignored. */
export function attachHostChannel(apiRef: HostApiRef): () => void {
  const onMessage = (event: MessageEvent) => {
    if (event.origin !== location.origin) return;
    if (event.source !== window.parent) return;
    const data = event.data as Incoming | null;
    if (!data || data.source !== SOURCE) return;

    const send = (message: Outgoing) => reply(event.source as Window, message);
    const api = apiRef.current;
    const id = typeof data.id === 'number' ? data.id : undefined;

    if (data.type === 'cendekia:hello') {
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
