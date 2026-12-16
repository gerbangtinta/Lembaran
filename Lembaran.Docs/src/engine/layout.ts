/**
 * Word-Aligned Integer-Twip Text-Flow & Pagination Engine (headless, zero UI).
 *
 * Design guarantees:
 *  - Every vertical/horizontal measurement is computed in integer Twips (1/1440 in) to avoid
 *    CSS subpixel rounding drift over 40+ lines per page.
 *  - Line breaks are computed here (never left to browser DOM wrapping) and emitted as locked
 *    `(xPx, yPx, widthPx, heightPx)` coordinates alongside a True-DOD `PrimitiveBuffer`.
 *  - Honours Word's OS/2 single-line height ratios, `max(prevAfter, nextBefore)` spacing
 *    collapse, top-of-page spaceBefore suppression, ruler indents & tab stops, `keepNext`,
 *    `keepLines`, `widowControl`, `pageBreakBefore`/`pageBreakAfter`, multi-page table splitting
 *    with repeating `<w:tblHeader/>`, cell text wrapping and vertical merges, list bullet and
 *    number markers, multi-section/multi-column breaks, and `PAGE`/`NUMPAGES`.
 *  - Document style-chain defaults (`p.style.inherited`) are consulted here and never written back.
 */

import { PrimitiveBuffer } from '@lembaran/graphics';
import { inToTwips, ptToTwips, twipsToPx } from '@lembaran/ooxml';
import {
  DEFAULT_DOCX_MARGINS,
  effectiveParagraph,
  resolvePaperSize,
  type DocxBlock,
  type DocxImageBlock,
  type DocxInlineImage,
  type DocxMargins,
  type DocxModel,
  type DocxParagraphBlock,
  type DocxRun,
  type DocxSectionSpec,
  type DocxTableBlock,
} from './model';

export interface TextMeasurer {
  measureTwips(text: string, fontFamily: string, fontSizePt: number, bold: boolean, italic: boolean): number;
}

/** Word OS/2 (WinAscent + WinDescent) / em-height ratios for metric-compatible families. */
const OS2_LINE_RATIO: Record<string, number> = {
  calibri: 1.2207,
  carlito: 1.2207,
  arial: 1.1494,
  helvetica: 1.1494,
  'liberation sans': 1.1494,
  'times new roman': 1.1504,
  times: 1.1504,
  'liberation serif': 1.1504,
  verdana: 1.2153,
  'dejavu sans': 1.2153,
};

export function os2LineHeightTwips(fontFamily: string, fontSizePt: number): number {
  const ratio = OS2_LINE_RATIO[fontFamily.trim().toLowerCase()] ?? 1.2;
  return Math.round(ptToTwips(fontSizePt) * ratio);
}

/** Average advance width factor per character for deterministic headless fallback. */
const AVG_CHAR_ADVANCE: Record<string, number> = {
  calibri: 0.46,
  carlito: 0.46,
  arial: 0.51,
  'liberation sans': 0.51,
  'times new roman': 0.44,
  'liberation serif': 0.44,
  verdana: 0.56,
  'dejavu sans': 0.56,
};

export function createFallbackTextMeasurer(): TextMeasurer {
  return {
    measureTwips(text, fontFamily, fontSizePt, bold) {
      if (text.length === 0) return 0;
      const baseFactor = AVG_CHAR_ADVANCE[fontFamily.trim().toLowerCase()] ?? 0.48;
      const boldScale = bold ? 1.06 : 1.0;
      let units = 0;
      for (let i = 0; i < text.length; i += 1) {
        const ch = text.charCodeAt(i);
        if (ch === 32) units += 0.27;
        else if (ch === 105 || ch === 108 || ch === 116 || ch === 73) units += baseFactor * 0.55;
        else if (ch === 109 || ch === 119 || ch === 77 || ch === 87) units += baseFactor * 1.45;
        else if (ch >= 65 && ch <= 90) units += baseFactor * 1.2;
        else units += baseFactor;
      }
      return Math.round(units * boldScale * ptToTwips(fontSizePt));
    },
  };
}

/** Browser / Worker `OffscreenCanvas` measurer using the loaded self-hosted fonts. */
export function createCanvasTextMeasurer(): TextMeasurer {
  if (typeof OffscreenCanvas === 'undefined') {
    return createFallbackTextMeasurer();
  }
  const canvas = new OffscreenCanvas(1, 1);
  const ctx = canvas.getContext('2d');
  if (!ctx) return createFallbackTextMeasurer();

  return {
    measureTwips(text, fontFamily, fontSizePt, bold, italic) {
      if (text.length === 0) return 0;
      ctx.font = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${fontSizePt}pt "${fontFamily}", sans-serif`;
      const px = ctx.measureText(text).width;
      return Math.round((px / 96) * 1_440);
    },
  };
}

export interface DocxRunSlice {
  text: string;
  fontFamily: string;
  fontSizePt: number;
  color: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  highlight?: string;
  shading?: string;
  superscript?: boolean;
  subscript?: boolean;
  /** Present on a tab run: the empty span occupies this many twips of horizontal space. */
  tabTwips?: number;
  /** Present on an inline picture run. */
  image?: DocxInlineImage;
}

export interface DocxLineProjection {
  blockId: string;
  lineIndex: number;
  xPx: number;
  yPx: number;
  widthPx: number;
  heightPx: number;
  align: string;
  /** True on the final line of the paragraph (justify leaves the last line left-aligned). */
  lastInBlock?: boolean;
  /** Character offset (in the paragraph's plain text) where this line starts / ends. */
  sourceStart?: number;
  sourceEnd?: number;
  runs: DocxRunSlice[];
}

export interface DocxPageBox {
  pageNumber: number;
  sectionIndex: number;
  widthTwips: number;
  heightTwips: number;
  widthPx: number;
  heightPx: number;
  margins: DocxMargins;
  graphics: PrimitiveBuffer;
  lines: DocxLineProjection[];
  /** Lowest painted body content on the page in page-local px (0 = empty page). */
  contentBottomPx: number;
}

export interface DocxDocumentLayout {
  totalPages: number;
  pages: DocxPageBox[];
}

interface MeasuredLine {
  lineIndex: number;
  indentTwips: number;
  widthTwips: number;
  heightTwips: number;
  align: string;
  sourceStart?: number;
  sourceEnd?: number;
  runs: DocxRunSlice[];
}

interface CachedParaEntry {
  signature: string;
  lines: MeasuredLine[];
  beforeTwips: number;
  afterTwips: number;
}

export class BlockLayoutCache {
  private readonly cache = new Map<string, CachedParaEntry>();

  get(key: string, signature: string): CachedParaEntry | undefined {
    const hit = this.cache.get(key);
    return hit && hit.signature === signature ? hit : undefined;
  }

  set(key: string, entry: CachedParaEntry): void {
    this.cache.set(key, entry);
  }

  clear(): void {
    this.cache.clear();
  }
}

function headingFontSizePt(heading: number | undefined, defaultPt: number): number {
  switch (heading) {
    case 1:
      return 16;
    case 2:
      return 13;
    case 3:
      return 12;
    case 4:
    case 5:
      return 11;
    case 6:
      return 10;
    default:
      return defaultPt;
  }
}

function resolveLineHeightTwips(p: DocxParagraphBlock, fontFamily: string, fontSizePt: number): number {
  const spc = effectiveParagraph(p).spacing;
  const baseSingle = os2LineHeightTwips(fontFamily, fontSizePt);
  if (!spc || spc.line === undefined) return Math.round(baseSingle * 1.08);
  const rule = spc.lineRule ?? 'auto';
  if (rule === 'exact') return Math.max(120, ptToTwips(spc.line));
  if (rule === 'atLeast') return Math.max(baseSingle, ptToTwips(spc.line));
  return Math.max(120, Math.round(baseSingle * spc.line));
}

function resolveRunSlice(run: DocxRun, p: DocxParagraphBlock, model: DocxModel, pageNum?: number, totalPages?: number): DocxRunSlice {
  let text = run.text;
  if (run.field === 'PAGE' && pageNum !== undefined) text = String(pageNum);
  else if (run.field === 'NUMPAGES' && totalPages !== undefined) text = String(totalPages);

  const merged = { ...(p.style?.inherited?.run ?? {}), ...(run.style ?? {}) };
  const heading = p.style?.heading;
  const defaultPt = headingFontSizePt(heading, model.defaultFontSizePt ?? 11);
  return {
    text,
    fontFamily: merged.fontFamily ?? model.defaultFont ?? 'Calibri',
    fontSizePt: merged.fontSizePt ?? defaultPt,
    color: merged.color ?? (heading && heading <= 2 ? '#1E3A8A' : '#0F172A'),
    bold: merged.bold !== undefined ? Boolean(merged.bold) : Boolean(heading),
    italic: Boolean(merged.italic),
    underline: Boolean(merged.underline),
    strike: Boolean(merged.strike),
    ...(merged.highlight ? { highlight: merged.highlight } : {}),
    ...(merged.shading ? { shading: merged.shading } : {}),
    ...(merged.superscript ? { superscript: true } : {}),
    ...(merged.subscript ? { subscript: true } : {}),
    ...(run.image ? { image: run.image } : {}),
  };
}

function spacingBeforeTwips(p: DocxParagraphBlock): number {
  const spc = effectiveParagraph(p).spacing;
  return ptToTwips(spc?.beforePt ?? (p.style?.heading ? 12 : 0));
}

function spacingAfterTwips(p: DocxParagraphBlock): number {
  const spc = effectiveParagraph(p).spacing;
  return ptToTwips(spc?.afterPt ?? (p.style?.heading ? 4 : 8));
}

function breakParagraphLines(
  p: DocxParagraphBlock,
  colWidthTwips: number,
  model: DocxModel,
  measurer: TextMeasurer,
  marker?: string,
  pageNum?: number,
  totalPages?: number,
): CachedParaEntry {
  const eff = effectiveParagraph(p);
  const ruler = eff.ruler;
  const list = p.style?.list;
  const leftInd = ruler?.leftIndentTwips ?? (list ? 720 * (list.level + 1) : 0);
  const rightInd = ruler?.rightIndentTwips ?? 0;
  const firstDelta = ruler?.hangingTwips
    ? -ruler.hangingTwips
    : (ruler?.firstLineTwips ?? (list && marker ? -360 : 0));

  const baseAvail = Math.max(360, colWidthTwips - leftInd - rightInd);
  const firstLineAvail = Math.max(360, baseAvail - firstDelta);
  const align = eff.align;

  const slices = p.runs.map((r) => resolveRunSlice(r, p, model, pageNum, totalPages));
  if (slices.length === 0 || slices.every((s) => s.text.length === 0 && !s.image)) {
    const defFont = model.defaultFont ?? 'Calibri';
    const defPt = headingFontSizePt(p.style?.heading, model.defaultFontSizePt ?? 11);
    return {
      signature: '',
      beforeTwips: spacingBeforeTwips(p),
      afterTwips: spacingAfterTwips(p),
      lines: [
        {
          lineIndex: 0,
          indentTwips: leftInd + firstDelta,
          widthTwips: 0,
          heightTwips: resolveLineHeightTwips(p, defFont, defPt),
          align,
          runs: [],
        },
      ],
    };
  }

  // Character offset of each run in the paragraph's plain text (for line→document-position mapping).
  const sliceBases: number[] = [];
  let charCursor = 0;
  for (const run of p.runs) {
    sliceBases.push(charCursor);
    charCursor += run.text.length;
  }

  // Tokenize runs into words + spaces + tabs + inline pictures so multi-style runs wrap seamlessly
  interface Token {
    text: string;
    slice: DocxRunSlice;
    widthTwips: number;
    isSpace: boolean;
    isTab: boolean;
    isImage: boolean;
    heightTwips?: number;
    sourceOffset?: number;
  }
  const tokens: Token[] = [];
  if (marker) {
    const markerSlice: DocxRunSlice = { ...slices[0]!, text: marker };
    tokens.push({
      text: marker,
      slice: markerSlice,
      widthTwips: measurer.measureTwips(marker, markerSlice.fontFamily, markerSlice.fontSizePt, markerSlice.bold, markerSlice.italic),
      isSpace: false,
      isTab: false,
      isImage: false,
    });
    tokens.push({ text: '\t', slice: markerSlice, widthTwips: 0, isSpace: false, isTab: true, isImage: false });
  }
  slices.forEach((s, sliceIndex) => {
    const base = sliceBases[sliceIndex] ?? 0;
    if (s.image) {
      tokens.push({
        text: '',
        slice: s,
        widthTwips: inToTwips(s.image.widthIn),
        heightTwips: inToTwips(s.image.heightIn),
        isSpace: false,
        isTab: false,
        isImage: true,
        sourceOffset: base,
      });
      return;
    }
    if (s.text.length === 0) return;
    let partStart = 0;
    const parts = s.text.split(/(\t| +)/g).filter((part) => part.length > 0);
    for (const part of parts) {
      const at = s.text.indexOf(part, partStart);
      const offset = at >= 0 ? at : partStart;
      partStart = offset + part.length;
      const isTab = part === '\t';
      const isSpace = /^ +$/.test(part);
      const widthTwips = isTab
        ? 0
        : measurer.measureTwips(part, s.fontFamily, s.fontSizePt, s.bold, s.italic);
      tokens.push({
        text: part,
        slice: s,
        widthTwips,
        isSpace,
        isTab,
        isImage: false,
        ...(isTab ? {} : { sourceOffset: base + offset }),
      });
    }
  });

  const tabs = ruler?.tabs ?? [];
  const lines: MeasuredLine[] = [];
  let currentRuns: DocxRunSlice[] = [];
  let lineWidth = 0;
  let maxLineH = 0;
  let lineIdx = 0;
  let lineSourceStart: number | undefined;
  let lineSourceEnd: number | undefined;

  const markSource = (tok: Token) => {
    if (tok.sourceOffset === undefined) return;
    if (lineSourceStart === undefined) lineSourceStart = tok.sourceOffset;
    lineSourceEnd = tok.sourceOffset + tok.text.length;
  };

  const pushCurrentLine = () => {
    const indent = lineIdx === 0 ? leftInd + firstDelta : leftInd;
    const defSlice = slices[0]!;
    const h = maxLineH > 0 ? maxLineH : resolveLineHeightTwips(p, defSlice.fontFamily, defSlice.fontSizePt);
    lines.push({
      lineIndex: lineIdx++,
      indentTwips: indent,
      widthTwips: lineWidth,
      heightTwips: h,
      align,
      ...(lineSourceStart !== undefined ? { sourceStart: lineSourceStart } : {}),
      ...(lineSourceEnd !== undefined ? { sourceEnd: lineSourceEnd } : {}),
      runs: currentRuns,
    });
    currentRuns = [];
    lineWidth = 0;
    maxLineH = 0;
    lineSourceStart = undefined;
    lineSourceEnd = undefined;
  };

  const sameRunStyle = (a: DocxRunSlice, b: DocxRunSlice): boolean =>
    !a.image &&
    !b.image &&
    a.fontFamily === b.fontFamily &&
    a.fontSizePt === b.fontSizePt &&
    a.color === b.color &&
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.strike === b.strike &&
    a.highlight === b.highlight &&
    a.shading === b.shading &&
    a.superscript === b.superscript &&
    a.subscript === b.subscript;

  const appendSliceText = (s: DocxRunSlice, text: string) => {
    const last = currentRuns[currentRuns.length - 1];
    if (last && !last.tabTwips && sameRunStyle(last, s)) {
      last.text += text;
    } else {
      currentRuns.push({ ...s, text });
    }
  };

  for (const tok of tokens) {
    const avail = lineIdx === 0 ? firstLineAvail : baseAvail;
    const tokH = resolveLineHeightTwips(p, tok.slice.fontFamily, tok.slice.fontSizePt);

    if (tok.isImage) {
      if (currentRuns.length > 0 && lineWidth + tok.widthTwips > avail) pushCurrentLine();
      currentRuns.push({ ...tok.slice });
      lineWidth += tok.widthTwips;
      maxLineH = Math.max(maxLineH, tok.heightTwips ?? tokH);
      markSource(tok);
      continue;
    }

    if (tok.isTab) {
      const lineIndent = lineIdx === 0 ? leftInd + firstDelta : leftInd;
      const absX = lineIndent + lineWidth;
      const nextTab = tabs.find((t) => t.positionTwips > absX);
      const targetAbs = nextTab ? nextTab.positionTwips : Math.ceil((absX + 1) / 720) * 720;
      const advance = Math.max(120, targetAbs - absX);
      lineWidth += advance;
      maxLineH = Math.max(maxLineH, tokH);
      currentRuns.push({ ...tok.slice, text: '', tabTwips: advance });
      continue;
    }

    // Wrap when adding non-space token exceeds available column width
    if (!tok.isSpace && currentRuns.length > 0 && lineWidth + tok.widthTwips > avail) {
      pushCurrentLine();
    }

    // Drop leading whitespace after a soft wrap
    if (tok.isSpace && currentRuns.length === 0) continue;

    // Hard-break a single word wider than the entire line
    if (!tok.isSpace && currentRuns.length === 0 && tok.widthTwips > avail && tok.text.length > 1) {
      let chunk = '';
      let chunkW = 0;
      let consumed = 0;
      for (const ch of tok.text) {
        const chW = measurer.measureTwips(ch, tok.slice.fontFamily, tok.slice.fontSizePt, tok.slice.bold, tok.slice.italic);
        if (chunk.length > 0 && chunkW + chW > avail) {
          appendSliceText(tok.slice, chunk);
          if (tok.sourceOffset !== undefined) {
            if (lineSourceStart === undefined) lineSourceStart = tok.sourceOffset + consumed - chunk.length;
            lineSourceEnd = tok.sourceOffset + consumed;
          }
          lineWidth = chunkW;
          maxLineH = Math.max(maxLineH, tokH);
          pushCurrentLine();
          chunk = ch;
          chunkW = chW;
        } else {
          chunk += ch;
          chunkW += chW;
        }
        consumed += 1;
      }
      if (chunk.length > 0) {
        appendSliceText(tok.slice, chunk);
        if (tok.sourceOffset !== undefined) {
          if (lineSourceStart === undefined) lineSourceStart = tok.sourceOffset + consumed - chunk.length;
          lineSourceEnd = tok.sourceOffset + consumed;
        }
        lineWidth += chunkW;
        maxLineH = Math.max(maxLineH, tokH);
      }
      continue;
    }

    appendSliceText(tok.slice, tok.text);
    markSource(tok);
    lineWidth += tok.widthTwips;
    maxLineH = Math.max(maxLineH, tokH);
  }

  if (currentRuns.length > 0 || lines.length === 0) {
    pushCurrentLine();
  }

  return {
    signature: '',
    beforeTwips: spacingBeforeTwips(p),
    afterTwips: spacingAfterTwips(p),
    lines,
  };
}

function paragraphSignature(p: DocxParagraphBlock, colWidthTwips: number, model: DocxModel, marker = ''): string {
  return JSON.stringify([colWidthTwips, model.defaultFont, model.defaultFontSizePt, p.style, p.runs, marker]);
}

function effectivePageMargins(margins: DocxMargins, pageNumber: number): { left: number; right: number; top: number; bottom: number } {
  const gutter = margins.gutterTwips ?? 0;
  // Mirrored margins swap left/right on even (verso) pages
  const isEven = pageNumber % 2 === 0;
  const left = margins.mirrored && isEven ? margins.rightTwips : margins.leftTwips + gutter;
  const right = margins.mirrored && isEven ? margins.leftTwips + gutter : margins.rightTwips;
  return { left, right, top: margins.topTwips, bottom: margins.bottomTwips };
}

export interface PaginateOptions {
  measurer?: TextMeasurer;
  cache?: BlockLayoutCache;
}

const BULLET_GLYPH = ['•', '◦', '▪'];
const CELL_PAD_Y_TWIPS = 80;

interface CellLayout {
  cellIndex: number;
  col: number;
  span: number;
  widthTwips: number;
  padXTwips: number;
  entries: CachedParaEntry[];
}

/**
 * Flow and paginate an entire `DocxModel` into Word-aligned integer-twip `DocxPageBox[]`,
 * emitting True-DOD `PrimitiveBuffer`s and locked `DocxLineProjection[]`s.
 */
export function layoutDocument(model: DocxModel, options: PaginateOptions = {}): DocxDocumentLayout {
  const measurer = options.measurer ?? createFallbackTextMeasurer();
  const cache = options.cache ?? new BlockLayoutCache();

  // Split blocks into section chunks
  interface SectionChunk {
    sectionIndex: number;
    spec: DocxSectionSpec;
    blocks: DocxBlock[];
  }
  const chunks: SectionChunk[] = [];
  let curBlocks: DocxBlock[] = [];
  let secIdx = 0;
  for (const b of model.blocks) {
    if (b.kind === 'sectionBreak') {
      chunks.push({ sectionIndex: secIdx++, spec: b.section, blocks: curBlocks });
      curBlocks = [];
    } else {
      curBlocks.push(b);
    }
  }
  chunks.push({ sectionIndex: secIdx, spec: model.section, blocks: curBlocks });

  const pages: DocxPageBox[] = [];

  interface ActivePage {
    pageNumber: number;
    sectionIndex: number;
    spec: DocxSectionSpec;
    widthTwips: number;
    heightTwips: number;
    margins: DocxMargins;
    effMargins: { left: number; right: number; top: number; bottom: number };
    colIndex: number;
    colCount: number;
    colSpaceTwips: number;
    colWidthTwips: number;
    cursorYTwips: number;
    maxYTwips: number;
    prevAfterTwips: number;
    isTopOfColumn: boolean;
    graphics: PrimitiveBuffer;
    lines: DocxLineProjection[];
  }

  const startPage = (sectionIndex: number, spec: DocxSectionSpec): ActivePage => {
    const pageNumber = pages.length + 1;
    const sz = resolvePaperSize(spec);
    const margins = spec.margins ?? DEFAULT_DOCX_MARGINS;
    const eff = effectivePageMargins(margins, pageNumber);
    const colCount = spec.columns?.count ?? 1;
    const colSpaceTwips = spec.columns?.spaceTwips ?? 720;
    const totalContentW = Math.max(720, sz.widthTwips - eff.left - eff.right);
    const colWidthTwips = Math.max(
      360,
      Math.floor((totalContentW - colSpaceTwips * (colCount - 1)) / colCount),
    );

    const graphics = new PrimitiveBuffer(64);
    const widthPx = twipsToPx(sz.widthTwips);
    const heightPx = twipsToPx(sz.heightTwips);

    graphics.pushRect({
      x: 0,
      y: 0,
      w: widthPx,
      h: heightPx,
      fill: model.pageColor ?? '#FFFFFF',
      ...(spec.pageBorders
        ? { stroke: spec.pageBorders.color, strokeWidth: spec.pageBorders.sizePt ?? 1 }
        : {}),
      elementId: `page-${pageNumber}`,
    });

    // Column separator lines when requested
    if (colCount > 1 && spec.columns?.separator) {
      const topPx = twipsToPx(eff.top);
      const botPx = twipsToPx(sz.heightTwips - eff.bottom);
      for (let c = 1; c < colCount; c += 1) {
        const sepX = twipsToPx(eff.left + c * colWidthTwips + (c - 0.5) * colSpaceTwips);
        graphics.pushLine(sepX, topPx, sepX, botPx, '#CBD5E1', 1);
      }
    }

    const pageBox: DocxPageBox = {
      pageNumber,
      sectionIndex,
      widthTwips: sz.widthTwips,
      heightTwips: sz.heightTwips,
      widthPx,
      heightPx,
      margins,
      graphics,
      lines: [],
      contentBottomPx: 0,
    };
    pages.push(pageBox);

    return {
      pageNumber,
      sectionIndex,
      spec,
      widthTwips: sz.widthTwips,
      heightTwips: sz.heightTwips,
      margins,
      effMargins: eff,
      colIndex: 0,
      colCount,
      colSpaceTwips,
      colWidthTwips,
      cursorYTwips: eff.top,
      maxYTwips: sz.heightTwips - eff.bottom,
      prevAfterTwips: 0,
      isTopOfColumn: true,
      graphics,
      lines: pageBox.lines,
    };
  };

  let active: ActivePage | null = null;

  const advanceColumnOrPage = (sectionIndex: number, spec: DocxSectionSpec): ActivePage => {
    if (active && active.colIndex + 1 < active.colCount) {
      active.colIndex += 1;
      active.cursorYTwips = active.effMargins.top;
      active.prevAfterTwips = 0;
      active.isTopOfColumn = true;
      return active;
    }
    active = startPage(sectionIndex, spec);
    return active;
  };

  const colLeftTwips = (pg: ActivePage): number =>
    pg.effMargins.left + pg.colIndex * (pg.colWidthTwips + pg.colSpaceTwips);

  const measureParaCached = (p: DocxParagraphBlock, colW: number, marker = ''): CachedParaEntry => {
    const sig = paragraphSignature(p, colW, model, marker);
    const hit = cache.get(p.id, sig);
    if (hit) return hit;
    const computed = breakParagraphLines(p, colW, model, measurer, marker);
    computed.signature = sig;
    cache.set(p.id, computed);
    return computed;
  };

  const listCounters: number[] = [];
  const resetLists = () => {
    listCounters.length = 0;
  };

  for (const chunk of chunks) {
    if (!active || chunk.spec.breakType !== 'continuous') {
      if (chunk.spec.breakType === 'evenPage' && (pages.length + 1) % 2 !== 0 && active) {
        startPage(chunk.sectionIndex, chunk.spec); // blank recto page
      } else if (chunk.spec.breakType === 'oddPage' && (pages.length + 1) % 2 === 0 && active) {
        startPage(chunk.sectionIndex, chunk.spec); // blank verso page
      }
      active = startPage(chunk.sectionIndex, chunk.spec);
    }

    for (let bIdx = 0; bIdx < chunk.blocks.length; bIdx += 1) {
      const block = chunk.blocks[bIdx]!;
      const pg = active!;

      if (block.kind === 'paragraph') {
        if (!block.style?.list) resetLists();
        if (block.style?.pageBreakBefore && !pg.isTopOfColumn) {
          active = advanceColumnOrPage(chunk.sectionIndex, chunk.spec);
        }

        let marker: string | undefined;
        const list = block.style?.list;
        if (list) {
          if (list.kind === 'bullet') {
            marker = BULLET_GLYPH[Math.min(list.level, BULLET_GLYPH.length - 1)]!;
          } else {
            const level = Math.max(0, Math.min(8, list.level));
            listCounters[level] = (listCounters[level] ?? 0) + 1;
            for (let deeper = level + 1; deeper < listCounters.length; deeper += 1) listCounters[deeper] = 0;
            marker = `${listCounters[level]}.`;
          }
        }

        const eff = effectiveParagraph(block);
        const entry = measureParaCached(block, active!.colWidthTwips, marker ?? '');
        const totalParaH = entry.lines.reduce((acc, l) => acc + l.heightTwips, 0);
        const spacingGap = active!.isTopOfColumn ? 0 : Math.max(active!.prevAfterTwips, entry.beforeTwips);

        // `keepNext` (e.g. Heading): ensure heading + at least first line of next paragraph fit
        let keepNextExtra = 0;
        if (eff.keepNext) {
          const nextBlock = chunk.blocks[bIdx + 1];
          if (nextBlock?.kind === 'paragraph') {
            const nextEntry = measureParaCached(nextBlock, active!.colWidthTwips);
            const firstNextLine = nextEntry.lines[0]?.heightTwips ?? 0;
            keepNextExtra = Math.max(entry.afterTwips, nextEntry.beforeTwips) + firstNextLine;
          }
        }

        // `keepLines` or `keepNext`: move whole paragraph if it doesn't fit together
        const mustKeepWhole = Boolean(eff.keepLines || eff.keepNext);
        if (
          mustKeepWhole &&
          !active!.isTopOfColumn &&
          active!.cursorYTwips + spacingGap + totalParaH + keepNextExtra > active!.maxYTwips
        ) {
          active = advanceColumnOrPage(chunk.sectionIndex, chunk.spec);
        }

        // Emit lines with widow/orphan control
        const widowCtrl = block.style?.widowControl !== false;
        const lines = entry.lines;
        let lineCursor = 0;

        while (lineCursor < lines.length) {
          const curPg = active!;
          const gap = lineCursor === 0 && !curPg.isTopOfColumn
            ? Math.max(curPg.prevAfterTwips, entry.beforeTwips)
            : 0;
          const availY = curPg.maxYTwips - (curPg.cursorYTwips + gap);

          // Count how many lines fit on this page/column
          let fitCount = 0;
          let sumH = 0;
          while (lineCursor + fitCount < lines.length) {
            const lh = lines[lineCursor + fitCount]!.heightTwips;
            if (sumH + lh <= availY) {
              sumH += lh;
              fitCount += 1;
            } else {
              break;
            }
          }

          if (fitCount === 0) {
            if (curPg.isTopOfColumn) {
              // Single line taller than whole column: force at least 1 line to avoid infinite loop
              fitCount = 1;
            } else {
              active = advanceColumnOrPage(chunk.sectionIndex, chunk.spec);
              continue;
            }
          }

          // Widow/orphan protection (Word keeps >=2 lines together when splitting >=4 lines)
          const remainingAfter = lines.length - (lineCursor + fitCount);
          if (widowCtrl && remainingAfter > 0 && !curPg.isTopOfColumn) {
            if (fitCount === 1 && lines.length >= 2) {
              // Orphan: push entire paragraph start to next page
              active = advanceColumnOrPage(chunk.sectionIndex, chunk.spec);
              continue;
            }
            if (remainingAfter === 1 && fitCount >= 3) {
              // Widow: pull 1 line to next page so 2 lines land on continuation page
              fitCount -= 1;
            }
          }

          curPg.cursorYTwips += gap;
          const baseXTwips = colLeftTwips(curPg);

          if (block.style?.shading && fitCount > 0) {
            const blockH = lines
              .slice(lineCursor, lineCursor + fitCount)
              .reduce((a, l) => a + l.heightTwips, 0);
            curPg.graphics.pushRect({
              x: twipsToPx(baseXTwips),
              y: twipsToPx(curPg.cursorYTwips),
              w: twipsToPx(curPg.colWidthTwips),
              h: twipsToPx(blockH),
              fill: block.style.shading,
              elementId: block.id,
            });
          }

          for (let k = 0; k < fitCount; k += 1) {
            const line = lines[lineCursor + k]!;
            curPg.lines.push({
              blockId: block.id,
              lineIndex: line.lineIndex,
              xPx: twipsToPx(baseXTwips + line.indentTwips),
              yPx: twipsToPx(curPg.cursorYTwips),
              widthPx: twipsToPx(Math.max(0, curPg.colWidthTwips - line.indentTwips)),
              heightPx: twipsToPx(line.heightTwips),
              align: line.align,
              lastInBlock: lineCursor + k === lines.length - 1,
              ...(line.sourceStart !== undefined ? { sourceStart: line.sourceStart } : {}),
              ...(line.sourceEnd !== undefined ? { sourceEnd: line.sourceEnd } : {}),
              runs: line.runs,
            });
            curPg.cursorYTwips += line.heightTwips;
          }

          curPg.isTopOfColumn = false;
          lineCursor += fitCount;
          if (lineCursor < lines.length) {
            active = advanceColumnOrPage(chunk.sectionIndex, chunk.spec);
          }
        }

        active!.prevAfterTwips = entry.afterTwips;
        if (block.style?.pageBreakAfter) {
          active = advanceColumnOrPage(chunk.sectionIndex, chunk.spec);
        }
      } else if (block.kind === 'image') {
        resetLists();
        const img = block as DocxImageBlock;
        const wTwips = inToTwips(img.widthIn);
        const hTwips = inToTwips(img.heightIn);
        if (img.placement !== 'anchor' && !pg.isTopOfColumn && pg.cursorYTwips + pg.prevAfterTwips + hTwips > pg.maxYTwips) {
          active = advanceColumnOrPage(chunk.sectionIndex, chunk.spec);
        }
        const curPg = active!;
        const relH = img.relativeFromH ?? 'margin';
        const relV = img.relativeFromV ?? 'margin';
        const xTwips =
          img.placement === 'anchor'
            ? (relH === 'page' ? 0 : colLeftTwips(curPg)) + inToTwips(img.xIn ?? 0)
            : colLeftTwips(curPg);
        const yTwips =
          img.placement === 'anchor'
            ? (relV === 'page' ? 0 : curPg.effMargins.top) + inToTwips(img.yIn ?? 0)
            : curPg.cursorYTwips + (curPg.isTopOfColumn ? 0 : curPg.prevAfterTwips);
        curPg.graphics.pushImage({
          x: twipsToPx(xTwips),
          y: twipsToPx(yTwips),
          w: twipsToPx(wTwips),
          h: twipsToPx(hTwips),
          texLayer: 0,
          u0: img.crop?.left ?? 0,
          v0: img.crop?.top ?? 0,
          u1: 1 - (img.crop?.right ?? 0),
          v1: 1 - (img.crop?.bottom ?? 0),
          rotationRad: ((img.rotationDeg ?? 0) * Math.PI) / 180,
          stroke: img.borderColor,
          strokeWidth: img.borderWidthPt,
          elementId: img.id,
        });
        if (img.placement !== 'anchor') {
          curPg.cursorYTwips = yTwips + hTwips;
          curPg.prevAfterTwips = 120;
          curPg.isTopOfColumn = false;
        }
      } else if (block.kind === 'table') {
        resetLists();
        const tbl = block as DocxTableBlock;
        const colCount = Math.max(
          1,
          tbl.colWidthsTwips?.length ?? 0,
          ...tbl.rows.map((row) => row.cells.reduce((n, cell) => n + (cell.colSpan ?? 1), 0)),
        );
        const equalWidth = Math.floor(active!.colWidthTwips / colCount);
        const gridWidths: number[] =
          tbl.colWidthsTwips && tbl.colWidthsTwips.length === colCount
            ? [...tbl.colWidthsTwips]
            : Array.from({ length: colCount }, () => equalWidth);
        // a real `tblGrid` can be wider than its section's text column; the paper wins, so the
        // grid is scaled proportionally instead of painting past the page's own margins
        const gridSum = gridWidths.reduce((a, b) => a + b, 0);
        const colWidths: number[] =
          gridSum > active!.colWidthTwips && gridSum > 0
            ? gridWidths.map((w) => Math.max(240, Math.floor((w * active!.colWidthTwips) / gridSum)))
            : gridWidths;
        const borderColor = tbl.borderColor ?? '#CBD5E1';
        const borderSizePt = tbl.borderSizePt ?? 0.75;

        // Per-row grid placement, measured cell paragraphs, and content-driven row heights.
        const rowCells: CellLayout[][] = [];
        const rowHeights: number[] = [];
        for (let rIdx = 0; rIdx < tbl.rows.length; rIdx += 1) {
          const row = tbl.rows[rIdx]!;
          const cells: CellLayout[] = [];
          let cursorCol = 0;
          let rowH = Math.max(240, row.heightTwips ?? 0);
          for (let cIdx = 0; cIdx < row.cells.length; cIdx += 1) {
            const cell = row.cells[cIdx]!;
            const span = Math.max(1, Math.min(cell.colSpan ?? 1, colCount - cursorCol));
            let cw = 0;
            for (let k = 0; k < span; k += 1) cw += colWidths[cursorCol + k] ?? equalWidth;
            const padX = cell.paddingTwips ?? tbl.cellPaddingTwips ?? 108;
            const contentW = Math.max(120, cw - padX * 2);
            const entries: CachedParaEntry[] = [];
            let cellH = CELL_PAD_Y_TWIPS * 2;
            for (const cp of cell.paragraphs) {
              const entry = measureParaCached(cp, contentW);
              entries.push(entry);
              cellH += entry.beforeTwips + entry.afterTwips;
              for (const line of entry.lines) cellH += line.heightTwips;
            }
            if (cell.vMerge !== 'continue') rowH = Math.max(rowH, cellH);
            cells.push({ cellIndex: cIdx, col: cursorCol, span, widthTwips: cw, padXTwips: padX, entries });
            cursorCol += span;
          }
          rowCells.push(cells);
          rowHeights.push(rowH);
        }

        /** How many rows a vertical-merge restart cell covers below its start row. */
        const verticalSpan = (rIdx: number, cell: CellLayout): number => {
          let rows = 1;
          for (let next = rIdx + 1; next < tbl.rows.length; next += 1) {
            const below = tbl.rows[next]?.cells[cell.cellIndex];
            if (below?.vMerge === 'continue') rows += 1;
            else break;
          }
          return rows;
        };

        const emitRow = (curPg: ActivePage, rIdx: number) => {
          const cells = rowCells[rIdx]!;
          const baseX = colLeftTwips(curPg);
          const rowY = curPg.cursorYTwips;
          const rowH = rowHeights[rIdx]!;
          let colOffset = 0;
          for (const layout of cells) {
            const cell = tbl.rows[rIdx]!.cells[layout.cellIndex]!;
            const cx = baseX + colOffset;
            colOffset += layout.widthTwips;
            const nextRowCell = tbl.rows[rIdx + 1]?.cells[layout.cellIndex];
            const spanning = cell.vMerge === 'restart' && nextRowCell?.vMerge === 'continue';
            const spanRows = spanning ? verticalSpan(rIdx, layout) : 1;
            let cellH = rowH;
            if (spanRows > 1) {
              cellH = 0;
              for (let k = 0; k < spanRows; k += 1) cellH += rowHeights[rIdx + k] ?? rowH;
            }
            if (cell.vMerge === 'continue') continue;

            curPg.graphics.pushRect({
              x: twipsToPx(cx),
              y: twipsToPx(rowY),
              w: twipsToPx(layout.widthTwips),
              h: twipsToPx(cellH),
              fill: cell.fill ?? 'transparent',
              stroke: borderColor,
              strokeWidth: borderSizePt,
              elementId: `${tbl.id}-r${rIdx}-c${layout.cellIndex}`,
            });

            const blockId = `${tbl.id}-r${rIdx}-c${layout.cellIndex}`;
            let yTwips = rowY + CELL_PAD_Y_TWIPS;
            const contentW = Math.max(120, layout.widthTwips - layout.padXTwips * 2);
            let cellLineIndex = 0;
            for (const entry of layout.entries) {
              yTwips += entry.beforeTwips;
              for (const line of entry.lines) {
                curPg.lines.push({
                  blockId,
                  lineIndex: cellLineIndex++,
                  xPx: twipsToPx(cx + layout.padXTwips + line.indentTwips),
                  yPx: twipsToPx(yTwips),
                  widthPx: twipsToPx(Math.max(60, contentW - line.indentTwips)),
                  heightPx: twipsToPx(line.heightTwips),
                  align: line.align,
                  lastInBlock: line.lineIndex === entry.lines.length - 1,
                  runs: line.runs,
                });
                yTwips += line.heightTwips;
              }
              yTwips += entry.afterTwips;
            }
          }
          curPg.cursorYTwips += rowH;
          curPg.isTopOfColumn = false;
        };

        for (let rIdx = 0; rIdx < tbl.rows.length; rIdx += 1) {
          const rh = rowHeights[rIdx]!;
          const gap = rIdx === 0 && !active!.isTopOfColumn ? active!.prevAfterTwips : 0;
          if (!active!.isTopOfColumn && active!.cursorYTwips + gap + rh > active!.maxYTwips) {
            active = advanceColumnOrPage(chunk.sectionIndex, chunk.spec);
            // Repeat <w:tblHeader/> rows on continuation page
            for (let hIdx = 0; hIdx < rIdx; hIdx += 1) {
              if (tbl.rows[hIdx]!.header) emitRow(active, hIdx);
            }
          } else if (rIdx === 0) {
            active!.cursorYTwips += gap;
          }
          emitRow(active!, rIdx);
        }
        active!.prevAfterTwips = 160;
      }
    }
  }

  // Second pass: resolve headers & footers with exact (pageNumber, totalPages)
  const totalPages = pages.length;
  for (const page of pages) {
    const chunkSpec = chunks[page.sectionIndex]?.spec ?? model.section;
    const isFirstInSec = pages.findIndex((p) => p.sectionIndex === page.sectionIndex) === page.pageNumber - 1;
    const isEven = page.pageNumber % 2 === 0;
    const hdrParas =
      (chunkSpec.differentFirstPage && isFirstInSec ? chunkSpec.headers?.firstPage : undefined) ??
      (isEven ? chunkSpec.headers?.evenPage : undefined) ??
      chunkSpec.headers?.default;
    const ftrParas =
      (chunkSpec.differentFirstPage && isFirstInSec ? chunkSpec.footers?.firstPage : undefined) ??
      (isEven ? chunkSpec.footers?.evenPage : undefined) ??
      chunkSpec.footers?.default;

    const eff = effectivePageMargins(page.margins, page.pageNumber);
    const contentW = Math.max(720, page.widthTwips - eff.left - eff.right);

    if (hdrParas) {
      let hy = page.margins.headerTwips ?? 720;
      for (const hp of hdrParas) {
        const entry = breakParagraphLines(hp, contentW, model, measurer, undefined, page.pageNumber, totalPages);
        for (const l of entry.lines) {
          page.lines.push({
            blockId: `hdr-p${page.pageNumber}-${hp.id}`,
            lineIndex: l.lineIndex,
            xPx: twipsToPx(eff.left + l.indentTwips),
            yPx: twipsToPx(hy),
            widthPx: twipsToPx(contentW - l.indentTwips),
            heightPx: twipsToPx(l.heightTwips),
            align: l.align,
            lastInBlock: l.lineIndex === entry.lines.length - 1,
            runs: l.runs,
          });
          hy += l.heightTwips;
        }
      }
    }

    if (ftrParas) {
      let fy = page.heightTwips - (page.margins.footerTwips ?? 720) - 240;
      for (const fp of ftrParas) {
        const entry = breakParagraphLines(fp, contentW, model, measurer, undefined, page.pageNumber, totalPages);
        for (const l of entry.lines) {
          page.lines.push({
            blockId: `ftr-p${page.pageNumber}-${fp.id}`,
            lineIndex: l.lineIndex,
            xPx: twipsToPx(eff.left + l.indentTwips),
            yPx: twipsToPx(fy),
            widthPx: twipsToPx(contentW - l.indentTwips),
            heightPx: twipsToPx(l.heightTwips),
            align: l.align,
            lastInBlock: l.lineIndex === entry.lines.length - 1,
            runs: l.runs,
          });
          fy += l.heightTwips;
        }
      }
    }
  }

  // Lowest painted body content per page (used by the continuous GUI to size page gaps).
  for (const page of pages) {
    let bottom = 0;
    for (const line of page.lines) {
      if (line.blockId.startsWith('hdr-') || line.blockId.startsWith('ftr-')) continue;
      bottom = Math.max(bottom, line.yPx + line.heightPx);
    }
    const g = page.graphics;
    for (let i = 0; i < g.count; i += 1) {
      const id = g.elementIdAt(i);
      if (!id || id.startsWith('page-')) continue;
      const o = i * 16;
      bottom = Math.max(bottom, g.f32[o + 1]! + g.f32[o + 3]!);
    }
    page.contentBottomPx = bottom;
  }

  return { totalPages, pages };
}
