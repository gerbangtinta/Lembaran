/**
 * Lembaran PDF writer engine — headless, minimal, host-agnostic.
 *
 * No UI and no theme: the plugin answers `host:write` with a `PdfWriteDocument` model and returns
 * real PDF 1.4 bytes on `lembaran:pdf-writer` (`plugin:file`). Writing is pure vector text using
 * the PDF Standard 14 faces and carries zero third-party dependencies.
 */
import { CONTRACT, attachPluginChannel } from '../../contract/lembaran-contract.js';
import { writePdf, type PdfWriteDocument } from './write.js';

const CONTRACT_VERSION = 1;

attachPluginChannel({
  plugin: 'pdf-writer',
  contractVersion: CONTRACT_VERSION,
  onHostMessage(data, ctx) {
    if (data.type !== CONTRACT.host.write) return;
    const document = data.document as PdfWriteDocument | undefined;
    if (!document || typeof document !== 'object') {
      ctx.fail('The PDF writer needs a document model.');
      return;
    }
    try {
      const result = writePdf(document);
      ctx.respond(CONTRACT.plugin.file, {
        bytes: result.bytes,
        pageCount: result.pageCount,
      });
    } catch (error) {
      ctx.fail(error);
    }
  },
});
