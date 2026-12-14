import { useCallback, useEffect, useRef, useState } from 'react';
import { Surface } from '@lembaran/ui';
import type { PDFDocumentProxy, PdfRenderClient } from '../../../feature/open';
import type { AnnotationsState } from '../../../feature/annotate';
import { displayBox, rotateBy, type DisplayPage, type Rotation } from '../../../feature/edit';
import { fitZoom, pinchScrollOffset, pinchedScale, touchDistance, touchMidpoint } from '../../../feature/zoom';
import { offsetForPage, PAGE_ASPECT, pageAtOffset, windowedUnmeasuredSources } from '../../../feature/paginate';
import { EditLayer } from './EditLayer';
import { PageCanvas, type EditSurface } from './PageCanvas';

export interface PdfViewportApi {
  goToPage(page: number): void;
  currentPage(): number;
  fitWidth(): void;
  /** fit the width of the page to the height of the reader, for a document scanned sideways */
  fitHeight(): void;
  /** the page's own size in points, for a blank page that has to match the paper */
  pageBox(display: number): { width: number; height: number } | null;
  /** recompute the opening fit, only while the reader is still at that fit */
  refit(): void;
}

interface Props {
  doc: PDFDocumentProxy;
  renderer: PdfRenderClient;
  scale: number;
  viewRotation?: Rotation;
  annotations: AnnotationsState;
  /** the sequence to draw: source pages in order, with deletions, rotations and blanks already applied */
  pages: readonly DisplayPage[];
  /** the placed items and the tool that makes more of them */
  edit: EditSurface;
  /** the find term, marked on the page it is found on */
  searchQuery?: string;
  onPageChange(page: number): void;
  onFitScale(scale: number): void;
  apiRef: { current: PdfViewportApi | null };
}

/** Continuous, virtualized page list. Only pages near the viewport are drawn. */
export function PdfViewport({
  doc,
  renderer,
  scale,
  viewRotation = 0,
  annotations,
  pages,
  edit,
  searchQuery,
  onPageChange,
  onFitScale,
  apiRef,
}: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  const slots = useRef(new Map<number, HTMLDivElement>());
  const frame = useRef(0);
  const pageWidth = useRef(0);
  const lastFit = useRef<number | null>(null);
  const [baseWidth, setBaseWidth] = useState(0);
  /**
   * The page the reader is on. Pages around it are painted — computed from the scroll position,
   * never from an IntersectionObserver: an observer that has not delivered yet leaves the stack
   * blank, which is indistinguishable from a broken document.
   */
  const [anchor, setAnchor] = useState(1);
  /** the paper of every source page, measured lazily around `anchor` so 500-page PDFs open instantly */
  const [boxes, setBoxes] = useState<Record<number, { width: number; height: number }>>({});
  const boxesRef = useRef<Record<number, { width: number; height: number }>>({});
  const cachedOffsetsRef = useRef<number[]>([]);

  useEffect(() => {
    boxesRef.current = {};
    setBoxes({});
  }, [doc]);

  useEffect(() => {
    const needed = windowedUnmeasuredSources(pages, anchor, boxesRef.current, 8);
    if (needed.length === 0) return;
    let cancelled = false;
    void Promise.all(
      needed.map(async (source) => {
        const page = await doc.getPage(source).catch(() => null);
        if (!page) return null;
        const box = page.getViewport({ scale: 1, rotation: 0 });
        return [source, { width: box.width, height: box.height }] as const;
      }),
    ).then((pairs) => {
      if (cancelled) return;
      const next = { ...boxesRef.current };
      let changed = false;
      for (const pair of pairs) {
        if (pair) {
          next[pair[0]] = pair[1];
          changed = true;
        }
      }
      if (changed) {
        boxesRef.current = next;
        setBoxes(next);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [doc, pages, anchor]);

  const register = useCallback((display: number, element: HTMLDivElement | null) => {
    if (element) slots.current.set(display, element);
    else slots.current.delete(display);
  }, []);

  const refreshOffsets = useCallback(() => {
    const offsets: number[] = new Array(pages.length);
    for (let display = 1; display <= pages.length; display += 1) {
      offsets[display - 1] = slots.current.get(display)?.offsetTop ?? 0;
    }
    cachedOffsetsRef.current = offsets;
    return offsets;
  }, [pages.length]);

  useEffect(() => {
    refreshOffsets();
  }, [refreshOffsets, boxes, scale, viewRotation, baseWidth, anchor]);

  const collectOffsets = useCallback(() => {
    if (cachedOffsetsRef.current.length === pages.length) {
      return cachedOffsetsRef.current;
    }
    return refreshOffsets();
  }, [pages.length, refreshOffsets]);

  const onScroll = useCallback(() => {
    if (frame.current !== 0) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const page = pageAtOffset(collectOffsets(), scrollRef.current?.scrollTop ?? 0);
      setAnchor(page);
      onPageChange(page);
    });
  }, [collectOffsets, onPageChange]);

  useEffect(() => {
    onScroll();
    return () => {
      if (frame.current !== 0) {
        cancelAnimationFrame(frame.current);
        // the guard above reads this ref: leaving the stale id behind would make every later
        // scroll return early, which reads as "the page counter never changes"
        frame.current = 0;
      }
    };
  }, [onScroll, scale, viewRotation]);

  // Two-finger pinch-to-zoom on the PDF viewport: previews smoothly with CSS transform and commits
  // the clamped scale to the reader on finger lift so the canvas re-renders sharply without DOM zoom.
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    let active: {
      startDist: number;
      startScale: number;
      lastScale: number;
      midX: number;
      midY: number;
    } | null = null;

    const clearPreview = () => {
      const container = pagesRef.current;
      if (!container) return;
      container.style.transform = '';
      container.style.transformOrigin = '';
    };

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 2) return;
      const a = event.touches[0];
      const b = event.touches[1];
      if (!a || !b) return;
      const startDist = touchDistance(a, b);
      if (startDist <= 0) return;
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const mid = touchMidpoint(a, b);
      active = {
        startDist,
        startScale: scale,
        lastScale: scale,
        midX: mid.x - rect.left,
        midY: mid.y - rect.top,
      };
    };

    const onTouchMove = (event: TouchEvent) => {
      if (!active || event.touches.length !== 2) return;
      const a = event.touches[0];
      const b = event.touches[1];
      if (!a || !b) return;
      event.preventDefault();
      const next = pinchedScale(active.startScale, active.startDist, touchDistance(a, b));
      active.lastScale = next;
      const ratio = next / active.startScale;
      const container = pagesRef.current;
      if (container) {
        container.style.transformOrigin = `${element.scrollLeft + active.midX}px ${element.scrollTop + active.midY}px`;
        container.style.transform = `scale(${ratio})`;
      }
    };

    const commitPinch = () => {
      if (!active) return;
      const { startScale, lastScale, midX, midY } = active;
      active = null;
      clearPreview();
      if (Math.abs(lastScale - startScale) <= 0.005) return;
      const ratio = lastScale / startScale;
      const prevLeft = element.scrollLeft;
      const prevTop = element.scrollTop;
      lastFit.current = null;
      onFitScale(lastScale);
      requestAnimationFrame(() => {
        element.scrollLeft = pinchScrollOffset(prevLeft, midX, ratio);
        element.scrollTop = pinchScrollOffset(prevTop, midY, ratio);
      });
    };

    element.addEventListener('touchstart', onTouchStart, { passive: false });
    element.addEventListener('touchmove', onTouchMove, { passive: false });
    element.addEventListener('touchend', commitPinch);
    element.addEventListener('touchcancel', commitPinch);
    return () => {
      clearPreview();
      element.removeEventListener('touchstart', onTouchStart);
      element.removeEventListener('touchmove', onTouchMove);
      element.removeEventListener('touchend', commitPinch);
      element.removeEventListener('touchcancel', commitPinch);
    };
  }, [onFitScale, scale]);

  // Fit to width once per document: a page wider than a phone must not open clipped.
  // The element can still be unmeasured on the first frame, so wait for a width.
  useEffect(() => {
    let cancelled = false;
    let attempts = 0;

    const fit = async () => {
      if (cancelled) return;
      const element = scrollRef.current;
      const available = element?.clientWidth ?? 0;
      if (available <= 0) {
        if (attempts < 20) {
          attempts += 1;
          setTimeout(() => void fit(), 50);
        }
        return;
      }
      const page = await doc.getPage(1);
      if (cancelled) return;
      const width = page.getViewport({ scale: 1 }).width;
      if (width > 0) {
        pageWidth.current = width;
        setBaseWidth(width);
        // Open at fit-width, but never magnified: a small page should read at 100%,
        // not fill a wide screen. The Fit button still does a true fit.
        const fitted = Math.min(1, fitZoom(available, width));
        lastFit.current = fitted;
        onFitScale(fitted);
      }
    };

    void fit();
    return () => {
      cancelled = true;
    };
  }, [doc, onFitScale]);

  /** the paper a display position shows, once its source page has been measured */
  const paperOf = useCallback(
    (entry: DisplayPage | undefined) => {
      if (!entry) return null;
      const effective = rotateBy(entry.rotation, viewRotation);
      return displayBox(
        { ...entry, rotation: effective },
        entry.source !== null ? boxes[entry.source] : undefined,
      );
    },
    [boxes, viewRotation],
  );
  const firstPaper = useCallback(() => paperOf(pages[0]), [paperOf, pages]);
  const activePaper = useCallback(
    (display: number) => paperOf(pages[display - 1]) ?? firstPaper(),
    [firstPaper, pages, paperOf],
  );

  useEffect(() => {
    apiRef.current = {
      goToPage: (page) => {
        const element = scrollRef.current;
        if (!element) return;
        element.scrollTop = offsetForPage(collectOffsets(), page);
        setAnchor(page);
        onPageChange(page);
      },
      currentPage: () => pageAtOffset(collectOffsets(), scrollRef.current?.scrollTop ?? 0),
      fitWidth: () => {
        const element = scrollRef.current;
        if (!element) return;
        const current = pageAtOffset(collectOffsets(), element.scrollTop);
        const width = activePaper(current)?.width ?? pageWidth.current;
        if (width <= 0) return;
        const fitted = fitZoom(element.clientWidth, width);
        lastFit.current = fitted;
        onFitScale(fitted);
      },
      fitHeight: () => {
        const element = scrollRef.current;
        if (!element) return;
        const current = pageAtOffset(collectOffsets(), element.scrollTop);
        const paper = activePaper(current);
        if (!paper) return;
        lastFit.current = null;
        onFitScale(Math.min(1.5, (element.clientHeight - 28) / paper.height));
      },
      pageBox: (display) => paperOf(pages[display - 1]),
      refit: () => {
        const element = scrollRef.current;
        if (!element) return;
        if (lastFit.current === null || Math.abs(scale - lastFit.current) > 0.001) return;
        const current = pageAtOffset(collectOffsets(), element.scrollTop);
        const width = activePaper(current)?.width ?? pageWidth.current;
        if (width <= 0) return;
        const fitted = Math.min(1, fitZoom(element.clientWidth, width));
        lastFit.current = fitted;
        onFitScale(fitted);
      },
    };
    return () => {
      apiRef.current = null;
    };
  }, [activePaper, apiRef, collectOffsets, onPageChange, onFitScale, pages, paperOf, scale]);

  return (
    <div className="pdf-viewport" ref={scrollRef} onScroll={onScroll} tabIndex={0}>
      <div className="pdf-pages" ref={pagesRef}>
        {pages.map((page) => (
          <PageSlot
            key={page.key}
            doc={doc}
            renderer={renderer}
            page={page}
            scale={scale}
            viewRotation={viewRotation}
            baseWidth={baseWidth}
            box={page.source !== null ? boxes[page.source] : undefined}
            annotations={annotations}
            edit={edit}
            searchQuery={searchQuery}
            active={Math.abs(page.display + 1 - anchor) <= 3}
            isPrimary={page.display + 1 === anchor}
            scrollContainerRef={scrollRef}
            onRegister={register}
          />
        ))}
      </div>
    </div>
  );
}

interface SlotProps {
  doc: PDFDocumentProxy;
  renderer: PdfRenderClient;
  page: DisplayPage;
  scale: number;
  viewRotation: Rotation;
  baseWidth: number;
  /** the page's own paper, in points, once measured */
  box?: { width: number; height: number };
  annotations: AnnotationsState;
  edit: EditSurface;
  searchQuery?: string;
  /** painted, because it is at or near the page the reader is on */
  active: boolean;
  isPrimary: boolean;
  scrollContainerRef: { current: HTMLDivElement | null };
  onRegister(display: number, element: HTMLDivElement | null): void;
}

function PageSlot({
  doc,
  renderer,
  page,
  scale,
  viewRotation,
  baseWidth,
  box,
  annotations,
  edit,
  searchQuery,
  active,
  isPrimary,
  scrollContainerRef,
  onRegister,
}: SlotProps) {
  const ref = useRef<HTMLDivElement>(null);
  const display = page.display + 1;
  // a blank page carries its own size; a source page's paper turns with it, so a quarter turn is landscape
  const effectiveRotation = rotateBy(page.rotation, viewRotation);
  const paper = displayBox({ ...page, rotation: effectiveRotation }, box);
  const aspect = paper ? paper.height / paper.width : PAGE_ASPECT;
  const width = paper ? paper.width * scale : (baseWidth || 640) * scale;

  useEffect(() => {
    const element = ref.current;
    onRegister(display, element);
    return () => onRegister(display, null);
  }, [display, onRegister]);

  if (page.source === null) {
    return (
      <div
        className="pdf-slot"
        ref={ref}
        style={{ width, height: width * aspect }}
        data-page={display}
        data-blank="true"
      >
        <Surface className="pdf-page pdf-page-blank" aspect={1 / aspect}>
          <span className="pdf-visually-hidden">Blank page {display}</span>
          {active && (
            <EditLayer
              pageNumber={0}
              blankId={page.blankId}
              items={edit.itemsOn(null, page.blankId)}
              tool={edit.tool}
              color={edit.color}
              scale={scale}
              pending={edit.pending}
              selectedId={edit.selectedId}
              onCreate={edit.create}
              onUpdateItem={edit.updateItem}
              onRemoveItem={edit.removeItem}
              onEditText={edit.editText}
              onPlace={(placed) => edit.placePending(placed, null, page.blankId)}
              onPlaceText={(point) => edit.placeText(point, null, page.blankId)}
              onSelect={edit.select}
            />
          )}
        </Surface>
      </div>
    );
  }

  return (
    <div
      className="pdf-slot"
      ref={ref}
      style={active ? { width } : { width, height: width * aspect }}
      data-page={display}
    >
      {active ? (
        <PageCanvas
          doc={doc}
          renderer={renderer}
          pageNumber={page.source}
          scale={scale}
          rotation={effectiveRotation}
          annotations={annotations}
          edit={edit}
          searchQuery={searchQuery}
          isPrimary={isPrimary}
          scrollContainerRef={scrollContainerRef}
        />
      ) : null}
    </div>
  );
}
