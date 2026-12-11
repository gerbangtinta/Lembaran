import { compressImages, type ImageReport } from './images';
import { rewriteStructure } from './structure';
import type { CompressOptions, CompressOutcome } from './settings';

export {
  COMPRESS_PRESETS,
  fitToSize,
  TARGET_LADDER,
  type CompressLevel,
  type CompressOptions,
  type CompressOutcome,
  type CompressStep,
} from './settings';
export { compressImages, type ImageReport } from './images';
export { rewriteStructure } from './structure';

/** The compression pass: one switch per kind of weight, never a rasterised page. */
export async function compress(bytes: Uint8Array, options: CompressOptions): Promise<CompressOutcome> {
  const before = bytes.byteLength;
  let current = bytes;
  let images: ImageReport | null = null;

  if (options.structure) current = await rewriteStructure(current);
  if (options.images) {
    const result = await compressImages(current, options.quality, options.maxEdge);
    current = result.bytes;
    images = result.images;
  }

  return { bytes: current, images, before, after: current.byteLength };
}
