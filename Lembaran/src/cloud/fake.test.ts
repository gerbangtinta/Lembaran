import { describe, expect, it } from 'vitest';
import { fakeChildren, fakeDelete, fakeEnsureFolder, fakeStat, fakeUpload } from './fake';

describe('the fake drive merge folder', () => {
  it('creates the folder once, uploads into it, and deletes the upload', () => {
    const folder = fakeEnsureFolder('merge-drive', 'bound-folder', 'merge');
    const again = fakeEnsureFolder('merge-drive', 'bound-folder', 'merge');
    expect(again.id).toBe(folder.id);
    expect(again.folder).toBe(true);

    const uploaded = fakeUpload('merge-drive', folder.id, 'merged.pdf', new Uint8Array([1, 2, 3]));
    expect(fakeChildren('merge-drive', folder.id)).toEqual([
      expect.objectContaining({ id: uploaded.itemId, name: 'merged.pdf', folder: false, size: 3 }),
    ]);
    expect(fakeStat('merge-drive', uploaded.itemId).name).toBe('merged.pdf');

    fakeDelete(uploaded.itemId);
    expect(fakeChildren('merge-drive', folder.id)).toEqual([]);
  });

  it('renames a second upload rather than overwriting the first', () => {
    const folder = fakeEnsureFolder('merge-drive', 'bound-folder-2', 'merge');
    fakeUpload('merge-drive', folder.id, 'merged.pdf', new Uint8Array([1]));
    const second = fakeUpload('merge-drive', folder.id, 'merged.pdf', new Uint8Array([2]));
    expect(fakeStat('merge-drive', second.itemId).name).toBe('merged (2).pdf');
    expect(fakeChildren('merge-drive', folder.id)).toHaveLength(2);
  });
});
