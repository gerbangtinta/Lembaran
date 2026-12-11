import type { CloudAccount, CloudDrive, CloudEntry } from './types';
import { CloudError } from './types';
import { cloudConfig } from './config';

/**
 * A drive that lives in memory, so the whole path — bind, list, open, save, conflict — can be walked without a
 * tenant. It is loaded only when the app primes `fake: true` (`?drive=fake` in development).
 */
export function fakeEnabled(): boolean {
  return cloudConfig().fake;
}

export const fakeAccount: CloudAccount = {
  id: 'fake-home-account',
  name: 'Test Account',
  username: 'test.account@example.com',
  tenantId: 'fake-tenant',
};

const drives: CloudDrive[] = [
  { id: 'fake-personal', name: 'OneDrive (sample)', kind: 'personal' },
  { id: 'fake-work', name: 'Contoso (sample)', kind: 'business' },
];

const folders: Record<string, CloudEntry[]> = {
  'fake-personal:': [
    { id: 'folder-reports', name: 'Reports', folder: true, size: 0, modifiedAt: 0, etag: '' },
    { id: 'file-hello', name: 'hello.pdf', folder: false, size: 1019, modifiedAt: Date.now(), etag: 'v1' },
    { id: 'file-notes', name: 'notes.txt', folder: false, size: 12, modifiedAt: Date.now(), etag: 'v1' },
  ],
  'fake-personal:folder-reports': [
    { id: 'file-report', name: 'quarterly.pdf', folder: false, size: 1019, modifiedAt: Date.now(), etag: 'v1' },
  ],
  'fake-work:': [
    { id: 'file-hello-work', name: 'hello.pdf', folder: false, size: 1019, modifiedAt: Date.now(), etag: 'v1' },
  ],
};

/** Which version each fake item is on, so a stale `If-Match` can be answered with a conflict. */
const versions = new Map<string, string>();
/** Bytes the fake has been given by a save, so a second read sees them. */
const written = new Map<string, Uint8Array>();

function versionOf(itemId: string): string {
  const known = versions.get(itemId);
  if (known) return known;
  versions.set(itemId, 'v1');
  return 'v1';
}

/** Test hook: move an item on as if someone else had saved it, so the next write conflicts. */
export function fakeBump(itemId: string): void {
  const next = `v${Number(versionOf(itemId).slice(1)) + 1}`;
  versions.set(itemId, next);
}

export function fakeDrives(): CloudDrive[] {
  return drives;
}

export function fakeChildren(driveId: string, itemId: string | null): CloudEntry[] {
  return folders[`${driveId}:${itemId ?? ''}`] ?? [];
}

function childrenOf(driveId: string, folderId: string | null): CloudEntry[] {
  const key = `${driveId}:${folderId ?? ''}`;
  const known = folders[key];
  if (known) return known;
  const created: CloudEntry[] = [];
  folders[key] = created;
  return created;
}

function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/** A name the folder does not already hold, the way `conflictBehavior=rename` would resolve it. */
function uniqueName(list: readonly CloudEntry[], wanted: string): string {
  const taken = new Set(list.map((entry) => entry.name.toLowerCase()));
  if (!taken.has(wanted.toLowerCase())) return wanted;
  const dot = wanted.lastIndexOf('.');
  const stem = dot > 0 ? wanted.slice(0, dot) : wanted;
  const extension = dot > 0 ? wanted.slice(dot) : '';
  for (let index = 2; ; index += 1) {
    const candidate = `${stem} (${index})${extension}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

export function fakeEnsureFolder(
  driveId: string,
  parentId: string | null,
  name: string,
): CloudEntry {
  const list = childrenOf(driveId, parentId);
  const known = list.find((entry) => entry.folder && entry.name.toLowerCase() === name.toLowerCase());
  if (known) return known;
  const created: CloudEntry = {
    id: newId('folder'),
    name,
    folder: true,
    size: 0,
    modifiedAt: Date.now(),
    etag: '',
  };
  list.push(created);
  return created;
}

export function fakeUpload(
  driveId: string,
  folderId: string,
  name: string,
  bytes: Uint8Array,
): { itemId: string; etag: string } {
  const list = childrenOf(driveId, folderId);
  const finalName = uniqueName(list, name);
  const id = newId('file');
  list.push({
    id,
    name: finalName,
    folder: false,
    size: bytes.byteLength,
    modifiedAt: Date.now(),
    etag: 'v1',
  });
  written.set(id, bytes);
  versions.set(id, 'v1');
  return { itemId: id, etag: 'v1' };
}

export function fakeDelete(itemId: string): void {
  for (const list of Object.values(folders)) {
    const index = list.findIndex((entry) => entry.id === itemId);
    if (index !== -1) list.splice(index, 1);
  }
  written.delete(itemId);
  versions.delete(itemId);
}

async function bytesOf(): Promise<Uint8Array> {
  const response = await fetch('/samples/hello.pdf');
  if (!response.ok) throw new CloudError('offline', 'The sample file could not be read.');
  return new Uint8Array(await response.arrayBuffer());
}

export async function fakeRead(driveId: string, itemId: string): Promise<{ bytes: Uint8Array; etag: string }> {
  void driveId;
  const stored = written.get(itemId);
  return { bytes: stored ?? (await bytesOf()), etag: versionOf(itemId) };
}

export function fakeStat(driveId: string, itemId: string): CloudEntry {
  const known = Object.entries(folders)
    .filter(([key]) => key.startsWith(`${driveId}:`))
    .flatMap(([, list]) => list)
    .find((entry) => entry.id === itemId);
  return { ...(known ?? { id: itemId, name: 'file', folder: false, size: 0, modifiedAt: 0 }), etag: versionOf(itemId) };
}

export function fakeWrite(itemId: string, bytes: Uint8Array, etag: string): { etag: string; size: number } {
  if (etag !== versionOf(itemId)) {
    throw new CloudError('conflict', 'The copy in OneDrive is not the one this window opened.');
  }
  written.set(itemId, bytes);
  fakeBump(itemId);
  return { etag: versionOf(itemId), size: bytes.byteLength };
}

/** A global for the browser checks, so a conflict can be staged without a second account. */
if (typeof window !== 'undefined' && fakeEnabled()) {
  (window as unknown as { __fakeDrive?: unknown }).__fakeDrive = { bump: fakeBump, versions };
}
