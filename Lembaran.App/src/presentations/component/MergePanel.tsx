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
  MERGE_WARN_BYTES,
  mergeCandidates,
  useMerge,
  type MergeApi,
} from '../../feature/merge';
import { Loading } from './Loading';
import { MergePreview } from './MergePreview';

interface Props {
  folder: BoundFolderApi;
  onClose(): void;
}

function ReaderPicker({ folder, merge }: { folder: BoundFolderApi; merge: MergeApi }) {
  const { state } = folder;

  if (
    state === 'loading' ||
    state === 'drive-signing-in' ||
    (state === 'drive-browsing' && folder.driveView === null)
  ) {
    return state === 'loading' ? (
      <Loading title="Reading the folder" />
    ) : state === 'drive-browsing' ? (
      <Loading title="Opening your drives" />
    ) : (
      <Loading title="Signing in to OneDrive" onCancel={() => folder.cancelSignIn()} />
    );
  }

  if (state === 'drive-signed-out' || state === 'drive-expired') {
    return (
      <div className="hub-merge-invite">
        <h4>{state === 'drive-expired' ? 'Sign in to OneDrive again' : 'Connect OneDrive'}</h4>
        <p>
          {folder.driveFolder
            ? `“${folder.driveFolder.name}” is still bound. Signing in restores its PDFs.`
            : 'Sign in to list a drive folder and merge what is inside it.'}
        </p>
        <div className="hub-invite-actions">
          <button type="button" className="lb-primary" onClick={() => void folder.signIn()}>
            Sign in
          </button>
          {folder.driveFolder && (
            <button type="button" className="lb-ghost" onClick={() => void folder.release()}>
              Forget the drive
            </button>
          )}
        </div>
      </div>
    );
  }

  if (state === 'needs-permission') {
    return (
      <div className="hub-merge-invite">
        <h4>Reconnect the folder</h4>
        <p>The browser needs one click to read this folder again. Its files were never moved.</p>
        <div className="hub-invite-actions">
          <button type="button" className="lb-primary" onClick={() => void folder.reconnect()}>
            Reconnect
          </button>
        </div>
      </div>
    );
  }

  if (state === 'empty' || (state === 'transient' && folder.files.length === 0)) {
    return (
      <div className="hub-merge-invite">
        <h4>Bind a folder</h4>
        <p>
          Tick PDFs from a folder on this device or inside OneDrive, and keep the merged results in
          its <code>merge</code> folder. You can also upload files without binding anything.
        </p>
        <div className="hub-invite-actions">
          <button type="button" className="lb-primary" onClick={() => void folder.bind()}>
            {folder.canBind ? 'This device' : 'Upload a folder'}
          </button>
          <button type="button" className="lb-ghost" onClick={() => merge.setSource('upload')}>
            Upload PDFs instead
          </button>
        </div>
      </div>
    );
  }

  if (state === 'drive-browsing') {
    return <p className="hub-note">Finish choosing a folder in the Folder section, then come back.</p>;
  }

  return <LocalPdfList folder={folder} merge={merge} />;
}

function LocalPdfList({ folder, merge }: { folder: BoundFolderApi; merge: MergeApi }) {
  const [query, setQuery] = useState('');
  const wanted = query.trim().toLowerCase();
  const candidates = useMemo(() => {
    const all = mergeCandidates(folder.files);
    if (wanted.length === 0) return all;
    return all.filter((file) => file.path.toLowerCase().includes(wanted));
  }, [folder.files, wanted]);

  return (
    <>
      <div className="hub-merge-source-head">
        <span className="hub-merge-source-name">
          {folder.driveFolder ? 'OneDrive' : 'Local'}
          <span className="hub-merge-source-folder">
            {folder.folder?.name ??
              folder.driveFolder?.name ??
              (folder.state === 'transient' ? 'one-off pick' : '')}
          </span>
        </span>
        {folder.state === 'transient' && <span className="hub-flag">not remembered</span>}
      </div>
      <input
        className="lb-field hub-merge-search"
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Filter this folder"
        aria-label="Filter this folder by name"
      />
      <p className="hub-note hub-note-tight">
        {candidates.length === 0
          ? folder.files.length === 0
            ? 'This folder holds nothing a reader can open.'
            : 'No PDF matches that filter.'
          : `${candidates.length} PDF${candidates.length === 1 ? '' : 's'} · tick the ones to merge`}
      </p>
      <PdfChecklist files={candidates} merge={merge} />
    </>
  );
}

function PdfChecklist({ files, merge }: { files: readonly FolderFile[]; merge: MergeApi }) {
  const selected = new Set(
    merge.picks.filter((pick) => pick.source === 'folder').map((pick) => pick.file.path),
  );
  const allSelected = files.length > 0 && files.every((file) => selected.has(file.path));

  return (
    <>
      <div className="hub-merge-select-all">
        <button
          type="button"
          className="lb-ghost"
          onClick={() => {
            if (allSelected) {
              files.forEach((file) => {
                if (selected.has(file.path)) merge.toggle(file);
              });
            } else {
              files.forEach((file) => {
                if (!selected.has(file.path)) merge.toggle(file);
              });
            }
          }}
          disabled={merge.busy || files.length === 0}
        >
          {allSelected ? 'Clear these' : 'Select all'}
        </button>
      </div>
      <ul className="hub-merge-list" aria-label="PDFs in the bound folder">
        {files.map((file) => {
          const checked = selected.has(file.path);
          return (
            <li key={file.path}>
              <label className={`hub-merge-row${checked ? ' is-picked' : ''}`}>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => merge.toggle(file)}
                  disabled={merge.busy}
                />
                <span className="hub-merge-row-text">
                  <span className="hub-merge-row-name" title={file.path}>
                    {file.name}
                  </span>
                  <span className="hub-row-meta">
                    {directoryOf(file.path, file.name)}
                    {directoryOf(file.path, file.name).length > 0 ? ' · ' : ''}
                    {bytesOf(file.size)}
                  </span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function MergePanel({ folder, onClose }: Props) {
  const merge = useMerge(folder, onClose);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // the preview is its own window; Escape closes that one first
      if (event.key === 'Escape' && merge.preview === null) merge.close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [merge.close, merge.preview]);

  const readerReady = READERS.some((entry) => entry.id === 'pdf' && entry.available);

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
        className="hub-overlay-panel hub-merge-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Merge PDF"
      >
        <div className="hub-merge-panel">
      <header className="hub-merge-head">
        <div className="hub-merge-title">
          <h3>Merge PDF</h3>
          <span className="hub-merge-folder">
            {folder.folder?.name ??
              folder.driveFolder?.name ??
              (folder.state === 'transient' ? 'One-off folder' : 'No folder bound')}
          </span>
        </div>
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
        <button type="button" className="lb-ghost" onClick={merge.close}>
          Close
        </button>
      </header>

      {(merge.error ?? merge.notice) !== null && (
        <p
          className={`hub-note hub-merge-message${merge.error ? ' hub-note-danger' : ''}`}
          role={merge.error ? 'alert' : 'status'}
        >
          {merge.error ?? merge.notice}
        </p>
      )}

      <div className="hub-merge-body">
        <section className="hub-merge-source" aria-label="Files to choose from">
          {merge.source === 'local' ? (
            <ReaderPicker folder={folder} merge={merge} />
          ) : (
            <>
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
                  <button
                    type="button"
                    className="lb-ghost"
                    onClick={() => void chooseFolder()}
                    disabled={adding || merge.busy}
                    title={
                      hasDirectoryPicker()
                        ? 'Pick a folder once; it is not bound'
                        : 'Your browser has no native folder picker; the file picker opens instead'
                    }
                  >
                    Choose folder
                  </button>
                </div>
                <p className="hub-note hub-note-tight">
                  Nothing is uploaded. A picked folder is read once and not remembered.
                </p>
              </div>
              {adding && <Loading title="Reading the selection" />}
            </>
          )}
        </section>

        <section className="hub-merge-order" aria-label="Chosen PDFs, in merge order">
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
            <p className="hub-note">
              {merge.source === 'local'
                ? 'Tick PDFs on the left, or drop files here.'
                : 'Choose or drop PDFs, then put them in order.'}
            </p>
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
                      {pick.source === 'upload'
                        ? 'upload'
                        : directoryOf(pick.path, pick.name) || 'folder'}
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
                      title="Move up"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="hub-icon-btn"
                      onClick={() => merge.move(pick.key, 1)}
                      disabled={index === merge.picks.length - 1 || merge.busy}
                      aria-label={`Move ${pick.name} down`}
                      title="Move down"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="hub-icon-btn"
                      onClick={() => merge.remove(pick.key)}
                      disabled={merge.busy}
                      aria-label={`Remove ${pick.name}`}
                      title="Remove"
                    >
                      ×
                    </button>
                  </span>
                </li>
              ))}
            </ol>
          )}

          {merge.totalBytes > MERGE_WARN_BYTES && (
            <p className="hub-note hub-note-tight">
              Large merge — the whole set is held in memory, so this may take a moment.
            </p>
          )}
        </section>
      </div>

      {merge.result && (
        <div className="hub-merge-result" role="status">
          <div className="hub-merge-result-text">
            <strong>{merge.result.name}</strong>
            <span className="hub-row-meta">
              {merge.result.pages} pages · {bytesOf(merge.result.bytes.byteLength)}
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
              title={readerReady ? 'Open the merged PDF in the PDF reader' : 'The PDF reader is not built'}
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

      <footer className="hub-merge-foot">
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
        <span className="hub-merge-count">
          {merge.picks.length} {merge.picks.length === 1 ? 'file' : 'files'}
          {merge.picks.length > 0 ? ` · ${bytesOf(merge.totalBytes)}` : ''}
        </span>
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
            title={merge.refusal ?? 'Merge the chosen PDFs'}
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
