/**
 * The host-agnostic seam for Lembaran's editable `.pptx` writer engine.
 *
 * Mirrors `Lembaran.Plugins/DocxWriter/src/host/channel.ts`: `host:hello` answers with the contract
 * version, `host:write` runs `serializePptx(deck)` from `@lembaran/pptx/writer` and returns real
 * editable `.pptx` bytes on `lembaran:pptx-writer`.
 */

import { serializePptx, type PptxDeck } from '@lembaran/pptx/writer';
import { CONTRACT, attachPluginChannel } from '../../../contract/lembaran-contract.js';

export const HOST_CONTRACT_VERSION = 2;

export interface PptxApi {
  write(deck: PptxDeck): Uint8Array;
}

export interface PptxApiRef {
  current: PptxApi | null;
}

export function attachHostChannel(apiRef: PptxApiRef): () => void {
  apiRef.current = { write: (deck) => serializePptx(deck) };

  return attachPluginChannel({
    plugin: 'pptx-writer',
    contractVersion: HOST_CONTRACT_VERSION,
    onHostMessage(data, ctx) {
      if (data.type !== CONTRACT.host.write) return;
      const api = apiRef.current;
      if (!api) {
        ctx.fail('The presentation writer is still opening.');
        return;
      }
      try {
        const bytes = api.write(data.deck as PptxDeck);
        ctx.respond(CONTRACT.plugin.file, { bytes });
      } catch (error) {
        ctx.fail(error);
      }
    },
  });
}
