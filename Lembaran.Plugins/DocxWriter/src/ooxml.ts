/**
 * Zero-dependency OOXML `.docx` serializer for `Cendekia.Plugin/DocxWriter`.
 * Supports standard journal submission layout, alignment, academic tables, running headers/footers,
 * and embedded PNG images (`word/media/imageN.png` + `<w:drawing>`).
 */

export type RichAlign = 'left' | 'center' | 'right' | 'both';

export interface RichLayoutOptions {
  style?: 'standard-submission';
  runningHeader?: string;
  pageNumbers?: boolean;
  marginsIn?: number;
  keywords?: readonly string[];
  metaLine?: string;
}

export type RichDocxBlock =
  | { kind: 'heading'; level: 1 | 2 | 3; text: string; align?: RichAlign }
  | { kind: 'paragraph'; text: string; align?: RichAlign; italic?: boolean; bold?: boolean }
  | { kind: 'bullet'; text: string; align?: RichAlign }
  | { kind: 'table'; head: readonly string[]; rows: readonly (readonly string[])[] }
  | {
      kind: 'image';
      pngBytes: Uint8Array;
      widthPx: number;
      heightPx: number;
      align?: 'left' | 'center' | 'right';
      caption?: string;
    };

export interface RichDocxDocument {
  title: string;
  subtitle?: string;
  blocks: readonly RichDocxBlock[];
  layout?: RichLayoutOptions;
}

const ENCODER = new TextEncoder();

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(entries: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = ENCODER.encode(entry.name);
    const crc = crc32(entry.data);
    const size = entry.data.length;

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    localParts.push(local, entry.data);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    centralParts.push(central);
    offset += local.length + size;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const total = offset + centralSize + eocd.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(eocd, pos);
  return out;
}

function paragraphXml(
  text: string,
  opts: {
    font?: string;
    sizePt?: number;
    bold?: boolean;
    italic?: boolean;
    color?: string;
    align?: RichAlign;
    spaceBefore?: number;
    spaceAfter?: number;
    lineRule?: number;
    bullet?: boolean;
  } = {},
): string {
  const jc = opts.align ? `<w:jc w:val="${opts.align}"/>` : '';
  const spacing = `<w:spacing w:before="${opts.spaceBefore ?? 0}" w:after="${opts.spaceAfter ?? 120}" w:line="${opts.lineRule ?? 276}" w:lineRule="auto"/>`;
  const indent = opts.bullet ? '<w:ind w:left="360" w:hanging="180"/>' : '';
  const pPr = `<w:pPr>${spacing}${indent}${jc}</w:pPr>`;

  const font = opts.font ?? 'Georgia';
  const sz = Math.round((opts.sizePt ?? 11) * 2);
  const rPrParts = [
    `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}"/>`,
    `<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>`,
  ];
  if (opts.bold) rPrParts.push('<w:b/>');
  if (opts.italic) rPrParts.push('<w:i/>');
  if (opts.color) rPrParts.push(`<w:color w:val="${opts.color}"/>`);

  const prefix = opts.bullet ? '•  ' : '';
  return `<w:p>${pPr}<w:r><w:rPr>${rPrParts.join('')}</w:rPr><w:t xml:space="preserve">${escapeXml(prefix + text)}</w:t></w:r></w:p>`;
}

function tableXml(head: readonly string[], rows: readonly (readonly string[])[]): string {
  const cols = Math.max(1, head.length);
  const cellW = Math.floor(9360 / cols);
  const borders =
    '<w:tblBorders>' +
    '<w:top w:val="single" w:sz="8" w:space="0" w:color="1F2937"/>' +
    '<w:bottom w:val="single" w:sz="8" w:space="0" w:color="1F2937"/>' +
    '<w:insideH w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/>' +
    '<w:left w:val="none"/><w:right w:val="none"/><w:insideV w:val="none"/>' +
    '</w:tblBorders>';
  const tblPr = `<w:tblPr><w:tblW w:w="9360" w:type="dxa"/>${borders}</w:tblPr>`;

  const cell = (text: string, header: boolean) => {
    const shd = header ? '<w:shd w:val="clear" w:fill="F3F4F6"/>' : '';
    const tcPr = `<w:tcPr><w:tcW w:w="${cellW}" w:type="dxa"/>${shd}<w:tcMar><w:top w:w="80" w:type="dxa"/><w:bottom w:w="80" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tcMar></w:tcPr>`;
    const p = paragraphXml(text, {
      font: 'Calibri',
      sizePt: header ? 9.5 : 9,
      bold: header,
      spaceAfter: 20,
      lineRule: 240,
    });
    return `<w:tc>${tcPr}${p}</w:tc>`;
  };

  const headRow = `<w:tr><w:trPr><w:tblHeader/></w:trPr>${head.map((h) => cell(h, true)).join('')}</w:tr>`;
  const bodyRows = rows.map((r) => `<w:tr>${r.map((c) => cell(c, false)).join('')}</w:tr>`).join('');
  return `<w:tbl>${tblPr}${headRow}${bodyRows}</w:tbl>${paragraphXml('', { spaceAfter: 80 })}`;
}

function imageParagraphXml(
  rId: string,
  docPrId: number,
  widthPx: number,
  heightPx: number,
  align: 'left' | 'center' | 'right' = 'center',
  caption?: string,
): string {
  const maxWidthEmu = 5_800_000; // ~6.34 inches inside 1-inch margins
  const rawW = Math.max(120, widthPx) * 9525;
  const rawH = Math.max(80, heightPx) * 9525;
  const scale = rawW > maxWidthEmu ? maxWidthEmu / rawW : 1;
  const cx = Math.round(rawW * scale);
  const cy = Math.round(rawH * scale);

  const imgP =
    `<w:p><w:pPr><w:spacing w:before="140" w:after="${caption ? 60 : 140}"/><w:jc w:val="${align}"/></w:pPr>` +
    `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:docPr id="${docPrId}" name="Figure ${docPrId}"/>` +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
    `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:nvPicPr><pic:cNvPr id="${docPrId}" name="image${docPrId}.png"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;

  if (!caption) return imgP;
  const capP = paragraphXml(caption, {
    font: 'Calibri',
    sizePt: 9.5,
    italic: true,
    color: '4B5563',
    align,
    spaceBefore: 0,
    spaceAfter: 160,
    lineRule: 240,
  });
  return imgP + capP;
}

export function needsRichOoxml(doc: RichDocxDocument): boolean {
  if (doc.layout) return true;
  return doc.blocks.some(
    (b) =>
      b.kind === 'image' ||
      ('align' in b && b.align !== undefined) ||
      (b.kind === 'paragraph' && (b.bold || b.italic)),
  );
}

export function serializeRichDocx(doc: RichDocxDocument): Uint8Array {
  const layout = doc.layout ?? {};
  const marginsTwips = Math.round((layout.marginsIn ?? 1) * 1440);
  const bodyParts: string[] = [];

  bodyParts.push(
    paragraphXml(doc.title, {
      font: 'Calibri',
      sizePt: 18,
      bold: true,
      color: '111827',
      align: 'center',
      spaceBefore: 80,
      spaceAfter: 80,
      lineRule: 260,
    }),
  );
  if (doc.subtitle) {
    bodyParts.push(
      paragraphXml(doc.subtitle, {
        font: 'Calibri',
        sizePt: 11,
        italic: true,
        color: '4B5563',
        align: 'center',
        spaceAfter: 140,
      }),
    );
  }
  if (layout.metaLine) {
    bodyParts.push(
      paragraphXml(layout.metaLine, {
        font: 'Calibri',
        sizePt: 9.5,
        color: '6B7280',
        align: 'center',
        spaceAfter: 180,
      }),
    );
  }
  if (layout.keywords && layout.keywords.length > 0) {
    bodyParts.push(
      paragraphXml(`Keywords: ${layout.keywords.join('; ')}`, {
        font: 'Calibri',
        sizePt: 9.5,
        italic: true,
        color: '374151',
        spaceAfter: 180,
      }),
    );
  }

  const mediaEntries: Array<{ rId: string; path: string; bytes: Uint8Array }> = [];
  let imageCounter = 0;

  for (const block of doc.blocks) {
    if (block.kind === 'heading') {
      const sizePt = block.level === 1 ? 13.5 : block.level === 2 ? 11.5 : 10.5;
      bodyParts.push(
        paragraphXml(block.text, {
          font: 'Calibri',
          sizePt,
          bold: true,
          color: block.level === 1 ? '111827' : '1F2937',
          align: block.align ?? 'left',
          spaceBefore: block.level === 1 ? 220 : 140,
          spaceAfter: 80,
          lineRule: 240,
        }),
      );
    } else if (block.kind === 'paragraph') {
      bodyParts.push(
        paragraphXml(block.text, {
          font: 'Georgia',
          sizePt: 11,
          bold: block.bold,
          italic: block.italic,
          align: block.align ?? (layout.style === 'standard-submission' ? 'both' : 'left'),
          spaceAfter: 120,
          lineRule: 276,
        }),
      );
    } else if (block.kind === 'bullet') {
      bodyParts.push(
        paragraphXml(block.text, {
          font: 'Georgia',
          sizePt: 10.5,
          align: block.align ?? 'left',
          spaceAfter: 80,
          lineRule: 260,
          bullet: true,
        }),
      );
    } else if (block.kind === 'table') {
      bodyParts.push(tableXml(block.head, block.rows));
    } else if (block.kind === 'image') {
      imageCounter += 1;
      const rId = `rIdImg${imageCounter}`;
      const path = `media/image${imageCounter}.png`;
      mediaEntries.push({ rId, path, bytes: block.pngBytes });
      bodyParts.push(
        imageParagraphXml(rId, imageCounter, block.widthPx, block.heightPx, block.align ?? 'center', block.caption),
      );
    }
  }

  const runningHeader = layout.runningHeader ?? doc.title.slice(0, 60);
  const headerXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    paragraphXml(runningHeader, { font: 'Calibri', sizePt: 8.5, italic: true, color: '6B7280', align: 'right', spaceAfter: 0 }) +
    `</w:hdr>`;

  const footerXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:p><w:pPr><w:jc w:val="center"/></w:pPr>` +
    `<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="18"/><w:color w:val="6B7280"/></w:rPr>` +
    `<w:fldChar w:fldCharType="begin"/><w:instrText xml:space="preserve"> PAGE </w:instrText><w:fldChar w:fldCharType="separate"/><w:t>1</w:t><w:fldChar w:fldCharType="end"/></w:r></w:p>` +
    `</w:ftr>`;

  const sectPr =
    `<w:sectPr>` +
    `<w:headerReference w:type="default" r:id="rIdHeader"/>` +
    `<w:footerReference w:type="default" r:id="rIdFooter"/>` +
    `<w:titlePg/>` +
    `<w:pgSz w:w="12240" w:h="15840"/>` +
    `<w:pgMar w:top="${marginsTwips}" w:right="${marginsTwips}" w:bottom="${marginsTwips}" w:left="${marginsTwips}" w:header="720" w:footer="720"/>` +
    `</w:sectPr>`;

  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
    `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">` +
    `<w:body>${bodyParts.join('')}${sectPr}</w:body></w:document>`;

  const docRels = [
    `<Relationship Id="rIdHeader" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>`,
    `<Relationship Id="rIdFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>`,
    ...mediaEntries.map(
      (m) =>
        `<Relationship Id="${m.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${m.path}"/>`,
    ),
  ];

  const documentRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${docRels.join('')}</Relationships>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>`;

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Default Extension="png" ContentType="image/png"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>` +
    `<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>` +
    `</Types>`;

  const entries: Array<{ name: string; data: Uint8Array }> = [
    { name: '[Content_Types].xml', data: ENCODER.encode(contentTypesXml) },
    { name: '_rels/.rels', data: ENCODER.encode(rootRelsXml) },
    { name: 'word/document.xml', data: ENCODER.encode(documentXml) },
    { name: 'word/_rels/document.xml.rels', data: ENCODER.encode(documentRelsXml) },
    { name: 'word/header1.xml', data: ENCODER.encode(headerXml) },
    { name: 'word/footer1.xml', data: ENCODER.encode(footerXml) },
    ...mediaEntries.map((m) => ({ name: `word/${m.path}`, data: m.bytes })),
  ];

  return buildZip(entries);
}
