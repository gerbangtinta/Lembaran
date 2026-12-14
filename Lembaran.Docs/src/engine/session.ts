/**
 * Headless DOCX Engine Session:
 *  - Owns canonical `DocxModel` + lazy `OpcPackage` for direct binary mutations.
 *  - Exposes formatting, ruler, paper size, margins, header/footer, table, sectioning,
 *    navigation outline, and non-destructive/destructive image crop operations.
 *  - Emits True-DOD `@lembaran/graphics` `PrimitiveBuffer` for GPU graphics + coordinate-locked
 *    DOM text projections (neither is ever exported; `save()` always patches canonical OOXML).
 */

import { PrimitiveBuffer } from '@lembaran/graphics';
import { OpcPackage, twipsToPx, type ImageCropRect } from '@lembaran/ooxml';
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

  private nextId(prefix: string): string {
    return `${prefix}-${this.idSeq++}`;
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

  updateParagraphStyle(blockId: string, patch: Partial<DocxParagraphStyle>): boolean {
    const b = this.model.blocks.find((x) => x.id === blockId);
    if (!b || b.kind !== 'paragraph') return false;
    b.style = { ...(b.style ?? {}), ...patch };
    return true;
  }

  updateRunStyle(blockId: string, runIndex: number, patch: Partial<DocxRunStyle>): boolean {
    const b = this.model.blocks.find((x) => x.id === blockId);
    if (!b || b.kind !== 'paragraph') return false;
    const run = b.runs[runIndex];
    if (!run) return false;
    run.style = { ...(run.style ?? {}), ...patch };
    return true;
  }

  /* ---------- Tables ---------- */

  insertTable(table: Omit<DocxTableBlock, 'kind' | 'id'>, atIndex?: number): string {
    const id = this.nextId('tbl');
    const block: DocxTableBlock = { kind: 'table', id, ...table };
    if (atIndex === undefined) this.model.blocks.push(block);
    else this.model.blocks.splice(atIndex, 0, block);
    return id;
  }

  /* ---------- Images & Crop ---------- */

  insertImage(image: Omit<DocxImageBlock, 'kind' | 'id'>, atIndex?: number): string {
    const id = this.nextId('img');
    const block: DocxImageBlock = { kind: 'image', id, ...image };
    if (atIndex === undefined) this.model.blocks.push(block);
    else this.model.blocks.splice(atIndex, 0, block);
    return id;
  }

  /** Non-destructive OOXML `<a:srcRect>` crop (0..1 per edge). Instant, 0-byte media overhead. */
  cropImage(blockId: string, crop: ImageCropRect): boolean {
    const b = this.model.blocks.find((x) => x.id === blockId);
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
