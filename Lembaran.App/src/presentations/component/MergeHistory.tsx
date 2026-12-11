import { useEffect, useState } from 'react';
import { saveBytesAs } from '@lembaran/framework';
import type { BoundFolderApi } from '../../feature/folder';
import {
  bytesOf,
  readHistoryRow,
  useMergeHistory,
  type MergeHistoryRow,
} from '../../feature/merge';
import { Loading } from './Loading';
import { MergePreview } from './MergePreview';

interface Props {
  folder: BoundFolderApi;
  onClose(): void;
}

function when(time: number): string {
  if (time === 0) return '';
  return new Date(time).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * The merged PDFs kept in `merge/`: a small window of its own, opened from the Tools card.
 * Deleting here deletes the file in the folder — the confirmation says so plainly.
 */
export function MergeHistory({ folder, onClose }: Props) {
  const history = useMergeHistory(folder, true);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ name: string; bytes: Uint8Array } | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (preview) setPreview(null);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, preview]);

  const previewRow = async (row: MergeHistoryRow) => {
    setBusy(row.key);
    setError(null);
    try {
      setPreview({ name: row.name, bytes: await readHistoryRow(row) });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };

  const downloadRow = async (row: MergeHistoryRow) => {
    setBusy(row.key);
    setError(null);
    try {
      const bytes = await readHistoryRow(row);
      await saveBytesAs(bytes, row.name, 'application/pdf');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };

  const removeRow = async (row: MergeHistoryRow) => {
    await history.remove(row);
    setConfirming(null);
  };

  return (
    <>
      <div
        className="hub-overlay"
        role="presentation"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
        onDragOver={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
        onDrop={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        <div
          className="hub-overlay-panel hub-history-panel"
          role="dialog"
          aria-modal="true"
          aria-label="Merge history"
        >
          <header className="hub-overlay-head">
            <div>
              <h2 className="lb-label">Merge history</h2>
              <span className="hub-overlay-title">
                {folder.driveFolder ? 'OneDrive · ' : ''}
                {folder.folder?.name ?? folder.driveFolder?.name ?? 'merge'} · {history.rows.length}{' '}
                {history.rows.length === 1 ? 'file' : 'files'}
              </span>
            </div>
            <button type="button" className="lb-ghost" onClick={onClose}>
              Close
            </button>
          </header>

          <div className="hub-overlay-body">
            {(error ?? history.error) !== null && (
              <p className="hub-note hub-note-danger" role="alert">
                {error ?? history.error}
              </p>
            )}

            {history.loading ? (
              <Loading title="Reading the merge folder" />
            ) : history.rows.length === 0 ? (
              <p className="hub-note">
                No merged PDFs yet. Merge two or more PDFs while this folder is bound and the result
                is kept in <code>merge/</code>.
              </p>
            ) : (
              <ul className="hub-history-list">
                {history.rows.map((row) => (
                  <li className="hub-history-row" key={row.key}>
                    <span className="hub-history-text">
                      <span className="hub-history-name" title={row.name}>
                        {row.name}
                      </span>
                      <span className="hub-row-meta">
                        {bytesOf(row.size)}
                        {when(row.modifiedAt).length > 0 ? ` · ${when(row.modifiedAt)}` : ''}
                      </span>
                    </span>

                    <span className="hub-history-actions">
                      <button
                        type="button"
                        className="lb-ghost"
                        onClick={() => void previewRow(row)}
                        disabled={busy !== null || history.deleting !== null}
                      >
                        {busy === row.key ? 'Opening…' : 'Preview'}
                      </button>
                      <button
                        type="button"
                        className="lb-ghost"
                        onClick={() => void downloadRow(row)}
                        disabled={busy !== null || history.deleting !== null}
                      >
                        Download
                      </button>
                      {confirming === row.key ? (
                        <span
                          className="hub-confirm"
                          role="group"
                          aria-label={`Delete ${row.name}?`}
                        >
                          <span>Delete it?</span>
                          <button
                            type="button"
                            className="hub-confirm-yes"
                            onClick={() => void removeRow(row)}
                            disabled={history.deleting !== null}
                          >
                            {history.deleting === row.key ? 'Deleting…' : 'Delete'}
                          </button>
                          <button
                            type="button"
                            className="lb-ghost"
                            onClick={() => setConfirming(null)}
                          >
                            Cancel
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="hub-history-delete"
                          onClick={() => setConfirming(row.key)}
                          disabled={busy !== null || history.deleting !== null}
                          title="Delete this merged PDF from the folder"
                        >
                          Delete
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      {preview && (
        <MergePreview
          name={preview.name}
          bytes={preview.bytes}
          onClose={() => setPreview(null)}
        />
      )}
    </>
  );
}
