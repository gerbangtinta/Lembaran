import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { readSource } from '@lembaran/framework';
import { fitZoom, stepZoom } from '@lembaran/docs/src/feature/zoom';
import { renderDocx } from '@lembaran/docs/src/feature/render';
import { currentPage } from '@lembaran/docs/src/feature/paginate';
import { attachHostChannel, type HostApiRef } from './host/channel';
import { pagesFrom } from './pages';
import { DocxViewer } from './viewer';
import './viewer.css';

/**
 * Lembaran's Word reader plugin.
 *
 * It is a viewer and nothing else. The host opens the file — `?path=&name=` into OPFS — and this program lays
 * it out, shows it, steps the page and zooms. There is no file picker, no download and no editor here, because
 * `DocsApp` (which owns those) is not mounted: only the renderer, the zoom and the page maths are imported.
 *
 * DOCX has no pages in the file. `docx-preview` breaks it into `section.docs-page` by layout, so every page here
 * is a layout page, and the bar says so.
 */

const params = new URLSearchParams(location.search);
const sourcePath = params.get('path');
const sourceName = params.get('name') ?? 'document.docx';
// The host names itself as data; the plugin only checks that a host asked for a channel.
const hosted = Boolean(params.get('host'));

/**
 * The host's API slot and the listener exist before React renders. A host greets on its frame's `load`, which
 * can land before a mounted component has run its first effect.
 */
const apiRef: HostApiRef = { current: null };
if (hosted) attachHostChannel(apiRef);

function App() {
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pages, setPages] = useState(0);
  const [pageWidth, setPageWidth] = useState(0);
  const [page, setPage] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [fit, setFit] = useState(true);
  const [frameWidth, setFrameWidth] = useState(0);

  const hostRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!sourcePath) {
      setLoadError('No document was handed to the reader.');
      return;
    }
    let cancelled = false;
    setLoadError(null);
    readSource(sourcePath)
      .then((loaded) => {
        if (!cancelled) setBytes(loaded);
      })
      .catch((reason: unknown) => {
        if (!cancelled) setLoadError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!bytes) return;
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    setBusy(true);
    setRenderError(null);
    setPages(0);
    setPage(0);

    const run = async () => {
      try {
        const result = await renderDocx(bytes, host);
        if (cancelled) return;
        setPages(result.pages);
        setPageWidth(result.width);
      } catch (reason) {
        if (!cancelled) setRenderError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        if (!cancelled) setBusy(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [bytes]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const update = () => setFrameWidth(scroller.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!fit || pageWidth <= 0 || frameWidth <= 0) return;
    setZoom(fitZoom(frameWidth, pageWidth));
  }, [fit, pageWidth, frameWidth]);

  /** Which page is under the top of the frame, re-read on scroll rather than on every token of layout. */
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || pages === 0) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const top = scroller.getBoundingClientRect().top;
      const sections = scroller.querySelectorAll<HTMLElement>('section.docs-page');
      const tops = [...sections].map((section) => section.getBoundingClientRect().top - top);
      setPage(currentPage(tops, 0));
    };
    const onScroll = () => {
      if (frame === 0) frame = requestAnimationFrame(measure);
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    measure();
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  }, [pages]);

  const goTo = useCallback((target: number) => {
    const scroller = scrollerRef.current;
    const sections = scroller?.querySelectorAll<HTMLElement>('section.docs-page');
    const index = Math.max(0, Math.trunc(target) - 1);
    sections?.[index]?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    if (sections && sections.length > 0) setPage(index);
  }, []);

  /** The host's two questions, answered from the laid-out pages. Registered once the pages exist. */
  useEffect(() => {
    if (!hosted) return;
    apiRef.current =
      pages > 0
        ? {
            exportPages: (options = {}) => {
              const sections = hostRef.current?.querySelectorAll<HTMLElement>('section.docs-page');
              return pagesFrom(sections ?? [], options);
            },
            goToPage: goTo,
          }
        : null;
  }, [hosted, pages, goTo]);

  const stepPage = useCallback(
    (delta: 1 | -1) => {
      const next = Math.min(Math.max(0, page + delta), Math.max(0, pages - 1));
      goTo(next + 1);
    },
    [goTo, page, pages],
  );

  const zoomBy = useCallback((direction: 1 | -1) => {
    setFit(false);
    setZoom((value) => stepZoom(value, direction));
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if ((event.ctrlKey || event.metaKey) && (event.key === '+' || event.key === '=' || event.key === '-' || event.key === '_' || event.key === '0')) {
        event.preventDefault();
        if (event.key === '+' || event.key === '=') zoomBy(1);
        else if (event.key === '-' || event.key === '_') zoomBy(-1);
        else setFit(true);
        return;
      }
      if (event.key === 'ArrowRight' || event.key === 'PageDown') stepPage(1);
      else if (event.key === 'ArrowLeft' || event.key === 'PageUp') stepPage(-1);
      else if (event.key === '+' || event.key === '=') zoomBy(1);
      else if (event.key === '-') zoomBy(-1);
      else if (event.key === '0') setFit(true);
      else return;
      event.preventDefault();
    };
    const onWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      zoomBy(event.deltaY < 0 ? 1 : -1);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('wheel', onWheel);
    };
  }, [stepPage, zoomBy]);

  const error = loadError ?? renderError;

  return (
    <DocxViewer
      name={sourceName}
      pages={pages}
      page={page}
      zoom={zoom}
      busy={busy}
      error={error}
      hostRef={hostRef}
      scrollerRef={scrollerRef}
      onPage={stepPage}
      onZoom={zoomBy}
      onFit={() => setFit(true)}
    />
  );
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);
