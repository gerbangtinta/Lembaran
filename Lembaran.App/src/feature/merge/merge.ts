import { PDFDocument } from 'pdf-lib';

export interface MergeOutcome {
  bytes: Uint8Array;
  /** pages in the new document, including a padding page when one was added */
  pages: number;
  /** how many inputs it was built from */
  sources: number;
  /** true when a blank page was appended to make the page count even */
  padded: boolean;
}

export interface MergeProgress {
  done: number;
  total: number;
  name: string;
}

export interface MergeOptions {
  /** append one blank page when the result has an odd page count, so every printed sheet has two sides */
  evenPages?: boolean;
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
  async finish(options: MergeOptions = {}): Promise<MergeOutcome> {
    if (this.sources < 2) throw new Error('Choose at least two PDFs to merge.');

    let padded = false;
    const pages = this.dest.getPageCount();
    if (options.evenPages && pages > 0 && pages % 2 === 1) {
      const last = this.dest.getPage(pages - 1);
      this.dest.addPage([last.getWidth(), last.getHeight()]);
      padded = true;
    }

    this.dest.setProducer('Lembaran');
    this.dest.setCreator('Lembaran Merge');
    const bytes = await this.dest.save();
    return { bytes, pages: this.dest.getPageCount(), sources: this.sources, padded };
  }
}
