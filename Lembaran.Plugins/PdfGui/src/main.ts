/**
 * Lembaran PdfGui — the visible PDF viewer / minimal writer GUI plugin.
 *
 * The GUI owns no PDF engine: it frames the headless `pdf-reader` engine for viewing/extraction and
 * the headless `pdf-writer` engine for writing, speaking Lembaran's contract to both. Each capability
 * is independent — with only the reader installed it is a viewer; with only the writer installed it
 * can still write a PDF; with neither it says so honestly. Styling uses only `--lem-*` tokens with
 * Lembaran defaults, overridable by a host via `host:theme`.
 */
import { CONTRACT, attachPluginChannel } from '../../contract/lembaran-contract.js';
import { FramedEngine } from './engine.js';

const CONTRACT_VERSION = 1;

const el = {
  name: document.getElementById('pg-name') as HTMLSpanElement,
  prev: document.getElementById('pg-prev') as HTMLButtonElement,
  next: document.getElementById('pg-next') as HTMLButtonElement,
  page: document.getElementById('pg-page') as HTMLSpanElement,
  mode: document.getElementById('pg-mode') as HTMLButtonElement,
  selectTool: document.getElementById('pg-select') as HTMLButtonElement,
  snipTool: document.getElementById('pg-snip') as HTMLButtonElement,
  tableTool: document.getElementById('pg-table') as HTMLButtonElement,
  confirmBar: document.getElementById('pg-confirm') as HTMLDivElement,
  confirmText: document.getElementById('pg-confirm-text') as HTMLSpanElement,
  confirmAdd: document.getElementById('pg-confirm-add') as HTMLButtonElement,
  confirmCancel: document.getElementById('pg-confirm-cancel') as HTMLButtonElement,
  menu: document.getElementById('pg-menu') as HTMLDivElement,
  menuAdd: document.getElementById('pg-menu-add') as HTMLButtonElement,
  menuClear: document.getElementById('pg-menu-clear') as HTMLButtonElement,
  zoomOut: document.getElementById('pg-zoom-out') as HTMLButtonElement,
  zoomIn: document.getElementById('pg-zoom-in') as HTMLButtonElement,
  zoom: document.getElementById('pg-zoom') as HTMLSpanElement,
  writeOpen: document.getElementById('pg-write-open') as HTMLButtonElement,
  stage: document.getElementById('pg-stage') as HTMLElement,
  note: document.getElementById('pg-note') as HTMLParagraphElement,
  legend: document.getElementById('pg-legend') as HTMLDivElement,
  pages: document.getElementById('pg-pages') as HTMLDivElement,
  writePanel: document.getElementById('pg-write') as HTMLElement,
  wTitle: document.getElementById('pg-w-title') as HTMLInputElement,
  wAuthor: document.getElementById('pg-w-author') as HTMLInputElement,
  wPage: document.getElementById('pg-w-page') as HTMLSelectElement,
  wBody: document.getElementById('pg-w-body') as HTMLTextAreaElement,
  wCancel: document.getElementById('pg-w-cancel') as HTMLButtonElement,
  wCreate: document.getElementById('pg-w-create') as HTMLButtonElement,
  wStatus: document.getElementById('pg-w-status') as HTMLSpanElement,
};

const params = new URLSearchParams(location.search);
const sourcePath = params.get('path');
const sourceName = params.get('name') ?? 'document.pdf';
const sourceTitle = params.get('title')?.trim() ?? '';
const displayName = sourceTitle || sourceName;
const hosted = Boolean(params.get('host'));
document.title = `${displayName} — PDF GUI`;
el.name.textContent = displayName;
el.name.title = displayName === sourceName ? sourceName : `${displayName} — file: ${sourceName}`;

const ZOOM_STEPS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 1.75, 2, 2.5] as const;

let reader: FramedEngine | null = null;
let readerUnavailable = false;
let initPromise: Promise<void> | null = null;
let writer: FramedEngine | null = null;
let writerConnecting: Promise<FramedEngine> | null = null;

let pageCount = 0;
let currentPage = 1;
let zoom = 1;
let mode: 'scroll' | 'page' = 'scroll';
let slots: HTMLDivElement[] = [];
let slotTops: number[] = [];
let measureFrame = 0;
let scrollFrame = 0;

type AnnotationTool = 'none' | 'select' | 'snip' | 'table';
type SnipKind = 'figure' | 'snip' | 'table';
let pendingKind: SnipKind = 'snip';
/** Hosted readers default the figure tools off until the host says this is an SLR opening. */
let snipToolsEnabled = !hosted;

interface ImageBox {
  x: number;
  y: number;
  w: number;
  h: number;
}
const imageBoxes = new Map<number, Promise<ImageBox[]>>();

interface HighlightGroup {
  key: string;
  label: string;
  color: string;
  terms: string[];
}

interface HighlightBox {
  x: number;
  y: number;
  w: number;
  h: number;
  key: string;
}

let highlights: { enabled: boolean; groups: HighlightGroup[] } = { enabled: false, groups: [] };
let highlightSignature = '';
const highlightCache = new Map<number, { signature: string; boxes: HighlightBox[] }>();
const highlightPending = new Map<number, { signature: string; promise: Promise<HighlightBox[]> }>();

interface TextLayerItem {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
const textLayerCache = new Map<number, TextLayerItem[]>();
const textLayerPending = new Map<number, Promise<TextLayerItem[]>>();
const MAX_TEXT_LAYER_ITEMS = 3_000;

interface TableBox {
  x: number;
  y: number;
  w: number;
  h: number;
  rows: number;
  cols: number;
}

interface SnipSelection {
  slot: HTMLDivElement;
  page: number;
  box: HTMLDivElement;
  /** Selection rectangle in CSS pixels inside the displayed page image. */
  x: number;
  y: number;
  w: number;
  h: number;
  imgW: number;
  imgH: number;
}
let tool: AnnotationTool = 'none';
let selection: SnipSelection | null = null;
let drag: {
  slot: HTMLDivElement;
  page: number;
  box: HTMLDivElement;
  imgLeft: number;
  imgTop: number;
  imgW: number;
  imgH: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  w: number;
  h: number;
} | null = null;

function clearSelection(): void {
  if (selection) selection.box.remove();
  if (drag) drag.box.remove();
  selection = null;
  drag = null;
  el.confirmBar.hidden = true;
  el.menu.hidden = true;
}

function hideMenus(): void {
  el.menu.hidden = true;
  el.confirmBar.hidden = true;
}

function applyTool(next: AnnotationTool): void {
  if (next !== 'none' && !snipToolsEnabled) next = 'none';
  tool = next;
  clearSelection();
  el.stage.classList.toggle('is-tool-active', tool !== 'none');
  el.selectTool.classList.toggle('is-active', tool === 'select');
  el.snipTool.classList.toggle('is-active', tool === 'snip');
  el.tableTool.classList.toggle('is-active', tool === 'table');
  updateControls();
  if (pageCount === 0) return;
  if (tool === 'snip') {
    setNote('Drag over the page to snip an area, then confirm Add to figures or Cancel. Esc cancels.');
  } else if (tool === 'select') {
    setNote('Click an image to highlight it (or right-click it), then choose Add to figures. Esc cancels.');
  } else if (tool === 'table') {
    setNote('Click inside a table to pick its cells as a table object. Esc cancels.');
  } else {
    setNote(null);
  }
}

function applySnipTools(enabled: boolean): void {
  snipToolsEnabled = enabled;
  if (!enabled && tool !== 'none') applyTool('none');
  updateControls();
}

function toggleTool(next: 'select' | 'snip' | 'table'): void {
  if (!snipToolsEnabled) return;
  applyTool(tool === next ? 'none' : next);
}

function placeBox(box: HTMLDivElement, left: number, top: number, w: number, h: number): void {
  box.style.left = `${left}px`;
  box.style.top = `${top}px`;
  box.style.width = `${Math.max(1, w)}px`;
  box.style.height = `${Math.max(1, h)}px`;
}

/** Crops the selected region out of the displayed page image and sends it to the host as `plugin:snip`. */
function emitSnip(kind: 'figure' | 'snip' | 'table'): void {
  if (!snipToolsEnabled) return;
  if (!selection) return;
  const img = selection.slot.querySelector<HTMLImageElement>('img');
  if (!img || img.naturalWidth === 0 || img.naturalHeight === 0) return;
  const scaleX = img.naturalWidth / selection.imgW;
  const scaleY = img.naturalHeight / selection.imgH;
  const sx = Math.max(0, Math.min(img.naturalWidth - 1, Math.round(selection.x * scaleX)));
  const sy = Math.max(0, Math.min(img.naturalHeight - 1, Math.round(selection.y * scaleY)));
  const sw = Math.max(1, Math.min(img.naturalWidth - sx, Math.round(selection.w * scaleX)));
  const sh = Math.max(1, Math.min(img.naturalHeight - sy, Math.round(selection.h * scaleY)));
  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const context = canvas.getContext('2d');
  if (!context) return;
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, sw, sh);
  context.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  const page = Number(selection.slot.dataset.page) || selection.page || 1;
  const snip = {
    page,
    kind,
    dataUrl: canvas.toDataURL('image/png'),
    rect: {
      x: selection.x / selection.imgW,
      y: selection.y / selection.imgH,
      w: selection.w / selection.imgW,
      h: selection.h / selection.imgH,
    },
    vector: true,
  };
  window.parent.postMessage({ source: 'lembaran:pdf-gui', type: 'plugin:snip', snip }, location.origin);
  applyTool('none');
}

function openMenu(x: number, y: number): void {
  el.menu.style.left = `${Math.max(4, Math.min(window.innerWidth - 160, x))}px`;
  el.menu.style.top = `${Math.max(4, Math.min(window.innerHeight - 82, y))}px`;
  el.menu.hidden = false;
  el.confirmBar.hidden = true;
}

interface SlotGeo {
  slot: HTMLDivElement;
  img: HTMLImageElement;
  imgRect: DOMRect;
  slotRect: DOMRect;
  page: number;
}

function slotGeometry(slot: HTMLDivElement): SlotGeo | null {
  const img = slot.querySelector<HTMLImageElement>('img');
  if (!img || img.hidden || img.naturalWidth === 0 || img.naturalHeight === 0) return null;
  const imgRect = img.getBoundingClientRect();
  const slotRect = slot.getBoundingClientRect();
  if (imgRect.width <= 0 || imgRect.height <= 0) return null;
  return { slot, img, imgRect, slotRect, page: Number(slot.dataset.page) || 1 };
}

function locateImages(page: number): Promise<ImageBox[]> {
  let pending = imageBoxes.get(page);
  if (!pending) {
    if (!reader) return Promise.resolve([]);
    pending = reader
      .call<{ images?: ImageBox[] }>('host:locate', { page })
      .then((response) =>
        Array.isArray(response.images)
          ? response.images.filter(
              (box) =>
                box &&
                Number.isFinite(box.x) &&
                Number.isFinite(box.y) &&
                Number.isFinite(box.w) &&
                Number.isFinite(box.h) &&
                box.w > 0 &&
                box.h > 0,
            )
          : [],
      )
      .catch(() => []);
    imageBoxes.set(page, pending);
  }
  return pending;
}

function showSelection(geo: SlotGeo, box: ImageBox, kind: SnipKind): void {
  clearSelection();
  const imgLeft = geo.imgRect.left - geo.slotRect.left;
  const imgTop = geo.imgRect.top - geo.slotRect.top;
  const x = Math.max(0, Math.min(1, box.x)) * geo.imgRect.width;
  const y = Math.max(0, Math.min(1, box.y)) * geo.imgRect.height;
  const right = Math.max(0, Math.min(1, box.x + box.w)) * geo.imgRect.width;
  const bottom = Math.max(0, Math.min(1, box.y + box.h)) * geo.imgRect.height;
  const w = Math.max(1, right - x);
  const h = Math.max(1, bottom - y);
  const selectionBox = document.createElement('div');
  selectionBox.className = 'pg-sel';
  geo.slot.appendChild(selectionBox);
  placeBox(selectionBox, imgLeft + x, imgTop + y, w, h);
  selection = {
    slot: geo.slot,
    page: Number(geo.slot.dataset.page) || geo.page || 1,
    box: selectionBox,
    x,
    y,
    w,
    h,
    imgW: geo.imgRect.width,
    imgH: geo.imgRect.height,
  };
  pendingKind = kind;
}

async function selectImageAt(
  geo: SlotGeo,
  clientX: number,
  clientY: number,
  openMenuAfter: boolean,
): Promise<boolean> {
  const nx = (clientX - geo.imgRect.left) / geo.imgRect.width;
  const ny = (clientY - geo.imgRect.top) / geo.imgRect.height;
  if (nx < 0 || ny < 0 || nx > 1 || ny > 1) return false;
  const boxes = await locateImages(geo.page);
  const tolerance = 0.006;
  const hits = boxes.filter(
    (box) =>
      nx >= box.x - tolerance &&
      nx <= box.x + box.w + tolerance &&
      ny >= box.y - tolerance &&
      ny <= box.y + box.h + tolerance,
  );
  if (hits.length === 0) {
    if (openMenuAfter) setNote('No embedded image under the cursor — use Snip to pick a region.');
    return false;
  }
  hits.sort((a, b) => a.w * a.h - b.w * b.h);
  showSelection(geo, hits[0]!, 'figure');
  if (openMenuAfter) {
    openMenu(clientX, clientY);
  } else {
    setNote('Image selected — right-click it and choose Add to figures. Esc cancels.');
  }
  return true;
}

async function pickTableAt(geo: SlotGeo, clientX: number, clientY: number): Promise<void> {
  if (!reader) return;
  const nx = (clientX - geo.imgRect.left) / geo.imgRect.width;
  const ny = (clientY - geo.imgRect.top) / geo.imgRect.height;
  if (nx < 0 || ny < 0 || nx > 1 || ny > 1) return;
  try {
    const response = await reader.call<{ table?: TableBox | null }>('host:table-pick', {
      page: geo.page,
      x: nx,
      y: ny,
    });
    const table = response.table;
    if (!table || !(table.w > 0) || !(table.h > 0)) {
      setNote('No table found at that spot — click inside a table’s cells. Esc cancels.');
      return;
    }
    showSelection(geo, table, 'table');
    el.confirmText.textContent = `Add table (${table.rows} rows × ${table.cols} cols) to figures?`;
    el.menu.hidden = true;
    el.confirmBar.hidden = false;
  } catch {
    setNote('The table picker could not read this page.');
  }
}

interface PageImage {
  src: string;
  width: number;
  height: number;
  scale: number;
}
const images = new Map<number, PageImage>();
const pendingRender = new Set<string>();

function setNote(text: string | null): void {
  el.note.textContent = text ?? '';
  el.note.hidden = !text;
}

function renderLegend(): void {
  el.legend.textContent = '';
  if (!highlights.enabled || highlights.groups.length === 0) {
    el.legend.hidden = true;
    return;
  }
  el.legend.hidden = false;
  const title = document.createElement('span');
  title.className = 'pg-legend__title';
  title.textContent = 'Highlights';
  el.legend.appendChild(title);
  for (const group of highlights.groups) {
    const chip = document.createElement('span');
    chip.className = 'pg-legend__chip';
    chip.title = `${group.key}: ${group.label}`;
    if (group.color) chip.style.setProperty('--pg-mark-color', group.color);
    const strong = document.createElement('strong');
    strong.textContent = group.key;
    chip.appendChild(strong);
    chip.appendChild(document.createTextNode(group.label));
    el.legend.appendChild(chip);
  }
}

function parseHighlightGroups(raw: unknown): HighlightGroup[] {
  if (!Array.isArray(raw)) return [];
  const groups: HighlightGroup[] = [];
  for (const entry of raw.slice(0, 16)) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const key = typeof record.key === 'string' ? record.key.trim().slice(0, 8) : '';
    const label = typeof record.label === 'string' ? record.label.trim().slice(0, 60) : '';
    const color = typeof record.color === 'string' ? record.color.trim().slice(0, 64) : '';
    const terms = Array.isArray(record.terms)
      ? (record.terms as unknown[])
          .filter((term): term is string => typeof term === 'string' && term.trim().length >= 2)
          .map((term) => term.trim().slice(0, 200))
          .slice(0, 60)
      : [];
    if (key && label && terms.length > 0) groups.push({ key, label, color, terms });
  }
  return groups;
}

function applyHighlights(raw: unknown): void {
  const record = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const enabled = record.enabled === true;
  const groups = parseHighlightGroups(record.groups);
  const signature = JSON.stringify([
    enabled,
    groups.map((group) => [group.key, group.label, group.color, group.terms]),
  ]);
  if (signature === highlightSignature) return;
  highlightSignature = signature;
  highlights = { enabled, groups };
  highlightCache.clear();
  renderLegend();
  for (const slot of slots) {
    const page = Number(slot.dataset.page);
    if (Number.isFinite(page)) renderHighlights(page);
  }
}

function boxesForPage(page: number): Promise<HighlightBox[]> {
  if (!reader || !highlights.enabled || highlights.groups.length === 0) return Promise.resolve([]);
  const signature = highlightSignature;
  const cached = highlightCache.get(page);
  if (cached && cached.signature === signature) return Promise.resolve(cached.boxes);
  const pending = highlightPending.get(page);
  if (pending && pending.signature === signature) return pending.promise;
  const request = reader
    .call<{ boxes?: unknown[] }>('host:highlight-page', {
      page,
      groups: highlights.groups.map((group) => ({ key: group.key, terms: group.terms })),
    })
    .then((response) => {
      const boxes: HighlightBox[] = [];
      if (Array.isArray(response.boxes)) {
        for (const rawBox of response.boxes) {
          if (!rawBox || typeof rawBox !== 'object') continue;
          const box = rawBox as Record<string, unknown>;
          const x = Number(box.x);
          const y = Number(box.y);
          const w = Number(box.w);
          const h = Number(box.h);
          const key = typeof box.key === 'string' ? box.key : '';
          if (
            !key ||
            !Number.isFinite(x) ||
            !Number.isFinite(y) ||
            !Number.isFinite(w) ||
            !Number.isFinite(h) ||
            w <= 0 ||
            h <= 0
          ) {
            continue;
          }
          boxes.push({
            x: Math.min(1, Math.max(0, x)),
            y: Math.min(1, Math.max(0, y)),
            w: Math.min(1, Math.max(0, w)),
            h: Math.min(1, Math.max(0, h)),
            key,
          });
        }
      }
      if (highlightSignature === signature) highlightCache.set(page, { signature, boxes });
      return boxes;
    })
    .catch(() => []);
  highlightPending.set(page, { signature, promise: request });
  void request.finally(() => {
    if (highlightPending.get(page)?.promise === request) highlightPending.delete(page);
  });
  return request;
}

function renderHighlights(page: number): void {
  const slot = slots.find((candidate) => Number(candidate.dataset.page) === page);
  if (!slot) return;
  for (const previous of slot.querySelectorAll('.pg-highlight-layer')) previous.remove();
  if (!highlights.enabled || highlights.groups.length === 0) return;
  const img = slot.querySelector<HTMLImageElement>('img');
  if (!img || img.hidden) return;
  const width = img.offsetWidth || Number.parseFloat(img.style.width) || 0;
  const height = img.offsetHeight || Number.parseFloat(img.style.height) || 0;
  if (width <= 0 || height <= 0) return;
  const layer = document.createElement('div');
  layer.className = 'pg-highlight-layer';
  layer.style.left = `${img.offsetLeft}px`;
  layer.style.top = `${img.offsetTop}px`;
  layer.style.width = `${width}px`;
  layer.style.height = `${height}px`;
  slot.appendChild(layer);
  const signature = highlightSignature;
  const groupMeta = new Map(highlights.groups.map((group) => [group.key, group] as const));
  void boxesForPage(page).then((boxes) => {
    if (layer.parentElement !== slot || signature !== highlightSignature) return;
    for (const box of boxes) {
      const meta = groupMeta.get(box.key);
      if (!meta) continue;
      const mark = document.createElement('div');
      mark.className = 'pg-highlight-box';
      if (meta.color) mark.style.setProperty('--pg-mark-color', meta.color);
      mark.style.left = `${box.x * 100}%`;
      mark.style.top = `${box.y * 100}%`;
      mark.style.width = `${box.w * 100}%`;
      mark.style.height = `${box.h * 100}%`;
      mark.title = `${meta.key}: ${meta.label}`;
      layer.appendChild(mark);
    }
  });
}

function textItemsForPage(page: number): Promise<TextLayerItem[]> {
  if (!reader) return Promise.resolve([]);
  const cached = textLayerCache.get(page);
  if (cached) return Promise.resolve(cached);
  const pending = textLayerPending.get(page);
  if (pending) return pending;
  const request = reader
    .call<{ items?: unknown[] }>('host:text-layer', { page })
    .then((response) => {
      const items: TextLayerItem[] = [];
      if (Array.isArray(response.items)) {
        for (const raw of response.items.slice(0, MAX_TEXT_LAYER_ITEMS)) {
          if (!raw || typeof raw !== 'object') continue;
          const record = raw as Record<string, unknown>;
          const text = typeof record.text === 'string' ? record.text : '';
          if (!text.trim()) continue;
          const x = Number(record.x);
          const y = Number(record.y);
          const w = Number(record.w);
          const h = Number(record.h);
          if (
            !Number.isFinite(x) ||
            !Number.isFinite(y) ||
            !Number.isFinite(w) ||
            !Number.isFinite(h) ||
            w <= 0 ||
            h <= 0
          ) {
            continue;
          }
          items.push({
            text,
            x: Math.min(1, Math.max(0, x)),
            y: Math.min(1, Math.max(0, y)),
            w: Math.min(1, Math.max(0, w)),
            h: Math.min(1, Math.max(0, h)),
          });
        }
      }
      textLayerCache.set(page, items);
      return items;
    })
    .catch(() => []);
  textLayerPending.set(page, request);
  void request.finally(() => {
    if (textLayerPending.get(page) === request) textLayerPending.delete(page);
  });
  return request;
}

/** Transparent, selectable text over the rendered page so the browser's own selection + Ctrl+C copies text. */
function renderTextLayer(page: number): void {
  const slot = slots.find((candidate) => Number(candidate.dataset.page) === page);
  if (!slot) return;
  for (const previous of slot.querySelectorAll('.pg-text-layer')) previous.remove();
  const img = slot.querySelector<HTMLImageElement>('img');
  if (!img || img.hidden) return;
  const width = img.offsetWidth || Number.parseFloat(img.style.width) || 0;
  const height = img.offsetHeight || Number.parseFloat(img.style.height) || 0;
  if (width <= 0 || height <= 0) return;
  const layer = document.createElement('div');
  layer.className = 'pg-text-layer';
  layer.style.left = `${img.offsetLeft}px`;
  layer.style.top = `${img.offsetTop}px`;
  layer.style.width = `${width}px`;
  layer.style.height = `${height}px`;
  slot.appendChild(layer);
  void textItemsForPage(page).then((items) => {
    if (layer.parentElement !== slot || !img.isConnected) return;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    const fontFamily = 'sans-serif';
    const fragment = document.createDocumentFragment();
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index]!;
      const next = items[index + 1];
      let suffix = '';
      if (next) {
        const sameLine = Math.abs(next.y - item.y) <= Math.max(item.h, next.h) * 0.5;
        const gap = next.x - (item.x + item.w);
        const separated = !sameLine || gap > 0.002;
        if (separated && !/\s$/.test(item.text) && !/^\s/.test(next.text)) suffix = ' ';
      }
      const span = document.createElement('span');
      span.className = 'pg-text-item';
      span.textContent = item.text + suffix;
      const fontPx = Math.max(2, (item.h * height) / 1.15);
      let scaleX = 1;
      if (context) {
        context.font = `${fontPx}px ${fontFamily}`;
        const natural = context.measureText(item.text).width;
        if (natural > 0.01) scaleX = (item.w * width) / natural;
      }
      span.style.left = `${item.x * width}px`;
      span.style.top = `${item.y * height}px`;
      span.style.fontSize = `${fontPx}px`;
      span.style.fontFamily = fontFamily;
      span.style.transform = `scaleX(${scaleX})`;
      fragment.appendChild(span);
    }
    layer.appendChild(fragment);
  });
}

function currentRenderScale(): number {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  return Math.min(3, Math.max(0.5, zoom * dpr));
}

function readableError(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

function updateControls(): void {
  el.prev.disabled = pageCount === 0 || currentPage <= 1;
  el.next.disabled = pageCount === 0 || currentPage >= pageCount;
  el.page.textContent = pageCount > 0 ? `${currentPage} / ${pageCount}` : '—';
  el.mode.disabled = pageCount === 0;
  el.mode.textContent = mode === 'scroll' ? 'Scroll' : 'Page';
  el.mode.classList.toggle('is-active', mode === 'page');
  el.selectTool.hidden = !snipToolsEnabled;
  el.snipTool.hidden = !snipToolsEnabled;
  el.tableTool.hidden = !snipToolsEnabled;
  el.selectTool.disabled = pageCount === 0 || !snipToolsEnabled;
  el.snipTool.disabled = pageCount === 0 || !snipToolsEnabled;
  el.tableTool.disabled = pageCount === 0 || !snipToolsEnabled;
  el.selectTool.classList.toggle('is-active', tool === 'select');
  el.snipTool.classList.toggle('is-active', tool === 'snip');
  el.tableTool.classList.toggle('is-active', tool === 'table');
  el.zoomOut.disabled = pageCount === 0;
  el.zoomIn.disabled = pageCount === 0;
  el.zoom.textContent = `${Math.round(zoom * 100)}%`;
}

function baseWidth(): number {
  const available = Math.max(240, el.stage.clientWidth - 32);
  return Math.min(available, 860);
}

function clearPages(): void {
  el.pages.textContent = '';
  slots = [];
  slotTops = [];
}

function createSlot(page: number): void {
  const slot = document.createElement('div');
  slot.className = 'pg-slot';
  slot.dataset.page = String(page);

  const placeholder = document.createElement('div');
  placeholder.className = 'pg-page-placeholder';
  placeholder.dataset.placeholder = 'true';
  const width = baseWidth() * zoom;
  placeholder.style.width = `${width}px`;
  placeholder.style.height = `${width * 1.414}px`;
  slot.appendChild(placeholder);

  const img = document.createElement('img');
  img.className = 'pg-page-img';
  img.alt = `Page ${page}`;
  img.hidden = true;
  slot.appendChild(img);
  el.pages.appendChild(slot);
  slots.push(slot);
}

function applyImage(page: number): void {
  const image = images.get(page);
  if (!image) return;
  const slot = slots.find((candidate) => Number(candidate.dataset.page) === page);
  if (!slot) return;
  const placeholder = slot.querySelector<HTMLElement>('[data-placeholder="true"]');
  const img = slot.querySelector<HTMLImageElement>('img');
  if (!placeholder || !img) return;
  const width = (image.width * zoom) / image.scale;
  const height = (image.height * zoom) / image.scale;
  img.src = image.src;
  img.style.width = `${width}px`;
  img.style.height = `${height}px`;
  img.hidden = false;
  placeholder.hidden = true;
  renderTextLayer(page);
  renderHighlights(page);
  centerHorizontally();
}

function centerHorizontally(): void {
  requestAnimationFrame(() => {
    const max = el.stage.scrollWidth - el.stage.clientWidth;
    el.stage.scrollLeft = max > 0 ? Math.round(max / 2) : 0;
  });
}

function scheduleMeasure(): void {
  if (mode !== 'scroll') return;
  if (measureFrame !== 0) return;
  measureFrame = requestAnimationFrame(() => {
    measureFrame = 0;
    slotTops = slots.map((slot) => slot.offsetTop);
  });
}

function visiblePageRange(): { first: number; last: number } {
  if (slots.length === 0) return { first: 1, last: 1 };
  const top = el.stage.scrollTop;
  const bottom = top + el.stage.clientHeight;
  let first = 0;
  let last = 0;
  let found = false;
  for (let index = 0; index < slots.length; index += 1) {
    const slotTop = slotTops[index] ?? slots[index]!.offsetTop;
    const slotBottom = slotTop + slots[index]!.offsetHeight;
    if (slotBottom >= top && slotTop <= bottom) {
      if (!found) first = index;
      last = index;
      found = true;
    }
  }
  return found ? { first: first + 1, last: last + 1 } : { first: currentPage, last: currentPage };
}

async function ensureRendered(page: number): Promise<void> {
  if (!reader || page < 1 || page > pageCount) return;
  const scale = currentRenderScale();
  const existing = images.get(page);
  if (existing && Math.abs(existing.scale - scale) < 0.01) {
    applyImage(page);
    return;
  }
  const key = `${page}@${scale.toFixed(3)}`;
  if (pendingRender.has(key)) return;
  pendingRender.add(key);
  try {
    const response = await reader.call<{
      page?: number;
      width?: number;
      height?: number;
      dataUrl?: string;
    }>(CONTRACT.host.render, { page, scale });
    if (typeof response.dataUrl === 'string' && response.dataUrl.length > 0) {
      images.set(page, {
        src: response.dataUrl,
        width: Number(response.width) || 1,
        height: Number(response.height) || 1,
        scale,
      });
      applyImage(page);
      scheduleMeasure();
      if (el.note.textContent === 'Opening…') setNote(null);
    }
  } catch (error) {
    if (page === 1) setNote(readableError(error));
  } finally {
    pendingRender.delete(key);
  }
}

function renderVisiblePages(): void {
  if (!reader || pageCount === 0) return;
  if (mode === 'page') {
    void ensureRendered(currentPage);
    return;
  }
  const range = visiblePageRange();
  for (let page = Math.max(1, range.first - 1); page <= Math.min(pageCount, range.last + 1); page += 1) {
    void ensureRendered(page);
  }
}

function buildLayout(): void {
  clearSelection();
  clearPages();
  if (pageCount === 0) {
    updateControls();
    return;
  }
  if (mode === 'page') {
    currentPage = Math.min(Math.max(1, currentPage), pageCount);
    createSlot(currentPage);
    updateControls();
    renderVisiblePages();
    centerHorizontally();
    return;
  }
  for (let page = 1; page <= pageCount; page += 1) createSlot(page);
  updateControls();
  scheduleMeasure();
  requestAnimationFrame(() => {
    slotTops = slots.map((slot) => slot.offsetTop);
    renderVisiblePages();
    centerHorizontally();
    if (currentPage > 1) {
      const target = slots[currentPage - 1];
      if (target) el.stage.scrollTop = target.offsetTop;
    }
  });
}

function goToPage(page: number): void {
  if (pageCount === 0) return;
  const next = Math.min(Math.max(1, Math.round(page)), pageCount);
  currentPage = next;
  if (mode === 'page') {
    buildLayout();
    return;
  }
  const target = slots[next - 1];
  if (target) el.stage.scrollTop = target.offsetTop;
  if (images.get(next)) applyImage(next);
  updateControls();
  renderVisiblePages();
}

function onScroll(): void {
  if (mode !== 'scroll' || pageCount === 0) return;
  if (scrollFrame !== 0) return;
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0;
    const top = el.stage.scrollTop + 80;
    let page = 1;
    for (let index = 0; index < slots.length; index += 1) {
      const slotTop = slotTops[index] ?? slots[index]!.offsetTop;
      if (slotTop <= top) page = index + 1;
      else break;
    }
    if (page !== currentPage) {
      currentPage = page;
      updateControls();
    }
    renderVisiblePages();
  });
}

function stepZoom(direction: 1 | -1): void {
  const currentIndex = ZOOM_STEPS.findIndex((step) => Math.abs(step - zoom) < 0.01);
  let nextIndex = currentIndex;
  if (currentIndex < 0) {
    nextIndex = direction > 0 ? ZOOM_STEPS.findIndex((step) => step > zoom) : [...ZOOM_STEPS].reverse().findIndex((step) => step < zoom);
    if (nextIndex < 0) nextIndex = direction > 0 ? ZOOM_STEPS.length - 1 : 0;
    if (direction < 0 && nextIndex >= 0) nextIndex = ZOOM_STEPS.length - 1 - nextIndex;
  } else {
    nextIndex = Math.min(ZOOM_STEPS.length - 1, Math.max(0, currentIndex + direction));
  }
  zoom = ZOOM_STEPS[nextIndex] ?? 1;
  clearSelection();
  // Resize slots immediately; new page images arrive at the new scale through renderVisiblePages().
  for (const slot of slots) {
    const page = Number(slot.dataset.page);
    const placeholder = slot.querySelector<HTMLElement>('[data-placeholder="true"]');
    if (placeholder && !placeholder.hidden) {
      const width = baseWidth() * zoom;
      placeholder.style.width = `${width}px`;
      placeholder.style.height = `${width * 1.414}px`;
    }
    if (images.has(page)) applyImage(page);
  }
  updateControls();
  scheduleMeasure();
  renderVisiblePages();
  centerHorizontally();
}

el.prev.addEventListener('click', () => goToPage(currentPage - 1));
el.next.addEventListener('click', () => goToPage(currentPage + 1));
el.stage.addEventListener('scroll', onScroll, { passive: true });
el.mode.addEventListener('click', () => {
  mode = mode === 'scroll' ? 'page' : 'scroll';
  buildLayout();
});
el.zoomOut.addEventListener('click', () => stepZoom(-1));
el.zoomIn.addEventListener('click', () => stepZoom(1));
el.selectTool.addEventListener('click', () => toggleTool('select'));
el.snipTool.addEventListener('click', () => toggleTool('snip'));
el.tableTool.addEventListener('click', () => toggleTool('table'));

// Mouse-wheel scrolling is for scrolling the page; never let Ctrl/pinch-wheel zoom the frame.
el.stage.addEventListener(
  'wheel',
  (event) => {
    if (event.ctrlKey || event.metaKey) event.preventDefault();
  },
  { passive: false },
);

// ---- Selection tools ----
// Snip: drag a region -> confirm bar. Select image: click an image (or right-click it) -> menu.
// Table: click inside a table -> grid picked from the page's text layer -> confirm bar.
el.pages.addEventListener('pointerdown', (event) => {
  if (tool === 'none' || pageCount === 0 || event.button !== 0) return;
  const target = event.target as HTMLElement | null;
  const slot = target?.closest('.pg-slot') as HTMLDivElement | null;
  if (!slot) return;
  const geo = slotGeometry(slot);
  if (!geo) return;
  if (tool === 'select' || tool === 'table') {
    event.preventDefault();
    if (tool === 'select') void selectImageAt(geo, event.clientX, event.clientY, false);
    else void pickTableAt(geo, event.clientX, event.clientY);
    return;
  }
  const imgRect = geo.imgRect;
  const slotRect = geo.slotRect;
  const startX = Math.max(0, Math.min(imgRect.width, event.clientX - imgRect.left));
  const startY = Math.max(0, Math.min(imgRect.height, event.clientY - imgRect.top));
  clearSelection();
  const box = document.createElement('div');
  box.className = 'pg-sel';
  slot.appendChild(box);
  drag = {
    slot,
    page: geo.page,
    box,
    imgLeft: imgRect.left - slotRect.left,
    imgTop: imgRect.top - slotRect.top,
    imgW: imgRect.width,
    imgH: imgRect.height,
    startX,
    startY,
    x: startX,
    y: startY,
    w: 0,
    h: 0,
  };
  placeBox(box, drag.imgLeft + startX, drag.imgTop + startY, 1, 1);
  event.preventDefault();
});

window.addEventListener('pointermove', (event) => {
  if (!drag) return;
  const currentX = Math.max(0, Math.min(drag.imgW, event.clientX - (drag.slot.getBoundingClientRect().left + drag.imgLeft)));
  const currentY = Math.max(0, Math.min(drag.imgH, event.clientY - (drag.slot.getBoundingClientRect().top + drag.imgTop)));
  const x = Math.min(drag.startX, currentX);
  const y = Math.min(drag.startY, currentY);
  const w = Math.abs(currentX - drag.startX);
  const h = Math.abs(currentY - drag.startY);
  drag.x = x;
  drag.y = y;
  drag.w = w;
  drag.h = h;
  placeBox(drag.box, drag.imgLeft + x, drag.imgTop + y, w, h);
});

window.addEventListener('pointerup', () => {
  if (!drag) return;
  const finished = drag;
  drag = null;
  if (finished.w < 10 || finished.h < 10) {
    finished.box.remove();
    return;
  }
  selection = {
    slot: finished.slot,
    page: finished.page,
    box: finished.box,
    x: finished.x,
    y: finished.y,
    w: finished.w,
    h: finished.h,
    imgW: finished.imgW,
    imgH: finished.imgH,
  };
  placeBox(finished.box, finished.imgLeft + finished.x, finished.imgTop + finished.y, finished.w, finished.h);
  pendingKind = 'snip';
  el.confirmText.textContent = `Add snip (p. ${finished.page}) to figures?`;
  el.menu.hidden = true;
  el.confirmBar.hidden = false;
});

el.pages.addEventListener('contextmenu', (event) => {
  if (tool !== 'select') return;
  const target = event.target as HTMLElement | null;
  const slot = target?.closest('.pg-slot') as HTMLDivElement | null;
  if (!slot) return;
  const geo = slotGeometry(slot);
  if (!geo) return;
  event.preventDefault();
  if (selection && selection.slot === slot) {
    const boxRect = selection.box.getBoundingClientRect();
    if (
      event.clientX >= boxRect.left &&
      event.clientX <= boxRect.right &&
      event.clientY >= boxRect.top &&
      event.clientY <= boxRect.bottom
    ) {
      openMenu(event.clientX, event.clientY);
      return;
    }
  }
  void selectImageAt(geo, event.clientX, event.clientY, true);
});

/** The studio suppresses the browser's default context menu everywhere; PDF text still copies with Ctrl/Cmd+C. */
window.addEventListener('contextmenu', (event) => {
  const target = event.target as HTMLElement | null;
  if (target?.closest('input, textarea, [contenteditable="true"]')) return;
  event.preventDefault();
});

el.confirmAdd.addEventListener('click', () => emitSnip(pendingKind));
el.confirmCancel.addEventListener('click', () => {
  clearSelection();
  if (pageCount > 0) {
    setNote(
      tool === 'snip'
        ? 'Drag over the page to snip an area, then confirm Add to figures or Cancel. Esc cancels.'
        : tool === 'table'
          ? 'Click inside a table to pick its cells as a table object. Esc cancels.'
          : tool === 'select'
            ? 'Click an image to highlight it (or right-click it), then choose Add to figures. Esc cancels.'
            : null,
    );
  }
});
el.menuAdd.addEventListener('click', () => emitSnip('figure'));
el.menuClear.addEventListener('click', () => clearSelection());
window.addEventListener('pointerdown', (event) => {
  if (el.menu.hidden || el.menu.contains(event.target as Node)) return;
  el.menu.hidden = true;
});
window.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || tool === 'none') return;
  event.preventDefault();
  applyTool('none');
});

window.addEventListener('resize', () => {
  clearSelection();
  for (const slot of slots) {
    const placeholder = slot.querySelector<HTMLElement>('[data-placeholder="true"]');
    if (placeholder && !placeholder.hidden) {
      const width = baseWidth() * zoom;
      placeholder.style.width = `${width}px`;
      placeholder.style.height = `${width * 1.414}px`;
    }
    const page = Number(slot.dataset.page);
    if (images.has(page)) applyImage(page);
  }
  scheduleMeasure();
  renderVisiblePages();
  centerHorizontally();
});

// ---- External host channel (e.g. a studio framing PdfGui for viewing) ----
applySnipTools(!hosted);
if (hosted) {
  attachPluginChannel({
    plugin: 'pdf-gui',
    contractVersion: CONTRACT_VERSION,
    capabilities: ['extract', 'snip', 'highlights'],
    async onHostMessage(data, ctx) {
      if (data.type === 'host:highlights') {
        applyHighlights(data.highlights);
        return;
      }
      if (data.type === 'host:snip-tools') {
        applySnipTools(data.enabled === true);
        return;
      }
      if (data.type === CONTRACT.host.snipArm) {
        if (snipToolsEnabled && pageCount > 0) applyTool('snip');
        return;
      }
      if (data.type === CONTRACT.host.snipCancel) {
        if (tool !== 'none') applyTool('none');
        return;
      }
      if (data.type === CONTRACT.host.extract) {
        // The host greets on frame `load`, before the engine handshake may have finished: wait once,
        // then say "still opening" while init is pending so the host's short retry window can work.
        if (!reader && initPromise) await initPromise;
        if (!reader) {
          throw new Error(
            readerUnavailable
              ? 'The PDF reader engine is not installed.'
              : 'The reader is still opening.',
          );
        }
        const result = await reader.call<{
          pages?: unknown;
          meta?: unknown;
          truncated?: boolean;
        }>(CONTRACT.host.extract, {
          ...(typeof data.maxPages === 'number' ? { maxPages: data.maxPages } : {}),
          ...(typeof data.maxChars === 'number' ? { maxChars: data.maxChars } : {}),
        });
        ctx.respond(CONTRACT.plugin.text, {
          pages: Array.isArray(result.pages) ? result.pages : [],
          ...(result.meta && typeof result.meta === 'object' ? { meta: result.meta } : {}),
          truncated: result.truncated === true,
        });
        return;
      }
      if (data.type === CONTRACT.host.goTo && typeof data.page === 'number') {
        goToPage(data.page);
      }
    },
  });
}

// ---- Writer capability: independent of the reader ----
async function writerOrConnect(): Promise<FramedEngine> {
  if (writer) return writer;
  if (writerConnecting) return writerConnecting;
  const query = new URLSearchParams({ host: 'pdf-gui' }).toString();
  const engine = new FramedEngine('/pdf-writer/', 'pdf-writer', query);
  writerConnecting = engine.connect().then((version) => {
    writer = engine;
    void version;
    return engine;
  });
  try {
    return await writerConnecting;
  } finally {
    writerConnecting = null;
  }
}

function bytesFrom(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    const view = value as ArrayBufferView;
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  }
  if (Array.isArray(value)) return Uint8Array.from(value as number[]);
  throw new Error('The PDF writer answered without a file.');
}

function closeWritePanel(): void {
  el.writePanel.hidden = true;
  el.pages.hidden = false;
  setNote(pageCount > 0 ? null : 'No PDF document was handed to the viewer.');
  updateControls();
}

el.writeOpen.addEventListener('click', () => {
  el.writePanel.hidden = false;
  el.pages.hidden = true;
  setNote(null);
  el.wStatus.textContent = '';
  el.wTitle.focus();
});

el.wCancel.addEventListener('click', closeWritePanel);

el.wCreate.addEventListener('click', async () => {
  el.wCreate.disabled = true;
  el.wStatus.textContent = 'Writing…';
  try {
    const engine = await writerOrConnect();
    const documentModel = {
      title: el.wTitle.value.trim(),
      author: el.wAuthor.value.trim(),
      body: el.wBody.value,
      page: el.wPage.value === 'letter' ? 'letter' : 'a4',
    };
    const response = await engine.call<{ bytes?: unknown; pageCount?: number }>(CONTRACT.host.write, {
      document: documentModel,
    });
    const bytes = bytesFrom(response.bytes);
    const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const stem = (documentModel.title || 'document').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'document';
    link.href = url;
    link.download = `${stem}.pdf`;
    link.rel = 'noopener';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 2_000);
    el.wStatus.textContent = `Wrote ${response.pageCount ?? '?'} page(s).`;
  } catch (error) {
    el.wStatus.textContent = readableError(error);
  } finally {
    el.wCreate.disabled = false;
  }
});

async function init(): Promise<void> {
  updateControls();
  setNote('Opening…');

  const hasWriter = await FramedEngine.served('/pdf-writer/');
  el.writeOpen.hidden = !hasWriter;
  if (hasWriter) {
    el.wStatus.textContent = '';
  }

  const hasReader = sourcePath ? await FramedEngine.served('/pdf-reader/') : false;
  if (!hasReader) {
    readerUnavailable = true;
    setNote(
      hasWriter
        ? 'No PDF reader engine is installed — use Write PDF to create one.'
        : 'No PDF reader engine is installed.',
    );
    return;
  }

  const readerQuery = new URLSearchParams();
  if (sourcePath) readerQuery.set('path', sourcePath);
  readerQuery.set('name', sourceName);
  readerQuery.set('host', 'pdf-gui');
  const engine = new FramedEngine('/pdf-reader/', 'pdf-reader', readerQuery.toString());
  try {
    await engine.connect();
    reader = engine;
    const opened = await engine.call<{ pages?: number }>(CONTRACT.host.open, {
      path: sourcePath,
      name: sourceName,
    });
    pageCount = Math.max(0, Number(opened.pages) || 0);
    if (pageCount === 0) throw new Error('The PDF reader engine reported no pages.');
    setNote(null);
    buildLayout();
  } catch (error) {
    engine.dispose();
    reader = null;
    readerUnavailable = true;
    setNote(readableError(error));
  }
}

initPromise = init();
void initPromise;
