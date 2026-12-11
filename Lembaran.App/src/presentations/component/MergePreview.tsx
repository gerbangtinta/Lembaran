import { useEffect, useState } from 'react';
import { putPreview, removeSource } from '@lembaran/framework';
import { frameUrl } from '../../feature/embed';
import { READERS } from '../../feature/choose';
import { Loading } from './Loading';

interface Props {
  name: string;
  bytes: Uint8Array;
  onClose(): void;
}

/**
 * The merged document, looked at through the PDF reader in an iframe. The bytes are copied to a
 * temporary OPFS path because that is the only channel the reader reads; the copy is removed when
 * this window closes, so a preview never becomes a second library.
 */
export function MergePreview({ name, bytes, onClose }: Props) {
  const [path, setPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let created: string | null = null;
    setPath(null);
    setError(null);

    void putPreview(bytes)
      .then((next) => {
        created = next;
        if (cancelled) void removeSource(next);
        else setPath(next);
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setError(reason instanceof Error ? reason.message : String(reason));
        }
      });

    return () => {
      cancelled = true;
      if (created) void removeSource(created);
      created = null;
    };
  }, [bytes]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const reader = READERS.find((entry) => entry.id === 'pdf' && entry.available) ?? null;
  const url = path && reader ? frameUrl({ reader, path, name }) : null;

  return (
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
        className="hub-overlay-panel hub-preview-panel"
        role="dialog"
        aria-modal="true"
        aria-label={`Preview of ${name}`}
      >
        <header className="hub-overlay-head">
          <div>
            <h2 className="lb-label">Preview</h2>
            <span className="hub-overlay-title">{name}</span>
          </div>
          <button type="button" className="lb-ghost" onClick={onClose}>
            Close
          </button>
        </header>
        <div className="hub-overlay-body hub-preview-body">
          {error !== null ? (
            <p className="hub-note" role="alert">
              The preview could not be opened: {error}. Download the PDF instead.
            </p>
          ) : !reader ? (
            <p className="hub-note">The PDF reader is not built in this copy, so preview is unavailable.</p>
          ) : url === null ? (
            <Loading title="Preparing the preview" hint="Copying the merged PDF into private browser storage." />
          ) : (
            <iframe className="hub-preview-frame" src={url} title={`Preview of ${name}`} />
          )}
        </div>
      </div>
    </div>
  );
}
