import { describe, expect, it, vi } from 'vitest';
import { editDb, listPresets, putBlob, readBlob, savePreset, type EditBlob, type SignaturePreset } from './edits';

describe('edit blob storage', () => {
  it('stores ArrayBuffer bytes in IndexedDB and reconstructs a Blob on read', async () => {
    const store = new Map<string, EditBlob>();
    const putSpy = vi.spyOn(editDb.blobs, 'put').mockImplementation(((row: EditBlob) => {
      store.set(row.id, row);
      return Promise.resolve(row.id);
    }) as never);
    const getSpy = vi.spyOn(editDb.blobs, 'get').mockImplementation(((id: string) =>
      Promise.resolve(store.get(id))
    ) as never);

    try {
      const original = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' });
      await putBlob('b1', original, 'image/png');

      const stored = store.get('b1');
      expect(stored).toBeDefined();
      expect(stored?.bytes).toBeInstanceOf(ArrayBuffer);

      const readBack = await readBlob('b1');
      expect(readBack).toBeInstanceOf(Blob);
      expect(readBack?.type).toBe('image/png');
      expect(new Uint8Array(await readBack!.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]));

      // legacy Blob rows remain readable
      const legacy = new Blob([new Uint8Array([9, 8])], { type: 'image/jpeg' });
      store.set('legacy', { id: 'legacy', mime: 'image/jpeg', bytes: legacy });
      expect(await readBlob('legacy')).toBe(legacy);
    } finally {
      putSpy.mockRestore();
      getSpy.mockRestore();
    }
  });

  it('mirrors presets to browser Cache API and restores them if IndexedDB is empty', async () => {
    const idbBlobs = new Map<string, EditBlob>();
    const idbPresets = new Map<string, SignaturePreset>();
    const cacheEntries = new Map<string, Response>();

    const fakeCache = {
      put: async (key: string, res: Response) => {
        cacheEntries.set(key, res.clone());
      },
      match: async (key: string) => cacheEntries.get(key)?.clone(),
      delete: async (key: string) => cacheEntries.delete(key),
    };
    vi.stubGlobal('caches', { open: async () => fakeCache });

    const blobPut = vi.spyOn(editDb.blobs, 'put').mockImplementation(((row: EditBlob) => {
      idbBlobs.set(row.id, row);
      return Promise.resolve(row.id);
    }) as never);
    const blobGet = vi.spyOn(editDb.blobs, 'get').mockImplementation(((id: string) =>
      Promise.resolve(idbBlobs.get(id))
    ) as never);
    const presetGet = vi.spyOn(editDb.presets, 'get').mockImplementation(((id: string) =>
      Promise.resolve(idbPresets.get(id))
    ) as never);
    const presetPut = vi.spyOn(editDb.presets, 'put').mockImplementation(((row: SignaturePreset) => {
      idbPresets.set(row.id, row);
      return Promise.resolve(row.id);
    }) as never);
    const presetWhere = vi.spyOn(editDb.presets, 'where').mockImplementation((() => ({
      equals: (kind: string) => ({
        toArray: async () => [...idbPresets.values()].filter((row) => row.kind === kind),
      }),
    })) as never);

    try {
      const saved = await savePreset({
        kind: 'stamp',
        label: 'APPROVED',
        blob: new Blob([new Uint8Array([7, 8, 9])], { type: 'image/png' }),
        mime: 'image/png',
        aspect: 2,
      });

      // simulate IndexedDB wipe across reload while Browser Cache retains the preset
      idbPresets.clear();
      idbBlobs.clear();

      const restored = await listPresets('stamp');
      expect(restored.map((row) => row.id)).toEqual([saved.id]);

      const restoredBlob = await readBlob(saved.blobId);
      expect(restoredBlob).not.toBeNull();
      expect(new Uint8Array(await restoredBlob!.arrayBuffer())).toEqual(new Uint8Array([7, 8, 9]));
    } finally {
      vi.unstubAllGlobals();
      blobPut.mockRestore();
      blobGet.mockRestore();
      presetGet.mockRestore();
      presetPut.mockRestore();
      presetWhere.mockRestore();
    }
  });
});
