import { Plugin, PluginKey, type EditorState } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import type { Node as PMNode } from 'prosemirror-model';
import {
  DEFAULT_DOCX_MARGINS,
  resolvePaperSize,
  type DocxDocumentLayout,
  type DocxModel,
  type DocxPageBox,
  type DocxSectionSpec,
} from '../../engine';
import { WORD_SHEET_GAP, twipsToPx } from './schema';

export interface GapSpec {
  /** Stable across edits when the same page breaks at the same block/line: remembers calibrated height. */
  key: string;
  pageIndex: number;
  /** ProseMirror document position where the page-gap widget sits. */
  pos: number;
  height: number;
  /** a break between table rows renders as its own full-width row, not a bare block div */
  inTable?: boolean;
}

/**
 * One top-level block's section geometry as a node decoration: the flow's blocks are styled
 * by ProseMirror itself (decorations survive its redraws), never by writing into PM-owned DOM.
 */
export interface SectionSpec {
  pos: number;
  end: number;
  /** `margin-left` + `width` placing the block inside its section's paper margins. */
  style: string;
}

export interface PaginationDecorations {
  gaps: GapSpec[];
  sections: SectionSpec[];
}

export const gapPluginKey = new PluginKey<GapSpec[]>('wordPageGaps');

export interface PageGeometry {
  page: DocxPageBox;
  sheetTop: number;
  sheetLeft: number;
  topMarginPx: number;
  bottomMarginPx: number;
  leftMarginPx: number;
  rightMarginPx: number;
  contentWidthPx: number;
}

export interface SheetLayout {
  canvasWidth: number;
  canvasHeight: number;
  pages: PageGeometry[];
  sectionGeometry: Map<number, { pageWidthPx: number; contentWidthPx: number; leftOffsetPx: number; pageHeightPx: number; topMarginPx: number }>;
}

const px = (twips: number): number => twipsToPx(twips);

/** Page-sheet geometry from the engine layout: pages stacked with fixed gaps, centered on a canvas. */
export function sheetLayoutFor(layout: DocxDocumentLayout, model: DocxModel): SheetLayout {
  const canvasWidth = Math.max(1, ...layout.pages.map((p) => p.widthPx));
  const sectionGeometry = new Map<number, { pageWidthPx: number; contentWidthPx: number; leftOffsetPx: number; pageHeightPx: number; topMarginPx: number }>();

  const specs: DocxSectionSpec[] = [];
  for (const block of model.blocks) {
    if (block.kind === 'sectionBreak') specs.push(block.section);
  }
  specs.push(model.section);
  specs.forEach((spec, index) => {
    const sz = resolvePaperSize(spec);
    const margins = spec.margins ?? DEFAULT_DOCX_MARGINS;
    const pageWidthPx = px(sz.widthTwips);
    const pageHeightPx = px(sz.heightTwips);
    const leftMarginPx = px(margins.leftTwips);
    const rightMarginPx = px(margins.rightTwips);
    const contentWidthPx = Math.max(40, pageWidthPx - leftMarginPx - rightMarginPx);
    sectionGeometry.set(index, {
      pageWidthPx,
      contentWidthPx,
      leftOffsetPx: (canvasWidth - pageWidthPx) / 2 + leftMarginPx,
      pageHeightPx,
      topMarginPx: px(margins.topTwips),
    });
  });

  let sheetTop = 0;
  const pages: PageGeometry[] = layout.pages.map((page) => {
    const leftMarginPx = px(page.margins.leftTwips);
    const rightMarginPx = px(page.margins.rightTwips);
    const topMarginPx = px(page.margins.topTwips);
    const geometry: PageGeometry = {
      page,
      sheetTop,
      sheetLeft: (canvasWidth - page.widthPx) / 2,
      topMarginPx,
      bottomMarginPx: px(page.margins.bottomTwips),
      leftMarginPx,
      rightMarginPx,
      contentWidthPx: Math.max(40, page.widthPx - leftMarginPx - rightMarginPx),
    };
    sheetTop += page.heightPx + WORD_SHEET_GAP;
    return geometry;
  });
  const last = layout.pages[layout.pages.length - 1];
  const canvasHeight = last ? sheetTop - WORD_SHEET_GAP : 0;
  return { canvasWidth, canvasHeight, pages, sectionGeometry };
}

/** The section index (in top-level block order) of every top-level block. */
export function sectionIndexPerBlock(model: DocxModel): number[] {
  const out: number[] = [];
  let current = 0;
  for (const block of model.blocks) {
    out.push(current);
    if (block.kind === 'sectionBreak') current += 1;
  }
  return out;
}

/**
 * Section geometry for every top-level block of the editing document, as node decorations.
 * `nodeDOM` styling is explicitly forbidden territory — ProseMirror redraws those nodes and
 * drops whatever we wrote — while node decorations are re-applied by the view on every redraw.
 */
export function computeSectionSpecs(pmDoc: PMNode, sheets: SheetLayout, model: DocxModel): SectionSpec[] {
  const total = model.blocks.filter((b) => b.kind === 'sectionBreak').length + 1;
  const specs: SectionSpec[] = [];
  let section = 0;
  let pos = 0;
  pmDoc.forEach((child) => {
    const geom = sheets.sectionGeometry.get(Math.min(section, total - 1)) ?? sheets.sectionGeometry.get(0);
    if (geom) {
      specs.push({
        pos,
        end: pos + child.nodeSize,
        style: `margin-left:${geom.leftOffsetPx}px;width:${geom.contentWidthPx}px;`,
      });
    }
    pos += child.nodeSize;
    if (child.type.name === 'sectionBreak') section += 1;
  });
  return specs;
}

function firstNewLine(page: DocxPageBox, prevPage: DocxPageBox | null): DocxPageBox['lines'][number] | null {
  const prevKeys = new Set<string>();
  if (prevPage) {
    for (const line of prevPage.lines) {
      if (line.blockId.startsWith('hdr-') || line.blockId.startsWith('ftr-')) continue;
      prevKeys.add(`${line.blockId}:${line.lineIndex}`);
    }
  }
  for (const line of page.lines) {
    if (line.blockId.startsWith('hdr-') || line.blockId.startsWith('ftr-')) continue;
    if (prevKeys.has(`${line.blockId}:${line.lineIndex}`)) continue;
    return line;
  }
  return null;
}

function pmPosInsideParagraph(node: PMNode, pos: number, charOffset: number): number {
  let remaining = charOffset;
  let rel = 0;
  node.forEach((child) => {
    if (remaining <= 0) return;
    if (child.isText) {
      const take = Math.min(remaining, child.nodeSize);
      rel += take;
      remaining -= take;
    } else {
      rel += child.nodeSize;
    }
  });
  return pos + 1 + rel;
}

/**
 * Compute the page-gap widgets from the engine's paginated layout: every page after the first
 * contributes one widget at the document position where its first new line begins — inside a
 * paragraph at that line's source character offset, before a block, or between table rows.
 */
export function computeGapSpecs(
  layout: DocxDocumentLayout,
  pmDoc: PMNode,
  previousHeights: Map<string, number>,
): GapSpec[] {
  const paragraphPositions = new Map<string, { node: PMNode; pos: number }>();
  const tables = new Map<string, { node: PMNode; pos: number; rowPositions: number[] }>();
  const imagesInsideParagraphs = new Map<string, { pos: number }>();

  pmDoc.forEach((node, pos) => {
    if (node.type.name === 'paragraph') {
      const id = typeof node.attrs.id === 'string' ? node.attrs.id : '';
      if (id) paragraphPositions.set(id, { node, pos });
      node.forEach((child) => {
        if (child.type.name === 'image' && typeof child.attrs.id === 'string') {
          imagesInsideParagraphs.set(child.attrs.id, { pos });
        }
      });
      return;
    }
    if (node.type.name === 'table') {
      const id = typeof node.attrs.id === 'string' ? node.attrs.id : '';
      const rowPositions: number[] = [];
      let offset = 0;
      node.forEach((row) => {
        rowPositions.push(pos + 1 + offset);
        offset += row.nodeSize;
      });
      if (id) tables.set(id, { node, pos, rowPositions });
    }
  });

  const gaps: GapSpec[] = [];
  for (let i = 1; i < layout.pages.length; i += 1) {
    const page = layout.pages[i]!;
    const prevPage = layout.pages[i - 1]!;
    const line = firstNewLine(page, prevPage);
    if (!line) continue;
    const prevLines = prevPage.lines.filter((l) => !l.blockId.startsWith('hdr-') && !l.blockId.startsWith('ftr-'));

    const cellMatch = /^(.*)-r(\d+)-c(\d+)$/.exec(line.blockId);
    let target: { key: string; pos: number } | null = null;

    if (cellMatch && tables.has(cellMatch[1]!)) {
      const tableId = cellMatch[1]!;
      const rowIndex = Number(cellMatch[2]);
      const table = tables.get(tableId)!;
      if (rowIndex <= 0) {
        // A brand-new table that starts on this page: its gap sits before the table, at the
        // top level of the document — a plain block, not a table row.
        target = { key: `t:${i}:${tableId}:start`, pos: table.pos };
      } else {
        const rowPos = table.rowPositions[rowIndex];
        if (rowPos !== undefined) target = { key: `t:${i}:${tableId}:r${rowIndex}`, pos: rowPos };
      }
    }

    if (!target) {
      const paragraph = paragraphPositions.get(line.blockId);
      if (paragraph) {
        const hadOnPrevPage = prevLines.some((l) => l.blockId === line.blockId);
        const sourceStart = line.sourceStart ?? 0;
        if (hadOnPrevPage || sourceStart > 0 || line.lineIndex > 0) {
          const insidePos = pmPosInsideParagraph(paragraph.node, paragraph.pos, sourceStart);
          target = { key: `p:${i}:${line.blockId}:${sourceStart}`, pos: insidePos };
        } else {
          target = { key: `p:${i}:${line.blockId}:start`, pos: paragraph.pos };
        }
      } else {
        const imageId = line.runs.find((r) => r.image?.id)?.image?.id;
        if (imageId) {
          const inPara = imagesInsideParagraphs.get(imageId);
          if (inPara) target = { key: `img:${i}:${imageId}`, pos: inPara.pos };
        }
      }
    }

    if (!target) continue;
    const prevHeight = previousHeights.get(target.key);
    const topMargin = px(page.margins.topTwips);
    const rough = prevPage.contentBottomPx > 0
      ? prevPage.heightPx - prevPage.contentBottomPx + WORD_SHEET_GAP + topMargin
      : prevPage.heightPx + WORD_SHEET_GAP + topMargin;
    const height = prevHeight !== undefined ? prevHeight : Math.max(24, rough);
    const pos = Math.max(0, Math.min(target.pos, pmDoc.content.size));
    // only a break BETWEEN rows becomes its own table row; a table that merely starts on the
    // page gets a plain block gap, out at the top level of the document
    const inTable = /^t:\d+:.+:r\d+$/.test(target.key);
    gaps.push({ key: target.key, pageIndex: i, pos, height, ...(inTable ? { inTable: true } : {}) });
  }
  return gaps;
}

/**
 * The gap widgets and the section styles are layout-driven decorations — widgets sit between
 * blocks, between table rows, or inside a paragraph (CSS block-in-inline splits the lines
 * around it); the section styles ride on the blocks themselves, applied by ProseMirror on
 * every redraw (styling PM-owned DOM by hand is explicitly dropped on the next redraw).
 * Neither is content: the editing document and OOXML never contain them.
 */
export function paginationPlugin(): Plugin {
  return new Plugin({
    key: gapPluginKey,
    state: {
      init: () => ({ gaps: [], sections: [] }) as PaginationDecorations,
      apply(tr, value) {
        const meta = tr.getMeta(gapPluginKey) as Partial<PaginationDecorations> | undefined;
        if (meta) {
          return { gaps: meta.gaps ?? value.gaps, sections: meta.sections ?? value.sections };
        }
        if (tr.docChanged) return { gaps: [], sections: [] };
        return value;
      },
    },
    props: {
      decorations(state: EditorState) {
        const paged = gapPluginKey.getState(state) as unknown as PaginationDecorations | null;
        if (!paged || (paged.gaps.length === 0 && paged.sections.length === 0)) return null;
        const decorations: Decoration[] = [];
        const seen = new Set<string>();
        paged.gaps.forEach((gap) => {
          const guardedKey = seen.has(gap.key) ? `${gap.key}:${decorations.length}` : gap.key;
          seen.add(gap.key);
          decorations.push(
            Decoration.widget(
              gap.pos,
              (view) => {
                if (gap.inTable) {
                  // between two rows the break is its own full-width row: a bare div would be
                  // wrapped in an anonymous cell only as wide as one column. The colspan is the
                  // table's own column count — an oversized span makes up phantom columns.
                  let span = 64;
                  try {
                    const at = view.state.doc.resolve(Math.max(0, Math.min(gap.pos, view.state.doc.content.size)));
                    for (let depth = at.depth; depth > 0; depth -= 1) {
                      const node = at.node(depth);
                      if (node.type.name === 'table') {
                        const widths = node.attrs.colWidths as number[] | null;
                        span = Array.isArray(widths) && widths.length > 0 ? widths.length : 64;
                        break;
                      }
                    }
                  } catch {
                    // an unresolved position falls back to a wide span
                  }
                  const row = document.createElement('tr');
                  row.className = 'word-page-gap-row';
                  const cell = document.createElement('td');
                  cell.colSpan = span;
                  cell.className = 'word-page-gap-cell';
                  const inner = document.createElement('div');
                  inner.className = 'word-page-gap';
                  inner.setAttribute('aria-hidden', 'true');
                  inner.dataset.gapKey = gap.key;
                  inner.dataset.pageIndex = String(gap.pageIndex);
                  inner.style.height = `${gap.height}px`;
                  cell.appendChild(inner);
                  row.appendChild(cell);
                  return row;
                }
                const el = document.createElement('div');
                el.className = 'word-page-gap';
                el.setAttribute('contenteditable', 'false');
                el.setAttribute('aria-hidden', 'true');
                el.dataset.gapKey = gap.key;
                el.dataset.pageIndex = String(gap.pageIndex);
                el.style.height = `${gap.height}px`;
                return el;
              },
              {
                side: -1,
                key: guardedKey,
                ignoreSelection: true,
              },
            ),
          );
        });
        for (const section of paged.sections) {
          decorations.push(
            Decoration.node(section.pos, section.end, {
              style: section.style,
              'data-word-section': '1',
            }),
          );
        }
        return DecorationSet.create(state.doc, decorations);
      },
    },
  });
}

/** Replace the gap and section decorations in a state without adding to undo history. */
export function withGapSpecs(state: EditorState, gaps: GapSpec[], sections: SectionSpec[]): EditorState {
  const tr = state.tr.setMeta(gapPluginKey, { gaps, sections }).setMeta('addToHistory', false);
  return state.apply(tr);
}

export { px as twipsToPxLayout };
