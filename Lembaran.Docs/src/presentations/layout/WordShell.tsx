import { useState, type RefObject } from 'react';
import { ThemeToggle, type FullscreenState } from '@lembaran/ui';
import type { DocxEngineSession, TextMeasurer } from '../../engine';
import { DocsFindBar } from '../ui/DocsFindBar';
import { WordRibbon } from '../component/WordRibbon';
import { WordRuler } from './WordRuler';
import { WordEditor, type EditorCommand, type WordEditorHandle, type WordEditorInfo } from './WordEditor';

export interface WordShellProps {
  name: string;
  dirty: boolean;
  saving: boolean;
  status: string | null;
  error: string | null;
  busy: boolean;
  session: DocxEngineSession | null;
  measurer: TextMeasurer | null;
  wordRef: RefObject<WordEditorHandle | null>;
  scrollRef: RefObject<HTMLDivElement | null>;
  zoom: number;
  info: WordEditorInfo | null;
  findOpen: boolean;
  query: string;
  hits: number;
  hitIndex: number;
  fullscreen: FullscreenState;
  rootRef: RefObject<HTMLDivElement | null>;
  onNew(): void;
  onOpen(): void;
  onSave(): void;
  onSaveCopy(): void;
  onFind(open: boolean): void;
  onQuery(value: string): void;
  onStep(direction: 1 | -1): void;
  onCommand(command: EditorCommand): void;
  onGoPage(pageIndex: number): void;
  onGoHeading(blockId: string): void;
  onInfo(info: WordEditorInfo): void;
  onError(message: string): void;
  onChange(): void;
  /** a drive save conflict is waiting for the user's decision */
  conflict: boolean;
  /** an unsaved-changes prompt is waiting: start a new document, or open another file */
  confirm: 'new' | 'open' | null;
  onReplaceDrive(): void;
  onDismissConflict(): void;
  onConfirmSave(): void;
  onConfirmDiscard(): void;
  onConfirmCancel(): void;
  onZoomIn(): void;
  onZoomOut(): void;
  onFit(): void;
}

/** Desktop Word-like shell: title bar, fixed ribbon, navigation pane, ruler + continuous editor, status bar. */
export function WordShell(props: WordShellProps) {
  const [navOpen, setNavOpen] = useState(true);
  const [navMode, setNavMode] = useState<'pages' | 'headings'>('headings');
  const [showBreaks, setShowBreaks] = useState(false);
  const scrollRef = props.scrollRef;
  const info = props.info;
  const fmt = info?.formatting ?? null;
  const currentPage = info?.currentPage ?? 0;
  const pageCount = info?.pageCount ?? 0;
  const pageSetup = info?.pageSetup ?? {
    paper: 'A4',
    orientation: 'portrait' as const,
    marginPreset: 'normal',
    differentFirstPage: false,
  };

  return (
    <div className="word-root" ref={props.rootRef} data-show-breaks={showBreaks ? '1' : '0'}>
      <div className="word-shell">
        <header className="word-titlebar">
          <div className="word-quick">
            <button type="button" className="word-qbtn word-qbtn-primary" onClick={props.onNew} title="Create a new blank document">
              New
            </button>
            <button type="button" className="word-qbtn" onClick={props.onOpen} title="Open a Word document">
              Open
            </button>
            <button type="button" className="word-qbtn" onClick={props.onSave} disabled={props.saving || props.busy} title="Save (Ctrl+S)">
              {props.dirty ? 'Save •' : 'Save'}
            </button>
            <button type="button" className="word-qbtn" onClick={props.onSaveCopy} disabled={props.saving || props.busy} title="Save a copy to another file">
              Save copy
            </button>
            <span className="word-divider" />
            <button
              type="button"
              className="word-iconbtn"
              aria-label="Undo"
              title="Undo (Ctrl+Z)"
              disabled={!fmt?.canUndo}
              onClick={() => props.onCommand({ type: 'undo' })}
            >
              ↶
            </button>
            <button
              type="button"
              className="word-iconbtn"
              aria-label="Redo"
              title="Redo (Ctrl+Y)"
              disabled={!fmt?.canRedo}
              onClick={() => props.onCommand({ type: 'redo' })}
            >
              ↷
            </button>
          </div>

          <div className="word-doc-title" title={props.name}>
            <span className="word-doc-name">{props.name}</span>
            {props.dirty && <span className="word-dirty" title="Unsaved changes" aria-label="Unsaved changes">•</span>}
          </div>

          <div className="word-title-right">
            <button
              type="button"
              className="word-qbtn"
              aria-pressed={navOpen}
              title="Navigation pane — pages and headings"
              onClick={() => setNavOpen((open) => !open)}
            >
              Navigation
            </button>
            <button
              type="button"
              className="word-qbtn"
              aria-pressed={showBreaks}
              title="Show or hide page-break chips and section-break markers"
              onClick={() => setShowBreaks((show) => !show)}
            >
              ¶ Breaks
            </button>
            <button
              type="button"
              className="word-qbtn"
              aria-pressed={props.findOpen}
              title="Find in document (Ctrl+F)"
              onClick={() => props.onFind(!props.findOpen)}
            >
              Find
            </button>
            <ThemeToggle />
            {props.fullscreen.supported && (
              <button
                type="button"
                className="word-qbtn"
                aria-pressed={props.fullscreen.active}
                onClick={props.fullscreen.toggle}
                title="Full screen (F)"
              >
                {props.fullscreen.active ? 'Exit Full Screen' : 'Full Screen'}
              </button>
            )}
          </div>
        </header>

        <WordRibbon
          formatting={fmt}
          hfEditing={info?.hfEditing ?? null}
          pageSetup={pageSetup}
          docDefaults={info?.docDefaults ?? { baseFont: 'Calibri', baseSize: 11 }}
          onCommand={props.onCommand}
        />

        {props.findOpen && (
          <DocsFindBar
            query={props.query}
            hits={props.hits}
            current={props.hitIndex}
            onQuery={props.onQuery}
            onStep={props.onStep}
            onClose={() => props.onFind(false)}
          />
        )}

        <div className="word-main">
          {navOpen && (
            <aside className="word-nav" aria-label="Navigation pane">
              <div className="word-nav-tabs">
                <button
                  type="button"
                  className={navMode === 'pages' ? 'is-active' : ''}
                  onClick={() => setNavMode('pages')}
                >
                  Pages
                </button>
                <button
                  type="button"
                  className={navMode === 'headings' ? 'is-active' : ''}
                  onClick={() => setNavMode('headings')}
                >
                  Headings
                </button>
              </div>
              <div className="word-nav-list">
                {navMode === 'pages' ? (
                  Array.from({ length: pageCount }, (_, index) => (
                    <button
                      key={index}
                      type="button"
                      className={`word-nav-item word-nav-page${index === currentPage ? ' is-active' : ''}`}
                      onClick={() => props.onGoPage(index)}
                    >
                      Page {index + 1}
                    </button>
                  ))
                ) : (info?.headings.length ?? 0) === 0 ? (
                  <p className="word-nav-empty">No headings in this document.</p>
                ) : (
                  info!.headings.map((heading) => (
                    <button
                      key={heading.id}
                      type="button"
                      className="word-nav-item"
                      data-level={heading.level}
                      title={heading.text}
                      onClick={() => props.onGoHeading(heading.id)}
                    >
                      {heading.text || '(untitled heading)'}
                    </button>
                  ))
                )}
              </div>
            </aside>
          )}

          <div className="word-stage-wrap">
            <div className="word-stage" ref={scrollRef}>
              {info?.ruler && fmt && (
                <div className="word-ruler-sticky">
                  <WordRuler
                    ruler={info.ruler}
                    zoom={props.zoom}
                    formatting={{
                      leftIndentTwips: fmt.leftIndentTwips,
                      rightIndentTwips: fmt.rightIndentTwips,
                      firstDeltaTwips: fmt.firstDeltaTwips,
                      hangingTwips: fmt.hangingTwips,
                    }}
                    onCommand={props.onCommand}
                  />
                </div>
              )}
              {props.session && props.measurer ? (
                <WordEditor
                  ref={props.wordRef}
                  session={props.session}
                  measurer={props.measurer}
                  editable
                  zoom={props.zoom}
                  scrollRef={scrollRef}
                  onInfo={props.onInfo}
                  onError={props.onError}
                  onChange={props.onChange}
                />
              ) : (
                <div className="word-editor-placeholder" />
              )}
            </div>
            {(props.busy || props.error) && (
              <div className="word-overlay" data-tone={props.error ? 'error' : undefined} role={props.error ? 'alert' : 'status'}>
                {props.error ?? 'Laying out pages…'}
              </div>
            )}
          </div>
        </div>

        <footer className="word-statusbar">
          <button
            type="button"
            className="word-status-btn"
            aria-label="Previous page"
            title="Previous page (Page Up)"
            disabled={currentPage <= 0}
            onClick={() => props.onGoPage(Math.max(0, currentPage - 1))}
          >
            ‹
          </button>
          <span className="word-status-text" aria-live="polite">
            Page {pageCount === 0 ? 0 : currentPage + 1} of {pageCount}
          </span>
          <button
            type="button"
            className="word-status-btn"
            aria-label="Next page"
            title="Next page (Page Down)"
            disabled={pageCount === 0 || currentPage >= pageCount - 1}
            onClick={() => props.onGoPage(Math.min(pageCount - 1, currentPage + 1))}
          >
            ›
          </button>
          <button
            type="button"
            className="word-status-btn"
            aria-label="Next page break"
            title="Next page break"
            disabled={pageCount === 0 || currentPage >= pageCount - 1}
            onClick={() => props.onGoPage(Math.min(pageCount - 1, currentPage + 1))}
          >
            Next break
          </button>
          <span className="word-status-sep" />
          <span className="word-status-text">{info?.words ?? 0} words</span>
          {props.status && (
            <>
              <span className="word-status-sep" />
              <span className="word-status-text" role="status">{props.status}</span>
            </>
          )}
          <span className="word-status-grow" />
          <button type="button" className="word-status-btn" aria-label="Zoom out" title="Zoom out (−)" onClick={props.onZoomOut}>
            −
          </button>
          <button type="button" className="word-status-btn" title="Fit width (0)" onClick={props.onFit}>
            {Math.round(props.zoom * 100)}%
          </button>
          <button type="button" className="word-status-btn" aria-label="Zoom in" title="Zoom in (+)" onClick={props.onZoomIn}>
            +
          </button>
        </footer>

        {props.conflict && (
          <div className="word-dialog-scrim" role="alertdialog" aria-modal="true" aria-label="Save conflict">
            <div className="word-dialog">
              <h2>The file changed elsewhere</h2>
              <p>
                The copy on the drive changed since this document was opened. No version has been
                overwritten — choose which one to keep.
              </p>
              <div className="word-dialog-actions">
                <button type="button" className="word-btn is-primary" onClick={props.onReplaceDrive}>
                  Keep my version
                </button>
                <button type="button" className="word-btn" onClick={props.onDismissConflict}>
                  Keep editing here
                </button>
              </div>
            </div>
          </div>
        )}

        {props.confirm !== null && (
          <div className="word-dialog-scrim" role="alertdialog" aria-modal="true" aria-label="Unsaved changes">
            <div className="word-dialog">
              <h2>Unsaved changes</h2>
              <p>
                {props.confirm === 'new'
                  ? 'Save this document before starting a new one?'
                  : 'Save this document before opening another file?'}
              </p>
              <div className="word-dialog-actions">
                <button type="button" className="word-btn is-primary" onClick={props.onConfirmSave}>
                  Save
                </button>
                <button type="button" className="word-btn" onClick={props.onConfirmDiscard}>
                  Don't save
                </button>
                <button type="button" className="word-btn" onClick={props.onConfirmCancel}>
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
