/**
 * Headless OOXML `.docx` parser over `OpcPackage`.
 *
 * Lazily opens the ZIP Central Directory (zero media decompression on open) and parses
 * `word/document.xml` + referenced headers/footers into the canonical `DocxModel`.
 */

import { OpcPackage, emuToIn, parseSrcRectXml, readAttr, twipsToPt, unescapeXml } from '@lembaran/ooxml';
import {
  DEFAULT_DOCX_MARGINS,
  type DocxAlign,
  type DocxBlock,
  type DocxHeadingLevel,
  type DocxImageBlock,
  type DocxMargins,
  type DocxModel,
  type DocxParagraphBlock,
  type DocxParagraphStyle,
  type DocxRun,
  type DocxRunStyle,
  type DocxSectionSpec,
  type DocxTabStop,
  type DocxTableBlock,
  type DocxTableCell,
  type DocxTableRow,
} from './model';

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

function parseRun(runXml: string): DocxRun | null {
  const rPr = runXml.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/)?.[1] ?? '';
  const style: DocxRunStyle = {};

  const rFonts = rPr.match(/<w:rFonts\b([^>]*)\/?>/)?.[1];
  if (rFonts) style.fontFamily = readAttr(rFonts, 'w:ascii') ?? readAttr(rFonts, 'w:hAnsi');

  if (/<w:b(?:\s|\/|>)/.test(rPr) && !/<w:b\s+w:val="0"/.test(rPr)) style.bold = true;
  if (/<w:i(?:\s|\/|>)/.test(rPr) && !/<w:i\s+w:val="0"/.test(rPr)) style.italic = true;
  if (/<w:u\b/.test(rPr) && !/<w:u\s+w:val="none"/.test(rPr)) style.underline = true;
  if (/<w:strike(?:\s|\/|>)/.test(rPr)) style.strike = true;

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
  if (hlTag) style.highlight = readAttr(hlTag, 'w:val');

  const shdTag = rPr.match(/<w:shd\b([^>]*)\/?>/)?.[1];
  if (shdTag) {
    const fill = readAttr(shdTag, 'w:fill');
    if (fill && fill !== 'auto') style.shading = `#${fill}`;
  }

  const textParts: string[] = [];
  const tRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;
  let tm: RegExpExecArray | null;
  while ((tm = tRe.exec(runXml)) !== null) {
    textParts.push(unescapeXml(tm[1]!));
  }
  const text = textParts.join('');
  if (text.length === 0) return null;
  return Object.keys(style).length > 0 ? { text, style } : { text };
}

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

function parseParagraph(pXml: string, id: string, rels: Map<string, string>): DocxBlock {
  // Check if paragraph wraps a drawing image
  if (pXml.includes('<w:drawing>')) {
    const extent = pXml.match(/<wp:extent\b([^>]*)\/?>/)?.[1] ?? '';
    const cx = Number(readAttr(extent, 'cx')) || 1_828_800;
    const cy = Number(readAttr(extent, 'cy')) || 1_371_600;
    const blip = pXml.match(/<a:blip\b([^>]*)\/?>/)?.[1] ?? '';
    const rId = readAttr(blip, 'r:embed');
    const relTarget = rId ? rels.get(rId) : undefined;
    const mediaPath = relTarget
      ? relTarget.startsWith('word/')
        ? relTarget
        : `word/${relTarget.replace(/^\/+/, '')}`
      : undefined;
    const crop = parseSrcRectXml(pXml);
    const docPr = pXml.match(/<wp:docPr\b([^>]*)\/?>/)?.[1] ?? '';
    const alt = readAttr(docPr, 'name');
    const placement: 'inline' | 'anchor' = pXml.includes('<wp:anchor') ? 'anchor' : 'inline';
    const img: DocxImageBlock = {
      kind: 'image',
      id,
      mediaPath,
      widthIn: emuToIn(cx),
      heightIn: emuToIn(cy),
      alt,
      placement,
      crop,
    };
    return img;
  }

  const pPr = pXml.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/)?.[1] ?? '';
  const sectMatch = pPr.match(/<w:sectPr>([\s\S]*?)<\/w:sectPr>/);
  if (sectMatch) {
    return { kind: 'sectionBreak', id, section: parseSectPr(sectMatch[1]!) };
  }

  const style: DocxParagraphStyle = {};
  const pStyleTag = pPr.match(/<w:pStyle\b([^>]*)\/?>/)?.[1];
  const styleVal = pStyleTag ? readAttr(pStyleTag, 'w:val') : undefined;
  if (styleVal) {
    const hm = /^Heading([1-6])$/.exec(styleVal);
    if (hm) style.heading = Number(hm[1]) as DocxHeadingLevel;
    style.styleId = styleVal as DocxParagraphStyle['styleId'];
  }

  if (/<w:keepNext(?:\s|\/|>)/.test(pPr)) style.keepNext = true;
  if (/<w:keepLines(?:\s|\/|>)/.test(pPr)) style.keepLines = true;
  if (/<w:pageBreakBefore(?:\s|\/|>)/.test(pPr)) style.pageBreakBefore = true;
  if (/<w:widowControl\s+w:val="0"/.test(pPr)) style.widowControl = false;
  if (/<w:br\s+w:type="page"/.test(pXml)) style.pageBreakAfter = true;
  if (/<w:lastRenderedPageBreak\b/.test(pXml)) style.hadWordPageBreak = true;

  const jcTag = pPr.match(/<w:jc\b([^>]*)\/?>/)?.[1];
  const jcVal = jcTag ? readAttr(jcTag, 'w:val') : undefined;
  if (jcVal) style.align = (jcVal === 'both' ? 'justify' : jcVal) as DocxAlign;

  const spcTag = pPr.match(/<w:spacing\b([^>]*)\/?>/)?.[1];
  if (spcTag) {
    const before = readAttr(spcTag, 'w:before');
    const after = readAttr(spcTag, 'w:after');
    const line = readAttr(spcTag, 'w:line');
    const lineRule = (readAttr(spcTag, 'w:lineRule') ?? 'auto') as 'auto' | 'exact' | 'atLeast';
    style.spacing = {
      ...(before !== undefined ? { beforePt: twipsToPt(Number(before)) } : {}),
      ...(after !== undefined ? { afterPt: twipsToPt(Number(after)) } : {}),
      ...(line !== undefined
        ? { line: lineRule === 'auto' ? Number(line) / 240 : twipsToPt(Number(line)), lineRule }
        : {}),
    };
  }

  const indTag = pPr.match(/<w:ind\b([^>]*)\/?>/)?.[1];
  const tabsXml = pPr.match(/<w:tabs>([\s\S]*?)<\/w:tabs>/)?.[1];
  if (indTag || tabsXml) {
    const tabs: DocxTabStop[] = [];
    if (tabsXml) {
      const tabRe = /<w:tab\b([^>]*)\/?>/g;
      let tm: RegExpExecArray | null;
      while ((tm = tabRe.exec(tabsXml)) !== null) {
        const pos = Number(readAttr(tm[1]!, 'w:pos'));
        const align = (readAttr(tm[1]!, 'w:val') ?? 'left') as DocxTabStop['align'];
        const leader = readAttr(tm[1]!, 'w:leader') as DocxTabStop['leader'];
        if (Number.isFinite(pos)) tabs.push({ positionTwips: pos, align, ...(leader ? { leader } : {}) });
      }
    }
    style.ruler = {
      ...(indTag && readAttr(indTag, 'w:left') !== undefined ? { leftIndentTwips: Number(readAttr(indTag, 'w:left')) } : {}),
      ...(indTag && readAttr(indTag, 'w:right') !== undefined ? { rightIndentTwips: Number(readAttr(indTag, 'w:right')) } : {}),
      ...(indTag && readAttr(indTag, 'w:firstLine') !== undefined ? { firstLineTwips: Number(readAttr(indTag, 'w:firstLine')) } : {}),
      ...(indTag && readAttr(indTag, 'w:hanging') !== undefined ? { hangingTwips: Number(readAttr(indTag, 'w:hanging')) } : {}),
      ...(tabs.length > 0 ? { tabs } : {}),
    };
  }

  const numPr = pPr.match(/<w:numPr>([\s\S]*?)<\/w:numPr>/)?.[1];
  if (numPr) {
    const ilvl = Number(readAttr(numPr.match(/<w:ilvl\b([^>]*)\/?>/)?.[1] ?? '', 'w:val')) || 0;
    const numId = Number(readAttr(numPr.match(/<w:numId\b([^>]*)\/?>/)?.[1] ?? '', 'w:val')) || 1;
    style.list = { kind: numId === 2 ? 'numbered' : 'bullet', level: ilvl };
  }

  const runs: DocxRun[] = [];
  const rRe = /<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g;
  let rm: RegExpExecArray | null;
  while ((rm = rRe.exec(pXml)) !== null) {
    const parsed = parseRun(rm[1]!);
    if (parsed) runs.push(parsed);
  }

  return {
    kind: 'paragraph',
    id,
    runs,
    ...(Object.keys(style).length > 0 ? { style } : {}),
  };
}

function parseTable(tblXml: string, id: string, rels: Map<string, string>): DocxTableBlock {
  const colWidthsTwips: number[] = [];
  const gridRe = /<w:gridCol\b([^>]*)\/?>/g;
  let gm: RegExpExecArray | null;
  while ((gm = gridRe.exec(tblXml)) !== null) {
    const w = Number(readAttr(gm[1]!, 'w:w'));
    if (Number.isFinite(w) && w > 0) colWidthsTwips.push(w);
  }

  const rows: DocxTableRow[] = [];
  const trRe = /<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g;
  let trm: RegExpExecArray | null;
  let rowIdx = 0;
  while ((trm = trRe.exec(tblXml)) !== null) {
    const trBody = trm[1]!;
    const header = /<w:tblHeader\b/.test(trBody) || undefined;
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

      const paragraphs: DocxParagraphBlock[] = [];
      const pRe = /<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
      let pm: RegExpExecArray | null;
      let pIdx = 0;
      while ((pm = pRe.exec(tcBody)) !== null) {
        const b = parseParagraph(pm[0]!, `${id}-r${rowIdx}-c${cellIdx}-p${pIdx++}`, rels);
        if (b.kind === 'paragraph') paragraphs.push(b);
      }
      cells.push({
        paragraphs,
        ...(fillVal && fillVal !== 'auto' ? { fill: `#${fillVal}` } : {}),
        ...(colSpan && colSpan > 1 ? { colSpan } : {}),
        ...(vMerge ? { vMerge } : {}),
      });
      cellIdx += 1;
    }
    rows.push({ cells, ...(header ? { header } : {}) });
    rowIdx += 1;
  }

  return {
    kind: 'table',
    id,
    ...(colWidthsTwips.length > 0 ? { colWidthsTwips } : {}),
    rows,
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
      nextTbl >= 0 && (bodyInner[nextTbl + 6] === '>' || bodyInner[nextTbl + 6] === ' ')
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
        if (ch === '>' || ch === ' ') depth += 1;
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

export async function parseDocx(bytes: Uint8Array): Promise<{ model: DocxModel; pkg: OpcPackage }> {
  const pkg = OpcPackage.open(bytes);
  const docXml = await pkg.readText('word/document.xml');
  if (!docXml) throw new Error('Invalid .docx archive: missing word/document.xml');
  const rels = parseRelsMap(await pkg.readText('word/_rels/document.xml.rels'));

  const bgTag = docXml.match(/<w:background\b([^>]*)\/?>/)?.[1];
  const bgVal = bgTag ? readAttr(bgTag, 'w:color') : undefined;

  const bodyMatch = docXml.match(/<w:body>([\s\S]*?)<\/w:body>/);
  const bodyInner = bodyMatch ? bodyMatch[1]! : '';

  // Final trailing sectPr
  const trailingSectMatch = bodyInner.match(/<w:sectPr>([\s\S]*?)<\/w:sectPr>\s*$/);
  const section: DocxSectionSpec = trailingSectMatch
    ? parseSectPr(trailingSectMatch[1]!)
    : { paper: 'A4', orientation: 'portrait', margins: { ...DEFAULT_DOCX_MARGINS } };

  // Parse default header/footer if referenced
  if (trailingSectMatch) {
    const hdrRef = trailingSectMatch[1]!.match(/<w:headerReference\b[^>]*w:type="default"[^>]*r:id="([^"]+)"/);
    if (hdrRef) {
      const target = rels.get(hdrRef[1]!);
      const hdrXml = target ? await pkg.readText(`word/${target.replace(/^word\//, '')}`) : null;
      if (hdrXml) {
        const paras = extractTopLevelBodyBlocks(hdrXml)
          .filter((b) => b.tag === 'p')
          .map((b, i) => parseParagraph(b.xml, `hdr-${i}`, rels))
          .filter((b): b is DocxParagraphBlock => b.kind === 'paragraph');
        section.headers = { default: paras };
      }
    }
    const ftrRef = trailingSectMatch[1]!.match(/<w:footerReference\b[^>]*w:type="default"[^>]*r:id="([^"]+)"/);
    if (ftrRef) {
      const target = rels.get(ftrRef[1]!);
      const ftrXml = target ? await pkg.readText(`word/${target.replace(/^word\//, '')}`) : null;
      if (ftrXml) {
        const paras = extractTopLevelBodyBlocks(ftrXml)
          .filter((b) => b.tag === 'p')
          .map((b, i) => parseParagraph(b.xml, `ftr-${i}`, rels))
          .filter((b): b is DocxParagraphBlock => b.kind === 'paragraph');
        section.footers = { default: paras };
      }
    }
  }

  const bodyWithoutTrailingSect = trailingSectMatch
    ? bodyInner.slice(0, bodyInner.lastIndexOf('<w:sectPr>'))
    : bodyInner;

  const blocks: DocxBlock[] = extractTopLevelBodyBlocks(bodyWithoutTrailingSect).map((entry, idx) =>
    entry.tag === 'tbl' ? parseTable(entry.xml, `tbl-${idx}`, rels) : parseParagraph(entry.xml, `p-${idx}`, rels),
  );

  return {
    pkg,
    model: {
      ...(bgVal && bgVal !== 'auto' ? { pageColor: `#${bgVal}` } : {}),
      section,
      blocks,
    },
  };
}
