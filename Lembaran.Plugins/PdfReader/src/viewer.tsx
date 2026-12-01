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

/**
 * One page, one canvas. No text layer, no annotation layer, no edit layer: the surfaces that carried them
 * are not imported. Zoom and the page step are the whole interaction.
 */
export function Viewer({ doc, page, zoom, loading, error, onPage, onZoom }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [renderError, setRenderError] = useState<string | null>(null);

  useEffect(() => {
    if (!doc) return;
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
  }, [doc, page, zoom]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!doc) return;
      if (event.key === 'ArrowLeft') onPage(Math.max(1, page - 1));
      if (event.key === 'ArrowRight') onPage(Math.min(doc.numPages, page + 1));
      if (event.key === '+' || event.key === '=') onZoom(nextZoom(zoom));
      if (event.key === '-') onZoom(previousZoom(zoom));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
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
      <main className="cv-stage">
        {message ? <p className="cv-note">{message}</p> : null}
        <canvas ref={canvasRef} className="cv-page" hidden={!doc || Boolean(message)} />
      </main>
    </div>
  );
}
