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
import { NEUTRAL_SCAN, clampScanOptions, randomScanSetup, type ScanOptions } from '@lembaran/pdfkit/scan';
import type { BoundFolderApi } from '../folder';
import {
  addPicks,
  folderFilePick,
  freePdfName,
  mergeCandidates,
  picksFromFiles,
  readPick,
  safePdfName,
  type MergePick,
} from '../merge';
import { startScanner, type ScanClient } from './client';

export type ScanSource = 'local' | 'upload';

export interface ScanResult {
  inputName: string;
  name: string;
  before: number;
  after: number;
  pages: number;
  bytes: Uint8Array;
  saved: { kind: 'local' | 'cloud'; name: string } | null;
  note: string;
}

export interface ScanApi {
  source: ScanSource;
  setSource(source: ScanSource): void;
  localFiles: ReturnType<typeof mergeCandidates>;
  uploads: MergePick[];
  busy: boolean;
  generating: boolean;
  error: string | null;
  notice: string | null;
  chosen: MergePick | null;
  options: ScanOptions;
  preview: { url: string; width: number; height: number } | null;
  previewBusy: boolean;
  progress: { page: number; total: number } | null;
  result: ScanResult | null;
  addUploads(files: readonly File[]): void;
  addFolderFiles(files: readonly FolderFile[]): void;
  fail(message: string): void;
  choose(pick: MergePick | null): Promise<void>;
  setOptions(patch: Partial<ScanOptions>): void;
  randomize(): void;
  reset(): void;
  generate(): Promise<void>;
  downloadResult(): Promise<void>;
  close(): void;
}

type SaveTarget =
  | { kind: 'local'; handle: FileSystemDirectoryHandle }
  | { kind: 'cloud'; driveId: string; parentId: string };

function messageOf(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

/** `report (scanned).pdf` from `report.pdf`; anything else keeps its .pdf ending. */
function scannedName(name: string): string {
  const safe = safePdfName(name);
  return safe.toLowerCase().endsWith('.pdf') ? `${safe.slice(0, -4)} (scanned).pdf` : `${safe} (scanned).pdf`;
}

export function useScan(folder: BoundFolderApi, onClose: () => void): ScanApi {
  const [source, setSource] = useState<ScanSource>('local');
  const [uploads, setUploads] = useState<MergePick[]>([]);
  const [chosen, setChosen] = useState<MergePick | null>(null);
  const [busy, setBusy] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [result, setResult] = useState<ScanResult | null>(null);
  // the panel opens flat and undistorted — Randomize re-rolls it, and every slider stays yours
  const [options, setOptionsState] = useState<ScanOptions>(() => ({ ...NEUTRAL_SCAN }));
  const [preview, setPreview] = useState<{ url: string; width: number; height: number } | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [progress, setProgress] = useState<{ page: number; total: number } | null>(null);
  const client = useRef<ScanClient | null>(null);
  const previewTimer = useRef<number | null>(null);
  const previewSeq = useRef(0);

  const dispose = useCallback(() => {
    client.current?.dispose();
    client.current = null;
  }, []);

  useEffect(() => dispose, [dispose]);

  // revoke the preview object URL when it is replaced or the panel closes
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );

  const fail = useCallback((message: string) => {
    setError(message);
    setNotice(null);
  }, []);

  const addUploads = useCallback((files: readonly File[]) => {
    const { picks, rejected } = picksFromFiles(files);
    setUploads((current) => addPicks(current, picks).picks);
    if (rejected.length > 0) {
      setNotice(`Not a PDF: ${rejected.slice(0, 3).join(', ')}${rejected.length > 3 ? '…' : ''}.`);
    }
  }, []);

  const addFolderFiles = useCallback((files: readonly FolderFile[]) => {
    setUploads((current) => addPicks(current, files.map(folderFilePick)).picks);
  }, []);

  const refreshPreview = useCallback((next: ScanOptions) => {
    const running = client.current;
    if (!running) return;
    previewSeq.current += 1;
    const request = previewSeq.current;
    setPreviewBusy(true);
    running
      .preview(next)
      .then((page) => {
        // a newer slider move superseded this one
        if (request !== previewSeq.current) return;
        setPreview((current) => {
          if (current) URL.revokeObjectURL(current.url);
          const blob = new Blob([page.jpeg as BlobPart], { type: 'image/jpeg' });
          return { url: URL.createObjectURL(blob), width: page.width, height: page.height };
        });
      })
      .catch((reason) => {
        if (request !== previewSeq.current) return;
        fail(messageOf(reason));
      })
      .finally(() => {
        if (request === previewSeq.current) setPreviewBusy(false);
      });
  }, [fail]);

  const setOptions = useCallback(
    (patch: Partial<ScanOptions>) => {
      setOptionsState((current) => {
        const next = clampScanOptions(patch, current);
        if (client.current) {
          if (previewTimer.current !== null) window.clearTimeout(previewTimer.current);
          previewTimer.current = window.setTimeout(() => refreshPreview(next), 250);
        }
        return next;
      });
    },
    [refreshPreview],
  );

  const choose = useCallback(
    async (pick: MergePick | null) => {
      if (!pick) return;
      setBusy(true);
      setError(null);
      setNotice(null);
      setResult(null);
      try {
        const bytes = await readPick(pick);
        dispose();
        client.current = startScanner(bytes);
        setChosen(pick);
        // the sliders keep whatever the user last chose; only the picture changes
        refreshPreview(options);
      } catch (reason) {
        setError(messageOf(reason));
      } finally {
        setBusy(false);
      }
    },
    [dispose, options, refreshPreview],
  );

  const randomize = useCallback(() => {
    const next = randomScanSetup();
    setOptionsState(next);
    if (client.current) {
      if (previewTimer.current !== null) window.clearTimeout(previewTimer.current);
      refreshPreview(next);
    }
  }, [refreshPreview]);

  const reset = useCallback(() => {
    setOptionsState({ ...NEUTRAL_SCAN });
    if (client.current) {
      if (previewTimer.current !== null) window.clearTimeout(previewTimer.current);
      refreshPreview({ ...NEUTRAL_SCAN });
    }
  }, [refreshPreview]);

  const targetFor = useCallback(async (): Promise<SaveTarget | null> => {
    if (folder.state === 'ready' && folder.folder) {
      let permission: PermissionState = 'denied';
      try {
        permission = await ensureFolderPermission(folder.folder.handle, 'readwrite');
      } catch {
        // a refused query is the same answer as a refusal
      }
      return permission === 'granted' ? { kind: 'local', handle: folder.folder.handle } : null;
    }
    if (folder.state === 'ready' && folder.driveFolder) {
      return {
        kind: 'cloud',
        driveId: folder.driveFolder.driveId,
        parentId: folder.driveFolder.itemId,
      };
    }
    return null;
  }, [folder.driveFolder, folder.folder, folder.state]);

  const writeToFolder = useCallback(
    async (target: SaveTarget, wanted: string, bytes: Uint8Array): Promise<{ kind: 'local' | 'cloud'; name: string }> => {
      if (target.kind === 'local') {
        const directory = await ensureChildDirectory(target.handle, 'scanned', true);
        const names = await folderEntryNames(directory);
        const finalName = freePdfName(names, wanted);
        await writeFolderFile(directory, finalName, bytes);
        return { kind: 'local', name: finalName };
      }

      const output = await ensureChildFolder(
        target.driveId,
        target.parentId.length > 0 ? target.parentId : null,
        'scanned',
      );
      const uploaded = await uploadCloudFile(target.driveId, output.id, wanted, bytes);
      let finalName = wanted;
      try {
        finalName = (await statCloudItem(target.driveId, uploaded.itemId)).name;
      } catch {
        // the upload succeeded; the name we asked for is the best answer left
      }
      return { kind: 'cloud', name: finalName };
    },
    [],
  );

  const generate = useCallback(async () => {
    const running = client.current;
    if (!running || !chosen) return;
    setGenerating(true);
    setError(null);
    setNotice(null);
    setProgress(null);
    try {
      // every generate re-shoots the scan: a fresh seed re-rolls the per-page tilt and warp
      const shot: ScanOptions = { ...options, seed: Date.now() % 0xffffffff };
      const outcome = await running.run(shot, (page, total) => setProgress({ page, total }));

      const target = await targetFor();
      let saved: ScanResult['saved'] = null;
      const wanted = scannedName(chosen.name);
      let note = `${outcome.pages} page${outcome.pages === 1 ? '' : 's'} re-shot as a scan.`;

      if (target) {
        try {
          saved = await writeToFolder(target, wanted, outcome.bytes);
          void folder.refresh();
        } catch (reason) {
          note = `${note} The folder copy failed (${messageOf(reason)}), so this one is a download.`;
        }
      } else {
        note = `${note} No folder could be written, so download it to keep it.`;
      }

      setResult({
        inputName: chosen.name,
        name: saved?.name ?? wanted,
        before: outcome.before,
        after: outcome.after,
        pages: outcome.pages,
        bytes: outcome.bytes,
        saved,
        note,
      });
      setNotice(
        saved
          ? `Saved to ${saved.kind === 'cloud' ? 'OneDrive · ' : ''}scanned/${saved.name}.`
          : 'Scanned. Download it to keep it.',
      );
    } catch (reason) {
      setError(messageOf(reason));
    } finally {
      setGenerating(false);
      setProgress(null);
    }
  }, [chosen, folder, options, targetFor, writeToFolder]);

  const downloadResult = useCallback(async () => {
    if (!result) return;
    setError(null);
    try {
      const saved = await saveBytesAs(result.bytes, result.name, 'application/pdf');
      if (saved) setNotice(`Downloaded ${result.name}.`);
    } catch (reason) {
      setError(messageOf(reason));
    }
  }, [result]);

  const close = useCallback(() => {
    dispose();
    setChosen(null);
    setResult(null);
    setError(null);
    setNotice(null);
    setProgress(null);
    setUploads([]);
    if (previewTimer.current !== null) window.clearTimeout(previewTimer.current);
    onClose();
  }, [dispose, onClose]);

  return {
    source,
    setSource,
    localFiles: mergeCandidates(folder.files).filter(
      (file) => !file.path.toLowerCase().startsWith('scanned/'),
    ),
    uploads,
    busy,
    generating,
    error,
    notice,
    chosen,
    options,
    preview,
    previewBusy,
    progress,
    result,
    addUploads,
    addFolderFiles,
    fail,
    choose,
    setOptions,
    randomize,
    reset,
    generate,
    downloadResult,
    close,
  };
}
