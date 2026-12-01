import type { PDFDocumentProxy } from '../open';

/**
 * Reading a whole document for someone else. A host asks for page-mapped text once, so a citation can
 * name its page instead of guessing where one page ended.
 *
 * The caps exist because the caller is a frame on the same origin and a 2 000-page scan must not turn
 * into an unbounded string. A truncated export says so; it never pretends to be the whole document.
 */

export const EXPORT_MAX_PAGES = 400;
export const EXPORT_MAX_CHARS = 2_000_000;

export interface PageText {
  page: number;
  text: string;
}

/** What the PDF's own `/Info` says. A host stamps these instead of asking a model to guess them. */
export interface DocumentMeta {
  title: string;
  author: string;
  year: string;
  /**
   * `Subject` is where Elsevier and Wiley print the citation line itself — journal, volume, year, pages and
   * DOI. A host composes the reference from it instead of guessing, and an empty string means the field is
   * absent, never "use the title instead".
   */
  subject: string;
  /** `Keywords`; AGU parks the DOI here. Same rule: empty means absent. */
  keywords: string;
}

export interface ExtractedText {
  pages: PageText[];
  meta: DocumentMeta;
  truncated: boolean;
}

/**
 * Items are runs of one line, not words. `hasEOL` is pdf.js saying "this run ends the line", so keeping it
 * is what makes a heading a heading: without the newline a whole page is one paragraph and every line
 * rule upstream (title, section, heading) is looking at the wrong thing.
 */
function joinItems(items: readonly unknown[]): string {
  let text = '';
  for (const item of items) {
    if (typeof item !== 'object' || item === null || !('str' in item)) continue;
    text += String((item as { str: unknown }).str);
    if ((item as { hasEOL?: unknown }).hasEOL === true) text += '\n';
  }
  return text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function yearFrom(value: unknown): string {
  if (typeof value !== 'string') return '';
  const match = /(?:19|20)\d{2}/.exec(value);
  return match ? match[0] : '';
}

/**
 * Title, author and year from the document itself, never from the page text. A PDF without `/Info` answers
 * empty strings: the host then says "not detected" rather than inventing a byline.
 */
export async function readDocumentMeta(doc: PDFDocumentProxy): Promise<DocumentMeta> {
  try {
    const { info } = (await doc.getMetadata()) as { info?: Record<string, unknown> };
    if (!info) return { title: '', author: '', year: '', subject: '', keywords: '' };
    const subject = typeof info.Subject === 'string' ? info.Subject.replace(/\s+/g, ' ').trim() : '';
    const keywords = typeof info.Keywords === 'string' ? info.Keywords.replace(/\s+/g, ' ').trim() : '';
    return {
      title: typeof info.Title === 'string' ? info.Title.replace(/\s+/g, ' ').trim() : '',
      author: typeof info.Author === 'string' ? info.Author.replace(/\s+/g, ' ').trim() : '',
      // The journal line in `Subject` names the publication year; `CreationDate` is the fallback.
      year: yearFrom(subject) || yearFrom(info.CreationDate),
      subject,
      keywords,
    };
  } catch {
    // A malformed `/Info` is not a failed document: the pages still read.
    return { title: '', author: '', year: '', subject: '', keywords: '' };
  }
}

export async function exportDocumentPages(
  doc: PDFDocumentProxy,
  options: { maxPages?: number; maxChars?: number } = {},
): Promise<ExtractedText> {
  const maxPages = options.maxPages ?? EXPORT_MAX_PAGES;
  const maxChars = options.maxChars ?? EXPORT_MAX_CHARS;
  const pages: PageText[] = [];
  let chars = 0;
  let truncated = false;

  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
    if (pages.length >= maxPages) {
      truncated = true;
      break;
    }
    const page = await doc.getPage(pageNumber);
    const content = await page.getTextContent();
    const text = joinItems(content.items);
    page.cleanup();

    if (chars + text.length > maxChars) {
      pages.push({ page: pageNumber, text: text.slice(0, Math.max(0, maxChars - chars)) });
      truncated = true;
      break;
    }
    chars += text.length;
    pages.push({ page: pageNumber, text });
  }

  if (pages.length === 0) throw new Error('The document produced no pages.');

  return { pages, meta: await readDocumentMeta(doc), truncated };
}

/** Kept for the reader's own copy commands; the host path uses `exportDocumentPages`. */export async function exportDocumentText(doc: PDFDocumentProxy): Promise<string> {
  const { pages } = await exportDocumentPages(doc, { maxPages: doc.numPages, maxChars: Number.MAX_SAFE_INTEGER });
  return pages.map((page) => page.text).join('\n\n');
}
