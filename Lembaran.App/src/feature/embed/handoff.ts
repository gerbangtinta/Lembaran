import {
  extensionOf,
  hasFileSystemAccess,
  ingest,
  pickFileFallback,
  pickFileHandle,
  readCloudFile,
  readFolderFile,
  readHandleBytes,
  remember,
  type CloudRef,
  type FolderFile,
} from '@lembaran/framework';
import { readerForBytes } from '../launch';
import type { ReaderEntry } from '../choose';

export interface Handoff {
  reader: ReaderEntry;
  /** OPFS path the reader should open; empty with `blank` for a brand-new document */
  path: string;
  name: string;
  /** the hub's New button: open the reader straight into an empty document */
  blank?: boolean;
}

/**
 * Copies a picked file into OPFS and hands the reader a path. The bytes never
 * cross the iframe boundary: both frames share the origin, so OPFS is the channel.
 */
export async function openForReader(reader: ReaderEntry): Promise<Handoff | null> {
  let name: string;
  let bytes: Uint8Array;
  let handle: FileSystemFileHandle | undefined;

  if (hasFileSystemAccess()) {
    const picked = await pickFileHandle(reader.extensions, reader.mimeTypes);
    if (!picked) return null;
    handle = picked;
    name = picked.name;
    bytes = await readHandleBytes(picked);
  } else {
    const file = await pickFileFallback(reader.extensions, reader.mimeTypes);
    if (!file) return null;
    name = file.name;
    bytes = new Uint8Array(await file.arrayBuffer());
  }

  const mime = reader.mimeTypes[0] ?? 'application/octet-stream';
  const ingested = await ingest(bytes, name, mime);
  await remember({
    id: ingested.hash,
    name,
    mime,
    size: ingested.size,
    path: ingested.path,
    handle,
    openedAt: Date.now(),
  });

  return { reader, path: ingested.path, name };
}

export async function handoffFromFile(file: File, reader: ReaderEntry): Promise<Handoff> {
  const mime = reader.mimeTypes[0] ?? file.type ?? 'application/octet-stream';
  const ingested = await ingest(new Uint8Array(await file.arrayBuffer()), file.name, mime);
  await remember({
    id: ingested.hash,
    name: file.name,
    mime,
    size: ingested.size,
    path: ingested.path,
    openedAt: Date.now(),
  });
  return { reader, path: ingested.path, name: file.name };
}

/**
 * A file the bound folder offered. Same handoff as a picked file: copy to OPFS, remember it, open by
 * path — and keep the file handle when the listing has one, so the entry points back at the disk copy.
 * A row from a connected drive keeps its drive reference instead: that is what saving back needs.
 */
export async function handoffFromFolderFile(entry: FolderFile, reader: ReaderEntry): Promise<Handoff> {
  const mime = reader.mimeTypes[0] ?? 'application/octet-stream';
  let bytes: Uint8Array;
  let cloud: CloudRef | undefined;

  if (entry.cloud) {
    const read = await readCloudFile(entry.cloud.driveId, entry.cloud.itemId);
    bytes = read.bytes;
    // the eTag the bytes were read at travels with the record: a save carries it as If-Match
    cloud = { ...entry.cloud, etag: read.etag };
  } else {
    bytes = await readFolderFile(entry);
  }

  const ingested = await ingest(bytes, entry.name, mime);
  await remember({
    id: ingested.hash,
    name: entry.name,
    mime,
    size: ingested.size,
    path: ingested.path,
    ...(cloud ? { cloud } : entry.handle ? { handle: entry.handle } : {}),
    openedAt: Date.now(),
  });
  return { reader, path: ingested.path, name: entry.name };
}

/**
 * The hub's own Open button: any file every reader knows, routed by its bytes — the same
 * sniffing the OS "open with" flow uses, so a renamed file still reaches the reader that can
 * parse it. The picked handle travels with the recent record, which is what save-back needs.
 */
export async function openAnyDocument(readers: readonly ReaderEntry[]): Promise<Handoff | null> {
  const extensions = [...new Set(readers.flatMap((entry) => entry.extensions))];
  const mimeTypes = [...new Set(readers.flatMap((entry) => entry.mimeTypes))];

  let name: string;
  let bytes: Uint8Array;
  let handle: FileSystemFileHandle | undefined;

  if (hasFileSystemAccess()) {
    const picked = await pickFileHandle(extensions, mimeTypes);
    if (!picked) return null;
    handle = picked;
    name = picked.name;
    bytes = await readHandleBytes(picked);
  } else {
    const file = await pickFileFallback(extensions, mimeTypes);
    if (!file) return null;
    name = file.name;
    bytes = new Uint8Array(await file.arrayBuffer());
  }

  const reader = readerForBytes(bytes, name);
  if (!reader) {
    throw new Error(`${name}: no reader knows that file type.`);
  }
  const mime = reader.mimeTypes[0] ?? 'application/octet-stream';
  const ingested = await ingest(bytes, name, mime);
  await remember({
    id: ingested.hash,
    name,
    mime,
    size: ingested.size,
    path: ingested.path,
    handle,
    openedAt: Date.now(),
  });
  return { reader, path: ingested.path, name };
}

export function frameUrl(handoff: Handoff): string {
  const base = import.meta.env.DEV
    ? `/${handoff.reader.folder}/index.html`
    : `/${handoff.reader.slug}/`;
  if (handoff.blank) return `${base}?new=1`;
  const query = new URLSearchParams({ path: handoff.path, name: handoff.name });
  // the development fake drive has to be visible inside the frame too, or a save there would reach the network
  if (import.meta.env.DEV && new URLSearchParams(window.location.search).get('drive') === 'fake') {
    query.set('drive', 'fake');
  }
  return `${base}?${query.toString()}`;
}

export function extensionOfFile(file: File): string {
  return extensionOf(file.name);
}
