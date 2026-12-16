import { lazy, Suspense, useMemo, useState } from 'react';
import { ThemeToggle } from '@lembaran/ui';
import type { HubShellProps } from '../props';
import { ReaderCard } from '../component/ReaderCard';
import { SearchIcon } from '../component/icons';
import { ClearRecents } from '../component/ClearRecents';
import { CompressCard } from '../component/CompressCard';
import { InstallButton } from '../component/InstallButton';
import { MergeCard } from '../component/MergeCard';
import { ScanCard } from '../component/ScanCard';
import { UpdateBar } from '../component/UpdateBar';
import { recentSource, SOURCE_LABEL } from '../sources';
import { MobileFolderList } from './MobileFolderList';
import './hub-phone.css';

const MobileMergePanel = lazy(() =>
  import('./MobileMergePanel').then((module) => ({ default: module.MobileMergePanel })),
);
const MergeHistory = lazy(() =>
  import('../component/MergeHistory').then((module) => ({ default: module.MergeHistory })),
);
const MobileCompressPanel = lazy(() =>
  import('./MobileCompressPanel').then((module) => ({ default: module.MobileCompressPanel })),
);
const MobileScanPanel = lazy(() =>
  import('./MobileScanPanel').then((module) => ({ default: module.MobileScanPanel })),
);

type Tab = 'readers' | 'folder' | 'tools' | 'recent';

/** A phone gets one column and one section at a time: tabs instead of a long scroll. */
export function HubMobileShell({
  entries,
  recents,
  busyId,
  error,
  folder,
  onLaunch,
  onOpenRecent,
  onRemoveRecent,
  onClearRecents,
  onOpenFolderFile,
  onOpenAny,
  onNewDocument,
  onDismissError,
}: HubShellProps) {
  const [tab, setTab] = useState<Tab>('readers');
  const [query, setQuery] = useState('');
  const [mergeOpen, setMergeOpen] = useState(false);
  const [compressOpen, setCompressOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const wanted = query.trim().toLowerCase();
  const historyEnabled =
    folder.state === 'ready' && (folder.folder !== null || folder.driveFolder !== null);

  // the same search the desk has: it filters readers and the bound folder's files
  const readers = useMemo(
    () =>
      wanted.length === 0
        ? entries
        : entries.filter((entry) =>
            [entry.name, entry.blurb, ...entry.extensions].some((field) =>
              field.toLowerCase().includes(wanted),
            ),
          ),
    [entries, wanted],
  );

  const folderCount = folder.files.length;

  return (
    <div className="hub-shell hub-shell-phone">
      <header className="hub-bar">
        <div className="hub-brand">
          <img className="hub-mark" src="/icons/icon-128.png" alt="" aria-hidden="true" />
          <span className="hub-word">Lembaran</span>
          <span className="lb-chip hub-version">{__APP_VERSION__}</span>
        </div>

        <label className="hub-search-phone">
          <SearchIcon />
          <input
            className="lb-field"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search"
            aria-label="Search readers and files"
          />
        </label>

        <div className="hub-bar-actions">
          <InstallButton />
          <ThemeToggle />
        </div>
      </header>

      <UpdateBar />

      <div className="hub-tabs" role="tablist" aria-label="Sections">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'readers'}
          className={tab === 'readers' ? 'hub-tab is-on' : 'hub-tab'}
          onClick={() => setTab('readers')}
        >
          Readers
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'folder'}
          className={tab === 'folder' ? 'hub-tab is-on' : 'hub-tab'}
          onClick={() => setTab('folder')}
        >
          Folder{folderCount > 0 ? ` · ${folderCount}` : ''}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'tools'}
          className={tab === 'tools' ? 'hub-tab is-on' : 'hub-tab'}
          onClick={() => setTab('tools')}
        >
          Tools
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'recent'}
          className={tab === 'recent' ? 'hub-tab is-on' : 'hub-tab'}
          onClick={() => setTab('recent')}
        >
          Recent
        </button>
      </div>

      {error !== null && (
        <div className="hub-error" role="alert">
          <span>{error}</span>
          <button type="button" className="lb-ghost" onClick={onDismissError} aria-label="Dismiss">
            ✕
          </button>
        </div>
      )}

      <main className="hub-main">
        {tab === 'readers' && (
          <section aria-label="Readers">
            <div className="hub-intro-actions">
              <button type="button" className="lb-primary" onClick={onOpenAny} disabled={busyId === 'any'}>
                {busyId === 'any' ? 'Opening…' : 'Open a file'}
              </button>
              <button type="button" className="lb-ghost" onClick={onNewDocument}>
                New document
              </button>
            </div>
            {readers.length === 0 ? (
              <p className="hub-note">No reader matches “{query}”.</p>
            ) : (
              <div className="hub-list">
                {readers.map((entry) => (
                  <ReaderCard
                    key={entry.id}
                    entry={entry}
                    busy={busyId === entry.id}
                    onLaunch={onLaunch}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        {tab === 'folder' && (
          <section aria-label="Bound folder" className="hub-pane">
            {folder.error !== null && (
              <p className="hub-flag" role="alert">
                {folder.error}
              </p>
            )}
            <MobileFolderList folder={folder} query={query} onOpen={onOpenFolderFile} />
          </section>
        )}

        {tab === 'tools' && (
          <section aria-label="Tools" className="hub-tools-pane">
            <div className="hub-list">
              <MergeCard
                onOpen={() => setMergeOpen(true)}
                onHistory={() => setHistoryOpen(true)}
                historyEnabled={historyEnabled}
              />
              <CompressCard onOpen={() => setCompressOpen(true)} />
              <ScanCard onOpen={() => setScanOpen(true)} />
            </div>
          </section>
        )}

        {tab === 'recent' && (
          <section aria-label="Recently opened">
            {recents.length > 0 && (
              <div className="hub-pane-head">
                <span className="hub-count">{recents.length}</span>
                <ClearRecents onClear={onClearRecents} />
              </div>
            )}
            {recents.length === 0 ? (
              <p className="hub-note">Nothing opened yet. Open a file to see it here.</p>
            ) : (
              <ul className="hub-recents">
                {recents.map((recent) => (
                  <li key={recent.id} className="hub-recent-row">
                    <button
                      type="button"
                      className="hub-recent"
                      onClick={() => onOpenRecent(recent)}
                    >
                      <span className="hub-recent-name">{recent.name}</span>
                      <span className="hub-recent-when">
                        {SOURCE_LABEL[recentSource(recent)]} ·{' '}
                        {new Date(recent.openedAt).toLocaleDateString(undefined, {
                          month: 'short',
                          day: 'numeric',
                        })}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="hub-recent-x"
                      onClick={() => onRemoveRecent(recent.id)}
                      aria-label={`Remove ${recent.name} from recent`}
                      title="Remove from recent"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </main>

      {mergeOpen && (
        <Suspense fallback={null}>
          <MobileMergePanel folder={folder} onClose={() => setMergeOpen(false)} />
        </Suspense>
      )}

      {compressOpen && (
        <Suspense fallback={null}>
          <MobileCompressPanel folder={folder} onClose={() => setCompressOpen(false)} />
        </Suspense>
      )}

      {scanOpen && (
        <Suspense fallback={null}>
          <MobileScanPanel folder={folder} onClose={() => setScanOpen(false)} />
        </Suspense>
      )}

      {historyOpen && (
        <Suspense fallback={null}>
          <MergeHistory folder={folder} onClose={() => setHistoryOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}
