import { useCallback, useEffect, useRef, useState } from 'react';
import { readSource, type DocumentSource } from '@lembaran/framework';
import { EmptyState, onZoomRequest, useFullscreen, useIsMobile } from '@lembaran/ui';
import type { XlsxTextMatch } from '@betteroffice/xlsx';
import {
  clipboardEdits,
  nextCell,
  parseTsv,
  toTsv,
  type EditApi,
  type EditDraft,
  type EditMove,
} from './feature/edit';
import { openFromDisk, XLSX_MIMES } from './feature/open';
import { writeXlsx, type SaveTarget } from './feature/save';
import {
  activateSheet,
  applyCellBlock,
  applyCellInput,
  disposeWorkbook,
  GRID_HEADER,
  matchPosition,
  openBlankXlsx,
  openXlsx,
  readCell,
  readCellInput,
  redoWorkbook,
  searchWorkbook,
  serializeWorkbook,
  undoWorkbook,
  workbookHistory,
  type CellSelection,
  type EditOutcome,
  type Workbook,
} from './feature/workbook';
import { clampScroll, ensureVisible, revealScroll, stepSheet, stepZoom, type ScrollPoint } from './feature/view';
import { WorkbookShell, type WorkbookShellProps } from './presentations/layout/WorkbookShell';
import { ExcelMobileShell } from './presentations/mobile/ExcelMobileShell';

interface Props {
  source?: DocumentSource | null;
  /** the hub card's New: start straight into a blank editable workbook */
  autoNew?: boolean;
}

/** What this window is showing: a byte source from the hub, or a workbook created here. */
interface OpenBook {
  name: string;
  /** null means a new workbook that has never touched disk */
  source: DocumentSource | null;
}

/** A rough cell box, used only to decide whether an arrow key has to scroll. */
const CELL_WIDTH = 88;
const CELL_HEIGHT = 24;

function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  return element !== null && /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName);
}

export function ExcelApp({ source = null, autoNew = false }: Props) {
  const [book, setBook] = useState<OpenBook | null>(() => {
    if (source) return { name: source.name, source };
    if (autoNew) return { name: 'Workbook1.xlsx', source: null };
    return null;
  });
  const [workbook, setWorkbook] = useState<Workbook | null>(null);
  const [zoom, setZoom] = useState(1);
  const [scroll, setScroll] = useState<ScrollPoint>({ x: 0, y: 0 });
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [selection, setSelection] = useState<CellSelection | null>(null);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState(0);
  const [hitIndex, setHitIndex] = useState(-1);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [editing, setEditing] = useState<EditDraft | null>(null);
  const [formulaDraft, setFormulaDraft] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<'new' | 'open' | null>(null);
  const [history, setHistory] = useState({ canUndo: false, canRedo: false });

  const rootRef = useRef<HTMLDivElement>(null);
  const loadToken = useRef(0);
  const workbookRef = useRef<Workbook | null>(null);
  const saveTargetRef = useRef<SaveTarget | null>(null);
  const savedVersionRef = useRef<string | null>(null);
  const dirtyRef = useRef(false);
  const newBookCounter = useRef(autoNew ? 1 : 0);
  const hits = useRef<XlsxTextMatch[]>([]);
  const hitsQuery = useRef('');

  const mobile = useIsMobile();
  const fullscreen = useFullscreen(rootRef);

  useEffect(() => {
    workbookRef.current = workbook;
  }, [workbook]);

  const markDirty = useCallback((value: boolean) => {
    dirtyRef.current = value;
    setDirty(value);
  }, []);

  /** Dirty is a fact, not a guess: the engine's version against the last saved one. */
  const syncDirty = useCallback(
    (current: Workbook) => {
      markDirty(current.handle.version() !== savedVersionRef.current);
    },
    [markDirty],
  );

  /* ---------- open / new ---------- */

  useEffect(() => {
    if (!book) return;
    const token = (loadToken.current += 1);
    const previous = workbookRef.current;
    if (previous) {
      disposeWorkbook(previous);
      workbookRef.current = null;
    }
    setWorkbook(null);
    setSelection(null);
    setScroll({ x: 0, y: 0 });
    setZoom(1);
    setQuery('');
    setFound(0);
    setHitIndex(-1);
    hits.current = [];
    hitsQuery.current = '';
    setBusy(true);
    setError(null);
    setStatus(null);
    setConfirmAction(null);
    setEditing(null);
    setFormulaDraft(null);
    markDirty(false);

    void (async () => {
      const bytes = book.source
        ? book.source.kind === 'bytes'
          ? book.source.bytes
          : await readSource(book.source.path)
        : null;
      const opened = bytes ? await openXlsx(bytes) : await openBlankXlsx();
      if (token !== loadToken.current) {
        disposeWorkbook(opened);
        return;
      }
      workbookRef.current = opened;
      savedVersionRef.current = opened.handle.version();
      saveTargetRef.current = {
        path: book.source?.kind === 'opfs' ? book.source.path : '',
        name: book.name,
        mime: book.source?.mime ?? XLSX_MIMES[0] ?? 'application/octet-stream',
      };
      setWorkbook(opened);
      setScroll({ x: opened.info.initialScrollX, y: opened.info.initialScrollY });
      setSelection(readCell(opened, 0, 0));
      setHistory(workbookHistory(opened));
      setBusy(false);
    })().catch((reason: unknown) => {
      if (token !== loadToken.current) return;
      setBusy(false);
      setError(reason instanceof Error ? reason.message : String(reason));
    });
  }, [book, markDirty]);

  const openAnother = useCallback(async () => {
    setOpening(true);
    setError(null);
    try {
      const opened = await openFromDisk();
      if (!opened) return;
      setBook({
        name: opened.name,
        source: { kind: 'opfs', path: opened.path, name: opened.name, mime: opened.mime },
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setOpening(false);
    }
  }, []);

  const startNew = useCallback(() => {
    newBookCounter.current += 1;
    setBook({ name: `Workbook${newBookCounter.current}.xlsx`, source: null });
  }, []);

  /* ---------- editing ---------- */

  /** Apply a pending in-cell edit to the engine, then return the workbook to use next. */
  const flushEdit = useCallback((): Workbook | null => {
    const current = workbookRef.current;
    if (!current || !editing) return current;
    if (editing.value === readCellInput(current, editing.row, editing.col).input) {
      setEditing(null);
      return current;
    }
    const outcome = applyCellInput(current, editing.row, editing.col, editing.value);
    workbookRef.current = outcome.workbook;
    setWorkbook(outcome.workbook);
    setHistory(workbookHistory(outcome.workbook));
    setEditing(null);
    syncDirty(outcome.workbook);
    return outcome.workbook;
  }, [editing, syncDirty]);

  /** Adopt a mutation's result: the handle is shared, the wrapper is new so the grid repaints. */
  const adopt = useCallback(
    (outcome: EditOutcome): Workbook => {
      if (outcome.applied) {
        workbookRef.current = outcome.workbook;
        setWorkbook(outcome.workbook);
        setHistory(workbookHistory(outcome.workbook));
        syncDirty(outcome.workbook);
        setStatus(null);
      }
      return outcome.workbook;
    },
    [syncDirty],
  );

  const beginEditAt = useCallback((row: number, col: number, initial?: string) => {
    const current = workbookRef.current;
    if (!current) return;
    setSelection(readCell(current, row, col));
    setEditing({ row, col, value: initial ?? readCellInput(current, row, col).input });
    setFormulaDraft(null);
    setStatus(null);
  }, []);

  const commitEdit = useCallback(
    (move: EditMove) => {
      const current = workbookRef.current;
      const draft = editing;
      if (!current || !draft) return;
      let next = current;
      if (draft.value !== readCellInput(current, draft.row, draft.col).input) {
        next = adopt(applyCellInput(current, draft.row, draft.col, draft.value));
      }
      setEditing(null);
      setFormulaDraft(null);
      const target = nextCell(draft.row, draft.col, move);
      setSelection(readCell(next, target.row, target.col));
      const position = next.handle.cellPosition(next.info.activeSheet, target.row, target.col);
      const width = Math.max(1, (viewport.width - GRID_HEADER) / zoom);
      const height = Math.max(1, (viewport.height - GRID_HEADER) / zoom);
      setScroll((currentScroll) =>
        ensureVisible(
          position,
          CELL_WIDTH,
          CELL_HEIGHT,
          currentScroll,
          width,
          height,
          next.info.contentWidth,
          next.info.contentHeight,
        ),
      );
    },
    [adopt, editing, viewport.height, viewport.width, zoom],
  );

  const cancelEdit = useCallback(() => {
    setEditing(null);
    setFormulaDraft(null);
  }, []);

  const clearCell = useCallback(() => {
    const current = workbookRef.current;
    if (!current || !selection) return;
    if (readCellInput(current, selection.row, selection.col).input === '') return;
    const next = adopt(applyCellInput(current, selection.row, selection.col, ''));
    setSelection(readCell(next, selection.row, selection.col));
  }, [adopt, selection]);

  const undo = useCallback(() => {
    const current = flushEdit();
    if (!current) return;
    const next = adopt(undoWorkbook(current));
    if (selection) setSelection(readCell(next, selection.row, selection.col));
  }, [adopt, flushEdit, selection]);

  const redo = useCallback(() => {
    const current = flushEdit();
    if (!current) return;
    const next = adopt(redoWorkbook(current));
    if (selection) setSelection(readCell(next, selection.row, selection.col));
  }, [adopt, flushEdit, selection]);

  /* ---------- save ---------- */

  const save = useCallback(
    async (mode: 'save' | 'copy') => {
      const current = flushEdit();
      const target = saveTargetRef.current;
      if (!current || !target) return;
      setSaving(true);
      setStatus(null);
      try {
        const bytes = serializeWorkbook(current);
        const outcome = await writeXlsx({ bytes, target, overwrite: mode === 'save' });
        if (outcome.path) saveTargetRef.current = { ...target, path: outcome.path };
        if (outcome.kind === 'file') {
          savedVersionRef.current = current.handle.version();
          markDirty(false);
          setStatus('Saved');
        } else {
          // a copy has no handle to overwrite, but a brand-new workbook is now on disk
          if (!target.path) {
            savedVersionRef.current = current.handle.version();
            markDirty(false);
          }
          setStatus('Saved a copy');
        }
      } catch (reason) {
        setStatus(reason instanceof Error ? reason.message : String(reason));
      } finally {
        setSaving(false);
      }
    },
    [flushEdit, markDirty],
  );

  const requestNew = useCallback(() => {
    flushEdit();
    if (dirtyRef.current) setConfirmAction('new');
    else startNew();
  }, [flushEdit, startNew]);

  const requestOpen = useCallback(() => {
    flushEdit();
    if (dirtyRef.current) setConfirmAction('open');
    else void openAnother();
  }, [flushEdit, openAnother]);

  const confirmSave = useCallback(() => {
    const action = confirmAction;
    setConfirmAction(null);
    void save('save').then(() => {
      // a failed or conflicted save keeps the workbook open: the user decides there first
      if (dirtyRef.current) return;
      if (action === 'new') startNew();
      else void openAnother();
    });
  }, [confirmAction, openAnother, save, startNew]);

  const confirmDiscard = useCallback(() => {
    const action = confirmAction;
    setConfirmAction(null);
    if (action === 'new') startNew();
    else void openAnother();
  }, [confirmAction, openAnother, startNew]);

  /* ---------- selection / sheets ---------- */

  const select = useCallback(
    (row: number, col: number) => {
      const current = flushEdit() ?? workbookRef.current;
      if (!current) return;
      setSelection(readCell(current, row, col));
      setFormulaDraft(null);
    },
    [flushEdit],
  );

  const goSheet = useCallback(
    (index: number) => {
      const current = flushEdit() ?? workbookRef.current;
      if (!current || index === current.info.activeSheet) return;
      const next = activateSheet(current, index);
      workbookRef.current = next;
      setWorkbook(next);
      setScroll({ x: next.info.initialScrollX, y: next.info.initialScrollY });
      setSelection(readCell(next, 0, 0));
      setHitIndex(-1);
      setEditing(null);
      setFormulaDraft(null);
    },
    [flushEdit],
  );

  const stepToSheet = useCallback(
    (delta: number) => {
      const current = workbookRef.current;
      if (!current) return;
      goSheet(stepSheet(current.sheets, current.info.activeSheet, delta));
    },
    [goSheet],
  );

  const moveSelection = useCallback(
    (deltaRow: number, deltaCol: number) => {
      const current = workbookRef.current;
      if (!current) return;
      const row = Math.max(0, (selection?.row ?? 0) + deltaRow);
      const col = Math.max(0, (selection?.col ?? 0) + deltaCol);
      setSelection(readCell(current, row, col));
      const position = current.handle.cellPosition(current.info.activeSheet, row, col);
      const width = Math.max(1, (viewport.width - GRID_HEADER) / zoom);
      const height = Math.max(1, (viewport.height - GRID_HEADER) / zoom);
      setScroll((currentScroll) =>
        ensureVisible(
          position,
          CELL_WIDTH,
          CELL_HEIGHT,
          currentScroll,
          width,
          height,
          current.info.contentWidth,
          current.info.contentHeight,
        ),
      );
    },
    [selection, viewport.height, viewport.width, zoom],
  );

  const page = useCallback(
    (direction: 1 | -1) => {
      if (!workbook) return;
      const width = Math.max(1, (viewport.width - GRID_HEADER) / zoom);
      const height = Math.max(1, (viewport.height - GRID_HEADER) / zoom);
      setScroll((current) =>
        clampScroll(
          { x: current.x, y: current.y + direction * Math.max(40, height * 0.85) },
          workbook.info.contentWidth,
          workbook.info.contentHeight,
          width,
          height,
        ),
      );
    },
    [viewport.height, viewport.width, workbook, zoom],
  );

  const resetView = useCallback(() => {
    setZoom(1);
    if (workbook) setScroll({ x: workbook.info.initialScrollX, y: workbook.info.initialScrollY });
  }, [workbook]);

  /* ---------- find ---------- */

  const reveal = useCallback(
    (match: XlsxTextMatch) => {
      const current = flushEdit() ?? workbookRef.current;
      if (!current) return;
      const active = match.sheet === current.info.activeSheet ? current : activateSheet(current, match.sheet);
      if (active !== current) {
        workbookRef.current = active;
        setWorkbook(active);
      }
      const position = matchPosition(active, match);
      const width = Math.max(1, (viewport.width - GRID_HEADER) / zoom);
      const height = Math.max(1, (viewport.height - GRID_HEADER) / zoom);
      setScroll(revealScroll(position, active.info.contentWidth, active.info.contentHeight, width, height));
      setSelection(readCell(active, match.row, match.col));
    },
    [flushEdit, viewport.height, viewport.width, zoom],
  );

  const findStep = useCallback(
    (direction: 1 | -1) => {
      if (!workbook) return;
      const text = query.trim();
      if (text.length === 0) return;
      if (hitsQuery.current !== text || hits.current.length === 0) {
        hitsQuery.current = text;
        hits.current = searchWorkbook(workbook, text);
        setFound(hits.current.length);
        setHitIndex(-1);
      }
      const list = hits.current;
      if (list.length === 0) return;
      const base = hitIndex < 0 ? (direction > 0 ? -1 : 0) : hitIndex;
      const next = (base + direction + list.length) % list.length;
      setHitIndex(next);
      const match = list[next];
      if (match) reveal(match);
    },
    [hitIndex, query, reveal, workbook],
  );

  const onQuery = useCallback((value: string) => {
    setQuery(value);
    setFound(0);
    setHitIndex(-1);
    hits.current = [];
    hitsQuery.current = '';
  }, []);

  const onViewport = useCallback((width: number, height: number) => {
    setViewport((current) => (current.width === width && current.height === height ? current : { width, height }));
  }, []);

  const zoomIn = useCallback(() => setZoom((value) => stepZoom(value, 1)), []);
  const zoomOut = useCallback(() => setZoom((value) => stepZoom(value, -1)), []);

  // Ctrl + wheel re-lays the page at the new scale instead of scaling the app around it
  useEffect(() => onZoomRequest((direction) => (direction === 1 ? zoomIn() : zoomOut())), [zoomIn, zoomOut]);
  const toggleFind = useCallback(() => setFindOpen((open) => !open), []);
  const closeFind = useCallback(() => setFindOpen(false), []);

  // a tab closed over unsaved edits asks first; a browser may still ignore it inside an iframe
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  /* ---------- clipboard ---------- */

  useEffect(() => {
    const onCopy = (event: ClipboardEvent) => {
      if (isTypingTarget(event.target) || !selection) return;
      event.preventDefault();
      event.clipboardData?.setData('text/plain', toTsv([[selection.input || selection.text]]));
    };
    const onPaste = (event: ClipboardEvent) => {
      if (isTypingTarget(event.target) || !selection) return;
      const text = event.clipboardData?.getData('text/plain');
      const current = workbookRef.current;
      if (!text || !current) return;
      const edits = clipboardEdits(parseTsv(text), { row: selection.row, col: selection.col });
      if (edits.length === 0) return;
      event.preventDefault();
      adopt(applyCellBlock(current, edits));
    };
    window.addEventListener('copy', onCopy);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('copy', onCopy);
      window.removeEventListener('paste', onPaste);
    };
  }, [adopt, selection]);

  /* ---------- keyboard ---------- */

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isTypingTarget(event.target)) return;
      if (event.ctrlKey || event.metaKey) {
        const key = event.key.toLowerCase();
        if (key === 'f') {
          event.preventDefault();
          setFindOpen(true);
        } else if (key === 's') {
          event.preventDefault();
          void save('save');
        } else if (key === 'z') {
          event.preventDefault();
          if (event.shiftKey) redo();
          else undo();
        } else if (key === 'y') {
          event.preventDefault();
          redo();
        }
        if (event.key === 'PageDown') {
          event.preventDefault();
          stepToSheet(1);
        }
        if (event.key === 'PageUp') {
          event.preventDefault();
          stepToSheet(-1);
        }
        return;
      }
      switch (event.key) {
        case '+':
        case '=':
          event.preventDefault();
          zoomIn();
          break;
        case '-':
          event.preventDefault();
          zoomOut();
          break;
        case '0':
          event.preventDefault();
          resetView();
          break;
        case 'f':
        case 'F':
          event.preventDefault();
          fullscreen.toggle();
          break;
        case 'ArrowUp':
          event.preventDefault();
          moveSelection(-1, 0);
          break;
        case 'ArrowDown':
          event.preventDefault();
          moveSelection(1, 0);
          break;
        case 'ArrowLeft':
          event.preventDefault();
          moveSelection(0, -1);
          break;
        case 'ArrowRight':
          event.preventDefault();
          moveSelection(0, 1);
          break;
        case 'PageDown':
          event.preventDefault();
          page(1);
          break;
        case 'PageUp':
          event.preventDefault();
          page(-1);
          break;
        case 'Home':
          event.preventDefault();
          select(0, 0);
          break;
        case 'Enter':
          event.preventDefault();
          moveSelection(event.shiftKey ? -1 : 1, 0);
          break;
        case 'Tab':
          event.preventDefault();
          moveSelection(0, event.shiftKey ? -1 : 1);
          break;
        case 'F2':
          event.preventDefault();
          if (selection) beginEditAt(selection.row, selection.col);
          break;
        case 'Delete':
        case 'Backspace':
          event.preventDefault();
          clearCell();
          break;
        case 'Escape':
          event.preventDefault();
          if (editing) cancelEdit();
          else closeFind();
          break;
        default:
          if (selection && event.key.length === 1 && !event.altKey && !event.isComposing) {
            event.preventDefault();
            beginEditAt(selection.row, selection.col, event.key);
          }
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    beginEditAt,
    cancelEdit,
    clearCell,
    closeFind,
    editing,
    fullscreen,
    moveSelection,
    page,
    redo,
    resetView,
    save,
    select,
    selection,
    stepToSheet,
    undo,
    zoomIn,
    zoomOut,
  ]);

  /* ---------- the edit surface the shells render ---------- */

  const formula = editing
    ? editing.value
    : formulaDraft ?? selection?.input ?? '';

  const formulaChange = useCallback(
    (value: string) => {
      if (editing) setEditing({ ...editing, value });
      else setFormulaDraft(value);
    },
    [editing],
  );

  const formulaCommit = useCallback(() => {
    const current = workbookRef.current;
    if (!current || !selection || formulaDraft === null) return;
    let next = current;
    if (formulaDraft !== readCellInput(current, selection.row, selection.col).input) {
      next = adopt(applyCellInput(current, selection.row, selection.col, formulaDraft));
    }
    setFormulaDraft(null);
    const target = nextCell(selection.row, selection.col, 'down');
    setSelection(readCell(next, target.row, target.col));
  }, [adopt, formulaDraft, selection]);

  const formulaCancel = useCallback(() => {
    if (editing) cancelEdit();
    else setFormulaDraft(null);
  }, [cancelEdit, editing]);

  const editApi: EditApi = {
    dirty,
    saving,
    status,
    editing,
    formula,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    confirmAction,
    onNew: requestNew,
    onSave: () => void save('save'),
    onSaveCopy: () => void save('copy'),
    onUndo: undo,
    onRedo: redo,
    onFormulaChange: formulaChange,
    onFormulaCommit: formulaCommit,
    onFormulaCancel: formulaCancel,
    onBeginEdit: beginEditAt,
    onEditChange: (value) => setEditing((draft) => (draft ? { ...draft, value } : draft)),
    onEditCommit: commitEdit,
    onEditCancel: cancelEdit,
    onConfirmSave: confirmSave,
    onConfirmDiscard: confirmDiscard,
    onConfirmCancel: () => setConfirmAction(null),
  };

  if (!book) {
    return (
      <div className="lb-root" ref={rootRef}>
        <EmptyState
          tone={error !== null ? 'error' : 'prompt'}
          title={error !== null ? 'Could not read this file' : 'Open a spreadsheet'}
          body={
            error ?? (
              <>
                An <code>.xlsx</code> or <code>.xlsm</code> file. Sheets are laid out and formulas are
                calculated on this device — nothing is uploaded. The old binary <code>.xls</code> format
                is not supported; save it as <code>.xlsx</code> first.
              </>
            )
          }
          action={{
            label: error !== null ? 'Try another file' : 'Choose a file',
            onClick: () => void openAnother(),
            busy: opening,
          }}
        />
      </div>
    );
  }

  const shellProps: WorkbookShellProps = {
    name: book.name,
    workbook,
    zoom,
    scroll,
    viewport,
    selection,
    busy: busy || opening,
    error,
    fullscreen,
    rootRef,
    find: { open: findOpen, query, found, index: hitIndex },
    edit: editApi,
    onOpen: () => void requestOpen(),
    onZoomIn: zoomIn,
    onZoomOut: zoomOut,
    onResetZoom: resetView,
    onToggleFind: toggleFind,
    onQuery,
    onFindStep: findStep,
    onCloseFind: closeFind,
    onScroll: setScroll,
    onViewport,
    onSelect: select,
    onSheet: goSheet,
    onStepSheet: stepToSheet,
    onPaintError: (message) => setError(message),
  };

  return mobile ? <ExcelMobileShell {...shellProps} /> : <WorkbookShell {...shellProps} />;
}
