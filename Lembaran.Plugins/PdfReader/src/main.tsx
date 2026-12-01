import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@lembaran/ui/theme.css';
import { loadSourceBytes } from '@lembaran/pdf/src/state/document';
import { usePdfDocument } from '@lembaran/pdf/src/feature/open';
import { exportDocumentPages } from '@lembaran/pdf/src/feature/search';
import { attachHostChannel, type HostApiRef } from './host/channel';
import { Viewer } from './viewer';
import './viewer.css';

/**
 * The Cendekia plugin for the Lembaran PDF reader.
 *
 * It is a viewer and nothing else: the page, the app's theme, zoom, and a page step. There is no
 * annotation, edit, search, save or signature surface here, and none is imported, so the plugin cannot
 * grow one by accident. The reader app stays generic; this plugin is the only part that knows `cendekia`.
 */
const params = new URLSearchParams(location.search);
const path = params.get('path');
const name = params.get('name') ?? 'presentation.pdf';
const hosted = params.get('host') === 'cendekia';
const assetBase = import.meta.env.DEV ? '/node_modules/pdfjs-dist' : '/pdf/pdfjs';

/**
 * The host's API slot, and the listener, exist before React renders. A host greets on its frame's `load`,
 * which can land before a mounted component has run its first effect — a listener attached in an effect
 * misses that greeting, and the host waits out its whole window for an answer nobody sent.
 */
const apiRef: HostApiRef = { current: null };
if (hosted) attachHostChannel(apiRef);

function App() {
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    if (!path) {
      setBytes(null);
      return;
    }
    let cancelled = false;
    setLoadError(null);
    loadSourceBytes({ kind: 'opfs', path, name, mime: 'application/pdf' })
      .then((loaded) => {
        if (!cancelled) setBytes(loaded);
      })
      .catch((reason: unknown) => {
        if (!cancelled) setLoadError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => {
      cancelled = true;
    };
  }, [path, name]);

  const { doc, loading, error } = usePdfDocument(bytes, assetBase);

  useEffect(() => {
    apiRef.current = doc
      ? {
          exportPages: (options) => exportDocumentPages(doc, options),
          goToPage: (next) => setPage(Math.min(Math.max(1, Math.round(next)), doc.numPages)),
        }
      : null;
    return () => {
      apiRef.current = null;
    };
  }, [doc]);

  useEffect(() => {
    if (doc && page > doc.numPages) setPage(doc.numPages);
  }, [doc, page]);

  return (
    <Viewer
      doc={doc}
      page={page}
      zoom={zoom}
      loading={loading}
      error={loadError ?? error}
      onPage={setPage}
      onZoom={setZoom}
    />
  );
}

const container = document.getElementById('root');
if (!container) throw new Error('#root is missing from index.html');
createRoot(container).render(<App />);
