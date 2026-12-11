import { useMemo, useState } from 'react';
import { pickFilesFallback, pickReadableFolder, type FolderFile } from '@lembaran/framework';
import { CompressDialog } from '@lembaran/pdfkit/ui';
import type { BoundFolderApi } from '../../feature/folder';
import { useCompress } from '../../feature/compress';
import { bytesOf, directoryOf, folderFilePick } from '../../feature/merge';
import { Loading } from '../component/Loading';
import { ToolDialog } from '../component/ToolDialog';

interface Props {
  folder: BoundFolderApi;
  onClose(): void;
}

function percent(before: number, after: number): number {
  return before > 0 ? Math.max(0, Math.round((1 - after / before) * 100)) : 0;
}

/** The phone's own picker; the compression dialog is the shared reader one. */
export function MobileCompressPanel({ folder, onClose }: Props) {
  const compress = useCompress(folder, onClose);
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);

  const bound = folder.state === 'ready' && (folder.folder !== null || folder.driveFolder !== null);
  const local = useMemo(() => {
    const wanted = query.trim().toLowerCase();
    return wanted.length === 0
      ? compress.localFiles
      : compress.localFiles.filter((file) => file.path.toLowerCase().includes(wanted));
  }, [compress.localFiles, query]);

  const chooseLocal = (file: FolderFile) => void compress.choose(folderFilePick(file));

  const chooseFiles = async () => {
    setAdding(true);
    try {
      const files = await pickFilesFallback(['pdf'], ['application/pdf']);
      if (files.length > 0) compress.addUploads(files);
    } catch (reason) {
      compress.fail(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setAdding(false);
    }
  };

  const chooseFolder = async () => {
    setAdding(true);
    try {
      compress.addFolderFiles(await pickReadableFolder(['pdf']));
    } catch (reason) {
      compress.fail(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setAdding(false);
    }
  };

  const hasFolder = folder.state === 'ready' || folder.state === 'transient';

  return (
    <>
      <ToolDialog
        title="Compress PDF"
        subtitle={folder.folder?.name ?? folder.driveFolder?.name ?? 'No folder bound'}
        onClose={compress.close}
        onEscape={() => {
          if (!compress.dialog) compress.close();
        }}
        className="hub-tool-dialog-phone"
        header={
          <div className="hub-merge-tabs" role="tablist" aria-label="Where the PDF comes from">
            <button
              type="button"
              role="tab"
              aria-selected={compress.source === 'local'}
              className={compress.source === 'local' ? 'hub-mode is-on' : 'hub-mode'}
              onClick={() => compress.setSource('local')}
            >
              Local
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={compress.source === 'upload'}
              className={compress.source === 'upload' ? 'hub-mode is-on' : 'hub-mode'}
              onClick={() => compress.setSource('upload')}
            >
              Upload
            </button>
          </div>
        }
        onFiles={(files) => {
          compress.setSource('upload');
          compress.addUploads(files);
        }}
      >
        {(compress.error ?? compress.notice) !== null && (
          <p
            className={`hub-note hub-merge-message${compress.error ? ' hub-note-danger' : ''}`}
            role={compress.error ? 'alert' : 'status'}
          >
            {compress.error ?? compress.notice}
          </p>
        )}

        {compress.busy && <Loading title="Reading the PDF" />}

        {compress.source === 'local' ? (
          hasFolder ? (
            <>
              <input
                className="lb-field"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Filter this folder"
                aria-label="Filter this folder by name"
              />
              {local.length === 0 ? (
                <p className="hub-note">No PDF here. Choose one to compress.</p>
              ) : (
                <ul className="hub-merge-list">
                  {local.map((file) => (
                    <li key={file.path}>
                      <button
                        type="button"
                        className="hub-merge-row hub-merge-pick-row"
                        onClick={() => chooseLocal(file)}
                        disabled={compress.busy}
                      >
                        <span className="hub-merge-row-text">
                          <span className="hub-merge-row-name">{file.name}</span>
                          <span className="hub-row-meta">
                            {directoryOf(file.path, file.name)}
                            {directoryOf(file.path, file.name).length > 0 ? ' · ' : ''}
                            {bytesOf(file.size)}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <CompressPhoneInvite folder={folder} onUpload={() => compress.setSource('upload')} />
          )
        ) : (
          <>
            <div className="hub-merge-drop">
              <p>Drop PDFs here</p>
              <span>or</span>
              <div className="hub-invite-actions">
                <button type="button" className="lb-primary" onClick={() => void chooseFiles()} disabled={adding || compress.busy}>
                  Choose files
                </button>
                <button type="button" className="lb-ghost" onClick={() => void chooseFolder()} disabled={adding || compress.busy}>
                  Choose folder
                </button>
              </div>
            </div>
            {adding && <Loading title="Reading the selection" />}
            <ul className="hub-merge-list">
              {compress.uploads.map((pick) => (
                <li key={pick.key}>
                  <button
                    type="button"
                    className="hub-merge-row hub-merge-pick-row"
                    onClick={() => void compress.choose(pick)}
                    disabled={compress.busy}
                  >
                    <span className="hub-merge-row-text">
                      <span className="hub-merge-row-name">{pick.name}</span>
                      <span className="hub-row-meta">{bytesOf(pick.size)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}

        {compress.result && (
          <div className="hub-merge-result" role="status">
            <div className="hub-merge-result-text">
              <strong>{compress.result.name}</strong>
              <span className="hub-row-meta">
                {bytesOf(compress.result.before)} → {bytesOf(compress.result.after)} ·{' '}
                {percent(compress.result.before, compress.result.after)}% smaller
              </span>
              {compress.result.note && (
                <span className="hub-note hub-note-tight">{compress.result.note}</span>
              )}
              <span className="hub-row-meta">
                {compress.result.saved
                  ? `saved to ${compress.result.saved.kind === 'cloud' ? 'OneDrive · ' : ''}compress/${compress.result.saved.name}`
                  : 'not saved — download it'}
              </span>
            </div>
            <div className="hub-merge-result-actions">
              <button type="button" className="lb-primary" onClick={() => void compress.downloadResult()}>
                {compress.result.saved ? 'Download again' : 'Download'}
              </button>
              <button type="button" className="lb-ghost" onClick={compress.close}>
                Close
              </button>
            </div>
          </div>
        )}
      </ToolDialog>

      {compress.dialog && (
        <CompressDialog
          name={compress.dialog.name}
          baked={compress.dialog.bytes}
          canOverwrite={false}
          busy={compress.saving}
          error={compress.error}
          onClose={compress.closeDialog}
          onSave={(choice) => void compress.save(choice)}
          copyNote={
            bound
              ? 'The compressed copy goes into compress/ when the folder can be written; otherwise it is downloaded. The original is untouched.'
              : 'The compressed copy is downloaded; the original is untouched.'
          }
          contextLabel="original file"
          compressWith={compress.compressWith}
        />
      )}
    </>
  );
}

function CompressPhoneInvite({ folder, onUpload }: { folder: BoundFolderApi; onUpload(): void }) {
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
      <h4>Choose a PDF</h4>
      <p>Pick one from a bound folder, or upload it from this device.</p>
      <div className="hub-invite-actions">
        <button type="button" className="lb-primary" onClick={() => void folder.bind()}>
          {folder.canBind ? 'This device' : 'Upload a folder'}
        </button>
        <button type="button" className="lb-ghost" onClick={onUpload}>
          Upload a PDF
        </button>
      </div>
    </div>
  );
}
