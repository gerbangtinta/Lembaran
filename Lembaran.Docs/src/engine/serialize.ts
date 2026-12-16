/**
 * Word-compatible OOXML `.docx` serializer & direct binary patcher.
 *
 * When given an existing `OpcPackage`, surgically updates only dirty XML parts (`word/document.xml`,
 * `word/styles.xml`, `word/numbering.xml`, headers/footers, rels, `[Content_Types].xml`) and newly
 * added media while preserving untouched binary media and unknown Office parts verbatim.
 */

import {
  OpcPackage,
  cropToSrcRectXml,
  decodeDataUrl,
  escapeXml,
  inToEmu,
  normalizeHexColor,
  ptToTwips,
} from '@lembaran/ooxml';
import {
  DEFAULT_DOCX_MARGINS,
  resolvePaperSize,
  type DocxAlign,
  type DocxBlock,
  type DocxImageBase,
  type DocxImageBlock,
  type DocxModel,
  type DocxParagraphBlock,
  type DocxRun,
  type DocxSectionSpec,
  type DocxTableBlock,
} from './model';

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const WP_NS = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const PIC_NS = 'http://schemas.openxmlformats.org/drawingml/2006/picture';

const REL_IMAGE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';
const REL_HEADER = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/header';
const REL_FOOTER = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer';
const REL_STYLES = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles';
const REL_NUMBERING = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering';
const REL_SETTINGS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings';

interface RelEntry {
  id: string;
  type: string;
  target: string;
}

const REL_IMAGE_TYPE = REL_IMAGE;

function parseExistingRels(relsXml: string | null): RelEntry[] {
  if (!relsXml) return [];
  const out: RelEntry[] = [];
  const re = /<Relationship\b([^>]*)\/?>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(relsXml)) !== null) {
    const id = readAttrLocal(m[1]!, 'Id');
    const type = readAttrLocal(m[1]!, 'Type');
    const target = readAttrLocal(m[1]!, 'Target');
    if (id && type && target) out.push({ id, type, target });
  }
  return out;
}

function readAttrLocal(header: string, name: string): string | undefined {
  const match = header.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`));
  return match ? match[1] : undefined;
}

function maxNumberedPart(parts: string[], pattern: RegExp): number {
  let max = 0;
  for (const part of parts) {
    const m = pattern.exec(part);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max;
}

class BuildContext {
  readonly rels: RelEntry[];
  private readonly existingIds = new Set<string>();
  readonly mediaToWrite = new Map<string, Uint8Array>();
  readonly mediaExts = new Set<string>();
  readonly headerParts = new Map<string, string>();
  readonly footerParts = new Map<string, string>();
  private nextRelNum = 1;
  private nextMediaNum = 1;
  private nextDocPrId = 1;
  private nextHeaderNum = 1;
  private nextFooterNum = 1;
  private readonly mediaPathToRelId = new Map<string, string>();

  constructor(existing: { rels: RelEntry[]; parts: string[] }) {
    this.rels = [...existing.rels];
    for (const rel of existing.rels) {
      this.existingIds.add(rel.id);
      const num = /^rId(\d+)$/.exec(rel.id);
      if (num) this.nextRelNum = Math.max(this.nextRelNum, Number(num[1]) + 1);
      if (rel.type === REL_IMAGE_TYPE) {
        const target = rel.target.replace(/^\/+/, '');
        const path = target.startsWith('word/') ? target : `word/${target}`;
        if (!this.mediaPathToRelId.has(path)) this.mediaPathToRelId.set(path, rel.id);
      }
    }
    // The document always relates to styles, numbering and settings; keep existing ids, add missing.
    const ensureRel = (type: string, target: string) => {
      if (this.rels.some((r) => r.type === type && r.target === target)) return;
      this.allocRel(type, target);
    };
    ensureRel(REL_STYLES, 'styles.xml');
    ensureRel(REL_NUMBERING, 'numbering.xml');
    ensureRel(REL_SETTINGS, 'settings.xml');
    this.nextMediaNum = maxNumberedPart(existing.parts, /^word\/media\/image_(\d+)\.[a-z0-9]+$/i) + 1;
    this.nextHeaderNum = maxNumberedPart(existing.parts, /^word\/header(\d+)\.xml$/i) + 1;
    this.nextFooterNum = maxNumberedPart(existing.parts, /^word\/footer(\d+)\.xml$/i) + 1;
  }

  allocRel(type: string, target: string): string {
    let id = `rId${this.nextRelNum++}`;
    while (this.existingIds.has(id)) id = `rId${this.nextRelNum++}`;
    this.existingIds.add(id);
    this.rels.push({ id, type, target });
    return id;
  }

  allocDocPrId(): number {
    return this.nextDocPrId++;
  }

  registerImage(img: DocxImageBase, existingPkg?: OpcPackage): string | null {
    if (img.dataUrl) {
      const decoded = decodeDataUrl(img.dataUrl);
      if (!decoded) return null;
      // New image bytes always get a fresh media part; an existing block whose bytes were replaced
      // keeps its own path only when no other image references it (mediaPath is reused only if set
      // and the part is being written for this block).
      const targetPath = img.mediaPath ?? `word/media/image_${this.nextMediaNum++}.${decoded.ext}`;
      // Remember the allocated part path on the model so a second save reuses the same media part.
      if (!img.mediaPath) img.mediaPath = targetPath;
      const relTarget = targetPath.startsWith('word/') ? targetPath.slice(5) : targetPath;
      this.mediaToWrite.set(targetPath, decoded.bytes);
      this.mediaExts.add(decoded.ext);
      const existingId = this.mediaPathToRelId.get(targetPath);
      if (existingId) return existingId;
      const rId = this.allocRel(REL_IMAGE, relTarget);
      this.mediaPathToRelId.set(targetPath, rId);
      return rId;
    }
    if (img.mediaPath && (!existingPkg || existingPkg.hasPart(img.mediaPath))) {
      const existingId = this.mediaPathToRelId.get(img.mediaPath);
      if (existingId) {
        const extMatch = /\.([a-z0-9]+)$/i.exec(img.mediaPath);
        if (extMatch) this.mediaExts.add(extMatch[1]!.toLowerCase());
        return existingId;
      }
      const relTarget = img.mediaPath.startsWith('word/') ? img.mediaPath.slice(5) : img.mediaPath;
      const extMatch = /\.([a-z0-9]+)$/i.exec(img.mediaPath);
      if (extMatch) this.mediaExts.add(extMatch[1]!.toLowerCase());
      const rId = this.allocRel(REL_IMAGE, relTarget);
      this.mediaPathToRelId.set(img.mediaPath, rId);
      return rId;
    }
    return null;
  }

  registerHeader(paragraphs: DocxParagraphBlock[], existingPkg?: OpcPackage): string {
    const name = `header${this.nextHeaderNum++}.xml`;
    const body = paragraphs.map((p) => serializeParagraph(p, this, existingPkg)).join('');
    const xml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<w:hdr xmlns:w="${W_NS}" xmlns:r="${R_NS}">${body}</w:hdr>`;
    this.headerParts.set(`word/${name}`, xml);
    return this.allocRel(REL_HEADER, name);
  }

  registerFooter(paragraphs: DocxParagraphBlock[], existingPkg?: OpcPackage): string {
    const name = `footer${this.nextFooterNum++}.xml`;
    const body = paragraphs.map((p) => serializeParagraph(p, this, existingPkg)).join('');
    const xml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<w:ftr xmlns:w="${W_NS}" xmlns:r="${R_NS}">${body}</w:ftr>`;
    this.footerParts.set(`word/${name}`, xml);
    return this.allocRel(REL_FOOTER, name);
  }
}

function alignVal(align: DocxAlign | undefined): string | null {
  if (!align) return null;
  return align === 'justify' ? 'both' : align;
}

function serializeRun(run: DocxRun, ctx: BuildContext, existingPkg?: OpcPackage): string {
  const s = run.style;
  const rPrParts: string[] = [];
  if (s?.fontFamily) {
    const f = escapeXml(s.fontFamily);
    rPrParts.push(`<w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:cs="${f}"/>`);
  }
  if (s?.bold === true) rPrParts.push('<w:b/>');
  else if (s?.bold === false) rPrParts.push('<w:b w:val="0"/>');
  if (s?.italic === true) rPrParts.push('<w:i/>');
  else if (s?.italic === false) rPrParts.push('<w:i w:val="0"/>');
  if (s?.underline === true) rPrParts.push('<w:u w:val="single"/>');
  else if (s?.underline === false) rPrParts.push('<w:u w:val="none"/>');
  if (s?.strike === true) rPrParts.push('<w:strike/>');
  else if (s?.strike === false) rPrParts.push('<w:strike w:val="0"/>');
  if (s?.color) rPrParts.push(`<w:color w:val="${normalizeHexColor(s.color)}"/>`);
  if (s?.fontSizePt && s.fontSizePt > 0) {
    const halfPts = Math.round(s.fontSizePt * 2);
    rPrParts.push(`<w:sz w:val="${halfPts}"/><w:szCs w:val="${halfPts}"/>`);
  }
  if (s?.highlight) rPrParts.push(`<w:highlight w:val="${escapeXml(s.highlight)}"/>`);
  if (s?.shading) rPrParts.push(`<w:shd w:val="clear" w:color="auto" w:fill="${normalizeHexColor(s.shading)}"/>`);
  if (s?.letterSpacingPt) rPrParts.push(`<w:spacing w:val="${ptToTwips(s.letterSpacingPt)}"/>`);
  if (s?.superscript) rPrParts.push('<w:vertAlign w:val="superscript"/>');
  else if (s?.subscript) rPrParts.push('<w:vertAlign w:val="subscript"/>');

  const rPr = rPrParts.length > 0 ? `<w:rPr>${rPrParts.join('')}</w:rPr>` : '';

  if (run.field) {
    return (
      `<w:r>${rPr}<w:fldChar w:fldCharType="begin"/></w:r>` +
      `<w:r>${rPr}<w:instrText xml:space="preserve"> ${run.field} </w:instrText></w:r>` +
      `<w:r>${rPr}<w:fldChar w:fldCharType="separate"/></w:r>` +
      `<w:r>${rPr}<w:t>${escapeXml(run.text || '1')}</w:t></w:r>` +
      `<w:r>${rPr}<w:fldChar w:fldCharType="end"/></w:r>`
    );
  }

  if (run.image) {
    const drawing = buildDrawingXml(run.image, ctx, existingPkg);
    if (drawing) return `<w:r>${rPr}${drawing}</w:r>`;
    return '';
  }

  const parts = run.text.split('\t');
  const content = parts
    .map((part) => `<w:t xml:space="preserve">${escapeXml(part)}</w:t>`)
    .join('<w:tab/>');
  return `<w:r>${rPr}${content}</w:r>`;
}

function serializeSectionPr(section: DocxSectionSpec, ctx: BuildContext, existingPkg?: OpcPackage): string {
  const parts: string[] = [];
  if (section.headers?.default) {
    parts.push(`<w:headerReference w:type="default" r:id="${ctx.registerHeader(section.headers.default, existingPkg)}"/>`);
  }
  if (section.headers?.firstPage) {
    parts.push(`<w:headerReference w:type="first" r:id="${ctx.registerHeader(section.headers.firstPage, existingPkg)}"/>`);
  }
  if (section.headers?.evenPage) {
    parts.push(`<w:headerReference w:type="even" r:id="${ctx.registerHeader(section.headers.evenPage, existingPkg)}"/>`);
  }
  if (section.footers?.default) {
    parts.push(`<w:footerReference w:type="default" r:id="${ctx.registerFooter(section.footers.default, existingPkg)}"/>`);
  }
  if (section.footers?.firstPage) {
    parts.push(`<w:footerReference w:type="first" r:id="${ctx.registerFooter(section.footers.firstPage, existingPkg)}"/>`);
  }
  if (section.footers?.evenPage) {
    parts.push(`<w:footerReference w:type="even" r:id="${ctx.registerFooter(section.footers.evenPage, existingPkg)}"/>`);
  }
  if (section.breakType) {
    parts.push(`<w:type w:val="${section.breakType}"/>`);
  }
  const { widthTwips, heightTwips } = resolvePaperSize(section);
  const orient = section.orientation === 'landscape' ? ' w:orient="landscape"' : '';
  parts.push(`<w:pgSz w:w="${widthTwips}" w:h="${heightTwips}"${orient}/>`);

  const m = section.margins ?? DEFAULT_DOCX_MARGINS;
  parts.push(
    `<w:pgMar w:top="${m.topTwips}" w:right="${m.rightTwips}" w:bottom="${m.bottomTwips}" w:left="${m.leftTwips}"` +
      ` w:header="${m.headerTwips ?? 720}" w:footer="${m.footerTwips ?? 720}" w:gutter="${m.gutterTwips ?? 0}"/>`,
  );
  if (section.columns && section.columns.count > 1) {
    const sep = section.columns.separator ? ' w:sep="1"' : '';
    parts.push(`<w:cols w:num="${section.columns.count}" w:space="${section.columns.spaceTwips ?? 720}"${sep}/>`);
  }
  if (section.pageBorders) {
    const col = normalizeHexColor(section.pageBorders.color, '1E3A8A');
    const sz = Math.max(4, Math.round((section.pageBorders.sizePt ?? 1) * 8));
    const sp = Math.round(section.pageBorders.spacePt ?? 24);
    const edge = `w:val="single" w:sz="${sz}" w:space="${sp}" w:color="${col}"`;
    parts.push(`<w:pgBorders w:offsetFrom="page"><w:top ${edge}/><w:left ${edge}/><w:bottom ${edge}/><w:right ${edge}/></w:pgBorders>`);
  }
  if (section.differentFirstPage || section.headers?.firstPage || section.footers?.firstPage) {
    parts.push('<w:titlePg/>');
  }
  return `<w:sectPr>${parts.join('')}</w:sectPr>`;
}

function serializeParagraph(
  p: DocxParagraphBlock,
  ctx: BuildContext,
  existingPkg?: OpcPackage,
  sectionBreak?: DocxSectionSpec,
): string {
  const s = p.style;
  const pPrParts: string[] = [];

  // Keep the document's own style id when it has one (including custom styles that carry an
  // outline level); fall back to HeadingN only for paragraphs created with `heading` alone.
  const styleId = s?.styleId ?? (s?.heading ? `Heading${s.heading}` : undefined);
  if (styleId && styleId !== 'Normal') {
    pPrParts.push(`<w:pStyle w:val="${styleId}"/>`);
  }
  if (s?.keepNext || s?.heading) {
    pPrParts.push('<w:keepNext/>');
  }
  if (s?.keepLines) {
    pPrParts.push('<w:keepLines/>');
  }
  if (s?.widowControl === false) {
    pPrParts.push('<w:widowControl w:val="0"/>');
  }
  if (s?.pageBreakBefore) {
    pPrParts.push('<w:pageBreakBefore/>');
  }
  if (s?.list) {
    const numId = s.list.kind === 'numbered' ? 2 : 1;
    const ilvl = Math.max(0, Math.min(8, s.list.level));
    pPrParts.push(`<w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr>`);
  }
  if (s?.shading) {
    pPrParts.push(`<w:shd w:val="clear" w:color="auto" w:fill="${normalizeHexColor(s.shading)}"/>`);
  }
  if (s?.ruler?.tabs && s.ruler.tabs.length > 0) {
    const tabsXml = s.ruler.tabs
      .map((t) => {
        const leader = t.leader && t.leader !== 'none' ? ` w:leader="${t.leader}"` : '';
        return `<w:tab w:val="${t.align}" w:pos="${Math.round(t.positionTwips)}"${leader}/>`;
      })
      .join('');
    pPrParts.push(`<w:tabs>${tabsXml}</w:tabs>`);
  }
  if (s?.spacing) {
    const attrs: string[] = [];
    if (s.spacing.beforePt !== undefined) attrs.push(`w:before="${ptToTwips(s.spacing.beforePt)}"`);
    if (s.spacing.afterPt !== undefined) attrs.push(`w:after="${ptToTwips(s.spacing.afterPt)}"`);
    if (s.spacing.line !== undefined) {
      const rule = s.spacing.lineRule ?? 'auto';
      const lineVal = rule === 'auto' ? Math.round(s.spacing.line * 240) : ptToTwips(s.spacing.line);
      attrs.push(`w:line="${lineVal}" w:lineRule="${rule}"`);
    }
    if (attrs.length > 0) pPrParts.push(`<w:spacing ${attrs.join(' ')}/>`);
  }
  if (s?.ruler) {
    const ind: string[] = [];
    if (s.ruler.leftIndentTwips !== undefined) ind.push(`w:left="${Math.round(s.ruler.leftIndentTwips)}"`);
    if (s.ruler.rightIndentTwips !== undefined) ind.push(`w:right="${Math.round(s.ruler.rightIndentTwips)}"`);
    if (s.ruler.hangingTwips !== undefined && s.ruler.hangingTwips > 0) {
      ind.push(`w:hanging="${Math.round(s.ruler.hangingTwips)}"`);
    } else if (s.ruler.firstLineTwips !== undefined) {
      ind.push(`w:firstLine="${Math.round(s.ruler.firstLineTwips)}"`);
    }
    if (ind.length > 0) pPrParts.push(`<w:ind ${ind.join(' ')}/>`);
  }
  const jc = alignVal(s?.align);
  if (jc) pPrParts.push(`<w:jc w:val="${jc}"/>`);
  if (sectionBreak) {
    pPrParts.push(serializeSectionPr(sectionBreak, ctx, existingPkg));
  }

  const pPr = pPrParts.length > 0 ? `<w:pPr>${pPrParts.join('')}</w:pPr>` : '';
  const runsXml = p.runs.map((run) => serializeRun(run, ctx, existingPkg)).join('');
  const trailingBreak = s?.pageBreakAfter ? '<w:r><w:br w:type="page"/></w:r>' : '';
  return `<w:p>${pPr}${runsXml}${trailingBreak}</w:p>`;
}

function buildDrawingXml(img: DocxImageBase, ctx: BuildContext, existingPkg?: OpcPackage): string | null {
  const rId = ctx.registerImage(img, existingPkg);
  if (!rId) return null;
  const cx = inToEmu(img.widthIn);
  const cy = inToEmu(img.heightIn);
  const docPrId = ctx.allocDocPrId();
  const name = escapeXml(img.alt ?? 'Picture');
  const cropXml = cropToSrcRectXml(img.crop);
  const rotAttr = img.rotationDeg ? ` rot="${Math.round(img.rotationDeg * 60_000)}"` : '';
  const borderXml =
    img.borderColor && img.borderWidthPt
      ? `<a:ln w="${Math.round(img.borderWidthPt * 12_700)}"><a:solidFill><a:srgbClr val="${normalizeHexColor(img.borderColor)}"/></a:solidFill></a:ln>`
      : '';

  const graphic =
    `<a:graphic xmlns:a="${A_NS}">` +
    `<a:graphicData uri="${PIC_NS}">` +
    `<pic:pic xmlns:pic="${PIC_NS}">` +
    `<pic:nvPicPr><pic:cNvPr id="${docPrId}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${rId}"/>${cropXml}<a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm${rotAttr}><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${borderXml}</pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic>`;

  if (img.placement === 'anchor') {
    const relH = img.relativeFromH ?? 'margin';
    const relV = img.relativeFromV ?? 'margin';
    const wrap = img.wrap ?? 'square';
    const behindDoc = wrap === 'behind' ? '1' : '0';
    const wrapXml =
      wrap === 'behind'
        ? '<wp:wrapNone/>'
        : wrap === 'topAndBottom'
          ? '<wp:wrapTopAndBottom/>'
          : wrap === 'tight'
            ? '<wp:wrapTight wrapText="bothSides"/>'
            : wrap === 'through'
              ? '<wp:wrapThrough wrapText="bothSides"/>'
              : '<wp:wrapSquare wrapText="bothSides"/>';
    return (
      `<w:drawing><wp:anchor distT="0" distB="0" distL="114300" distR="114300" simplePos="0" relativeHeight="251658240" behindDoc="${behindDoc}" locked="0" layoutInCell="1" allowOverlap="1">` +
      `<wp:simplePos x="0" y="0"/>` +
      `<wp:positionH relativeFrom="${relH}"><wp:posOffset>${inToEmu(img.xIn ?? 0)}</wp:posOffset></wp:positionH>` +
      `<wp:positionV relativeFrom="${relV}"><wp:posOffset>${inToEmu(img.yIn ?? 0)}</wp:posOffset></wp:positionV>` +
      `<wp:extent cx="${cx}" cy="${cy}"/>${wrapXml}` +
      `<wp:docPr id="${docPrId}" name="${name}"/>${graphic}</wp:anchor></w:drawing>`
    );
  }
  return (
    `<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:docPr id="${docPrId}" name="${name}"/>${graphic}</wp:inline></w:drawing>`
  );
}

function serializeImage(img: DocxImageBlock, ctx: BuildContext, existingPkg?: OpcPackage): string {
  const drawing = buildDrawingXml(img, ctx, existingPkg);
  if (!drawing) return '<w:p/>';
  return `<w:p><w:r>${drawing}</w:r></w:p>`;
}

function serializeTable(tbl: DocxTableBlock, ctx: BuildContext, existingPkg?: OpcPackage): string {
  const borderColor = normalizeHexColor(tbl.borderColor, 'CBD5E1');
  const borderSz = Math.max(2, Math.round((tbl.borderSizePt ?? 0.5) * 8));
  const bDef = `w:val="single" w:sz="${borderSz}" w:space="0" w:color="${borderColor}"`;
  const tblBorders =
    `<w:tblBorders><w:top ${bDef}/><w:left ${bDef}/><w:bottom ${bDef}/><w:right ${bDef}/>` +
    `<w:insideH ${bDef}/><w:insideV ${bDef}/></w:tblBorders>`;

  const tblGrid = tbl.colWidthsTwips
    ? `<w:tblGrid>${tbl.colWidthsTwips.map((w) => `<w:gridCol w:w="${Math.round(w)}"/>`).join('')}</w:tblGrid>`
    : '';

  const rowsXml = tbl.rows
    .map((row) => {
      const trPrParts: string[] = [];
      if (row.header) trPrParts.push('<w:tblHeader/>');
      if (row.heightTwips) trPrParts.push(`<w:trHeight w:val="${Math.round(row.heightTwips)}"/>`);
      const trPr = trPrParts.length > 0 ? `<w:trPr>${trPrParts.join('')}</w:trPr>` : '';

      const cellsXml = row.cells
        .map((cell) => {
          const tcPrParts: string[] = [];
          if (cell.widthTwips) tcPrParts.push(`<w:tcW w:w="${Math.round(cell.widthTwips)}" w:type="dxa"/>`);
          else tcPrParts.push('<w:tcW w:w="0" w:type="auto"/>');
          if (cell.colSpan && cell.colSpan > 1) tcPrParts.push(`<w:gridSpan w:val="${cell.colSpan}"/>`);
          if (cell.vMerge) {
            tcPrParts.push(cell.vMerge === 'restart' ? '<w:vMerge w:val="restart"/>' : '<w:vMerge/>');
          }
          if (cell.fill) {
            tcPrParts.push(`<w:shd w:val="clear" w:color="auto" w:fill="${normalizeHexColor(cell.fill)}"/>`);
          }
          if (cell.paddingTwips !== undefined) {
            const p = Math.round(cell.paddingTwips);
            tcPrParts.push(`<w:tcMar><w:top w:w="${p}" w:type="dxa"/><w:left w:w="${p}" w:type="dxa"/><w:bottom w:w="${p}" w:type="dxa"/><w:right w:w="${p}" w:type="dxa"/></w:tcMar>`);
          }
          const body =
            cell.paragraphs.length > 0
              ? cell.paragraphs.map((p) => serializeParagraph(p, ctx, existingPkg)).join('')
              : '<w:p/>';
          return `<w:tc><w:tcPr>${tcPrParts.join('')}</w:tcPr>${body}</w:tc>`;
        })
        .join('');
      return `<w:tr>${trPr}${cellsXml}</w:tr>`;
    })
    .join('');

  const cellMar =
    tbl.cellPaddingTwips !== undefined
      ? `<w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="${Math.round(tbl.cellPaddingTwips)}" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="${Math.round(tbl.cellPaddingTwips)}" w:type="dxa"/></w:tblCellMar>`
      : '';

  return (
    `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/>${tblBorders}${cellMar}</w:tblPr>` +
    `${tblGrid}${rowsXml}</w:tbl>`
  );
}

function serializeBlock(block: DocxBlock, ctx: BuildContext, existingPkg?: OpcPackage): string {
  switch (block.kind) {
    case 'paragraph':
      return serializeParagraph(block, ctx, existingPkg);
    case 'image':
      return serializeImage(block, ctx, existingPkg);
    case 'table':
      return serializeTable(block, ctx, existingPkg);
    case 'sectionBreak':
      return serializeParagraph({ kind: 'paragraph', id: block.id, runs: [] }, ctx, existingPkg, block.section);
  }
}

function buildStylesXml(model: DocxModel): string {
  const font = escapeXml(model.defaultFont ?? 'Calibri');
  const sz = Math.round((model.defaultFontSizePt ?? 11) * 2);
  const headings = [
    { id: 'Heading1', name: 'heading 1', lvl: 0, sz: 32, before: 320, after: 120, color: '1E3A8A' },
    { id: 'Heading2', name: 'heading 2', lvl: 1, sz: 26, before: 240, after: 80, color: '1E3A8A' },
    { id: 'Heading3', name: 'heading 3', lvl: 2, sz: 24, before: 200, after: 60, color: '334155' },
    { id: 'Heading4', name: 'heading 4', lvl: 3, sz: 22, before: 160, after: 40, color: '334155' },
    { id: 'Heading5', name: 'heading 5', lvl: 4, sz: 22, before: 140, after: 40, color: '475569' },
    { id: 'Heading6', name: 'heading 6', lvl: 5, sz: 20, before: 120, after: 40, color: '475569' },
  ]
    .map(
      (h) =>
        `<w:style w:type="paragraph" w:styleId="${h.id}"><w:name w:val="${h.name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/>` +
        `<w:pPr><w:keepNext/><w:spacing w:before="${h.before}" w:after="${h.after}"/><w:outlineLvl w:val="${h.lvl}"/></w:pPr>` +
        `<w:rPr><w:b/><w:color w:val="${h.color}"/><w:sz w:val="${h.sz}"/><w:szCs w:val="${h.sz}"/></w:rPr></w:style>`,
    )
    .join('');

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:styles xmlns:w="${W_NS}">` +
    `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}"/><w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr></w:rPrDefault></w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="44"/></w:rPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:pPr><w:spacing w:after="200"/></w:pPr><w:rPr><w:color w:val="5A6B7C"/><w:sz w:val="26"/></w:rPr></w:style>` +
    headings +
    `<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/></w:style>` +
    `</w:styles>`
  );
}

const NUMBERING_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<w:numbering xmlns:w="${W_NS}">` +
  `<w:abstractNum w:abstractNumId="0">` +
  `<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl>` +
  `<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="◦"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="1440" w:hanging="360"/></w:pPr></w:lvl>` +
  `</w:abstractNum>` +
  `<w:abstractNum w:abstractNumId="1">` +
  `<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl>` +
  `<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%2)"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="1440" w:hanging="360"/></w:pPr></w:lvl>` +
  `</w:abstractNum>` +
  `<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>` +
  `<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>` +
  `</w:numbering>`;

const ROOT_RELS_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
  `</Relationships>`;

const CT_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';

/** Merge new defaults/overrides into an existing `[Content_Types].xml` so untouched parts keep theirs. */
function buildContentTypes(existingXml: string | null, ctx: BuildContext, model: DocxModel): string {
  const neededDefaults = new Map<string, string>([
    ['rels', 'application/vnd.openxmlformats-package.relationships+xml'],
    ['xml', 'application/xml'],
  ]);
  if (ctx.mediaExts.has('png') || model.blocks.some((b) => b.kind === 'image' && b.dataUrl?.startsWith('data:image/png'))) {
    neededDefaults.set('png', 'image/png');
  }
  if (ctx.mediaExts.has('jpeg') || ctx.mediaExts.has('jpg')) {
    neededDefaults.set('jpeg', 'image/jpeg');
    neededDefaults.set('jpg', 'image/jpeg');
  }
  if (ctx.mediaExts.has('webp')) neededDefaults.set('webp', 'image/webp');
  if (ctx.mediaExts.has('gif')) neededDefaults.set('gif', 'image/gif');
  if (ctx.mediaExts.has('bmp')) neededDefaults.set('bmp', 'image/bmp');

  const neededOverrides = new Map<string, string>([
    ['/word/document.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'],
    ['/word/styles.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml'],
    ['/word/numbering.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml'],
    ['/word/settings.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml'],
  ]);
  for (const p of ctx.headerParts.keys()) {
    neededOverrides.set(`/${p}`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml');
  }
  for (const p of ctx.footerParts.keys()) {
    neededOverrides.set(`/${p}`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml');
  }

  if (!existingXml) {
    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="${CT_NS}">` +
      [...neededDefaults].map(([ext, ct]) => `<Default Extension="${ext}" ContentType="${ct}"/>`).join('') +
      [...neededOverrides].map(([part, ct]) => `<Override PartName="${part}" ContentType="${ct}"/>`).join('') +
      `</Types>`
    );
  }

  // Existing defaults: keep every entry, add a Default only for a new extension.
  const existingExts = new Set<string>();
  const defaultRe = /<Default\b([^>]*)\/?>/g;
  let dm: RegExpExecArray | null;
  while ((dm = defaultRe.exec(existingXml)) !== null) {
    const ext = readAttrLocal(dm[1]!, 'Extension');
    if (ext) existingExts.add(ext.toLowerCase());
  }
  const existingParts = new Set<string>();
  const overrideRe = /<Override\b([^>]*)\/?>/g;
  let om: RegExpExecArray | null;
  while ((om = overrideRe.exec(existingXml)) !== null) {
    const part = readAttrLocal(om[1]!, 'PartName');
    if (part) existingParts.add(part);
  }
  const extraDefaults = [...neededDefaults]
    .filter(([ext]) => !existingExts.has(ext))
    .map(([ext, ct]) => `<Default Extension="${ext}" ContentType="${ct}"/>`)
    .join('');
  const extraOverrides = [...neededOverrides]
    .filter(([part]) => !existingParts.has(part))
    .map(([part, ct]) => `<Override PartName="${part}" ContentType="${ct}"/>`)
    .join('');

  if (existingXml.includes('</Types>')) {
    return existingXml.replace('</Types>', `${extraDefaults}${extraOverrides}</Types>`);
  }
  // Malformed/exotic: fall back to a complete rebuilt list.
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="${CT_NS}">` +
    [...neededDefaults].map(([ext, ct]) => `<Default Extension="${ext}" ContentType="${ct}"/>`).join('') +
    [...neededOverrides].map(([part, ct]) => `<Override PartName="${part}" ContentType="${ct}"/>`).join('') +
    `</Types>`
  );
}

export async function serializeDocx(model: DocxModel, basePackage?: OpcPackage): Promise<Uint8Array> {
  const pkg = basePackage ?? OpcPackage.create();
  const isNew = !basePackage;
  const existingRelsXml = basePackage?.hasPart('word/_rels/document.xml.rels')
    ? await basePackage.readText('word/_rels/document.xml.rels')
    : null;
  const existingParts = pkg.listParts();
  const ctx = new BuildContext({
    rels: parseExistingRels(existingRelsXml),
    parts: existingParts,
  });

  const bodyXml = model.blocks.map((b) => serializeBlock(b, ctx, basePackage)).join('');
  const finalSectPr = serializeSectionPr(model.section, ctx, basePackage);
  const bgXml = model.pageColor ? `<w:background w:color="${normalizeHexColor(model.pageColor)}"/>` : '';

  const docXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}" xmlns:wp="${WP_NS}" xmlns:a="${A_NS}" xmlns:pic="${PIC_NS}">` +
    `${bgXml}<w:body>${bodyXml}${finalSectPr}</w:body></w:document>`;

  const docRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    ctx.rels
      .map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${escapeXml(r.target)}"/>`)
      .join('') +
    `</Relationships>`;

  const existingContentTypes = basePackage?.hasPart('[Content_Types].xml')
    ? await basePackage.readText('[Content_Types].xml')
    : null;
  const contentTypesXml = buildContentTypes(existingContentTypes, ctx, model);

  const hasMirrored = Boolean(model.section.margins?.mirrored);
  let settingsXml: string | null = null;
  if (!pkg.hasPart('word/settings.xml')) {
    settingsXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<w:settings xmlns:w="${W_NS}">${hasMirrored ? '<w:mirrorMargins/>' : ''}</w:settings>`;
  } else if (hasMirrored) {
    const existingSettings = await pkg.readText('word/settings.xml');
    if (existingSettings && !/<w:mirrorMargins\b/.test(existingSettings) && existingSettings.includes('</w:settings>')) {
      settingsXml = existingSettings.replace('</w:settings>', '<w:mirrorMargins/></w:settings>');
    }
  }

  if (!pkg.hasPart('_rels/.rels')) pkg.setText('_rels/.rels', ROOT_RELS_XML);
  pkg.setText('[Content_Types].xml', contentTypesXml);
  pkg.setText('word/document.xml', docXml);
  // Existing documents keep their own style sheet, numbering and settings; only a new package gets
  // the built-in defaults. This is what keeps a patched Word file looking like itself in Word.
  if (isNew || !pkg.hasPart('word/styles.xml')) pkg.setText('word/styles.xml', buildStylesXml(model));
  if (isNew || !pkg.hasPart('word/numbering.xml')) pkg.setText('word/numbering.xml', NUMBERING_XML);
  if (settingsXml !== null) pkg.setText('word/settings.xml', settingsXml);
  pkg.setText('word/_rels/document.xml.rels', docRelsXml);

  for (const [path, xml] of ctx.headerParts) pkg.setText(path, xml);
  for (const [path, xml] of ctx.footerParts) pkg.setText(path, xml);
  for (const [path, bytes] of ctx.mediaToWrite) pkg.setBytes(path, bytes);

  return pkg.save();
}
