import { describe, expect, it } from 'vitest';
import type { FolderFile } from '@lembaran/framework';
import {
  addPicks,
  folderFilePick,
  mergeCandidates,
  mergeRefusal,
  MERGE_MAX_BYTES,
  movePick,
  picksFromFiles,
  removePick,
  toggleFolderPick,
  totalPickBytes,
  type MergePick,
} from './select';

const file = (path: string, size = 10): FolderFile => ({
  name: path.slice(path.lastIndexOf('/') + 1),
  path,
  extension: path.slice(path.lastIndexOf('.') + 1).toLowerCase(),
  size,
  modifiedAt: 1,
});

const folderPicks = (paths: string[]): MergePick[] => paths.map((path) => folderFilePick(file(path)));

describe('merge selection', () => {
  it('offers only PDFs and leaves the merge/ outputs out of the inputs', () => {
    const files = [
      file('a.pdf'),
      file('notes.txt'),
      file('reports/b.PDF'),
      file('merge/old.pdf'),
      file('merge/nested/older.pdf'),
    ];
    expect(mergeCandidates(files).map((entry) => entry.path)).toEqual(['a.pdf', 'reports/b.PDF']);
  });

  it('dedupes by path and keeps the order it was given', () => {
    const { picks, added } = addPicks(folderPicks(['b.pdf']), folderPicks(['a.pdf', 'b.pdf', 'c.pdf']));
    expect(added).toBe(2);
    expect(picks.map((pick) => pick.name)).toEqual(['b.pdf', 'a.pdf', 'c.pdf']);
  });

  it('ticks and untick a folder row', () => {
    const picked = toggleFolderPick([], file('a.pdf'));
    expect(picked).toHaveLength(1);
    expect(toggleFolderPick(picked, file('a.pdf'))).toHaveLength(0);
  });

  it('moves a row by one and stops at the ends', () => {
    const picks = folderPicks(['a.pdf', 'b.pdf', 'c.pdf']);
    const moved = movePick(picks, picks[2]?.key ?? '', -1);
    expect(moved.map((pick) => pick.name)).toEqual(['a.pdf', 'c.pdf', 'b.pdf']);
    expect(movePick(moved, moved[0]?.key ?? '', -1).map((pick) => pick.name)).toEqual([
      'a.pdf',
      'c.pdf',
      'b.pdf',
    ]);
    expect(removePick(moved, moved[1]?.key ?? '').map((pick) => pick.name)).toEqual([
      'a.pdf',
      'b.pdf',
    ]);
  });

  it('refuses a merge that has too little or too much', () => {
    expect(mergeRefusal(folderPicks(['a.pdf']))).toBe('Choose at least two PDFs.');
    expect(mergeRefusal(folderPicks(['a.pdf', 'b.pdf']))).toBeNull();
    const huge = [
      folderFilePick(file('a.pdf', MERGE_MAX_BYTES)),
      folderFilePick(file('b.pdf', 1)),
    ];
    expect(mergeRefusal(huge)).toContain('250 MB');
    expect(totalPickBytes(huge)).toBe(MERGE_MAX_BYTES + 1);
  });

  it('takes PDFs from an upload and names the rest', () => {
    const { picks, rejected } = picksFromFiles([
      new File([new Uint8Array([1])], 'one.pdf', { type: 'application/pdf' }),
      new File([new Uint8Array([2])], 'two.txt', { type: 'text/plain' }),
      new File([new Uint8Array([3])], 'three.csv', { type: 'text/csv' }),
    ]);
    expect(picks.map((pick) => pick.name)).toEqual(['one.pdf']);
    expect(rejected).toEqual(['two.txt', 'three.csv']);
  });
});
