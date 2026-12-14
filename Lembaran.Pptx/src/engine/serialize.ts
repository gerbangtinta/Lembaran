/**
 * PowerPoint-compatible OOXML `.pptx` serializer & direct binary patcher over `OpcPackage`.
 *
 * Emits real native PresentationML (`<p:sp>`, `<p:pic>` + `<a:srcRect>`, `<p:grpSp>`, `<a:tbl>`,
 * `<c:chart>` + embedded `.xlsx`, `<p:notes>`, `<a:clrScheme>` theme) and preserves untouched
 * binary media streams verbatim when patching an opened deck.
 */

import {
  OpcPackage,
  cropToSrcRectXml,
  decodeDataUrl,
  escapeXml,
  inToEmu,
  normalizeHexColor,
} from '@lembaran/ooxml';
import { buildEmbeddedChartXlsx, colIndexToLetters, evaluateSheet, formatSheetValue } from './excel';
import {
  type PptxChartNode,
  type PptxDataTableNode,
  type PptxDeckModel,
  type PptxDesignTheme,
  type PptxFillGradient,
  type PptxGroupNode,
  type PptxImageNode,
  type PptxNode,
  type PptxPresetShape,
  type PptxRichParagraph,
  type PptxShapeNode,
  type PptxSlideModel,
} from './model';

const P_NS = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const C_NS = 'http://schemas.openxmlformats.org/drawingml/2006/chart';

const REL_SLIDE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide';
const REL_SLIDE_LAYOUT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout';
const REL_SLIDE_MASTER = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster';
const REL_THEME = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme';
const REL_IMAGE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';
const REL_CHART = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart';
const REL_PACKAGE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/package';
const REL_NOTES = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide';

function mapPresetShape(shape: PptxPresetShape): string {
  return shape === 'callout' ? 'wedgeRoundRectCallout' : shape;
}

function fillXml(solid?: string, gradient?: PptxFillGradient): string {
  if (gradient) {
    const ang = Math.round(((((gradient.angleDeg ?? 135) % 360) + 360) % 360) * 60_000);
    return (
      `<a:gradFill><a:gsLst>` +
      `<a:gs pos="0"><a:srgbClr val="${normalizeHexColor(gradient.from)}"/></a:gs>` +
      `<a:gs pos="100000"><a:srgbClr val="${normalizeHexColor(gradient.to)}"/></a:gs>` +
      `</a:gsLst><a:lin ang="${ang}" scaled="1"/></a:gradFill>`
    );
  }
  if (solid && solid !== 'none' && solid !== 'transparent') {
    return `<a:solidFill><a:srgbClr val="${normalizeHexColor(solid)}"/></a:solidFill>`;
  }
  return '<a:noFill/>';
}

function lineXml(stroke?: string, strokeWidthPt = 1, dash?: 'solid' | 'dash' | 'dot'): string {
  if (!stroke || stroke === 'none' || stroke === 'transparent') return '<a:ln><a:noFill/></a:ln>';
  const w = Math.max(6_350, Math.round(strokeWidthPt * 12_700));
  const dashXml = dash && dash !== 'solid' ? `<a:prstDash val="${dash}"/>` : '';
  return `<a:ln w="${w}"><a:solidFill><a:srgbClr val="${normalizeHexColor(stroke)}"/></a:solidFill>${dashXml}</a:ln>`;
}

function xfrmXml(node: PptxNode): string {
  const rot = node.rotationDeg ? ` rot="${Math.round(node.rotationDeg * 60_000)}"` : '';
  const fh = node.flipH ? ' flipH="1"' : '';
  const fv = node.flipV ? ' flipV="1"' : '';
  return `<a:xfrm${rot}${fh}${fv}><a:off x="${inToEmu(node.x)}" y="${inToEmu(node.y)}"/><a:ext cx="${inToEmu(node.w)}" cy="${inToEmu(node.h)}"/></a:xfrm>`;
}

function paragraphXml(p: PptxRichParagraph, defaultFont: string): string {
  const sz = Math.round(Math.max(6, Math.min(120, p.fontSizePt ?? 16)) * 100);
  const algn = p.align === 'center' ? 'ctr' : p.align === 'right' ? 'r' : 'l';
  const b = p.bold ? ' b="1"' : '';
  const i = p.italic ? ' i="1"' : '';
  const spcAft = p.spaceAfterPt ? `<a:spcAft><a:spcPts val="${Math.round(p.spaceAfterPt * 100)}"/></a:spcAft>` : '';
  const bullet = p.bullet ? '<a:buChar char="•"/>' : '<a:buNone/>';
  const font = escapeXml(p.fontFamily ?? defaultFont);
  return (
    `<a:p><a:pPr algn="${algn}">${spcAft}${bullet}</a:pPr>` +
    `<a:r><a:rPr lang="en-US" sz="${sz}"${b}${i} dirty="0">` +
    `<a:solidFill><a:srgbClr val="${normalizeHexColor(p.color)}"/></a:solidFill>` +
    `<a:latin typeface="${font}"/></a:rPr><a:t>${escapeXml(p.text)}</a:t></a:r></a:p>`
  );
}

interface SlideCtx {
  slideNum: number;
  rels: Array<{ id: string; type: string; target: string }>;
  nextRelId(): string;
  nextShapeId(): number;
  registerImage(node: PptxImageNode): string | null;
  registerChart(node: PptxChartNode): Promise<string>;
  defaultFont: string;
}

function serializeShape(node: PptxShapeNode, ctx: SlideCtx): string {
  const id = ctx.nextShapeId();
  const hiddenAttr = node.visible === false ? ' hidden="1"' : '';
  const locks = node.locked ? '<a:spLocks noMove="1" noResize="1"/>' : '';
  const shadow = node.shadow
    ? '<a:effectLst><a:outerShdw blurRad="76200" dist="38100" dir="5400000" algn="ctr"><a:srgbClr val="0F172A"><a:alpha val="18000"/></a:srgbClr></a:outerShdw></a:effectLst>'
    : '';
  const txBody =
    node.paragraphs && node.paragraphs.length > 0
      ? `<p:txBody><a:bodyPr wrap="square" anchor="ctr"/><a:lstStyle/>${node.paragraphs.map((p) => paragraphXml(p, ctx.defaultFont)).join('')}</p:txBody>`
      : '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody>';

  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${escapeXml(node.name)}"${hiddenAttr}/>` +
    `<p:cNvSpPr>${locks}</p:cNvSpPr><p:nvPr/></p:nvSpPr>` +
    `<p:spPr>${xfrmXml(node)}<a:prstGeom prst="${mapPresetShape(node.shape)}"><a:avLst/></a:prstGeom>` +
    `${fillXml(node.fill, node.gradient)}${lineXml(node.stroke, node.strokeWidthPt, node.strokeDash)}${shadow}</p:spPr>` +
    `${txBody}</p:sp>`
  );
}

function serializeImage(node: PptxImageNode, ctx: SlideCtx): string {
  const rId = ctx.registerImage(node);
  if (!rId) return '';
  const id = ctx.nextShapeId();
  const hiddenAttr = node.visible === false ? ' hidden="1"' : '';
  const cropXml = cropToSrcRectXml(node.crop);
  return (
    `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${escapeXml(node.alt ?? node.name)}"${hiddenAttr}/>` +
    `<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>` +
    `<p:blipFill><a:blip r:embed="${rId}"/>${cropXml}<a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
    `<p:spPr>${xfrmXml(node)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${lineXml(node.stroke, node.strokeWidthPt)}</p:spPr></p:pic>`
  );
}

function serializeTable(node: PptxDataTableNode, ctx: SlideCtx): string {
  evaluateSheet(node.rows);
  const id = ctx.nextShapeId();
  const colCount = Math.max(1, node.rows[0]?.length ?? 1);
  const colW = Math.round(inToEmu(node.w) / colCount);
  const rowH = Math.round(inToEmu(node.h) / Math.max(1, node.rows.length));
  const gridCols = Array.from({ length: colCount }, () => `<a:gridCol w="${colW}"/>`).join('');
  const borderCol = normalizeHexColor(node.borderColor, 'CBD5E1');
  const sz = Math.round((node.fontSizePt ?? 12) * 100);

  const trs = node.rows
    .map((row, rIdx) => {
      const cells = row
        .map((cell) => {
          const val = formatSheetValue(cell.computed ?? cell.raw, cell.format);
          const bg = cell.fill ?? (rIdx === 0 ? node.headerBg : undefined);
          const color = normalizeHexColor(cell.color ?? (rIdx === 0 ? node.headerColor : undefined), '0F172A');
          const b = cell.bold || rIdx === 0 ? ' b="1"' : '';
          const spanAttr = cell.colSpan && cell.colSpan > 1 ? ` gridSpan="${cell.colSpan}"` : '';
          const fill = bg ? `<a:solidFill><a:srgbClr val="${normalizeHexColor(bg)}"/></a:solidFill>` : '<a:noFill/>';
          const ln = `<a:ln w="12700"><a:solidFill><a:srgbClr val="${borderCol}"/></a:solidFill></a:ln>`;
          return (
            `<a:tc${spanAttr}><a:txBody><a:bodyPr/><a:lstStyle/>` +
            `<a:p><a:r><a:rPr lang="en-US" sz="${sz}"${b}><a:solidFill><a:srgbClr val="${color}"/></a:solidFill>` +
            `<a:latin typeface="${escapeXml(ctx.defaultFont)}"/></a:rPr><a:t>${escapeXml(val)}</a:t></a:r></a:p></a:txBody>` +
            `<a:tcPr>${ln.replace(/a:ln/g, 'a:lnL')}${ln.replace(/a:ln/g, 'a:lnR')}${ln.replace(/a:ln/g, 'a:lnT')}${ln.replace(/a:ln/g, 'a:lnB')}${fill}</a:tcPr></a:tc>`
          );
        })
        .join('');
      return `<a:tr h="${rowH}">${cells}</a:tr>`;
    })
    .join('');

  return (
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="${escapeXml(node.name)}"/>` +
    `<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>` +
    `<p:xfrm><a:off x="${inToEmu(node.x)}" y="${inToEmu(node.y)}"/><a:ext cx="${inToEmu(node.w)}" cy="${inToEmu(node.h)}"/></p:xfrm>` +
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">` +
    `<a:tbl><a:tblPr firstRow="1" bandRow="1"/><a:tblGrid>${gridCols}</a:tblGrid>${trs}</a:tbl>` +
    `</a:graphicData></a:graphic></p:graphicFrame>`
  );
}

async function serializeChart(node: PptxChartNode, ctx: SlideCtx): Promise<string> {
  const rId = await ctx.registerChart(node);
  const id = ctx.nextShapeId();
  return (
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="${escapeXml(node.name)}"/>` +
    `<p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
    `<p:xfrm><a:off x="${inToEmu(node.x)}" y="${inToEmu(node.y)}"/><a:ext cx="${inToEmu(node.w)}" cy="${inToEmu(node.h)}"/></p:xfrm>` +
    `<a:graphic><a:graphicData uri="${C_NS}"><c:chart xmlns:c="${C_NS}" xmlns:r="${R_NS}" r:id="${rId}"/></a:graphicData></a:graphic></p:graphicFrame>`
  );
}

async function serializeGroup(node: PptxGroupNode, ctx: SlideCtx): Promise<string> {
  const id = ctx.nextShapeId();
  const hiddenAttr = node.visible === false ? ' hidden="1"' : '';
  const childXmls: string[] = [];
  for (const child of node.children) childXmls.push(await serializeNode(child, ctx));
  const x = inToEmu(node.x);
  const y = inToEmu(node.y);
  const w = inToEmu(node.w);
  const h = inToEmu(node.h);
  return (
    `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${id}" name="${escapeXml(node.name)}"${hiddenAttr}/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
    `<p:grpSpPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/><a:chOff x="${x}" y="${y}"/><a:chExt cx="${w}" cy="${h}"/></a:xfrm></p:grpSpPr>` +
    `${childXmls.join('')}</p:grpSp>`
  );
}

async function serializeNode(node: PptxNode, ctx: SlideCtx): Promise<string> {
  switch (node.type) {
    case 'shape':
      return serializeShape(node, ctx);
    case 'image':
      return serializeImage(node, ctx);
    case 'table':
      return serializeTable(node, ctx);
    case 'chart':
      return serializeChart(node, ctx);
    case 'group':
      return serializeGroup(node, ctx);
  }
}

function buildChartXml(chart: PptxChartNode, embedRelId: string): string {
  const tag =
    chart.chartKind === 'pie'
      ? 'c:pieChart'
      : chart.chartKind === 'line'
        ? 'c:lineChart'
        : chart.chartKind === 'area'
          ? 'c:areaChart'
          : 'c:barChart';
  const dirXml =
    tag === 'c:barChart'
      ? `<c:barDir val="${chart.chartKind === 'bar' ? 'bar' : 'col'}"/><c:grouping val="clustered"/>`
      : tag === 'c:lineChart' || tag === 'c:areaChart'
        ? '<c:grouping val="standard"/>'
        : '';

  const catCount = chart.categories.length;
  const catPts = chart.categories.map((c, i) => `<c:pt idx="${i}"><c:v>${escapeXml(c)}</c:v></c:pt>`).join('');
  const serXml = chart.series
    .map((s, idx) => {
      const col = colIndexToLetters(idx + 1);
      const valPts = s.values
        .map((v, i) => `<c:pt idx="${i}"><c:v>${Number.isFinite(Number(v)) ? Number(v) : 0}</c:v></c:pt>`)
        .join('');
      const colorXml = s.color
        ? `<c:spPr><a:solidFill><a:srgbClr val="${normalizeHexColor(s.color)}"/></a:solidFill></c:spPr>`
        : '';
      return (
        `<c:ser><c:idx val="${idx}"/><c:order val="${idx}"/>` +
        `<c:tx><c:strRef><c:f>Sheet1!$${col}$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${escapeXml(s.name)}</c:v></c:pt></c:strCache></c:strRef></c:tx>` +
        `${colorXml}` +
        `<c:cat><c:strRef><c:f>Sheet1!$A$2:$A$${catCount + 1}</c:f><c:strCache><c:ptCount val="${catCount}"/>${catPts}</c:strCache></c:strRef></c:cat>` +
        `<c:val><c:numRef><c:f>Sheet1!$${col}$2:$${col}$${catCount + 1}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${s.values.length}"/>${valPts}</c:numCache></c:numRef></c:val></c:ser>`
      );
    })
    .join('');

  const titleXml = chart.title
    ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${escapeXml(chart.title)}</a:t></a:r></a:p></c:rich></c:tx></c:title>`
    : '';
  const axesXml =
    tag === 'c:pieChart'
      ? ''
      : '<c:axId val="100"/><c:axId val="200"/>' +
        '</' +
        tag +
        '><c:catAx><c:axId val="100"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="b"/><c:crossAx val="200"/></c:catAx>' +
        '<c:valAx><c:axId val="200"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="l"/><c:crossAx val="100"/></c:valAx>';

  const plotBody =
    tag === 'c:pieChart'
      ? `<${tag}>${serXml}</${tag}>`
      : `<${tag}>${dirXml}${serXml}${axesXml}`;

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<c:chartSpace xmlns:c="${C_NS}" xmlns:a="${A_NS}" xmlns:r="${R_NS}">` +
    `<c:chart>${titleXml}<c:plotArea>${plotBody}</c:plotArea><c:legend><c:legendPos val="b"/></c:legend></c:chart>` +
    `<c:externalData r:id="${embedRelId}"><c:autoUpdate val="0"/></c:externalData></c:chartSpace>`
  );
}

function buildThemeXml(theme: PptxDesignTheme): string {
  const c = theme.colors;
  const srgb = (tag: string, hex: string) => `<a:${tag}><a:srgbClr val="${normalizeHexColor(hex)}"/></a:${tag}>`;
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<a:theme xmlns:a="${A_NS}" name="${escapeXml(theme.name)}"><a:themeElements>` +
    `<a:clrScheme name="${escapeXml(theme.name)}">` +
    `${srgb('dk1', c.dk1)}${srgb('lt1', c.lt1)}${srgb('dk2', c.dk2)}${srgb('lt2', c.lt2)}` +
    `${srgb('accent1', c.accent1)}${srgb('accent2', c.accent2)}${srgb('accent3', c.accent3)}` +
    `${srgb('accent4', c.accent4)}${srgb('accent5', c.accent5)}${srgb('accent6', c.accent6)}` +
    `${srgb('hlink', c.accent1)}${srgb('folHlink', c.accent5)}</a:clrScheme>` +
    `<a:fontScheme name="${escapeXml(theme.name)}">` +
    `<a:majorFont><a:latin typeface="${escapeXml(theme.majorFont)}"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>` +
    `<a:minorFont><a:latin typeface="${escapeXml(theme.minorFont)}"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont>` +
    `</a:fontScheme>` +
    `<a:fmtScheme name="Default"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>` +
    `<a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>` +
    `<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>` +
    `<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>` +
    `</a:themeElements></a:theme>`
  );
}

export async function serializePptx(deck: PptxDeckModel, basePackage?: OpcPackage): Promise<Uint8Array> {
  const pkg = basePackage ?? OpcPackage.create();
  const mediaExts = new Set<string>();
  const chartParts: string[] = [];
  const notesParts: string[] = [];
  let nextMediaNum = 1;
  let nextChartNum = 1;

  for (let sIdx = 0; sIdx < deck.slides.length; sIdx += 1) {
    const slide: PptxSlideModel = deck.slides[sIdx]!;
    const slideNum = sIdx + 1;
    let relSeq = 2;
    let shapeSeq = 2;
    const rels: Array<{ id: string; type: string; target: string }> = [
      { id: 'rId1', type: REL_SLIDE_LAYOUT, target: '../slideLayouts/slideLayout1.xml' },
    ];

    const ctx: SlideCtx = {
      slideNum,
      rels,
      defaultFont: deck.theme.minorFont,
      nextRelId: () => `rId${relSeq++}`,
      nextShapeId: () => shapeSeq++,
      registerImage(node) {
        if (node.dataUrl) {
          const decoded = decodeDataUrl(node.dataUrl);
          if (!decoded) return null;
          const path = node.mediaPath ?? `ppt/media/image_${nextMediaNum++}.${decoded.ext}`;
          pkg.setBytes(path, decoded.bytes);
          mediaExts.add(decoded.ext);
          const id = ctx.nextRelId();
          rels.push({ id, type: REL_IMAGE, target: `../${path.replace(/^ppt\//, '')}` });
          return id;
        }
        if (node.mediaPath && (!basePackage || basePackage.hasPart(node.mediaPath))) {
          const extMatch = /\.([a-z0-9]+)$/i.exec(node.mediaPath);
          if (extMatch) mediaExts.add(extMatch[1]!.toLowerCase());
          const id = ctx.nextRelId();
          rels.push({ id, type: REL_IMAGE, target: `../${node.mediaPath.replace(/^ppt\//, '')}` });
          return id;
        }
        return null;
      },
      async registerChart(node) {
        const chartNum = nextChartNum++;
        const chartPath = `ppt/charts/chart${chartNum}.xml`;
        const xlsxPath = `ppt/embeddings/Microsoft_Excel_Worksheet${chartNum}.xlsx`;
        const xlsxBytes = await buildEmbeddedChartXlsx(node);
        pkg.setBytes(xlsxPath, xlsxBytes, { compress: false });
        pkg.setText(chartPath, buildChartXml(node, 'rId1'));
        pkg.setText(
          `ppt/charts/_rels/chart${chartNum}.xml.rels`,
          `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
            `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
            `<Relationship Id="rId1" Type="${REL_PACKAGE}" Target="../embeddings/Microsoft_Excel_Worksheet${chartNum}.xlsx"/>` +
            `</Relationships>`,
        );
        chartParts.push(chartPath);
        const id = ctx.nextRelId();
        rels.push({ id, type: REL_CHART, target: `../charts/chart${chartNum}.xml` });
        return id;
      },
    };

    const nodeXmls: string[] = [];
    for (const el of slide.elements) nodeXmls.push(await serializeNode(el, ctx));

    if (slide.notes && slide.notes.trim().length > 0) {
      const notesPath = `ppt/notesSlides/notesSlide${slideNum}.xml`;
      notesParts.push(notesPath);
      const rId = ctx.nextRelId();
      rels.push({ id: rId, type: REL_NOTES, target: `../notesSlides/notesSlide${slideNum}.xml` });
      pkg.setText(
        notesPath,
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<p:notes xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}"><p:cSld><p:spTree>` +
          `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>` +
          `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>` +
          `<p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${escapeXml(slide.notes)}</a:t></a:r></a:p></p:txBody></p:sp>` +
          `</p:spTree></p:cSld></p:notes>`,
      );
    }

    const showAttr = slide.hidden ? ' show="0"' : '';
    const bgXml = `<p:bg><p:bgPr>${fillXml(slide.background ?? '#FFFFFF', slide.backgroundGradient)}<a:effectLst/></p:bgPr></p:bg>`;
    const slideXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<p:sld xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}"${showAttr}><p:cSld>${bgXml}<p:spTree>` +
      `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>` +
      `${nodeXmls.join('')}</p:spTree></p:cSld></p:sld>`;

    pkg.setText(`ppt/slides/slide${slideNum}.xml`, slideXml);
    pkg.setText(
      `ppt/slides/_rels/slide${slideNum}.xml.rels`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        rels.map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${escapeXml(r.target)}"/>`).join('') +
        `</Relationships>`,
    );
  }

  // Presentation & theme scaffolding
  const slideRels = deck.slides.map((_, i) => ({
    id: `rId${i + 2}`,
    type: REL_SLIDE,
    target: `slides/slide${i + 1}.xml`,
    sldId: 256 + i,
  }));

  pkg.setText(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<p:presentation xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}">` +
      `<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>` +
      `<p:sldIdLst>${slideRels.map((s) => `<p:sldId id="${s.sldId}" r:id="${s.id}"/>`).join('')}</p:sldIdLst>` +
      `<p:sldSz cx="${inToEmu(deck.widthIn)}" cy="${inToEmu(deck.heightIn)}"/>` +
      `<p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
  );

  pkg.setText(
    'ppt/_rels/presentation.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="${REL_SLIDE_MASTER}" Target="slideMasters/slideMaster1.xml"/>` +
      slideRels.map((s) => `<Relationship Id="${s.id}" Type="${s.type}" Target="${s.target}"/>`).join('') +
      `</Relationships>`,
  );

  pkg.setText('ppt/theme/theme1.xml', buildThemeXml(deck.theme));
  if (!pkg.hasPart('ppt/slideMasters/slideMaster1.xml')) {
    pkg.setText(
      'ppt/slideMasters/slideMaster1.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<p:sldMaster xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}"><p:cSld><p:spTree>` +
        `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>` +
        `<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>` +
        `<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
    );
    pkg.setText(
      'ppt/slideMasters/_rels/slideMaster1.xml.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="${REL_SLIDE_LAYOUT}" Target="../slideLayouts/slideLayout1.xml"/>` +
        `<Relationship Id="rId2" Type="${REL_THEME}" Target="../theme/theme1.xml"/></Relationships>`,
    );
  }
  if (!pkg.hasPart('ppt/slideLayouts/slideLayout1.xml')) {
    pkg.setText(
      'ppt/slideLayouts/slideLayout1.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<p:sldLayout xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}" type="blank"><p:cSld><p:spTree>` +
        `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld></p:sldLayout>`,
    );
    pkg.setText(
      'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="${REL_SLIDE_MASTER}" Target="../slideMasters/slideMaster1.xml"/></Relationships>`,
    );
  }

  if (!pkg.hasPart('_rels/.rels')) {
    pkg.setText(
      '_rels/.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>`,
    );
  }

  const defaults = [
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Default Extension="xlsx" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/>',
    ...(mediaExts.has('png') ? ['<Default Extension="png" ContentType="image/png"/>'] : []),
    ...(mediaExts.has('jpeg') || mediaExts.has('jpg')
      ? ['<Default Extension="jpeg" ContentType="image/jpeg"/>', '<Default Extension="jpg" ContentType="image/jpeg"/>']
      : []),
  ].join('');

  const overrides = [
    '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>',
    '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>',
    '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>',
    '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>',
    ...deck.slides.map(
      (_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
    ),
    ...chartParts.map(
      (p) => `<Override PartName="/${p}" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`,
    ),
    ...notesParts.map(
      (p) => `<Override PartName="/${p}" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`,
    ),
  ].join('');

  pkg.setText(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${defaults}${overrides}</Types>`,
  );

  return pkg.save();
}
