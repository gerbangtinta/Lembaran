/**
 * What the framed page says, per page.
 *
 * DOCX carries no pages in the file: `docx-preview` lays it out and breaks it into `section.docs-page`. So a
 * page here is the page as this viewer laid it out — the same page the person is looking at, and never a claim
 * about what Word printed — and the host is told that in its own words.
 */

export interface HostPage {
  page: number;
  text: string;
}

/** The smallest shape a laid-out page needs, so a test can pass a fake with no DOM. */
export interface PageTextNode {
  readonly textContent: string | null;
}

export interface PageSection extends PageTextNode {
  querySelectorAll(selector: string): ArrayLike<PageTextNode>;
}

/** Blocks, in document order. A table arrives through the paragraphs inside its cells. */
const BLOCKS = 'p, li, h1, h2, h3, h4, h5, h6, figcaption';

/** The ceilings a caller may lower; the plugin has its own so a missing cap cannot read a whole book forever. */
export const DEFAULT_MAX_PAGES = 400;
export const DEFAULT_MAX_CHARS = 2_000_000;

function clean(text: string | null): string {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * One page's words, one block per line. Layout whitespace is collapsed — the page is read, not reproduced —
 * and a repeat of the line above (a table cell and its paragraph) is kept once.
 */
export function pageTextOf(section: PageSection): string {
  const lines: string[] = [];
  const blocks = section.querySelectorAll(BLOCKS);
  for (let at = 0; at < blocks.length; at += 1) {
    const line = clean(blocks[at]?.textContent ?? null);
    if (line.length === 0) continue;
    if (lines.length > 0 && lines[lines.length - 1] === line) continue;
    lines.push(line);
  }
  // A page with no block element still holds words — a text box, a table with no paragraph of its own.
  if (lines.length === 0) {
    const fallback = clean(section.textContent);
    if (fallback.length > 0) lines.push(fallback);
  }
  return lines.join('\n');
}

export interface PagesResult {
  pages: HostPage[];
  truncated: boolean;
}

/**
 * Every page, numbered from 1 and aligned with what is on screen. An empty layout page keeps its number, so a
 * citation's page never shifts; the walk stops at `maxPages` or `maxChars` and says that it did.
 */
export function pagesFrom(sections: ArrayLike<PageSection>, options: { maxPages?: number; maxChars?: number } = {}): PagesResult {
  const maxPages = Math.max(1, options.maxPages ?? DEFAULT_MAX_PAGES);
  const maxChars = Math.max(1, options.maxChars ?? DEFAULT_MAX_CHARS);
  const pages: HostPage[] = [];
  let chars = 0;
  let truncated = false;

  for (let at = 0; at < sections.length; at += 1) {
    if (pages.length >= maxPages) {
      truncated = true;
      break;
    }
    const text = pageTextOf(sections[at]!);
    const room = maxChars - chars;
    if (room <= 0) {
      truncated = true;
      break;
    }
    if (text.length > room) {
      pages.push({ page: pages.length + 1, text: text.slice(0, room) });
      truncated = true;
      break;
    }
    pages.push({ page: pages.length + 1, text });
    chars += text.length;
  }

  return { pages, truncated };
}
