import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from '@lembaran/pdf/src/feature/open';
import { formatZoom, nextZoom, previousZoom } from '@lembaran/pdf/src/feature/zoom/store';

interface Props {
  doc: PDFDocumentProxy | null;
  page: number;
  zoom: number;
  loading: boolean;
  error: string | null;
  onPage(page: number): void;
  onZoom(zoom: number): void;
}

function PdfPageCanvas({ doc, pageNumber, zoom }: { doc: PDFDocumentProxy; pageNumber: number; zoom: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let cancelled = false;
    let task: { cancel(): void } | null = null;

    void (async () => {
      try {
        const pdfPage = await doc.getPage(pageNumber);
        const canvas = canvasRef.current;
        if (cancelled || !canvas) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = pdfPage.getViewport({ scale: zoom * dpr });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${viewport.width / dpr}px`;
        canvas.style.height = `${viewport.height / dpr}px`;
        const running = pdfPage.render({ canvas, viewport });
        task = running;
        await running.promise;
        if (!cancelled) pdfPage.cleanup();
      } catch {
        /* cancelled or page render error */
      }
    })();

    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, pageNumber, zoom]);

  return <canvas ref={canvasRef} className="cv-page" data-page={pageNumber} />;
}

/**
 * Supports single-page stepping (`Paged`) and continuous top-down scrolling (`Scroll`).
 */
export function Viewer({ doc, page, zoom, loading, error, onPage, onZoom }: Props) {
  const [continuous, setContinuous] = useState(true);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLElement>(null);
  const [renderError, setRenderError] = useState<string | null>(null);

  useEffect(() => {
    if (!doc || continuous) return;
    let cancelled = false;
    let task: { cancel(): void } | null = null;
    setRenderError(null);

    void (async () => {
      try {
        const pdfPage = await doc.getPage(page);
        const canvas = canvasRef.current;
        if (cancelled || !canvas) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = pdfPage.getViewport({ scale: zoom * dpr });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${viewport.width / dpr}px`;
        canvas.style.height = `${viewport.height / dpr}px`;
        const running = pdfPage.render({ canvas, viewport });
        task = running;
        await running.promise;
        if (!cancelled) pdfPage.cleanup();
      } catch (reason) {
        if (!cancelled) setRenderError(reason instanceof Error ? reason.message : String(reason));
      }
    })();

    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, page, zoom, continuous]);

  useEffect(() => {
    if (!doc || !continuous) return;
    const stage = stageRef.current;
    if (!stage) return;
    const target = stage.querySelector<HTMLElement>(`[data-page="${page}"]`);
    target?.scrollIntoView({ block: 'start' });
  }, [doc, page, continuous]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!doc) return;
      if ((event.ctrlKey || event.metaKey) && (event.key === '+' || event.key === '=' || event.key === '-' || event.key === '_' || event.key === '0')) {
        event.preventDefault();
        if (event.key === '+' || event.key === '=') onZoom(nextZoom(zoom));
        if (event.key === '-' || event.key === '_') onZoom(previousZoom(zoom));
        return;
      }
      if (event.key === 'ArrowLeft') onPage(Math.max(1, page - 1));
      if (event.key === 'ArrowRight') onPage(Math.min(doc.numPages, page + 1));
      if (event.key === '+' || event.key === '=') onZoom(nextZoom(zoom));
      if (event.key === '-') onZoom(previousZoom(zoom));
    };
    const onWheel = (event: WheelEvent) => {
      if (!doc || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      onZoom(event.deltaY < 0 ? nextZoom(zoom) : previousZoom(zoom));
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('wheel', onWheel);
    };
  }, [doc, page, zoom, onPage, onZoom]);

  const message = renderError ?? error ?? (loading ? 'Opening…' : doc ? null : 'No document.');

  return (
    <div className="cv-app">
      <header className="cv-bar">
        <button
          type="button"
          className="cv-btn"
          onClick={() => onPage(Math.max(1, page - 1))}
          disabled={!doc || page <= 1}
          aria-label="Previous page"
        >
          ‹
        </button>
        <span className="cv-page" aria-live="polite">
          {doc ? `${page} / ${doc.numPages}` : '—'}
        </span>
        <button
          type="button"
          className="cv-btn"
          onClick={() => doc && onPage(Math.min(doc.numPages, page + 1))}
          disabled={!doc || page >= doc.numPages}
          aria-label="Next page"
        >
          ›
        </button>
        <button
          type="button"
          className={`cv-btn${continuous ? ' is-active' : ''}`}
          onClick={() => setContinuous((current) => !current)}
          disabled={!doc}
          title={continuous ? 'Continuous top-down scroll (click for single page)' : 'Single-page view (click for continuous scroll)'}
        >
          {continuous ? 'Scroll' : 'Page'}
        </button>
        <span className="cv-spacer" />
        <button
          type="button"
          className="cv-btn"
          onClick={() => onZoom(previousZoom(zoom))}
          disabled={!doc}
          aria-label="Zoom out"
        >
          −
        </button>
        <span className="cv-zoom">{formatZoom(zoom)}</span>
        <button
          type="button"
          className="cv-btn"
          onClick={() => onZoom(nextZoom(zoom))}
          disabled={!doc}
          aria-label="Zoom in"
        >
          +
        </button>
      </header>
      <main ref={stageRef} className="cv-stage">
        {message ? <p className="cv-note">{message}</p> : null}
        {doc && !message && continuous ? (
          <div className="cv-pages">
            {Array.from({ length: doc.numPages }, (_, index) => (
              <PdfPageCanvas key={index + 1} doc={doc} pageNumber={index + 1} zoom={zoom} />
            ))}
          </div>
        ) : (
          <canvas ref={canvasRef} className="cv-page" hidden={!doc || Boolean(message)} />
        )}
      </main>
    </div>
  );
}
