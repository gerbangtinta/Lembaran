/**
 * Canonical PowerPoint-compatible OOXML `.pptx` Document Model (headless, zero UI).
 *
 * Covers Slide, Design/Theme, Shape, Layer (z-order, visibility, lock, `<p:grpSp>` groups),
 * Images with `<a:srcRect>` crop, and Basic Excel features (formula-capable data tables and
 * native `<c:chart>` charts backed by embedded `.xlsx` worksheets).
 */

import type { ImageCropRect } from '@lembaran/ooxml';

export const PPTX_ENGINE_DEFAULT_W_IN = 13.333;
export const PPTX_ENGINE_DEFAULT_H_IN = 7.5;

export type PptxEngineAlign = 'left' | 'center' | 'right';
export type PptxPresetShape =
  | 'rect'
  | 'roundRect'
  | 'ellipse'
  | 'triangle'
  | 'diamond'
  | 'chevron'
  | 'rightArrow'
  | 'leftArrow'
  | 'star5'
  | 'callout'
  | 'line';

export interface PptxThemeColors {
  dk1: string;
  lt1: string;
  dk2: string;
  lt2: string;
  accent1: string;
  accent2: string;
  accent3: string;
  accent4: string;
  accent5: string;
  accent6: string;
}

export interface PptxDesignTheme {
  name: string;
  majorFont: string;
  minorFont: string;
  colors: PptxThemeColors;
}

export const DEFAULT_PPTX_THEME: PptxDesignTheme = {
  name: 'Lembaran Default',
  majorFont: 'Calibri',
  minorFont: 'Calibri',
  colors: {
    dk1: '#0F172A',
    lt1: '#FFFFFF',
    dk2: '#1E293B',
    lt2: '#F8FAFC',
    accent1: '#1E3A8A',
    accent2: '#0D9488',
    accent3: '#D97706',
    accent4: '#DC2626',
    accent5: '#7C3AED',
    accent6: '#2563EB',
  },
};

export interface PptxFillGradient {
  from: string;
  to: string;
  angleDeg?: number;
}

export interface PptxRichParagraph {
  text: string;
  fontSizePt?: number;
  fontFamily?: string;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  align?: PptxEngineAlign;
  bullet?: boolean;
  spaceAfterPt?: number;
}

export interface PptxNodeBase {
  id: string;
  name: string;
  /** Position & size in inches on the slide. */
  x: number;
  y: number;
  w: number;
  h: number;
  rotationDeg?: number;
  flipH?: boolean;
  flipV?: boolean;
  visible?: boolean;
  locked?: boolean;
}

export interface PptxShapeNode extends PptxNodeBase {
  type: 'shape';
  shape: PptxPresetShape;
  fill?: string;
  gradient?: PptxFillGradient;
  stroke?: string;
  strokeWidthPt?: number;
  strokeDash?: 'solid' | 'dash' | 'dot';
  shadow?: boolean;
  opacity?: number;
  cornerRadiusPx?: number;
  paragraphs?: PptxRichParagraph[];
}

export interface PptxImageNode extends PptxNodeBase {
  type: 'image';
  /** Existing OPC media path (`ppt/media/image1.png`) for zero-copy binary preservation. */
  mediaPath?: string;
  dataUrl?: string;
  alt?: string;
  crop?: ImageCropRect;
  stroke?: string;
  strokeWidthPt?: number;
}

export type SheetCellFormat = 'general' | 'number' | 'currency' | 'percent';

export interface PptxSheetCell {
  /** Raw literal or formula string starting with `=` (e.g. `=SUM(B2:B4)`). */
  raw: string | number;
  /** Cached evaluated result (auto-computed by `evaluateSheet`). */
  computed?: string | number;
  format?: SheetCellFormat;
  fill?: string;
  color?: string;
  bold?: boolean;
  colSpan?: number;
}

export interface PptxDataTableNode extends PptxNodeBase {
  type: 'table';
  rows: PptxSheetCell[][];
  headerBg?: string;
  headerColor?: string;
  borderColor?: string;
  fontSizePt?: number;
}

export type PptxChartKind = 'bar' | 'column' | 'line' | 'pie' | 'area';

export interface PptxChartSeries {
  name: string;
  /** Raw numbers or formula strings evaluated against the chart's embedded sheet. */
  values: Array<number | string>;
  color?: string;
}

export interface PptxChartNode extends PptxNodeBase {
  type: 'chart';
  chartKind: PptxChartKind;
  title?: string;
  categories: string[];
  series: PptxChartSeries[];
  /** Embedded `.xlsx` path when round-tripped from an existing deck. */
  embeddedWorkbookPath?: string;
}

export interface PptxGroupNode extends PptxNodeBase {
  type: 'group';
  children: PptxNode[];
}

export type PptxNode =
  | PptxShapeNode
  | PptxImageNode
  | PptxDataTableNode
  | PptxChartNode
  | PptxGroupNode;

export interface PptxSlideModel {
  id: string;
  name?: string;
  hidden?: boolean;
  background?: string;
  backgroundGradient?: PptxFillGradient;
  /** Ordered back-to-front (index 0 = bottom layer, last = top layer). */
  elements: PptxNode[];
  notes?: string;
}

export interface PptxDeckModel {
  title: string;
  author?: string;
  widthIn: number;
  heightIn: number;
  theme: PptxDesignTheme;
  slides: PptxSlideModel[];
}
