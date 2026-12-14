import { describe, expect, it } from 'vitest';
import { offsetForPage, pageAtOffset, windowedUnmeasuredSources } from './store';

const offsets = [0, 800, 1600, 2400];

describe('paginate', () => {
  it('reports the page whose top has been passed', () => {
    expect(pageAtOffset(offsets, 0)).toBe(1);
    expect(pageAtOffset(offsets, 790)).toBe(1);
    expect(pageAtOffset(offsets, 800)).toBe(2);
    expect(pageAtOffset(offsets, 2500)).toBe(4);
  });

  it('never reports a page outside the document', () => {
    expect(pageAtOffset([], 5000)).toBe(1);
    expect(pageAtOffset(offsets, 10_000)).toBe(4);
  });

  it('scrolls to a page with a margin, clamped at the start', () => {
    expect(offsetForPage(offsets, 2)).toBe(792);
    expect(offsetForPage(offsets, 1)).toBe(0);
    expect(offsetForPage(offsets, 99)).toBe(2392);
  });

  it('still names the page it was just sent to', () => {
    for (let page = 1; page <= offsets.length; page += 1) {
      expect(pageAtOffset(offsets, offsetForPage(offsets, page))).toBe(page);
    }
  });

  it('measures only unmeasured pages in the anchor window plus page 1', () => {
    const pages = Array.from({ length: 500 }, (_, i) => ({ source: i + 1 }));
    const measured: Record<number, { width: number; height: number }> = { 1: { width: 612, height: 792 } };
    const batch1 = windowedUnmeasuredSources(pages, 1, measured, 8);
    expect(batch1).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);

    const batch2 = windowedUnmeasuredSources(pages, 100, measured, 2);
    expect(batch2).toEqual([98, 99, 100, 101, 102]);
  });
});
