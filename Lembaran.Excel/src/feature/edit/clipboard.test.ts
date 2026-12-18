import { describe, expect, it } from 'vitest';
import { clipboardEdits, nextCell, parseTsv, toTsv } from './clipboard';

describe('parseTsv', () => {
  it('splits records by newline and fields by tab', () => {
    expect(parseTsv('a\tb\nc\td')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });

  it('treats a trailing newline as the end of the last record', () => {
    expect(parseTsv('a\tb\r\n')).toEqual([['a', 'b']]);
  });

  it('keeps empty fields and empty rows that are real', () => {
    expect(parseTsv('a\t\tc')).toEqual([['a', '', 'c']]);
    expect(parseTsv('a\n\nb')).toEqual([['a'], [''], ['b']]);
  });

  it('honours Excel quoting: tabs, newlines and doubled quotes inside a cell', () => {
    expect(parseTsv('"a\tb"\t"line1\nline2"\t"say ""hi"""')).toEqual([
      ['a\tb', 'line1\nline2', 'say "hi"'],
    ]);
  });
});

describe('toTsv', () => {
  it('quotes only cells that would break the format', () => {
    expect(toTsv([['plain', 'a\tb', 'say "hi"', 'two\nlines']])).toBe(
      'plain\t"a\tb"\t"say ""hi"""\t"two\nlines"',
    );
  });

  it('round-trips what Excel puts on the clipboard', () => {
    const rows = [
      ['City', 'Population'],
      ['A\tB', 'say "hi"'],
      ['', 'two\nlines'],
    ];
    expect(parseTsv(toTsv(rows))).toEqual(rows);
  });
});

describe('clipboardEdits', () => {
  it('anchors the block at the selected cell and skips empty inputs', () => {
    expect(
      clipboardEdits(
        [
          ['1', ''],
          ['', '=A1*2'],
        ],
        { row: 3, col: 4 },
      ),
    ).toEqual([
      { row: 3, col: 4, input: '1' },
      { row: 4, col: 5, input: '=A1*2' },
    ]);
  });
});

describe('nextCell', () => {
  it('moves in the commit direction and never above or left of zero', () => {
    expect(nextCell(2, 3, 'down')).toEqual({ row: 3, col: 3 });
    expect(nextCell(2, 3, 'right')).toEqual({ row: 2, col: 4 });
    expect(nextCell(0, 0, 'up')).toEqual({ row: 0, col: 0 });
    expect(nextCell(0, 0, 'left')).toEqual({ row: 0, col: 0 });
    expect(nextCell(2, 3, null)).toEqual({ row: 2, col: 3 });
  });
});
