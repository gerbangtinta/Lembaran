import type { RefObject } from 'react';

interface Props {
  name: string;
  pages: number;
  page: number;
  zoom: number;
  busy: boolean;
  error: string | null;
  /** Where docx-preview lays the pages out; React never writes inside it. */
  hostRef: RefObject<HTMLDivElement | null>;
  /** The scrolling element, so a page jump can scroll inside it. */
  scrollerRef: RefObject<HTMLDivElement | null>;
  onPage(delta: 1 | -1): void;
  onZoom(delta: 1 | -1): void;
  onFit(): void;
}

/**
 * The whole surface: a name, a page step, a zoom, and the pages. No open control and no download — the host
 * opened this file, and this program only shows it and answers questions about it.
 */
export function DocxViewer({ name, pages, page, zoom, busy, error, hostRef, scrollerRef, onPage, onZoom, onFit }: Props) {
  return (
    <div className="cv-app">
      <header className="cv-bar">
        <span className="cv-name" title={name}>
          {name}
        </span>
        <button type="button" className="cv-btn" onClick={() => onPage(-1)} disabled={pages === 0 || page <= 0} aria-label="Previous page">
          ‹
        </button>
        <span className="cv-page" aria-live="polite">
          {pages === 0 ? '0 / 0' : `${page + 1} / ${pages}`}
        </span>
        <button
          type="button"
          className="cv-btn"
          onClick={() => onPage(1)}
          disabled={pages === 0 || page >= pages - 1}
          aria-label="Next page"
        >
          ›
        </button>
        <span className="cv-spacer" />
        <span className="cv-layout" title="A Word document has no pages in the file; these are the pages as laid out here.">
          layout pages
        </span>
        <button type="button" className="cv-btn" onClick={() => onZoom(-1)} disabled={pages === 0} aria-label="Zoom out">
          −
        </button>
        <button type="button" className="cv-btn" onClick={onFit} disabled={pages === 0} title="Fit the page to the frame">
          {Math.round(zoom * 100)}%
        </button>
        <button type="button" className="cv-btn" onClick={() => onZoom(1)} disabled={pages === 0} aria-label="Zoom in">
          +
        </button>
      </header>

      <main className="cv-stage" ref={scrollerRef}>
        {error !== null ? <p className="cv-note is-bad">{error}</p> : null}
        {error === null && busy ? <p className="cv-note">Opening…</p> : null}
        <div className="cv-paper" ref={hostRef} style={{ zoom }} />
      </main>
    </div>
  );
}
