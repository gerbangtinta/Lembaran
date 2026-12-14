/**
 * Canonical Word-compatible OOXML `.docx` Document Model (headless, zero UI).
 *
 * All measurements are stored in canonical OOXML units (twips, points, inches, normalized crop 0..1)
 * so graphics (DOD GPU) and text (DOM) are pure projections and export to MS Word is never broken.
 */

import type { ImageCropRect } from '@lembaran/ooxml';

export type DocxPaperPreset = 'A4' | 'Letter' | 'Legal' | 'A3' | 'A5';

export const DOCX_PAPER_SIZES: Record<DocxPaperPreset, { widthTwips: number; heightTwips: number }> = {
  A4: { widthTwips: 11_906, heightTwips: 16_838 },
  Letter: { widthTwips: 12_240, heightTwips: 15_840 },
  Legal: { widthTwips: 12_240, heightTwips: 20_160 },
  A3: { widthTwips: 16_838, heightTwips: 23_811 },
  A5: { widthTwips: 8_391, heightTwips: 11_906 },
};

export interface DocxMargins {
  topTwips: number;
  rightTwips: number;
  bottomTwips: number;
  leftTwips: number;
  headerTwips?: number;
  footerTwips?: number;
  gutterTwips?: number;
}

export const DEFAULT_DOCX_MARGINS: DocxMargins = {
  topTwips: 1_440,
  rightTwips: 1_440,
  bottomTwips: 1_440,
  leftTwips: 1_440,
  headerTwips: 720,
  footerTwips: 720,
  gutterTwips: 0,
};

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

export interface DocxRun {
  text: string;
  style?: DocxRunStyle;
  /** Dynamic Word field (e.g. page number in headers/footers). */
  field?: 'PAGE' | 'NUMPAGES';
}

export type DocxHeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

export interface DocxParagraphStyle {
  heading?: DocxHeadingLevel;
  styleId?: 'Normal' | 'Title' | 'Subtitle' | 'Heading1' | 'Heading2' | 'Heading3' | 'Heading4' | 'Heading5' | 'Heading6';
  align?: DocxAlign;
  spacing?: DocxSpacing;
  ruler?: DocxRuler;
  list?: { kind: 'bullet' | 'numbered'; level: number };
  shading?: string;
  pageBreakBefore?: boolean;
  keepNext?: boolean;
}

export interface DocxParagraphBlock {
  kind: 'paragraph';
  id: string;
  runs: DocxRun[];
  style?: DocxParagraphStyle;
}

export interface DocxImageBlock {
  kind: 'image';
  id: string;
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
  rotationDeg?: number;
  /** Non-destructive OOXML `<a:srcRect>` crop (0..1 per edge). */
  crop?: ImageCropRect;
  borderColor?: string;
  borderWidthPt?: number;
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
}

export interface DocxHeaderFooter {
  default?: DocxParagraphBlock[];
  firstPage?: DocxParagraphBlock[];
  evenPage?: DocxParagraphBlock[];
}

export interface DocxSectionSpec {
  paper: DocxPaperPreset | { widthTwips: number; heightTwips: number };
  orientation?: 'portrait' | 'landscape';
  margins?: DocxMargins;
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
