import { describe, expect, it } from 'vitest';
import { DocxEngineSession } from '../../engine';
import { findLayoutHits, lineText } from './highlight';
import { findInText, stepHit } from './matches';

describe('find in text', () => {
  it('finds every case-insensitive hit and does not overlap them', () => {
    expect(findInText('banana', 'ana')).toEqual([{ start: 1, end: 4 }]);
    expect(findInText('aaaa', 'aa')).toEqual([
      { start: 0, end: 2 },
      { start: 2, end: 4 },
    ]);
    expect(findInText('Banana BANANA', 'banana')).toEqual([
      { start: 0, end: 6 },
      { start: 7, end: 13 },
    ]);
  });

  it('ignores an empty query instead of matching everywhere', () => {
    expect(findInText('banana', '')).toEqual([]);
    expect(findInText('banana', 'zzz')).toEqual([]);
  });

  it('wraps the current hit around the ends', () => {
    expect(stepHit(0, 3, 1)).toBe(1);
    expect(stepHit(2, 3, 1)).toBe(0);
    expect(stepHit(0, 3, -1)).toBe(2);
    expect(stepHit(-1, 0, 1)).toBe(-1);
  });

  it('finds hits across formatting runs inside a line, with line text ignoring tab spacers', () => {
    const session = DocxEngineSession.create();
    const firstId = session.insertParagraph('placeholder', undefined, undefined, 0);
    const block = session.findParagraph(firstId)!;
    block.runs = [
      { text: 'Hello ' },
      { text: 'wor', style: { bold: true } },
      { text: 'ld and banana' },
    ];
    // A list item with a marker and a tab spacer contributes only the visible text.
    session.insertParagraph('Item banana', { list: { kind: 'bullet', level: 0 } }, undefined, 1);
    const layout = session.paginate();
    const lines = layout.pages[0]!.lines;
    expect(lineText(lines[0]!)).toBe('Hello world and banana');
    expect(lineText(lines[1]!)).toBe('•Item banana');

    const hits = findLayoutHits(layout, 'lo wo');
    expect(hits).toHaveLength(1);
    expect(hits[0]!.pageIndex).toBe(0);
    expect(hits[0]!.lineKey).toBe(`${block.id}:0`);
    expect(hits[0]!.start).toBe(3);
    expect(hits[0]!.end).toBe(8);

    const bananaHits = findLayoutHits(layout, 'banana');
    expect(bananaHits).toHaveLength(2);
    expect(bananaHits[0]!.lineKey).not.toBe(bananaHits[1]!.lineKey);
    expect(findLayoutHits(layout, '')).toEqual([]);
    expect(findLayoutHits(layout, 'zzz')).toEqual([]);
  });
});
