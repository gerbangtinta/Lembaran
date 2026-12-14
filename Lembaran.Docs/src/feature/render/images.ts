import type { DocxEngineSession } from '../../engine';

export interface DocxImageAsset {
  bitmap: ImageBitmap;
  width: number;
  height: number;
}

/** Image bitmaps keyed by image block id, ready for the DOD graphics surface. */
export type DocxImages = Map<string, DocxImageAsset>;

interface CacheEntry {
  key: string;
  asset: DocxImageAsset;
}

export type ImageCache = Map<string, CacheEntry>;

async function decodeAsset(bytes: Uint8Array, mime: string): Promise<DocxImageAsset | null> {
  try {
    const blob = new Blob([new Uint8Array(bytes)], { type: mime });
    const bitmap = await createImageBitmap(blob);
    return { bitmap, width: bitmap.width, height: bitmap.height };
  } catch {
    return null;
  }
}

/**
 * Decode every image block in the model to an `ImageBitmap`. Existing bitmaps are reused when the
 * block's data reference (`dataUrl` or `mediaPath`) has not changed, so an edit to a paragraph does
 * not re-decode the pictures. Unsupported formats (e.g. EMF/WMF) are skipped, not fatal.
 */
export async function loadDocxImages(session: DocxEngineSession, cache: ImageCache): Promise<DocxImages> {
  const images: DocxImages = new Map();
  const liveIds = new Set<string>();
  for (const block of session.model.blocks) {
    if (block.kind !== 'image') continue;
    liveIds.add(block.id);
    const key = `${block.id}|${block.dataUrl ? `data:${block.dataUrl.length}:${block.dataUrl.slice(-24)}` : (block.mediaPath ?? '')}`;
    const cached = cache.get(block.id);
    if (cached && cached.key === key) {
      images.set(block.id, cached.asset);
      continue;
    }
    const source = await session.imageBytes(block.id);
    if (!source) continue;
    const asset = await decodeAsset(source.bytes, source.mime);
    if (!asset) continue;
    cache.set(block.id, { key, asset });
    images.set(block.id, asset);
  }
  for (const id of [...cache.keys()]) {
    if (!liveIds.has(id)) cache.delete(id);
  }
  return images;
}

/** Release every decoded bitmap when the document is closed or replaced. */
export function disposeImageCache(cache: ImageCache): void {
  for (const entry of cache.values()) entry.asset.bitmap.close();
  cache.clear();
}
