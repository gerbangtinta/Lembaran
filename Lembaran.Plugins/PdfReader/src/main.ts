/**
 * Lembaran PDF reader engine — headless, minimal, host-agnostic.
 *
 * No toolbar, no viewer chrome: this plugin opens a PDF and answers engine requests over Lembaran's
 * contract (`plugin: 'pdf-reader'`): `host:extract` returns page-mapped text, `host:render` returns
 * one page as a PNG data URL, and `plugin:opened` reports the page count. The visible viewer is the
 * separate `PdfGui` plugin; the host-agnostic contract keeps both independent of any host.
 */
import { openPdf, type PDFDocumentProxy } from '@lembaran/pdf/src/feature/open';
import { exportDocumentPages } from '@lembaran/pdf/src/feature/search';
import { loadSourceBytes } from '@lembaran/pdf/src/state/document';
import { OPS, Util } from 'pdfjs-dist';
import { CONTRACT, attachPluginChannel } from '../../contract/lembaran-contract.js';
import { pickTable, type GridItem } from './table-grid.js';
import {
  highlightBoxesFromItems,
  type HighlightGroupRequest,
  type PreparedTextItem,
} from './highlight-grid.js';

const HOST_LOCATE = 'host:locate';
const HOST_TABLE_PICK = 'host:table-pick';
const HOST_HIGHLIGHT_PAGE = 'host:highlight-page';
const HOST_TEXT_LAYER = 'host:text-layer';
const MAX_TEXT_LAYER_ITEMS = 3_000;

function prepareTextItems(
  items: ReadonlyArray<Record<string, unknown>>,
  viewport: { width: number; height: number; transform: number[] },
): PreparedTextItem[] {
  const prepared: PreparedTextItem[] = [];
  for (const raw of items) {
    const str = typeof raw.str === 'string' ? raw.str : '';
    if (!str) continue;
    const transform = raw.transform as number[] | undefined;
    if (!transform || transform.length < 6) continue;
    const tx = Util.transform(viewport.transform, transform);
    const fontSize = Math.hypot(tx[2] ?? 0, tx[3] ?? 0) || Number(raw.height) || 10;
    prepared.push({
      str,
      left: tx[4] ?? 0,
      top: (tx[5] ?? 0) - fontSize,
      width: Math.max(Number(raw.width) || 0, fontSize * 0.5),
      height: Math.max(fontSize * 1.15, 6),
    });
  }
  return prepared;
}

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function multiply(m1: Matrix, m2: Matrix): Matrix {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function apply(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

const CONTRACT_VERSION = 1;

const params = new URLSearchParams(location.search);
const initialPath = params.get('path');
const initialName = params.get('name') ?? 'document.pdf';
const hosted = Boolean(params.get('host'));

function assetBase(): string {
  const base = import.meta.env.BASE_URL || '/pdf-reader/';
  return new URL(`${base.endsWith('/') ? base : `${base}/`}pdfjs/`, location.href).href.replace(/\/$/, '');
}

let doc: PDFDocumentProxy | null = null;
let destroyDoc: (() => Promise<void>) | null = null;
let opening: Promise<PDFDocumentProxy> | null = null;

/**
 * One render per page at a time. Zooming asks for the same page at several scales while earlier
 * renders are still painting; concurrent renders on one PDFPageProxy plus `page.cleanup()` wiped
 * shared glyph/image resources mid-paint and left white blocks on the page.
 */
const renderChains = new Map<number, Promise<void>>();

async function openBytes(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  if (destroyDoc) await destroyDoc().catch(() => undefined);
  doc = null;
  destroyDoc = null;
  const opened = await openPdf(bytes, { assetBase: assetBase() });
  doc = opened.doc;
  destroyDoc = opened.destroy;
  return opened.doc;
}

async function ensureOpen(override?: { path?: string; name?: string; bytes?: unknown }): Promise<PDFDocumentProxy> {
  if (doc) return doc;
  if (opening) return opening;
  let bytes: Uint8Array | null = null;
  if (override?.bytes instanceof Uint8Array) bytes = override.bytes;
  else if (override?.bytes instanceof ArrayBuffer) bytes = new Uint8Array(override.bytes);
  else if (override?.bytes && ArrayBuffer.isView(override.bytes)) {
    const view = override.bytes as ArrayBufferView;
    bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  } else if (override?.bytes && typeof override.bytes === 'object') {
    bytes = new Uint8Array(Object.values(override.bytes as Record<string, number>));
  }
  const path = typeof override?.path === 'string' && override.path ? override.path : initialPath;
  const name = typeof override?.name === 'string' && override.name ? override.name : initialName;
  if (!bytes && path) bytes = await loadSourceBytes({ kind: 'opfs', path, name, mime: 'application/pdf' });
  if (!bytes) throw new Error('No PDF document was handed to the reader engine.');
  opening = openBytes(bytes).finally(() => {
    opening = null;
  });
  return opening;
}

// Start opening the URL-addressed document straight away so the first request does not wait for it.
if (initialPath) {
  void ensureOpen().catch(() => undefined);
}

if (hosted) {
  attachPluginChannel({
    plugin: 'pdf-reader',
    contractVersion: CONTRACT_VERSION,
    capabilities: ['extract', 'render', 'highlight', 'text-layer'],
    async onHostMessage(data, ctx) {
      if (data.type === CONTRACT.host.open) {
        const opened = await ensureOpen({
          path: typeof data.path === 'string' ? data.path : undefined,
          name: typeof data.name === 'string' ? data.name : undefined,
          bytes: data.bytes,
        });
        ctx.respond(CONTRACT.plugin.opened, { pages: opened.numPages });
        return;
      }

      if (data.type === CONTRACT.host.extract) {
        const opened = await ensureOpen();
        const result = await exportDocumentPages(opened, {
          ...(typeof data.maxPages === 'number' ? { maxPages: data.maxPages } : {}),
          ...(typeof data.maxChars === 'number' ? { maxChars: data.maxChars } : {}),
        });
        ctx.respond(CONTRACT.plugin.text, {
          pages: result.pages,
          meta: { ...result.meta, contract: CONTRACT_VERSION },
          truncated: result.truncated,
        });
        return;
      }

      if (data.type === CONTRACT.host.render) {
        const opened = await ensureOpen();
        const pageNumber = Math.min(Math.max(1, Math.round(Number(data.page) || 1)), opened.numPages);
        const scale = Math.min(3, Math.max(0.5, Number(data.scale) || 1.5));
        const rotation = Number(data.rotation) || 0;
        const previous = renderChains.get(pageNumber) ?? Promise.resolve();
        const queued = previous
          .catch(() => undefined)
          .then(async () => {
            const page = await opened.getPage(pageNumber);
            try {
              const viewport = page.getViewport({ scale, rotation });
              const canvas = document.createElement('canvas');
              canvas.width = Math.max(1, Math.floor(viewport.width));
              canvas.height = Math.max(1, Math.floor(viewport.height));
              const context = canvas.getContext('2d');
              if (context) {
                context.fillStyle = '#ffffff';
                context.fillRect(0, 0, canvas.width, canvas.height);
              }
              await page.render({ canvas, viewport }).promise;
              ctx.respond(CONTRACT.plugin.image, {
                page: pageNumber,
                width: canvas.width,
                height: canvas.height,
                dataUrl: canvas.toDataURL('image/png'),
              });
            } finally {
              page.cleanup();
            }
          });
        const tracked = queued.catch(() => undefined);
        renderChains.set(pageNumber, tracked);
        try {
          await queued;
        } finally {
          if (renderChains.get(pageNumber) === tracked) renderChains.delete(pageNumber);
        }
        return;
      }

      if (data.type === HOST_LOCATE) {
        const opened = await ensureOpen();
        const pageNumber = Math.min(Math.max(1, Math.round(Number(data.page) || 1)), opened.numPages);
        const page = await opened.getPage(pageNumber);
        const viewport = page.getViewport({ scale: 1 });
        const ops = await page.getOperatorList();
        const vp = viewport.transform as number[];
        const viewportMatrix: Matrix = [vp[0]!, vp[1]!, vp[2]!, vp[3]!, vp[4]!, vp[5]!];
        const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
        const images: Array<{ x: number; y: number; w: number; h: number }> = [];
        let ctm: Matrix = IDENTITY;
        const stack: Matrix[] = [];
        for (let i = 0; i < ops.fnArray.length; i += 1) {
          const fn = ops.fnArray[i];
          if (fn === OPS.save) {
            stack.push(ctm);
          } else if (fn === OPS.restore) {
            ctm = stack.pop() ?? IDENTITY;
          } else if (fn === OPS.transform) {
            const args = ops.argsArray[i] as number[] | undefined;
            if (args && args.length >= 6) {
              ctm = multiply(ctm, [args[0]!, args[1]!, args[2]!, args[3]!, args[4]!, args[5]!]);
            }
          } else if (
            fn === OPS.paintImageXObject ||
            fn === OPS.paintInlineImageXObject ||
            fn === OPS.paintImageMaskXObject
          ) {
            const full = multiply(viewportMatrix, ctm);
            const corners = [apply(full, 0, 0), apply(full, 1, 0), apply(full, 1, 1), apply(full, 0, 1)];
            const xs = corners.map((point) => point[0]);
            const ys = corners.map((point) => point[1]);
            const x0 = clamp01(Math.min(...xs) / viewport.width);
            const x1 = clamp01(Math.max(...xs) / viewport.width);
            const y0 = clamp01(Math.min(...ys) / viewport.height);
            const y1 = clamp01(Math.max(...ys) / viewport.height);
            const w = x1 - x0;
            const h = y1 - y0;
            if (w * viewport.width >= 10 && h * viewport.height >= 10) {
              images.push({ x: x0, y: y0, w, h });
            }
          }
        }
        images.sort((a, b) => a.w * a.h - b.w * b.h);
        ctx.respond('plugin:images', { page: pageNumber, images });
        return;
      }

      if (data.type === HOST_HIGHLIGHT_PAGE) {
        const opened = await ensureOpen();
        const pageNumber = Math.min(Math.max(1, Math.round(Number(data.page) || 1)), opened.numPages);
        const rawGroups = Array.isArray(data.groups) ? (data.groups as unknown[]) : [];
        const groups: HighlightGroupRequest[] = [];
        for (const rawGroup of rawGroups.slice(0, 16)) {
          if (!rawGroup || typeof rawGroup !== 'object') continue;
          const group = rawGroup as Record<string, unknown>;
          const key = typeof group.key === 'string' ? group.key.slice(0, 8) : '';
          const terms = Array.isArray(group.terms)
            ? (group.terms as unknown[])
                .filter((term): term is string => typeof term === 'string' && term.trim().length >= 2)
                .map((term) => term.trim())
                .slice(0, 40)
            : [];
          if (key && terms.length > 0) groups.push({ key, terms });
        }
        if (groups.length === 0) {
          ctx.respond('plugin:highlights', { page: pageNumber, boxes: [] });
          return;
        }
        const page = await opened.getPage(pageNumber);
        try {
          const viewport = page.getViewport({ scale: 1 });
          const content = await page.getTextContent();
          const prepared = prepareTextItems(
            content.items as Array<Record<string, unknown>>,
            viewport,
          );
          const boxes = highlightBoxesFromItems(prepared, groups, viewport.width, viewport.height);
          ctx.respond('plugin:highlights', { page: pageNumber, boxes });
        } finally {
          page.cleanup();
        }
        return;
      }

      if (data.type === HOST_TEXT_LAYER) {
        const opened = await ensureOpen();
        const pageNumber = Math.min(Math.max(1, Math.round(Number(data.page) || 1)), opened.numPages);
        const page = await opened.getPage(pageNumber);
        try {
          const viewport = page.getViewport({ scale: 1 });
          const content = await page.getTextContent();
          const clamp = (value: number) => Math.min(1, Math.max(0, value));
          const items = prepareTextItems(content.items as Array<Record<string, unknown>>, viewport)
            .slice(0, MAX_TEXT_LAYER_ITEMS)
            .map((item) => ({
              text: item.str,
              x: clamp(item.left / viewport.width),
              y: clamp(item.top / viewport.height),
              w: clamp(item.width / viewport.width),
              h: clamp(item.height / viewport.height),
            }));
          ctx.respond('plugin:text-layer', { page: pageNumber, items });
        } finally {
          page.cleanup();
        }
        return;
      }

      if (data.type === HOST_TABLE_PICK) {
        const opened = await ensureOpen();
        const pageNumber = Math.min(Math.max(1, Math.round(Number(data.page) || 1)), opened.numPages);
        const page = await opened.getPage(pageNumber);
        const viewport = page.getViewport({ scale: 1 });
        const content = await page.getTextContent();
        const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
        const boxes: GridItem[] = [];
        for (const raw of content.items as Array<Record<string, unknown>>) {
          const str = typeof raw.str === 'string' ? raw.str : '';
          if (str.trim().length === 0) continue;
          const transform = raw.transform as number[] | undefined;
          if (!transform || transform.length < 6) continue;
          const tx = Util.transform(viewport.transform, transform);
          const fontSize = Math.hypot(tx[2] ?? 0, tx[3] ?? 0) || Number(raw.height) || 10;
          const left = tx[4] ?? 0;
          const top = (tx[5] ?? 0) - fontSize;
          const width = Math.max(Number(raw.width) || 0, fontSize * 0.5);
          const height = fontSize * 1.1;
          boxes.push({
            text: str,
            x: clamp01(left / viewport.width),
            y: clamp01(top / viewport.height),
            w: clamp01(width / viewport.width),
            h: clamp01(height / viewport.height),
          });
        }
        const table = pickTable(boxes, Number(data.x) || 0, Number(data.y) || 0);
        ctx.respond('plugin:table', { page: pageNumber, table });
        return;
      }
    },
  });
}

window.addEventListener(
  'pagehide',
  () => {
    if (destroyDoc) void destroyDoc().catch(() => undefined);
  },
  { once: true },
);
