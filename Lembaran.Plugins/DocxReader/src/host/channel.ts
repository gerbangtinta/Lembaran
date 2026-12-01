/**
 * The seam Cendekia uses. The plugin is a separate program, so the only thing that crosses is a versioned
 * `postMessage` vocabulary — the same shape the PDF plugin speaks, with its own reply tag and its own contract.
 *
 * It is a viewer, not an editor: the host opens the file, and asks for two things — page text, and a page jump.
 * Nothing here opens, saves or downloads a document.
 */

import type { HostPage } from '../pages';

export const HOST_CONTRACT_VERSION = 1;

const SOURCE = 'cendekia';
const REPLY = 'docx';

export const HOST_READY_TIMEOUT_MS = 5_000;
export const HOST_EXTRACT_TIMEOUT_MS = 90_000;

/** The host's palette, so the framed page does not arrive looking like a different application. */
export interface HostTheme {
  mode: 'day' | 'night';
  palette: Record<string, string>;
}

export interface HostExtract {
  pages: HostPage[];
  truncated: boolean;
}

export interface HostApi {
  exportPages(options?: { maxPages?: number; maxChars?: number }): HostExtract;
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
  pages?: HostPage[];
  truncated?: boolean;
  message?: string;
}

export function isHostTheme(value: unknown): value is HostTheme {
  if (typeof value !== 'object' || value === null) return false;
  const theme = value as HostTheme;
  return (theme.mode === 'day' || theme.mode === 'night') && typeof theme.palette === 'object' && theme.palette !== null;
}

/**
 * The host sends our own token names (`--pk-*`). Setting them on the document root is the whole bridge: the
 * viewer's stylesheet reads them, with a neutral fallback for a host that sends none.
 */
export function applyHostTheme(theme: HostTheme): void {
  const root = document.documentElement;
  root.dataset.mode = theme.mode;
  for (const [token, value] of Object.entries(theme.palette)) {
    if (token.startsWith('--') && typeof value === 'string' && value.trim().length > 0) {
      root.style.setProperty(token, value);
    }
  }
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
      try {
        const result = api.exportPages({ maxPages: data.maxPages, maxChars: data.maxChars });
        send({ source: REPLY, type: 'cendekia:text', id, pages: result.pages, truncated: result.truncated });
      } catch (reason) {
        send({
          source: REPLY,
          type: 'cendekia:error',
          id,
          message: reason instanceof Error ? reason.message : String(reason),
        });
      }
      return;
    }

    if (data.type === 'cendekia:go-to' && typeof data.page === 'number') api.goToPage(data.page);
  };

  window.addEventListener('message', onMessage);
  return () => window.removeEventListener('message', onMessage);
}
