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
 *    with repeating `<w:tblHeader/>`, multi-section/multi-column breaks, and `PAGE`/`NUMPAGES`.
 */

import { PrimitiveBuffer } from '@lembaran/graphics';
import { inToTwips, ptToTwips, twipsToPx } from '@lembaran/ooxml';
import {
  DEFAULT_DOCX_MARGINS,
  paragraphPlainText,
  resolvePaperSize,
  type DocxBlock,
  type DocxImageBlock,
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
}

export interface DocxLineProjection {
  blockId: string;
  lineIndex: number;
  xPx: number;
  yPx: number;
  widthPx: number;
  heightPx: number;
  align: string;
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
  const spc = p.style?.spacing;
  const baseSingle = os2LineHeightTwips(fontFamily, fontSizePt);
  if (!spc || spc.line === undefined) return Math.round(baseSingle * 1.08);
  const rule = spc.lineRule ?? 'auto';
  if (rule === 'exact') return Math.max(120, ptToTwips(spc.line));
  if (rule === 'atLeast') return Math.max(baseSingle, ptToTwips(spc.line));
  return Math.max(120, Math.round(baseSingle * spc.line));
}

function resolveRunSlice(run: DocxRun, p: DocxParagraphBlock, model: DocxModel, pageNum?: number, totalPages?: number): DocxRunSlice {
  const defaultPt = headingFontSizePt(p.style?.heading, model.defaultFontSizePt ?? 11);
  let text = run.text;
  if (run.field === 'PAGE' && pageNum !== undefined) text = String(pageNum);
  else if (run.field === 'NUMPAGES' && totalPages !== undefined) text = String(totalPages);

  return {
    text,
    fontFamily: run.style?.fontFamily ?? model.defaultFont ?? 'Calibri',
    fontSizePt: run.style?.fontSizePt ?? defaultPt,
    color: run.style?.color ?? (p.style?.heading && p.style.heading <= 2 ? '#1E3A8A' : '#0F172A'),
    bold: Boolean(run.style?.bold || p.style?.heading),
    italic: Boolean(run.style?.italic),
    underline: Boolean(run.style?.underline),
    strike: Boolean(run.style?.strike),
    highlight: run.style?.highlight,
    shading: run.style?.shading,
  };
}

function breakParagraphLines(
  p: DocxParagraphBlock,
  colWidthTwips: number,
  model: DocxModel,
  measurer: TextMeasurer,
  pageNum?: number,
  totalPages?: number,
): CachedParaEntry {
  const leftInd = p.style?.ruler?.leftIndentTwips ?? (p.style?.list ? 720 * (p.style.list.level + 1) : 0);
  const rightInd = p.style?.ruler?.rightIndentTwips ?? 0;
  const firstDelta = p.style?.ruler?.hangingTwips
    ? -p.style.ruler.hangingTwips
    : (p.style?.ruler?.firstLineTwips ?? 0);

  const baseAvail = Math.max(360, colWidthTwips - leftInd - rightInd);
  const firstLineAvail = Math.max(360, baseAvail - firstDelta);
  const align = p.style?.align ?? 'left';

  const slices = p.runs.map((r) => resolveRunSlice(r, p, model, pageNum, totalPages));
  if (slices.length === 0 || slices.every((s) => s.text.length === 0)) {
    const defFont = model.defaultFont ?? 'Calibri';
    const defPt = headingFontSizePt(p.style?.heading, model.defaultFontSizePt ?? 11);
    return {
      signature: '',
      beforeTwips: ptToTwips(p.style?.spacing?.beforePt ?? (p.style?.heading ? 12 : 0)),
      afterTwips: ptToTwips(p.style?.spacing?.afterPt ?? (p.style?.heading ? 4 : 8)),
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

  // Tokenize runs into words + spaces + tabs so multi-style runs wrap seamlessly
  interface Token {
    text: string;
    slice: DocxRunSlice;
    widthTwips: number;
    isSpace: boolean;
    isTab: boolean;
  }
  const tokens: Token[] = [];
  for (const s of slices) {
    const parts = s.text.split(/(\t| +)/g).filter((part) => part.length > 0);
    for (const part of parts) {
      const isTab = part === '\t';
      const isSpace = /^ +$/.test(part);
      const widthTwips = isTab
        ? 0
        : measurer.measureTwips(part, s.fontFamily, s.fontSizePt, s.bold, s.italic);
      tokens.push({ text: part, slice: s, widthTwips, isSpace, isTab });
    }
  }

  const tabs = p.style?.ruler?.tabs ?? [];
  const lines: MeasuredLine[] = [];
  let currentRuns: DocxRunSlice[] = [];
  let lineWidth = 0;
  let maxLineH = 0;
  let lineIdx = 0;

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
      runs: currentRuns,
    });
    currentRuns = [];
    lineWidth = 0;
    maxLineH = 0;
  };

  const appendSliceText = (s: DocxRunSlice, text: string) => {
    const last = currentRuns[currentRuns.length - 1];
    if (
      last &&
      last.fontFamily === s.fontFamily &&
      last.fontSizePt === s.fontSizePt &&
      last.color === s.color &&
      last.bold === s.bold &&
      last.italic === s.italic
    ) {
      last.text += text;
    } else {
      currentRuns.push({ ...s, text });
    }
  };

  for (const tok of tokens) {
    const avail = lineIdx === 0 ? firstLineAvail : baseAvail;
    const tokH = resolveLineHeightTwips(p, tok.slice.fontFamily, tok.slice.fontSizePt);

    if (tok.isTab) {
      const absX = (lineIdx === 0 ? leftInd + firstDelta : leftInd) + lineWidth;
      const nextTab = tabs.find((t) => t.positionTwips > absX);
      const targetAbs = nextTab ? nextTab.positionTwips : Math.ceil((absX + 1) / 720) * 720;
      const advance = Math.max(120, targetAbs - absX);
      lineWidth += advance;
      maxLineH = Math.max(maxLineH, tokH);
      appendSliceText(tok.slice, ' ');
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
      for (const ch of tok.text) {
        const chW = measurer.measureTwips(ch, tok.slice.fontFamily, tok.slice.fontSizePt, tok.slice.bold, tok.slice.italic);
        if (chunk.length > 0 && chunkW + chW > avail) {
          appendSliceText(tok.slice, chunk);
          lineWidth = chunkW;
          maxLineH = Math.max(maxLineH, tokH);
          pushCurrentLine();
          chunk = ch;
          chunkW = chW;
        } else {
          chunk += ch;
          chunkW += chW;
        }
      }
      if (chunk.length > 0) {
        appendSliceText(tok.slice, chunk);
        lineWidth += chunkW;
        maxLineH = Math.max(maxLineH, tokH);
      }
      continue;
    }

    appendSliceText(tok.slice, tok.text);
    lineWidth += tok.widthTwips;
    maxLineH = Math.max(maxLineH, tokH);
  }

  if (currentRuns.length > 0 || lines.length === 0) {
    pushCurrentLine();
  }

  return {
    signature: '',
    beforeTwips: ptToTwips(p.style?.spacing?.beforePt ?? (p.style?.heading ? 12 : 0)),
    afterTwips: ptToTwips(p.style?.spacing?.afterPt ?? (p.style?.heading ? 4 : 8)),
    lines,
  };
}

function paragraphSignature(p: DocxParagraphBlock, colWidthTwips: number, model: DocxModel): string {
  return JSON.stringify([colWidthTwips, model.defaultFont, model.defaultFontSizePt, p.style, p.runs]);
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

  const measureParaCached = (p: DocxParagraphBlock, colW: number): CachedParaEntry => {
    const sig = paragraphSignature(p, colW, model);
    const hit = cache.get(p.id, sig);
    if (hit) return hit;
    const computed = breakParagraphLines(p, colW, model, measurer);
    computed.signature = sig;
    cache.set(p.id, computed);
    return computed;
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
        if (block.style?.pageBreakBefore && !pg.isTopOfColumn) {
          active = advanceColumnOrPage(chunk.sectionIndex, chunk.spec);
        }

        const entry = measureParaCached(block, active!.colWidthTwips);
        const totalParaH = entry.lines.reduce((acc, l) => acc + l.heightTwips, 0);
        const spacingGap = active!.isTopOfColumn ? 0 : Math.max(active!.prevAfterTwips, entry.beforeTwips);

        // `keepNext` (e.g. Heading): ensure heading + at least first line of next paragraph fit
        let keepNextExtra = 0;
        if (block.style?.keepNext) {
          const nextBlock = chunk.blocks[bIdx + 1];
          if (nextBlock?.kind === 'paragraph') {
            const nextEntry = measureParaCached(nextBlock, active!.colWidthTwips);
            const firstNextLine = nextEntry.lines[0]?.heightTwips ?? 0;
            keepNextExtra = Math.max(entry.afterTwips, nextEntry.beforeTwips) + firstNextLine;
          }
        }

        // `keepLines` or `keepNext`: move whole paragraph if it doesn't fit together
        const mustKeepWhole = Boolean(block.style?.keepLines || block.style?.keepNext);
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
        const img = block as DocxImageBlock;
        const wTwips = inToTwips(img.widthIn);
        const hTwips = inToTwips(img.heightIn);
        if (img.placement !== 'anchor' && !pg.isTopOfColumn && pg.cursorYTwips + pg.prevAfterTwips + hTwips > pg.maxYTwips) {
          active = advanceColumnOrPage(chunk.sectionIndex, chunk.spec);
        }
        const curPg = active!;
        const xTwips = img.placement === 'anchor' ? colLeftTwips(curPg) + inToTwips(img.xIn ?? 0) : colLeftTwips(curPg);
        const yTwips = img.placement === 'anchor' ? curPg.effMargins.top + inToTwips(img.yIn ?? 0) : curPg.cursorYTwips + (curPg.isTopOfColumn ? 0 : curPg.prevAfterTwips);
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
        const tbl = block as DocxTableBlock;
        const headerRows = tbl.rows.filter((r) => r.header);
        const rowH = (rIdx: number) => tbl.rows[rIdx]?.heightTwips ?? 390;
        const colCount = Math.max(1, tbl.rows[0]?.cells.length ?? 1);
        const colWidths =
          tbl.colWidthsTwips && tbl.colWidthsTwips.length === colCount
            ? tbl.colWidthsTwips
            : Array.from({ length: colCount }, () => Math.floor(active!.colWidthTwips / colCount));

        const emitRow = (curPg: ActivePage, rowIdx: number) => {
          const row = tbl.rows[rowIdx]!;
          const rh = rowH(rowIdx);
          const baseX = colLeftTwips(curPg);
          let cx = baseX;
          for (let c = 0; c < row.cells.length; c += 1) {
            const cell = row.cells[c]!;
            const cw = (colWidths[c] ?? Math.floor(curPg.colWidthTwips / colCount)) * (cell.colSpan ?? 1);
            curPg.graphics.pushRect({
              x: twipsToPx(cx),
              y: twipsToPx(curPg.cursorYTwips),
              w: twipsToPx(cw),
              h: twipsToPx(rh),
              fill: cell.fill ?? 'transparent',
              stroke: tbl.borderColor ?? '#CBD5E1',
              strokeWidth: tbl.borderSizePt ?? 1,
              elementId: `${tbl.id}-r${rowIdx}-c${c}`,
            });
            const cellText = cell.paragraphs.map(paragraphPlainText).join(' ');
            if (cellText) {
              const firstP = cell.paragraphs[0]!;
              curPg.lines.push({
                blockId: `${tbl.id}-r${rowIdx}-c${c}`,
                lineIndex: 0,
                xPx: twipsToPx(cx + 80),
                yPx: twipsToPx(curPg.cursorYTwips + 60),
                widthPx: twipsToPx(Math.max(60, cw - 160)),
                heightPx: twipsToPx(rh - 120),
                align: firstP.style?.align ?? 'left',
                runs: firstP.runs.map((r) => resolveRunSlice(r, firstP, model)),
              });
            }
            cx += cw;
          }
          curPg.cursorYTwips += rh;
          curPg.isTopOfColumn = false;
        };

        for (let rIdx = 0; rIdx < tbl.rows.length; rIdx += 1) {
          const rh = rowH(rIdx);
          const gap = rIdx === 0 && !active!.isTopOfColumn ? active!.prevAfterTwips : 0;
          if (!active!.isTopOfColumn && active!.cursorYTwips + gap + rh > active!.maxYTwips) {
            active = advanceColumnOrPage(chunk.sectionIndex, chunk.spec);
            // Repeat <w:tblHeader/> rows on continuation page
            for (let hIdx = 0; hIdx < tbl.rows.length; hIdx += 1) {
              if (tbl.rows[hIdx]!.header && hIdx < rIdx) {
                emitRow(active, hIdx);
              }
            }
            // Also include headerRows check if none emitted above
            void headerRows;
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
        const entry = breakParagraphLines(hp, contentW, model, measurer, page.pageNumber, totalPages);
        for (const l of entry.lines) {
          page.lines.push({
            blockId: `hdr-p${page.pageNumber}-${hp.id}`,
            lineIndex: l.lineIndex,
            xPx: twipsToPx(eff.left + l.indentTwips),
            yPx: twipsToPx(hy),
            widthPx: twipsToPx(contentW - l.indentTwips),
            heightPx: twipsToPx(l.heightTwips),
            align: l.align,
            runs: l.runs,
          });
          hy += l.heightTwips;
        }
      }
    }

    if (ftrParas) {
      let fy = page.heightTwips - (page.margins.footerTwips ?? 720) - 240;
      for (const fp of ftrParas) {
        const entry = breakParagraphLines(fp, contentW, model, measurer, page.pageNumber, totalPages);
        for (const l of entry.lines) {
          page.lines.push({
            blockId: `ftr-p${page.pageNumber}-${fp.id}`,
            lineIndex: l.lineIndex,
            xPx: twipsToPx(eff.left + l.indentTwips),
            yPx: twipsToPx(fy),
            widthPx: twipsToPx(contentW - l.indentTwips),
            heightPx: twipsToPx(l.heightTwips),
            align: l.align,
            runs: l.runs,
          });
          fy += l.heightTwips;
        }
      }
    }
  }

  return { totalPages, pages };
}
