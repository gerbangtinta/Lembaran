import { type Mark, type Node as PMNode } from 'prosemirror-model';
import {
  DEFAULT_DOCX_MARGINS,
  resolvePaperSize,
  type DocxBlock,
  type DocxImageBase,
  type DocxImageBlock,
  type DocxModel,
  type DocxParagraphBlock,
  type DocxRun,
  type DocxRunStyle,
  type DocxSectionSpec,
  type DocxTableBlock,
  type DocxTableCell,
  type DocxTableRow,
} from '../../engine';
import { newNodeId } from './ids';
import {
  RUN_MARK,
  cleanRunAttrs,
  imageAttrsFromBase,
  imageBaseFromAttrs,
  paragraphNodeAttrs,
  runAttrsFromStyle,
  runStyleFromAttrs,
  styleFromParagraphAttrs,
  wordSchema as schema,
} from './schema';

export interface ImageRef {
  id: string;
  source: DocxImageBase;
}

/** Every picture referenced by the model (block images and inline image runs) with a stable id. */
export function collectImageRefs(model: DocxModel): ImageRef[] {
  const refs: ImageRef[] = [];
  const seen = new Set<string>();
  const push = (id: string, source: DocxImageBase) => {
    if (seen.has(id)) return;
    seen.add(id);
    refs.push({ id, source });
  };
  for (const block of model.blocks) {
    if (block.kind === 'image') push(block.id, block);
    if (block.kind === 'paragraph') {
      block.runs.forEach((run, index) => {
        if (!run.image) return;
        if (!run.image.id) run.image.id = `${block.id}-inline-${index}`;
        push(run.image.id, run.image);
      });
    }
  }
  return refs;
}

/** Load data URLs for every picture so the editing surface can paint them without network work. */
export async function loadImageSrcMap(
  session: { mediaDataUrl(source: { mediaPath?: string; dataUrl?: string }): Promise<string | null> },
  model: DocxModel,
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  await Promise.all(
    collectImageRefs(model).map(async (ref) => {
      const src = await session.mediaDataUrl(ref.source).catch(() => null);
      if (src) map.set(ref.id, src);
    }),
  );
  return map;
}

function marksFromStyle(style?: DocxRunStyle): Mark[] {
  if (!style) return [];
  const attrs = cleanRunAttrs(runAttrsFromStyle(style));
  if (Object.keys(attrs).length === 0) return [];
  return [schema.marks[RUN_MARK].create(attrs)];
}

function runsToInline(runs: DocxRun[], imageSrc: Map<string, string>, blockId: string): PMNode[] {
  const out: PMNode[] = [];
  runs.forEach((run, index) => {
    if (run.image) {
      const id = run.image.id ?? `${blockId}-inline-${index}`;
      run.image.id = id;
      const src = imageSrc.get(id) ?? run.image.dataUrl ?? '';
      out.push(schema.nodes.image!.create(imageAttrsFromBase(run.image, src, id)));
      return;
    }
    if (!run.text) return;
    out.push(schema.text(run.text, marksFromStyle(run.style)));
  });
  return out;
}

function paragraphToPm(block: DocxParagraphBlock, baseFont: string, baseSize: number, imageSrc: Map<string, string>): PMNode {
  const attrs = paragraphNodeAttrs(block.id, block.style, baseFont, baseSize);
  return schema.nodes.paragraph!.create(attrs, runsToInline(block.runs, imageSrc, block.id));
}

/** The text column of a section in twips — the widest a table inside it may be. */
function sectionContentWidth(spec: DocxSectionSpec): number {
  const size = resolvePaperSize(spec);
  const margins = spec.margins ?? DEFAULT_DOCX_MARGINS;
  return Math.max(720, size.widthTwips - margins.leftTwips - margins.rightTwips);
}

/**
 * A real document's `tblGrid` can be wider than the column it sits in (Word keeps the grid and
 * lets it spill). Here the paper wins: the grid is scaled proportionally to the section's text
 * column, so a table never stretches past its own page's margins.
 */
function fitGridToColumn(colWidths: number[], available: number): number[] {
  const sum = colWidths.reduce((a, b) => a + b, 0);
  if (sum <= available || sum === 0) return colWidths;
  const scaled = colWidths.map((w) => Math.max(240, Math.floor((w * available) / sum)));
  // the 240-twip floors may have pushed it back over: trim the widest column until it fits
  let total = scaled.reduce((a, b) => a + b, 0);
  while (total > available) {
    let widest = 0;
    for (let c = 1; c < scaled.length; c += 1) if (scaled[c]! > scaled[widest]!) widest = c;
    const take = Math.min(Math.max(0, scaled[widest]! - 240), total - available);
    scaled[widest] = scaled[widest]! - take;
    total -= take;
    if (take === 0) break;
  }
  return scaled;
}

function tableToPm(
  block: DocxTableBlock,
  spec: DocxSectionSpec,
  baseFont: string,
  baseSize: number,
  imageSrc: Map<string, string>,
): PMNode {
  const colCount = Math.max(
    1,
    block.colWidthsTwips?.length ?? 0,
    ...block.rows.map((row) => row.cells.reduce((n, cell) => n + (cell.colSpan ?? 1), 0)),
  );
  const available = sectionContentWidth(spec);
  const fallback = Math.floor(available / colCount);
  const colWidths = fitGridToColumn(
    block.colWidthsTwips && block.colWidthsTwips.length === colCount
      ? [...block.colWidthsTwips]
      : Array.from({ length: colCount }, () => fallback),
    available,
  );

  const rows = block.rows.map((row, r) => {
    const cells: PMNode[] = [];
    row.cells.forEach((cell, ci) => {
      if (cell.vMerge === 'continue') return;
      let rowspan = 1;
      if (cell.vMerge === 'restart') {
        let k = r + 1;
        while (block.rows[k]?.cells[ci]?.vMerge === 'continue') {
          rowspan += 1;
          k += 1;
        }
      }
      const paragraphs =
        cell.paragraphs.length > 0
          ? cell.paragraphs
          : [{ kind: 'paragraph' as const, id: `${block.id}-r${r}-c${ci}-p0`, runs: [] }];
      const content = paragraphs.map((p) => paragraphToPm(p, baseFont, baseSize, imageSrc));
      const attrs = {
        colspan: cell.colSpan ?? 1,
        rowspan,
        colwidth: null,
        fill: cell.fill ?? null,
        paddingTwips: cell.paddingTwips ?? block.cellPaddingTwips ?? null,
        widthTwips: cell.widthTwips ?? null,
      };
      const type = row.header ? schema.nodes.table_header! : schema.nodes.table_cell!;
      cells.push(type.create(attrs, content));
    });
    return schema.nodes.table_row!.create(null, cells);
  });

  return schema.nodes.table!.create(
    {
      id: block.id,
      borderColor: block.borderColor ?? null,
      borderSizePt: block.borderSizePt ?? null,
      cellPaddingTwips: block.cellPaddingTwips ?? null,
      colWidths,
    },
    rows,
  );
}

/** Convert the canonical DOCX model into the ProseMirror editing document. */
export function buildPmDoc(model: DocxModel, imageSrc: Map<string, string>): PMNode {
  const baseFont = model.defaultFont ?? 'Calibri';
  const baseSize = model.defaultFontSizePt ?? 11;
  const children: PMNode[] = [];
  // a table belongs to the section it sits in: in OOXML, each sectionBreak's sectPr governs
  // the blocks BEFORE it, and model.section governs the last section.
  const sectionSpecs: DocxSectionSpec[] = [];
  for (const block of model.blocks) if (block.kind === 'sectionBreak') sectionSpecs.push(block.section);
  sectionSpecs.push(model.section);
  let sectionIdx = 0;
  for (const block of model.blocks) {
    const currentSpec = sectionSpecs[Math.min(sectionIdx, sectionSpecs.length - 1)] ?? model.section;
    if (block.kind === 'paragraph') {
      children.push(paragraphToPm(block, baseFont, baseSize, imageSrc));
    } else if (block.kind === 'table') {
      children.push(tableToPm(block, currentSpec, baseFont, baseSize, imageSrc));
    } else if (block.kind === 'sectionBreak') {
      children.push(schema.nodes.sectionBreak!.create({ id: block.id, section: block.section }));
      sectionIdx += 1;
    } else if (block.kind === 'image') {
      const src = imageSrc.get(block.id) ?? block.dataUrl ?? '';
      const imageNode = schema.nodes.image!.create(imageAttrsFromBase(block, src, block.id));
      const attrs = { ...paragraphNodeAttrs(`imgp-${block.id}`, undefined, baseFont, baseSize) };
      children.push(schema.nodes.paragraph!.create(attrs, [imageNode]));
    }
  }
  if (children.length === 0) {
    children.push(schema.nodes.paragraph!.create(paragraphNodeAttrs(newNodeId('p'), undefined, baseFont, baseSize)));
  }
  if (children.every((child) => child.type.name === 'table')) {
    children.push(schema.nodes.paragraph!.create(paragraphNodeAttrs(newNodeId('p'), undefined, baseFont, baseSize)));
  }
  return schema.nodes.doc!.create(null, children);
}

/* ---------- ProseMirror doc → canonical DOCX model ---------- */

function collectPreviousImages(base: DocxModel): Map<string, DocxImageBase> {
  const map = new Map<string, DocxImageBase>();
  const addRuns = (runs: DocxRun[]) => {
    for (const run of runs) {
      if (run.image?.id) map.set(run.image.id, run.image);
    }
  };
  for (const block of base.blocks) {
    if (block.kind === 'image') map.set(block.id, block);
    else if (block.kind === 'paragraph') addRuns(block.runs);
    else if (block.kind === 'table') {
      for (const row of block.rows) for (const cell of row.cells) for (const p of cell.paragraphs) addRuns(p.runs);
    }
  }
  return map;
}

function baseWithPrevious(base: DocxImageBase, id: string, previous: Map<string, DocxImageBase>): DocxImageBase {
  if (base.mediaPath) return base;
  const prev = previous.get(id);
  if (!prev?.mediaPath) return base;
  // After a save the engine stamps mediaPath on the stored model object; carry it back to the editor.
  if ((prev.dataUrl ?? undefined) === (base.dataUrl ?? undefined)) return { ...base, mediaPath: prev.mediaPath };
  return base;
}

function inlineFromNode(
  node: PMNode,
  previous: Map<string, DocxImageBase>,
): { runs: DocxRun[]; hasText: boolean; images: Array<{ id: string; base: DocxImageBase }> } {
  const runs: DocxRun[] = [];
  const images: Array<{ id: string; base: DocxImageBase }> = [];
  let hasText = false;
  node.forEach((child) => {
    if (child.isText) {
      hasText = true;
      const mark = child.marks.find((m) => m.type.name === RUN_MARK);
      const style = mark ? runStyleFromAttrs(mark.attrs) : undefined;
      runs.push({ text: child.text ?? '', ...(style ? { style } : {}) });
      return;
    }
    if (child.type.name === 'image') {
      const id = typeof child.attrs.id === 'string' && child.attrs.id ? child.attrs.id : newNodeId('img');
      const base = baseWithPrevious(imageBaseFromAttrs(child.attrs), id, previous);
      images.push({ id, base });
      runs.push({ text: '', image: { ...base, id } });
    }
  });
  return { runs, hasText, images };
}

function pmParagraphToBlock(node: PMNode, previous: Map<string, DocxImageBase>, inCell: boolean): DocxBlock | DocxBlock[] {
  const { runs, hasText, images } = inlineFromNode(node, previous);
  if (!inCell && !hasText && images.length > 0) {
    return images.map<DocxImageBlock>(({ id, base }) => ({ kind: 'image', id, ...base }));
  }
  const style = styleFromParagraphAttrs(node.attrs);
  const id = typeof node.attrs.id === 'string' && node.attrs.id ? node.attrs.id : newNodeId('p');
  const paragraph: DocxParagraphBlock = {
    kind: 'paragraph',
    id,
    runs,
    ...(style ? { style } : {}),
  };
  return paragraph;
}

function pmTableToBlock(node: PMNode, base: DocxModel, previous: Map<string, DocxImageBase>): DocxTableBlock {
  const id = typeof node.attrs.id === 'string' && node.attrs.id ? node.attrs.id : newNodeId('tbl');
  const rowNodes: PMNode[] = [];
  node.forEach((row) => rowNodes.push(row));
  const rowCount = rowNodes.length;

  interface GridEntry {
    cell: PMNode;
    originRow: number;
    colspan: number;
    rowspan: number;
  }
  const grid: Array<Array<GridEntry | undefined>> = Array.from({ length: rowCount }, () => []);
  let maxCols = 1;
  rowNodes.forEach((row, r) => {
    let col = 0;
    row.forEach((cell) => {
      while (grid[r]![col]) col += 1;
      const colspan = Math.max(1, Number(cell.attrs.colspan) || 1);
      const rowspan = Math.max(1, Number(cell.attrs.rowspan) || 1);
      for (let dr = 0; dr < rowspan; dr += 1) {
        if (r + dr >= rowCount) break;
        const targetRow = grid[r + dr]!;
        for (let dc = 0; dc < colspan; dc += 1) {
          targetRow[col + dc] = { cell, originRow: r, colspan, rowspan };
          maxCols = Math.max(maxCols, col + dc + 1);
        }
      }
      col += colspan;
    });
  });

  const rows: DocxTableRow[] = [];
  for (let r = 0; r < rowCount; r += 1) {
    const cells: DocxTableCell[] = [];
    let isHeaderRow = false;
    let col = 0;
    while (col < maxCols) {
      const entry = grid[r]?.[col];
      if (!entry) {
        col += 1;
        continue;
      }
      const { cell, originRow, colspan, rowspan } = entry;
      if (cell.type.name === 'table_header') isHeaderRow = true;
      if (originRow !== r) {
        cells.push({
          paragraphs: [],
          ...(colspan > 1 ? { colSpan: colspan } : {}),
          vMerge: 'continue',
        });
        col += colspan;
        continue;
      }
      const paragraphs: DocxParagraphBlock[] = [];
      cell.forEach((child) => {
        if (child.type.name === 'paragraph') {
          const converted = pmParagraphToBlock(child, previous, true);
          if (!Array.isArray(converted) && converted.kind === 'paragraph') paragraphs.push(converted);
        }
      });
      if (paragraphs.length === 0) {
        paragraphs.push({ kind: 'paragraph', id: newNodeId('p'), runs: [] });
      }
      cells.push({
        paragraphs,
        ...(typeof cell.attrs.fill === 'string' && cell.attrs.fill ? { fill: cell.attrs.fill } : {}),
        ...(colspan > 1 ? { colSpan: colspan } : {}),
        ...(rowspan > 1 ? { vMerge: 'restart' as const } : {}),
        ...(typeof cell.attrs.paddingTwips === 'number' ? { paddingTwips: cell.attrs.paddingTwips } : {}),
        ...(typeof cell.attrs.widthTwips === 'number' ? { widthTwips: cell.attrs.widthTwips } : {}),
      });
      col += colspan;
    }
    rows.push({ cells, ...(isHeaderRow ? { header: true } : {}) });
  }

  // Keep the original column widths when the column count is unchanged.
  const previousTable = base.blocks.find((b): b is DocxTableBlock => b.kind === 'table' && b.id === id);
  const colWidthsTwips =
    previousTable?.colWidthsTwips && previousTable.colWidthsTwips.length === maxCols
      ? [...previousTable.colWidthsTwips]
      : undefined;

  return {
    kind: 'table',
    id,
    rows,
    ...(colWidthsTwips ? { colWidthsTwips } : {}),
    ...(typeof node.attrs.borderColor === 'string' && node.attrs.borderColor ? { borderColor: node.attrs.borderColor } : {}),
    ...(typeof node.attrs.borderSizePt === 'number' ? { borderSizePt: node.attrs.borderSizePt } : {}),
    ...(typeof node.attrs.cellPaddingTwips === 'number' ? { cellPaddingTwips: node.attrs.cellPaddingTwips } : {}),
  };
}

/** Convert the ProseMirror editing document back to the canonical DOCX model (section/headers from base). */
export function modelFromPm(pmDoc: PMNode, base: DocxModel): DocxModel {
  const previous = collectPreviousImages(base);
  const blocks: DocxBlock[] = [];
  pmDoc.forEach((node) => {
    if (node.type.name === 'paragraph') {
      const converted = pmParagraphToBlock(node, previous, false);
      if (Array.isArray(converted)) blocks.push(...converted);
      else blocks.push(converted);
    } else if (node.type.name === 'table') {
      blocks.push(pmTableToBlock(node, base, previous));
    } else if (node.type.name === 'sectionBreak') {
      const section = (node.attrs.section as DocxSectionSpec | null) ?? base.section;
      const id = typeof node.attrs.id === 'string' && node.attrs.id ? node.attrs.id : newNodeId('sect');
      blocks.push({ kind: 'sectionBreak', id, section });
    }
  });
  return {
    ...base,
    blocks,
  };
}

/** Words in the document body (text nodes, whitespace-delimited). */
export function wordCount(pmDoc: PMNode): number {
  let count = 0;
  pmDoc.descendants((node) => {
    if (!node.isText || !node.text) return;
    const words = node.text.trim().split(/\s+/).filter(Boolean);
    count += words.length;
  });
  return count;
}
