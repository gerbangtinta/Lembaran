import { useEffect, useState } from 'react';
import type { OpenedPdf, PDFDocumentProxy } from './engine';
import { openPdf } from './engine';
import { createPdfRenderClient, type PdfRenderClient } from './renderClient';

export interface DocumentState {
  doc: PDFDocumentProxy | null;
  renderer: PdfRenderClient | null;
  loading: boolean;
  error: string | null;
}

const IDLE: DocumentState = { doc: null, renderer: null, loading: false, error: null };

export function usePdfDocument(bytes: Uint8Array | null, assetBase: string): DocumentState {
  const [state, setState] = useState<DocumentState>(IDLE);

  useEffect(() => {
    if (!bytes) {
      setState(IDLE);
      return;
    }

    let cancelled = false;
    let opened: OpenedPdf | null = null;
    setState({ doc: null, renderer: null, loading: true, error: null });

    // Start the off-thread render worker immediately in parallel with `openPdf`
    // so large PDFs do not pay two sequential parse latencies before page 1 paints.
    const renderer = createPdfRenderClient(bytes, assetBase, () => opened?.doc ?? null);

    openPdf(bytes, { assetBase })
      .then((handle) => {
        if (cancelled) {
          void handle.destroy();
          return;
        }
        opened = handle;
        setState({ doc: handle.doc, renderer, loading: false, error: null });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        renderer.destroy();
        setState({
          doc: null,
          renderer: null,
          loading: false,
          error: error instanceof Error ? error.message : String(error),
        });
      });

    return () => {
      cancelled = true;
      renderer.destroy();
      if (opened) void opened.destroy();
    };
  }, [bytes, assetBase]);

  return state;
}
