import { describe, expect, it } from 'vitest';
import { findInText } from './match';

describe('findInText', () => {
  it('finds case-insensitive hits and never overlaps', () => {
    expect(findInText('Ada ada ADA', 'ada', 10)).toEqual([
      { start: 0, end: 3 },
      { start: 4, end: 7 },
      { start: 8, end: 11 },
    ]);
  });

  it('caps the hit count and skips empty queries', () => {
    expect(findInText('aaaa', 'a', 3)).toHaveLength(3);
    expect(findInText('anything', '', 10)).toEqual([]);
    expect(findInText('anything', '  ', 10)).toEqual([]);
  });

  it('reports no hits when the needle is absent', () => {
    expect(findInText('Lembaran', 'docx', 10)).toEqual([]);
  });
});
