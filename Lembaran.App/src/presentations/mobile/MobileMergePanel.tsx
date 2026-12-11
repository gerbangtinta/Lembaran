import { useEffect, useMemo, useState } from 'react';
import {
  hasDirectoryPicker,
  pickFilesFallback,
  pickReadableFolder,
  type FolderFile,
} from '@lembaran/framework';
import { READERS } from '../../feature/choose';
import type { BoundFolderApi } from '../../feature/folder';
import {
  bytesOf,
  directoryOf,
  mergeCandidates,
  useMerge,
} from '../../feature/merge';
import { Loading } from '../component/Loading';
import { MergePreview } from '../component/MergePreview';

interface Props {
  folder: BoundFolderApi;
  onClose(): void;
}

/** The phone's own merge surface: one column, thumb-sized rows, no desktop panel reused. */
export function MobileMergePanel({ folder, onClose }: Props) {
  const merge = useMerge(folder, onClose);
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && merge.preview === null) merge.close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [merge.close, merge.preview]);

  const candidates = useMemo(() => {
    const all = mergeCandidates(folder.files);
    const wanted = query.trim().toLowerCase();
    return wanted.length === 0 ? all : all.filter((file) => file.path.toLowerCase().includes(wanted));
  }, [folder.files, query]);

  const selected = new Set(
    merge.picks.filter((pick) => pick.source === 'folder').map((pick) => pick.file.path),
  );

  const chooseFiles = async () => {
    setAdding(true);
    try {
      const files = await pickFilesFallback(['pdf'], ['application/pdf']);
      if (files.length > 0) merge.addFiles(files);
    } catch (reason) {
      merge.fail(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setAdding(false);
    }
  };

  const chooseFolder = async () => {
    setAdding(true);
    try {
      merge.addFolderFiles(await pickReadableFolder(['pdf']));
    } catch (reason) {
      merge.fail(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setAdding(false);
    }
  };

  const readerReady = READERS.some((entry) => entry.id === 'pdf' && entry.available);
  const bound = folder.state === 'ready' || folder.state === 'transient';

  return (
    <div
      className="hub-overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) merge.close();
      }}
      onDragOver={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (event.dataTransfer.files.length === 0) return;
        merge.setSource('upload');
        merge.addFiles([...event.dataTransfer.files]);
      }}
    >
      <div
        className="hub-overlay-panel hub-merge-phone-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Merge PDF"
      >
        <div className="hub-merge-phone">
      <header className="hub-merge-phone-head">
        <div>
          <h3>Merge PDF</h3>
          <span className="hub-merge-folder">
            {folder.folder?.name ??
              folder.driveFolder?.name ??
              (folder.state === 'transient' ? 'One-off folder' : 'No folder bound')}
          </span>
        </div>
        <button type="button" className="lb-ghost" onClick={merge.close}>
          Close
        </button>
      </header>

      <div className="hub-merge-tabs" role="tablist" aria-label="Where the PDFs come from">
        <button
          type="button"
          role="tab"
          aria-selected={merge.source === 'local'}
          className={merge.source === 'local' ? 'hub-mode is-on' : 'hub-mode'}
          onClick={() => merge.setSource('local')}
        >
          Local
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={merge.source === 'upload'}
          className={merge.source === 'upload' ? 'hub-mode is-on' : 'hub-mode'}
          onClick={() => merge.setSource('upload')}
        >
          Upload
        </button>
      </div>

      {(merge.error ?? merge.notice) !== null && (
        <p
          className={`hub-note hub-merge-message${merge.error ? ' hub-note-danger' : ''}`}
          role={merge.error ? 'alert' : 'status'}
        >
          {merge.error ?? merge.notice}
        </p>
      )}

      {merge.source === 'local' ? (
        bound ? (
          <section className="hub-merge-phone-source" aria-label="PDFs in the bound folder">
            {folder.state === 'transient' && <span className="hub-flag">not remembered</span>}
            <input
              className="lb-field"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Filter this folder"
              aria-label="Filter this folder by name"
            />
            <div className="hub-merge-select-all">
              <span className="hub-note hub-note-tight">
                {candidates.length} PDF{candidates.length === 1 ? '' : 's'}
              </span>
              {candidates.length > 0 && (
                <button
                  type="button"
                  className="lb-ghost"
                  onClick={() => {
                    const all = candidates.every((file) => selected.has(file.path));
                    candidates.forEach((file) => {
                      if (all ? selected.has(file.path) : !selected.has(file.path)) merge.toggle(file);
                    });
                  }}
                  disabled={merge.busy}
                >
                  {candidates.every((file) => selected.has(file.path)) ? 'Clear' : 'Select all'}
                </button>
              )}
            </div>
            {candidates.length === 0 ? (
              <p className="hub-note">No PDFs in this folder.</p>
            ) : (
              <ul className="hub-merge-list">
                {candidates.map((file) => (
                  <PhoneFileRow
                    key={file.path}
                    file={file}
                    checked={selected.has(file.path)}
                    disabled={merge.busy}
                    onToggle={() => merge.toggle(file)}
                  />
                ))}
              </ul>
            )}
          </section>
        ) : (
          <PhoneFolderInvite folder={folder} onUpload={() => merge.setSource('upload')} />
        )
      ) : (
        <section className="hub-merge-phone-source" aria-label="Upload PDFs">
          <div className="hub-merge-drop">
            <p>Drop PDFs here</p>
            <span>or</span>
            <div className="hub-invite-actions">
              <button
                type="button"
                className="lb-primary"
                onClick={() => void chooseFiles()}
                disabled={adding || merge.busy}
              >
                Choose files
              </button>
              {hasDirectoryPicker() && (
                <button
                  type="button"
                  className="lb-ghost"
                  onClick={() => void chooseFolder()}
                  disabled={adding || merge.busy}
                >
                  Choose folder
                </button>
              )}
            </div>
            <p className="hub-note hub-note-tight">Nothing is uploaded.</p>
          </div>
          {adding && <Loading title="Reading the selection" />}
        </section>
      )}

      <section className="hub-merge-phone-order" aria-label="Chosen PDFs, in merge order">
        <header className="hub-merge-order-head">
          <span>
            {merge.picks.length} chosen
            {merge.picks.length > 0 ? ` · ${bytesOf(merge.totalBytes)}` : ''}
          </span>
          {merge.picks.length > 0 && (
            <button type="button" className="lb-ghost" onClick={merge.clear} disabled={merge.busy}>
              Clear
            </button>
          )}
        </header>
        {merge.picks.length === 0 ? (
          <p className="hub-note">Tick PDFs above, or upload them.</p>
        ) : (
          <ol className="hub-merge-picked">
            {merge.picks.map((pick, index) => (
              <li key={pick.key} className="hub-merge-picked-row">
                <span className="hub-merge-order-number">{index + 1}</span>
                <span className="hub-merge-row-text">
                  <span className="hub-merge-row-name" title={pick.path}>
                    {pick.name}
                  </span>
                  <span className="hub-row-meta">
                    {pick.source === 'upload' ? 'upload' : directoryOf(pick.path, pick.name) || 'folder'}
                    {' · '}
                    {bytesOf(pick.size)}
                  </span>
                </span>
                <span className="hub-merge-move">
                  <button
                    type="button"
                    className="hub-icon-btn"
                    onClick={() => merge.move(pick.key, -1)}
                    disabled={index === 0 || merge.busy}
                    aria-label={`Move ${pick.name} up`}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="hub-icon-btn"
                    onClick={() => merge.move(pick.key, 1)}
                    disabled={index === merge.picks.length - 1 || merge.busy}
                    aria-label={`Move ${pick.name} down`}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="hub-icon-btn"
                    onClick={() => merge.remove(pick.key)}
                    disabled={merge.busy}
                    aria-label={`Remove ${pick.name}`}
                  >
                    ×
                  </button>
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>

      {merge.result && (
        <div className="hub-merge-result" role="status">
          <div className="hub-merge-result-text">
            <strong>{merge.result.name}</strong>
            <span className="hub-row-meta">
              {merge.result.pages} pages
              {merge.result.padded ? ' (1 blank added)' : ''} ·{' '}
              {bytesOf(merge.result.bytes.byteLength)}
              {merge.result.saved
                ? ` · saved to ${
                    merge.result.saved.kind === 'cloud' ? 'OneDrive · ' : ''
                  }${merge.result.saved.folder}/${merge.result.saved.name}`
                : ''}
            </span>
            {merge.result.note !== null && (
              <span className="hub-note hub-note-tight">{merge.result.note}</span>
            )}
          </div>
          <div className="hub-merge-result-actions">
            <button
              type="button"
              className="lb-primary"
              onClick={merge.previewResult}
              disabled={!readerReady}
            >
              Preview
            </button>
            <button type="button" className="lb-ghost" onClick={() => void merge.download()}>
              Download
            </button>
            <button type="button" className="lb-ghost" onClick={merge.close}>
              Close
            </button>
          </div>
        </div>
      )}

      <footer className="hub-merge-phone-foot">
        <label className="hub-merge-even">
          <input
            type="checkbox"
            checked={merge.evenPages}
            onChange={(event) => merge.setEvenPages(event.target.checked)}
            disabled={merge.busy}
          />
          <span className="hub-merge-even-text">
            <span>Even page count</span>
            <span className="hub-row-meta">
              Adds a blank page when the result is odd — for double-sided printing.
            </span>
          </span>
        </label>
        <label className="hub-merge-name">
          <span className="lb-label">Name</span>
          <input
            className="lb-field"
            value={merge.name}
            onChange={(event) => merge.setName(event.target.value)}
            disabled={merge.busy}
            aria-label="Merged PDF name"
          />
        </label>
        {merge.busy ? (
          <button type="button" className="lb-ghost" onClick={merge.cancel}>
            Cancel{merge.progress ? ` · ${merge.progress.done}/${merge.progress.total}` : ''}
          </button>
        ) : (
          <button
            type="button"
            className="lb-primary"
            onClick={() => void merge.merge()}
            disabled={merge.refusal !== null}
          >
            Merge
          </button>
        )}
      </footer>

      {merge.preview && (
        <MergePreview
          name={merge.preview.name}
          bytes={merge.preview.bytes}
          onClose={merge.closePreview}
        />
      )}
        </div>
      </div>
    </div>
  );
}

function PhoneFileRow({
  file,
  checked,
  disabled,
  onToggle,
}: {
  file: FolderFile;
  checked: boolean;
  disabled: boolean;
  onToggle(): void;
}) {
  return (
    <li>
      <label className={`hub-merge-row${checked ? ' is-picked' : ''}`}>
        <input type="checkbox" checked={checked} onChange={onToggle} disabled={disabled} />
        <span className="hub-merge-row-text">
          <span className="hub-merge-row-name">{file.name}</span>
          <span className="hub-row-meta">
            {directoryOf(file.path, file.name)}
            {directoryOf(file.path, file.name).length > 0 ? ' · ' : ''}
            {bytesOf(file.size)}
          </span>
        </span>
      </label>
    </li>
  );
}

function PhoneFolderInvite({ folder, onUpload }: { folder: BoundFolderApi; onUpload(): void }) {
  if (folder.state === 'needs-permission') {
    return (
      <div className="hub-merge-invite">
        <h4>Reconnect the folder</h4>
        <p>The browser needs one click to read this folder again.</p>
        <button type="button" className="lb-primary" onClick={() => void folder.reconnect()}>
          Reconnect
        </button>
      </div>
    );
  }

  if (folder.state === 'drive-signed-out' || folder.state === 'drive-expired') {
    return (
      <div className="hub-merge-invite">
        <h4>Sign in to OneDrive</h4>
        <p>Sign in to list the bound drive folder again.</p>
        <button type="button" className="lb-primary" onClick={() => void folder.signIn()}>
          Sign in
        </button>
      </div>
    );
  }

  if (folder.state === 'loading' || folder.state === 'drive-signing-in') {
    return <Loading title={folder.state === 'loading' ? 'Reading the folder' : 'Signing in to OneDrive'} />;
  }

  if (folder.state === 'drive-browsing') {
    return <p className="hub-note">Finish choosing a folder in the Folder section, then come back.</p>;
  }

  return (
    <div className="hub-merge-invite">
      <h4>Bind a folder</h4>
      <p>
        Tick PDFs from a folder on this device or OneDrive, and keep merged results in its{' '}
        <code>merge</code> folder. Upload still works without binding.
      </p>
      <div className="hub-invite-actions">
        <button type="button" className="lb-primary" onClick={() => void folder.bind()}>
          {folder.canBind ? 'This device' : 'Upload a folder'}
        </button>
        <button type="button" className="lb-ghost" onClick={onUpload}>
          Upload PDFs instead
        </button>
      </div>
    </div>
  );
}
