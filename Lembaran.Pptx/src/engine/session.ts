/**
 * Headless PPTX Engine Session:
 *  - Owns canonical `PptxDeckModel` + lazy `OpcPackage` for surgical binary mutation.
 *  - Exposes Slide, Design/Theme, Shape, Layer (z-order, visibility, lock, `<p:grpSp>` grouping),
 *    Image crop, and Basic Excel features (formula tables + native Excel-backed charts).
 *  - Emits True-DOD `@lembaran/graphics` `PrimitiveBuffer` (`Float32Array`) + DOM text projections.
 */

import { PrimKind, PrimitiveBuffer } from '@lembaran/graphics';
import type { ImageCropRect, OpcPackage } from '@lembaran/ooxml';
import { evaluateSheet, formatSheetValue } from './excel';
import {
  DEFAULT_PPTX_THEME,
  PPTX_ENGINE_DEFAULT_H_IN,
  PPTX_ENGINE_DEFAULT_W_IN,
  type PptxChartNode,
  type PptxDataTableNode,
  type PptxDeckModel,
  type PptxDesignTheme,
  type PptxFillGradient,
  type PptxGroupNode,
  type PptxNode,
} from './model';
import { parsePptx } from './parse';
import { serializePptx } from './serialize';

export interface PptxTextProjection {
  elementId: string;
  xPx: number;
  yPx: number;
  wPx: number;
  hPx: number;
  text: string;
  fontFamily: string;
  fontSizePx: number;
  color: string;
  bold: boolean;
  align: string;
}

export interface PptxSlideProjection {
  slideId: string;
  widthPx: number;
  heightPx: number;
  graphics: PrimitiveBuffer;
  textRuns: PptxTextProjection[];
}

export class PptxEngineSession {
  readonly deck: PptxDeckModel;
  private readonly pkg?: OpcPackage;
  private idSeq = 1;

  private constructor(deck: PptxDeckModel, pkg?: OpcPackage) {
    this.deck = deck;
    this.pkg = pkg;
  }

  static create(title = 'Untitled Presentation'): PptxEngineSession {
    return new PptxEngineSession({
      title,
      widthIn: PPTX_ENGINE_DEFAULT_W_IN,
      heightIn: PPTX_ENGINE_DEFAULT_H_IN,
      theme: { ...DEFAULT_PPTX_THEME, colors: { ...DEFAULT_PPTX_THEME.colors } },
      slides: [],
    });
  }

  static async open(bytes: Uint8Array): Promise<PptxEngineSession> {
    const { deck, pkg } = await parsePptx(bytes);
    return new PptxEngineSession(deck, pkg);
  }

  private nextId(prefix: string): string {
    return `${prefix}-${this.idSeq++}`;
  }

  /* ---------- Slide & Design Operations ---------- */

  setTheme(patch: Partial<PptxDesignTheme>): void {
    this.deck.theme = {
      ...this.deck.theme,
      ...patch,
      colors: { ...this.deck.theme.colors, ...(patch.colors ?? {}) },
    };
  }

  addSlide(options?: { background?: string; backgroundGradient?: PptxFillGradient; notes?: string }): string {
    const id = this.nextId('slide');
    this.deck.slides.push({
      id,
      background: options?.background ?? this.deck.theme.colors.lt1,
      backgroundGradient: options?.backgroundGradient,
      elements: [],
      notes: options?.notes,
    });
    return id;
  }

  deleteSlide(slideIndex: number): boolean {
    if (slideIndex < 0 || slideIndex >= this.deck.slides.length) return false;
    this.deck.slides.splice(slideIndex, 1);
    return true;
  }

  reorderSlide(fromIndex: number, toIndex: number): boolean {
    if (
      fromIndex < 0 ||
      fromIndex >= this.deck.slides.length ||
      toIndex < 0 ||
      toIndex >= this.deck.slides.length
    ) {
      return false;
    }
    const [moved] = this.deck.slides.splice(fromIndex, 1);
    this.deck.slides.splice(toIndex, 0, moved!);
    return true;
  }

  setSlideHidden(slideIndex: number, hidden: boolean): boolean {
    const s = this.deck.slides[slideIndex];
    if (!s) return false;
    s.hidden = hidden || undefined;
    return true;
  }

  /* ---------- Shape / Image / Layer Operations ---------- */

  addElement(slideIndex: number, node: PptxNode): string {
    const s = this.deck.slides[slideIndex];
    if (!s) throw new Error(`Slide ${slideIndex} out of bounds`);
    s.elements.push(node);
    return node.id;
  }

  cropImage(slideIndex: number, elementId: string, crop: ImageCropRect): boolean {
    const el = this.deck.slides[slideIndex]?.elements.find((e) => e.id === elementId);
    if (!el || el.type !== 'image') return false;
    el.crop = { ...crop };
    return true;
  }

  /** Layer z-order: bring element to top of the slide stack. */
  bringToFront(slideIndex: number, elementId: string): boolean {
    const els = this.deck.slides[slideIndex]?.elements;
    if (!els) return false;
    const idx = els.findIndex((e) => e.id === elementId);
    if (idx < 0 || idx === els.length - 1) return false;
    const [el] = els.splice(idx, 1);
    els.push(el!);
    return true;
  }

  /** Layer z-order: send element to bottom of the slide stack. */
  sendToBack(slideIndex: number, elementId: string): boolean {
    const els = this.deck.slides[slideIndex]?.elements;
    if (!els) return false;
    const idx = els.findIndex((e) => e.id === elementId);
    if (idx <= 0) return false;
    const [el] = els.splice(idx, 1);
    els.unshift(el!);
    return true;
  }

  setLayerFlags(slideIndex: number, elementId: string, flags: { visible?: boolean; locked?: boolean }): boolean {
    const el = this.deck.slides[slideIndex]?.elements.find((e) => e.id === elementId);
    if (!el) return false;
    if (flags.visible !== undefined) el.visible = flags.visible;
    if (flags.locked !== undefined) el.locked = flags.locked;
    return true;
  }

  /** Group multiple elements into a native `<p:grpSp>` layer group. */
  groupElements(slideIndex: number, elementIds: readonly string[], groupName = 'Group'): string | null {
    const els = this.deck.slides[slideIndex]?.elements;
    if (!els || elementIds.length < 2) return null;
    const idSet = new Set(elementIds);
    const picked = els.filter((e) => idSet.has(e.id));
    if (picked.length < 2) return null;

    const minX = Math.min(...picked.map((p) => p.x));
    const minY = Math.min(...picked.map((p) => p.y));
    const maxX = Math.max(...picked.map((p) => p.x + p.w));
    const maxY = Math.max(...picked.map((p) => p.y + p.h));

    const groupId = this.nextId('grp');
    const group: PptxGroupNode = {
      type: 'group',
      id: groupId,
      name: groupName,
      x: minX,
      y: minY,
      w: Math.max(0.1, maxX - minX),
      h: Math.max(0.1, maxY - minY),
      visible: true,
      children: picked,
    };

    const firstIdx = els.findIndex((e) => idSet.has(e.id));
    const remaining = els.filter((e) => !idSet.has(e.id));
    remaining.splice(firstIdx, 0, group);
    this.deck.slides[slideIndex]!.elements = remaining;
    return groupId;
  }

  /* ---------- Basic Excel Features (Tables + Native Charts) ---------- */

  addDataTable(slideIndex: number, table: Omit<PptxDataTableNode, 'type'>): string {
    evaluateSheet(table.rows);
    return this.addElement(slideIndex, { type: 'table', ...table });
  }

  updateTableCell(slideIndex: number, tableId: string, row: number, col: number, raw: string | number): boolean {
    const el = this.deck.slides[slideIndex]?.elements.find((e) => e.id === tableId);
    if (!el || el.type !== 'table') return false;
    const cell = el.rows[row]?.[col];
    if (!cell) return false;
    cell.raw = raw;
    evaluateSheet(el.rows);
    return true;
  }

  addChart(slideIndex: number, chart: Omit<PptxChartNode, 'type'>): string {
    return this.addElement(slideIndex, { type: 'chart', ...chart });
  }

  /* ---------- True-DOD GPU Graphics + DOM Text Projection ---------- */

  projectSlide(slideIndex: number, dpi = 96): PptxSlideProjection {
    const slide = this.deck.slides[slideIndex];
    if (!slide) throw new Error(`Slide ${slideIndex} out of bounds`);
    const widthPx = this.deck.widthIn * dpi;
    const heightPx = this.deck.heightIn * dpi;
    const graphics = new PrimitiveBuffer(64);
    const textRuns: PptxTextProjection[] = [];

    graphics.pushRect({
      x: 0,
      y: 0,
      w: widthPx,
      h: heightPx,
      fill: slide.backgroundGradient ? slide.backgroundGradient.from : (slide.background ?? '#FFFFFF'),
      fill2: slide.backgroundGradient?.to,
      gradientAngleDeg: slide.backgroundGradient?.angleDeg,
      elementId: `${slide.id}-bg`,
    });

    const emitNode = (node: PptxNode) => {
      if (node.visible === false) return;
      const x = node.x * dpi;
      const y = node.y * dpi;
      const w = node.w * dpi;
      const h = node.h * dpi;

      if (node.type === 'shape') {
        const kind =
          node.shape === 'ellipse'
            ? PrimKind.Ellipse
            : node.shape === 'triangle'
              ? PrimKind.Triangle
              : node.shape === 'diamond'
                ? PrimKind.Diamond
                : node.shape === 'roundRect'
                  ? PrimKind.RoundRect
                  : PrimKind.Rect;
        graphics.push(kind, {
          x,
          y,
          w,
          h,
          cornerRadius: node.cornerRadiusPx ?? (node.shape === 'roundRect' ? 12 : 0),
          rotationRad: ((node.rotationDeg ?? 0) * Math.PI) / 180,
          fill: node.gradient ? node.gradient.from : node.fill,
          fill2: node.gradient?.to,
          gradientAngleDeg: node.gradient?.angleDeg,
          stroke: node.stroke,
          strokeWidth: node.strokeWidthPt,
          shadow: node.shadow,
          opacity: node.opacity,
          flipH: node.flipH,
          flipV: node.flipV,
          elementId: node.id,
        });
        for (const p of node.paragraphs ?? []) {
          textRuns.push({
            elementId: node.id,
            xPx: x + 8,
            yPx: y + 8,
            wPx: Math.max(10, w - 16),
            hPx: Math.max(10, h - 16),
            text: p.text,
            fontFamily: p.fontFamily ?? this.deck.theme.minorFont,
            fontSizePx: ((p.fontSizePt ?? 16) * dpi) / 72,
            color: p.color ?? this.deck.theme.colors.dk1,
            bold: Boolean(p.bold),
            align: p.align ?? 'left',
          });
        }
      } else if (node.type === 'image') {
        graphics.pushImage({
          x,
          y,
          w,
          h,
          texLayer: 0,
          u0: node.crop?.left ?? 0,
          v0: node.crop?.top ?? 0,
          u1: 1 - (node.crop?.right ?? 0),
          v1: 1 - (node.crop?.bottom ?? 0),
          rotationRad: ((node.rotationDeg ?? 0) * Math.PI) / 180,
          elementId: node.id,
        });
      } else if (node.type === 'table') {
        evaluateSheet(node.rows);
        const rCount = Math.max(1, node.rows.length);
        const cCount = Math.max(1, node.rows[0]?.length ?? 1);
        const cellW = w / cCount;
        const cellH = h / rCount;
        for (let r = 0; r < node.rows.length; r += 1) {
          for (let c = 0; c < node.rows[r]!.length; c += 1) {
            const cell = node.rows[r]![c]!;
            graphics.pushRect({
              x: x + c * cellW,
              y: y + r * cellH,
              w: cellW * (cell.colSpan ?? 1),
              h: cellH,
              fill: cell.fill ?? (r === 0 ? node.headerBg : '#FFFFFF'),
              stroke: node.borderColor ?? '#CBD5E1',
              strokeWidth: 1,
              elementId: `${node.id}-r${r}-c${c}`,
            });
            textRuns.push({
              elementId: `${node.id}-r${r}-c${c}`,
              xPx: x + c * cellW + 4,
              yPx: y + r * cellH + 4,
              wPx: cellW - 8,
              hPx: cellH - 8,
              text: formatSheetValue(cell.computed ?? cell.raw, cell.format),
              fontFamily: this.deck.theme.minorFont,
              fontSizePx: ((node.fontSizePt ?? 12) * dpi) / 72,
              color: cell.color ?? (r === 0 ? (node.headerColor ?? '#FFFFFF') : '#0F172A'),
              bold: Boolean(cell.bold || r === 0),
              align: 'left',
            });
          }
        }
      } else if (node.type === 'chart') {
        graphics.pushRect({ x, y, w, h, fill: '#F8FAFC', stroke: '#CBD5E1', strokeWidth: 1, elementId: node.id });
        const vals = node.series[0]?.values.map((v) => Number(v) || 0) ?? [];
        const maxVal = Math.max(1, ...vals);
        const barW = vals.length > 0 ? (w - 32) / vals.length - 8 : 0;
        for (let i = 0; i < vals.length; i += 1) {
          const bh = ((vals[i]! / maxVal) * (h - 48));
          graphics.pushRect({
            x: x + 16 + i * (barW + 8),
            y: y + h - 24 - bh,
            w: Math.max(4, barW),
            h: Math.max(2, bh),
            fill: node.series[0]?.color ?? this.deck.theme.colors.accent1,
            elementId: `${node.id}-bar-${i}`,
          });
        }
      } else if (node.type === 'group') {
        for (const child of node.children) emitNode(child);
      }
    };

    for (const el of slide.elements) emitNode(el);
    return { slideId: slide.id, widthPx, heightPx, graphics, textRuns };
  }

  /** Surgically save to PowerPoint-compatible `.pptx` bytes (untouched media copied verbatim). */
  async save(): Promise<Uint8Array> {
    return serializePptx(this.deck, this.pkg);
  }
}
