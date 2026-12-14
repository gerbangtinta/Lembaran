/**
 * The host-agnostic seam for Lembaran's document writer engine.
 *
 * One versioned vocabulary (`contract/lembaran-contract.js`): `host:hello` answers with the
 * contract, `host:write` answers with the file bytes on `lembaran:docx-writer`. A message that did
 * not come from our parent on our own origin is ignored rather than answered.
 */

// The writer subpath only: the framework's index would drag the whole engine into this frame.
import { serializeDocx, type DocxDocument } from '@lembaran/framework/docs';
import { needsRichOoxml, serializeRichDocx, type RichDocxDocument } from '../ooxml';
import { CONTRACT, attachPluginChannel } from '../../../contract/lembaran-contract.js';

export const HOST_CONTRACT_VERSION = 2;

export interface DocsApi {
  write(document: DocxDocument): Uint8Array;
}

export interface DocsApiRef {
  current: DocsApi | null;
}

/** Answers the host. The writer is a pure engine: no UI, no theme, only `write`. */
export function attachHostChannel(apiRef: DocsApiRef): () => void {
  apiRef.current = {
    write: (document) => {
      const rich = document as unknown as RichDocxDocument;
      return needsRichOoxml(rich) ? serializeRichDocx(rich) : serializeDocx(document);
    },
  };

  return attachPluginChannel({
    plugin: 'docx-writer',
    contractVersion: HOST_CONTRACT_VERSION,
    onHostMessage(data, ctx) {
      if (data.type !== CONTRACT.host.write) return;
      const api = apiRef.current;
      if (!api) {
        ctx.fail('The writer is still opening.');
        return;
      }
      try {
        const bytes = api.write(data.document as DocxDocument);
        ctx.respond(CONTRACT.plugin.file, { bytes });
      } catch (error) {
        ctx.fail(error);
      }
    },
  });
}
