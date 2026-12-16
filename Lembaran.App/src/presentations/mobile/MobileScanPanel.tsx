import { useMemo, useState } from 'react';
import { pickFilesFallback, pickReadableFolder, type FolderFile } from '@lembaran/framework';
import type { BoundFolderApi } from '../../feature/folder';
import { useScan } from '../../feature/scan';
import { bytesOf, directoryOf, folderFilePick } from '../../feature/merge';
import { Loading } from '../component/Loading';
import { ToolDialog } from '../component/ToolDialog';

interface Props {
  folder: BoundFolderApi;
  onClose(): void;
}

const SLIDERS: Array<{ key: 'shape' | 'color' | 'scale' | 'rotation'; label: string; hint: string }> = [
  { key: 'shape', label: 'Shape', hint: 'How much the paper bends and waves instead of lying flat' },
  { key: 'color', label: 'Color', hint: 'Original colours → washed photocopy; in black & white it is the grayscale wash' },
  { key: 'scale', label: 'Scale', hint: 'The raster the page is re-shot at — low is grainy and soft' },
  { key: 'rotation', label: 'Rotation', hint: 'How far each page may be tilted; every page gets its own angle' },
];

function scanModeToggle(scan: { options: { mono?: boolean }; setOptions(patch: Partial<{ mono: boolean }>): void }) {
  return (
    <div className="hub-scan-modes" role="radiogroup" aria-label="Output colour">
      <button
        type="button"
        role="radio"
        aria-checked={!scan.options.mono}
        className={!scan.options.mono ? 'hub-mode is-on' : 'hub-mode'}
        onClick={() => scan.setOptions({ mono: false })}
      >
        Color
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={Boolean(scan.options.mono)}
        className={scan.options.mono ? 'hub-mode is-on' : 'hub-mode'}
        onClick={() => scan.setOptions({ mono: true })}
      >
        Black &amp; white
      </button>
    </div>
  );
}

/** The phone's own Scanned-look panel: same store, thumb-sized controls, its own markup. */
export function MobileScanPanel({ folder, onClose }: Props) {
  const scan = useScan(folder, onClose);
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);

  const local = useMemo(() => {
    const wanted = query.trim().toLowerCase();
    return wanted.length === 0
      ? scan.localFiles
      : scan.localFiles.filter((file) => file.path.toLowerCase().includes(wanted));
  }, [scan.localFiles, query]);

  const chooseLocal = (file: FolderFile) => void scan.choose(folderFilePick(file));

  const chooseFiles = async () => {
    setAdding(true);
    try {
      const files = await pickFilesFallback(['pdf'], ['application/pdf']);
      if (files.length > 0) scan.addUploads(files);
    } catch (reason) {
      scan.fail(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setAdding(false);
    }
  };

  const chooseFolder = async () => {
    setAdding(true);
    try {
      scan.addFolderFiles(await pickReadableFolder(['pdf']));
    } catch (reason) {
      scan.fail(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setAdding(false);
    }
  };

  const hasFolder = folder.state === 'ready' || folder.state === 'transient';

  return (
    <ToolDialog
      title="Scanned look"
      subtitle={folder.folder?.name ?? folder.driveFolder?.name ?? 'No folder bound'}
      onClose={scan.close}
      onEscape={() => {
        if (!scan.chosen) scan.close();
      }}
      className="hub-tool-dialog-phone"
      header={
        !scan.chosen ? (
          <div className="hub-merge-tabs" role="tablist" aria-label="Where the PDF comes from">
            <button
              type="button"
              role="tab"
              aria-selected={scan.source === 'local'}
              className={scan.source === 'local' ? 'hub-mode is-on' : 'hub-mode'}
              onClick={() => scan.setSource('local')}
            >
              Local
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scan.source === 'upload'}
              className={scan.source === 'upload' ? 'hub-mode is-on' : 'hub-mode'}
              onClick={() => scan.setSource('upload')}
            >
              Upload
            </button>
          </div>
        ) : undefined
      }
      onFiles={(files) => {
        scan.setSource('upload');
        scan.addUploads(files);
      }}
    >
      {(scan.error ?? scan.notice) !== null && (
        <p
          className={`hub-note hub-merge-message${scan.error ? ' hub-note-danger' : ''}`}
          role={scan.error ? 'alert' : 'status'}
        >
          {scan.error ?? scan.notice}
        </p>
      )}

      {scan.busy && <Loading title="Reading the PDF" />}

      {!scan.chosen &&
        (scan.source === 'local' ? (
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
                <p className="hub-note">No PDF here. Choose one to scan.</p>
              ) : (
                <ul className="hub-merge-list">
                  {local.map((file) => (
                    <li key={file.path}>
                      <button
                        type="button"
                        className="hub-merge-row hub-merge-pick-row"
                        onClick={() => chooseLocal(file)}
                        disabled={scan.busy}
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
            <div className="hub-merge-invite">
              <h4>Choose a PDF</h4>
              <p>Bind a folder or upload one. The original is never changed.</p>
              <div className="hub-invite-actions">
                <button type="button" className="lb-primary" onClick={() => void folder.bind()}>
                  {folder.canBind ? 'This device' : 'Upload a folder'}
                </button>
                <button type="button" className="lb-ghost" onClick={() => scan.setSource('upload')}>
                  Upload a PDF
                </button>
              </div>
            </div>
          )
        ) : (
          <>
            <div className="hub-merge-drop">
              <p>Drop PDFs here</p>
              <span>or</span>
              <div className="hub-invite-actions">
                <button type="button" className="lb-primary" onClick={() => void chooseFiles()} disabled={adding || scan.busy}>
                  Choose files
                </button>
                <button type="button" className="lb-ghost" onClick={() => void chooseFolder()} disabled={adding || scan.busy}>
                  Choose folder
                </button>
              </div>
            </div>
            {adding && <Loading title="Reading the selection" />}
            <ul className="hub-merge-list">
              {scan.uploads.map((pick) => (
                <li key={pick.key}>
                  <button
                    type="button"
                    className="hub-merge-row hub-merge-pick-row"
                    onClick={() => void scan.choose(pick)}
                    disabled={scan.busy}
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
        ))}

      {scan.chosen && !scan.result && (
        <div className="hub-scan-editor" role="group" aria-label="Scanned look controls">
          <div className="hub-scan-preview">
            {scan.previewBusy && !scan.preview && <Loading title="Rendering page 1" />}
            {scan.preview && (
              <img src={scan.preview.url} alt="Page 1 with the current scanned look" />
            )}
            <span className="hub-scan-preview-note">
              {scan.chosen.name} — page 1 · {scan.previewBusy ? 'updating…' : 'live preview'}
            </span>
          </div>

          <div className="hub-scan-controls">
            {scanModeToggle(scan)}
            {SLIDERS.map((slider) => (
              <label key={slider.key} className="hub-scan-slider" title={slider.hint}>
                <span className="hub-scan-slider-name">
                  {slider.key === 'color' && scan.options.mono ? 'Wash' : slider.label}
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={scan.options[slider.key]}
                  aria-label={`${slider.label} — ${slider.hint}`}
                  onChange={(event) => scan.setOptions({ [slider.key]: Number(event.target.value) })}
                />
                <span className="hub-scan-slider-value">{Math.round(scan.options[slider.key])}</span>
              </label>
            ))}
            <div className="hub-scan-presets">
              <button type="button" className="lb-ghost" onClick={scan.randomize}>
                Randomize
              </button>
              <button type="button" className="lb-ghost" onClick={scan.reset}>
                Reset
              </button>
            </div>
          </div>

          <button
            type="button"
            className="lb-primary hub-scan-generate-btn"
            onClick={() => void scan.generate()}
            disabled={scan.generating}
          >
            {scan.generating
              ? scan.progress
                ? `Scanning page ${scan.progress.page} of ${scan.progress.total}…`
                : 'Scanning…'
              : 'Generate scanned PDF'}
          </button>
          <button type="button" className="lb-ghost" onClick={scan.close} disabled={scan.generating}>
            Choose another
          </button>
        </div>
      )}

      {scan.result && (
        <div className="hub-merge-result" role="status">
          <div className="hub-merge-result-text">
            <strong>{scan.result.name}</strong>
            <span className="hub-row-meta">
              {bytesOf(scan.result.before)} → {bytesOf(scan.result.after)} · {scan.result.pages} page
              {scan.result.pages === 1 ? '' : 's'}
            </span>
            {scan.result.note && <span className="hub-note hub-note-tight">{scan.result.note}</span>}
            <span className="hub-row-meta">
              {scan.result.saved
                ? `saved to ${scan.result.saved.kind === 'cloud' ? 'OneDrive · ' : ''}scanned/${scan.result.saved.name}`
                : 'not saved — download it'}
            </span>
          </div>
          <div className="hub-merge-result-actions">
            <button type="button" className="lb-primary" onClick={() => void scan.downloadResult()}>
              {scan.result.saved ? 'Download again' : 'Download'}
            </button>
            <button type="button" className="lb-ghost" onClick={scan.close}>
              Close
            </button>
          </div>
        </div>
      )}
    </ToolDialog>
  );
}
