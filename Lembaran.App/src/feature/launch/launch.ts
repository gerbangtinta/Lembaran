import { ingest, remember } from '@lembaran/framework';
import { READERS, readerById, readerForFileName, type ReaderEntry } from '../choose';
import { sniffFormat } from './sniff';

/** The File Handling API surface the browser exposes on `window`; not in every lib.dom yet. */
interface LaunchParams {
  files?: FileSystemFileHandle[];
  targetURL?: string;
}

interface LaunchQueue {
  setConsumer(consumer: (params: LaunchParams) => void): void;
}

/**
 * The reader the bytes belong to, not the one the file name claims. The sniff decides first;
 * a format without a signature (CSV) or an unrecognised file falls back to its name.
 */
export function readerForBytes(bytes: Uint8Array, fileName: string): ReaderEntry | undefined {
  const sniffed = sniffFormat(bytes);
  if (sniffed) {
    const entry = readerById(sniffed);
    if (entry?.available) return entry;
  }
  const byName = readerForFileName(fileName);
  return byName?.available ? byName : undefined;
}

/** The standalone reader URL for an ingested file, in both dev and production shapes. */
export function launchUrl(reader: ReaderEntry, path: string, name: string): string {
  const base = import.meta.env.DEV ? `/${reader.folder}/index.html` : `/${reader.slug}/`;
  const query = new URLSearchParams({ path, name });
  return `${base}?${query.toString()}`;
}

/**
 * Ingest an OS-handed file and route to its reader: the bytes are copied into OPFS (the handle
 * is kept so saving can go back to the same file), the recent entry is recorded, and the window
 * replaces itself with the reader's own URL — the same handoff the share target uses.
 */
export async function handleLaunchFile(handle: FileSystemFileHandle): Promise<string | null> {
  const file = await handle.getFile();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const reader = readerForBytes(bytes, file.name);
  if (!reader) return null;
  const mime = reader.mimeTypes[0] ?? 'application/octet-stream';
  const ingested = await ingest(bytes, file.name, mime);
  await remember({
    id: ingested.hash,
    name: file.name,
    mime,
    size: ingested.size,
    path: ingested.path,
    handle,
    openedAt: Date.now(),
  });
  return launchUrl(reader, ingested.path, file.name);
}

/**
 * Own the OS "open with Lembaran" flow. Must run before the first render: the browser queues a
 * launch that arrived while the page loaded and replays it to the first consumer registered.
 * Unknown files are left on the hub, which explains itself better than a broken reader would.
 */
export function consumeLaunchQueue(): void {
  const queue = (window as Window & { launchQueue?: LaunchQueue }).launchQueue;
  if (!queue || typeof queue.setConsumer !== 'function') return;
  queue.setConsumer((params) => {
    void (async () => {
      for (const handle of params.files ?? []) {
        try {
          const url = await handleLaunchFile(handle);
          if (url) {
            window.location.replace(url);
            return;
          }
        } catch {
          // an unreadable file is not a reason to take the whole hub down
        }
      }
    })();
  });
}

/** Every format the app can be told to own, for manifest checks and UI hints. */
export const LAUNCHABLE_READERS = READERS.filter((entry) => entry.available);
