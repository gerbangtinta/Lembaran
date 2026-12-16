/**
 * Canonical Word-compatible OOXML `.docx` Document Model (headless, zero UI).
 *
 * All measurements are stored in canonical OOXML units (twips, points, inches, normalized crop 0..1)
 * so graphics (DOD GPU) and text (DOM) are pure projections and export to MS Word is never broken.
 */

import type { ImageCropRect } from '@lembaran/ooxml';
import {
  DOCX_MARGIN_PRESETS,
  DOCX_PAPER_SIZES,
  type DocxColumns,
  type DocxMargins,
  type DocxPageBorders,
  type DocxPaperPreset,
  type PaperDimensionsTwips,
} from './paper';

export {
  DOCX_MARGIN_PRESETS,
  DOCX_PAPER_SIZES,
  type DocxColumns,
  type DocxMargins,
  type DocxPageBorders,
  type DocxPaperPreset,
  type PaperDimensionsTwips,
};

export const DEFAULT_DOCX_MARGINS: DocxMargins = { ...DOCX_MARGIN_PRESETS.normal };

export type DocxAlign = 'left' | 'center' | 'right' | 'justify';
export type DocxTabAlign = 'left' | 'center' | 'right' | 'decimal';
export type DocxTabLeader = 'none' | 'dot' | 'hyphen' | 'underscore';

export interface DocxTabStop {
  positionTwips: number;
  align: DocxTabAlign;
  leader?: DocxTabLeader;
}

export interface DocxRuler {
  leftIndentTwips?: number;
  rightIndentTwips?: number;
  firstLineTwips?: number;
  hangingTwips?: number;
  tabs?: DocxTabStop[];
}

export interface DocxSpacing {
  beforePt?: number;
  afterPt?: number;
  /** Line spacing multiplier when lineRule === 'auto' (e.g. 1.15, 1.5, 2.0), or points for 'exact'/'atLeast'. */
  line?: number;
  lineRule?: 'auto' | 'exact' | 'atLeast';
}

export interface DocxRunStyle {
  fontFamily?: string;
  fontSizePt?: number;
  color?: string;
  /** Word named highlight (`yellow`, `green`, `cyan`, `magenta`, `blue`, `red`, `lightGray`, etc.). */
  highlight?: string;
  /** Hex background shading behind the run. */
  shading?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  subscript?: boolean;
  superscript?: boolean;
  letterSpacingPt?: number;
}

export type DocxAnchorRelativeFromH = 'margin' | 'page' | 'column';
export type DocxAnchorRelativeFromV = 'margin' | 'page' | 'paragraph';
export type DocxImageWrap = 'square' | 'tight' | 'through' | 'topAndBottom' | 'behind';

export interface DocxImageBase {
  /** Existing OPC media path (e.g. `word/media/image1.png`) for zero-copy preservation. */
  mediaPath?: string;
  /** Data URL for newly inserted or destructively cropped images. */
  dataUrl?: string;
  widthIn: number;
  heightIn: number;
  alt?: string;
  placement?: 'inline' | 'anchor';
  xIn?: number;
  yIn?: number;
  relativeFromH?: DocxAnchorRelativeFromH;
  relativeFromV?: DocxAnchorRelativeFromV;
  wrap?: DocxImageWrap;
  rotationDeg?: number;
  /** Non-destructive OOXML `<a:srcRect>` crop (0..1 per edge). */
  crop?: ImageCropRect;
  borderColor?: string;
  borderWidthPt?: number;
}

export interface DocxInlineImage extends DocxImageBase {
  /** Stable identity for an inline picture inside a paragraph (bridge/UI). */
  id?: string;
}

export interface DocxRun {
  text: string;
  style?: DocxRunStyle;
  /** Dynamic Word field (e.g. page number in headers/footers). */
  field?: 'PAGE' | 'NUMPAGES';
  /** An inline picture occupying this run's position in the paragraph flow. */
  image?: DocxInlineImage;
}

export type DocxHeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

/**
 * Effective properties inherited from `word/styles.xml` (docDefaults + the paragraph's style chain).
 * The parser resolves the chain once and attaches the result here; layout consults it, the serializer
 * never writes it, so saving never turns style formatting into direct formatting.
 */
export interface DocxStyleDefaults {
  run?: DocxRunStyle;
  paragraph?: Pick<DocxParagraphStyle, 'align' | 'spacing' | 'ruler' | 'keepNext' | 'keepLines'>;
}

export interface DocxParagraphStyle {
  heading?: DocxHeadingLevel;
  styleId?: 'Normal' | 'Title' | 'Subtitle' | 'Heading1' | 'Heading2' | 'Heading3' | 'Heading4' | 'Heading5' | 'Heading6';
  align?: DocxAlign;
  spacing?: DocxSpacing;
  ruler?: DocxRuler;
  list?: { kind: 'bullet' | 'numbered'; level: number };
  shading?: string;
  pageBreakBefore?: boolean;
  /** Explicit `<w:br w:type="page"/>` trailing the paragraph. */
  pageBreakAfter?: boolean;
  keepNext?: boolean;
  keepLines?: boolean;
  /** Word default is true unless explicitly disabled (`w:widowControl w:val="0"`). */
  widowControl?: boolean;
  /** Set when parsing a Word-saved `.docx` containing `<w:lastRenderedPageBreak/>`. */
  hadWordPageBreak?: boolean;
  /** Resolved style-chain defaults (read-only during layout; never serialized). */
  inherited?: DocxStyleDefaults;
}

export interface DocxParagraphBlock {
  kind: 'paragraph';
  id: string;
  runs: DocxRun[];
  style?: DocxParagraphStyle;
}

export interface DocxImageBlock extends DocxImageBase {
  kind: 'image';
  id: string;
}

export interface DocxTableCell {
  paragraphs: DocxParagraphBlock[];
  fill?: string;
  colSpan?: number;
  vMerge?: 'restart' | 'continue';
  widthTwips?: number;
  paddingTwips?: number;
  borderColor?: string;
}

export interface DocxTableRow {
  cells: DocxTableCell[];
  header?: boolean;
  heightTwips?: number;
}

export interface DocxTableBlock {
  kind: 'table';
  id: string;
  colWidthsTwips?: number[];
  rows: DocxTableRow[];
  borderColor?: string;
  borderSizePt?: number;
  /** Default horizontal cell margin from `<w:tblCellMar>` (twips per side). */
  cellPaddingTwips?: number;
}

export interface DocxHeaderFooter {
  default?: DocxParagraphBlock[];
  firstPage?: DocxParagraphBlock[];
  evenPage?: DocxParagraphBlock[];
}

export interface DocxSectionSpec {
  paper: DocxPaperPreset | PaperDimensionsTwips;
  orientation?: 'portrait' | 'landscape';
  margins?: DocxMargins;
  columns?: DocxColumns;
  pageBorders?: DocxPageBorders;
  breakType?: 'nextPage' | 'continuous' | 'evenPage' | 'oddPage';
  differentFirstPage?: boolean;
  headers?: DocxHeaderFooter;
  footers?: DocxHeaderFooter;
}

export interface DocxSectionBreakBlock {
  kind: 'sectionBreak';
  id: string;
  section: DocxSectionSpec;
}

export type DocxBlock =
  | DocxParagraphBlock
  | DocxImageBlock
  | DocxTableBlock
  | DocxSectionBreakBlock;

export interface DocxModel {
  title?: string;
  author?: string;
  defaultFont?: string;
  defaultFontSizePt?: number;
  /** Optional hex page background color (`<w:background>`). */
  pageColor?: string;
  /** Final (or only) section properties. */
  section: DocxSectionSpec;
  blocks: DocxBlock[];
}

export interface DocxOutlineItem {
  id: string;
  level: DocxHeadingLevel;
  text: string;
  sectionIndex: number;
  blockIndex: number;
}

export interface DocxSectionSummary {
  sectionIndex: number;
  startBlockIndex: number;
  endBlockIndex: number;
  widthTwips: number;
  heightTwips: number;
  orientation: 'portrait' | 'landscape';
  margins: DocxMargins;
  hasHeader: boolean;
  hasFooter: boolean;
}

export function resolvePaperSize(section: DocxSectionSpec): { widthTwips: number; heightTwips: number } {
  const base =
    typeof section.paper === 'string'
      ? DOCX_PAPER_SIZES[section.paper]
      : section.paper;
  if (section.orientation === 'landscape') {
    return {
      widthTwips: Math.max(base.widthTwips, base.heightTwips),
      heightTwips: Math.min(base.widthTwips, base.heightTwips),
    };
  }
  return {
    widthTwips: Math.min(base.widthTwips, base.heightTwips),
    heightTwips: Math.max(base.widthTwips, base.heightTwips),
  };
}

export function paragraphPlainText(p: DocxParagraphBlock): string {
  return p.runs.map((r) => r.text).join('');
}

/** The run style a paragraph's first text inherits from the document style chain. */
export function inheritedRunStyle(p: DocxParagraphBlock): DocxRunStyle {
  return p.style?.inherited?.run ?? {};
}

/** Effective paragraph properties: explicit paragraph formatting over the resolved style chain. */
export function effectiveParagraph(p: DocxParagraphBlock): {
  align: DocxAlign;
  spacing?: DocxSpacing;
  ruler?: DocxRuler;
  keepNext: boolean;
  keepLines: boolean;
} {
  const base = p.style?.inherited?.paragraph;
  const explicit = p.style;
  const spacing =
    base?.spacing || explicit?.spacing
      ? {
          ...(base?.spacing ?? {}),
          ...(explicit?.spacing ?? {}),
        }
      : undefined;
  const ruler =
    base?.ruler || explicit?.ruler
      ? {
          ...(base?.ruler ?? {}),
          ...(explicit?.ruler ?? {}),
          ...(explicit?.ruler?.tabs || base?.ruler?.tabs
            ? { tabs: explicit?.ruler?.tabs ?? base?.ruler?.tabs }
            : {}),
        }
      : undefined;
  return {
    align: explicit?.align ?? base?.align ?? 'left',
    spacing,
    ruler,
    keepNext: Boolean(explicit?.keepNext ?? base?.keepNext),
    keepLines: Boolean(explicit?.keepLines ?? base?.keepLines),
  };
}

/** Effective run style: the run's own properties over the paragraph's inherited chain. */
export function effectiveRunStyle(p: DocxParagraphBlock, run: DocxRun, model: DocxModel): DocxRunStyle {
  const base = inheritedRunStyle(p);
  return {
    fontFamily: model.defaultFont ?? 'Calibri',
    fontSizePt: model.defaultFontSizePt ?? 11,
    ...base,
    ...(run.style ?? {}),
  };
}
