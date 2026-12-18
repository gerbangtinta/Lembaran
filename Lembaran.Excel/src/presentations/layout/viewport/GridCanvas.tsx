import { useEffect, useRef, useState } from 'react';
import { loadStandardFonts } from '@lembaran/ui';
import type { EditApi } from '../../../feature/edit';
import {
  GRID_HEADER,
  cellGeometry,
  cellUnder,
  paintSheet,
  type CellSelection,
  type PaintTheme,
  type Workbook,
} from '../../../feature/workbook';
import { cellAddress } from '../../../feature/view';

interface Props {
  workbook: Workbook;
  zoom: number;
  scroll: { x: number; y: number };
  selection: CellSelection | null;
  edit: EditApi;
  onScroll(scroll: { x: number; y: number }): void;
  onSelect(row: number, col: number): void;
  onViewport(width: number, height: number): void;
  onPaintError(message: string): void;
}

/**
 * The virtualized sheet: a native scroller sized to the sheet's extent with a sticky canvas that
 * always shows the visible window. Only the window is ever in the display list, so a million rows
 * cost the same as thirty. The cell editor is one absolutely placed input in content space, so it
 * scrolls with its cell instead of drifting over the grid.
 */
export function GridCanvas({
  workbook,
  zoom,
  scroll,
  selection,
  edit,
  onScroll,
  onSelect,
  onViewport,
  onPaintError,
}: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const editorRef = useRef<HTMLInputElement>(null);
  const frameRef = useRef<ReturnType<typeof paintSheet>['frame'] | null>(null);
  const raf = useRef(0);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [fontEpoch, setFontEpoch] = useState(0);

  const draft = edit.editing;
  const editorRect = draft ? cellGeometry(workbook, draft.row, draft.col) : null;

  useEffect(() => {
    let cancelled = false;
    // the canvas paints the workbook's family names; repaint once the substitute face is ready
    void loadStandardFonts().then(() => {
      if (!cancelled) setFontEpoch((value) => value + 1);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // focus once per edited cell, not per keystroke; the caret sits after the existing text
  useEffect(() => {
    const input = editorRef.current;
    if (!input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, [draft?.row, draft?.col]);

  // the holder is the scroll extent; an editor on a cell past the used range must not be clipped
  const content = {
    width: Math.max(
      size.width,
      workbook.info.contentWidth + GRID_HEADER,
      editorRect ? GRID_HEADER + (editorRect.x + editorRect.width) * zoom + 120 : 0,
    ),
    height: Math.max(
      size.height,
      workbook.info.contentHeight + GRID_HEADER,
      editorRect ? GRID_HEADER + (editorRect.y + editorRect.height) * zoom + 40 : 0,
    ),
  };

  useEffect(() => {
    const host = scrollRef.current;
    if (!host) return;
    const measure = () => {
      const width = host.clientWidth;
      const height = host.clientHeight;
      setSize((current) => (current.width === width && current.height === height ? current : { width, height }));
      onViewport(width, height);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, [onViewport]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.width <= 0 || size.height <= 0) return;
    const styles = getComputedStyle(canvas);
    const read = (name: string, fallback: string) => styles.getPropertyValue(name).trim() || fallback;
    const theme: PaintTheme = {
      accent: read('--lb-accent', '#8a5a2b'),
      surface: read('--lb-surface', '#ffffff'),
      surface2: read('--lb-surface-2', '#f1efec'),
      border: read('--lb-border', '#d9d5cf'),
      text: read('--lb-text', '#1d1b19'),
      textDim: read('--lb-text-dim', '#6b655e'),
    };
    try {
      const painted = paintSheet(
        workbook,
        canvas,
        { scrollX: scroll.x, scrollY: scroll.y, width: size.width, height: size.height, zoom },
        selection,
        theme,
      );
      frameRef.current = painted.frame;
    } catch (reason) {
      onPaintError(reason instanceof Error ? reason.message : String(reason));
    }
  }, [fontEpoch, onPaintError, scroll, selection, size.height, size.width, workbook, zoom]);

  // a jump from find moves the native scroller too; the scroll handler then repaints at that offset
  useEffect(() => {
    const host = scrollRef.current;
    if (!host) return;
    if (Math.abs(host.scrollLeft - scroll.x) > 1) host.scrollLeft = scroll.x;
    if (Math.abs(host.scrollTop - scroll.y) > 1) host.scrollTop = scroll.y;
  }, [scroll.x, scroll.y]);

  useEffect(
    () => () => {
      if (raf.current !== 0) cancelAnimationFrame(raf.current);
    },
    [],
  );

  const handleScroll = () => {
    if (raf.current !== 0) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      const host = scrollRef.current;
      if (host) onScroll({ x: host.scrollLeft, y: host.scrollTop });
    });
  };

  /** The cell under a pointer event, in sheet coordinates behind the header bands. */
  const cellAt = (event: React.PointerEvent<HTMLCanvasElement> | React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = (event.clientX - rect.left - GRID_HEADER) / zoom;
    const y = (event.clientY - rect.top - GRID_HEADER) / zoom;
    if (x < 0 || y < 0) return null;
    return cellUnder(frameRef.current, x, y);
  };

  const sheetName = workbook.sheets[workbook.info.activeSheet]?.name ?? 'Sheet';

  return (
    <div className="xl-scroll" ref={scrollRef} onScroll={handleScroll}>
      <div className="xl-holder" style={{ width: content.width, height: content.height }}>
        <canvas
          ref={canvasRef}
          className="xl-canvas"
          role="img"
          aria-label={`Grid of ${sheetName}`}
          onPointerDown={(event) => {
            const cell = cellAt(event);
            if (cell) onSelect(cell.row, cell.col);
          }}
          onDoubleClick={(event) => {
            const cell = cellAt(event);
            if (cell) edit.onBeginEdit(cell.row, cell.col);
          }}
        />
        {draft && editorRect && (
          <input
            ref={editorRef}
            className="xl-cell-editor"
            style={{
              left: GRID_HEADER + editorRect.x * zoom,
              top: GRID_HEADER + editorRect.y * zoom,
              width: Math.max(56, editorRect.width * zoom),
              height: Math.max(22, editorRect.height * zoom),
            }}
            value={draft.value}
            onChange={(event) => edit.onEditChange(event.target.value)}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === 'Enter') {
                event.preventDefault();
                edit.onEditCommit(event.shiftKey ? 'up' : 'down');
              } else if (event.key === 'Tab') {
                event.preventDefault();
                edit.onEditCommit(event.shiftKey ? 'left' : 'right');
              } else if (event.key === 'Escape') {
                event.preventDefault();
                edit.onEditCancel();
              }
            }}
            spellCheck={false}
            autoComplete="off"
            aria-label={`Edit cell ${cellAddress(draft.row, draft.col)}`}
          />
        )}
      </div>
    </div>
  );
}
