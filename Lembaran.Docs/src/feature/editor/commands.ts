import { redo, redoDepth, undo, undoDepth } from 'prosemirror-history';
import { NodeSelection, TextSelection, type EditorState, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import type { Mark, Node as PMNode } from 'prosemirror-model';
import {
  CellSelection,
  addColumnAfter,
  addColumnBefore,
  addRowAfter,
  addRowBefore,
  deleteColumn,
  deleteRow,
  deleteTable,
  goToNextCell,
  isInTable,
  mergeCells,
  splitCell,
} from 'prosemirror-tables';
import { effectiveParagraph, type DocxParagraphStyle } from '../../engine';
import { newNodeId } from './ids';
import {
  RUN_MARK,
  cleanRunAttrs,
  emptyRunAttrs,
  mergeRunPatch,
  paragraphNodeAttrs,
  wordSchema as schema,
  type ParagraphAttrs,
  type RunAttrs,
} from './schema';

export type StylePreset = 'normal' | 'title' | 'subtitle' | 'heading1' | 'heading2' | 'heading3';

const PRESETS: Record<StylePreset, { paragraph: Record<string, unknown>; run: Partial<RunAttrs> }> = {
  normal: {
    paragraph: { heading: undefined, styleId: undefined, keepNext: undefined, inherited: undefined },
    run: { fontSizePt: undefined, bold: undefined, italic: undefined, color: undefined, underline: undefined },
  },
  title: {
    paragraph: { heading: undefined, styleId: 'Title', keepNext: undefined, inherited: undefined },
    run: { fontSizePt: 24, bold: true, italic: undefined, color: '#1F2937' },
  },
  subtitle: {
    paragraph: { heading: undefined, styleId: 'Subtitle', keepNext: undefined, inherited: undefined },
    run: { fontSizePt: 13, bold: false, italic: true, color: '#5A6B7C' },
  },
  heading1: {
    paragraph: { heading: 1, styleId: 'Heading1', keepNext: true, inherited: undefined },
    run: { fontSizePt: 16, bold: true, color: '#1E3A8A' },
  },
  heading2: {
    paragraph: { heading: 2, styleId: 'Heading2', keepNext: true, inherited: undefined },
    run: { fontSizePt: 13, bold: true, color: '#1E3A8A' },
  },
  heading3: {
    paragraph: { heading: 3, styleId: 'Heading3', keepNext: true, inherited: undefined },
    run: { fontSizePt: 12, bold: true, color: '#334155' },
  },
};

/* ---------- paragraph + selection helpers ---------- */

export interface ParagraphLocation {
  node: PMNode;
  pos: number;
  depth: number;
}

function paragraphAtSelection(state: EditorState): ParagraphLocation | null {
  const { $from, $to } = state.selection;
  for (const $pos of [$from, $to]) {
    for (let depth = $pos.depth; depth > 0; depth -= 1) {
      const node = $pos.node(depth);
      if (node.type.name === 'paragraph') return { node, pos: $pos.before(depth), depth };
    }
  }
  return null;
}

function selectedParagraphs(state: EditorState): ParagraphLocation[] {
  const { from, to, empty } = state.selection;
  const out: ParagraphLocation[] = [];
  const seen = new Set<number>();
  const add = (node: PMNode, pos: number) => {
    if (seen.has(pos)) return;
    seen.add(pos);
    out.push({ node, pos, depth: 0 });
  };
  if (empty) {
    const $pos = state.selection.$from;
    for (let depth = $pos.depth; depth > 0; depth -= 1) {
      const node = $pos.node(depth);
      if (node.type.name === 'paragraph') {
        add(node, $pos.before(depth));
        break;
      }
    }
    return out;
  }
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === 'paragraph') {
      add(node, pos);
      return false;
    }
    return true;
  });
  return out;
}

function patchObject<T extends object>(base: T | undefined | null, patch: Record<string, unknown>): T {
  const next: Record<string, unknown> = { ...(base ?? {}) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete next[key];
    else next[key] = value;
  }
  return next as T;
}

function patchParagraphStyle(tr: Transaction, loc: ParagraphLocation, patch: Record<string, unknown>): void {
  const current = (loc.node.attrs.style as DocxParagraphStyle | null | undefined) ?? undefined;
  const next = patchObject(current, patch);
  tr.setNodeMarkup(loc.pos, undefined, { ...loc.node.attrs, style: next });
}

function docDefaults(state: EditorState): { baseFont: string; baseSize: number } {
  const loc = paragraphAtSelection(state);
  if (loc) {
    return {
      baseFont: typeof loc.node.attrs.baseFont === 'string' ? loc.node.attrs.baseFont : 'Calibri',
      baseSize: typeof loc.node.attrs.baseSize === 'number' ? loc.node.attrs.baseSize : 11,
    };
  }
  return { baseFont: 'Calibri', baseSize: 11 };
}

function dispatchTr(view: EditorView, tr: Transaction): boolean {
  view.dispatch(tr.scrollIntoView());
  return true;
}

/* ---------- run (character) formatting ---------- */

function setRunStyleInRange(tr: Transaction, doc: PMNode, from: number, to: number, patch: Partial<RunAttrs>): void {
  const markType = schema.marks[RUN_MARK]!;
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isText) return;
    const start = Math.max(from, pos);
    const end = Math.min(to, pos + node.nodeSize);
    if (start >= end) return;
    const existing = markType.isInSet(node.marks);
    const merged = mergeRunPatch(existing?.attrs ?? {}, patch);
    tr.removeMark(start, end, markType);
    const cleaned = cleanRunAttrs(merged);
    if (Object.keys(cleaned).length > 0) tr.addMark(start, end, markType.create(cleaned));
  });
}

export function applyRunStyleTransaction(state: EditorState, patch: Partial<RunAttrs>): Transaction {
  const { selection } = state;
  const markType = schema.marks[RUN_MARK]!;
  if (selection.empty) {
    const marks: readonly Mark[] = state.storedMarks ?? selection.$from.marks();
    const existing = markType.isInSet(marks);
    const merged = mergeRunPatch(existing?.attrs ?? {}, patch);
    const cleaned = cleanRunAttrs(merged);
    const nextMarks = cleaned && Object.keys(cleaned).length > 0 ? [markType.create(cleaned)] : [];
    const tr = state.tr.setStoredMarks(nextMarks);
    tr.setMeta('addToHistory', false);
    return tr;
  }
  const tr = state.tr;
  setRunStyleInRange(tr, state.doc, selection.from, selection.to, patch);
  return tr;
}

export function applyRunStyle(view: EditorView, patch: Partial<RunAttrs>): boolean {
  return dispatchTr(view, applyRunStyleTransaction(view.state, patch));
}

/** ProseMirror keymap command for Mod-b/Mod-i/Mod-u: toggles against the effective formatting. */
export function toggleRunStyleCommand(key: 'bold' | 'italic' | 'underline'): (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean {
  return (state, dispatch) => {
    const info = formattingAt(state);
    if (!info) return false;
    const active = key === 'bold' ? info.bold : key === 'italic' ? info.italic : info.underline;
    const patch: Partial<RunAttrs> = {
      [key]: active ? (info.explicit[key] ? false : null) : true,
    };
    const tr = applyRunStyleTransaction(state, patch);
    if (dispatch) dispatch(tr);
    return true;
  };
}

/* ---------- paragraph formatting ---------- */

export function setParagraphAlign(view: EditorView, align: 'left' | 'center' | 'right' | 'justify'): boolean {
  const state = view.state;
  const tr = state.tr;
  for (const loc of selectedParagraphs(state)) patchParagraphStyle(tr, loc, { align });
  if (!tr.docChanged) {
    // alignment-only changes still alter node attrs
  }
  return dispatchTr(view, tr);
}

export function setLineSpacing(view: EditorView, line: number): boolean {
  const state = view.state;
  const tr = state.tr;
  for (const loc of selectedParagraphs(state)) {
    const current = (loc.node.attrs.style as DocxParagraphStyle | null) ?? undefined;
    const para = { kind: 'paragraph' as const, id: loc.node.attrs.id ?? 'p', runs: [], ...(current ? { style: current } : {}) };
    const existing = effectiveParagraph(para).spacing ?? {};
    patchParagraphStyle(tr, loc, { spacing: { ...existing, line, lineRule: 'auto' } });
  }
  return dispatchTr(view, tr);
}

export function setSpaceAfter(view: EditorView, pt: number | undefined): boolean {
  const state = view.state;
  const tr = state.tr;
  for (const loc of selectedParagraphs(state)) {
    const current = (loc.node.attrs.style as DocxParagraphStyle | null) ?? undefined;
    const para = { kind: 'paragraph' as const, id: loc.node.attrs.id ?? 'p', runs: [], ...(current ? { style: current } : {}) };
    const spacing = { ...(effectiveParagraph(para).spacing ?? {}) };
    if (pt === undefined) delete spacing.afterPt;
    else spacing.afterPt = pt;
    patchParagraphStyle(tr, loc, { spacing });
  }
  return dispatchTr(view, tr);
}

function currentRuler(style: DocxParagraphStyle | undefined): NonNullable<DocxParagraphStyle['ruler']> {
  const base = style?.inherited?.paragraph?.ruler ?? {};
  return { ...base, ...(style?.ruler ?? {}) };
}

export function indentBy(view: EditorView, deltaTwips: number): boolean {
  const state = view.state;
  const tr = state.tr;
  for (const loc of selectedParagraphs(state)) {
    const style = (loc.node.attrs.style as DocxParagraphStyle | null) ?? undefined;
    const ruler = currentRuler(style);
    const currentLeft = ruler.leftIndentTwips ?? (style?.list ? 720 * (style.list.level + 1) : 0);
    patchParagraphStyle(tr, loc, { ruler: { ...ruler, leftIndentTwips: Math.max(0, currentLeft + deltaTwips) } });
  }
  return dispatchTr(view, tr);
}

export type RulerKey = 'leftIndentTwips' | 'rightIndentTwips' | 'firstLineTwips' | 'hangingTwips';

export function setRulerValue(view: EditorView, key: RulerKey, twips: number): boolean {
  const state = view.state;
  const tr = state.tr;
  for (const loc of selectedParagraphs(state)) {
    const style = (loc.node.attrs.style as DocxParagraphStyle | null) ?? undefined;
    const ruler = currentRuler(style);
    const next = { ...ruler, [key]: Math.max(0, Math.round(twips)) };
    if (key === 'firstLineTwips') delete next.hangingTwips;
    if (key === 'hangingTwips') delete next.firstLineTwips;
    patchParagraphStyle(tr, loc, { ruler: next });
  }
  return dispatchTr(view, tr);
}

export function addTabStop(view: EditorView, positionTwips: number): boolean {
  const state = view.state;
  const tr = state.tr;
  for (const loc of selectedParagraphs(state)) {
    const style = (loc.node.attrs.style as DocxParagraphStyle | null) ?? undefined;
    const ruler = currentRuler(style);
    const tabs = [...(ruler.tabs ?? [])];
    const pos = Math.max(0, Math.round(positionTwips));
    if (tabs.some((t) => Math.abs(t.positionTwips - pos) < 60)) continue;
    tabs.push({ positionTwips: pos, align: 'left' });
    tabs.sort((a, b) => a.positionTwips - b.positionTwips);
    patchParagraphStyle(tr, loc, { ruler: { ...ruler, tabs } });
  }
  return dispatchTr(view, tr);
}

export function moveTabStop(view: EditorView, fromTwips: number, toTwips: number): boolean {
  const state = view.state;
  const tr = state.tr;
  for (const loc of selectedParagraphs(state)) {
    const style = (loc.node.attrs.style as DocxParagraphStyle | null) ?? undefined;
    const ruler = currentRuler(style);
    const tabs = [...(ruler.tabs ?? [])];
    const index = tabs.findIndex((t) => Math.abs(t.positionTwips - fromTwips) < 40);
    if (index < 0) continue;
    tabs[index] = { ...tabs[index]!, positionTwips: Math.max(0, Math.round(toTwips)) };
    tabs.sort((a, b) => a.positionTwips - b.positionTwips);
    patchParagraphStyle(tr, loc, { ruler: { ...ruler, tabs } });
  }
  return dispatchTr(view, tr);
}

export function removeTabStop(view: EditorView, positionTwips: number): boolean {
  const state = view.state;
  const tr = state.tr;
  for (const loc of selectedParagraphs(state)) {
    const style = (loc.node.attrs.style as DocxParagraphStyle | null) ?? undefined;
    const ruler = currentRuler(style);
    const tabs = (ruler.tabs ?? []).filter((t) => Math.abs(t.positionTwips - positionTwips) >= 40);
    patchParagraphStyle(tr, loc, { ruler: { ...ruler, tabs } });
  }
  return dispatchTr(view, tr);
}

export function applyStylePreset(view: EditorView, preset: StylePreset): boolean {
  const state = view.state;
  const tr = state.tr;
  const def = PRESETS[preset];
  for (const loc of selectedParagraphs(state)) {
    patchParagraphStyle(tr, loc, def.paragraph);
    const from = loc.pos + 1;
    const to = loc.pos + loc.node.nodeSize - 1;
    if (from < to) setRunStyleInRange(tr, state.doc, from, to, def.run);
  }
  return dispatchTr(view, tr);
}

export function toggleList(view: EditorView, kind: 'bullet' | 'numbered'): boolean {
  const state = view.state;
  const tr = state.tr;
  for (const loc of selectedParagraphs(state)) {
    const style = (loc.node.attrs.style as DocxParagraphStyle | null) ?? undefined;
    if (style?.list?.kind === kind) {
      patchParagraphStyle(tr, loc, { list: undefined });
    } else {
      patchParagraphStyle(tr, loc, { list: { kind, level: style?.list?.level ?? 0 } });
    }
  }
  return dispatchTr(view, tr);
}

export function changeListLevel(view: EditorView, delta: number): boolean {
  const state = view.state;
  const tr = state.tr;
  for (const loc of selectedParagraphs(state)) {
    const style = (loc.node.attrs.style as DocxParagraphStyle | null) ?? undefined;
    if (!style?.list) continue;
    patchParagraphStyle(tr, loc, {
      list: { ...style.list, level: Math.max(0, Math.min(8, style.list.level + delta)) },
    });
  }
  return dispatchTr(view, tr);
}

export function toggleBoldAtCaretOrSelection(view: EditorView, key: 'bold' | 'italic' | 'underline'): boolean {
  const info = formattingAt(view.state);
  if (!info) return false;
  const active = key === 'bold' ? info.bold : key === 'italic' ? info.italic : info.underline;
  return applyRunStyle(view, { [key]: active ? (info.explicit[key] ? false : null) : true });
}

/* ---------- page break ---------- */

export function insertPageBreak(view: EditorView): boolean {
  const state = view.state;
  if (isInTable(state)) return false;
  const loc = paragraphAtSelection(state);
  if (!loc) return false;
  const { selection } = state;
  if (!selection.empty) return false;
  let tr = state.tr;
  if (selection.$from.parentOffset < loc.node.content.size) {
    tr = tr.split(selection.from);
  }
  const $after = tr.doc.resolve(Math.min(tr.selection.from, tr.doc.content.size));
  let depth = $after.depth;
  while (depth > 0 && $after.node(depth).type.name !== 'paragraph') depth -= 1;
  if (depth <= 0) return false;
  const pPos = $after.before(depth);
  const pNode = $after.node(depth);
  const style = { ...((pNode.attrs.style as DocxParagraphStyle | null) ?? {}), pageBreakBefore: true };
  tr.setNodeMarkup(pPos, undefined, { ...pNode.attrs, style });
  return dispatchTr(view, tr);
}

/* ---------- tables ---------- */

export interface TableInfo {
  tableId: string | null;
  rowIndex: number;
  cellIndex: number;
  tablePos: number;
  rowPos: number;
  cellPos: number;
  rowIsHeader: boolean;
  cellFill: string | null;
  canMerge: boolean;
  canSplit: boolean;
}

function tableContext(state: EditorState): TableInfo | null {
  if (!isInTable(state)) return null;
  const { selection } = state;
  const sel = selection;
  if (sel instanceof CellSelection) {
    // use the anchor cell for the reported index; commands handle the full cell selection.
    const head = sel.$headCell;
    for (let depth = head.depth; depth > 0; depth -= 1) {
      if (head.node(depth).type.spec.tableRole === 'row') {
        const tableDepth = depth - 1;
        const tableNode = head.node(tableDepth - 1);
        const tablePos = head.before(tableDepth - 1);
        const rowPos = head.before(depth);
        const rowNode = head.node(depth);
        const cellDepth = depth + 1;
        const cellPos = head.before(cellDepth);
        const cellNode = head.node(cellDepth);
        const tableId = (tableNode.attrs.id as string | null) ?? null;
        return {
          tableId,
          rowIndex: head.index(depth),
          cellIndex: head.index(depth + 1),
          tablePos,
          rowPos,
          cellPos,
          rowIsHeader: rowNode.childCount > 0 && rowNode.child(0).type.name === 'table_header',
          cellFill: (cellNode.attrs.fill as string | null) ?? null,
          canMerge: true,
          canSplit: true,
        };
      }
    }
    return null;
  }
  const $pos = selection.$from;
  let rowDepth = -1;
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if ($pos.node(depth).type.spec.tableRole === 'row') {
      rowDepth = depth;
      break;
    }
  }
  if (rowDepth < 1) return null;
  const tableDepth = rowDepth - 1;
  const tableNode = $pos.node(tableDepth);
  const tablePos = $pos.before(tableDepth);
  const rowNode = $pos.node(rowDepth);
  const rowPos = $pos.before(rowDepth);
  const cellDepth = rowDepth + 1;
  const cellNode = $pos.node(cellDepth);
  const cellPos = $pos.before(cellDepth);
  return {
    tableId: (tableNode.attrs.id as string | null) ?? null,
    rowIndex: $pos.index(rowDepth),
    cellIndex: $pos.index(rowDepth + 1),
    tablePos,
    rowPos,
    cellPos,
    rowIsHeader: rowNode.childCount > 0 && rowNode.child(0).type.name === 'table_header',
    cellFill: (cellNode.attrs.fill as string | null) ?? null,
    canMerge: false,
    canSplit: (Number(cellNode.attrs.colspan) || 1) > 1 || (Number(cellNode.attrs.rowspan) || 1) > 1,
  };
}

export function tableInfoAt(state: EditorState): TableInfo | null {
  return tableContext(state);
}

function runTable(view: EditorView, command: (state: EditorState, dispatch?: EditorView['dispatch']) => boolean): boolean {
  return command(view.state, view.dispatch);
}

/**
 * prosemirror-tables' column commands know nothing about our `colWidths` attr: after the
 * structural change the grid no longer matches the column count, the DOM colgroup would lie,
 * and `modelFromPm` would drop the file's real widths for equal ones. Repair it in the same
 * transaction flow: insert a share at the changed column, drop the removed one, or redistribute
 * whatever the grid still knows.
 */
function repairColumnWidths(view: EditorView): void {
  const state = view.state;
  const context = tableContext(state);
  if (!context) return;
  const table = state.doc.nodeAt(context.tablePos);
  if (!table || table.type.name !== 'table' || table.childCount === 0) return;
  let count = 0;
  table.child(0)!.forEach((cell) => {
    count += Number(cell.attrs.colspan) || 1;
  });
  const current = Array.isArray(table.attrs.colWidths)
    ? (table.attrs.colWidths as unknown[]).filter((w): w is number => typeof w === 'number' && Number.isFinite(w) && w > 0)
    : [];
  if (count === 0 || current.length === count) return;

  let next: number[] | null = null;
  if (current.length === count - 1) {
    // a column was added at the caret's column index: give it an equal share of the grid
    const at = Math.min(context.cellIndex, current.length);
    const share = Math.floor(current.reduce((a, b) => a + b, 0) / count);
    next = [...current.slice(0, at), share, ...current.slice(at)];
  } else if (current.length === count + 1) {
    const at = Math.min(context.cellIndex, current.length - 1);
    next = current.filter((_, i) => i !== at);
  } else {
    const total = current.reduce((a, b) => a + b, 0);
    next = Array.from({ length: count }, () => Math.floor(total / count));
  }
  view.dispatch(state.tr.setNodeMarkup(context.tablePos, undefined, { ...table.attrs, colWidths: next }));
}

export function tableAddRow(view: EditorView, where: 'above' | 'below'): boolean {
  return runTable(view, where === 'above' ? addRowBefore : addRowAfter);
}
export function tableDeleteRow(view: EditorView): boolean {
  return runTable(view, deleteRow);
}
export function tableAddColumn(view: EditorView, where: 'left' | 'right'): boolean {
  const done = runTable(view, where === 'left' ? addColumnBefore : addColumnAfter);
  if (done) repairColumnWidths(view);
  return done;
}
export function tableDeleteColumn(view: EditorView): boolean {
  const done = runTable(view, deleteColumn);
  if (done) repairColumnWidths(view);
  return done;
}
export function tableDelete(view: EditorView): boolean {
  return runTable(view, deleteTable);
}
export function tableMergeCells(view: EditorView): boolean {
  return runTable(view, mergeCells);
}
export function tableSplitCell(view: EditorView): boolean {
  return runTable(view, splitCell);
}
export function tableNextCell(view: EditorView, direction: 1 | -1): boolean {
  return runTable(view, goToNextCell(direction));
}

export function toggleHeaderRow(view: EditorView): boolean {
  const state = view.state;
  const info = tableContext(state);
  if (!info) return false;
  const tr = state.tr;
  const rowNode = state.doc.nodeAt(info.rowPos);
  if (!rowNode) return false;
  const cellType = schema.nodes.table_cell!;
  const headerType = schema.nodes.table_header!;
  const targetType = info.rowIsHeader ? cellType : headerType;
  let offset = 0;
  rowNode.forEach((cell) => {
    const cellPos = info.rowPos + 1 + offset;
    tr.setNodeMarkup(cellPos, targetType, cell.attrs);
    offset += cell.nodeSize;
  });
  return dispatchTr(view, tr);
}

function cellsForStyle(state: EditorState): Array<{ node: PMNode; pos: number }> {
  const cells: Array<{ node: PMNode; pos: number }> = [];
  const sel = state.selection;
  if (sel instanceof CellSelection) {
    sel.forEachCell((node, pos) => {
      cells.push({ node, pos });
    });
    return cells;
  }
  const info = tableContext(state);
  if (!info) return cells;
  const node = state.doc.nodeAt(info.cellPos);
  if (node) cells.push({ node, pos: info.cellPos });
  return cells;
}

export function setTableCellFill(view: EditorView, fill: string): boolean {
  const cells = cellsForStyle(view.state);
  if (cells.length === 0) return false;
  const tr = view.state.tr;
  for (const cell of cells) {
    tr.setNodeMarkup(cell.pos, undefined, { ...cell.node.attrs, fill: fill || null });
  }
  return dispatchTr(view, tr);
}

export function insertTableCommand(view: EditorView, rows: number, cols: number): boolean {
  const state = view.state;
  const rowCount = Math.max(1, Math.min(50, Math.floor(rows)));
  const colCount = Math.max(1, Math.min(20, Math.floor(cols)));
  const defaults = docDefaults(state);
  const makeCell = () => {
    const p = schema.nodes.paragraph!.create(
      paragraphNodeAttrs(newNodeId('p'), undefined, defaults.baseFont, defaults.baseSize),
    );
    return schema.nodes.table_cell!.create({ colspan: 1, rowspan: 1, colwidth: null, fill: null, paddingTwips: null, widthTwips: null }, [p]);
  };
  const tableRows = Array.from({ length: rowCount }, () =>
    schema.nodes.table_row!.create(null, Array.from({ length: colCount }, makeCell)),
  );
  const table = schema.nodes.table!.create(
    { id: newNodeId('tbl'), borderColor: '#CBD5E1', borderSizePt: 0.75, cellPaddingTwips: 108, colWidths: null },
    tableRows,
  );
  const { $from } = state.selection;
  let topDepth = 1;
  while (topDepth < $from.depth && $from.node(topDepth).type.spec.tableRole !== 'table' && $from.node(topDepth).type.name === 'table_row') {
    topDepth += 1;
  }
  const after = $from.depth >= 1 ? $from.after(1) : state.doc.content.size;
  const insertPos = Math.min(Math.max(1, after), state.doc.content.size);
  const tr = state.tr.insert(insertPos, table);
  // Cursor into the first cell's first paragraph.
  const firstTextPos = insertPos + 1 + 1 + 1 + 1;
  tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(firstTextPos, tr.doc.content.size))));
  // A table as the very last block gets a trailing empty paragraph so typing can continue.
  const inserted = tr.doc.nodeAt(insertPos);
  if (inserted && insertPos + inserted.nodeSize >= tr.doc.content.size) {
    const p = schema.nodes.paragraph!.create(paragraphNodeAttrs(newNodeId('p'), undefined, defaults.baseFont, defaults.baseSize));
    tr.insert(insertPos + inserted.nodeSize, p);
  }
  return dispatchTr(view, tr);
}

/* ---------- images ---------- */

export interface SelectedImageInfo {
  id: string;
  pos: number;
  src: string;
  widthIn: number;
  heightIn: number;
  alt: string;
  placement: 'inline' | 'anchor';
  xIn: number;
  yIn: number;
  relativeFromH: string;
  relativeFromV: string;
  wrap: string;
  rotationDeg: number;
  crop: { left: number; top: number; right: number; bottom: number };
}

function imageInfoFrom(node: PMNode, pos: number): SelectedImageInfo {
  const a = node.attrs;
  const crop = (a.crop as { left?: number; top?: number; right?: number; bottom?: number } | null) ?? {};
  return {
    id: typeof a.id === 'string' ? a.id : '',
    pos,
    src: typeof a.src === 'string' ? a.src : '',
    widthIn: Number(a.widthIn) || 1,
    heightIn: Number(a.heightIn) || 1,
    alt: typeof a.alt === 'string' ? a.alt : '',
    placement: a.placement === 'anchor' ? 'anchor' : 'inline',
    xIn: Number(a.xIn) || 0,
    yIn: Number(a.yIn) || 0,
    relativeFromH: typeof a.relativeFromH === 'string' ? a.relativeFromH : 'margin',
    relativeFromV: typeof a.relativeFromV === 'string' ? a.relativeFromV : 'margin',
    wrap: typeof a.wrap === 'string' ? a.wrap : 'square',
    rotationDeg: Number(a.rotationDeg) || 0,
    crop: { left: crop.left ?? 0, top: crop.top ?? 0, right: crop.right ?? 0, bottom: crop.bottom ?? 0 },
  };
}

export function selectedImageInfo(state: EditorState): SelectedImageInfo | null {
  const sel = state.selection;
  if (sel instanceof NodeSelection && sel.node.type.name === 'image') {
    return imageInfoFrom(sel.node, sel.from);
  }
  return null;
}

export function findImagePos(doc: PMNode, id: string): { node: PMNode; pos: number } | null {
  let found: { node: PMNode; pos: number } | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.type.name === 'image' && node.attrs.id === id) {
      found = { node, pos };
      return false;
    }
    return true;
  });
  return found;
}

export function selectImageById(view: EditorView, id: string): boolean {
  const hit = findImagePos(view.state.doc, id);
  if (!hit) return false;
  const tr = view.state.tr.setSelection(NodeSelection.create(view.state.doc, hit.pos));
  return dispatchTr(view, tr);
}

export function insertImageCommand(view: EditorView, attrs: Record<string, unknown>): string {
  const state = view.state;
  const id = typeof attrs.id === 'string' && attrs.id ? attrs.id : newNodeId('img');
  const imageNode = schema.nodes.image!.create({ ...attrs, id });
  const tr = state.tr.replaceSelectionWith(imageNode);
  const insertedPos = Math.min(state.selection.from, tr.doc.content.size - 1);
  tr.setSelection(NodeSelection.create(tr.doc, insertedPos));
  view.dispatch(tr.scrollIntoView());
  return id;
}

export function updateImageById(
  view: EditorView,
  id: string,
  patch: Record<string, unknown>,
  options: { addToHistory?: boolean } = {},
): boolean {
  const hit = findImagePos(view.state.doc, id);
  if (!hit) return false;
  const tr = view.state.tr.setNodeMarkup(hit.pos, undefined, { ...hit.node.attrs, ...patch });
  if (options.addToHistory === false) tr.setMeta('addToHistory', false);
  return dispatchTr(view, tr);
}

export function updateSelectedImage(view: EditorView, patch: Record<string, unknown>): boolean {
  const state = view.state;
  const sel = state.selection;
  if (!(sel instanceof NodeSelection) || sel.node.type.name !== 'image') return false;
  const tr = state.tr.setNodeMarkup(sel.from, undefined, { ...sel.node.attrs, ...patch });
  return dispatchTr(view, tr);
}

export function deleteSelectedImage(view: EditorView): boolean {
  const state = view.state;
  const sel = state.selection;
  if (!(sel instanceof NodeSelection) || sel.node.type.name !== 'image') return false;
  return dispatchTr(view, state.tr.delete(sel.from, sel.to));
}

/* ---------- commands from the shell ---------- */

export function runUndo(view: EditorView): boolean {
  return undo(view.state, view.dispatch, view);
}
export function runRedo(view: EditorView): boolean {
  return redo(view.state, view.dispatch, view);
}
export const undoCommand = (state: EditorState, dispatch?: (tr: Transaction) => void): boolean =>
  undo(state, dispatch ?? undefined);
export const redoCommand = (state: EditorState, dispatch?: (tr: Transaction) => void): boolean =>
  redo(state, dispatch ?? undefined);
export function undoAvailable(state: EditorState): boolean {
  return undoDepth(state) > 0;
}
export function redoAvailable(state: EditorState): boolean {
  return redoDepth(state) > 0;
}

/* ---------- formatting snapshot for ribbon/ruler ---------- */

export interface TabStopInfo {
  positionTwips: number;
  align: string;
}

export interface FormattingInfo {
  fontFamily: string;
  fontSizePt: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  color: string;
  highlight?: string;
  explicit: { bold: boolean; italic: boolean; underline: boolean };
  align: 'left' | 'center' | 'right' | 'justify';
  lineSpacing: number;
  afterPt: number;
  styleId?: string;
  heading?: number;
  listKind: 'bullet' | 'numbered' | null;
  listLevel: number;
  leftIndentTwips: number;
  rightIndentTwips: number;
  firstDeltaTwips: number;
  hangingTwips: number;
  tabStops: TabStopInfo[];
  table: TableInfo | null;
  image: SelectedImageInfo | null;
  canUndo: boolean;
  canRedo: boolean;
}

/**
 * The run marks a formatting command should act on. `$from.marks()` alone lies when a range
 * starts exactly at a run boundary — it reports the run BEFORE the selection (the plain text
 * in front of a bold word), which turns every toggle into a one-way street: bold-on-bold does
 * nothing and the user can never unbold. The first text node inside the range tells the truth.
 */
function runMarksAtSelection(state: EditorState): readonly Mark[] {
  if (state.selection.empty) return state.storedMarks ?? state.selection.$from.marks();
  const { from, to } = state.selection;
  let found: readonly Mark[] | null = null;
  state.doc.nodesBetween(from, to, (node) => {
    if (found || !node.isText) return true;
    if (node.nodeSize <= 0) return true;
    found = node.marks;
    return false;
  });
  return found ?? state.selection.$from.marks();
}

export function formattingAt(state: EditorState): FormattingInfo | null {
  const loc = paragraphAtSelection(state);
  const image = selectedImageInfo(state);
  if (!loc && !image) return null;
  const node = loc?.node;
  const style = (node?.attrs.style as DocxParagraphStyle | null | undefined) ?? undefined;
  const baseFont = typeof node?.attrs.baseFont === 'string' ? node.attrs.baseFont : 'Calibri';
  const baseSize = typeof node?.attrs.baseSize === 'number' ? node.attrs.baseSize : 11;
  const marks: readonly Mark[] = runMarksAtSelection(state);
  const runMark = marks.find((mark) => mark.type.name === RUN_MARK);
  const attrs = (runMark?.attrs ?? emptyRunAttrs()) as unknown as RunAttrs;
  const attrsRecord = attrs as unknown as Record<string, unknown>;
  for (const key of Object.keys(emptyRunAttrs()) as Array<keyof RunAttrs>) {
    if (!(key in (runMark?.attrs ?? {}))) attrsRecord[key] = null;
  }
  const inherited = style?.inherited?.run ?? {};
  const heading = style?.heading;
  const boldExplicit = attrs.bold !== null && attrs.bold !== undefined;
  const italicExplicit = attrs.italic !== null && attrs.italic !== undefined;
  const underlineExplicit = attrs.underline !== null && attrs.underline !== undefined;
  const bold = boldExplicit ? Boolean(attrs.bold) : Boolean(inherited.bold || heading);
  const italic = italicExplicit ? Boolean(attrs.italic) : Boolean(inherited.italic);
  const underline = underlineExplicit ? Boolean(attrs.underline) : Boolean(inherited.underline);
  const strike = attrs.strike !== null && attrs.strike !== undefined ? Boolean(attrs.strike) : Boolean(inherited.strike);
  const para =
    node && loc
      ? { kind: 'paragraph' as const, id: node.attrs.id ?? 'p', runs: [], ...(style ? { style } : {}) }
      : { kind: 'paragraph' as const, id: 'p', runs: [] };
  const eff = effectiveParagraph(para);
  const list = style?.list;
  const rulerExplicit = style?.ruler ?? {};
  const rulerInherited = style?.inherited?.paragraph?.ruler ?? {};
  const ruler = { ...rulerInherited, ...rulerExplicit };
  const leftIndentTwips = ruler.leftIndentTwips ?? (list ? 720 * (list.level + 1) : 0);
  const hangingTwips = ruler.hangingTwips ?? (list ? 360 : 0);
  const firstDeltaTwips = ruler.hangingTwips
    ? -ruler.hangingTwips
    : (ruler.firstLineTwips ?? (list ? -360 : 0));
  const afterPt = eff.spacing?.afterPt ?? (heading ? 4 : 8);
  return {
    fontFamily: attrs.fontFamily ?? inherited.fontFamily ?? baseFont,
    fontSizePt: attrs.fontSizePt ?? inherited.fontSizePt ?? baseSize,
    bold,
    italic,
    underline,
    strike,
    color: attrs.color ?? inherited.color ?? (heading && heading <= 2 ? '#1E3A8A' : '#0F172A'),
    ...(attrs.highlight ?? inherited.highlight ? { highlight: (attrs.highlight ?? inherited.highlight) as string } : {}),
    explicit: { bold: boldExplicit, italic: italicExplicit, underline: underlineExplicit },
    align: eff.align,
    lineSpacing: eff.spacing?.line ?? 1.08,
    afterPt,
    ...(style?.styleId ? { styleId: style.styleId } : {}),
    ...(heading ? { heading } : {}),
    listKind: list?.kind ?? null,
    listLevel: list?.level ?? 0,
    leftIndentTwips,
    rightIndentTwips: ruler.rightIndentTwips ?? 0,
    firstDeltaTwips,
    hangingTwips,
    tabStops: ruler.tabs ?? rulerExplicit.tabs ?? [],
    table: tableInfoAt(state),
    image,
    canUndo: undoAvailable(state),
    canRedo: redoAvailable(state),
  };
}

export { isInTable };

/** Re-export helper so callers can build a blank paragraph with the right ids. */
export function makeBlankParagraphNode(baseFont = 'Calibri', baseSize = 11): PMNode {
  return schema.nodes.paragraph!.create(paragraphNodeAttrs(newNodeId('p'), undefined, baseFont, baseSize));
}

export type { ParagraphAttrs, RunAttrs };
