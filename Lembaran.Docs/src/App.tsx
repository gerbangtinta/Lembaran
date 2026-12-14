import { useCallback, useEffect, useRef, useState } from 'react';
import { readSource, type DocumentSource } from '@lembaran/framework';
import { EmptyState, onZoomRequest, useFullscreen, useIsMobile } from '@lembaran/ui';
import {
  effectiveParagraph,
  type DocxImageBlock,
  type DocxParagraphStyle,
  type DocxRunStyle,
  type DocxEngineSession,
  type TextMeasurer,
} from './engine';
import { OPEN_DOCX_MIME, openFromDisk } from './feature/open';
import {
  applyParagraphStyle,
  applyRunStyle,
  applyStylePreset,
  forceSaveToDrive,
  insertionIndex,
  prepareImageFile,
  SaveConflictError,
  setTargetText,
  targetText,
  writeDocx,
  type SaveTarget,
  type StylePreset,
} from './feature/edit';
import {
  defaultParagraphOnPage,
  disposeImageCache,
  findPageForTarget,
  layoutPageWidth,
  loadDocxImages,
  openDocx,
  paragraphForTarget,
  rulerMetrics,
  styleSnapshot,
  type DocxImages,
  type DocsTarget,
  type ImageCache,
  type RulerMetrics,
  type FontSnapshot,
} from './feature/render';
import { findLayoutHits, stepHit as nextHit } from './feature/find';
import { fitZoom, stepZoom } from './feature/zoom';
import type { DocsRibbonProps, SelectedImageInfo, SelectedTableInfo } from './presentations/component/DocsRibbon';
import { DocsShell } from './presentations/layout/DocsShell';
import type { EditState } from './presentations/layout/viewport/DocsPage';
import { DocsMobileShell } from './presentations/mobile/DocsMobileShell';
import type { DocxDocumentLayout } from './engine';

interface Props {
  source?: DocumentSource | null;
}

function selectionExists(session: DocxEngineSession, target: DocsTarget): boolean {
  if (target.kind === 'paragraph') return session.findParagraph(target.blockId) !== undefined;
  if (target.kind === 'image') {
    const block = session.getBlock(target.blockId);
    return block?.kind === 'image';
  }
  const table = session.getTable(target.tableId);
  return Boolean(table?.rows[target.row]?.cells[target.col]);
}

function tableInfoFor(session: DocxEngineSession, target: DocsTarget | null): SelectedTableInfo | null {
  if (target?.kind !== 'tableCell') return null;
  const table = session.getTable(target.tableId);
  const row = table?.rows[target.row];
  const cell = row?.cells[target.col];
  if (!table || !row || !cell) return null;
  return {
    tableId: target.tableId,
    row: target.row,
    col: target.col,
    rowIsHeader: Boolean(row.header),
    ...(cell.fill ? { cellFill: cell.fill } : {}),
  };
}

function imageInfoFor(session: DocxEngineSession, target: DocsTarget | null): SelectedImageInfo | null {
  if (target?.kind !== 'image') return null;
  const block = session.getBlock(target.blockId);
  if (!block || block.kind !== 'image') return null;
  return {
    blockId: block.id,
    placement: block.placement ?? 'inline',
    widthIn: block.widthIn,
    heightIn: block.heightIn,
    xIn: block.xIn ?? 0,
    yIn: block.yIn ?? 0,
    rotationDeg: block.rotationDeg ?? 0,
    crop: block.crop ?? { left: 0, top: 0, right: 0, bottom: 0 },
  };
}

export function DocsApp({ source = null }: Props) {
  const [current, setCurrent] = useState<DocumentSource | null>(source);
  const [session, setSession] = useState<DocxEngineSession | null>(null);
  const [layout, setLayout] = useState<DocxDocumentLayout | null>(null);
  const [images, setImages] = useState<DocxImages>(() => new Map());
  const [page, setPage] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [fit, setFit] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [hitIndex, setHitIndex] = useState(0);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [editMode, setEditMode] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [selection, setSelection] = useState<DocsTarget | null>(null);
  const [editing, setEditing] = useState<EditState | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const paperRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const loadToken = useRef(0);
  const sessionRef = useRef<DocxEngineSession | null>(null);
  const measurerRef = useRef<TextMeasurer | null>(null);
  const imageCacheRef = useRef<ImageCache>(new Map());
  const saveTargetRef = useRef<SaveTarget | null>(null);

  const mobile = useIsMobile();
  const fullscreen = useFullscreen(rootRef);

  const pages = layout?.pages.length ?? 0;
  const pageWidth = layoutPageWidth(layout);

  useEffect(() => {
    if (!current) return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    const update = () => setViewportWidth(viewport.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [current]);

  useEffect(() => {
    if (!current) return;
    const token = (loadToken.current += 1);
    setBusy(true);
    setError(null);
    setLayout(null);
    setSession(null);
    setImages(new Map());
    setPage(0);
    setQuery('');
    setHitIndex(0);
    setSelection(null);
    setEditing(null);
    setEditMode(false);
    setDirty(false);
    setStatus(null);
    setConflict(false);

    const run = async () => {
      const bytes = current.kind === 'bytes' ? current.bytes : await readSource(current.path);
      if (token !== loadToken.current) return;
      const opened = await openDocx(bytes);
      if (token !== loadToken.current) return;
      disposeImageCache(imageCacheRef.current);
      const decoded = await loadDocxImages(opened.session, imageCacheRef.current);
      if (token !== loadToken.current) return;
      sessionRef.current = opened.session;
      measurerRef.current = opened.measurer;
      saveTargetRef.current = {
        path: current.kind === 'opfs' ? current.path : '',
        name: current.name,
        mime: current.mime ?? OPEN_DOCX_MIME,
      };
      setSession(opened.session);
      setLayout(opened.layout);
      setImages(decoded);
      setBusy(false);
    };

    void run().catch((reason: unknown) => {
      if (token !== loadToken.current) return;
      setBusy(false);
      setError(reason instanceof Error ? reason.message : String(reason));
    });
    return () => {
      loadToken.current += 1;
    };
  }, [current]);

  useEffect(
    () => () => {
      disposeImageCache(imageCacheRef.current);
    },
    [],
  );

  useEffect(() => {
    if (!fit || pageWidth <= 0 || viewportWidth <= 0) return;
    setZoom(fitZoom(viewportWidth, pageWidth));
  }, [fit, pageWidth, viewportWidth]);

  const open = useCallback(async () => {
    setOpening(true);
    setError(null);
    try {
      const opened = await openFromDisk();
      if (!opened) return;
      setCurrent({ kind: 'opfs', path: opened.path, name: opened.name, mime: opened.mime });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setOpening(false);
    }
  }, []);

  const zoomIn = useCallback(() => {
    setFit(false);
    setZoom((value) => stepZoom(value, 1));
  }, []);

  const zoomOut = useCallback(() => {
    setFit(false);
    setZoom((value) => stepZoom(value, -1));
  }, []);

  useEffect(() => onZoomRequest((direction) => (direction === 1 ? zoomIn() : zoomOut())), [zoomIn, zoomOut]);

  const fitNow = useCallback(() => setFit(true), []);

  const goToPage = useCallback((index: number) => {
    const paper = paperRef.current;
    const section = paper?.querySelectorAll<HTMLElement>('section.docs-page')[index];
    section?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    setPage(index);
  }, []);

  const stepPage = useCallback(
    (delta: 1 | -1) => {
      const next = Math.min(Math.max(0, page + delta), Math.max(0, pages - 1));
      goToPage(next);
    },
    [goToPage, page, pages],
  );

  const closeFind = useCallback(() => {
    setFindOpen(false);
    setQuery('');
    setHitIndex(0);
  }, []);

  const applyQuery = useCallback((value: string) => {
    setQuery(value);
    setHitIndex(0);
  }, []);

  // Bring the active find hit into view whenever it changes (or after a re-layout re-paints it).
  useEffect(() => {
    if (!findOpen || query.length === 0) return;
    const mark = paperRef.current?.querySelector('mark.docs-hit-active');
    mark?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [findOpen, hitIndex, query, layout]);

  useEffect(() => {
    if (!layout) return;
    setPage((value) => Math.min(value, Math.max(0, layout.pages.length - 1)));
  }, [layout]);

  const refreshAfterEdit = useCallback((s: DocxEngineSession, measurer: TextMeasurer) => {
    setLayout(s.paginate({ measurer }));
    setSelection((value) => (value && selectionExists(s, value) ? value : null));
    void loadDocxImages(s, imageCacheRef.current).then((nextImages) => {
      if (sessionRef.current === s) setImages(nextImages);
    });
  }, []);

  const edit = useCallback(
    (mutator: (s: DocxEngineSession) => boolean | void) => {
      const s = sessionRef.current;
      const measurer = measurerRef.current;
      if (!s || !measurer) return;
      const result = mutator(s);
      if (result === false) return;
      setDirty(true);
      setStatus(null);
      refreshAfterEdit(s, measurer);
    },
    [refreshAfterEdit],
  );

  const save = useCallback(async (mode: 'save' | 'copy' | 'replace-drive') => {
    const s = sessionRef.current;
    const target = saveTargetRef.current;
    if (!s || !target) return;
    setSaving(true);
    setStatus(null);
    try {
      const bytes = await s.save();
      const outcome =
        mode === 'replace-drive'
          ? await forceSaveToDrive({ bytes, target })
          : await writeDocx({ bytes, target, overwrite: mode === 'save' });
      if (outcome.path) saveTargetRef.current = { ...target, path: outcome.path };
      if (outcome.kind === 'file') {
        setDirty(false);
        setConflict(false);
        setStatus('Saved');
      } else {
        setStatus('Saved a copy');
      }
    } catch (reason) {
      if (reason instanceof SaveConflictError) {
        setConflict(true);
        setStatus(null);
      } else {
        setStatus(reason instanceof Error ? reason.message : String(reason));
      }
    } finally {
      setSaving(false);
    }
  }, []);

  const toggleEdit = () => {
    if (editMode) {
      setEditing(null);
      setSelection(null);
    }
    setEditMode(!editMode);
  };

  const startEdit = (target: DocsTarget) => {
    const s = sessionRef.current;
    if (!s || target.kind === 'image') return;
    setSelection(target);
    setEditing({ target, value: targetText(s, target) });
  };

  const commitEdit = (value: string) => {
    const state = editing;
    const s = sessionRef.current;
    setEditing(null);
    if (!state || !s) return;
    if (targetText(s, state.target) === value) return;
    edit((sess) => setTargetText(sess, state.target, value));
  };

  const changeEdit = (value: string) => {
    setEditing((value0) => (value0 ? { ...value0, value } : value0));
  };

  const goToHeading = (blockId: string) => {
    const s = sessionRef.current;
    if (!s || !layout) return;
    const target: DocsTarget = { kind: 'paragraph', blockId };
    const pageIndex = findPageForTarget(layout, target);
    if (pageIndex >= 0) goToPage(pageIndex);
    if (editMode) setSelection(target);
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (event.ctrlKey || event.metaKey) {
        const key = event.key.toLowerCase();
        if (key === 'f') {
          event.preventDefault();
          setFindOpen(true);
        } else if (key === 's') {
          event.preventDefault();
          void save('save');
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
          fitNow();
          break;
        case 'f':
        case 'F':
          event.preventDefault();
          fullscreen.toggle();
          break;
        case 'ArrowRight':
        case 'PageDown':
          event.preventDefault();
          stepPage(1);
          break;
        case 'ArrowLeft':
        case 'PageUp':
          event.preventDefault();
          stepPage(-1);
          break;
        case 'Escape':
          closeFind();
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closeFind, fitNow, fullscreen, save, stepPage, zoomIn, zoomOut]);

  if (!current) {
    return (
      <div className="lb-root" ref={rootRef}>
        <EmptyState
          tone={error !== null ? 'error' : 'prompt'}
          title={error !== null ? 'Could not read this file' : 'Open a Word document'}
          body={
            error ?? (
              <>
                A <code>.docx</code> file. It is read and edited here, on this device â€” nothing is uploaded
                and untouched parts of the file are preserved when you save.
              </>
            )
          }
          action={{
            label: error !== null ? 'Try another file' : 'Choose a file',
            onClick: () => void open(),
            busy: opening,
          }}
        />
      </div>
    );
  }

  // Derived view data â€” recomputed whenever `layout` is a fresh object after an edit.
  const model = session?.model ?? null;
  const outline = session && layout ? session.getOutline() : [];
  const snapshot: FontSnapshot | null = session ? styleSnapshot(session.model, paragraphForTarget(session.model, selection)) : null;
  const selectedTable = session ? tableInfoFor(session, selection) : null;
  const selectedImage = session ? imageInfoFor(session, selection) : null;
  const selectionPage = layout ? findPageForTarget(layout, selection) : -1;
  const rulerPageIndex = layout ? (selectionPage >= 0 ? selectionPage : page) : 0;
  const rulerPage = layout?.pages[Math.min(rulerPageIndex, Math.max(0, pages - 1))] ?? null;
  const rulerParagraph =
    session && layout
      ? selection && selection.kind !== 'image'
        ? paragraphForTarget(session.model, selection)
        : defaultParagraphOnPage(session.model, layout, page)
      : null;
  const ruler: RulerMetrics | null = rulerPage ? rulerMetrics(rulerPage, rulerParagraph) : null;
  const activeBlockId = selection?.kind === 'paragraph' ? selection.blockId : null;
  const editBusy = busy || opening;
  const findHits = layout && query.length > 0 ? findLayoutHits(layout, query) : [];
  const activeHit = findHits.length > 0 ? Math.min(hitIndex, findHits.length - 1) : -1;
  const stepHit = (direction: 1 | -1) => {
    if (findHits.length === 0) return;
    setHitIndex(nextHit(hitIndex, findHits.length, direction));
  };

  // Ribbon actions
  const onRunStyle = (patch: Partial<DocxRunStyle>) => {
    edit((s) => (selection ? applyRunStyle(s, selection, patch) : false));
  };
  const onParagraphStyle = (patch: Partial<DocxParagraphStyle>) => {
    edit((s) => (selection ? applyParagraphStyle(s, selection, patch) : false));
  };
  const onStylePreset = (preset: StylePreset) => {
    edit((s) => (selection ? applyStylePreset(s, selection, preset) : false));
  };
  const currentSpacing = () => {
    const s = sessionRef.current;
    if (!s || !selection) return {};
    const paragraph = paragraphForTarget(s.model, selection);
    return paragraph ? (effectiveParagraph(paragraph).spacing ?? {}) : {};
  };
  const onLineSpacing = (line: number) => {
    const spacing = { ...currentSpacing(), line, lineRule: 'auto' as const };
    edit((s) => (selection ? applyParagraphStyle(s, selection, { spacing }) : false));
  };
  const onSpaceAfter = (pt: number | undefined) => {
    const existing = currentSpacing();
    const spacing: NonNullable<DocxParagraphStyle['spacing']> = { ...existing };
    if (pt === undefined) delete spacing.afterPt;
    else spacing.afterPt = pt;
    edit((s) => (selection ? applyParagraphStyle(s, selection, { spacing }) : false));
  };
  const onIndent = (deltaTwips: number) => {
    const s = sessionRef.current;
    if (!s || !selection) return;
    const paragraph = paragraphForTarget(s.model, selection);
    if (!paragraph) return;
    const currentRuler = effectiveParagraph(paragraph).ruler ?? {};
    const nextRuler = { ...currentRuler, leftIndentTwips: Math.max(0, (currentRuler.leftIndentTwips ?? 0) + deltaTwips) };
    edit((sess) => applyParagraphStyle(sess, selection, { ruler: nextRuler }));
  };
  const onInsertTable = (rows: number, cols: number) => {
    edit((s) => {
      const atIndex = insertionIndex(s, selection);
      const table = s.createTableGrid(rows, cols, { headerRow: true, atIndex });
      const id = s.insertTable(table, atIndex);
      setSelection({ kind: 'tableCell', tableId: id, row: 0, col: 0 });
      return true;
    });
  };
  const onInsertImage = (file: File) => {
    void (async () => {
      const s = sessionRef.current;
      if (!s) return;
      try {
        const prepared = await prepareImageFile(s, file);
        let createdId = '';
        edit((sess) => {
          createdId = sess.insertImage(
            {
              dataUrl: prepared.dataUrl,
              widthIn: prepared.widthIn,
              heightIn: prepared.heightIn,
              alt: prepared.name,
              placement: 'inline',
            },
            insertionIndex(sess, selection),
          );
          return true;
        });
        if (createdId) setSelection({ kind: 'image', blockId: createdId });
      } catch (reason) {
        setStatus(reason instanceof Error ? reason.message : String(reason));
      }
    })();
  };
  const cellSelection = () => (selection?.kind === 'tableCell' ? selection : null);
  const onTableRow = (where: 'above' | 'below') => {
    const cell = cellSelection();
    if (!cell) return;
    edit((s) => {
      const row = s.insertTableRow(cell.tableId, cell.row, where);
      if (row === null) return false;
      setSelection({ kind: 'tableCell', tableId: cell.tableId, row, col: cell.col });
      return true;
    });
  };
  const onTableDeleteRow = () => {
    const cell = cellSelection();
    if (!cell) return;
    edit((s) => {
      const ok = s.deleteTableRow(cell.tableId, cell.row);
      if (!ok) return false;
      const table = s.getTable(cell.tableId);
      if (table) setSelection({ kind: 'tableCell', tableId: cell.tableId, row: Math.min(cell.row, table.rows.length - 1), col: cell.col });
      return true;
    });
  };
  const onTableCol = (where: 'left' | 'right') => {
    const cell = cellSelection();
    if (!cell) return;
    edit((s) => {
      const ok = s.insertTableColumn(cell.tableId, cell.col, where);
      if (!ok) return false;
      setSelection({
        kind: 'tableCell',
        tableId: cell.tableId,
        row: cell.row,
        col: where === 'left' ? cell.col + 1 : cell.col,
      });
      return true;
    });
  };
  const onTableDeleteCol = () => {
    const cell = cellSelection();
    if (!cell) return;
    edit((s) => {
      const ok = s.deleteTableColumn(cell.tableId, cell.col);
      if (!ok) return false;
      const table = s.getTable(cell.tableId);
      const maxCol = table ? Math.max(0, (table.colWidthsTwips?.length ?? table.rows[0]?.cells.length ?? 1) - 1) : 0;
      setSelection({ kind: 'tableCell', tableId: cell.tableId, row: cell.row, col: Math.min(cell.col, maxCol) });
      return true;
    });
  };
  const onToggleHeader = () => {
    const cell = cellSelection();
    if (!cell) return;
    edit((s) => s.toggleHeaderRow(cell.tableId, cell.row));
  };
  const onMergeRight = () => {
    const cell = cellSelection();
    if (!cell) return;
    edit((s) => s.mergeCellsRight(cell.tableId, cell.row, cell.col));
  };
  const onCellFill = (color: string) => {
    const cell = cellSelection();
    if (!cell) return;
    edit((s) => s.setCellFill(cell.tableId, cell.row, cell.col, color || undefined));
  };
  const onImagePatch = (patch: Partial<Omit<DocxImageBlock, 'kind' | 'id'>>) => {
    edit((s) => (selection?.kind === 'image' ? s.updateImage(selection.blockId, patch) : false));
  };
  const onDeleteImage = () => {
    edit((s) => {
      if (selection?.kind !== 'image') return false;
      const ok = s.deleteBlock(selection.blockId);
      if (ok) setSelection(null);
      return ok;
    });
  };

  const ribbon: DocsRibbonProps = {
    snapshot,
    selectedTable,
    selectedImage,
    onRunStyle,
    onParagraphStyle,
    onStylePreset,
    onLineSpacing,
    onSpaceAfter,
    onIndent,
    onInsertTable,
    onInsertImage,
    onTableRow,
    onTableDeleteRow,
    onTableCol,
    onTableDeleteCol,
    onToggleHeader,
    onMergeRight,
    onCellFill,
    onImagePatch,
    onDeleteImage,
  };

  if (mobile) {
    return (
      <DocsMobileShell
        name={current.name}
        zoom={zoom}
        page={page}
        pages={pages}
        busy={editBusy}
        error={error}
        findOpen={findOpen}
        query={query}
        hits={findHits.length}
        hitIndex={activeHit}
        findHits={findHits}
        activeHit={activeHit}
        layout={layout}
        model={model}
        images={images}
        rootRef={rootRef}
        paperRef={paperRef}
        viewportRef={viewportRef}
        onZoomIn={zoomIn}
        onZoomOut={zoomOut}
        onFit={fitNow}
        onFind={(openFind) => (openFind ? setFindOpen(true) : closeFind())}
        onQuery={applyQuery}
        onStep={stepHit}
        onScrollPage={setPage}
      />
    );
  }

  return (
    <DocsShell
      name={current.name}
      zoom={zoom}
      page={page}
      pages={pages}
      busy={editBusy}
      error={error}
      findOpen={findOpen}
      query={query}
      hits={findHits.length}
      hitIndex={activeHit}
      fullscreen={fullscreen}
      editMode={editMode}
      dirty={dirty}
      saving={saving}
      status={status}
      conflict={conflict}
      outlineOpen={outlineOpen}
      outline={outline}
      activeBlockId={activeBlockId}
      layout={layout}
      model={model}
      images={images}
      selection={selection}
      editing={editing}
      ruler={ruler}
      findHits={findHits}
      activeHit={activeHit}
      snapshot={snapshot}
      ribbon={ribbon}
      rootRef={rootRef}
      paperRef={paperRef}
      viewportRef={viewportRef}
      onOpen={() => void open()}
      onZoomIn={zoomIn}
      onZoomOut={zoomOut}
      onFit={fitNow}
      onPage={stepPage}
      onFind={(openFind) => (openFind ? setFindOpen(true) : closeFind())}
      onToggleEdit={toggleEdit}
      onSave={() => void save('save')}
      onSaveCopy={() => void save('copy')}
      onReplaceDrive={() => void save('replace-drive')}
      onDismissConflict={() => setConflict(false)}
      onToggleOutline={() => setOutlineOpen((openOutline) => !openOutline)}
      onOutlineGo={goToHeading}
      onOutlineClose={() => setOutlineOpen(false)}
      onQuery={applyQuery}
      onStep={stepHit}
      onScrollPage={setPage}
      onSelect={setSelection}
      onStartEdit={startEdit}
      onCommitEdit={commitEdit}
      onCancelEdit={() => setEditing(null)}
      onChangeEdit={changeEdit}
    />
  );
}
