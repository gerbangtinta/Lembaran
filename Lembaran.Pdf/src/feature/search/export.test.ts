import { describe, expect, it } from 'vitest';
import type { PDFDocumentProxy } from '../open';
import { exportDocumentPages } from './export';

function fakeDoc(
  pages: string[],
  meta: Record<string, unknown> = {},
  rejectMeta = false,
): PDFDocumentProxy {
  return {
    numPages: pages.length,
    getMetadata: async () => {
      if (rejectMeta) throw new Error('no /Info');
      return { info: meta };
    },
    getPage: async (pageNumber: number) => ({
      getTextContent: async () => ({ items: [{ str: pages[pageNumber - 1] ?? '' }] }),
      cleanup: () => undefined,
    }),
  } as unknown as PDFDocumentProxy;
}

describe('exportDocumentPages', () => {
  it('keeps every page with its own number', async () => {
    const result = await exportDocumentPages(fakeDoc(['one', 'two', 'three']));
    expect(result.pages).toEqual([
      { page: 1, text: 'one' },
      { page: 2, text: 'two' },
      { page: 3, text: 'three' },
    ]);
    expect(result.truncated).toBe(false);
  });

  it('stops at the page cap and says it truncated', async () => {
    const result = await exportDocumentPages(fakeDoc(['a', 'b', 'c']), { maxPages: 2 });
    expect(result.pages).toHaveLength(2);
    expect(result.truncated).toBe(true);
  });

  it('stops inside a page at the character cap', async () => {
    const result = await exportDocumentPages(fakeDoc(['abcdef', 'ghijkl']), { maxChars: 8 });
    expect(result.pages).toEqual([
      { page: 1, text: 'abcdef' },
      { page: 2, text: 'gh' },
    ]);
    expect(result.truncated).toBe(true);
  });

  it('carries the PDF’s own title, author and year', async () => {
    const result = await exportDocumentPages(
      fakeDoc(['page'], {
        Title: 'Dynamic modeling for noise mapping in urban areas',
        Author: 'A. Author',
        Subject: 'Applied Acoustics, 176 (2021) 108140',
      }),
    );
    expect(result.meta).toEqual({
      title: 'Dynamic modeling for noise mapping in urban areas',
      author: 'A. Author',
      year: '2021',
      // Contract 4: the citation line and the keywords travel too, so a host can name journal and DOI.
      subject: 'Applied Acoustics, 176 (2021) 108140',
      keywords: '',
    });
  });

  it('still reads the pages when the PDF has no readable /Info', async () => {
    const result = await exportDocumentPages(fakeDoc(['page'], {}, true));
    expect(result.meta).toEqual({ title: '', author: '', year: '', subject: '', keywords: '' });
    expect(result.pages).toEqual([{ page: 1, text: 'page' }]);
  });

  it('keeps the end of a line, so a heading stays a heading', async () => {
    const doc = {
      numPages: 1,
      getMetadata: async () => ({ info: {} }),
      getPage: async () => ({
        getTextContent: async () => ({
          items: [
            { str: 'Methods', hasEOL: true },
            { str: 'We ran a time-series.', hasEOL: true },
            { str: 'Results', hasEOL: true },
          ],
        }),
        cleanup: () => undefined,
      }),
    } as unknown as PDFDocumentProxy;
    const result = await exportDocumentPages(doc);
    expect(result.pages[0]?.text).toBe('Methods\nWe ran a time-series.\nResults');
  });
});
