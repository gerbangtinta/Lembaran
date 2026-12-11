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
import type { CompressOptions, CompressOutcome } from '@lembaran/pdfkit';
import type { CompressChoice } from '@lembaran/pdfkit/ui';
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
import { startCompression, type CompressionClient } from './client';

export type CompressSource = 'local' | 'upload';

export interface CompressResult {
  inputName: string;
  name: string;
  before: number;
  after: number;
  bytes: Uint8Array;
  saved: { kind: 'local' | 'cloud'; name: string } | null;
  note: string;
}

export interface CompressApi {
  source: CompressSource;
  setSource(source: CompressSource): void;
  localFiles: ReturnType<typeof mergeCandidates>;
  uploads: MergePick[];
  busy: boolean;
  saving: boolean;
  error: string | null;
  notice: string | null;
  dialog: { name: string; bytes: Uint8Array } | null;
  result: CompressResult | null;
  addUploads(files: readonly File[]): void;
  addFolderFiles(files: readonly FolderFile[]): void;
  fail(message: string): void;
  choose(pick: MergePick | null): Promise<void>;
  compressWith(options: CompressOptions): Promise<CompressOutcome>;
  closeDialog(): void;
  save(choice: CompressChoice): Promise<void>;
  downloadResult(): Promise<void>;
  close(): void;
}

type SaveTarget =
  | { kind: 'local'; handle: FileSystemDirectoryHandle }
  | { kind: 'cloud'; driveId: string; parentId: string };

function messageOf(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

export function useCompress(folder: BoundFolderApi, onClose: () => void): CompressApi {
  const [source, setSource] = useState<CompressSource>('local');
  const [uploads, setUploads] = useState<MergePick[]>([]);
  const [chosen, setChosen] = useState<MergePick | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [result, setResult] = useState<CompressResult | null>(null);
  const client = useRef<CompressionClient | null>(null);

  const dispose = useCallback(() => {
    client.current?.dispose();
    client.current = null;
  }, []);

  useEffect(() => dispose, [dispose]);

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
        client.current = startCompression(bytes);
        setChosen(pick);
        setDialog({ name: pick.name, bytes });
      } catch (reason) {
        setError(messageOf(reason));
      } finally {
        setBusy(false);
      }
    },
    [dispose],
  );

  const compressWith = useCallback(async (options: CompressOptions): Promise<CompressOutcome> => {
    const running = client.current;
    if (!running) throw new Error('Choose a PDF first.');
    return running.run(options);
  }, []);

  const closeDialog = useCallback(() => {
    dispose();
    setDialog(null);
    setChosen(null);
    setError(null);
  }, [dispose]);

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
        const directory = await ensureChildDirectory(target.handle, 'compress', true);
        const names = await folderEntryNames(directory);
        const finalName = freePdfName(names, wanted);
        await writeFolderFile(directory, finalName, bytes);
        return { kind: 'local', name: finalName };
      }

      const output = await ensureChildFolder(
        target.driveId,
        target.parentId.length > 0 ? target.parentId : null,
        'compress',
      );
      const wantedName = safePdfName(wanted);
      const uploaded = await uploadCloudFile(target.driveId, output.id, wantedName, bytes);
      let finalName = wantedName;
      try {
        finalName = (await statCloudItem(target.driveId, uploaded.itemId)).name;
      } catch {
        // the upload succeeded; the name we asked for is the best answer left
      }
      return { kind: 'cloud', name: finalName };
    },
    [],
  );

  const save = useCallback(
    async (choice: CompressChoice) => {
      if (!chosen || !dialog) return;
      const before = dialog.bytes.byteLength;
      const wanted = safePdfName(chosen.name);
      setSaving(true);
      setError(null);
      setNotice(null);

      try {
        const target = await targetFor();
        let saved: CompressResult['saved'] = null;
        let note = choice.note;

        if (target) {
          try {
            saved = await writeToFolder(target, wanted, choice.bytes);
            void folder.refresh();
          } catch (reason) {
            note = `${note} The folder copy failed (${messageOf(reason)}), so this one is a download.`;
          }
        } else {
          note = `${note} ${
            folder.state === 'transient'
              ? 'This folder is a one-off pick and is not remembered, so this one is not saved; download it.'
              : folder.driveFolder && (folder.state === 'drive-signed-out' || folder.state === 'drive-expired')
                ? 'OneDrive is signed out, so this one is not saved; download it.'
                : folder.folder && folder.state === 'needs-permission'
                  ? 'The folder needs permission again, so this one is not saved; download it.'
                  : folder.state === 'ready' && folder.folder
                    ? 'Write access to the folder was not granted, so this one is not saved; download it.'
                    : 'No folder was bound, so this one is not saved; download it.'
          }`;
        }

        setResult({
          inputName: chosen.name,
          name: saved?.name ?? wanted,
          before,
          after: choice.bytes.byteLength,
          bytes: choice.bytes,
          saved,
          note,
        });
        setNotice(
          saved
            ? `Saved to ${saved.kind === 'cloud' ? 'OneDrive · ' : ''}compress/${saved.name}.`
            : 'Compressed. Download it to keep it.',
        );
        dispose();
        setDialog(null);
        setChosen(null);
      } catch (reason) {
        setError(messageOf(reason));
      } finally {
        setSaving(false);
      }
    },
    [chosen, dialog, dispose, folder, targetFor, writeToFolder],
  );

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
    setDialog(null);
    setChosen(null);
    setResult(null);
    setError(null);
    setNotice(null);
    setUploads([]);
    onClose();
  }, [dispose, onClose]);

  return {
    source,
    setSource,
    localFiles: mergeCandidates(folder.files).filter(
      (file) => !file.path.toLowerCase().startsWith('compress/'),
    ),
    uploads,
    busy,
    saving,
    error,
    notice,
    dialog,
    result,
    addUploads,
    addFolderFiles,
    fail,
    choose,
    compressWith,
    closeDialog,
    save,
    downloadResult,
    close,
  };
}
