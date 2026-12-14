/**
 * Headless OOXML `.pptx` parser over `OpcPackage` (lazy Central Directory open — zero media
 * decompression on open). Reconstructs slides, shapes, images (`<a:srcRect>` crop), groups
 * (`<p:grpSp>`), tables, charts, and speaker notes into `PptxDeckModel`.
 */

import { OpcPackage, emuToIn, parseSrcRectXml, readAttr, unescapeXml } from '@lembaran/ooxml';
import {
  DEFAULT_PPTX_THEME,
  PPTX_ENGINE_DEFAULT_H_IN,
  PPTX_ENGINE_DEFAULT_W_IN,
  type PptxChartKind,
  type PptxDeckModel,
  type PptxImageNode,
  type PptxNode,
  type PptxPresetShape,
  type PptxRichParagraph,
  type PptxShapeNode,
  type PptxSheetCell,
  type PptxSlideModel,
} from './model';

function parseRels(xml: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!xml) return map;
  const re = /<Relationship\b([^>]*)\/?>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const id = readAttr(m[1]!, 'Id');
    const target = readAttr(m[1]!, 'Target');
    if (id && target) map.set(id, target);
  }
  return map;
}

function resolvePptPath(baseDir: string, relTarget: string): string {
  const parts = `${baseDir}/${relTarget}`.replace(/\\/g, '/').split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') stack.pop();
    else stack.push(part);
  }
  return stack.join('/');
}

function parseBox(xml: string): { x: number; y: number; w: number; h: number; rotationDeg?: number } {
  const xfrmTag = xml.match(/<(?:a|p):xfrm\b([^>]*)>/)?.[1] ?? '';
  const rotRaw = readAttr(xfrmTag, 'rot');
  const off = xml.match(/<a:off\b([^>]*)\/?>/)?.[1] ?? '';
  const ext = xml.match(/<a:ext\b([^>]*)\/?>/)?.[1] ?? '';
  return {
    x: emuToIn(Number(readAttr(off, 'x')) || 0),
    y: emuToIn(Number(readAttr(off, 'y')) || 0),
    w: emuToIn(Number(readAttr(ext, 'cx')) || 914_400),
    h: emuToIn(Number(readAttr(ext, 'cy')) || 914_400),
    ...(rotRaw ? { rotationDeg: Number(rotRaw) / 60_000 } : {}),
  };
}

function parseParagraphs(txBody: string): PptxRichParagraph[] {
  const out: PptxRichParagraph[] = [];
  const pRe = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g;
  let pm: RegExpExecArray | null;
  while ((pm = pRe.exec(txBody)) !== null) {
    const body = pm[1]!;
    const texts: string[] = [];
    const tRe = /<a:t>([\s\S]*?)<\/a:t>/g;
    let tm: RegExpExecArray | null;
    while ((tm = tRe.exec(body)) !== null) texts.push(unescapeXml(tm[1]!));
    const text = texts.join('');
    if (!text) continue;
    const rPr = body.match(/<a:rPr\b([^>]*)>/)?.[1] ?? '';
    const sz = readAttr(rPr, 'sz');
    const colorTag = body.match(/<a:solidFill><a:srgbClr\s+val="([^"]+)"/)?.[1];
    out.push({
      text,
      ...(sz ? { fontSizePt: Number(sz) / 100 } : {}),
      ...(readAttr(rPr, 'b') === '1' ? { bold: true } : {}),
      ...(readAttr(rPr, 'i') === '1' ? { italic: true } : {}),
      ...(colorTag ? { color: `#${colorTag}` } : {}),
    });
  }
  return out;
}

function extractTopLevelNodes(spTreeInner: string): Array<{ tag: 'sp' | 'pic' | 'grpSp' | 'graphicFrame'; xml: string }> {
  const tags = ['p:sp', 'p:pic', 'p:grpSp', 'p:graphicFrame'] as const;
  const out: Array<{ tag: 'sp' | 'pic' | 'grpSp' | 'graphicFrame'; xml: string }> = [];
  let pos = 0;
  while (pos < spTreeInner.length) {
    let best: { tag: (typeof tags)[number]; idx: number } | null = null;
    for (const tag of tags) {
      const idx = spTreeInner.indexOf(`<${tag}`, pos);
      if (idx < 0) continue;
      const nextCh = spTreeInner[idx + tag.length + 1];
      if (nextCh !== '>' && nextCh !== ' ') continue;
      if (!best || idx < best.idx) best = { tag, idx };
    }
    if (!best) break;
    const openToken = `<${best.tag}`;
    const closeToken = `</${best.tag}>`;
    let depth = 1;
    let scan = spTreeInner.indexOf('>', best.idx) + 1;
    while (depth > 0 && scan < spTreeInner.length) {
      const nc = spTreeInner.indexOf(closeToken, scan);
      if (nc < 0) break;
      const no = spTreeInner.indexOf(openToken, scan);
      if (no >= 0 && no < nc) {
        const ch = spTreeInner[no + openToken.length];
        if (ch === '>' || ch === ' ') depth += 1;
        scan = no + openToken.length;
      } else {
        depth -= 1;
        scan = nc + closeToken.length;
      }
    }
    out.push({ tag: best.tag.slice(2) as 'sp' | 'pic' | 'grpSp' | 'graphicFrame', xml: spTreeInner.slice(best.idx, scan) });
    pos = scan;
  }
  return out;
}

async function parseNodeEntry(
  entry: { tag: 'sp' | 'pic' | 'grpSp' | 'graphicFrame'; xml: string },
  idPrefix: string,
  rels: Map<string, string>,
  pkg: OpcPackage,
): Promise<PptxNode | null> {
  const cNvPr = entry.xml.match(/<p:cNvPr\b([^>]*)\/?>/)?.[1] ?? '';
  const name = readAttr(cNvPr, 'name') ?? idPrefix;
  const visible = readAttr(cNvPr, 'hidden') === '1' ? false : true;
  const box = parseBox(entry.xml);

  if (entry.tag === 'sp') {
    const prst = readAttr(entry.xml.match(/<a:prstGeom\b([^>]*)/)?.[1] ?? '', 'prst') ?? 'rect';
    const spPr = entry.xml.match(/<p:spPr>([\s\S]*?)<\/p:spPr>/)?.[1] ?? '';
    const fillHex = spPr.match(/<a:solidFill><a:srgbClr\s+val="([^"]+)"/)?.[1];
    const txBody = entry.xml.match(/<p:txBody>([\s\S]*?)<\/p:txBody>/)?.[1] ?? '';
    const paragraphs = parseParagraphs(txBody);
    const shape: PptxShapeNode = {
      type: 'shape',
      id: idPrefix,
      name,
      ...box,
      visible,
      shape: (prst === 'wedgeRoundRectCallout' ? 'callout' : prst) as PptxPresetShape,
      ...(fillHex ? { fill: `#${fillHex}` } : {}),
      ...(paragraphs.length > 0 ? { paragraphs } : {}),
    };
    return shape;
  }

  if (entry.tag === 'pic') {
    const rId = readAttr(entry.xml.match(/<a:blip\b([^>]*)/)?.[1] ?? '', 'r:embed');
    const relTarget = rId ? rels.get(rId) : undefined;
    const mediaPath = relTarget ? resolvePptPath('ppt/slides', relTarget) : undefined;
    const crop = parseSrcRectXml(entry.xml);
    const img: PptxImageNode = {
      type: 'image',
      id: idPrefix,
      name,
      ...box,
      visible,
      mediaPath,
      alt: name,
      crop,
    };
    return img;
  }

  if (entry.tag === 'grpSp') {
    const innerStart = entry.xml.indexOf('</p:grpSpPr>');
    const inner = innerStart >= 0 ? entry.xml.slice(innerStart + 12, entry.xml.lastIndexOf('</p:grpSp>')) : '';
    const children: PptxNode[] = [];
    const childEntries = extractTopLevelNodes(inner);
    for (let i = 0; i < childEntries.length; i += 1) {
      const parsed = await parseNodeEntry(childEntries[i]!, `${idPrefix}-c${i}`, rels, pkg);
      if (parsed) children.push(parsed);
    }
    return { type: 'group', id: idPrefix, name, ...box, visible, children };
  }

  if (entry.tag === 'graphicFrame') {
    if (entry.xml.includes('<a:tbl>')) {
      const rows: PptxSheetCell[][] = [];
      const trRe = /<a:tr\b[^>]*>([\s\S]*?)<\/a:tr>/g;
      let trm: RegExpExecArray | null;
      while ((trm = trRe.exec(entry.xml)) !== null) {
        const cells: PptxSheetCell[] = [];
        const tcRe = /<a:tc\b[^>]*>([\s\S]*?)<\/a:tc>/g;
        let tcm: RegExpExecArray | null;
        while ((tcm = tcRe.exec(trm[1]!)) !== null) {
          const texts: string[] = [];
          const tRe = /<a:t>([\s\S]*?)<\/a:t>/g;
          let tm: RegExpExecArray | null;
          while ((tm = tRe.exec(tcm[1]!)) !== null) texts.push(unescapeXml(tm[1]!));
          const raw = texts.join('');
          const n = Number(raw);
          cells.push({ raw: raw.length > 0 && Number.isFinite(n) ? n : raw });
        }
        rows.push(cells);
      }
      return { type: 'table', id: idPrefix, name, ...box, visible, rows };
    }
    const chartRel = readAttr(entry.xml.match(/<c:chart\b([^>]*)/)?.[1] ?? '', 'r:id');
    const chartTarget = chartRel ? rels.get(chartRel) : undefined;
    if (chartTarget) {
      const chartPath = resolvePptPath('ppt/slides', chartTarget);
      const chartXml = (await pkg.readText(chartPath)) ?? '';
      const chartKind: PptxChartKind = chartXml.includes('<c:pieChart')
        ? 'pie'
        : chartXml.includes('<c:lineChart')
          ? 'line'
          : chartXml.includes('<c:areaChart')
            ? 'area'
            : chartXml.includes('barDir val="bar"')
              ? 'bar'
              : 'column';
      const categories: string[] = [];
      const catBlock = chartXml.match(/<c:cat>([\s\S]*?)<\/c:cat>/)?.[1] ?? '';
      const vRe = /<c:v>([\s\S]*?)<\/c:v>/g;
      let vm: RegExpExecArray | null;
      while ((vm = vRe.exec(catBlock)) !== null) categories.push(unescapeXml(vm[1]!));
      return {
        type: 'chart',
        id: idPrefix,
        name,
        ...box,
        visible,
        chartKind,
        categories,
        series: [],
      };
    }
  }
  return null;
}

export async function parsePptx(bytes: Uint8Array): Promise<{ deck: PptxDeckModel; pkg: OpcPackage }> {
  const pkg = OpcPackage.open(bytes);
  const presXml = await pkg.readText('ppt/presentation.xml');
  if (!presXml) throw new Error('Invalid .pptx archive: missing ppt/presentation.xml');
  const presRels = parseRels(await pkg.readText('ppt/_rels/presentation.xml.rels'));

  const sldSz = presXml.match(/<p:sldSz\b([^>]*)\/?>/)?.[1] ?? '';
  const widthIn = emuToIn(Number(readAttr(sldSz, 'cx')) || 12_192_000) || PPTX_ENGINE_DEFAULT_W_IN;
  const heightIn = emuToIn(Number(readAttr(sldSz, 'cy')) || 6_858_000) || PPTX_ENGINE_DEFAULT_H_IN;

  const slides: PptxSlideModel[] = [];
  const sldIdRe = /<p:sldId\b([^>]*)\/?>/g;
  let sm: RegExpExecArray | null;
  let slideIdx = 0;
  while ((sm = sldIdRe.exec(presXml)) !== null) {
    const rId = readAttr(sm[1]!, 'r:id');
    const target = rId ? presRels.get(rId) : undefined;
    if (!target) continue;
    const slidePath = resolvePptPath('ppt', target);
    const slideXml = await pkg.readText(slidePath);
    if (!slideXml) continue;

    const relsPath = slidePath.replace(/([^/]+)$/, '_rels/$1.rels');
    const slideRels = parseRels(await pkg.readText(relsPath));
    const sldTag = slideXml.match(/<p:sld\b([^>]*)>/)?.[1] ?? '';
    const hidden = readAttr(sldTag, 'show') === '0' || undefined;
    const bgHex = slideXml.match(/<p:bg>[\s\S]*?<a:srgbClr\s+val="([^"]+)"/)?.[1];

    const spTree = slideXml.match(/<p:spTree>([\s\S]*?)<\/p:spTree>/)?.[1] ?? '';
    const afterGrpPr = spTree.indexOf('<p:grpSpPr');
    const treeBody = afterGrpPr >= 0 ? spTree.slice(spTree.indexOf('>', afterGrpPr) + 1) : spTree;
    const entries = extractTopLevelNodes(treeBody);
    const elements: PptxNode[] = [];
    for (let i = 0; i < entries.length; i += 1) {
      const node = await parseNodeEntry(entries[i]!, `s${slideIdx}-n${i}`, slideRels, pkg);
      if (node) elements.push(node);
    }

    slides.push({
      id: `slide-${slideIdx + 1}`,
      hidden,
      background: bgHex ? `#${bgHex}` : '#FFFFFF',
      elements,
    });
    slideIdx += 1;
  }

  return {
    pkg,
    deck: {
      title: 'Untitled Deck',
      widthIn,
      heightIn,
      theme: { ...DEFAULT_PPTX_THEME, colors: { ...DEFAULT_PPTX_THEME.colors } },
      slides,
    },
  };
}
