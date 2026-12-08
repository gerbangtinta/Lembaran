import { useEffect, useState } from 'react';
import { Icon, ThemeToggle } from '@lembaran/ui';
import { ThumbnailRail } from '../component/ThumbnailRail';
import { PageBox } from '../ui/PageSwitch';
import { SearchPanel } from '../ui/SearchPanel';
import { PdfViewport } from '../layout/viewport/PdfViewport';
import type { ShellProps } from '../layout/PdfShell';
import './pdf-phone.css';

const COLORS = ['amber', 'green', 'blue', 'rose'] as const;
type SheetKind = 'none' | 'search' | 'pages' | 'more' | 'text' | 'insert' | 'zoom';

/** A phone is a workspace, not a narrower desktop: minimal top bar, clean bottom dock, and focused sheets. */
export function PdfMobileShell(props: ShellProps) {
  const [sheet, setSheet] = useState<SheetKind>('none');
  const [aspect, setAspect] = useState(0.77);
  const [aspects, setAspects] = useState<Record<number, number>>({});
  const annotating = props.annotations.tool === 'highlight';
  const drawing = props.editTool === 'ink';
  const textMode = props.editTool === 'text' || props.editTool === 'textEdit';
  const inserting = props.placingRole !== null;
  const armed = drawing || textMode || inserting || annotating;
  const marked = new Set(props.annotations.byPage.keys());

  useEffect(() => {
    if (sheet !== 'pages') return;
    let cancelled = false;
    const sources = [...new Set(props.pages.map((p) => p.source).filter((s): s is number => s !== null))];
    void Promise.all(
      sources.map(async (source) => {
        const page = await props.doc.getPage(source).catch(() => null);
        if (!page) return null;
        const viewport = page.getViewport({ scale: 1 });
        return [source, viewport.width / viewport.height] as const;
      }),
    ).then((pairs) => {
      if (cancelled) return;
      const next: Record<number, number> = {};
      for (const pair of pairs) if (pair) next[pair[0]] = pair[1];
      setAspects(next);
      if (next[1]) setAspect(next[1]);
    });
    return () => {
      cancelled = true;
    };
  }, [props.doc, props.pages, sheet]);

  const toggleSheet = (next: Exclude<SheetKind, 'none'>) => {
    setSheet((current) => (current === next ? 'none' : next));
  };

  const finishTool = () => {
    props.onEditTool('none');
    if (annotating) props.annotations.setTool('none');
  };

  return (
    <div className="pdf-shell pdf-shell-phone">
      <header className="pdf-phone-header">
        <button
          type="button"
          className={`pdf-phone-icon${sheet === 'pages' ? ' is-active' : ''}`}
          onClick={() => toggleSheet('pages')}
          aria-label="Pages"
          aria-pressed={sheet === 'pages'}
        >
          <Icon name="rail" size={20} />
        </button>

        <PageBox page={props.page} numPages={props.pages.length} onGoTo={props.onGoTo} />

        <div className="pdf-phone-head-actions">
          <button
            type="button"
            className="pdf-phone-icon"
            onClick={props.onUndo}
            disabled={!props.canUndo}
            aria-label="Undo"
          >
            <Icon name="undo" size={19} />
          </button>
          <button
            type="button"
            className={`pdf-phone-icon${props.dirty ? ' is-dirty' : ''}`}
            onClick={props.onSave}
            aria-label={props.dirty ? 'Save PDF (edited)' : 'Save PDF'}
          >
            <Icon name="save" size={19} />
            {props.dirty && <span className="pdf-dirty-dot" aria-hidden="true" />}
          </button>
          <button
            type="button"
            className={`pdf-phone-icon${props.viewRotation !== 0 ? ' is-active' : ''}`}
            onClick={props.onRotateView}
            aria-label="Rotate document view (90°)"
            aria-pressed={props.viewRotation !== 0}
          >
            <Icon name="rotateRight" size={19} />
          </button>
          <button
            type="button"
            className={`pdf-phone-icon${sheet === 'search' ? ' is-active' : ''}`}
            onClick={() => toggleSheet('search')}
            aria-label="Find in document"
            aria-pressed={sheet === 'search'}
          >
            <Icon name="search" size={19} />
          </button>
          <button
            type="button"
            className={`pdf-phone-icon${sheet === 'more' ? ' is-active' : ''}`}
            onClick={() => toggleSheet('more')}
            aria-label="More options"
            aria-pressed={sheet === 'more'}
          >
            <span className="pdf-phone-dots" aria-hidden="true">⋯</span>
          </button>
        </div>
      </header>

      {sheet === 'search' && (
        <div className="pdf-phone-sheet">
          <SearchPanel
            search={props.search}
            onHit={(source) => {
              props.onGoTo(props.displayOf(source));
              setSheet('none');
            }}
            onClose={() => setSheet('none')}
          />
        </div>
      )}

      {sheet === 'more' && (
        <div className="pdf-phone-sheet pdf-phone-more">
          <div className="pdf-phone-more-grid">
            <button
              type="button"
              className="pdf-phone-pill"
              onClick={() => {
                setSheet('none');
                props.onOpen();
              }}
            >
              <Icon name="open" size={18} />
              <span>Open</span>
            </button>
            <button
              type="button"
              className="pdf-phone-pill"
              onClick={() => {
                setSheet('none');
                props.onRedo();
              }}
              disabled={!props.canRedo}
            >
              <Icon name="redo" size={18} />
              <span>Redo</span>
            </button>
            <button
              type="button"
              className="pdf-phone-pill"
              onClick={() => {
                setSheet('none');
                props.onCompress();
              }}
            >
              <Icon name="compress" size={18} />
              <span>Compress</span>
            </button>
            <button
              type="button"
              className="pdf-phone-pill"
              onClick={() => {
                props.onToggleFitMode();
                setSheet('none');
              }}
            >
              <Icon name={props.fitMode === 'width' ? 'fitWidth' : 'fitHeight'} size={18} />
              <span>{props.fitMode === 'width' ? 'Fit width' : 'Fit height'}</span>
            </button>
            {props.fullscreen.supported && (
              <button
                type="button"
                className="pdf-phone-pill"
                onClick={() => {
                  props.fullscreen.toggle();
                  setSheet('none');
                }}
              >
                <Icon name={props.fullscreen.active ? 'exitFullscreen' : 'fullscreen'} size={18} />
                <span>{props.fullscreen.active ? 'Exit full' : 'Full screen'}</span>
              </button>
            )}
            <button
              type="button"
              role="switch"
              aria-checked={props.autoSave}
              className={`pdf-phone-autosave${props.autoSave ? ' is-on' : ''}`}
              disabled={!props.autoSaveAvailable}
              onClick={props.onToggleAutoSave}
            >
              <span>AutoSave{props.autoSaveAvailable ? '' : ' (needs a writable file)'}</span>
              <span className="pdf-phone-autosave-track" aria-hidden="true">
                <span className="pdf-phone-autosave-knob" />
              </span>
            </button>
            <div className="pdf-phone-theme-row">
              <span>Theme</span>
              <ThemeToggle />
            </div>
          </div>
        </div>
      )}

      {armed && (
        <div className="pdf-phone-hint">
          <span className="pdf-phone-hint-text">
            {props.hint ??
              (annotating
                ? 'Drag over the page to highlight'
                : drawing
                  ? 'Draw on the page'
                  : textMode
                    ? 'Tap the page or words to edit'
                    : 'Tap the page to place')}
          </span>
          {annotating && (
            <div className="pdf-swatches">
              {COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  className={`pdf-swatch is-${color}${props.annotations.color === color ? ' is-on' : ''}`}
                  onClick={() => props.annotations.setColor(color)}
                  aria-label={`${color} highlight`}
                  aria-pressed={props.annotations.color === color}
                />
              ))}
            </div>
          )}
          <button type="button" className="pdf-phone-done" onClick={finishTool}>
            Done
          </button>
        </div>
      )}

      <PdfViewport
        doc={props.doc}
        renderer={props.renderer}
        scale={props.zoom}
        viewRotation={props.viewRotation}
        annotations={props.annotations}
        pages={props.pages}
        edit={props.edit}
        searchQuery={props.search.query}
        onPageChange={props.onPageChange}
        onFitScale={props.onFitScale}
        apiRef={props.viewportApi}
      />

      {sheet === 'pages' && (
        <div
          className="pdf-phone-drawer-backdrop"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) setSheet('none');
          }}
        >
          <div className="pdf-phone-drawer" role="dialog" aria-label="Pages">
            <div className="pdf-phone-drawer-head">
              <span>Pages ({props.pages.length})</span>
              <div className="pdf-phone-drawer-actions">
                <button
                  type="button"
                  className="pdf-ghost"
                  onClick={() => props.onInsertBlankPage()}
                >
                  + Blank
                </button>
                <button
                  type="button"
                  className="pdf-ghost"
                  disabled={!props.canDeletePage}
                  onClick={props.onDeletePage}
                >
                  Delete
                </button>
                <button type="button" className="pdf-ghost" onClick={() => setSheet('none')}>
                  Done
                </button>
              </div>
            </div>
            <div className="pdf-phone-drawer-body">
              <ThumbnailRail
                doc={props.doc}
                renderer={props.renderer}
                pages={props.pages}
                page={props.page}
                marked={marked}
                aspect={aspect}
                aspects={aspects}
                onSelect={(target) => {
                  props.onGoTo(target);
                  setSheet('none');
                }}
                onMove={props.onMovePage}
                onRotate={props.onRotatePageAt}
                onInsertBlank={props.onInsertBlankPage}
                onDelete={props.onDeletePageAt}
                canDelete={props.canDeletePage}
              />
            </div>
          </div>
        </div>
      )}

      {(sheet === 'text' || sheet === 'insert' || sheet === 'zoom') && (
        <div className="pdf-phone-tray" role="toolbar" aria-label="Tool options">
          {sheet === 'text' && (
            <>
              <button
                type="button"
                className={`pdf-phone-pill${props.editTool === 'text' ? ' is-active' : ''}`}
                onClick={() => {
                  props.onEditTool(props.editTool === 'text' ? 'none' : 'text');
                  setSheet('none');
                }}
              >
                <Icon name="text" size={18} />
                <span>Add text box</span>
              </button>
              <button
                type="button"
                className={`pdf-phone-pill${props.editTool === 'textEdit' ? ' is-active' : ''}`}
                onClick={() => {
                  props.onEditText();
                  setSheet('none');
                }}
              >
                <Icon name="editText" size={18} />
                <span>Edit page text</span>
              </button>
            </>
          )}
          {sheet === 'insert' && (
            <>
              <button
                type="button"
                className="pdf-phone-pill"
                onClick={() => {
                  setSheet('none');
                  props.onPlaceImage();
                }}
              >
                <Icon name="image" size={18} />
                <span>Picture…</span>
              </button>
              <button
                type="button"
                className="pdf-phone-pill"
                onClick={() => {
                  setSheet('none');
                  props.onPlaceSignature();
                }}
              >
                <Icon name="signature" size={18} />
                <span>Signature / stamp…</span>
              </button>
            </>
          )}
          {sheet === 'zoom' && (
            <>
              <button type="button" className="pdf-phone-pill" onClick={props.onZoomOut} aria-label="Zoom out">
                <Icon name="zoomOut" size={18} />
              </button>
              <span className="pdf-phone-zoom-val">{Math.round(props.zoom * 100)}%</span>
              <button type="button" className="pdf-phone-pill" onClick={props.onZoomIn} aria-label="Zoom in">
                <Icon name="zoomIn" size={18} />
              </button>
              <button
                type="button"
                className="pdf-phone-pill"
                onClick={() => {
                  props.onFit();
                  setSheet('none');
                }}
              >
                <Icon name={props.fitMode === 'width' ? 'fitWidth' : 'fitHeight'} size={18} />
                <span>Fit</span>
              </button>
            </>
          )}
        </div>
      )}

      <nav className="pdf-phone-bar" aria-label="Reader tools">
        <button
          type="button"
          className={`pdf-phonebtn${drawing ? ' is-active' : ''}`}
          onClick={() => {
            setSheet('none');
            props.onEditTool(drawing ? 'none' : 'ink');
          }}
          aria-pressed={drawing}
        >
          <Icon name="ink" size={19} />
          <span>Draw</span>
        </button>
        <button
          type="button"
          className={`pdf-phonebtn${textMode || sheet === 'text' ? ' is-active' : ''}`}
          onClick={() => toggleSheet('text')}
          aria-pressed={textMode || sheet === 'text'}
        >
          <Icon name="text" size={19} />
          <span>Text</span>
        </button>
        <button
          type="button"
          className={`pdf-phonebtn${inserting || sheet === 'insert' ? ' is-active' : ''}`}
          onClick={() => toggleSheet('insert')}
          aria-pressed={inserting || sheet === 'insert'}
        >
          <Icon name="insert" size={19} />
          <span>Insert</span>
        </button>
        <button
          type="button"
          className={`pdf-phonebtn${annotating ? ' is-active' : ''}`}
          onClick={() => {
            setSheet('none');
            props.annotations.setTool(annotating ? 'none' : 'highlight');
          }}
          aria-pressed={annotating}
        >
          <Icon name="annotate" size={19} />
          <span>Highlight</span>
        </button>
        <button
          type="button"
          className={`pdf-phonebtn${sheet === 'zoom' ? ' is-active' : ''}`}
          onClick={() => toggleSheet('zoom')}
          aria-pressed={sheet === 'zoom'}
        >
          <Icon name="zoomIn" size={19} />
          <span>{Math.round(props.zoom * 100)}%</span>
        </button>
      </nav>
    </div>
  );
}
