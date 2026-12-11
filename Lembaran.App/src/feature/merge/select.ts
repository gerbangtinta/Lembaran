import {
  extensionOf,
  readCloudFile,
  readFolderFile,
  type FolderFile,
} from '@lembaran/framework';

/** How many PDFs one merge accepts, and how much paper it will hold in memory. */
export const MERGE_MAX_FILES = 50;
export const MERGE_MAX_BYTES = 250 * 1024 * 1024;
export const MERGE_WARN_BYTES = 100 * 1024 * 1024;

export type MergePick =
  | {
      key: string;
      source: 'folder';
      name: string;
      /** path inside the bound folder, for the second line of the row */
      path: string;
      size: number;
      file: FolderFile;
    }
  | {
      key: string;
      source: 'upload';
      name: string;
      path: string;
      size: number;
      file: File;
    };

/** `merge/2026/report.pdf` is an output, not an input. */
export function isMergeOutputPath(path: string): boolean {
  return path.toLowerCase().startsWith('merge/');
}

/** The bound folder's PDFs that may be merged; outputs in `merge/` are left out. */
export function mergeCandidates(files: readonly FolderFile[]): FolderFile[] {
  return files.filter(
    (file) => file.extension.toLowerCase() === 'pdf' && !isMergeOutputPath(file.path),
  );
}

export function folderFilePick(file: FolderFile): MergePick {
  return {
    key: `folder:${file.path}`,
    source: 'folder',
    name: file.name,
    path: file.path,
    size: file.size,
    file,
  };
}

export function uploadPick(file: File, index = 0): MergePick {
  const relative = file.webkitRelativePath || file.name;
  return {
    key: `upload:${relative}:${file.size}:${file.lastModified}:${index}`,
    source: 'upload',
    name: file.name,
    path: relative,
    size: file.size,
    file,
  };
}

export function isPdfFile(file: File): boolean {
  return extensionOf(file.name) === 'pdf' || file.type === 'application/pdf';
}

/** Uploaded files as picks, plus the names that were not PDFs. */
export function picksFromFiles(
  files: readonly File[],
): { picks: MergePick[]; rejected: string[] } {
  const picks: MergePick[] = [];
  const rejected: string[] = [];
  files.forEach((file, index) => {
    if (isPdfFile(file)) picks.push(uploadPick(file, index));
    else rejected.push(file.name);
  });
  return { picks, rejected };
}

/** Adds only what is new and still PDFs; the first occurrence of a path wins. */
export function addPicks(
  current: readonly MergePick[],
  incoming: readonly MergePick[],
): { picks: MergePick[]; added: number } {
  const next = [...current];
  const keys = new Set(next.map((pick) => pick.key));
  let added = 0;
  for (const pick of incoming) {
    if (keys.has(pick.key)) continue;
    keys.add(pick.key);
    next.push(pick);
    added += 1;
  }
  return { picks: next, added };
}

export function toggleFolderPick(picks: readonly MergePick[], file: FolderFile): MergePick[] {
  const key = `folder:${file.path}`;
  return picks.some((pick) => pick.key === key)
    ? picks.filter((pick) => pick.key !== key)
    : [...picks, folderFilePick(file)];
}

export function removePick(picks: readonly MergePick[], key: string): MergePick[] {
  return picks.filter((pick) => pick.key !== key);
}

/** Moves a row by ±1, bounded; the order is the merge order. */
export function movePick(picks: readonly MergePick[], key: string, delta: -1 | 1): MergePick[] {
  const index = picks.findIndex((pick) => pick.key === key);
  if (index === -1) return [...picks];
  const target = index + delta;
  if (target < 0 || target >= picks.length) return [...picks];
  const next = [...picks];
  const [row] = next.splice(index, 1);
  if (row) next.splice(target, 0, row);
  return next;
}

export function totalPickBytes(picks: readonly MergePick[]): number {
  return picks.reduce((sum, pick) => sum + pick.size, 0);
}

/** A sentence when the merge cannot start, or null when it can. */
export function mergeRefusal(picks: readonly MergePick[]): string | null {
  if (picks.length < 2) return 'Choose at least two PDFs.';
  if (picks.length > MERGE_MAX_FILES) return `Choose at most ${MERGE_MAX_FILES} PDFs at a time.`;
  if (totalPickBytes(picks) > MERGE_MAX_BYTES) {
    return 'That is more than 250 MB of PDFs. Merge a smaller set.';
  }
  return null;
}

export function bytesOf(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

/** The directory part of a folder row's path; '' at the top level. */
export function directoryOf(path: string, name: string): string {
  if (!path.endsWith(name)) return path;
  const cut = path.length - name.length;
  return cut > 0 ? path.slice(0, cut).replace(/\/$/, '') : '';
}

/** Bytes for one chosen row. The bytes are read at merge time, never held in the list. */
export async function readPick(pick: MergePick): Promise<Uint8Array> {
  if (pick.source === 'upload') return new Uint8Array(await pick.file.arrayBuffer());
  if (pick.file.cloud) {
    const read = await readCloudFile(pick.file.cloud.driveId, pick.file.cloud.itemId);
    return read.bytes;
  }
  return readFolderFile(pick.file);
}
