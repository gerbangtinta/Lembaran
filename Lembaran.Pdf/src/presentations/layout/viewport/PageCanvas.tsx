import { Surface } from '@lembaran/ui';
import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, PdfRenderClient, TextPiece } from '../../../feature/open';
import { textPieces } from '../../../feature/open';
import type { AnnotationsState } from '../../../feature/annotate';
import {
  TILE_PX,
  baseRenderScale,
  needsTiling,
  surfaceBackingSize,
  visibleTiles,
  type TileSpec,
} from '../../../feature/zoom';
import { AnnotationLayer } from './AnnotationLayer';
import { EditLayer, type EditTool, type ItemBox, type PendingPlacement } from './EditLayer';
import type { EditItem, NewEditItem } from '../../../storage/edits';
import { createGpuTileSurface, type GpuTileSurface } from './gpuSurface';
import { paintTextLayer } from './TextLayer';

interface Props {
  doc: PDFDocumentProxy;
  renderer: PdfRenderClient;
  pageNumber: number;
  scale: number;
  annotations: AnnotationsState;
  /** the reader's own quarter turn for this page, applied to the pixels and the text runs alike */
  rotation?: 0 | 90 | 180 | 270;
  edit: EditSurface;
  /** the find term: matching runs are marked so a hit can be seen, not just counted */
  searchQuery?: string;
  /** true when this page is the currently visible page (gets Priority 0 ahead of neighbors) */
  isPrimary?: boolean;
  /** scroll container used to cull high-res GPU tiles to the visible region */
  scrollContainerRef?: { current: HTMLDivElement | null };
}

/** What the placed items need from the reader, gathered so the page does not carry nine more props. */
export interface EditSurface {
  tool: EditTool;
  color: string;
  selectedId: string | null;
  /** a picture waiting for a click, when the reader picked one */
  pending: PendingPlacement | null;
  itemsOn(source: number | null, blankId?: string): readonly EditItem[];
  create(item: NewEditItem): void;
  updateItem(id: string, box: ItemBox): void;
  removeItem(id: string): void;
  editText(item: Extract<EditItem, { kind: 'text' }>): void;
  /** a run of the page's own text, edited inline on the page */
  commitRun(source: number, run: TextPiece, text: string): void;
  placePending(box: ItemBox, source: number | null, blankId?: string): void;
  placeText(point: { x: number; y: number }, source: number | null, blankId?: string): void;
  select(id: string | null): void;
}

const TILE_SETTLE_MS = 30;

function isCancelledError(reason: unknown): boolean {
  return (
    typeof reason === 'object' &&
    reason !== null &&
    'name' in reason &&
    (reason as { name?: unknown }).name === 'RenderingCancelledException'
  );
}

/** One page: off-main-thread worker rasterization, WebGPU/WebGL2 tile compositor, DOM text overlay. */
export function PageCanvas({
  doc,
  renderer,
  pageNumber,
  scale,
  annotations,
  rotation = 0,
  edit,
  searchQuery = '',
  isPrimary = true,
  scrollContainerRef,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<Promise<GpuTileSurface> | null>(null);
  /** remembers the last base texture uploaded so zooming reuses it immediately without flashing blank */
  const baseCacheRef = useRef<{ key: string; scale: number } | null>(null);
  /** the page's own runs, in the same normalised space a replacement is recorded in */
  const [runs, setRuns] = useState<TextPiece[]>([]);
  const [activeRun, setActiveRun] = useState<{ index: number; run: TextPiece; value: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Acquire one GPU tile surface per mounted page canvas and release its VRAM cleanly on unmount.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let disposed = false;
    const promise = createGpuTileSurface(canvas);
    surfaceRef.current = promise;
    baseCacheRef.current = null;

    return () => {
      disposed = true;
      surfaceRef.current = null;
      baseCacheRef.current = null;
      void promise.then((surface) => {
        if (disposed) surface.destroy();
      });
    };
  }, []);

  // Render the capped base preview in the worker, update cached text layer, and stream visible GPU tiles.
  useEffect(() => {
    let cancelled = false;
    let activeJob: { cancel(): void } | null = null;
    let settleTimer = 0;
    let tileBatchId = 0;
    let cleanupScroll: (() => void) | null = null;

    setError(null);

    void (async () => {
      try {
        const surfacePromise = surfaceRef.current;
        const canvas = canvasRef.current;
        if (!surfacePromise || !canvas) return;

        const [surface, page] = await Promise.all([surfacePromise, doc.getPage(pageNumber)]);
        if (cancelled) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const paper = page.getViewport({ scale: 1, rotation });
        const targetScale = scale * dpr;
        const tiling = needsTiling(paper.width, paper.height, targetScale);
        const baseScale = baseRenderScale(paper.width, paper.height, targetScale);
        const baseViewport = page.getViewport({ scale: baseScale, rotation });
        const baseW = Math.max(1, Math.floor(baseViewport.width));
        const baseH = Math.max(1, Math.floor(baseViewport.height));

        // When not tiling, snap backing store and CSS size to the exact integer baseViewport
        // pixels (baseW / dpr) so texels map 1:1 to device pixels with zero resampling blur.
        const cssW = tiling ? paper.width * scale : baseW / dpr;
        const cssH = tiling ? paper.height * scale : baseH / dpr;
        const backing = tiling ? surfaceBackingSize(cssW, cssH, dpr) : { width: baseW, height: baseH };

        surface.resize(backing.width, backing.height, cssW, cssH);
        surface.clearTiles();

        const baseKey = `${pageNumber}:${rotation}`;
        const cachedBase = baseCacheRef.current;
        const exactBase =
          cachedBase && cachedBase.key === baseKey && Math.abs(cachedBase.scale - baseScale) < 0.001;

        if (exactBase) {
          surface.render();
        } else {
          // Draw any existing base texture immediately as a smooth preview while the exact render runs.
          if (cachedBase && cachedBase.key === baseKey) {
            surface.render();
          }
          const job = renderer.render({
            priority: isPrimary ? 0 : 2,
            kind: 'base',
            pageNumber,
            scale: baseScale,
            rotation,
            width: baseW,
            height: baseH,
          });
          activeJob = job;
          const bitmap = await job.promise;
          activeJob = null;
          if (cancelled) {
            if (typeof ImageBitmap !== 'undefined' && bitmap instanceof ImageBitmap) bitmap.close();
            return;
          }
          surface.setBase(bitmap);
          baseCacheRef.current = { key: baseKey, scale: baseScale };
          surface.render();
        }

        // High-res GPU tiling: schedule immediately after base render (before textPieces) so zooming
        // on desktop paints crisp tiles without waiting for a scroll or text extraction.
        if (tiling) {
          const fullViewport = page.getViewport({ scale: targetScale, rotation });
          const fullW = Math.max(1, Math.floor(fullViewport.width));
          const fullH = Math.max(1, Math.floor(fullViewport.height));

          const computeVisible = (): TileSpec[] => {
            const el = canvasRef.current;
            if (!el) return [];
            const rect = el.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) return [];
            const scroller = scrollContainerRef?.current;
            const view = scroller
              ? scroller.getBoundingClientRect()
              : { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
            return visibleTiles(
              fullW,
              fullH,
              {
                left: (view.left - rect.left) / rect.width,
                top: (view.top - rect.top) / rect.height,
                right: (view.right - rect.left) / rect.width,
                bottom: (view.bottom - rect.top) / rect.height,
              },
              TILE_PX,
              0,
            );
          };

          const renderVisibleTiles = async (batchId: number) => {
            const needed = computeVisible().filter((tile) => !surface.hasTile(tile.key));
            for (const tile of needed) {
              if (cancelled || batchId !== tileBatchId) return;
              const job = renderer.render({
                priority: 1,
                kind: 'tile',
                pageNumber,
                scale: targetScale,
                rotation,
                width: tile.width,
                height: tile.height,
                transform: [1, 0, 0, 1, -tile.x, -tile.y],
              });
              activeJob = job;
              try {
                const bitmap = await job.promise;
                activeJob = null;
                if (cancelled || batchId !== tileBatchId) {
                  if (typeof ImageBitmap !== 'undefined' && bitmap instanceof ImageBitmap) bitmap.close();
                  return;
                }
                surface.setTile(tile.key, tile, bitmap);
                surface.render();
              } catch (reason) {
                activeJob = null;
                if (isCancelledError(reason) || cancelled || batchId !== tileBatchId) return;
                throw reason;
              }
            }
          };

          const scheduleTiles = () => {
            if (cancelled) return;
            if (settleTimer !== 0) window.clearTimeout(settleTimer);
            tileBatchId += 1;
            activeJob?.cancel();
            const batchId = tileBatchId;
            settleTimer = window.setTimeout(() => {
              settleTimer = 0;
              if (cancelled || batchId !== tileBatchId) return;
              void renderVisibleTiles(batchId).catch((reason) => {
                if (!cancelled && !isCancelledError(reason)) {
                  setError(reason instanceof Error ? reason.message : String(reason));
                }
              });
            }, TILE_SETTLE_MS);
          };

          const scroller = scrollContainerRef?.current;
          if (scroller) {
            scroller.addEventListener('scroll', scheduleTiles, { passive: true });
            window.addEventListener('resize', scheduleTiles, { passive: true });
            cleanupScroll = () => {
              scroller.removeEventListener('scroll', scheduleTiles);
              window.removeEventListener('resize', scheduleTiles);
            };
          }
          scheduleTiles();
        }

        // Update the invisible DOM text overlay (getTextContent is cached once per page in engine.ts).
        const pieces = await textPieces(page, scale, rotation);
        if (cancelled || !textRef.current) return;
        setRuns(pieces);
        paintTextLayer(textRef.current, pieces, { width: cssW, height: cssH });
      } catch (reason) {
        if (cancelled || isCancelledError(reason)) return;
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    })();

    return () => {
      cancelled = true;
      tileBatchId += 1;
      if (settleTimer !== 0) window.clearTimeout(settleTimer);
      activeJob?.cancel();
      cleanupScroll?.();
    };
  }, [doc, renderer, pageNumber, scale, rotation, isPrimary, scrollContainerRef]);

  const editingText = edit.tool === 'textEdit';
  const needle = searchQuery.trim().toLowerCase();
  const marks = needle.length === 0 ? [] : runs.filter((run) => run.text.toLowerCase().includes(needle));

  useEffect(() => {
    if (!editingText) setActiveRun(null);
  }, [editingText, pageNumber]);

  const commitInlineRun = () => {
    if (!activeRun) return;
    const { run, value } = activeRun;
    setActiveRun(null);
    edit.commitRun(pageNumber, run, value);
  };

  return (
    <Surface
      className="pdf-page"
      onPointerDown={() => {
        annotations.select(null);
        if (edit.tool === 'none') edit.select(null);
      }}
    >
      <canvas ref={canvasRef} className="pdf-page-canvas" aria-label={`Page ${pageNumber}`} />
      <div ref={textRef} className={`pdf-page-text${editingText ? ' is-editing' : ''}`} aria-hidden="true" />
      {marks.map((run, index) => (
        <span
          key={`${index}-${run.left}-${run.top}`}
          className="pdf-search-mark"
          aria-hidden="true"
          style={{
            left: `${run.box.x * 100}%`,
            top: `${run.box.y * 100}%`,
            width: `${run.box.w * 100}%`,
            height: `${run.box.h * 100}%`,
          }}
        />
      ))}
      {editingText && (
        <div className="pdf-run-layer">
          {runs.map((run, index) => {
            if (activeRun && activeRun.index === index) {
              return (
                <input
                  key={`${index}-${run.left}-${run.top}-input`}
                  type="text"
                  className="pdf-run-input"
                  aria-label={`Edit ${run.text.trim()}`}
                  autoFocus
                  value={activeRun.value}
                  style={{
                    left: `${run.box.x * 100}%`,
                    top: `${run.box.y * 100}%`,
                    minWidth: `${run.box.w * 100}%`,
                    height: `${run.box.h * 100}%`,
                    fontSize: `${run.fontSize}px`,
                  }}
                  onFocus={(event) => event.currentTarget.select()}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => event.stopPropagation()}
                  onChange={(event) =>
                    setActiveRun((current) => (current ? { ...current, value: event.target.value } : null))
                  }
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      commitInlineRun();
                    } else if (event.key === 'Escape') {
                      event.preventDefault();
                      setActiveRun(null);
                    }
                  }}
                  onBlur={commitInlineRun}
                />
              );
            }
            const existing = edit
              .itemsOn(pageNumber)
              .find(
                (item): item is Extract<EditItem, { kind: 'text' }> =>
                  item.kind === 'text' &&
                  item.replaced !== undefined &&
                  Math.abs(item.x - run.box.x) < 0.002 &&
                  Math.abs(item.y - run.box.y) < 0.002,
              );
            return (
              <button
                key={`${index}-${run.left}-${run.top}`}
                type="button"
                className="pdf-run"
                title={`Edit “${(existing?.text ?? run.text).trim()}”`}
                aria-label={`Edit ${(existing?.text ?? run.text).trim()}`}
                style={{
                  left: `${run.box.x * 100}%`,
                  top: `${run.box.y * 100}%`,
                  width: `${run.box.w * 100}%`,
                  height: `${run.box.h * 100}%`,
                }}
                onClick={(event) => {
                  event.stopPropagation();
                  setActiveRun({ index, run, value: existing?.text ?? run.text });
                }}
              />
            );
          })}
        </div>
      )}
      <EditLayer
        pageNumber={pageNumber}
        items={edit.itemsOn(pageNumber)}
        tool={edit.tool}
        color={edit.color}
        scale={scale}
        pending={edit.pending}
        selectedId={edit.selectedId}
        onCreate={edit.create}
        onUpdateItem={edit.updateItem}
        onRemoveItem={edit.removeItem}
        onEditText={edit.editText}
        onPlace={(box) => edit.placePending(box, pageNumber)}
        onPlaceText={(point) => edit.placeText(point, pageNumber)}
        onSelect={edit.select}
      />
      <AnnotationLayer
        pageNumber={pageNumber}
        items={annotations.byPage.get(pageNumber) ?? []}
        tool={annotations.tool}
        color={annotations.color}
        selectedId={annotations.selectedId}
        onSelect={annotations.select}
        onCreate={(page, box) => void annotations.create(page, box)}
        onNote={(id, note) => void annotations.setNote(id, note)}
        onDrop={(id) => void annotations.drop(id)}
      />
      {error !== null && <p className="pdf-page-error">Page {pageNumber} could not be drawn: {error}</p>}
    </Surface>
  );
}
