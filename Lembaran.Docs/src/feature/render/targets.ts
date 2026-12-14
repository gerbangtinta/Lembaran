import {
  effectiveParagraph,
  effectiveRunStyle,
  type DocxDocumentLayout,
  type DocxModel,
  type DocxPageBox,
  type DocxParagraphBlock,
  type DocxRunStyle,
  type DocxBlock,
} from '../../engine';

/** What the reader has selected in the document. */
export type DocsTarget =
  | { kind: 'paragraph'; blockId: string }
  | { kind: 'tableCell'; tableId: string; row: number; col: number }
  | { kind: 'image'; blockId: string };

export function targetKey(target: DocsTarget | null): string {
  if (!target) return '';
  if (target.kind === 'paragraph') return `p:${target.blockId}`;
  if (target.kind === 'image') return `img:${target.blockId}`;
  return `cell:${target.tableId}:${target.row}:${target.col}`;
}

export function cellBlockId(tableId: string, row: number, col: number): string {
  return `${tableId}-r${row}-c${col}`;
}

/** Layout line `blockId` → the selectable target it belongs to (headers/footers are not selectable). */
export function buildTargetMap(model: DocxModel): Map<string, DocsTarget> {
  const map = new Map<string, DocsTarget>();
  for (const block of model.blocks) {
    if (block.kind === 'paragraph') {
      map.set(block.id, { kind: 'paragraph', blockId: block.id });
    } else if (block.kind === 'table') {
      block.rows.forEach((row, r) => {
        row.cells.forEach((_, c) => {
          map.set(cellBlockId(block.id, r, c), { kind: 'tableCell', tableId: block.id, row: r, col: c });
        });
      });
    }
  }
  return map;
}

export function targetForBlockId(model: DocxModel, blockId: string): DocsTarget | null {
  if (blockId.startsWith('hdr-') || blockId.startsWith('ftr-')) return null;
  const cell = /^(.*)-r(\d+)-c(\d+)$/.exec(blockId);
  if (cell) {
    const table = model.blocks.find((b) => b.kind === 'table' && b.id === cell[1]);
    if (table?.kind === 'table') {
      return { kind: 'tableCell', tableId: cell[1]!, row: Number(cell[2]), col: Number(cell[3]) };
    }
  }
  const block = model.blocks.find((b) => b.id === blockId);
  return block?.kind === 'paragraph' ? { kind: 'paragraph', blockId } : null;
}

/** The layout block id a text-edit target writes to. */
export function editableBlockId(target: DocsTarget): string | null {
  if (target.kind === 'paragraph') return target.blockId;
  if (target.kind === 'tableCell') return cellBlockId(target.tableId, target.row, target.col);
  return null;
}

export function findBlock(model: DocxModel, blockId: string): DocxBlock | undefined {
  return model.blocks.find((b) => b.id === blockId);
}

/** The paragraph whose formatting the toolbar and ruler show for a target. */
export function paragraphForTarget(model: DocxModel, target: DocsTarget | null): DocxParagraphBlock | null {
  if (!target) return null;
  if (target.kind === 'paragraph') {
    const block = findBlock(model, target.blockId);
    return block?.kind === 'paragraph' ? block : null;
  }
  if (target.kind === 'tableCell') {
    const table = findBlock(model, target.tableId);
    if (table?.kind !== 'table') return null;
    return table.rows[target.row]?.cells[target.col]?.paragraphs[0] ?? null;
  }
  return null;
}

/** The paragraph shown on the ruler when nothing is selected: the top-most paragraph on the page. */
export function defaultParagraphOnPage(model: DocxModel, layout: DocxDocumentLayout, pageIndex: number): DocxParagraphBlock | null {
  const page = layout.pages[pageIndex];
  if (!page) return null;
  for (const line of page.lines) {
    const target = targetForBlockId(model, line.blockId);
    const paragraph = paragraphForTarget(model, target);
    if (paragraph) return paragraph;
  }
  return null;
}

export interface RulerMetrics {
  pageWidthPx: number;
  leftMarginPx: number;
  rightMarginPx: number;
  contentWidthPx: number;
  /** Absolute x of the left indent mark (page px). */
  leftIndentX: number;
  /** Absolute x of the first-line / hanging mark (page px). */
  firstLineX: number;
  /** Absolute x of the right indent mark (page px). */
  rightIndentX: number;
  tabStopsX: Array<{ x: number; align: string }>;
}

export function rulerMetrics(page: DocxPageBox, paragraph: DocxParagraphBlock | null): RulerMetrics {
  const leftMarginPx = (page.margins.leftTwips / 1440) * 96;
  const rightMarginPx = (page.margins.rightTwips / 1440) * 96;
  const contentWidthPx = Math.max(40, page.widthPx - leftMarginPx - rightMarginPx);
  const eff = paragraph ? effectiveParagraph(paragraph) : null;
  const ruler = eff?.ruler;
  const leftIndentPx = ((ruler?.leftIndentTwips ?? 0) / 1440) * 96;
  const firstDeltaPx = ruler?.hangingTwips
    ? -((ruler.hangingTwips ?? 0) / 1440) * 96
    : ((ruler?.firstLineTwips ?? 0) / 1440) * 96;
  const rightIndentPx = ((ruler?.rightIndentTwips ?? 0) / 1440) * 96;
  return {
    pageWidthPx: page.widthPx,
    leftMarginPx,
    rightMarginPx,
    contentWidthPx,
    leftIndentX: leftMarginPx + leftIndentPx,
    firstLineX: leftMarginPx + leftIndentPx + firstDeltaPx,
    rightIndentX: page.widthPx - rightMarginPx - rightIndentPx,
    tabStopsX: (ruler?.tabs ?? []).map((t) => ({ x: leftMarginPx + (t.positionTwips / 1440) * 96, align: t.align })),
  };
}

export interface FontSnapshot {
  fontFamily: string;
  fontSizePt: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  color: string;
  highlight?: string;
  align: string;
  lineSpacing?: number;
  beforePt?: number;
  afterPt?: number;
  styleId?: string;
  heading?: number;
  listKind?: 'bullet' | 'numbered';
}

export function styleSnapshot(model: DocxModel, paragraph: DocxParagraphBlock | null): FontSnapshot | null {
  if (!paragraph) return null;
  const run: DocxRunStyle = effectiveRunStyle(paragraph, paragraph.runs[0] ?? { text: '' }, model);
  const eff = effectiveParagraph(paragraph);
  return {
    fontFamily: run.fontFamily ?? model.defaultFont ?? 'Calibri',
    fontSizePt: run.fontSizePt ?? model.defaultFontSizePt ?? 11,
    bold: Boolean(run.bold || paragraph.style?.heading),
    italic: Boolean(run.italic),
    underline: Boolean(run.underline),
    strike: Boolean(run.strike),
    color: run.color ?? '#0F172A',
    ...(run.highlight ? { highlight: run.highlight } : {}),
    align: eff.align,
    ...(eff.spacing?.line !== undefined && (eff.spacing.lineRule ?? 'auto') === 'auto'
      ? { lineSpacing: eff.spacing.line }
      : {}),
    ...(eff.spacing?.beforePt !== undefined ? { beforePt: eff.spacing.beforePt } : {}),
    ...(eff.spacing?.afterPt !== undefined ? { afterPt: eff.spacing.afterPt } : {}),
    ...(paragraph.style?.styleId ? { styleId: paragraph.style.styleId } : {}),
    ...(paragraph.style?.heading ? { heading: paragraph.style.heading } : {}),
    ...(paragraph.style?.list ? { listKind: paragraph.style.list.kind } : {}),
  };
}

export interface PrimRect {
  elementId?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotationRad: number;
}

/** Every primitive on a page that carries an element id (images, table cells, shading). */
export function primsForPage(page: DocxPageBox): PrimRect[] {
  const out: PrimRect[] = [];
  const g = page.graphics;
  for (let i = 0; i < g.count; i += 1) {
    const o = i * 16;
    out.push({
      elementId: g.elementIdAt(i),
      x: g.f32[o + 0]!,
      y: g.f32[o + 1]!,
      w: g.f32[o + 2]!,
      h: g.f32[o + 3]!,
      rotationRad: g.f32[o + 5]!,
    });
  }
  return out;
}

export function rectForElement(page: DocxPageBox, elementId: string): PrimRect | null {
  return primsForPage(page).find((p) => p.elementId === elementId) ?? null;
}

/** What a click at page-local (x, y) px hits on the painted graphics layer: a picture or a table cell. */
export function hitTargetOnPage(model: DocxModel, page: DocxPageBox, x: number, y: number): DocsTarget | null {
  const prims = primsForPage(page);
  for (let i = prims.length - 1; i >= 0; i -= 1) {
    const prim = prims[i]!;
    if (!prim.elementId || prim.elementId.startsWith('page-')) continue;
    let lx = x;
    let ly = y;
    if (prim.rotationRad !== 0) {
      const cx = prim.x + prim.w * 0.5;
      const cy = prim.y + prim.h * 0.5;
      const cos = Math.cos(-prim.rotationRad);
      const sin = Math.sin(-prim.rotationRad);
      const dx = x - cx;
      const dy = y - cy;
      lx = cx + dx * cos - dy * sin;
      ly = cy + dx * sin + dy * cos;
    }
    if (lx < prim.x || lx > prim.x + prim.w || ly < prim.y || ly > prim.y + prim.h) continue;
    const image = model.blocks.find((b) => b.kind === 'image' && b.id === prim.elementId);
    if (image) return { kind: 'image', blockId: image.id };
    const target = targetForBlockId(model, prim.elementId);
    if (target) return target;
  }
  return null;
}

/** Page index that holds the target's first line / primitive. */
export function findPageForTarget(layout: DocxDocumentLayout, target: DocsTarget | null): number {
  if (!target) return -1;
  if (target.kind === 'image') {
    return layout.pages.findIndex((p) => rectForElement(p, target.blockId) !== null);
  }
  const blockId = editableBlockId(target);
  if (!blockId) return -1;
  return layout.pages.findIndex((p) => p.lines.some((l) => l.blockId === blockId));
}

/** Clamp a paragraph's selection rectangle on a page, in page-local CSS pixels. */
export function blockBounds(page: DocxPageBox, blockId: string): { left: number; top: number; width: number; height: number } | null {
  const lines = page.lines.filter((l) => l.blockId === blockId);
  if (lines.length === 0) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const line of lines) {
    left = Math.min(left, line.xPx);
    top = Math.min(top, line.yPx);
    right = Math.max(right, line.xPx + line.widthPx);
    bottom = Math.max(bottom, line.yPx + line.heightPx);
  }
  return { left, top, width: Math.max(20, right - left), height: Math.max(12, bottom - top) };
}
