/**
 * The host-agnostic seam for Lembaran's Word reader.
 *
 * The plugin is a separate program, so the only thing that crosses is Lembaran's versioned
 * `postMessage` vocabulary (`contract/lembaran-contract.js`). It is a viewer, not an editor: the
 * host opens the file, and asks for page text and a page jump. Nothing here opens, saves or
 * downloads a document.
 */

import type { HostPage } from '../pages';
import { CONTRACT, attachPluginChannel, type HostTheme } from '../../../contract/lembaran-contract.js';

export const HOST_CONTRACT_VERSION = 2;

export type { HostTheme };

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

/** Answers the host on `lembaran:docx-reader`. A message not from our parent on our origin is ignored. */
export function attachHostChannel(apiRef: HostApiRef): () => void {
  return attachPluginChannel({
    plugin: 'docx-reader',
    contractVersion: HOST_CONTRACT_VERSION,
    onHostMessage(data, ctx) {
      const api = apiRef.current;
      if (!api) {
        ctx.fail('The reader is still opening.');
        return;
      }

      if (data.type === CONTRACT.host.extract) {
        try {
          const result = api.exportPages({
            maxPages: typeof data.maxPages === 'number' ? data.maxPages : undefined,
            maxChars: typeof data.maxChars === 'number' ? data.maxChars : undefined,
          });
          ctx.respond(CONTRACT.plugin.text, { pages: result.pages, truncated: result.truncated });
        } catch (reason) {
          ctx.fail(reason);
        }
        return;
      }

      if (data.type === CONTRACT.host.goTo && typeof data.page === 'number') api.goToPage(data.page);
    },
  });
}
