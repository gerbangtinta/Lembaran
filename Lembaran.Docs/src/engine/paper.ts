/**
 * Word-compatible Paper Sizes, Margins, Mirrored Binding, Columns, and Page Borders.
 *
 * All dimensions are stored in exact integer Twips (1,440 twips = 1 inch, 20 twips = 1 pt)
 * matching Microsoft Word's `<w:pgSz>`, `<w:pgMar>`, `<w:cols>`, and `<w:pgBorders>`.
 */

import { inToTwips } from '@lembaran/ooxml';

export type DocxPaperPreset =
  | 'A3'
  | 'A4'
  | 'A5'
  | 'A6'
  | 'B4'
  | 'B5'
  | 'Letter'
  | 'Legal'
  | 'Tabloid'
  | 'Executive'
  | 'Statement'
  | 'Folio';

export interface PaperDimensionsTwips {
  widthTwips: number;
  heightTwips: number;
}

/** Exact Microsoft Word OOXML `<w:pgSz>` dimensions in integer twips (portrait). */
export const DOCX_PAPER_SIZES: Record<DocxPaperPreset, PaperDimensionsTwips> = {
  A3: { widthTwips: 16_838, heightTwips: 23_811 },
  A4: { widthTwips: 11_906, heightTwips: 16_838 },
  A5: { widthTwips: 8_391, heightTwips: 11_906 },
  A6: { widthTwips: 5_953, heightTwips: 8_391 },
  B4: { widthTwips: 14_570, heightTwips: 20_636 },
  B5: { widthTwips: 10_318, heightTwips: 14_570 },
  Letter: { widthTwips: 12_240, heightTwips: 15_840 },
  Legal: { widthTwips: 12_240, heightTwips: 20_160 },
  Tabloid: { widthTwips: 15_840, heightTwips: 24_480 },
  Executive: { widthTwips: 10_440, heightTwips: 15_120 },
  Statement: { widthTwips: 7_920, heightTwips: 12_240 },
  Folio: { widthTwips: 12_240, heightTwips: 18_720 },
};

export function mmToTwips(mm: number): number {
  return Math.round((mm / 25.4) * 1_440);
}

export function customPaperMm(widthMm: number, heightMm: number): PaperDimensionsTwips {
  return {
    widthTwips: Math.max(1_440, mmToTwips(widthMm)),
    heightTwips: Math.max(1_440, mmToTwips(heightMm)),
  };
}

export function customPaperIn(widthIn: number, heightIn: number): PaperDimensionsTwips {
  return {
    widthTwips: Math.max(1_440, inToTwips(widthIn)),
    heightTwips: Math.max(1_440, inToTwips(heightIn)),
  };
}

export interface DocxMargins {
  topTwips: number;
  rightTwips: number;
  bottomTwips: number;
  leftTwips: number;
  headerTwips?: number;
  footerTwips?: number;
  gutterTwips?: number;
  /** Word `<w:mirrorMargins/>` for duplex/book binding (left=inside, right=outside). */
  mirrored?: boolean;
}

export type DocxMarginPreset = 'normal' | 'narrow' | 'moderate' | 'wide' | 'mirrored';

export const DOCX_MARGIN_PRESETS: Record<DocxMarginPreset, DocxMargins> = {
  normal: { topTwips: 1_440, rightTwips: 1_440, bottomTwips: 1_440, leftTwips: 1_440, headerTwips: 720, footerTwips: 720, gutterTwips: 0 },
  narrow: { topTwips: 720, rightTwips: 720, bottomTwips: 720, leftTwips: 720, headerTwips: 720, footerTwips: 720, gutterTwips: 0 },
  moderate: { topTwips: 1_440, rightTwips: 1_080, bottomTwips: 1_440, leftTwips: 1_080, headerTwips: 720, footerTwips: 720, gutterTwips: 0 },
  wide: { topTwips: 1_440, rightTwips: 2_880, bottomTwips: 1_440, leftTwips: 2_880, headerTwips: 720, footerTwips: 720, gutterTwips: 0 },
  mirrored: { topTwips: 1_440, rightTwips: 1_440, bottomTwips: 1_440, leftTwips: 1_800, headerTwips: 720, footerTwips: 720, gutterTwips: 360, mirrored: true },
};

export interface DocxColumns {
  count: 1 | 2 | 3;
  spaceTwips?: number;
  separator?: boolean;
}

export interface DocxPageBorders {
  color: string;
  sizePt?: number;
  spacePt?: number;
}
