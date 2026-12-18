import {
  ensureWritePermission,
  hasFileSystemAccess,
  ingest,
  recentByPath,
  remember,
  saveBytesAs,
  writeCloudFile,
  CloudError,
  type CloudRef,
} from '@lembaran/framework';

export interface SaveTarget {
  /** the OPFS path the reader is looking at; empty for a brand-new document */
  path: string;
  name: string;
  mime: string;
}

export interface SaveOutcome {
  kind: 'file' | 'copy';
  /** the OPFS path the saved bytes now live at, when they were written over the original */
  path: string | null;
  size: number;
}

export class SaveError extends Error {}

/** The drive's copy is not the one this window opened: nothing is overwritten silently. */
export class SaveConflictError extends SaveError {
  readonly cloud: CloudRef;

  constructor(cloud: CloudRef) {
    super('The copy in OneDrive changed since it was opened. Use Save copy instead.');
    this.name = 'SaveConflictError';
    this.cloud = cloud;
  }
}

/**
 * Write the engine's `.xlsx` bytes over the file the user opened, or to a copy when that is
 * impossible. Overwriting needs the handle (or OneDrive reference) the document arrived with;
 * without one, the bytes go through the save picker and the caller is told which happened.
 */
export async function writeXlsx(input: {
  bytes: Uint8Array;
  target: SaveTarget;
  /** false writes a copy through the save picker even when the original could be written */
  overwrite: boolean;
}): Promise<SaveOutcome> {
  const output = input.bytes;
  const record = input.target.path
    ? await recentByPath(input.target.path).catch(() => null)
    : null;

  // a document that came out of a drive goes back into it, in place, at the version we opened
  if (input.overwrite && record?.cloud) {
    const cloud = record.cloud;
    try {
      const written = await writeCloudFile(cloud.driveId, cloud.itemId, output, cloud.etag);
      const ingested = await ingest(output, input.target.name, input.target.mime);
      await remember({
        id: ingested.hash,
        name: input.target.name,
        mime: input.target.mime,
        size: ingested.size,
        path: ingested.path,
        cloud: { ...cloud, etag: written.etag },
        openedAt: Date.now(),
      });
      return { kind: 'file', path: ingested.path, size: output.byteLength };
    } catch (reason) {
      if (reason instanceof CloudError && reason.kind === 'conflict') throw new SaveConflictError(cloud);
      throw reason;
    }
  }

  const handle = record?.handle;
  if (input.overwrite && handle && hasFileSystemAccess()) {
    const allowed = await ensureWritePermission(handle).catch(() => false);
    if (allowed) {
      const writable = await handle.createWritable();
      await writable.write(new Uint8Array(output).buffer);
      await writable.close();

      const ingested = await ingest(output, input.target.name, input.target.mime);
      await remember({
        id: ingested.hash,
        name: input.target.name,
        mime: input.target.mime,
        size: ingested.size,
        path: ingested.path,
        handle,
        openedAt: Date.now(),
      });
      return { kind: 'file', path: ingested.path, size: output.byteLength };
    }
  }

  const saved = await saveBytesAs(output, input.target.name, input.target.mime);
  if (!saved) throw new SaveError('The save was cancelled.');
  return { kind: 'copy', path: null, size: output.byteLength };
}
