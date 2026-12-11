import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ensureChildDirectory,
  ensureChildFolder,
  ensureFolderPermission,
  folderEntryNames,
  saveBytesAs,
  statCloudItem,
  uploadCloudFile,
  writeFolderFile,
  type FolderFile,
} from '@lembaran/framework';
import type { BoundFolderApi } from '../folder';
import { startMerge } from './client';
import { defaultMergeName, freePdfName, safePdfName } from './names';
import {
  addPicks,
  folderFilePick,
  MERGE_MAX_BYTES,
  MERGE_MAX_FILES,
  mergeRefusal,
  movePick,
  picksFromFiles,
  readPick,
  removePick,
  toggleFolderPick,
  totalPickBytes,
  type MergePick,
} from './select';
import type { MergeOutcome, MergeProgress } from './merge';

export type MergeSource = 'local' | 'upload';

export interface MergeSaved {
  kind: 'local' | 'cloud';
  name: string;
  /** the folder the file sits in, always `merge` today */
  folder: string;
}

export interface MergeResult {
  bytes: Uint8Array;
  pages: number;
  /** true when one blank page was added to make the page count even */
  padded: boolean;
  name: string;
  saved: MergeSaved | null;
  /** a sentence when the result exists but is not in the folder */
  note: string | null;
}

export interface MergePreviewState {
  name: string;
  bytes: Uint8Array;
}

export interface MergeApi {
  source: MergeSource;
  setSource(source: MergeSource): void;
  picks: MergePick[];
  totalBytes: number;
  name: string;
  setName(name: string): void;
  busy: boolean;
  progress: MergeProgress | null;
  /** append one blank page when the result is odd, for double-sided printing */
  evenPages: boolean;
  setEvenPages(value: boolean): void;
  error: string | null;
  notice: string | null;
  result: MergeResult | null;
  preview: MergePreviewState | null;
  refusal: string | null;
  fail(message: string): void;
  toggle(file: FolderFile): void;
  addFiles(files: readonly File[]): void;
  addFolderFiles(files: readonly FolderFile[]): void;
  move(key: string, delta: -1 | 1): void;
  remove(key: string): void;
  clear(): void;
  merge(): Promise<void>;
  cancel(): void;
  download(): Promise<void>;
  previewResult(): void;
  closePreview(): void;
  close(): void;
}

type SaveTarget =
  | { kind: 'local'; handle: FileSystemDirectoryHandle }
  | { kind: 'cloud'; driveId: string; parentId: string };

function messageOf(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

function fitPicks(
  current: readonly MergePick[],
  incoming: readonly MergePick[],
): { picks: MergePick[]; dropped: number } {
  const { picks } = addPicks(current, incoming);
  const fitted: MergePick[] = [];
  let bytes = 0;
  for (const pick of picks) {
    if (fitted.length >= MERGE_MAX_FILES) break;
    if (bytes + pick.size > MERGE_MAX_BYTES) break;
    fitted.push(pick);
    bytes += pick.size;
  }
  return { picks: fitted, dropped: picks.length - fitted.length };
}

/**
 * The merge tool's own state. It lives with the panel: closing the panel ends the job and — when
 * nothing is bound — lets the result go with it. The preview's temporary source belongs to the
 * preview component, which removes it when it closes.
 */
export function useMerge(folder: BoundFolderApi, onClose: () => void): MergeApi {
  const [source, setSource] = useState<MergeSource>('local');
  const [picks, setPicks] = useState<MergePick[]>([]);
  const [name, setName] = useState(() => defaultMergeName());
  const [busy, setBusy] = useState(false);
  const [evenPages, setEvenPagesState] = useState(() => {
    try {
      return localStorage.getItem('lembaran.merge.even') === '1';
    } catch {
      return false;
    }
  });
  const [progress, setProgress] = useState<MergeProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [result, setResult] = useState<MergeResult | null>(null);
  const [preview, setPreview] = useState<MergePreviewState | null>(null);

  const picksRef = useRef<MergePick[]>([]);
  const cancelRef = useRef<(() => void) | null>(null);
  const folderKey = `${folder.folder?.boundAt ?? ''}|${folder.driveFolder?.driveId ?? ''}|${
    folder.driveFolder?.itemId ?? ''
  }`;

  const setPicked = useCallback((next: MergePick[]) => {
    picksRef.current = next;
    setPicks(next);
  }, []);

  // a different bound folder makes rows picked from the old one meaningless
  useEffect(() => {
    setPicked(picksRef.current.filter((pick) => pick.source === 'upload'));
    setResult(null);
  }, [folderKey, setPicked]);

  // a panel that goes away takes its worker with it
  useEffect(
    () => () => {
      cancelRef.current?.();
    },
    [],
  );

  const fail = useCallback((message: string) => {
    setError(message);
    setNotice(null);
  }, []);

  const setEvenPages = useCallback((value: boolean) => {
    setEvenPagesState(value);
    try {
      localStorage.setItem('lembaran.merge.even', value ? '1' : '0');
    } catch {
      // a browser that refuses storage still remembers it for this panel
    }
  }, []);

  const toggle = useCallback(
    (file: FolderFile) => {
      setError(null);
      const current = picksRef.current;
      if (current.some((pick) => pick.key === `folder:${file.path}`)) {
        setPicked(toggleFolderPick(current, file));
        setNotice(null);
        return;
      }
      const next = toggleFolderPick(current, file);
      if (next.length > MERGE_MAX_FILES) {
        setNotice(`One merge holds at most ${MERGE_MAX_FILES} PDFs.`);
        return;
      }
      if (totalPickBytes(next) > MERGE_MAX_BYTES) {
        setNotice('That file would push the merge past 250 MB.');
        return;
      }
      setPicked(next);
      setNotice(null);
    },
    [setPicked],
  );

  const addIncoming = useCallback(
    (incoming: readonly MergePick[], rejected: string[] = []) => {
      const { picks: next, dropped } = fitPicks(picksRef.current, incoming);
      setPicked(next);

      if (dropped > 0) {
        setNotice(
          `Only ${MERGE_MAX_FILES} PDFs or 250 MB fit in one merge; ${dropped} ${
            dropped === 1 ? 'file was' : 'files were'
          } left out.`,
        );
      } else if (rejected.length > 0) {
        setNotice(`Not a PDF: ${rejected.slice(0, 3).join(', ')}${rejected.length > 3 ? '…' : ''}.`);
      } else if (incoming.length === 0) {
        setNotice('No PDFs were found there.');
      } else {
        setNotice(null);
      }
    },
    [setPicked],
  );

  const addFiles = useCallback(
    (files: readonly File[]) => {
      setError(null);
      const { picks: incoming, rejected } = picksFromFiles(files);
      addIncoming(incoming, rejected);
    },
    [addIncoming],
  );

  const addFolderFiles = useCallback(
    (files: readonly FolderFile[]) => {
      setError(null);
      addIncoming(files.map(folderFilePick));
    },
    [addIncoming],
  );

  const move = useCallback(
    (key: string, delta: -1 | 1) => {
      setPicked(movePick(picksRef.current, key, delta));
    },
    [setPicked],
  );

  const remove = useCallback(
    (key: string) => {
      setPicked(removePick(picksRef.current, key));
    },
    [setPicked],
  );

  const clear = useCallback(() => {
    setPicked([]);
    setNotice(null);
  }, [setPicked]);

  const cancel = useCallback(() => {
    cancelRef.current?.();
    cancelRef.current = null;
    setBusy(false);
    setProgress(null);
  }, []);

  const targetFor = useCallback(async (): Promise<{ target: SaveTarget | null; note: string | null }> => {
    if (folder.state === 'ready' && folder.folder) {
      let permission: PermissionState = 'denied';
      try {
        permission = await ensureFolderPermission(folder.folder.handle, 'readwrite');
      } catch {
        // a browser that refuses the query is the same answer as a refusal
      }
      if (permission === 'granted') {
        return { target: { kind: 'local', handle: folder.folder.handle }, note: null };
      }
      return {
        target: null,
        note: 'Write access to the folder was not granted, so this merge was not saved there. Download it instead.',
      };
    }

    if (folder.state === 'ready' && folder.driveFolder) {
      return {
        target: {
          kind: 'cloud',
          driveId: folder.driveFolder.driveId,
          parentId: folder.driveFolder.itemId,
        },
        note: null,
      };
    }

    if (folder.driveFolder && folder.state === 'drive-signed-out') {
      return {
        target: null,
        note: 'OneDrive is signed out, so this merge was not saved. Sign in again, or download it instead.',
      };
    }

    if (folder.folder && folder.state === 'needs-permission') {
      return {
        target: null,
        note: 'The folder needs permission again, so this merge was not saved. Reconnect it in the Folder section, or download the result.',
      };
    }

    if (folder.state === 'transient') {
      return {
        target: null,
        note: 'This folder was a one-off pick and is not remembered, so the merge cannot be saved into it. Download it instead.',
      };
    }

    return { target: null, note: null };
  }, [folder.driveFolder, folder.folder, folder.state]);

  const saveToTarget = useCallback(
    async (target: SaveTarget, wanted: string, bytes: Uint8Array): Promise<MergeSaved> => {
      if (target.kind === 'local') {
        const directory = await ensureChildDirectory(target.handle, 'merge', true);
        const names = await folderEntryNames(directory);
        const finalName = freePdfName(names, wanted);
        await writeFolderFile(directory, finalName, bytes);
        return { kind: 'local', name: finalName, folder: 'merge' };
      }

      const mergeFolder = await ensureChildFolder(
        target.driveId,
        target.parentId.length > 0 ? target.parentId : null,
        'merge',
      );
      const wantedName = safePdfName(wanted);
      const uploaded = await uploadCloudFile(target.driveId, mergeFolder.id, wantedName, bytes);
      let finalName = wantedName;
      try {
        finalName = (await statCloudItem(target.driveId, uploaded.itemId)).name;
      } catch {
        // the upload succeeded; the name we asked for is the best answer left
      }
      return { kind: 'cloud', name: finalName, folder: 'merge' };
    },
    [],
  );

  const merge = useCallback(async () => {
    if (busy) return;
    const chosen = picksRef.current;
    const refusal = mergeRefusal(chosen);
    if (refusal) {
      setError(refusal);
      return;
    }

    const requested = safePdfName(name);
    setBusy(true);
    setError(null);
    setNotice(null);
    setResult(null);
    setProgress({ done: 0, total: chosen.length, name: '' });

    try {
      const { target, note: targetNote } = await targetFor();
      const job = startMerge(
        chosen.map((pick) => ({ name: pick.name, read: () => readPick(pick) })),
        (next) => setProgress(next),
        { evenPages },
      );
      cancelRef.current = job.cancel;

      try {
        const outcome: MergeOutcome = await job.promise;
        let saved: MergeSaved | null = null;
        let note = targetNote;

        if (target) {
          try {
            saved = await saveToTarget(target, requested, outcome.bytes);
            void folder.refresh();
          } catch (reason) {
            note = `Merged, but the folder copy could not be written: ${messageOf(
              reason,
            )}. Download it instead.`;
          }
        }

        if (!target && note === null) {
          note = 'No folder is bound, so this result stays in the browser until you close it.';
        }

        setResult({
          bytes: outcome.bytes,
          pages: outcome.pages,
          padded: outcome.padded,
          name: saved?.name ?? requested,
          saved,
          note,
        });
        setNotice(
          saved
            ? `Saved to ${saved.kind === 'cloud' ? 'OneDrive · ' : ''}${saved.folder}/${saved.name}.`
            : 'The merged PDF is ready. Download it to keep it.',
        );
      } finally {
        cancelRef.current = null;
      }
    } catch (reason) {
      const message = messageOf(reason);
      if (message !== 'Merge cancelled.') setError(message);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }, [busy, evenPages, folder, name, saveToTarget, targetFor]);

  const download = useCallback(async () => {
    if (!result) return;
    setError(null);
    try {
      const saved = await saveBytesAs(result.bytes, result.name, 'application/pdf');
      if (saved) setNotice(`Downloaded ${result.name}.`);
    } catch (reason) {
      setError(messageOf(reason));
    }
  }, [result]);

  const previewResult = useCallback(() => {
    if (!result) return;
    setPreview({ name: result.name, bytes: result.bytes });
  }, [result]);

  const closePreview = useCallback(() => {
    setPreview(null);
  }, []);

  const close = useCallback(() => {
    cancel();
    setPreview(null);
    setPicked([]);
    setResult(null);
    setError(null);
    setNotice(null);
    setSource('local');
    setName(defaultMergeName());
    onClose();
  }, [cancel, onClose, setPicked]);

  return {
    source,
    setSource,
    picks,
    totalBytes: totalPickBytes(picks),
    name,
    setName,
    busy,
    progress,
    evenPages,
    setEvenPages,
    error,
    notice,
    result,
    preview,
    refusal: mergeRefusal(picks),
    fail,
    toggle,
    addFiles,
    addFolderFiles,
    move,
    remove,
    clear,
    merge,
    cancel,
    download,
    previewResult,
    closePreview,
    close,
  };
}
