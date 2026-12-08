import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AnnotateTool, AnnotationColor } from '../../feature/annotate';
import type { FullscreenState } from '@lembaran/ui';
import type { Rotation } from '../../feature/edit';
import { Icon, ThemeToggle } from '@lembaran/ui';
import { IconButton } from '../library/IconButton';
import { MenuButton, MenuItem } from './Menu';
import { AutoSaveSwitch } from './AutoSaveSwitch';
import type { EditTool } from '../layout/viewport/EditLayer';

const COLORS: AnnotationColor[] = ['amber', 'green', 'blue', 'rose'];

export interface ToolbarProps {
  page: number;
  zoom: number;
  tool: AnnotateTool;
  color: AnnotationColor;
  railOpen: boolean;
  searchOpen: boolean;
  fullscreen: FullscreenState;
  /** the current page can be removed: a document keeps at least one */
  canDelete: boolean;
  /** the record differs from the file: the save button says so without spending a word */
  dirty: boolean;
  editTool: EditTool;
  onEditTool(tool: EditTool): void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo(): void;
  onRedo(): void;
  /** which way the fit button is currently fitting */
  fitMode: 'width' | 'height';
  onToggleFitMode(): void;
  onPlaceImage(): void;
  onPlaceSignature(): void;
  onEditText(): void;
  /** a picture is armed: the next click on the page places it */
  placingRole: 'image' | 'signature' | 'stamp' | null;
  onSave(): void;
  /** the compression window, apart from saving */
  onCompress(): void;
  canOverwrite: boolean;
  autoSave: boolean;
  autoSaveAvailable: boolean;
  onToggleAutoSave(): void;
  onRotate(delta: 90 | -90): void;
  viewRotation: Rotation;
  onRotateView(): void;
  onDeletePage(): void;
  onInsertBlank(): void;
  onZoomIn(): void;
  onZoomOut(): void;
  onFit(): void;
  onToggleRail(): void;
  onToggleSearch(): void;
  onToggleAnnotate(): void;
  onColor(color: AnnotationColor): void;
  onOpen(): void;
}

/**
 * The desktop top bar. It holds one control per job — not one per tool — so it stays a single row beside the
 * page rail: the page's own actions behind one menu, the things you place behind another. The pen is the one
 * insert tool that stays visible, because drawing is the move made most often.
 */
export function PdfToolbar(props: ToolbarProps) {
  const inserting = props.editTool === 'text' || props.editTool === 'textEdit' || props.placingRole !== null;
  // anything that takes the next click on the page is armed until the reader says it is finished
  const armed = inserting || props.editTool === 'ink' || props.tool === 'highlight';
  const finishTool = () => {
    props.onEditTool('none');
    if (props.tool === 'highlight') props.onToggleAnnotate();
  };

  const annotateWrap = useRef<HTMLDivElement>(null);
  const paletteRef = useRef<HTMLDivElement>(null);
  const [palettePos, setPalettePos] = useState<{ top: number; right: number } | null>(null);

  useLayoutEffect(() => {
    if (props.tool !== 'highlight' || !annotateWrap.current) return;
    const rect = annotateWrap.current.getBoundingClientRect();
    setPalettePos({ top: rect.bottom + 8, right: Math.max(8, window.innerWidth - rect.right) });
    const el = paletteRef.current as (HTMLDivElement & { showPopover?: () => void }) | null;
    try {
      el?.showPopover?.();
    } catch {
      // top-layer popover is progressive enhancement
    }
  }, [props.tool]);

  return (
    <div className="pdf-topbar" role="toolbar" aria-label="Reader controls">
      <div className="pdf-topbar-lead">
        <AutoSaveSwitch on={props.autoSave} available={props.autoSaveAvailable} onToggle={props.onToggleAutoSave} />
        <IconButton
          icon="rail"
          label={props.railOpen ? 'Hide pages' : 'Show pages'}
          onClick={props.onToggleRail}
          pressed={props.railOpen}
        />
        <IconButton icon="open" label="Open another file" onClick={props.onOpen} />
        <button
          type="button"
          className={`pdf-ib${props.dirty ? ' is-dirty' : ''}`}
          aria-label={props.dirty ? 'Save PDF, edited (Ctrl+S)' : 'Save PDF (Ctrl+S)'}
          title={
            props.dirty
              ? props.canOverwrite
                ? 'Save over the original (Ctrl+S)'
                : 'Save a copy of the edits (Ctrl+S)'
              : 'Save (Ctrl+S)'
          }
          onClick={props.onSave}
        >
          <Icon name="save" />
          {props.dirty && <span className="pdf-dirty-dot" aria-hidden="true" />}
        </button>
        <IconButton icon="compress" label="Compress and save" onClick={props.onCompress} />
        <IconButton icon="undo" label="Undo (Ctrl+Z)" onClick={props.onUndo} disabled={!props.canUndo} />
        <IconButton icon="redo" label="Redo (Ctrl+Y)" onClick={props.onRedo} disabled={!props.canRedo} />
        <IconButton
          icon="rotateRight"
          label="Rotate document view (90°)"
          onClick={props.onRotateView}
          pressed={props.viewRotation !== 0}
          active={props.viewRotation !== 0}
        />
      </div>

      {/* the page switch lives under the thumbnails and nowhere else: the status bar still names the page */}

      <div className="pdf-seg" aria-label="Zoom">
        <IconButton icon="zoomOut" label="Zoom out" onClick={props.onZoomOut} />
        <span className="pdf-zoom" aria-live="polite">
          {Math.round(props.zoom * 100)}%
        </span>
        <IconButton icon="zoomIn" label="Zoom in" onClick={props.onZoomIn} />
        <IconButton
          icon={props.fitMode === 'width' ? 'fitWidth' : 'fitHeight'}
          label={props.fitMode === 'width' ? 'Fit width (0), click to fit the height' : 'Fit height (0), click to fit the width'}
          onClick={props.onToggleFitMode}
        />
      </div>

      <div className="pdf-topbar-trail">
        <div className="pdf-seg" aria-label="Place">
          <IconButton
            icon="ink"
            label="Draw freehand (D)"
            onClick={() => props.onEditTool(props.editTool === 'ink' ? 'none' : 'ink')}
            pressed={props.editTool === 'ink'}
            active={props.editTool === 'ink'}
          />
          <MenuButton icon="insert" label="Add to the page" active={inserting} align="right">
            <MenuItem
              checked={props.editTool === 'text'}
              onSelect={() => props.onEditTool(props.editTool === 'text' ? 'none' : 'text')}
            >
              Text box
            </MenuItem>
            <MenuItem checked={props.editTool === 'textEdit'} onSelect={props.onEditText}>
              Edit text in the page
            </MenuItem>
            <MenuItem onSelect={props.onPlaceImage}>Picture…</MenuItem>
            <MenuItem onSelect={props.onPlaceSignature}>Signature or stamp…</MenuItem>
          </MenuButton>
        </div>

        <div
          ref={annotateWrap}
          className={`pdf-seg pdf-annotate${props.tool === 'highlight' ? ' is-live' : ''}`}
          aria-label="Annotate"
        >
          <IconButton
            icon="annotate"
            label={props.tool === 'highlight' ? 'Stop highlighting' : 'Highlight an area (H)'}
            onClick={props.onToggleAnnotate}
            pressed={props.tool === 'highlight'}
            active={props.tool === 'highlight'}
          />
          {props.tool === 'highlight' &&
            createPortal(
              <div
                ref={paletteRef}
                className="pdf-palette is-portal"
                role="group"
                aria-label="Highlight colour"
                popover="manual"
                style={palettePos ?? undefined}
              >
                {COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    className={`pdf-swatch is-${color}${props.color === color ? ' is-on' : ''}`}
                    onClick={() => props.onColor(color)}
                    aria-label={`${color} highlight`}
                    aria-pressed={props.color === color}
                  />
                ))}
              </div>,
              document.body,
            )}
        </div>

        {armed && (
          <button
            type="button"
            className="pdf-chip pdf-tool-done"
            aria-label="Finish this tool (Enter)"
            title="Finish this tool (Enter)"
            onClick={finishTool}
          >
            Done
          </button>
        )}

        <IconButton
          icon="search"
          label="Find in document (Ctrl+F)"
          onClick={props.onToggleSearch}
          pressed={props.searchOpen}
          active={props.searchOpen}
        />        <ThemeToggle />
        {props.fullscreen.supported && (
          <IconButton
            icon={props.fullscreen.active ? 'exitFullscreen' : 'fullscreen'}
            label={props.fullscreen.active ? 'Exit full screen (F)' : 'Full screen (F)'}
            onClick={props.fullscreen.toggle}
            pressed={props.fullscreen.active}
          />
        )}
      </div>
    </div>
  );
}
