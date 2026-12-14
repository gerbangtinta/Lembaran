import type { DocxDocumentLayout, DocxLineProjection } from '../../engine';
import { findInText } from './matches';

/** One search hit measured in a layout line's plain text (across all its runs). */
export interface FindHit {
  pageIndex: number;
  /** `${blockId}:${lineIndex}` — identifies the painted line on the page. */
  lineKey: string;
  start: number;
  end: number;
}

export function findLineKey(line: Pick<DocxLineProjection, 'blockId' | 'lineIndex'>): string {
  return `${line.blockId}:${line.lineIndex}`;
}

/** The text a line actually shows, in DOM order: tab spacers contribute no characters. */
export function lineText(line: DocxLineProjection): string {
  let text = '';
  for (const run of line.runs) {
    if (run.tabTwips !== undefined) continue;
    text += run.text;
  }
  return text;
}

/**
 * Find every case-insensitive hit across the paginated layout. Scanning the layout (not the DOM)
 * means a phrase that spans two formatting runs inside a line is found and highlighted as one hit.
 */
export function findLayoutHits(layout: DocxDocumentLayout, query: string, limit = 500): FindHit[] {
  if (query.length === 0) return [];
  const hits: FindHit[] = [];
  for (let pageIndex = 0; pageIndex < layout.pages.length; pageIndex += 1) {
    for (const line of layout.pages[pageIndex]!.lines) {
      const text = lineText(line);
      if (text.length === 0) continue;
      for (const hit of findInText(text, query, limit - hits.length)) {
        hits.push({ pageIndex, lineKey: findLineKey(line), start: hit.start, end: hit.end });
        if (hits.length >= limit) return hits;
      }
    }
  }
  return hits;
}

export interface LineMark {
  hitIndex: number;
  start: number;
  end: number;
}
