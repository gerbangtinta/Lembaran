/**
 * Headless OOXML `.docx` parser over `OpcPackage`.
 *
 * Lazily opens the ZIP Central Directory (zero media decompression on open) and parses
 * `word/document.xml`, `word/styles.xml`, `word/numbering.xml`, referenced headers/footers and
 * table properties into the canonical `DocxModel`.
 *
 * Style resolution: the paragraph's style chain (basedOn → docDefaults) is resolved once and
 * attached as `style.inherited`, so layout shows the document's real formatting while the saved
 * XML keeps the original style references instead of flattened direct formatting.
 */

import { OpcPackage, emuToIn, parseSrcRectXml, readAttr, twipsToPt, unescapeXml } from '@lembaran/ooxml';
import {
  DEFAULT_DOCX_MARGINS,
  type DocxAlign,
  type DocxBlock,
  type DocxHeaderFooter,
  type DocxHeadingLevel,
  type DocxAnchorRelativeFromH,
  type DocxAnchorRelativeFromV,
  type DocxImageBase,
  type DocxImageBlock,
  type DocxImageWrap,
  type DocxMargins,
  type DocxModel,
  type DocxParagraphBlock,
  type DocxParagraphStyle,
  type DocxRun,
  type DocxRunStyle,
  type DocxSectionSpec,
  type DocxSpacing,
  type DocxTabStop,
  type DocxTableBlock,
  type DocxTableCell,
  type DocxTableRow,
} from './model';

/* ---------- shared tag helpers ---------- */

function parseRelsMap(relsXml: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!relsXml) return map;
  const re = /<Relationship\b([^>]*)\/?>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(relsXml)) !== null) {
    const id = readAttr(m[1]!, 'Id');
    const target = readAttr(m[1]!, 'Target');
    if (id && target) map.set(id, target);
  }
  return map;
}

function resolveRelTarget(target: string): string {
  const clean = target.replace(/^\/+/, '');
  return clean.startsWith('word/') ? clean : `word/${clean}`;
}

function parseIntAttr(xml: string, tag: string, attr: string): number | undefined {
  const header = xml.match(new RegExp(`<${tag}\\b([^>]*)\\/?>`))?.[1];
  if (!header) return undefined;
  const value = Number(readAttr(header, attr));
  return Number.isFinite(value) ? value : undefined;
}

/* ---------- run properties ---------- */

function parseRunStyleFromRPr(rPr: string): DocxRunStyle {
  const style: DocxRunStyle = {};
  if (!rPr) return style;

  const rFonts = rPr.match(/<w:rFonts\b([^>]*)\/?>/)?.[1];
  if (rFonts) {
    const family = readAttr(rFonts, 'w:ascii') ?? readAttr(rFonts, 'w:hAnsi');
    if (family) style.fontFamily = family;
  }

  if (/<w:b\s+w:val="0"/.test(rPr)) style.bold = false;
  else if (/<w:b(?:\s|\/|>)/.test(rPr)) style.bold = true;
  if (/<w:i\s+w:val="0"/.test(rPr)) style.italic = false;
  else if (/<w:i(?:\s|\/|>)/.test(rPr)) style.italic = true;
  if (/<w:u\s+w:val="none"/.test(rPr)) style.underline = false;
  else if (/<w:u\b/.test(rPr)) style.underline = true;
  if (/<w:strike\s+w:val="0"/.test(rPr)) style.strike = false;
  else if (/<w:strike(?:\s|\/|>)/.test(rPr)) style.strike = true;

  const vert = rPr.match(/<w:vertAlign\b([^>]*)\/?>/)?.[1];
  if (vert) {
    const val = readAttr(vert, 'w:val');
    if (val === 'superscript') style.superscript = true;
    else if (val === 'subscript') style.subscript = true;
  }

  const colorTag = rPr.match(/<w:color\b([^>]*)\/?>/)?.[1];
  if (colorTag) {
    const val = readAttr(colorTag, 'w:val');
    if (val && val !== 'auto') style.color = `#${val}`;
  }
  const szTag = rPr.match(/<w:sz\b([^>]*)\/?>/)?.[1];
  if (szTag) {
    const val = Number(readAttr(szTag, 'w:val'));
    if (Number.isFinite(val) && val > 0) style.fontSizePt = val / 2;
  }
  const hlTag = rPr.match(/<w:highlight\b([^>]*)\/?>/)?.[1];
  if (hlTag) {
    const val = readAttr(hlTag, 'w:val');
    if (val && val !== 'none') style.highlight = val;
  }
  const shdTag = rPr.match(/<w:shd\b([^>]*)\/?>/)?.[1];
  if (shdTag) {
    const fill = readAttr(shdTag, 'w:fill');
    if (fill && fill !== 'auto') style.shading = `#${fill}`;
  }
  const spacingTag = rPr.match(/<w:spacing\b([^>]*)\/?>/)?.[1];
  if (spacingTag) {
    const val = Number(readAttr(spacingTag, 'w:val'));
    if (Number.isFinite(val) && val !== 0) style.letterSpacingPt = twipsToPt(val);
  }
  return style;
}

function parseRun(runXml: string): DocxRun | null {
  const rPr = runXml.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/)?.[1] ?? '';
  const style = parseRunStyleFromRPr(rPr);

  const textParts: string[] = [];
  const tokenRe =
    /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:(?:br|cr)\b([^>]*)\/?>|<w:noBreakHyphen\s*\/>/g;
  let tm: RegExpExecArray | null;
  while ((tm = tokenRe.exec(runXml)) !== null) {
    const token = tm[0];
    if (token.startsWith('<w:t')) textParts.push(unescapeXml(tm[1] ?? ''));
    else if (token.startsWith('<w:tab')) textParts.push('\t');
    else if (token.startsWith('<w:noBreakHyphen')) textParts.push('-');
    else if (!/w:type="page"/.test(tm[2] ?? '')) textParts.push(' ');
  }
  const text = textParts.join('');
  if (text.length === 0) return null;
  return Object.keys(style).length > 0 ? { text, style } : { text };
}

/**
 * Runs in document order, turning OOXML fields into `DocxRun.field` runs:
 *  - simple fields `<w:fldSimple w:instr=" PAGE ">…</w:fldSimple>` are expanded to the complex form;
 *  - complex fields (`fldChar begin` → `instrText` → `separate` → result → `end`) attach the field
 *    kind to the result run, so `PAGE`/`NUMPAGES` resolve per page instead of freezing at "1".
 */
function parseRunsWithFields(pXml: string, baseId: string, rels: Map<string, string>): DocxRun[] {
  const normalized = pXml.replace(/<w:fldSimple\b([^>]*)>([\s\S]*?)<\/w:fldSimple>/g, (_all, attrs: string, inner: string) => {
    const instr = readAttr(attrs, 'w:instr') ?? '';
    return (
      `<w:r><w:fldChar w:fldCharType="begin"/></w:r>` +
      `<w:r><w:instrText xml:space="preserve">${instr}</w:instrText></w:r>` +
      `<w:r><w:fldChar w:fldCharType="separate"/></w:r>` +
      `${inner}` +
      `<w:r><w:fldChar w:fldCharType="end"/></w:r>`
    );
  });

  const runs: DocxRun[] = [];
  const rRe = /<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g;
  let rm: RegExpExecArray | null;
  let state: 'none' | 'instr' | 'result' = 'none';
  let instrText = '';
  let fieldType: DocxRun['field'] | undefined;

  const kindOf = (instr: string): DocxRun['field'] | undefined => {
    if (/\bNUMPAGES\b/.test(instr)) return 'NUMPAGES';
    if (/\bPAGE\b/.test(instr)) return 'PAGE';
    return undefined;
  };

  while ((rm = rRe.exec(normalized)) !== null) {
    const body = rm[1]!;
    if (body.includes('<w:fldChar')) {
      const type = readAttr(body.match(/<w:fldChar\b([^>]*)\/?>/)?.[1] ?? '', 'w:fldCharType');
      if (type === 'begin') {
        state = 'instr';
        instrText = '';
        fieldType = undefined;
      } else if (type === 'separate') {
        state = 'result';
        fieldType = kindOf(instrText);
      } else if (type === 'end') {
        state = 'none';
        fieldType = undefined;
      }
      continue;
    }
    if (state === 'instr') {
      for (const m of body.matchAll(/<w:instrText\b[^>]*>([\s\S]*?)<\/w:instrText>/g)) {
        instrText += unescapeXml(m[1] ?? '');
      }
      continue;
    }
    if (body.includes('<w:drawing>') && body.includes('<a:blip')) {
      const geometry = drawingGeometry(body, rels);
      runs.push({
        text: '',
        image: { ...geometry, id: `${baseId}-inline-${runs.length}` },
      });
    }
    const parsed = parseRun(body);
    if (!parsed) continue;
    if (state === 'result' && fieldType) parsed.field = fieldType;
    runs.push(parsed);
  }
  return runs;
}

/* ---------- paragraph properties ---------- */

interface ParsedParaProps {
  style: DocxParagraphStyle;
  numId?: number;
  ilvl?: number;
  tabsXml?: string;
  indXml?: string;
}

function parseSpacingTag(spcTag: string): DocxSpacing {
  const before = readAttr(spcTag, 'w:before');
  const after = readAttr(spcTag, 'w:after');
  const line = readAttr(spcTag, 'w:line');
  const lineRule = (readAttr(spcTag, 'w:lineRule') ?? 'auto') as 'auto' | 'exact' | 'atLeast';
  return {
    ...(before !== undefined ? { beforePt: twipsToPt(Number(before)) } : {}),
    ...(after !== undefined ? { afterPt: twipsToPt(Number(after)) } : {}),
    ...(line !== undefined
      ? { line: lineRule === 'auto' ? Number(line) / 240 : twipsToPt(Number(line)), lineRule }
      : {}),
  };
}

function parseParagraphProps(pPr: string): ParsedParaProps {
  const style: DocxParagraphStyle = {};
  const pStyleTag = pPr.match(/<w:pStyle\b([^>]*)\/?>/)?.[1];
  const styleVal = pStyleTag ? readAttr(pStyleTag, 'w:val') : undefined;
  if (styleVal) {
    const hm = /^Heading([1-6])$/i.exec(styleVal);
    if (hm) style.heading = Number(hm[1]) as DocxHeadingLevel;
    style.styleId = styleVal as DocxParagraphStyle['styleId'];
  }

  if (/<w:keepNext(?:\s|\/|>)/.test(pPr) && !/<w:keepNext\s+w:val="0"/.test(pPr)) style.keepNext = true;
  if (/<w:keepLines(?:\s|\/|>)/.test(pPr) && !/<w:keepLines\s+w:val="0"/.test(pPr)) style.keepLines = true;
  if (/<w:pageBreakBefore(?:\s|\/|>)/.test(pPr) && !/<w:pageBreakBefore\s+w:val="0"/.test(pPr)) {
    style.pageBreakBefore = true;
  }
  if (/<w:widowControl\s+w:val="0"/.test(pPr)) style.widowControl = false;

  const jcTag = pPr.match(/<w:jc\b([^>]*)\/?>/)?.[1];
  const jcVal = jcTag ? readAttr(jcTag, 'w:val') : undefined;
  if (jcVal) {
    const mapped = jcVal === 'both' ? 'justify' : jcVal === 'start' ? 'left' : jcVal === 'end' ? 'right' : jcVal;
    if (mapped === 'left' || mapped === 'center' || mapped === 'right' || mapped === 'justify') {
      style.align = mapped as DocxAlign;
    }
  }

  const spcTag = pPr.match(/<w:spacing\b([^>]*)\/?>/)?.[1];
  if (spcTag) style.spacing = parseSpacingTag(spcTag);

  const shdTag = pPr.match(/<w:shd\b([^>]*)\/?>/)?.[1];
  if (shdTag) {
    const fill = readAttr(shdTag, 'w:fill');
    if (fill && fill !== 'auto') style.shading = `#${fill}`;
  }

  const indTag = pPr.match(/<w:ind\b([^>]*)\/?>/)?.[1];
  const tabsXml = pPr.match(/<w:tabs>([\s\S]*?)<\/w:tabs>/)?.[1];
  const ruler: NonNullable<DocxParagraphStyle['ruler']> = {};
  if (indTag) {
    const left = readAttr(indTag, 'w:left') ?? readAttr(indTag, 'w:start');
    const right = readAttr(indTag, 'w:right') ?? readAttr(indTag, 'w:end');
    const firstLine = readAttr(indTag, 'w:firstLine');
    const hanging = readAttr(indTag, 'w:hanging');
    if (left !== undefined) ruler.leftIndentTwips = Number(left);
    if (right !== undefined) ruler.rightIndentTwips = Number(right);
    if (firstLine !== undefined && Number(firstLine) > 0) ruler.firstLineTwips = Number(firstLine);
    if (hanging !== undefined && Number(hanging) > 0) ruler.hangingTwips = Number(hanging);
  }
  if (tabsXml) {
    const tabs: DocxTabStop[] = [];
    const tabRe = /<w:tab\b([^>]*)\/?>/g;
    let tm: RegExpExecArray | null;
    while ((tm = tabRe.exec(tabsXml)) !== null) {
      const pos = Number(readAttr(tm[1]!, 'w:pos'));
      const align = (readAttr(tm[1]!, 'w:val') ?? 'left') as DocxTabStop['align'];
      const leader = readAttr(tm[1]!, 'w:leader') as DocxTabStop['leader'];
      if (Number.isFinite(pos)) tabs.push({ positionTwips: pos, align, ...(leader ? { leader } : {}) });
    }
    if (tabs.length > 0) ruler.tabs = tabs;
  }
  if (Object.keys(ruler).length > 0) style.ruler = ruler;

  let numId: number | undefined;
  let ilvl: number | undefined;
  const numPr = pPr.match(/<w:numPr>([\s\S]*?)<\/w:numPr>/)?.[1];
  if (numPr) {
    ilvl = Number(readAttr(numPr.match(/<w:ilvl\b([^>]*)\/?>/)?.[1] ?? '', 'w:val')) || 0;
    numId = Number(readAttr(numPr.match(/<w:numId\b([^>]*)\/?>/)?.[1] ?? '', 'w:val')) || 0;
    if (numId === 0) numId = undefined;
  }

  return { style, numId, ilvl, tabsXml, indXml: indTag };
}

function mergeParaProps(base: ParsedParaProps | undefined, over: ParsedParaProps): ParsedParaProps {
  if (!base) return over;
  const style: DocxParagraphStyle = { ...base.style, ...over.style };
  if (base.style.spacing || over.style.spacing) {
    style.spacing = { ...(base.style.spacing ?? {}), ...(over.style.spacing ?? {}) };
  }
  if (base.style.ruler || over.style.ruler) {
    const ruler = { ...(base.style.ruler ?? {}), ...(over.style.ruler ?? {}) };
    if (over.style.ruler?.tabs) ruler.tabs = over.style.ruler.tabs;
    else if (base.style.ruler?.tabs) ruler.tabs = base.style.ruler.tabs;
    style.ruler = ruler;
  }
  return {
    style,
    numId: over.numId ?? base.numId,
    ilvl: over.ilvl ?? base.ilvl,
    tabsXml: over.tabsXml ?? base.tabsXml,
    indXml: over.indXml ?? base.indXml,
  };
}

/* ---------- styles.xml ---------- */

interface StyleDef {
  id: string;
  type: string;
  name?: string;
  basedOn?: string;
  default?: boolean;
  pPrXml: string;
  rPrXml: string;
}

interface StyleTable {
  defaultRun: DocxRunStyle;
  defaultPara: ParsedParaProps;
  styles: Map<string, StyleDef>;
  defaultParagraphId?: string;
  resolve(id: string | undefined): { para: ParsedParaProps; run: DocxRunStyle; heading?: DocxHeadingLevel; styleId?: string };
}

function parseStyles(stylesXml: string | null): StyleTable {
  const styles = new Map<string, StyleDef>();
  let defaultRun: DocxRunStyle = {};
  let defaultPara: ParsedParaProps = { style: {} };
  let defaultParagraphId: string | undefined;

  if (stylesXml) {
    const rPrDefault = stylesXml.match(/<w:rPrDefault>([\s\S]*?)<\/w:rPrDefault>/)?.[1];
    if (rPrDefault) {
      const rPr = rPrDefault.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/)?.[1] ?? rPrDefault;
      defaultRun = parseRunStyleFromRPr(rPr);
    }
    const pPrDefault = stylesXml.match(/<w:pPrDefault>([\s\S]*?)<\/w:pPrDefault>/)?.[1];
    if (pPrDefault) {
      const pPr = pPrDefault.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/)?.[1] ?? pPrDefault;
      defaultPara = parseParagraphProps(pPr);
    }

    const styleRe = /<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g;
    let sm: RegExpExecArray | null;
    while ((sm = styleRe.exec(stylesXml)) !== null) {
      const attrs = sm[1]!;
      const body = sm[2]!;
      const id = readAttr(attrs, 'w:styleId');
      if (!id) continue;
      const type = readAttr(attrs, 'w:type') ?? 'paragraph';
      const name = body.match(/<w:name\b([^>]*)\/?>/)?.[1];
      const basedOn = body.match(/<w:basedOn\b([^>]*)\/?>/)?.[1];
      const isDefault = readAttr(attrs, 'w:default') === '1' || readAttr(attrs, 'w:default') === 'true';
      const pPrMatch = body.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/);
      const rPrMatch = body.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/);
      styles.set(id, {
        id,
        type,
        ...(name ? { name: readAttr(name, 'w:val') } : {}),
        ...(basedOn ? { basedOn: readAttr(basedOn, 'w:val') } : {}),
        ...(isDefault ? { default: true } : {}),
        pPrXml: pPrMatch?.[1] ?? '',
        rPrXml: rPrMatch?.[1] ?? '',
      });
      if (isDefault && type === 'paragraph' && !defaultParagraphId) defaultParagraphId = id;
    }
  }

  const resolve = (id: string | undefined) => {
    const chain: StyleDef[] = [];
    const seen = new Set<string>();
    let cursor = id && styles.has(id) ? id : defaultParagraphId;
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const def = styles.get(cursor);
      if (!def) break;
      chain.unshift(def);
      cursor = def.basedOn;
    }

    let para: ParsedParaProps = {
      style: {
        ...defaultPara.style,
        ...(defaultPara.style.spacing ? { spacing: { ...defaultPara.style.spacing } } : {}),
        ...(defaultPara.style.ruler ? { ruler: { ...defaultPara.style.ruler } } : {}),
      },
      ...(defaultPara.numId !== undefined ? { numId: defaultPara.numId } : {}),
      ...(defaultPara.ilvl !== undefined ? { ilvl: defaultPara.ilvl } : {}),
    };
    let run: DocxRunStyle = { ...defaultRun };
    let heading: DocxHeadingLevel | undefined;
    let resolvedStyleId: string | undefined;

    for (const def of chain) {
      if (def.pPrXml) {
        const parsed = parseParagraphProps(def.pPrXml);
        para = mergeParaProps(para, parsed);
        const outline = parseIntAttr(def.pPrXml, 'w:outlineLvl', 'w:val');
        if (outline !== undefined && outline >= 0 && outline <= 5) heading = (outline + 1) as DocxHeadingLevel;
      }
      if (def.rPrXml) run = { ...run, ...parseRunStyleFromRPr(def.rPrXml) };
      resolvedStyleId = def.id;
      const nameMatch = def.name ? /^heading\s*([1-6])$/i.exec(def.name) : null;
      if (nameMatch) heading = Number(nameMatch[1]) as DocxHeadingLevel;
      const idMatch = /^Heading([1-6])$/i.exec(def.id);
      if (idMatch) heading = Number(idMatch[1]) as DocxHeadingLevel;
    }

    // a non-heading style that sits on a heading's chain keeps the heading level; a later non-heading
    // style does not clear it (Word's Title/Subtitle are distinct styles, handled by name below)
    return { para, run, heading, styleId: resolvedStyleId };
  };

  return { defaultRun, defaultPara, styles, defaultParagraphId, resolve };
}

/* ---------- numbering.xml ---------- */

interface NumberingLevel {
  kind: 'bullet' | 'numbered';
  numFmt?: string;
  leftTwips?: number;
  hangingTwips?: number;
  firstLineTwips?: number;
}

interface NumberingTable {
  lookup(numId: number, ilvl: number): NumberingLevel | undefined;
}

function parseNumbering(xml: string | null): NumberingTable {
  const levels = new Map<string, Map<number, NumberingLevel>>();
  const numToAbstract = new Map<number, string>();
  if (xml) {
    const absRe = /<w:abstractNum\b([^>]*)>([\s\S]*?)<\/w:abstractNum>/g;
    let am: RegExpExecArray | null;
    while ((am = absRe.exec(xml)) !== null) {
      const absId = readAttr(am[1]!, 'w:abstractNumId');
      if (absId === undefined) continue;
      const lvlMap = new Map<number, NumberingLevel>();
      const lvlRe = /<w:lvl\b([^>]*)>([\s\S]*?)<\/w:lvl>/g;
      let lm: RegExpExecArray | null;
      while ((lm = lvlRe.exec(am[2]!)) !== null) {
        const ilvl = Number(readAttr(lm[1]!, 'w:ilvl')) || 0;
        const body = lm[2]!;
        const numFmt = body.match(/<w:numFmt\b([^>]*)\/?>/)?.[1];
        const fmt = numFmt ? readAttr(numFmt, 'w:val') : undefined;
        const pPr = body.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/)?.[1] ?? '';
        const ind = pPr.match(/<w:ind\b([^>]*)\/?>/)?.[1] ?? '';
        const left = Number(readAttr(ind, 'w:left'));
        const hanging = Number(readAttr(ind, 'w:hanging'));
        const firstLine = Number(readAttr(ind, 'w:firstLine'));
        lvlMap.set(ilvl, {
          kind: fmt === 'bullet' ? 'bullet' : 'numbered',
          ...(fmt ? { numFmt: fmt } : {}),
          ...(Number.isFinite(left) ? { leftTwips: left } : {}),
          ...(Number.isFinite(hanging) && hanging > 0 ? { hangingTwips: hanging } : {}),
          ...(Number.isFinite(firstLine) && firstLine > 0 ? { firstLineTwips: firstLine } : {}),
        });
      }
      levels.set(absId, lvlMap);
    }

    const numRe = /<w:num\b([^>]*)>([\s\S]*?)<\/w:num>/g;
    let nm: RegExpExecArray | null;
    while ((nm = numRe.exec(xml)) !== null) {
      const numId = Number(readAttr(nm[1]!, 'w:numId'));
      const abs = nm[2]!.match(/<w:abstractNumId\b([^>]*)\/?>/)?.[1];
      const absId = abs ? readAttr(abs, 'w:val') : undefined;
      if (Number.isFinite(numId) && absId) numToAbstract.set(numId, absId);
    }
  }

  return {
    lookup(numId, ilvl) {
      const absId = numToAbstract.get(numId);
      if (!absId) {
        // OOXML files created without numbering.xml still use numId 1 (bullet) and 2 (numbered).
        if (numId === 1 || numId === 2) return { kind: numId === 2 ? 'numbered' : 'bullet' };
        return undefined;
      }
      return levels.get(absId)?.get(ilvl) ?? levels.get(absId)?.get(0);
    },
  };
}

function headingFromStyleId(styleId: string | undefined): DocxHeadingLevel | undefined {
  const match = styleId ? /^Heading([1-6])$/i.exec(styleId) : null;
  return match ? (Number(match[1]) as DocxHeadingLevel) : undefined;
}

/* ---------- sections, headers, footers ---------- */

function parseSectPr(sectXml: string): DocxSectionSpec {
  const pgSz = sectXml.match(/<w:pgSz\b([^>]*)\/?>/)?.[1] ?? '';
  const w = Number(readAttr(pgSz, 'w:w')) || 11_906;
  const h = Number(readAttr(pgSz, 'w:h')) || 16_838;
  const orientAttr = readAttr(pgSz, 'w:orient');
  const orientation: 'portrait' | 'landscape' = orientAttr === 'landscape' || w > h ? 'landscape' : 'portrait';

  const pgMar = sectXml.match(/<w:pgMar\b([^>]*)\/?>/)?.[1] ?? '';
  const margins: DocxMargins = {
    topTwips: Number(readAttr(pgMar, 'w:top')) || DEFAULT_DOCX_MARGINS.topTwips,
    rightTwips: Number(readAttr(pgMar, 'w:right')) || DEFAULT_DOCX_MARGINS.rightTwips,
    bottomTwips: Number(readAttr(pgMar, 'w:bottom')) || DEFAULT_DOCX_MARGINS.bottomTwips,
    leftTwips: Number(readAttr(pgMar, 'w:left')) || DEFAULT_DOCX_MARGINS.leftTwips,
    headerTwips: Number(readAttr(pgMar, 'w:header')) || 720,
    footerTwips: Number(readAttr(pgMar, 'w:footer')) || 720,
    gutterTwips: Number(readAttr(pgMar, 'w:gutter')) || 0,
    ...(/<w:mirrorMargins\b/.test(sectXml) ? { mirrored: true } : {}),
  };

  const typeTag = sectXml.match(/<w:type\b([^>]*)\/?>/)?.[1];
  const breakType = (typeTag ? readAttr(typeTag, 'w:val') : undefined) as DocxSectionSpec['breakType'];
  const differentFirstPage = /<w:titlePg\b/.test(sectXml) || undefined;

  const colsTag = sectXml.match(/<w:cols\b([^>]*)\/?>/)?.[1];
  const colNum = colsTag ? Number(readAttr(colsTag, 'w:num')) : 1;
  const columns =
    colNum === 2 || colNum === 3
      ? {
          count: colNum as 2 | 3,
          spaceTwips: Number(readAttr(colsTag!, 'w:space')) || 720,
          separator: readAttr(colsTag!, 'w:sep') === '1',
        }
      : undefined;

  return {
    paper: { widthTwips: w, heightTwips: h },
    orientation,
    margins,
    ...(columns ? { columns } : {}),
    breakType,
    differentFirstPage,
  };
}

interface RefEntry {
  kind: 'header' | 'footer';
  type: 'default' | 'first' | 'even';
  id: string;
}

function parseSectRefs(sectXml: string): RefEntry[] {
  const refs: RefEntry[] = [];
  const re = /<w:(header|footer)Reference\b([^>]*)\/?>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sectXml)) !== null) {
    const type = readAttr(m[2]!, 'w:type');
    const id = readAttr(m[2]!, 'r:id');
    if (!id || (type !== 'default' && type !== 'first' && type !== 'even')) continue;
    refs.push({ kind: m[1] as 'header' | 'footer', type, id });
  }
  return refs;
}

async function loadHeaderFooterRefs(
  sectXml: string,
  pkg: OpcPackage,
  rels: Map<string, string>,
  styles: StyleTable,
  numbering: NumberingTable,
): Promise<{ headers?: DocxHeaderFooter; footers?: DocxHeaderFooter }> {
  const refs = parseSectRefs(sectXml);
  if (refs.length === 0) return {};
  const headers: DocxHeaderFooter = {};
  const footers: DocxHeaderFooter = {};
  for (const ref of refs) {
    const target = rels.get(ref.id);
    if (!target) continue;
    const xml = await pkg.readText(resolveRelTarget(target).replace(/\/+$/, ''));
    if (!xml) continue;
    const slot = ref.type === 'default' ? 'default' : ref.type === 'first' ? 'firstPage' : 'evenPage';
    const paras = parseBlocksFromContainer(xml, `${ref.kind}-${slot}`, rels, styles, numbering).filter(
      (b): b is DocxParagraphBlock => b.kind === 'paragraph',
    );
    if (ref.kind === 'header') headers[slot] = paras;
    else footers[slot] = paras;
  }
  return {
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
    ...(Object.keys(footers).length > 0 ? { footers } : {}),
  };
}

/* ---------- paragraphs, tables, drawings ---------- */

function drawingGeometry(pXml: string, rels: Map<string, string>): DocxImageBase {
  const extent = pXml.match(/<wp:extent\b([^>]*)\/?>/)?.[1] ?? '';
  const cx = Number(readAttr(extent, 'cx')) || 1_828_800;
  const cy = Number(readAttr(extent, 'cy')) || 1_371_600;
  const blip = pXml.match(/<a:blip\b([^>]*)\/?>/)?.[1] ?? '';
  const rId = readAttr(blip, 'r:embed');
  const relTarget = rId ? rels.get(rId) : undefined;
  const mediaPath = relTarget ? resolveRelTarget(relTarget) : undefined;
  const crop = parseSrcRectXml(pXml);
  const docPr = pXml.match(/<wp:docPr\b([^>]*)\/?>/)?.[1] ?? '';
  const alt = readAttr(docPr, 'descr') || readAttr(docPr, 'name') || undefined;
  const placement: 'inline' | 'anchor' = pXml.includes('<wp:anchor') ? 'anchor' : 'inline';

  const readAxisOffset = (axis: 'H' | 'V'): number => {
    const block = pXml.match(new RegExp(`<wp:position${axis}\\b[^>]*>([\\s\\S]*?)<\\/wp:position${axis}>`))?.[1];
    if (!block) return 0;
    const offset = block.match(/<wp:posOffset>\s*(-?\d+)\s*<\/wp:posOffset>/)?.[1];
    return offset ? emuToIn(Number(offset)) : 0;
  };
  const readRelativeFrom = (axis: 'H' | 'V'): string | undefined => {
    const header = pXml.match(new RegExp(`<wp:position${axis}\\b([^>]*)>`))?.[1];
    return header ? readAttr(header, 'relativeFrom') : undefined;
  };

  let relativeFromH: DocxAnchorRelativeFromH | undefined;
  let relativeFromV: DocxAnchorRelativeFromV | undefined;
  if (placement === 'anchor') {
    const rh = readRelativeFrom('H');
    relativeFromH = rh === 'page' || rh === 'column' ? rh : 'margin';
    const rv = readRelativeFrom('V');
    relativeFromV = rv === 'page' || rv === 'paragraph' ? rv : 'margin';
  }

  let wrap: DocxImageWrap | undefined;
  if (placement === 'anchor') {
    const anchorHeader = pXml.match(/<wp:anchor\b([^>]*)>/)?.[1] ?? '';
    const behind = readAttr(anchorHeader, 'behindDoc') === '1';
    if (behind || pXml.includes('<wp:wrapNone')) wrap = 'behind';
    else if (pXml.includes('<wp:wrapTopAndBottom')) wrap = 'topAndBottom';
    else if (pXml.includes('<wp:wrapTight')) wrap = 'tight';
    else if (pXml.includes('<wp:wrapThrough')) wrap = 'through';
    else wrap = 'square';
  }

  const xfrm = pXml.match(/<a:xfrm\b([^>]*)>/)?.[1];
  const rotAttr = xfrm ? readAttr(xfrm, 'rot') : undefined;
  const rotationDeg = rotAttr ? Number(rotAttr) / 60_000 : undefined;

  let borderColor: string | undefined;
  let borderWidthPt: number | undefined;
  const ln = pXml.match(/<a:ln\b([^>]*)>([\s\S]*?)<\/a:ln>/);
  if (ln) {
    const wEmu = Number(readAttr(ln[1]!, 'w'));
    const color = ln[2]!.match(/<a:srgbClr\b([^>]*)\/?>/)?.[1];
    const val = color ? readAttr(color, 'val') : undefined;
    if (wEmu > 0 && val) {
      borderWidthPt = wEmu / 12_700;
      borderColor = `#${val}`;
    }
  }

  return {
    ...(mediaPath ? { mediaPath } : {}),
    widthIn: emuToIn(cx),
    heightIn: emuToIn(cy),
    ...(alt ? { alt } : {}),
    placement,
    ...(placement === 'anchor'
      ? {
          xIn: readAxisOffset('H'),
          yIn: readAxisOffset('V'),
          ...(relativeFromH ? { relativeFromH } : {}),
          ...(relativeFromV ? { relativeFromV } : {}),
          ...(wrap ? { wrap } : {}),
        }
      : {}),
    ...(rotationDeg ? { rotationDeg } : {}),
    ...(crop ? { crop } : {}),
    ...(borderColor && borderWidthPt ? { borderColor, borderWidthPt } : {}),
  };
}

function parseDrawing(pXml: string, id: string, rels: Map<string, string>): DocxImageBlock {
  return { kind: 'image', id, ...drawingGeometry(pXml, rels) };
}

interface ParseContext {
  rels: Map<string, string>;
  styles: StyleTable;
  numbering: NumberingTable;
}

function parseParagraph(pXml: string, id: string, ctx: ParseContext): DocxBlock {
  if (pXml.includes('<w:drawing>') && pXml.includes('<a:blip')) {
    // A paragraph that is only a drawing stays a block picture (keeps existing ids/tests);
    // text mixed with inline pictures parses as runs where the picture is an inline image run.
    const withoutDrawings = pXml.replace(/<w:drawing>[\s\S]*?<\/w:drawing>/g, '');
    const otherText = parseRunsWithFields(withoutDrawings, id, ctx.rels)
      .map((r) => r.text)
      .join('')
      .trim();
    if (otherText.length === 0) return parseDrawing(pXml, id, ctx.rels);
  }

  const pPr = pXml.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/)?.[1] ?? '';
  // Word writes rsid attributes on the tag (`<w:sectPr w:rsidR="…">`) — the tag itself is not bare
  const sectMatch = pPr.match(/<w:sectPr[^>]*>([\s\S]*?)<\/w:sectPr>/);
  if (sectMatch) {
    return { kind: 'sectionBreak', id, section: parseSectPr(sectMatch[1]!) };
  }

  const explicit = parseParagraphProps(pPr);
  const style: DocxParagraphStyle = { ...explicit.style };
  if (/<w:br\s+w:type="page"/.test(pXml)) style.pageBreakAfter = true;
  if (/<w:lastRenderedPageBreak\b/.test(pXml)) style.hadWordPageBreak = true;

  // Resolve the style chain from the paragraph's pStyle (or the document's default paragraph style).
  const requestedStyleId = explicit.style.styleId as string | undefined;
  const resolved = ctx.styles.resolve(requestedStyleId);

  // Heading: explicit HeadingN wins, else the style chain's outline level / style name.
  const heading = headingFromStyleId(requestedStyleId) ?? resolved.heading;
  if (heading && !style.heading) style.heading = heading;

  // Numbering: explicit numPr wins, else inherited from the style chain.
  const numId = explicit.numId ?? resolved.para.numId;
  const ilvl = explicit.ilvl ?? resolved.para.ilvl ?? 0;
  if (numId !== undefined) {
    const level = ctx.numbering.lookup(numId, ilvl);
    style.list = { kind: level?.kind ?? (numId === 2 ? 'numbered' : 'bullet'), level: ilvl };
    const numRuler: NonNullable<DocxParagraphStyle['ruler']> = {};
    if (level?.leftTwips !== undefined) numRuler.leftIndentTwips = level.leftTwips;
    if (level?.hangingTwips !== undefined) numRuler.hangingTwips = level.hangingTwips;
    else if (level?.firstLineTwips !== undefined) numRuler.firstLineTwips = level.firstLineTwips;
    if (Object.keys(numRuler).length > 0) {
      resolved.para.style.ruler = { ...numRuler, ...(resolved.para.style.ruler ?? {}) };
      resolved.para.style.ruler.leftIndentTwips ??= numRuler.leftIndentTwips;
    }
  }

  // Inherited paragraph formatting (never written back; layout merges it with the explicit style).
  const inheritedPara = resolved.para.style;
  const inherited: NonNullable<DocxParagraphStyle['inherited']> = {};
  if (
    inheritedPara.align ||
    inheritedPara.spacing ||
    inheritedPara.ruler ||
    inheritedPara.keepNext ||
    inheritedPara.keepLines
  ) {
    inherited.paragraph = {
      ...(inheritedPara.align ? { align: inheritedPara.align } : {}),
      ...(inheritedPara.spacing ? { spacing: { ...inheritedPara.spacing } } : {}),
      ...(inheritedPara.ruler ? { ruler: { ...inheritedPara.ruler } } : {}),
      ...(inheritedPara.keepNext ? { keepNext: true } : {}),
      ...(inheritedPara.keepLines ? { keepLines: true } : {}),
    };
  }
  if (Object.keys(resolved.run).length > 0) {
    inherited.run = { ...resolved.run };
  }
  if (Object.keys(inherited).length > 0) style.inherited = inherited;

  const runs = parseRunsWithFields(pXml, id, ctx.rels);

  return {
    kind: 'paragraph',
    id,
    runs,
    ...(Object.keys(style).length > 0 ? { style } : {}),
  };
}

function parseTable(tblXml: string, id: string, ctx: ParseContext): DocxTableBlock {
  const colWidthsTwips: number[] = [];
  const gridRe = /<w:gridCol\b([^>]*)\/?>/g;
  let gm: RegExpExecArray | null;
  while ((gm = gridRe.exec(tblXml)) !== null) {
    const w = Number(readAttr(gm[1]!, 'w:w'));
    if (Number.isFinite(w) && w > 0) colWidthsTwips.push(w);
  }

  const tblPr = tblXml.match(/<w:tblPr>([\s\S]*?)<\/w:tblPr>/)?.[1] ?? '';
  let borderColor: string | undefined;
  let borderSizePt: number | undefined;
  const tblBorders = tblPr.match(/<w:tblBorders>([\s\S]*?)<\/w:tblBorders>/)?.[1];
  if (tblBorders) {
    const edge = tblBorders.match(/<w:(?:top|insideH|left|insideV)\b([^>]*)\/?>/)?.[1];
    if (edge) {
      const val = readAttr(edge, 'w:val');
      const color = readAttr(edge, 'w:color');
      const sz = Number(readAttr(edge, 'w:sz'));
      if (val && val !== 'none' && val !== 'nil') {
        if (color && color !== 'auto') borderColor = `#${color}`;
        if (Number.isFinite(sz) && sz > 0) borderSizePt = sz / 8;
      }
    }
  }
  let cellPaddingTwips: number | undefined;
  const cellMar = tblPr.match(/<w:tblCellMar>([\s\S]*?)<\/w:tblCellMar>/)?.[1];
  if (cellMar) {
    const left = cellMar.match(/<w:(?:left|start)\b([^>]*)\/?>/)?.[1];
    const w = left ? Number(readAttr(left, 'w:w')) : NaN;
    if (Number.isFinite(w) && w >= 0) cellPaddingTwips = w;
  }

  const rows: DocxTableRow[] = [];
  const trRe = /<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g;
  let trm: RegExpExecArray | null;
  let rowIdx = 0;
  while ((trm = trRe.exec(tblXml)) !== null) {
    const trBody = trm[1]!;
    const trPr = trBody.match(/<w:trPr>([\s\S]*?)<\/w:trPr>/)?.[1] ?? '';
    const header = /<w:tblHeader\b/.test(trPr) || undefined;
    const trHeight = trPr.match(/<w:trHeight\b([^>]*)\/?>/)?.[1];
    const heightVal = trHeight ? Number(readAttr(trHeight, 'w:val')) : NaN;
    const cells: DocxTableCell[] = [];
    const tcRe = /<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g;
    let tcm: RegExpExecArray | null;
    let cellIdx = 0;
    while ((tcm = tcRe.exec(trBody)) !== null) {
      const tcBody = tcm[1]!;
      const tcPr = tcBody.match(/<w:tcPr>([\s\S]*?)<\/w:tcPr>/)?.[1] ?? '';
      const shd = tcPr.match(/<w:shd\b([^>]*)\/?>/)?.[1];
      const fillVal = shd ? readAttr(shd, 'w:fill') : undefined;
      const spanTag = tcPr.match(/<w:gridSpan\b([^>]*)\/?>/)?.[1];
      const colSpan = spanTag ? Number(readAttr(spanTag, 'w:val')) : undefined;
      const vMergeMatch = tcPr.match(/<w:vMerge\b([^>]*)\/?>/);
      const vMerge = vMergeMatch
        ? readAttr(vMergeMatch[1]!, 'w:val') === 'restart'
          ? 'restart'
          : 'continue'
        : undefined;
      const tcW = tcPr.match(/<w:tcW\b([^>]*)\/?>/)?.[1];
      const tcWVal = tcW ? Number(readAttr(tcW, 'w:w')) : NaN;
      const tcWType = tcW ? readAttr(tcW, 'w:type') : undefined;
      const widthTwips = tcWType === 'dxa' && Number.isFinite(tcWVal) && tcWVal > 0 ? tcWVal : undefined;

      const paragraphs: DocxParagraphBlock[] = [];
      const pRe = /<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
      let pm: RegExpExecArray | null;
      let pIdx = 0;
      while ((pm = pRe.exec(tcBody)) !== null) {
        const b = parseParagraph(pm[0]!, `${id}-r${rowIdx}-c${cellIdx}-p${pIdx++}`, ctx);
        if (b.kind === 'paragraph') paragraphs.push(b);
      }
      cells.push({
        paragraphs,
        ...(fillVal && fillVal !== 'auto' ? { fill: `#${fillVal}` } : {}),
        ...(colSpan && colSpan > 1 ? { colSpan } : {}),
        ...(vMerge ? { vMerge } : {}),
        ...(widthTwips ? { widthTwips } : {}),
      });
      cellIdx += 1;
    }
    rows.push({
      cells,
      ...(header ? { header } : {}),
      ...(Number.isFinite(heightVal) && heightVal > 0 ? { heightTwips: heightVal } : {}),
    });
    rowIdx += 1;
  }

  return {
    kind: 'table',
    id,
    ...(colWidthsTwips.length > 0 ? { colWidthsTwips } : {}),
    rows,
    ...(borderColor ? { borderColor } : {}),
    ...(borderSizePt ? { borderSizePt } : {}),
    ...(cellPaddingTwips !== undefined ? { cellPaddingTwips } : {}),
  };
}

function extractTopLevelBodyBlocks(bodyInner: string): Array<{ tag: 'p' | 'tbl'; xml: string }> {
  const out: Array<{ tag: 'p' | 'tbl'; xml: string }> = [];
  let pos = 0;
  while (pos < bodyInner.length) {
    const nextP = bodyInner.indexOf('<w:p', pos);
    const nextTbl = bodyInner.indexOf('<w:tbl', pos);
    const candidates = [
      nextP >= 0 && (bodyInner[nextP + 4] === '>' || bodyInner[nextP + 4] === ' ' || bodyInner[nextP + 4] === '/')
        ? { tag: 'p' as const, idx: nextP }
        : null,
      nextTbl >= 0 && (bodyInner[nextTbl + 6] === '>' || bodyInner[nextTbl + 6] === ' ' || bodyInner[nextTbl + 6] === '/')
        ? { tag: 'tbl' as const, idx: nextTbl }
        : null,
    ].filter((c): c is { tag: 'p' | 'tbl'; idx: number } => c !== null);

    if (candidates.length === 0) break;
    candidates.sort((a, b) => a.idx - b.idx);
    const pick = candidates[0]!;
    const openEnd = bodyInner.indexOf('>', pick.idx);
    if (openEnd < 0) break;

    if (bodyInner[openEnd - 1] === '/') {
      out.push({ tag: pick.tag, xml: bodyInner.slice(pick.idx, openEnd + 1) });
      pos = openEnd + 1;
      continue;
    }

    const closeToken = pick.tag === 'p' ? '</w:p>' : '</w:tbl>';
    const openToken = pick.tag === 'p' ? '<w:p' : '<w:tbl';
    let depth = 1;
    let scan = openEnd + 1;
    while (depth > 0 && scan < bodyInner.length) {
      const nextClose = bodyInner.indexOf(closeToken, scan);
      if (nextClose < 0) break;
      const nextOpen = bodyInner.indexOf(openToken, scan);
      if (nextOpen >= 0 && nextOpen < nextClose) {
        const ch = bodyInner[nextOpen + openToken.length];
        if (ch === '>' || ch === ' ' || ch === '/') depth += 1;
        scan = nextOpen + openToken.length;
      } else {
        depth -= 1;
        scan = nextClose + closeToken.length;
      }
    }
    out.push({ tag: pick.tag, xml: bodyInner.slice(pick.idx, scan) });
    pos = scan;
  }
  return out;
}

function parseBlocksFromContainer(
  containerXml: string,
  prefix: string,
  rels: Map<string, string>,
  styles: StyleTable,
  numbering: NumberingTable,
): DocxBlock[] {
  const ctx: ParseContext = { rels, styles, numbering };
  return extractTopLevelBodyBlocks(containerXml).map((entry, idx) =>
    entry.tag === 'tbl'
      ? parseTable(entry.xml, `${prefix}-tbl-${idx}`, ctx)
      : parseParagraph(entry.xml, `${prefix}-p-${idx}`, ctx),
  );
}

export async function parseDocx(bytes: Uint8Array): Promise<{ model: DocxModel; pkg: OpcPackage }> {
  const pkg = OpcPackage.open(bytes);
  const docXml = await pkg.readText('word/document.xml');
  if (!docXml) throw new Error('Invalid .docx archive: missing word/document.xml');
  const rels = parseRelsMap(await pkg.readText('word/_rels/document.xml.rels'));
  const styles = parseStyles(await pkg.readText('word/styles.xml'));
  const numbering = parseNumbering(await pkg.readText('word/numbering.xml'));
  const ctx: ParseContext = { rels, styles, numbering };

  const bgTag = docXml.match(/<w:background\b([^>]*)\/?>/)?.[1];
  const bgVal = bgTag ? readAttr(bgTag, 'w:color') : undefined;

  const bodyMatch = docXml.match(/<w:body>([\s\S]*?)<\/w:body>/);
  const bodyInner = bodyMatch ? bodyMatch[1]! : '';

  // Final trailing sectPr: the LAST `<w:sectPr>` that closes at the very end of the body. Earlier
  // section breaks live inside paragraph pPr blocks, so the trailing one is located from the end.
  let trailingSectXml: string | null = null;
  let trailingSectStart = -1;
  const bodyCloseIdx = bodyInner.lastIndexOf('</w:sectPr>');
  if (bodyCloseIdx >= 0 && bodyInner.slice(bodyCloseIdx + '</w:sectPr>'.length).trim().length === 0) {
    const openIdx = bodyInner.lastIndexOf('<w:sectPr', bodyCloseIdx);
    if (openIdx >= 0) {
      const openEnd = bodyInner.indexOf('>', openIdx);
      if (openEnd >= 0 && openEnd < bodyCloseIdx) {
        trailingSectXml = bodyInner.slice(openEnd + 1, bodyCloseIdx);
        trailingSectStart = openIdx;
      }
    }
  }

  const section: DocxSectionSpec = trailingSectXml
    ? parseSectPr(trailingSectXml)
    : { paper: 'A4', orientation: 'portrait', margins: { ...DEFAULT_DOCX_MARGINS } };
  if (trailingSectXml) {
    const hf = await loadHeaderFooterRefs(trailingSectXml, pkg, rels, styles, numbering);
    if (hf.headers) section.headers = hf.headers;
    if (hf.footers) section.footers = hf.footers;
  }

  const bodyWithoutTrailingSect = trailingSectStart >= 0 ? bodyInner.slice(0, trailingSectStart) : bodyInner;

  const blocks: DocxBlock[] = [];
  const entries = extractTopLevelBodyBlocks(bodyWithoutTrailingSect);
  for (let idx = 0; idx < entries.length; idx += 1) {
    const entry = entries[idx]!;
    if (entry.tag === 'tbl') {
      blocks.push(parseTable(entry.xml, `tbl-${idx}`, ctx));
      continue;
    }
    const block = parseParagraph(entry.xml, `p-${idx}`, ctx);
    if (block.kind === 'sectionBreak') {
      // Intermediate section breaks may carry their own header/footer references.
      const sectMatch = entry.xml.match(/<w:sectPr[^>]*>([\s\S]*?)<\/w:sectPr>/);
      if (sectMatch) {
        const hf = await loadHeaderFooterRefs(sectMatch[1]!, pkg, rels, styles, numbering);
        if (hf.headers) block.section.headers = hf.headers;
        if (hf.footers) block.section.footers = hf.footers;
      }
    }
    blocks.push(block);
  }

  const defaultFont = styles.defaultRun.fontFamily;
  const defaultFontSizePt = styles.defaultRun.fontSizePt;

  return {
    pkg,
    model: {
      ...(defaultFont ? { defaultFont } : {}),
      ...(defaultFontSizePt ? { defaultFontSizePt } : {}),
      ...(bgVal && bgVal !== 'auto' ? { pageColor: `#${bgVal}` } : {}),
      section,
      blocks,
    },
  };
}
