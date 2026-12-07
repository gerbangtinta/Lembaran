/**
 * Zero-dependency pure-TypeScript OOXML `.pptx` serializer owned by `@lembaran/pptx`.
 *
 * Produces a valid, standards-compliant PresentationML ZIP archive with 100% editable native PowerPoint
 * shapes, rich text boxes, tables, native vector bar charts, embedded media, and speaker notes.
 */

import {
  PPTX_DEFAULT_HEIGHT_IN,
  PPTX_DEFAULT_WIDTH_IN,
  PPTX_MAX_ELEMENTS_PER_SLIDE,
  PPTX_MAX_SLIDES,
  type PptxAlign,
  type PptxChartElement,
  type PptxDeck,
  type PptxGradient,
  type PptxImageElement,
  type PptxParagraph,
  type PptxShapeElement,
  type PptxSlide,
  type PptxTableElement,
  type PptxTextElement,
} from './schema';

const EMU_PER_INCH = 914_400;
const ENCODER = new TextEncoder();

function emu(inches: number): number {
  if (!Number.isFinite(inches)) return 0;
  return Math.max(0, Math.round(inches * EMU_PER_INCH));
}

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function hex6(color: string | undefined, fallback = '0F172A'): string {
  if (!color) return fallback;
  const clean = color.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return clean.toUpperCase();
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return clean
      .split('')
      .map((c) => c + c)
      .join('')
      .toUpperCase();
  }
  return fallback;
}

function alignAttr(align: PptxAlign | undefined): string {
  if (align === 'center') return 'ctr';
  if (align === 'right') return 'r';
  return 'l';
}

function fillXml(solid?: string, gradient?: PptxGradient): string {
  if (gradient) {
    const ang = Math.round((((gradient.angle ?? 135) % 360) + 360) % 360 * 60_000);
    return `<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="${hex6(gradient.from, '0F172A')}"/></a:gs><a:gs pos="100000"><a:srgbClr val="${hex6(gradient.to, '1E3A8A')}"/></a:gs></a:gsLst><a:lin ang="${ang}" scaled="1"/></a:gradFill>`;
  }
  if (solid && solid !== 'none' && solid !== 'transparent') {
    return `<a:solidFill><a:srgbClr val="${hex6(solid)}"/></a:solidFill>`;
  }
  return '<a:noFill/>';
}

function lineXml(stroke?: string, strokeWidth = 1): string {
  if (!stroke || stroke === 'none' || stroke === 'transparent') {
    return '<a:ln><a:noFill/></a:ln>';
  }
  const w = Math.max(6_350, Math.round(strokeWidth * 12_700));
  return `<a:ln w="${w}"><a:solidFill><a:srgbClr val="${hex6(stroke)}"/></a:solidFill></a:ln>`;
}

function shadowXml(enabled?: boolean): string {
  if (!enabled) return '';
  return '<a:effectLst><a:outerShdw blurRad="76200" dist="38100" dir="5400000" algn="ctr" rotWithShape="0"><a:srgbClr val="0F172A"><a:alpha val="16000"/></a:srgbClr></a:outerShdw></a:effectLst>';
}

function paragraphXml(p: PptxParagraph, defaultFont: string): string {
  const sz = Math.round(Math.max(8, Math.min(96, p.fontSize ?? 16)) * 100);
  const b = p.bold ? ' b="1"' : '';
  const i = p.italic ? ' i="1"' : '';
  const spc = p.letterSpacing ? ` spc="${Math.round(p.letterSpacing * 100)}"` : '';
  const font = esc(p.fontFamily ?? defaultFont);
  const color = hex6(p.color, '0F172A');
  const spcAft = p.spaceAfter ? `<a:spcAft><a:spcPts val="${Math.round(p.spaceAfter * 100)}"/></a:spcAft>` : '';
  const bullet = p.bullet
    ? '<a:buFont typeface="Arial"/><a:buChar char="•"/>'
    : '<a:buNone/>';
  const mar = p.bullet ? ' marL="228600" indent="-171450"' : '';
  return `<a:p><a:pPr algn="${alignAttr(p.align)}"${mar}>${spcAft}${bullet}</a:pPr><a:r><a:rPr lang="en-US" sz="${sz}"${b}${i}${spc} dirty="0"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="${font}"/></a:rPr><a:t>${esc(p.text)}</a:t></a:r></a:p>`;
}

function renderShapeXml(id: number, el: PptxShapeElement, defaultFont: string): string {
  const prst = el.shape === 'line' ? 'line' : el.shape;
  const txBody = el.text
    ? `<p:txBody><a:bodyPr anchor="ctr" lIns="76200" tIns="45720" rIns="76200" bIns="45720" wrap="square"/><a:lstStyle/>${paragraphXml(
        {
          text: el.text,
          fontSize: el.fontSize ?? 14,
          bold: el.bold ?? true,
          color: el.textColor ?? '#FFFFFF',
          align: el.align ?? 'center',
        },
        defaultFont,
      )}</p:txBody>`
    : '<p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody>';
  return [
    '<p:sp>',
    `<p:nvSpPr><p:cNvPr id="${id}" name="${esc(el.name ?? `Shape ${id}`)}"/>`,
    '<p:cNvSpPr/><p:nvPr/></p:nvSpPr>',
    '<p:spPr>',
    `<a:xfrm><a:off x="${emu(el.x)}" y="${emu(el.y)}"/><a:ext cx="${emu(el.w)}" cy="${emu(el.h)}"/></a:xfrm>`,
    `<a:prstGeom prst="${prst}"><a:avLst/></a:prstGeom>`,
    el.shape === 'line' ? '' : fillXml(el.fill, el.gradient),
    lineXml(el.stroke ?? (el.shape === 'line' ? el.fill ?? '#CBD5E1' : undefined), el.strokeWidth ?? 1.25),
    shadowXml(el.shadow),
    '</p:spPr>',
    txBody,
    '</p:sp>',
  ].join('');
}

function renderTextXml(id: number, el: PptxTextElement, defaultFont: string): string {
  const anchor = el.valign === 'middle' ? 'ctr' : el.valign === 'bottom' ? 'b' : 't';
  const ins = emu(el.margin ?? 0.08);
  const paras = (el.paragraphs.length > 0 ? el.paragraphs : [{ text: '' }])
    .map((p) => paragraphXml(p, defaultFont))
    .join('');
  return [
    '<p:sp>',
    `<p:nvSpPr><p:cNvPr id="${id}" name="${esc(el.name ?? `TextBox ${id}`)}"/>`,
    '<p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>',
    '<p:spPr>',
    `<a:xfrm><a:off x="${emu(el.x)}" y="${emu(el.y)}"/><a:ext cx="${emu(el.w)}" cy="${emu(el.h)}"/></a:xfrm>`,
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>',
    fillXml(el.fill),
    lineXml(el.stroke, 1),
    '</p:spPr>',
    `<p:txBody><a:bodyPr anchor="${anchor}" lIns="${ins}" tIns="${ins}" rIns="${ins}" bIns="${ins}" wrap="square"/><a:lstStyle/>${paras}</p:txBody>`,
    '</p:sp>',
  ].join('');
}

function renderTableXml(id: number, el: PptxTableElement, defaultFont: string): string {
  const cols = Math.max(1, el.headers.length);
  const colW = Math.round(emu(el.w) / cols);
  const rowCount = 1 + el.rows.length;
  const rowH = Math.max(280_000, Math.round(emu(el.h) / Math.max(1, rowCount)));
  const border = hex6(el.borderColor, 'CBD5E1');
  const hBg = hex6(el.headerBg, '0F172A');
  const hColor = hex6(el.headerColor, 'FFFFFF');
  const rBg = hex6(el.rowBg, 'FFFFFF');
  const sBg = hex6(el.stripeBg, 'F1F5F9');
  const tColor = hex6(el.textColor, '0F172A');
  const sz = el.fontSize ?? 12;

  const cellXml = (text: string, bg: string, fg: string, bold: boolean): string =>
    `<a:tc><a:txBody><a:bodyPr anchor="ctr" lIns="76200" rIns="76200" tIns="45720" bIns="45720"/><a:lstStyle/>${paragraphXml(
      { text, fontSize: sz, bold, color: `#${fg}` },
      defaultFont,
    )}</a:txBody><a:tcPr anchor="ctr"><a:lnL w="6350"><a:solidFill><a:srgbClr val="${border}"/></a:solidFill></a:lnL><a:lnR w="6350"><a:solidFill><a:srgbClr val="${border}"/></a:solidFill></a:lnR><a:lnT w="6350"><a:solidFill><a:srgbClr val="${border}"/></a:solidFill></a:lnT><a:lnB w="6350"><a:solidFill><a:srgbClr val="${border}"/></a:solidFill></a:lnB><a:solidFill><a:srgbClr val="${bg}"/></a:solidFill></a:tcPr></a:tc>`;

  const gridCols = Array.from({ length: cols }, () => `<a:gridCol w="${colW}"/>`).join('');
  const headerRow = `<a:tr h="${rowH}">${el.headers.map((h) => cellXml(h, hBg, hColor, true)).join('')}</a:tr>`;
  const bodyRows = el.rows
    .slice(0, 14)
    .map((row, idx) => {
      const bg = idx % 2 === 1 ? sBg : rBg;
      const cells = Array.from({ length: cols }, (_, c) => cellXml(row[c] ?? '', bg, tColor, false)).join('');
      return `<a:tr h="${rowH}">${cells}</a:tr>`;
    })
    .join('');

  return [
    '<p:graphicFrame>',
    `<p:nvGraphicFramePr><p:cNvPr id="${id}" name="${esc(el.name ?? `Table ${id}`)}"/>`,
    '<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>',
    `<p:xfrm><a:off x="${emu(el.x)}" y="${emu(el.y)}"/><a:ext cx="${emu(el.w)}" cy="${emu(el.h)}"/></p:xfrm>`,
    '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">',
    `<a:tbl><a:tblPr firstRow="1" bandRow="1"/><a:tblGrid>${gridCols}</a:tblGrid>${headerRow}${bodyRows}</a:tbl>`,
    '</a:graphicData></a:graphic>',
    '</p:graphicFrame>',
  ].join('');
}

/** Compiles a native editable vector bar/hbar chart from individual PowerPoint shapes & text boxes. */
function renderChartShapes(
  nextId: () => number,
  el: PptxChartElement,
  defaultFont: string,
): string {
  const data = el.data.slice(0, 8);
  if (data.length === 0) return '';
  const palette = [el.accentColor ?? '#2563EB', '#0F766E', '#D97706', '#DC2626', '#7C3AED', '#0284C7'];
  const maxVal = Math.max(1, ...data.map((d) => Math.abs(d.value)));
  const out: string[] = [];

  // Card backdrop
  out.push(
    renderShapeXml(
      nextId(),
      {
        type: 'shape',
        shape: 'roundRect',
        x: el.x,
        y: el.y,
        w: el.w,
        h: el.h,
        fill: el.surfaceBg ?? '#FFFFFF',
        stroke: el.borderColor ?? '#CBD5E1',
        shadow: true,
        name: `${el.name ?? 'Chart'} Frame`,
      },
      defaultFont,
    ),
  );

  if (el.title) {
    out.push(
      renderTextXml(
        nextId(),
        {
          type: 'text',
          x: el.x + 0.25,
          y: el.y + 0.16,
          w: el.w - 0.5,
          h: 0.42,
          paragraphs: [{ text: el.title, fontSize: 15, bold: true, color: el.textColor ?? '#0F172A' }],
        },
        defaultFont,
      ),
    );
  }

  const topOff = el.title ? 0.68 : 0.25;
  if (el.chartType === 'hbar') {
    const labelW = Math.min(2.0, el.w * 0.32);
    const barAreaW = Math.max(1.0, el.w - labelW - 1.1);
    const rowH = Math.min(0.55, (el.h - topOff - 0.25) / data.length);
    data.forEach((d, idx) => {
      const ry = el.y + topOff + idx * rowH;
      const bw = Math.max(0.12, (Math.abs(d.value) / maxVal) * barAreaW);
      const color = d.color ?? palette[idx % palette.length]!;
      out.push(
        renderTextXml(
          nextId(),
          {
            type: 'text',
            x: el.x + 0.18,
            y: ry,
            w: labelW,
            h: rowH * 0.85,
            valign: 'middle',
            paragraphs: [{ text: d.label, fontSize: 11, bold: true, color: el.mutedColor ?? '#475569', align: 'right' }],
          },
          defaultFont,
        ),
        renderShapeXml(
          nextId(),
          {
            type: 'shape',
            shape: 'roundRect',
            x: el.x + labelW + 0.26,
            y: ry + rowH * 0.16,
            w: bw,
            h: Math.max(0.18, rowH * 0.56),
            fill: color,
            name: `Bar ${d.label}`,
          },
          defaultFont,
        ),
        renderTextXml(
          nextId(),
          {
            type: 'text',
            x: el.x + labelW + 0.32 + bw,
            y: ry,
            w: 0.8,
            h: rowH * 0.85,
            valign: 'middle',
            paragraphs: [{ text: `${d.value}${el.unit ?? ''}`, fontSize: 11, bold: true, color: el.textColor ?? '#0F172A' }],
          },
          defaultFont,
        ),
      );
    });
    return out.join('');
  }

  // Vertical bars
  const plotX = el.x + 0.35;
  const plotW = Math.max(1.0, el.w - 0.7);
  const plotH = Math.max(0.8, el.h - topOff - 0.72);
  const gap = 0.18;
  const barW = Math.max(0.25, (plotW - gap * (data.length - 1)) / data.length);
  const baseY = el.y + topOff + plotH;

  data.forEach((d, idx) => {
    const bh = Math.max(0.14, (Math.abs(d.value) / maxVal) * (plotH - 0.35));
    const bx = plotX + idx * (barW + gap);
    const by = baseY - bh;
    const color = d.color ?? palette[idx % palette.length]!;
    out.push(
      renderTextXml(
        nextId(),
        {
          type: 'text',
          x: bx - 0.05,
          y: by - 0.32,
          w: barW + 0.1,
          h: 0.3,
          paragraphs: [{ text: `${d.value}${el.unit ?? ''}`, fontSize: 11, bold: true, align: 'center', color: el.textColor ?? '#0F172A' }],
        },
        defaultFont,
      ),
      renderShapeXml(
        nextId(),
        {
          type: 'shape',
          shape: 'roundRect',
          x: bx,
          y: by,
          w: barW,
          h: bh,
          fill: color,
          name: `Bar ${d.label}`,
        },
        defaultFont,
      ),
      renderTextXml(
        nextId(),
        {
          type: 'text',
          x: bx - 0.05,
          y: baseY + 0.04,
          w: barW + 0.1,
          h: 0.45,
          paragraphs: [{ text: d.label, fontSize: 10, bold: true, align: 'center', color: el.mutedColor ?? '#475569' }],
        },
        defaultFont,
      ),
    );
  });

  return out.join('');
}

interface MediaAsset {
  fileName: string;
  ext: string;
  mime: string;
  bytes: Uint8Array;
}

function decodeDataImage(dataUrl: string): { ext: string; mime: string; bytes: Uint8Array } | null {
  const m = /^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl.trim());
  if (!m) return null;
  const rawExt = m[1]!.toLowerCase();
  const ext = rawExt === 'jpg' ? 'jpeg' : rawExt;
  const bin = atob(m[2]!);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return { ext, mime: `image/${ext}`, bytes };
}

function renderPictureXml(id: number, rId: string, el: PptxImageElement): string {
  return [
    '<p:pic>',
    `<p:nvPicPr><p:cNvPr id="${id}" name="${esc(el.name ?? el.alt ?? `Image ${id}`)}"/>`,
    '<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>',
    `<p:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>`,
    `<p:spPr><a:xfrm><a:off x="${emu(el.x)}" y="${emu(el.y)}"/><a:ext cx="${emu(el.w)}" cy="${emu(el.h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>`,
    '</p:pic>',
  ].join('');
}

// ---- Minimal zero-dependency PKZIP (Store) builder ----

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZip(entries: Array<{ name: string; bytes: Uint8Array }>): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = ENCODER.encode(entry.name);
    const data = entry.bytes;
    const crc = crc32(data);

    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 0, true); // store
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lh.set(nameBytes, 30);
    localParts.push(lh, data);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);
    centralParts.push(ch);

    offset += lh.length + data.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const total = offset + centralSize + eocd.length;
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const part of localParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  out.set(eocd, cursor);
  return out;
}

/** Serializes a `PptxDeck` into real, 100% editable OOXML `.pptx` bytes. */
export function serializePptx(deck: PptxDeck): Uint8Array {
  const slides: PptxSlide[] =
    deck.slides.length > 0
      ? deck.slides.slice(0, PPTX_MAX_SLIDES)
      : [{ background: '#FFFFFF', elements: [{ type: 'text', x: 1, y: 2, w: 11, h: 2, paragraphs: [{ text: deck.title || 'Untitled Presentation', fontSize: 36, bold: true }] }] }];

  const widthEmu = emu(deck.widthIn ?? PPTX_DEFAULT_WIDTH_IN);
  const heightEmu = emu(deck.heightIn ?? PPTX_DEFAULT_HEIGHT_IN);
  const defaultFont = deck.fontFamily || 'Calibri';

  const files: Array<{ name: string; bytes: Uint8Array }> = [];
  const addText = (name: string, text: string) => files.push({ name, bytes: ENCODER.encode(text) });

  const mediaAssets: MediaAsset[] = [];
  const notesSlideIndices: number[] = [];
  const usedExts = new Set<string>();

  slides.forEach((slide, slideIdx) => {
    const slideNum = slideIdx + 1;
    let shapeId = 2;
    const nextId = () => (shapeId += 1);
    const rels: string[] = [
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>',
    ];
    let relSeq = 2;

    const spXmlParts: string[] = [];
    for (const el of slide.elements.slice(0, PPTX_MAX_ELEMENTS_PER_SLIDE)) {
      if (el.type === 'shape') spXmlParts.push(renderShapeXml(nextId(), el, defaultFont));
      else if (el.type === 'text') spXmlParts.push(renderTextXml(nextId(), el, defaultFont));
      else if (el.type === 'table') spXmlParts.push(renderTableXml(nextId(), el, defaultFont));
      else if (el.type === 'chart') spXmlParts.push(renderChartShapes(nextId, el, defaultFont));
      else if (el.type === 'image') {
        const decoded = decodeDataImage(el.dataUrl);
        if (!decoded) continue;
        const mediaIdx = mediaAssets.length + 1;
        const fileName = `image${mediaIdx}.${decoded.ext}`;
        mediaAssets.push({ fileName, ...decoded });
        usedExts.add(decoded.ext);
        const rId = `rId${relSeq++}`;
        rels.push(
          `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${fileName}"/>`,
        );
        spXmlParts.push(renderPictureXml(nextId(), rId, el));
      }
    }

    if (slide.notes && slide.notes.trim().length > 0) {
      notesSlideIndices.push(slideNum);
      const rId = `rId${relSeq++}`;
      rels.push(
        `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide${slideNum}.xml"/>`,
      );
      addText(
        `ppt/notesSlides/notesSlide${slideNum}.xml`,
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1200"/><a:t>${esc(slide.notes.trim())}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>`,
      );
      addText(
        `ppt/notesSlides/_rels/notesSlide${slideNum}.xml.rels`,
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="../slides/slide${slideNum}.xml"/></Relationships>`,
      );
    }

    const bgXml = `<p:bg><p:bgPr>${fillXml(slide.background, slide.backgroundGradient)}<a:effectLst/></p:bgPr></p:bg>`;
    addText(
      `ppt/slides/slide${slideNum}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld>${bgXml}<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${spXmlParts.join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`,
    );
    addText(
      `ppt/slides/_rels/slide${slideNum}.xml.rels`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`,
    );
  });

  for (const asset of mediaAssets) {
    files.push({ name: `ppt/media/${asset.fileName}`, bytes: asset.bytes });
  }

  // Content types
  const mediaDefaults = [...usedExts]
    .map((ext) => `<Default Extension="${ext}" ContentType="image/${ext}"/>`)
    .join('');
  const slideOverrides = slides
    .map(
      (_, i) =>
        `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
    )
    .join('');
  const notesOverrides = notesSlideIndices
    .map(
      (num) =>
        `<Override PartName="/ppt/notesSlides/notesSlide${num}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`,
    )
    .join('');

  addText(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${mediaDefaults}<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>${slideOverrides}${notesOverrides}</Types>`,
  );

  addText(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`,
  );

  addText(
    'docProps/core.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(deck.title || 'Presentation')}</dc:title><dc:creator>${esc(deck.author || 'Cendekia / Lembaran')}</dc:creator><dc:subject>${esc(deck.subject || '')}</dc:subject></cp:coreProperties>`,
  );
  addText(
    'docProps/app.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Lembaran.Pptx</Application><Slides>${slides.length}</Slides></Properties>`,
  );

  const presRels = [
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>',
    ...slides.map(
      (_, i) =>
        `<Relationship Id="rId${i + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`,
    ),
  ].join('');
  const sldIdLst = slides
    .map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`)
    .join('');

  addText(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${sldIdLst}</p:sldIdLst><p:sldSz cx="${widthEmu}" cy="${heightEmu}" type="screen16x9"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
  );
  addText(
    'ppt/_rels/presentation.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presRels}</Relationships>`,
  );

  addText(
    'ppt/slideMasters/slideMaster1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
  );
  addText(
    'ppt/slideMasters/_rels/slideMaster1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>`,
  );

  addText(
    'ppt/slideLayouts/slideLayout1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1"><p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
  );
  addText(
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`,
  );

  addText(
    'ppt/theme/theme1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Lembaran"><a:themeElements><a:clrScheme name="Lembaran"><a:dk1><a:srgbClr val="0F172A"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1E293B"/></a:dk2><a:lt2><a:srgbClr val="F8FAFC"/></a:lt2><a:accent1><a:srgbClr val="2563EB"/></a:accent1><a:accent2><a:srgbClr val="0F766E"/></a:accent2><a:accent3><a:srgbClr val="D97706"/></a:accent3><a:accent4><a:srgbClr val="DC2626"/></a:accent4><a:accent5><a:srgbClr val="7C3AED"/></a:accent5><a:accent6><a:srgbClr val="0284C7"/></a:accent6><a:hlink><a:srgbClr val="2563EB"/></a:hlink><a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink></a:clrScheme><a:fontScheme name="Lembaran"><a:majorFont><a:latin typeface="${esc(defaultFont)}"/></a:majorFont><a:minorFont><a:latin typeface="${esc(defaultFont)}"/></a:minorFont></a:fontScheme><a:fmtScheme name="Lembaran"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`,
  );

  return buildZip(files);
}
