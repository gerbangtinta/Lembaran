import { Schema, type MarkSpec, type NodeSpec } from 'prosemirror-model';
import { tableNodes } from 'prosemirror-tables';
import {
  effectiveParagraph,
  os2LineHeightTwips,
  type DocxImageBase,
  type DocxImageWrap,
  type DocxParagraphStyle,
  type DocxRunStyle,
  type DocxSpacing,
} from '../../engine';

export const RUN_MARK = 'run';
/** The gray strip between two page sheets — wide enough that the break reads at a glance,
 *  with a "Page N" chip sitting in it (Word marks the boundary; so do we). */
export const WORD_SHEET_GAP = 40;

const HIGHLIGHT_COLORS: Record<string, string> = {
  yellow: '#FFF59D',
  green: '#B9F6CA',
  cyan: '#B2EBF2',
  magenta: '#F8BBD0',
  blue: '#BBDEFB',
  red: '#FFCDD2',
  darkBlue: '#9FA8DA',
  darkCyan: '#80CBC4',
  darkGreen: '#A5D6A7',
  darkMagenta: '#CE93D8',
  darkRed: '#EF9A9A',
  darkYellow: '#E6EE9C',
  darkGray: '#B0BEC5',
  lightGray: '#E0E0E0',
  black: '#424242',
  white: '#FFFFFF',
};

export const twipsToPx = (twips: number): number => (twips / 1440) * 96;

/* ---------- run mark attributes <-> DocxRunStyle ---------- */

export interface RunAttrs {
  fontFamily: string | null;
  fontSizePt: number | null;
  color: string | null;
  bold: boolean | null;
  italic: boolean | null;
  underline: boolean | null;
  strike: boolean | null;
  highlight: string | null;
  shading: string | null;
  superscript: boolean | null;
  subscript: boolean | null;
}

const RUN_ATTR_KEYS = [
  'fontFamily',
  'fontSizePt',
  'color',
  'bold',
  'italic',
  'underline',
  'strike',
  'highlight',
  'shading',
  'superscript',
  'subscript',
] as const;

export function emptyRunAttrs(): RunAttrs {
  return {
    fontFamily: null,
    fontSizePt: null,
    color: null,
    bold: null,
    italic: null,
    underline: null,
    strike: null,
    highlight: null,
    shading: null,
    superscript: null,
    subscript: null,
  };
}

export function runAttrsFromStyle(style?: DocxRunStyle | null): RunAttrs {
  const base = emptyRunAttrs();
  if (!style) return base;
  return {
    fontFamily: style.fontFamily ?? null,
    fontSizePt: style.fontSizePt ?? null,
    color: style.color ?? null,
    bold: style.bold ?? null,
    italic: style.italic ?? null,
    underline: style.underline ?? null,
    strike: style.strike ?? null,
    highlight: style.highlight ?? null,
    shading: style.shading ?? null,
    superscript: style.superscript ?? null,
    subscript: style.subscript ?? null,
  };
}

export function runStyleFromAttrs(attrs: Record<string, unknown>): DocxRunStyle | undefined {
  const style: DocxRunStyle = {};
  for (const key of RUN_ATTR_KEYS) {
    const value = attrs[key];
    if (value !== null && value !== undefined) {
      (style as Record<string, unknown>)[key] = value;
    }
  }
  return Object.keys(style).length > 0 ? style : undefined;
}

export function cleanRunAttrs(attrs: RunAttrs): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of RUN_ATTR_KEYS) if (attrs[key] !== null) out[key] = attrs[key];
  return out;
}

export function mergeRunPatch(base: Record<string, unknown>, patch: Partial<RunAttrs>): RunAttrs {
  const merged: RunAttrs = { ...emptyRunAttrs(), ...runAttrsFromStyle(runStyleFromAttrs(base)) };
  const record = merged as unknown as Record<string, unknown>;
  for (const key of RUN_ATTR_KEYS) {
    if (key in patch) {
      const value = patch[key];
      record[key] = value === undefined ? null : value;
    }
  }
  return merged;
}

export function runSpanStyle(attrs: Record<string, unknown>): Record<string, string> {
  const style: Record<string, string> = {};
  if (typeof attrs.fontFamily === 'string' && attrs.fontFamily) style.fontFamily = `"${attrs.fontFamily}", sans-serif`;
  if (typeof attrs.fontSizePt === 'number' && attrs.fontSizePt > 0) style.fontSize = `${attrs.fontSizePt}pt`;
  if (typeof attrs.color === 'string' && attrs.color) style.color = attrs.color;
  if (attrs.bold === true) style.fontWeight = '700';
  else if (attrs.bold === false) style.fontWeight = '400';
  if (attrs.italic === true) style.fontStyle = 'italic';
  else if (attrs.italic === false) style.fontStyle = 'normal';
  const decoParts: string[] = [];
  if (attrs.underline === true) decoParts.push('underline');
  if (attrs.strike === true) decoParts.push('line-through');
  if (decoParts.length > 0) style.textDecoration = decoParts.join(' ');
  else if (attrs.underline === false || attrs.strike === false) style.textDecoration = 'none';
  const bg =
    (typeof attrs.highlight === 'string' && HIGHLIGHT_COLORS[attrs.highlight]) ||
    (typeof attrs.shading === 'string' ? attrs.shading : '');
  if (bg) style.backgroundColor = bg;
  if (attrs.superscript) {
    style.verticalAlign = 'super';
    style.fontSize = '0.72em';
  } else if (attrs.subscript) {
    style.verticalAlign = 'sub';
    style.fontSize = '0.72em';
  }
  return style;
}

/**
 * The run mark's DOM style as text. A mark's `toDOM` hands its attributes straight to
 * `dom.style.cssText`, so an object value is silently thrown away — the style must be a string
 * or nothing the user formats is ever seen (bold, size, colour, highlight, all of them).
 */
export function runSpanStyleText(attrs: Record<string, unknown>): string {
  const css = runSpanStyle(attrs);
  let text = '';
  for (const [key, value] of Object.entries(css)) {
    text += `${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}:${value};`;
  }
  return text;
}

/* ---------- paragraph attributes ---------- */

export interface ParagraphAttrs {
  id: string | null;
  style: DocxParagraphStyle | null;
  listMarker: string | null;
  baseFont: string;
  baseSize: number;
}

const lineRatio = (fontFamily: string): number => {
  const lower = fontFamily.trim().toLowerCase();
  const ratios: Record<string, number> = {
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
  return ratios[lower] ?? 1.2;
};

function lineHeightPx(fontFamily: string, fontSizePt: number, spacing?: DocxSpacing): number {
  const baseSingle = os2LineHeightTwips(fontFamily, fontSizePt) || Math.round(fontSizePt * 20 * lineRatio(fontFamily));
  let twips: number;
  if (!spacing || spacing.line === undefined) {
    twips = Math.round(baseSingle * 1.08);
  } else {
    const rule = spacing.lineRule ?? 'auto';
    if (rule === 'exact') twips = Math.max(120, Math.round(spacing.line * 20));
    else if (rule === 'atLeast') twips = Math.max(baseSingle, Math.round(spacing.line * 20));
    else twips = Math.max(120, Math.round(baseSingle * spacing.line));
  }
  return twipsToPx(twips);
}

export function paragraphCss(attrs: ParagraphAttrs & { heading?: number }): Record<string, string> {
  const style = attrs.style ?? undefined;
  const eff = effectiveParagraph({ kind: 'paragraph', id: attrs.id ?? '', runs: [], ...(style ? { style } : {}) });
  const inheritedRun = style?.inherited?.run;
  const fontFamily = inheritedRun?.fontFamily ?? attrs.baseFont ?? 'Calibri';
  const fontSizePt = inheritedRun?.fontSizePt ?? attrs.baseSize ?? 11;
  const pie = (pt: number): string => `${Math.max(0, pt)}pt`;
  const spacing = eff.spacing;
  const beforePt = spacing?.beforePt ?? (style?.heading ? 12 : 0);
  const afterPt = spacing?.afterPt ?? (style?.heading ? 4 : 8);
  const leftTwips = eff.ruler?.leftIndentTwips ?? (style?.list ? 720 * (style.list.level + 1) : 0);
  const rightTwips = eff.ruler?.rightIndentTwips ?? 0;
  const firstDelta = eff.ruler?.hangingTwips
    ? -eff.ruler.hangingTwips
    : (eff.ruler?.firstLineTwips ?? (style?.list && attrs.listMarker ? -360 : 0));
  const hangingPx = eff.ruler?.hangingTwips ?? (style?.list && attrs.listMarker ? 360 : 0);
  const css: Record<string, string> = {
    fontFamily: `"${fontFamily}", sans-serif`,
    fontSize: pie(fontSizePt),
    lineHeight: `${lineHeightPx(fontFamily, fontSizePt, spacing).toFixed(2)}px`,
    marginTop: pie(beforePt),
    marginBottom: pie(afterPt),
    marginLeft: '0px',
    marginRight: '0px',
    paddingLeft: `${twipsToPx(leftTwips)}px`,
    paddingRight: `${twipsToPx(rightTwips)}px`,
    textIndent: `${twipsToPx(firstDelta)}px`,
    textAlign: eff.align === 'justify' ? 'justify' : eff.align,
    color: inheritedRun?.color ?? (style?.heading && style.heading <= 2 ? '#1E3A8A' : '#0F172A'),
    fontWeight: inheritedRun?.bold === false ? '400' : inheritedRun?.bold || style?.heading ? '700' : '400',
    fontStyle: inheritedRun?.italic ? 'italic' : 'normal',
    boxSizing: 'border-box',
    ['--word-marker-w' as string]: `${twipsToPx(hangingPx)}px`,
  };
  const inheritedDeco = [inheritedRun?.underline ? 'underline' : '', inheritedRun?.strike ? 'line-through' : ''].filter(Boolean).join(' ');
  if (inheritedDeco) css.textDecoration = inheritedDeco;
  if (style?.shading) css.backgroundColor = style.shading;
  else if (inheritedRun?.shading) css.backgroundColor = inheritedRun.shading;
  if (style?.keepNext) css.breakAfter = 'avoid';
  return css;
}

export function paragraphNodeAttrs(
  id: string,
  style: DocxParagraphStyle | undefined,
  baseFont = 'Calibri',
  baseSize = 11,
): ParagraphAttrs {
  return {
    id,
    style: style ?? null,
    listMarker: null,
    baseFont,
    baseSize,
  };
}

export function styleFromParagraphAttrs(attrs: Record<string, unknown>): DocxParagraphStyle | undefined {
  const style = attrs.style as DocxParagraphStyle | null | undefined;
  return style ?? undefined;
}

/* ---------- schema ---------- */

const runMark: MarkSpec = {
  attrs: {
    fontFamily: { default: null },
    fontSizePt: { default: null },
    color: { default: null },
    bold: { default: null },
    italic: { default: null },
    underline: { default: null },
    strike: { default: null },
    highlight: { default: null },
    shading: { default: null },
    superscript: { default: null },
    subscript: { default: null },
  },
  toDOM(mark) {
    return ['span', { style: runSpanStyleText(mark.attrs), 'data-run': '1' }, 0];
  },
};

const paragraph: NodeSpec = {
  content: 'inline*',
  group: 'block',
  attrs: {
    id: { default: null },
    style: { default: null },
    listMarker: { default: null },
    baseFont: { default: 'Calibri' },
    baseSize: { default: 11 },
  },
  parseDOM: [{ tag: 'p' }],
  toDOM(node) {
    const attrs = node.attrs as ParagraphAttrs;
    const css = paragraphCss(attrs);
    const domAttrs: Record<string, string> = { style: '', 'data-para-id': attrs.id ?? '' };
    for (const [key, value] of Object.entries(css)) {
      if (key.startsWith('--')) domAttrs.style += `${key}:${value};`;
      else domAttrs.style += `${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}:${value};`;
    }
    if (attrs.listMarker) domAttrs['data-list-marker'] = attrs.listMarker;
    return ['p', domAttrs, 0];
  },
};

const text: NodeSpec = {
  group: 'inline',
};

const image: NodeSpec = {
  inline: true,
  group: 'inline',
  atom: true,
  selectable: true,
  draggable: false,
  attrs: {
    id: { default: null },
    src: { default: null },
    mediaPath: { default: null },
    dataUrl: { default: null },
    widthIn: { default: 1 },
    heightIn: { default: 1 },
    alt: { default: null },
    placement: { default: 'inline' },
    xIn: { default: 0 },
    yIn: { default: 0 },
    relativeFromH: { default: 'margin' },
    relativeFromV: { default: 'margin' },
    wrap: { default: 'square' },
    rotationDeg: { default: 0 },
    crop: { default: null },
    borderColor: { default: null },
    borderWidthPt: { default: null },
  },
  parseDOM: [{ tag: 'img' }],
  toDOM(node) {
    const attrs = node.attrs;
    if (attrs.placement === 'anchor') {
      return ['span', { class: 'word-anchor-marker', 'data-anchor-id': attrs.id ?? '', contenteditable: 'false' }];
    }
    return [
      'img',
      {
        src: attrs.src ?? '',
        alt: attrs.alt ?? '',
        class: 'word-inline-image',
        style: `width:${Number(attrs.widthIn) * 96}px;height:${Number(attrs.heightIn) * 96}px;`,
      },
    ];
  },
};

const sectionBreak: NodeSpec = {
  atom: true,
  selectable: true,
  group: 'block',
  attrs: {
    id: { default: null },
    section: { default: null },
  },
  parseDOM: [{ tag: 'div[data-section-break]' }],
  toDOM() {
    return [
      'div',
      { class: 'word-section-break', 'data-section-break': '1', contenteditable: 'false' },
      ['span', { class: 'word-section-break-label' }, 'Section Break (Next Page)'],
    ];
  },
};

const baseTables = tableNodes({
  tableGroup: 'block',
  cellContent: 'block+',
  cellAttributes: {
    fill: { default: null },
    paddingTwips: { default: null },
    widthTwips: { default: null },
  },
});

const tableSpec: NodeSpec = {
  ...baseTables.table,
  attrs: {
    id: { default: null },
    borderColor: { default: null },
    borderSizePt: { default: null },
    cellPaddingTwips: { default: null },
    colWidths: { default: null },
  },
  toDOM(node) {
    const attrs = node.attrs;
    const style = [
      'width:100%',
      'border-collapse:collapse',
      `--word-table-border:${typeof attrs.borderColor === 'string' && attrs.borderColor ? attrs.borderColor : '#cbd5e1'}`,
      `--word-table-border-w:${Math.max(1, Number(attrs.borderSizePt ?? 0.75) * (96 / 72))}px`,
    ].join(';');
    // Real tables carry their own grid (`tblGrid`/`tcW`): without explicit columns,
    // `table-layout: fixed` divides the width evenly and a 3:1:1 table renders as 1:1:1.
    const colWidths = Array.isArray(attrs.colWidths)
      ? (attrs.colWidths as unknown[]).filter((w): w is number => typeof w === 'number' && Number.isFinite(w) && w > 0)
      : [];
    const domAttrs: Record<string, string> = { class: 'word-table', style };
    if (colWidths.length === 0) return ['table', domAttrs, ['tbody', 0]];
    return [
      'table',
      domAttrs,
      ['colgroup', {}, ...colWidths.map((w) => ['col', { style: `width:${twipsToPx(w)}px` }])],
      ['tbody', 0],
    ];
  },
};

function cellToDom(tag: 'td' | 'th') {
  return (node: { attrs: Record<string, unknown> }) => {
    const attrs = node.attrs;
    const styles: string[] = [];
    if (typeof attrs.fill === 'string' && attrs.fill) styles.push(`background:${attrs.fill}`);
    const padTwips =
      typeof attrs.paddingTwips === 'number'
        ? attrs.paddingTwips
        : typeof attrs.widthTwips === 'number' && attrs.widthTwips >= 0
          ? 108
          : 108;
    styles.push(`padding:${twipsToPx(typeof attrs.paddingTwips === 'number' ? attrs.paddingTwips : padTwips)}px 7px`);
    const domAttrs: Record<string, string> = {};
    if (typeof attrs.colspan === 'number' && attrs.colspan !== 1) domAttrs.colspan = String(attrs.colspan);
    if (typeof attrs.rowspan === 'number' && attrs.rowspan !== 1) domAttrs.rowspan = String(attrs.rowspan);
    if (styles.length > 0) domAttrs.style = styles.join(';');
    return [tag, domAttrs, 0];
  };
}

const tableCellSpec: NodeSpec = {
  ...baseTables.table_cell,
  toDOM: cellToDom('td') as unknown as NodeSpec['toDOM'],
};
const tableHeaderSpec: NodeSpec = {
  ...baseTables.table_header,
  toDOM: cellToDom('th') as unknown as NodeSpec['toDOM'],
};

export const wordSchema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph,
    text,
    image,
    sectionBreak,
    table: tableSpec,
    table_row: baseTables.table_row,
    table_cell: tableCellSpec,
    table_header: tableHeaderSpec,
  },
  marks: {
    [RUN_MARK]: runMark,
  },
});

/* ---------- image node attr helpers ---------- */

export function imageAttrsFromBase(base: DocxImageBase, src: string, id: string): Record<string, unknown> {
  return {
    id,
    src,
    mediaPath: base.mediaPath ?? null,
    dataUrl: base.dataUrl ?? null,
    widthIn: base.widthIn,
    heightIn: base.heightIn,
    alt: base.alt ?? null,
    placement: base.placement ?? 'inline',
    xIn: base.xIn ?? 0,
    yIn: base.yIn ?? 0,
    relativeFromH: base.relativeFromH ?? 'margin',
    relativeFromV: base.relativeFromV ?? 'margin',
    wrap: base.wrap ?? ('square' satisfies DocxImageWrap),
    rotationDeg: base.rotationDeg ?? 0,
    crop: base.crop ? { ...base.crop } : null,
    borderColor: base.borderColor ?? null,
    borderWidthPt: base.borderWidthPt ?? null,
  };
}

export function imageBaseFromAttrs(attrs: Record<string, unknown>): DocxImageBase {
  const base: DocxImageBase = {
    widthIn: Number(attrs.widthIn) || 1,
    heightIn: Number(attrs.heightIn) || 1,
  };
  if (typeof attrs.mediaPath === 'string' && attrs.mediaPath) base.mediaPath = attrs.mediaPath;
  if (typeof attrs.dataUrl === 'string' && attrs.dataUrl) base.dataUrl = attrs.dataUrl;
  if (typeof attrs.alt === 'string' && attrs.alt) base.alt = attrs.alt;
  if (attrs.placement === 'anchor') base.placement = 'anchor';
  else base.placement = 'inline';
  if (base.placement === 'anchor') {
    base.xIn = Number(attrs.xIn) || 0;
    base.yIn = Number(attrs.yIn) || 0;
    if (attrs.relativeFromH === 'page' || attrs.relativeFromH === 'column') base.relativeFromH = attrs.relativeFromH;
    else base.relativeFromH = 'margin';
    if (attrs.relativeFromV === 'page' || attrs.relativeFromV === 'paragraph') base.relativeFromV = attrs.relativeFromV;
    else base.relativeFromV = 'margin';
    const wrap = attrs.wrap;
    if (wrap === 'tight' || wrap === 'through' || wrap === 'topAndBottom' || wrap === 'behind' || wrap === 'square') {
      base.wrap = wrap;
    } else base.wrap = 'square';
  }
  if (Number(attrs.rotationDeg)) base.rotationDeg = Number(attrs.rotationDeg);
  if (attrs.crop && typeof attrs.crop === 'object') {
    const c = attrs.crop as { left?: number; top?: number; right?: number; bottom?: number };
    base.crop = { left: c.left ?? 0, top: c.top ?? 0, right: c.right ?? 0, bottom: c.bottom ?? 0 };
  }
  if (typeof attrs.borderColor === 'string' && attrs.borderColor) base.borderColor = attrs.borderColor;
  if (typeof attrs.borderWidthPt === 'number' && attrs.borderWidthPt > 0) base.borderWidthPt = attrs.borderWidthPt;
  return base;
}

export { HIGHLIGHT_COLORS };
