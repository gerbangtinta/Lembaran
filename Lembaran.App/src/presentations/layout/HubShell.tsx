import { lazy, Suspense, useMemo, useState } from 'react';
import { ThemeToggle, useAppScale } from '@lembaran/ui';
import type { HubShellProps } from '../props';
import { ReaderCard } from '../component/ReaderCard';
import { ClearRecents } from '../component/ClearRecents';
import { CompressCard } from '../component/CompressCard';
import { InstallButton } from '../component/InstallButton';
import { MergeCard } from '../component/MergeCard';
import { ScanCard } from '../component/ScanCard';
import { UpdateBar } from '../component/UpdateBar';
import { recentSource, SOURCE_LABEL } from '../sources';
import { FolderLibrary } from './FolderLibrary';

// The merge tool and its history are their own chunks: the hub's first load stays a launcher.
const MergePanel = lazy(() =>
  import('../component/MergePanel').then((module) => ({ default: module.MergePanel })),
);
const MergeHistory = lazy(() =>
  import('../component/MergeHistory').then((module) => ({ default: module.MergeHistory })),
);
const CompressPanel = lazy(() =>
  import('../component/CompressPanel').then((module) => ({ default: module.CompressPanel })),
);
const ScanPanel = lazy(() =>
  import('../component/ScanPanel').then((module) => ({ default: module.ScanPanel })),
);

/** The hub on a wide screen: one bar to act from, then folder, readers and recents in that order. */
export function HubShell({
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
  const [query, setQuery] = useState('');
  const [mergeOpen, setMergeOpen] = useState(false);
  const [compressOpen, setCompressOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const wanted = query.trim().toLowerCase();
  const appScale = useAppScale();
  const historyEnabled =
    folder.state === 'ready' && (folder.folder !== null || folder.driveFolder !== null);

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

  return (
    <div className="hub-shell">
      <header className="hub-bar">
        <div className="hub-brand">
          <img className="hub-mark" src="/icons/icon-128.png" alt="" aria-hidden="true" />
          <span className="hub-word">Lembaran</span>
          <span className="lb-chip">{__APP_VERSION__}</span>
        </div>

        <label className="hub-search">
          <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <circle cx="11" cy="11" r="6.5" />
            <path d="m16 16 4 4" />
          </svg>
          <input
            className="lb-field"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search readers and files"
            aria-label="Search readers and files"
          />
        </label>

        <div className="hub-bar-actions">
          <InstallButton />
          {/* the scale is desk chrome: a phone has no Ctrl + scroll, and its bar carries none */}
          <button
            type="button"
            className="hub-scale"
            onClick={() => appScale.reset()}
            title={`App scale ${Math.round(appScale.scale * 100)}% — Ctrl + scroll to change, click to reset`}
            aria-label={`App scale ${Math.round(appScale.scale * 100)} percent. Click to reset to 100 percent`}
          >
            {Math.round(appScale.scale * 100)}%
          </button>
          <ThemeToggle />
        </div>
      </header>

      <UpdateBar />

      <main className="hub-main">
        <div className="hub-main-inner">
          <div className="hub-intro">
            <h1>Read anything. Keep it local.</h1>
            <p>
              PDF, Word, PowerPoint, Excel and CSV, opened in this browser. The file is copied into a
              private store on this device and never uploaded.
            </p>
            <div className="hub-intro-actions">
              <button type="button" className="lb-primary" onClick={onOpenAny} disabled={busyId === 'any'}>
                {busyId === 'any' ? 'Opening…' : 'Open a file'}
              </button>
              <button type="button" className="lb-ghost" onClick={onNewDocument}>
                New document
              </button>
            </div>
          </div>

          {error !== null && (
            <div className="hub-error" role="alert">
              <span>{error}</span>
              <button type="button" className="lb-ghost" onClick={onDismissError} aria-label="Dismiss">
                ✕
              </button>
            </div>
          )}

          <section className="hub-section" aria-label="Bound folder">
            <header className="hub-section-head">
              <h2 className="lb-label">Folder</h2>
              {folder.error !== null && <span className="hub-flag">{folder.error}</span>}
            </header>
            <FolderLibrary folder={folder} query={query} onOpen={onOpenFolderFile} />
          </section>

          <section className="hub-section" aria-label="Readers">
            <header className="hub-section-head">
              <h2 className="lb-label">Readers</h2>
              <span className="hub-count">{readers.length}</span>
            </header>
            {readers.length === 0 ? (
              <p className="hub-note">No reader matches “{query}”.</p>
            ) : (
              <div className="hub-grid">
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

          <section className="hub-section" aria-label="Tools">
            <header className="hub-section-head">
              <h2 className="lb-label">Tools</h2>
              <span className="hub-count">3</span>
            </header>
            <div className="hub-grid">
              <MergeCard
                onOpen={() => setMergeOpen(true)}
                onHistory={() => setHistoryOpen(true)}
                historyEnabled={historyEnabled}
              />
              <CompressCard onOpen={() => setCompressOpen(true)} />
              <ScanCard onOpen={() => setScanOpen(true)} />
            </div>
          </section>

          <section className="hub-section" aria-label="Recently opened">
            <header className="hub-section-head">
              <h2 className="lb-label">Recent</h2>
              <span className="hub-count">{recents.length}</span>
              {recents.length > 0 && <ClearRecents onClear={onClearRecents} />}
            </header>
            {recents.length === 0 ? (
              <p className="hub-note">Nothing opened yet. Drop a file anywhere on this window.</p>
            ) : (
              <ul className="hub-recents">
                {recents.map((recent) => (
                  <li key={recent.id} className="hub-recent-row">
                    <button type="button" className="hub-recent" onClick={() => onOpenRecent(recent)}>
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
        </div>
      </main>

      {mergeOpen && (
        <Suspense fallback={null}>
          <MergePanel folder={folder} onClose={() => setMergeOpen(false)} />
        </Suspense>
      )}

      {compressOpen && (
        <Suspense fallback={null}>
          <CompressPanel folder={folder} onClose={() => setCompressOpen(false)} />
        </Suspense>
      )}

      {scanOpen && (
        <Suspense fallback={null}>
          <ScanPanel folder={folder} onClose={() => setScanOpen(false)} />
        </Suspense>
      )}

      {historyOpen && (
        <Suspense fallback={null}>
          <MergeHistory folder={folder} onClose={() => setHistoryOpen(false)} />
        </Suspense>
      )}

      <footer className="hub-foot">
        <span>Nothing is uploaded. A reader writes only the file you ask it to save.</span>
        <span className="lb-chip">GPL-3.0-only</span>
      </footer>
    </div>
  );
}
