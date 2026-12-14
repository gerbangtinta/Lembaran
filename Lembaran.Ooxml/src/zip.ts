/**
 * Direct Binary OPC / ZIP Surgical Patcher (`OpcPackage`).
 *
 * - `OpcPackage.open(bytes)` parses ONLY the EOCD + Central Directory table in O(entries).
 *   Media blobs, untouched slides, themes, and custom XML parts are NEVER decompressed on open.
 * - `setText` / `setBytes` / `deletePart` stage only dirty parts.
 * - `save()` copies untouched entries' already-compressed raw streams verbatim (`subarray` +
 *   preserved CRC-32 + updated offsets) and compresses only dirty parts via native `deflate-raw`
 *   (falling back to `STORE` for incompressible media or runtimes without `deflate-raw`).
 */

import { crc32 } from './crc32';
import { deflateRaw, inflateRaw } from './deflate';

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder('utf-8');

const ALREADY_COMPRESSED_EXT = /\.(?:png|jpe?g|webp|gif|mp4|m4a|mp3|woff2|zip)$/i;

export interface ZipEntryIndex {
  readonly path: string;
  readonly compressionMethod: number;
  readonly flags: number;
  readonly dosTime: number;
  readonly dosDate: number;
  readonly crc32: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly localHeaderOffset: number;
}

interface StagedPart {
  bytes: Uint8Array;
  compress: boolean;
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\/+/, '');
}

function findEocdOffset(bytes: Uint8Array): number {
  const minOffset = Math.max(0, bytes.byteLength - 65_557);
  for (let i = bytes.byteLength - 22; i >= minOffset; i -= 1) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      return i;
    }
  }
  return -1;
}

function parseCentralDirectory(bytes: Uint8Array): Map<string, ZipEntryIndex> {
  const eocdOffset = findEocdOffset(bytes);
  if (eocdOffset < 0) {
    throw new Error('Invalid OPC/ZIP archive: End of Central Directory record not found');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  const entries = new Map<string, ZipEntryIndex>();
  let pos = cdOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    if (pos + 46 > bytes.byteLength || view.getUint32(pos, true) !== SIG_CENTRAL) {
      throw new Error(`Invalid ZIP central directory entry at offset ${pos}`);
    }
    const flags = view.getUint16(pos + 8, true);
    const compressionMethod = view.getUint16(pos + 10, true);
    const dosTime = view.getUint16(pos + 12, true);
    const dosDate = view.getUint16(pos + 14, true);
    const entryCrc = view.getUint32(pos + 16, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const uncompressedSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);

    const nameBytes = bytes.subarray(pos + 46, pos + 46 + nameLen);
    const path = normalizePath(DECODER.decode(nameBytes));
    entries.set(path, {
      path,
      compressionMethod,
      flags,
      dosTime,
      dosDate,
      crc32: entryCrc,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function localDataRange(bytes: Uint8Array, entry: ZipEntryIndex): { start: number; end: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const off = entry.localHeaderOffset;
  if (off + 30 > bytes.byteLength || view.getUint32(off, true) !== SIG_LOCAL) {
    throw new Error(`Invalid local file header for ${entry.path} at offset ${off}`);
  }
  const nameLen = view.getUint16(off + 26, true);
  const extraLen = view.getUint16(off + 28, true);
  const start = off + 30 + nameLen + extraLen;
  return { start, end: start + entry.compressedSize };
}

export class OpcPackage {
  private readonly source: Uint8Array | null;
  private readonly index: Map<string, ZipEntryIndex>;
  private readonly staged = new Map<string, StagedPart>();
  private readonly deleted = new Set<string>();

  private constructor(source: Uint8Array | null, index: Map<string, ZipEntryIndex>) {
    this.source = source;
    this.index = index;
  }

  /** Open an existing `.docx` / `.pptx` / `.xlsx` binary archive lazily (zero decompression). */
  static open(bytes: Uint8Array): OpcPackage {
    return new OpcPackage(bytes, parseCentralDirectory(bytes));
  }

  /** Create a new empty OPC package. */
  static create(): OpcPackage {
    return new OpcPackage(null, new Map());
  }

  listParts(): string[] {
    const names = new Set<string>();
    for (const path of this.index.keys()) {
      if (!this.deleted.has(path)) names.add(path);
    }
    for (const path of this.staged.keys()) {
      names.add(path);
    }
    return [...names].sort();
  }

  hasPart(path: string): boolean {
    const p = normalizePath(path);
    if (this.staged.has(p)) return true;
    if (this.deleted.has(p)) return false;
    return this.index.has(p);
  }

  /** Return metadata for an indexed original part without decompressing it. */
  entryMeta(path: string): ZipEntryIndex | undefined {
    return this.index.get(normalizePath(path));
  }

  /** Return the raw compressed slice of an untouched original entry (zero copy). */
  rawCompressedSlice(path: string): Uint8Array | null {
    const p = normalizePath(path);
    if (!this.source || this.staged.has(p) || this.deleted.has(p)) return null;
    const entry = this.index.get(p);
    if (!entry) return null;
    const { start, end } = localDataRange(this.source, entry);
    return this.source.subarray(start, end);
  }

  async readBytes(path: string): Promise<Uint8Array | null> {
    const p = normalizePath(path);
    const dirty = this.staged.get(p);
    if (dirty) return dirty.bytes;
    if (this.deleted.has(p) || !this.source) return null;
    const entry = this.index.get(p);
    if (!entry) return null;

    const { start, end } = localDataRange(this.source, entry);
    const slice = this.source.subarray(start, end);
    if (entry.compressionMethod === 0) {
      return slice;
    }
    if (entry.compressionMethod === 8) {
      return inflateRaw(slice);
    }
    throw new Error(`Unsupported ZIP compression method ${entry.compressionMethod} for ${p}`);
  }

  async readText(path: string): Promise<string | null> {
    const bytes = await this.readBytes(path);
    return bytes ? DECODER.decode(bytes) : null;
  }

  setBytes(path: string, bytes: Uint8Array, options?: { compress?: boolean }): void {
    const p = normalizePath(path);
    this.deleted.delete(p);
    const shouldCompress = options?.compress ?? !ALREADY_COMPRESSED_EXT.test(p);
    this.staged.set(p, { bytes, compress: shouldCompress });
  }

  setText(path: string, xml: string): void {
    this.setBytes(path, ENCODER.encode(xml), { compress: true });
  }

  deletePart(path: string): void {
    const p = normalizePath(path);
    this.staged.delete(p);
    if (this.index.has(p)) this.deleted.add(p);
  }

  get dirtyCount(): number {
    return this.staged.size + this.deleted.size;
  }

  /**
   * Surgically repack the archive:
   * - Untouched entries copy their original compressed bytes verbatim (0 decompress, 0 re-compress).
   * - Dirty/added entries compute CRC-32 and compress via native deflate-raw (or STORE fallback).
   */
  async save(): Promise<Uint8Array> {
    interface EmittedEntry {
      nameBytes: Uint8Array;
      method: number;
      flags: number;
      dosTime: number;
      dosDate: number;
      crc: number;
      compressed: Uint8Array;
      uncompressedSize: number;
      localOffset: number;
    }

    const parts = this.listParts();
    const emitted: EmittedEntry[] = [];
    let bodyBytes = 0;
    let cdBytes = 0;

    for (const path of parts) {
      const nameBytes = ENCODER.encode(path);
      const dirty = this.staged.get(path);
      if (dirty) {
        const entryCrc = crc32(dirty.bytes);
        const packed = dirty.compress
          ? await deflateRaw(dirty.bytes)
          : { bytes: dirty.bytes, method: 0 as const };
        emitted.push({
          nameBytes,
          method: packed.method,
          flags: 0x0800, // UTF-8 filename
          dosTime: 0,
          dosDate: 0x5821, // 2024-01-01
          crc: entryCrc,
          compressed: packed.bytes,
          uncompressedSize: dirty.bytes.byteLength,
          localOffset: bodyBytes,
        });
        bodyBytes += 30 + nameBytes.byteLength + packed.bytes.byteLength;
        cdBytes += 46 + nameBytes.byteLength;
      } else if (this.source) {
        const orig = this.index.get(path);
        if (!orig) continue;
        const { start, end } = localDataRange(this.source, orig);
        const rawSlice = this.source.subarray(start, end);
        // Clear bit 3 (data descriptor) since we always write exact sizes in local header.
        const cleanFlags = orig.flags & ~0x0008;
        emitted.push({
          nameBytes,
          method: orig.compressionMethod,
          flags: cleanFlags,
          dosTime: orig.dosTime,
          dosDate: orig.dosDate,
          crc: orig.crc32,
          compressed: rawSlice,
          uncompressedSize: orig.uncompressedSize,
          localOffset: bodyBytes,
        });
        bodyBytes += 30 + nameBytes.byteLength + rawSlice.byteLength;
        cdBytes += 46 + nameBytes.byteLength;
      }
    }

    const totalSize = bodyBytes + cdBytes + 22;
    const out = new Uint8Array(totalSize);
    const view = new DataView(out.buffer);

    let offset = 0;
    for (const e of emitted) {
      view.setUint32(offset + 0, SIG_LOCAL, true);
      view.setUint16(offset + 4, 20, true); // version needed 2.0
      view.setUint16(offset + 6, e.flags, true);
      view.setUint16(offset + 8, e.method, true);
      view.setUint16(offset + 10, e.dosTime, true);
      view.setUint16(offset + 12, e.dosDate, true);
      view.setUint32(offset + 14, e.crc, true);
      view.setUint32(offset + 18, e.compressed.byteLength, true);
      view.setUint32(offset + 22, e.uncompressedSize, true);
      view.setUint16(offset + 26, e.nameBytes.byteLength, true);
      view.setUint16(offset + 28, 0, true);
      out.set(e.nameBytes, offset + 30);
      out.set(e.compressed, offset + 30 + e.nameBytes.byteLength);
      offset += 30 + e.nameBytes.byteLength + e.compressed.byteLength;
    }

    const cdStart = offset;
    for (const e of emitted) {
      view.setUint32(offset + 0, SIG_CENTRAL, true);
      view.setUint16(offset + 4, 20, true); // version made by
      view.setUint16(offset + 6, 20, true); // version needed
      view.setUint16(offset + 8, e.flags, true);
      view.setUint16(offset + 10, e.method, true);
      view.setUint16(offset + 12, e.dosTime, true);
      view.setUint16(offset + 14, e.dosDate, true);
      view.setUint32(offset + 16, e.crc, true);
      view.setUint32(offset + 20, e.compressed.byteLength, true);
      view.setUint32(offset + 24, e.uncompressedSize, true);
      view.setUint16(offset + 28, e.nameBytes.byteLength, true);
      view.setUint16(offset + 30, 0, true);
      view.setUint16(offset + 32, 0, true);
      view.setUint16(offset + 34, 0, true);
      view.setUint16(offset + 36, 0, true);
      view.setUint32(offset + 38, 0, true);
      view.setUint32(offset + 42, e.localOffset, true);
      out.set(e.nameBytes, offset + 46);
      offset += 46 + e.nameBytes.byteLength;
    }

    view.setUint32(offset + 0, SIG_EOCD, true);
    view.setUint16(offset + 4, 0, true);
    view.setUint16(offset + 6, 0, true);
    view.setUint16(offset + 8, emitted.length, true);
    view.setUint16(offset + 10, emitted.length, true);
    view.setUint32(offset + 12, cdBytes, true);
    view.setUint32(offset + 16, cdStart, true);
    view.setUint16(offset + 20, 0, true);

    return out;
  }
}
