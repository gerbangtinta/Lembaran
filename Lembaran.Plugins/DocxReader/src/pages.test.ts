import { describe, expect, it } from 'vitest';
import { pagesFrom, pageTextOf, type PageSection, type PageTextNode } from './pages';

function node(text: string | null): PageTextNode {
  return { textContent: text };
}

/** A laid-out page without a DOM: the blocks docx-preview would have produced, and its whole text. */
function section(blocks: Array<string | null>, fallback?: string): PageSection {
  return {
    textContent: fallback ?? blocks.map((block) => block ?? '').join(' '),
    querySelectorAll: () => blocks.map(node),
  };
}

describe('a page’s words', () => {
  it('takes one line per block, with layout whitespace collapsed', () => {
    expect(pageTextOf(section(['  Introduction ', 'Trust   predicts\nperformance.']))).toBe(
      'Introduction\nTrust predicts performance.',
    );
  });

  it('keeps a line that repeats the one above once', () => {
    expect(pageTextOf(section(['Trust', 'Trust']))).toBe('Trust');
  });

  it('falls back to the page’s own text when it has no block element', () => {
    expect(pageTextOf(section([], ' A table cell alone. '))).toBe('A table cell alone.');
  });

  it('reads an empty page as empty rather than inventing words', () => {
    expect(pageTextOf(section([]))).toBe('');
  });
});

describe('the pages', () => {
  it('numbers from one and keeps an empty page’s number', () => {
    const result = pagesFrom([section(['One']), section([]), section(['Three'])]);
    expect(result.pages).toEqual([
      { page: 1, text: 'One' },
      { page: 2, text: '' },
      { page: 3, text: 'Three' },
    ]);
    expect(result.truncated).toBe(false);
  });

  it('stops at the page ceiling and says it truncated', () => {
    const result = pagesFrom([section(['a']), section(['b']), section(['c'])], { maxPages: 2 });
    expect(result.pages).toHaveLength(2);
    expect(result.truncated).toBe(true);
  });

  it('cuts the page that crosses the character ceiling and says it truncated', () => {
    const result = pagesFrom([section(['12345']), section(['67890'])], { maxChars: 8 });
    expect(result.pages).toEqual([
      { page: 1, text: '12345' },
      { page: 2, text: '678' },
    ]);
    expect(result.truncated).toBe(true);
  });

  it('reads nothing out of no pages', () => {
    expect(pagesFrom([])).toEqual({ pages: [], truncated: false });
  });
});
