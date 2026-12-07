/**
 * Native Editable OOXML PowerPoint (.pptx) Document Model owned by `@lembaran/pptx`.
 *
 * Every element compiles to real native PowerPoint XML (`<p:sp>`, `<a:tbl>`, `<p:pic>`, `<p:notes>`) —
 * never flattened slide images — so every headline, bullet, shape, table cell, bar, and note stays
 * 100% editable in PowerPoint, LibreOffice Impress, Google Slides, and Keynote.
 */

export const PPTX_DEFAULT_WIDTH_IN = 13.333;
export const PPTX_DEFAULT_HEIGHT_IN = 7.5;
export const PPTX_MAX_SLIDES = 40;
export const PPTX_MAX_ELEMENTS_PER_SLIDE = 80;

export type PptxAlign = 'left' | 'center' | 'right';
export type PptxShapeKind = 'rect' | 'roundRect' | 'ellipse' | 'chevron' | 'rightArrow' | 'triangle' | 'line';

export interface PptxGradient {
  from: string;
  to: string;
  /** Degrees (0 = left-to-right, 90 = top-to-bottom, 135 = diagonal). */
  angle?: number;
}

export interface PptxParagraph {
  text: string;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  color?: string;
  align?: PptxAlign;
  bullet?: boolean;
  spaceAfter?: number;
  fontFamily?: string;
  letterSpacing?: number;
}

export interface PptxElementBase {
  /** Position and dimensions in inches on a 13.333 x 7.5 widescreen slide. */
  x: number;
  y: number;
  w: number;
  h: number;
  name?: string;
}

export interface PptxShapeElement extends PptxElementBase {
  type: 'shape';
  shape: PptxShapeKind;
  fill?: string;
  gradient?: PptxGradient;
  stroke?: string;
  strokeWidth?: number;
  shadow?: boolean;
  /** Optional text centered/padded inside the shape. */
  text?: string;
  textColor?: string;
  fontSize?: number;
  bold?: boolean;
  align?: PptxAlign;
}

export interface PptxTextElement extends PptxElementBase {
  type: 'text';
  paragraphs: PptxParagraph[];
  fill?: string;
  stroke?: string;
  valign?: 'top' | 'middle' | 'bottom';
  margin?: number;
}

export interface PptxTableElement extends PptxElementBase {
  type: 'table';
  headers: string[];
  rows: string[][];
  headerBg?: string;
  headerColor?: string;
  stripeBg?: string;
  rowBg?: string;
  textColor?: string;
  borderColor?: string;
  fontSize?: number;
}

export interface PptxChartDatum {
  label: string;
  value: number;
  color?: string;
}

export interface PptxChartElement extends PptxElementBase {
  type: 'chart';
  chartType: 'bar' | 'hbar';
  title?: string;
  unit?: string;
  data: PptxChartDatum[];
  accentColor?: string;
  textColor?: string;
  mutedColor?: string;
  surfaceBg?: string;
  borderColor?: string;
}

export interface PptxImageElement extends PptxElementBase {
  type: 'image';
  /** Base64 data URL (`data:image/png;base64,...` or `data:image/jpeg;base64,...`). */
  dataUrl: string;
  alt?: string;
}

export type PptxElement =
  | PptxShapeElement
  | PptxTextElement
  | PptxTableElement
  | PptxChartElement
  | PptxImageElement;

export interface PptxSlide {
  background: string;
  backgroundGradient?: PptxGradient;
  elements: PptxElement[];
  /** Presenter speaker notes written to `ppt/notesSlides/notesSlideN.xml`. */
  notes?: string;
}

export interface PptxDeck {
  title: string;
  author?: string;
  subject?: string;
  fontFamily?: string;
  widthIn?: number;
  heightIn?: number;
  slides: PptxSlide[];
}
