/**
 * Headless DOCX Engine Session:
 *  - Owns canonical `DocxModel` + lazy `OpcPackage` for direct binary mutations.
 *  - Exposes formatting, ruler, paper size, margins, header/footer, table builder, sectioning,
 *    navigation outline, media access, and non-destructive image placement/crop operations.
 *  - Emits True-DOD `@lembaran/graphics` `PrimitiveBuffer` for GPU graphics + coordinate-locked
 *    DOM text projections (neither is exported; `save()` always patches canonical OOXML).
 */

import { PrimitiveBuffer } from '@lembaran/graphics';
import { OpcPackage, decodeDataUrl, encodeDataUrl, twipsToPx, type ImageCropRect } from '@lembaran/ooxml';
import {
  DEFAULT_DOCX_MARGINS,
  DOCX_MARGIN_PRESETS,
  paragraphPlainText,
  resolvePaperSize,
  type DocxBlock,
  type DocxColumns,
  type DocxHeaderFooter,
  type DocxImageBlock,
  type DocxMargins,
  type DocxModel,
  type DocxOutlineItem,
  type DocxPageBorders,
  type DocxPaperPreset,
  type DocxParagraphBlock,
  type DocxParagraphStyle,
  type DocxRunStyle,
  type DocxSectionSpec,
  type DocxSectionSummary,
  type DocxTableBlock,
  type DocxTableCell,
  type PaperDimensionsTwips,
} from './model';
import { BlockLayoutCache, layoutDocument, type DocxDocumentLayout, type PaginateOptions } from './layout';
import type { DocxMarginPreset } from './paper';
import { parseDocx } from './parse';
import { serializeDocx } from './serialize';

export interface DocxTextRunProjection {
  blockId: string;
  xPx: number;
  yPx: number;
  maxWidthPx: number;
  text: string;
  fontFamily: string;
  fontSizePx: number;
  color: string;
  bold: boolean;
  italic: boolean;
  align: string;
}

export interface DocxRulerMetrics {
  pageWidthPx: number;
  leftMarginPx: number;
  rightMarginPx: number;
  contentWidthPx: number;
  leftIndentPx: number;
  firstLinePx: number;
  tabStopsPx: Array<{ xPx: number; align: string }>;
}

export interface DocxPageProjection {
  sectionIndex: number;
  widthPx: number;
  heightPx: number;
  graphics: PrimitiveBuffer;
  textRuns: DocxTextRunProjection[];
  ruler: DocxRulerMetrics;
}

function mimeFromPath(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'bmp') return 'image/bmp';
  if (ext === 'svg') return 'image/svg+xml';
  return 'image/png';
}

export class DocxEngineSession {
  readonly model: DocxModel;
  private readonly pkg?: OpcPackage;
  private readonly layoutCache = new BlockLayoutCache();
  private idSeq = 1;

  private constructor(model: DocxModel, pkg?: OpcPackage) {
    this.model = model;
    this.pkg = pkg;
  }

  static create(initial?: Partial<DocxModel>): DocxEngineSession {
    const model: DocxModel = {
      defaultFont: initial?.defaultFont ?? 'Calibri',
      defaultFontSizePt: initial?.defaultFontSizePt ?? 11,
      pageColor: initial?.pageColor,
      title: initial?.title,
      author: initial?.author,
      section: initial?.section ?? {
        paper: 'A4',
        orientation: 'portrait',
        margins: { ...DEFAULT_DOCX_MARGINS },
      },
      blocks: initial?.blocks ? [...initial.blocks] : [],
    };
    return new DocxEngineSession(model);
  }

  static async open(bytes: Uint8Array): Promise<DocxEngineSession> {
    const { model, pkg } = await parseDocx(bytes);
    return new DocxEngineSession(model, pkg);
  }

  /** Swap the canonical model (after the editing surface converts a ProseMirror doc); keeps the package. */
  replaceModel(next: DocxModel): void {
    this.model.defaultFont = next.defaultFont;
    this.model.defaultFontSizePt = next.defaultFontSizePt;
    this.model.pageColor = next.pageColor;
    this.model.title = next.title;
    this.model.author = next.author;
    this.model.section = next.section;
    this.model.blocks = next.blocks;
  }

  /** Resolve a media reference (block or inline picture) to a data URL for display. */
  async mediaDataUrl(source: { mediaPath?: string; dataUrl?: string }): Promise<string | null> {
    if (source.dataUrl) return source.dataUrl;
    if (!source.mediaPath || !this.pkg) return null;
    const bytes = await this.pkg.readBytes(source.mediaPath);
    if (!bytes) return null;
    return encodeDataUrl(mimeFromPath(source.mediaPath), bytes);
  }

  private nextId(prefix: string): string {
    return `gen-${prefix}-${this.idSeq++}`;
  }

  /* ---------- Block lookup ---------- */

  getBlock(blockId: string): DocxBlock | undefined {
    return this.model.blocks.find((b) => b.id === blockId);
  }

  blockIndex(blockId: string): number {
    return this.model.blocks.findIndex((b) => b.id === blockId);
  }

  /** Find a paragraph anywhere: top level or inside a table cell. */
  findParagraph(paragraphId: string): DocxParagraphBlock | undefined {
    for (const block of this.model.blocks) {
      if (block.kind === 'paragraph') {
        if (block.id === paragraphId) return block;
      } else if (block.kind === 'table') {
        for (const row of block.rows) {
          for (const cell of row.cells) {
            const hit = cell.paragraphs.find((p) => p.id === paragraphId);
            if (hit) return hit;
          }
        }
      }
    }
    return undefined;
  }

  getTable(tableId: string): DocxTableBlock | undefined {
    const block = this.getBlock(tableId);
    return block?.kind === 'table' ? block : undefined;
  }

  private contentWidthForSection(spec: DocxSectionSpec): number {
    const sz = resolvePaperSize(spec);
    const m = spec.margins ?? DEFAULT_DOCX_MARGINS;
    return Math.max(720, sz.widthTwips - m.leftTwips - m.rightTwips);
  }

  /** The final section's text-region width in twips (paper minus left/right margins). */
  contentWidthTwips(): number {
    return this.contentWidthForSection(this.model.section);
  }

  /** The text-region width at an insertion point: the section that owns that block position. */
  contentWidthTwipsAt(index: number): number {
    const clamped = Math.max(0, Math.min(index, this.model.blocks.length));
    for (let i = clamped; i < this.model.blocks.length; i += 1) {
      const block = this.model.blocks[i]!;
      if (block.kind === 'sectionBreak') return this.contentWidthForSection(block.section);
    }
    return this.contentWidthForSection(this.model.section);
  }

  private tableContentWidth(table: DocxTableBlock): number {
    const index = this.blockIndex(table.id);
    return this.contentWidthTwipsAt(index >= 0 ? index : this.model.blocks.length);
  }

  /** Read an image block's media bytes (data URL images are decoded; package media is inflated). */
  async imageBytes(blockId: string): Promise<{ bytes: Uint8Array; mime: string } | null> {
    const block = this.getBlock(blockId);
    if (!block || block.kind !== 'image') return null;
    if (block.dataUrl) {
      const decoded = decodeDataUrl(block.dataUrl);
      return decoded ? { bytes: decoded.bytes, mime: decoded.mime } : null;
    }
    if (!block.mediaPath || !this.pkg) return null;
    const bytes = await this.pkg.readBytes(block.mediaPath);
    if (!bytes) return null;
    return { bytes, mime: mimeFromPath(block.mediaPath) };
  }

  /** Read an image block's bytes as a data URL (data URL images pass straight through). */
  async imageDataUrl(blockId: string): Promise<string | null> {
    const block = this.getBlock(blockId);
    if (!block || block.kind !== 'image') return null;
    if (block.dataUrl) return block.dataUrl;
    if (!block.mediaPath || !this.pkg) return null;
    const bytes = await this.pkg.readBytes(block.mediaPath);
    if (!bytes) return null;
    return encodeDataUrl(mimeFromPath(block.mediaPath), bytes);
  }

  /* ---------- Page / Section / Header / Footer ---------- */

  setPaperSize(
    paper: DocxPaperPreset | PaperDimensionsTwips,
    orientation: 'portrait' | 'landscape' = 'portrait',
  ): void {
    this.model.section.paper = paper;
    this.model.section.orientation = orientation;
  }

  setMargins(margins: Partial<DocxMargins>): void {
    this.model.section.margins = {
      ...(this.model.section.margins ?? DEFAULT_DOCX_MARGINS),
      ...margins,
    };
  }

  setMarginPreset(preset: DocxMarginPreset): void {
    this.model.section.margins = { ...DOCX_MARGIN_PRESETS[preset] };
  }

  setColumns(columns: DocxColumns | undefined): void {
    this.model.section.columns = columns;
  }

  setPageBorders(borders: DocxPageBorders | undefined): void {
    this.model.section.pageBorders = borders;
  }

  setPageColor(hex: string | undefined): void {
    this.model.pageColor = hex;
  }

  setHeaders(headers: DocxHeaderFooter): void {
    this.model.section.headers = headers;
  }

  setFooters(footers: DocxHeaderFooter): void {
    this.model.section.footers = footers;
  }

  insertSectionBreak(section: DocxSectionSpec, atIndex?: number): string {
    const id = this.nextId('sect');
    const block: DocxBlock = { kind: 'sectionBreak', id, section };
    if (atIndex === undefined) this.model.blocks.push(block);
    else this.model.blocks.splice(atIndex, 0, block);
    return id;
  }

  /* ---------- Paragraphs / Formatting / Ruler ---------- */

  insertParagraph(text: string, style?: DocxParagraphStyle, runStyle?: DocxRunStyle, atIndex?: number): string {
    const id = this.nextId('p');
    const block: DocxParagraphBlock = {
      kind: 'paragraph',
      id,
      runs: [{ text, ...(runStyle ? { style: runStyle } : {}) }],
      ...(style ? { style } : {}),
    };
    if (atIndex === undefined) this.model.blocks.push(block);
    else this.model.blocks.splice(atIndex, 0, block);
    return id;
  }

  /** Replace a paragraph's text, keeping its first run's formatting. */
  setParagraphText(blockId: string, text: string): boolean {
    const block = this.findParagraph(blockId);
    if (!block) return false;
    const firstStyle = block.runs.find((r) => r.style)?.style;
    block.runs = text.length > 0 ? [{ text, ...(firstStyle ? { style: { ...firstStyle } } : {}) }] : [];
    return true;
  }

  /** Set a table cell's text (creates the first paragraph when the cell was empty). */
  setCellText(tableId: string, rowIndex: number, cellIndex: number, text: string): boolean {
    const table = this.getTable(tableId);
    const cell = table?.rows[rowIndex]?.cells[cellIndex];
    if (!cell) return false;
    const first = cell.paragraphs[0];
    if (!first) {
      cell.paragraphs.push({
        kind: 'paragraph',
        id: this.nextId('p'),
        runs: text.length > 0 ? [{ text }] : [],
      });
      return true;
    }
    const style = first.runs.find((r) => r.style)?.style;
    first.runs = text.length > 0 ? [{ text, ...(style ? { style: { ...style } } : {}) }] : [];
    return true;
  }

  updateParagraphStyle(blockId: string, patch: Partial<DocxParagraphStyle>): boolean {
    const b = this.findParagraph(blockId);
    if (!b) return false;
    b.style = DocxEngineSession.patchStyle(b.style, patch);
    // Explicit formatting now owns these fields, so drop the inherited copy if it was the source.
    if (patch.align || patch.spacing || patch.ruler) {
      const inherited = b.style?.inherited;
      if (inherited?.paragraph) {
        const p = { ...inherited.paragraph };
        if (patch.align) delete p.align;
        if (patch.spacing) delete p.spacing;
        if (patch.ruler) delete p.ruler;
        b.style.inherited = { ...inherited, paragraph: p };
      }
    }
    return true;
  }

  private static patchStyle<T extends object>(base: T | undefined, patch: Partial<T>): T {
    const next: Record<string, unknown> = { ...(base ?? {}) };
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) delete next[key];
      else next[key] = value;
    }
    return next as T;
  }

  updateRunStyle(blockId: string, runIndex: number, patch: Partial<DocxRunStyle>): boolean {
    const b = this.findParagraph(blockId);
    if (!b) return false;
    const run = b.runs[runIndex];
    if (!run) return false;
    run.style = DocxEngineSession.patchStyle(run.style, patch);
    return true;
  }

  /** Apply a run-style patch to every run of a paragraph (and strip overridden inherited props). */
  updateAllRunsStyle(blockId: string, patch: Partial<DocxRunStyle>): boolean {
    const b = this.findParagraph(blockId);
    if (!b) return false;
    for (const run of b.runs) run.style = DocxEngineSession.patchStyle(run.style, patch);
    if (b.style?.inherited?.run) {
      const inherited = { ...b.style.inherited.run };
      for (const key of Object.keys(patch) as Array<keyof DocxRunStyle>) delete inherited[key];
      b.style.inherited = { ...b.style.inherited, run: inherited };
    }
    return true;
  }

  /** Apply a run-style patch to every paragraph of a table cell. */
  updateCellRunsStyle(tableId: string, rowIndex: number, cellIndex: number, patch: Partial<DocxRunStyle>): boolean {
    const table = this.getTable(tableId);
    const cell = table?.rows[rowIndex]?.cells[cellIndex];
    if (!cell) return false;
    for (const p of cell.paragraphs) this.updateAllRunsStyle(p.id, patch);
    return true;
  }

  updateCellParagraphStyle(tableId: string, rowIndex: number, cellIndex: number, patch: Partial<DocxParagraphStyle>): boolean {
    const table = this.getTable(tableId);
    const cell = table?.rows[rowIndex]?.cells[cellIndex];
    if (!cell) return false;
    for (const p of cell.paragraphs) this.updateParagraphStyle(p.id, patch);
    return true;
  }

  /* ---------- Block insertion / removal ---------- */

  deleteBlock(blockId: string): boolean {
    const index = this.blockIndex(blockId);
    if (index < 0) return false;
    this.model.blocks.splice(index, 1);
    return true;
  }

  /* ---------- Tables ---------- */

  insertTable(table: Omit<DocxTableBlock, 'kind' | 'id'> & Partial<Pick<DocxTableBlock, 'id'>>, atIndex?: number): string {
    const id = table.id ?? this.nextId('tbl');
    const block: DocxTableBlock = { kind: 'table', ...table, id };
    if (atIndex === undefined) this.model.blocks.push(block);
    else this.model.blocks.splice(atIndex, 0, block);
    return id;
  }

  /** Build a fresh `rows × cols` grid table with unique cell paragraphs and content-width columns. */
  createTableGrid(
    rows: number,
    cols: number,
    options: { headerRow?: boolean; colWidthsTwips?: number[]; atIndex?: number } = {},
  ): Omit<DocxTableBlock, 'kind' | 'id'> {
    const rowCount = Math.max(1, Math.min(50, Math.floor(rows)));
    const colCount = Math.max(1, Math.min(20, Math.floor(cols)));
    const total = this.contentWidthTwipsAt(options.atIndex ?? this.model.blocks.length);
    const colWidthsTwips =
      options.colWidthsTwips && options.colWidthsTwips.length === colCount
        ? [...options.colWidthsTwips]
        : Array.from({ length: colCount }, () => Math.floor(total / colCount));
    return {
      colWidthsTwips,
      rows: Array.from({ length: rowCount }, (_, r) => ({
        ...(options.headerRow && r === 0 ? { header: true } : {}),
        cells: Array.from({ length: colCount }, () => ({
          ...(options.headerRow && r === 0 ? { fill: '#EEF2F7' } : {}),
          paragraphs: [
            {
              kind: 'paragraph' as const,
              id: this.nextId('p'),
              runs: [],
            },
          ],
        })),
      })),
    };
  }

  private ensureColWidths(table: DocxTableBlock, colCount: number): void {
    if (!table.colWidthsTwips || table.colWidthsTwips.length !== colCount) {
      const total = this.tableContentWidth(table);
      table.colWidthsTwips = Array.from({ length: colCount }, () => Math.floor(total / Math.max(1, colCount)));
    }
  }

  insertTableRow(tableId: string, rowIndex: number, where: 'above' | 'below'): number | null {
    const table = this.getTable(tableId);
    if (!table || table.rows.length === 0) return null;
    const template = table.rows[Math.max(0, Math.min(rowIndex, table.rows.length - 1))]!;
    const cells: DocxTableCell[] = template.cells.map((cell) => {
      const span = Math.max(1, cell.colSpan ?? 1);
      return {
        ...(span > 1 ? { colSpan: span } : {}),
        ...(cell.paddingTwips !== undefined ? { paddingTwips: cell.paddingTwips } : {}),
        paragraphs: [{ kind: 'paragraph' as const, id: this.nextId('p'), runs: [] }],
      };
    });
    const at = Math.max(0, Math.min(table.rows.length, where === 'above' ? rowIndex : rowIndex + 1));
    table.rows.splice(at, 0, { cells });
    return at;
  }

  deleteTableRow(tableId: string, rowIndex: number): boolean {
    const table = this.getTable(tableId);
    if (!table || table.rows.length <= 1 || !table.rows[rowIndex]) return false;
    table.rows.splice(rowIndex, 1);
    return true;
  }

  insertTableColumn(tableId: string, colIndex: number, where: 'left' | 'right'): boolean {
    const table = this.getTable(tableId);
    if (!table || table.rows.length === 0) return false;
    const colCount = table.colWidthsTwips?.length ?? table.rows[0]!.cells.length;
    this.ensureColWidths(table, colCount);
    const at = Math.max(0, Math.min(colCount, where === 'left' ? colIndex : colIndex + 1));
    for (const row of table.rows) {
      const ref = row.cells[Math.max(0, Math.min(colIndex, row.cells.length - 1))];
      const width = ref?.widthTwips;
      row.cells.splice(at, 0, {
        ...(width ? { widthTwips: width } : {}),
        ...(ref?.paddingTwips !== undefined ? { paddingTwips: ref.paddingTwips } : {}),
        paragraphs: [{ kind: 'paragraph', id: this.nextId('p'), runs: [] }],
      });
    }
    const nextCount = colCount + 1;
    const total = this.tableContentWidth(table);
    table.colWidthsTwips = Array.from({ length: nextCount }, () => Math.floor(total / nextCount));
    return true;
  }

  deleteTableColumn(tableId: string, colIndex: number): boolean {
    const table = this.getTable(tableId);
    if (!table || table.rows.length === 0) return false;
    const colCount = table.colWidthsTwips?.length ?? table.rows[0]!.cells.length;
    if (colCount <= 1) return false;
    for (const row of table.rows) {
      if (row.cells.length > 1) row.cells.splice(Math.min(colIndex, row.cells.length - 1), 1);
    }
    const total = this.tableContentWidth(table);
    const nextCount = colCount - 1;
    table.colWidthsTwips = Array.from({ length: nextCount }, () => Math.floor(total / nextCount));
    return true;
  }

  setCellFill(tableId: string, rowIndex: number, cellIndex: number, fill: string | undefined): boolean {
    const table = this.getTable(tableId);
    const cell = table?.rows[rowIndex]?.cells[cellIndex];
    if (!cell) return false;
    if (fill) cell.fill = fill;
    else delete cell.fill;
    return true;
  }

  toggleHeaderRow(tableId: string, rowIndex: number): boolean {
    const table = this.getTable(tableId);
    const row = table?.rows[rowIndex];
    if (!row) return false;
    if (row.header) delete row.header;
    else row.header = true;
    return true;
  }

  /** Merge a cell with its right neighbour (cell span grows; the neighbour's paragraphs are appended). */
  mergeCellsRight(tableId: string, rowIndex: number, cellIndex: number): boolean {
    const table = this.getTable(tableId);
    const row = table?.rows[rowIndex];
    if (!row || cellIndex + 1 >= row.cells.length) return false;
    const left = row.cells[cellIndex]!;
    const right = row.cells[cellIndex + 1]!;
    left.colSpan = (left.colSpan ?? 1) + (right.colSpan ?? 1);
    left.paragraphs = [...left.paragraphs, ...right.paragraphs];
    row.cells.splice(cellIndex + 1, 1);
    return true;
  }

  /* ---------- Images & Crop ---------- */

  insertImage(image: Omit<DocxImageBlock, 'kind' | 'id'>, atIndex?: number): string {
    const id = this.nextId('img');
    const block: DocxImageBlock = { kind: 'image', id, ...image };
    if (atIndex === undefined) this.model.blocks.push(block);
    else this.model.blocks.splice(atIndex, 0, block);
    return id;
  }

  updateImage(blockId: string, patch: Partial<Omit<DocxImageBlock, 'kind' | 'id'>>): boolean {
    const b = this.getBlock(blockId);
    if (!b || b.kind !== 'image') return false;
    Object.assign(b, patch);
    return true;
  }

  /** Non-destructive OOXML `<a:srcRect>` crop (0..1 per edge). Instant, 0-byte media overhead. */
  cropImage(blockId: string, crop: ImageCropRect): boolean {
    const b = this.getBlock(blockId);
    if (!b || b.kind !== 'image') return false;
    b.crop = { ...crop };
    return true;
  }

  /* ---------- Navigation / Outline / Sectioning ---------- */

  getOutline(): DocxOutlineItem[] {
    const items: DocxOutlineItem[] = [];
    let sectionIndex = 0;
    for (let i = 0; i < this.model.blocks.length; i += 1) {
      const b = this.model.blocks[i]!;
      if (b.kind === 'sectionBreak') {
        sectionIndex += 1;
        continue;
      }
      if (b.kind === 'paragraph' && b.style?.heading) {
        items.push({
          id: b.id,
          level: b.style.heading,
          text: paragraphPlainText(b),
          sectionIndex,
          blockIndex: i,
        });
      }
    }
    return items;
  }

  getSections(): DocxSectionSummary[] {
    const summaries: DocxSectionSummary[] = [];
    let start = 0;
    let sectionIndex = 0;
    const pushSection = (spec: DocxSectionSpec, end: number) => {
      const sz = resolvePaperSize(spec);
      summaries.push({
        sectionIndex: sectionIndex++,
        startBlockIndex: start,
        endBlockIndex: end,
        widthTwips: sz.widthTwips,
        heightTwips: sz.heightTwips,
        orientation: spec.orientation ?? (sz.widthTwips > sz.heightTwips ? 'landscape' : 'portrait'),
        margins: spec.margins ?? DEFAULT_DOCX_MARGINS,
        hasHeader: Boolean(spec.headers?.default || spec.headers?.firstPage),
        hasFooter: Boolean(spec.footers?.default || spec.footers?.firstPage),
      });
    };

    for (let i = 0; i < this.model.blocks.length; i += 1) {
      const b = this.model.blocks[i]!;
      if (b.kind === 'sectionBreak') {
        pushSection(b.section, i);
        start = i + 1;
      }
    }
    pushSection(this.model.section, Math.max(start, this.model.blocks.length - 1));
    return summaries;
  }

  /* ---------- True-DOD GPU Graphics + DOM Text Projection ---------- */

  projectSection(sectionIndex = 0, activeBlockId?: string): DocxPageProjection {
    const sections = this.getSections();
    const sec = sections[Math.min(sectionIndex, sections.length - 1)]!;
    const widthPx = twipsToPx(sec.widthTwips);
    const heightPx = twipsToPx(sec.heightTwips);
    const leftMarginPx = twipsToPx(sec.margins.leftTwips);
    const rightMarginPx = twipsToPx(sec.margins.rightTwips);
    const topMarginPx = twipsToPx(sec.margins.topTwips);
    const contentWidthPx = Math.max(40, widthPx - leftMarginPx - rightMarginPx);

    const graphics = new PrimitiveBuffer(64);
    const textRuns: DocxTextRunProjection[] = [];

    // Page sheet background primitive
    graphics.pushRect({
      x: 0,
      y: 0,
      w: widthPx,
      h: heightPx,
      fill: this.model.pageColor ?? '#FFFFFF',
      elementId: `page-${sectionIndex}`,
    });

    let cursorY = topMarginPx;
    let activeRuler: DocxRulerMetrics = {
      pageWidthPx: widthPx,
      leftMarginPx,
      rightMarginPx,
      contentWidthPx,
      leftIndentPx: 0,
      firstLinePx: 0,
      tabStopsPx: [],
    };

    const endIdx = Math.min(sec.endBlockIndex, this.model.blocks.length - 1);
    for (let i = sec.startBlockIndex; i <= endIdx; i += 1) {
      const b = this.model.blocks[i];
      if (!b || b.kind === 'sectionBreak') continue;

      if (b.kind === 'paragraph') {
        const beforePx = ((b.style?.spacing?.beforePt ?? 0) * 96) / 72;
        const afterPx = ((b.style?.spacing?.afterPt ?? 6) * 96) / 72;
        const leftIndPx = twipsToPx(b.style?.ruler?.leftIndentTwips ?? 0);
        const firstLinePx = twipsToPx(b.style?.ruler?.firstLineTwips ?? 0);
        cursorY += beforePx;

        const fontSizePt = b.runs[0]?.style?.fontSizePt ?? (b.style?.heading ? 20 - b.style.heading * 2 : this.model.defaultFontSizePt ?? 11);
        const fontSizePx = (fontSizePt * 96) / 72;
        const lineMult = b.style?.spacing?.lineRule === 'auto' ? (b.style?.spacing?.line ?? 1.15) : 1.15;
        const lineHeightPx = fontSizePx * lineMult;

        if (b.style?.shading) {
          graphics.pushRect({
            x: leftMarginPx + leftIndPx,
            y: cursorY,
            w: contentWidthPx - leftIndPx,
            h: lineHeightPx + 4,
            fill: b.style.shading,
            elementId: b.id,
          });
        }

        textRuns.push({
          blockId: b.id,
          xPx: leftMarginPx + leftIndPx + firstLinePx,
          yPx: cursorY,
          maxWidthPx: Math.max(20, contentWidthPx - leftIndPx),
          text: paragraphPlainText(b),
          fontFamily: b.runs[0]?.style?.fontFamily ?? this.model.defaultFont ?? 'Calibri',
          fontSizePx,
          color: b.runs[0]?.style?.color ?? '#0F172A',
          bold: Boolean(b.runs[0]?.style?.bold || b.style?.heading),
          italic: Boolean(b.runs[0]?.style?.italic),
          align: b.style?.align ?? 'left',
        });

        if (b.id === activeBlockId) {
          activeRuler = {
            pageWidthPx: widthPx,
            leftMarginPx,
            rightMarginPx,
            contentWidthPx,
            leftIndentPx: leftIndPx,
            firstLinePx,
            tabStopsPx: (b.style?.ruler?.tabs ?? []).map((t) => ({
              xPx: leftMarginPx + twipsToPx(t.positionTwips),
              align: t.align,
            })),
          };
        }

        cursorY += lineHeightPx + afterPx;
      } else if (b.kind === 'image') {
        const wPx = b.widthIn * 96;
        const hPx = b.heightIn * 96;
        const xPx = b.placement === 'anchor' ? leftMarginPx + (b.xIn ?? 0) * 96 : leftMarginPx;
        const yPx = b.placement === 'anchor' ? topMarginPx + (b.yIn ?? 0) * 96 : cursorY;
        graphics.pushImage({
          x: xPx,
          y: yPx,
          w: wPx,
          h: hPx,
          texLayer: 0,
          u0: b.crop?.left ?? 0,
          v0: b.crop?.top ?? 0,
          u1: 1 - (b.crop?.right ?? 0),
          v1: 1 - (b.crop?.bottom ?? 0),
          rotationRad: ((b.rotationDeg ?? 0) * Math.PI) / 180,
          stroke: b.borderColor,
          strokeWidth: b.borderWidthPt,
          elementId: b.id,
        });
        if (b.placement !== 'anchor') cursorY += hPx + 8;
      } else if (b.kind === 'table') {
        const rowH = 26;
        const colCount = Math.max(1, b.rows[0]?.cells.length ?? 1);
        const colW = contentWidthPx / colCount;
        for (let r = 0; r < b.rows.length; r += 1) {
          const row = b.rows[r]!;
          for (let c = 0; c < row.cells.length; c += 1) {
            const cell = row.cells[c]!;
            const cx = leftMarginPx + c * colW;
            const cy = cursorY + r * rowH;
            graphics.pushRect({
              x: cx,
              y: cy,
              w: colW * (cell.colSpan ?? 1),
              h: rowH,
              fill: cell.fill ?? 'transparent',
              stroke: b.borderColor ?? '#CBD5E1',
              strokeWidth: b.borderSizePt ?? 1,
              elementId: `${b.id}-r${r}-c${c}`,
            });
          }
        }
        cursorY += b.rows.length * rowH + 10;
      }
    }

    return {
      sectionIndex: sec.sectionIndex,
      widthPx,
      heightPx,
      graphics,
      textRuns,
      ruler: activeRuler,
    };
  }

  /** Word-aligned integer-twip pagination with incremental block-layout caching. */
  paginate(options: PaginateOptions = {}): DocxDocumentLayout {
    return layoutDocument(this.model, {
      ...options,
      cache: options.cache ?? this.layoutCache,
    });
  }

  /** Surgically save to Word-compatible `.docx` bytes (untouched media copied verbatim). */
  async save(): Promise<Uint8Array> {
    return serializeDocx(this.model, this.pkg);
  }
}
