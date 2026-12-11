import { PDFDocument } from 'pdf-lib';

export interface MergeOutcome {
  bytes: Uint8Array;
  /** pages in the new document */
  pages: number;
  /** how many inputs it was built from */
  sources: number;
}

export interface MergeProgress {
  done: number;
  total: number;
  name: string;
}

function readableLoadError(reason: unknown): string {
  const message = reason instanceof Error ? reason.message : String(reason);
  if (/encrypt|password/i.test(message)) return 'this PDF is password-protected.';
  return 'this PDF could not be read.';
}

/**
 * Builds one PDF one source at a time. Keeping the destination open lets the worker release each
 * source document as soon as its pages are copied, instead of holding every input at once.
 */
export class PdfMerger {
  private readonly dest: PDFDocument;
  private sources = 0;

  private constructor(dest: PDFDocument) {
    this.dest = dest;
  }

  static async create(): Promise<PdfMerger> {
    return new PdfMerger(await PDFDocument.create());
  }

  /** Copies a source's pages into the destination; returns how many sources are in so far. */
  async add(name: string, bytes: Uint8Array): Promise<number> {
    let source: PDFDocument;
    try {
      source = await PDFDocument.load(bytes, { updateMetadata: false });
    } catch (reason) {
      throw new Error(`${name}: ${readableLoadError(reason)}`);
    }

    const pages = await this.dest.copyPages(source, source.getPageIndices());
    for (const page of pages) this.dest.addPage(page);
    this.sources += 1;
    return this.sources;
  }

  /** The finished document. Two sources is the smallest thing that is a merge. */
  async finish(): Promise<MergeOutcome> {
    if (this.sources < 2) throw new Error('Choose at least two PDFs to merge.');
    this.dest.setProducer('Lembaran');
    this.dest.setCreator('Lembaran Merge');
    const bytes = await this.dest.save();
    return { bytes, pages: this.dest.getPageCount(), sources: this.sources };
  }
}
