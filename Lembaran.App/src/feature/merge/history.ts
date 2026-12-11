import { useCallback, useEffect, useState } from 'react';
import {
  cloudFiles,
  deleteCloudItem,
  ensureChildDirectory,
  ensureFolderPermission,
  findChildFolder,
  FOLDER_FILE_LIMIT,
  listChildren,
  listFolder,
  readCloudFile,
  readFolderFile,
  removeFolderEntry,
  type CloudRef,
  type FolderFile,
} from '@lembaran/framework';
import type { BoundFolderApi } from '../folder';

export interface MergeHistoryRow {
  key: string;
  name: string;
  size: number;
  modifiedAt: number;
  local?: FolderFile;
  cloud?: CloudRef;
}

export interface MergeHistoryApi {
  supported: boolean;
  rows: MergeHistoryRow[];
  loading: boolean;
  error: string | null;
  deleting: string | null;
  reload(): Promise<void>;
  remove(row: MergeHistoryRow): Promise<void>;
}

function messageOf(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

/** Bytes for a history row, read fresh: the file is the record, not a copy in the page. */
export async function readHistoryRow(row: MergeHistoryRow): Promise<Uint8Array> {
  if (row.local) return readFolderFile(row.local);
  if (row.cloud) return (await readCloudFile(row.cloud.driveId, row.cloud.itemId)).bytes;
  throw new Error(`${row.name}: the merged file is no longer in the folder.`);
}

function newestFirst(rows: MergeHistoryRow[]): MergeHistoryRow[] {
  return rows.sort(
    (left, right) => right.modifiedAt - left.modifiedAt || left.name.localeCompare(right.name),
  );
}

/**
 * The merged PDFs kept in the bound folder's `merge/`. Only a real bound folder has one:
 * a one-off upload folder is not remembered, so it has no history.
 */
export function useMergeHistory(folder: BoundFolderApi, active: boolean): MergeHistoryApi {
  const [rows, setRows] = useState<MergeHistoryRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [localDir, setLocalDir] = useState<FileSystemDirectoryHandle | null>(null);

  const supported =
    folder.state === 'ready' && (folder.folder !== null || folder.driveFolder !== null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setLocalDir(null);
    try {
      if (folder.state === 'ready' && folder.folder) {
        let dir: FileSystemDirectoryHandle;
        try {
          dir = await ensureChildDirectory(folder.folder.handle, 'merge', false);
        } catch {
          setRows([]);
          return;
        }
        const files = (await listFolder(dir, ['pdf'], FOLDER_FILE_LIMIT)).filter(
          (file) => !file.path.includes('/'),
        );
        setLocalDir(dir);
        setRows(
          newestFirst(
            files.map((file) => ({
              key: `local:${file.path}`,
              name: file.name,
              size: file.size,
              modifiedAt: file.modifiedAt,
              local: file,
            })),
          ),
        );
        return;
      }

      if (folder.state === 'ready' && folder.driveFolder) {
        const drive = folder.driveFolder;
        const parent = drive.itemId.length > 0 ? drive.itemId : null;
        const children = await listChildren(drive.driveId, parent, 500);
        const merge = findChildFolder(children, 'merge');
        if (!merge) {
          setRows([]);
          return;
        }
        const entries = await listChildren(drive.driveId, merge.id, FOLDER_FILE_LIMIT);
        const files = cloudFiles(entries, drive.driveId).filter(
          (file) => file.extension.toLowerCase() === 'pdf',
        );
        setRows(
          newestFirst(
            files.map((file) => ({
              key: file.cloud?.itemId ?? file.path,
              name: file.name,
              size: file.size,
              modifiedAt: file.modifiedAt,
              cloud: file.cloud,
            })),
          ),
        );
        return;
      }

      setRows([]);
    } catch (reason) {
      setError(messageOf(reason));
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [folder.driveFolder, folder.folder, folder.state]);

  useEffect(() => {
    if (active) void load();
  }, [active, load]);

  const remove = useCallback(
    async (row: MergeHistoryRow) => {
      setDeleting(row.key);
      setError(null);
      try {
        if (row.local && localDir) {
          if (!folder.folder) throw new Error('The folder is no longer bound.');
          const permission = await ensureFolderPermission(folder.folder.handle, 'readwrite');
          if (permission !== 'granted') {
            throw new Error('Write access to the folder was not granted, so the file was not deleted.');
          }
          await removeFolderEntry(localDir, row.name);
        } else if (row.cloud) {
          await deleteCloudItem(row.cloud.driveId, row.cloud.itemId);
        } else {
          throw new Error(`${row.name}: the merged file is no longer in the folder.`);
        }
        await load();
        void folder.refresh();
      } catch (reason) {
        setError(messageOf(reason));
      } finally {
        setDeleting(null);
      }
    },
    [folder, load, localDir],
  );

  return { supported, rows, loading, error, deleting, reload: load, remove };
}
