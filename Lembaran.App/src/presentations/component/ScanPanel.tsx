import { useMemo, useState } from 'react';
import { pickFilesFallback, pickReadableFolder, type FolderFile } from '@lembaran/framework';
import type { BoundFolderApi } from '../../feature/folder';
import { useScan } from '../../feature/scan';
import { bytesOf, directoryOf, folderFilePick } from '../../feature/merge';
import { Loading } from './Loading';
import { ToolDialog } from './ToolDialog';

interface Props {
  folder: BoundFolderApi;
  onClose(): void;
}

function bytesOfValue(before: number, after: number): string {
  return `${bytesOf(before)} → ${bytesOf(after)}`;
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

/** The Scanned-look panel: pick a PDF, tune the re-shot look with live preview, generate. */
export function ScanPanel({ folder, onClose }: Props) {
  const scan = useScan(folder, onClose);
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);

  const local = useMemo(() => {
    const wanted = query.trim().toLowerCase();
    return wanted.length === 0
      ? scan.localFiles
      : scan.localFiles.filter((file) => file.path.toLowerCase().includes(wanted));
  }, [scan.localFiles, query]);

  const chooseFolderFile = (file: FolderFile) => void scan.choose(folderFilePick(file));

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

  const localSource =
    folder.state === 'ready' || folder.state === 'transient' ? (
      <>
        <div className="hub-merge-source-head">
          <span className="hub-merge-source-name">
            {folder.driveFolder ? 'OneDrive' : 'Local'}
            <span className="hub-merge-source-folder">
              {folder.folder?.name ?? folder.driveFolder?.name ?? (folder.state === 'transient' ? 'one-off pick' : '')}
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
          {local.length === 0
            ? 'No PDF here. Choose one to scan.'
            : `${local.length} PDF${local.length === 1 ? '' : 's'} — click one to re-shoot it.`}
        </p>
        <ul className="hub-merge-list" aria-label="PDFs to scan">
          {local.map((file) => (
            <li key={file.path}>
              <button type="button" className="hub-merge-row hub-merge-pick-row" onClick={() => chooseFolderFile(file)} disabled={scan.busy}>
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
              </button>
            </li>
          ))}
        </ul>
      </>
    ) : (
      <div className="hub-merge-invite">
        <h4>Choose a PDF</h4>
        <p>Pick one from a bound folder, or upload it from this device. The original is never changed.</p>
        <div className="hub-invite-actions">
          <button type="button" className="lb-primary" onClick={() => void folder.bind()}>
            {folder.canBind ? 'This device' : 'Upload a folder'}
          </button>
          <button type="button" className="lb-ghost" onClick={() => scan.setSource('upload')}>
            Upload a PDF
          </button>
        </div>
      </div>
    );

  const uploadSource = (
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
        <p className="hub-note hub-note-tight">Nothing is uploaded. Click a file below to scan it.</p>
      </div>
      {adding && <Loading title="Reading the selection" />}
      {scan.uploads.length > 0 && (
        <ul className="hub-merge-list" aria-label="Uploaded PDFs">
          {scan.uploads.map((pick) => (
            <li key={pick.key}>
              <button
                type="button"
                className="hub-merge-row hub-merge-pick-row"
                onClick={() => void scan.choose(pick)}
                disabled={scan.busy}
              >
                <span className="hub-merge-row-text">
                  <span className="hub-merge-row-name" title={pick.path}>
                    {pick.name}
                  </span>
                  <span className="hub-row-meta">{bytesOf(pick.size)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );

  return (
    <ToolDialog
      title="Scanned look"
      subtitle={folder.folder?.name ?? folder.driveFolder?.name ?? 'No folder bound'}
      onClose={scan.close}
      onEscape={() => {
        if (!scan.chosen) scan.close();
      }}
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

      {!scan.chosen && <div className="hub-merge-source">{scan.source === 'local' ? localSource : uploadSource}</div>}

      {scan.chosen && !scan.result && (
        <div className="hub-scan-editor" role="group" aria-label="Scanned look controls">
          <div className="hub-scan-preview">
            {scan.previewBusy && !scan.preview && <Loading title="Rendering page 1" />}
            {scan.preview && (
              <img src={scan.preview.url} width={scan.preview.width} height={scan.preview.height} alt="Page 1 with the current scanned look" />
            )}
            <span className="hub-scan-preview-note">
              {scan.chosen.name} — page 1 ·{' '}
              {scan.previewBusy ? 'updating…' : `${scan.preview?.width ?? 0} px raster`}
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
              <button type="button" className="lb-ghost" onClick={scan.randomize} title="Re-roll every slider inside believable scanner ranges">
                Randomize
              </button>
              <button type="button" className="lb-ghost" onClick={scan.reset} title="Back to the neutral default scan">
                Reset
              </button>
            </div>
          </div>

          <div className="hub-scan-generate">
            <button
              type="button"
              className="lb-primary"
              onClick={() => void scan.generate()}
              disabled={scan.generating}
            >
              {scan.generating
                ? scan.progress
                  ? `Scanning page ${scan.progress.page} of ${scan.progress.total}…`
                  : 'Scanning…'
                : 'Generate scanned PDF'}
            </button>
            <button
              type="button"
              className="lb-ghost"
              onClick={() => {
                scan.close();
              }}
              disabled={scan.generating}
            >
              Choose another
            </button>
          </div>
          <p className="hub-note hub-note-tight">
            Every Generate re-shoots the scan — each page gets fresh tilt and warp. The sliders stay yours to change.
          </p>
        </div>
      )}

      {scan.result && (
        <div className="hub-merge-result" role="status">
          <div className="hub-merge-result-text">
            <strong>{scan.result.name}</strong>
            <span className="hub-row-meta">
              {scan.result.inputName} · {bytesOfValue(scan.result.before, scan.result.after)} ·{' '}
              {scan.result.pages} page{scan.result.pages === 1 ? '' : 's'}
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
