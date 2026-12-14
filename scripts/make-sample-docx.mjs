// Writes samples/hello.docx: a real, valid DOCX with headings, runs, lists, two tables (one
// splitting across pages with a repeating header row), inline + anchored pictures, running
// header/footer with PAGE/NUMPAGES fields, a page break and a landscape section break, so the
// Word reader is exercised against genuine OOXML rather than a mock.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import JSZip from 'jszip';

const ROOT = resolve(import.meta.dirname, '..');

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** A small two-tone PNG (green header band + light body) built with zlib, no dependencies. */
function makeSamplePng(width = 96, height = 48) {
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3);
    row[0] = 0;
    for (let x = 0; x < width; x++) {
      const band = y < height / 3;
      const accent = (x + y) % 17 === 0;
      const r = band ? 44 : accent ? 176 : 219;
      const g = band ? 106 : accent ? 106 : 233;
      const b = band ? 67 : accent ? 74 : 218;
      row[1 + x * 3] = r;
      row[2 + x * 3] = g;
      row[3 + x * 3] = b;
    }
    rows.push(row);
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const paragraph = (text, style) =>
  `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

const richParagraph = (runs) =>
  `<w:p>${runs
    .map((run) => {
      const props = [
        run.bold ? '<w:b/>' : '',
        run.italic ? '<w:i/>' : '',
        run.color ? `<w:color w:val="${run.color}"/>` : '',
        run.highlight ? `<w:highlight w:val="${run.highlight}"/>` : '',
      ].join('');
      return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${run.text}</w:t></w:r>`;
    })
    .join('')}</w:p>`;

const bullet = (text) =>
  `<w:p><w:pPr><w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;

const cell = (text, width) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>${paragraph(text)}</w:tc>`;
const headerCell = (text, width) =>
  `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/><w:shd w:val="clear" w:fill="EEF2F7"/></w:tcPr>${richParagraph([{ text, bold: true }])}</w:tc>`;

const table = (gridCols, header, rows) => {
  const grid = `<w:tblGrid>${gridCols.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>`;
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map((edge) => `<w:${edge} w:val="single" w:sz="6" w:space="0" w:color="BFBFBF"/>`)
    .join('');
  const headRow = `<w:tr><w:trPr><w:tblHeader/></w:trPr>${header.map((text, i) => headerCell(text, gridCols[i])).join('')}</w:tr>`;
  const bodyRows = rows
    .map((row) => `<w:tr>${row.map((text, i) => cell(text, gridCols[i])).join('')}</w:tr>`)
    .join('');
  return `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${borders}</w:tblBorders><w:tblCellMar><w:left w:w="108" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr>${grid}${headRow}${bodyRows}</w:tbl>`;
};

const drawingGraphic = (rId, cx, cy, docPrId, name) =>
  `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
  `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
  `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
  `<pic:nvPicPr><pic:cNvPr id="${docPrId}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr>` +
  `<pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
  `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
  `</pic:pic></a:graphicData></a:graphic>`;

const inlineImage = (rId, name, widthIn, heightIn) => {
  const cx = Math.round(widthIn * 914400);
  const cy = Math.round(heightIn * 914400);
  return (
    `<w:p><w:r><w:drawing>` +
    `<wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:docPr id="1" name="${name}" descr="${name}"/>` +
    drawingGraphic(rId, cx, cy, 1, name) +
    `</wp:inline></w:drawing></w:r></w:p>`
  );
};

const anchoredImage = (rId, name, widthIn, heightIn, xIn, yIn) => {
  const cx = Math.round(widthIn * 914400);
  const cy = Math.round(heightIn * 914400);
  const xEmu = Math.round(xIn * 914400);
  const yEmu = Math.round(yIn * 914400);
  return (
    `<w:p><w:r><w:drawing>` +
    `<wp:anchor xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="114300" distR="114300" simplePos="0" relativeHeight="251658240" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">` +
    `<wp:simplePos x="0" y="0"/>` +
    `<wp:positionH relativeFrom="margin"><wp:posOffset>${xEmu}</wp:posOffset></wp:positionH>` +
    `<wp:positionV relativeFrom="margin"><wp:posOffset>${yEmu}</wp:posOffset></wp:positionV>` +
    `<wp:extent cx="${cx}" cy="${cy}"/><wp:wrapSquare wrapText="bothSides"/>` +
    `<wp:docPr id="2" name="${name}" descr="${name}"/>` +
    drawingGraphic(rId, cx, cy, 2, name) +
    `</wp:anchor></w:drawing></w:r></w:p>`
  );
};

const fieldRun = (instr) =>
  `<w:r><w:fldChar w:fldCharType="begin"/></w:r>` +
  `<w:r><w:instrText xml:space="preserve"> ${instr} </w:instrText></w:r>` +
  `<w:r><w:fldChar w:fldCharType="separate"/></w:r>` +
  `<w:r><w:t>1</w:t></w:r>` +
  `<w:r><w:fldChar w:fldCharType="end"/></w:r>`;

const footer = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t xml:space="preserve">Page </w:t></w:r>${fieldRun('PAGE')}<w:r><w:t xml:space="preserve"> of </w:t></w:r>${fieldRun('NUMPAGES')}</w:p>
</w:ftr>`;

const header = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:t xml:space="preserve">Lembaran reader fixture — running header</w:t></w:r></w:p>
</w:hdr>`;

const firstSectionSectPr =
  `<w:sectPr><w:headerReference w:type="default" r:id="rId3"/><w:footerReference w:type="default" r:id="rId4"/>` +
  `<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr>`;

const landscapeSectionSectPr =
  `<w:sectPr><w:headerReference w:type="default" r:id="rId3"/><w:footerReference w:type="default" r:id="rId4"/>` +
  `<w:type w:val="nextPage"/><w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr>`;

const body = [
  paragraph('Lembaran reader fixture', 'Title'),
  richParagraph([
    { text: 'This document exists to prove the ' },
    { text: 'Word', bold: true },
    { text: ' reader lays out real OOXML: styles, runs, lists, tables, pictures and page breaks.' },
  ]),
  paragraph('Section one — text and emphasis', 'Heading1'),
  richParagraph([
    { text: 'Bold', bold: true },
    { text: ' • ' },
    { text: 'italic', italic: true },
    { text: ' • ' },
    { text: 'colour', color: 'C2410C' },
    { text: ' • ' },
    { text: 'highlighted', highlight: 'yellow' },
    { text: ' • plain. Everything is rendered locally; the file never leaves the device.' },
  ]),
  bullet('A list item, so numbering survives the trip.'),
  bullet('A second list item, with the word banana, for the find box.'),
  bullet('A third list item.'),
  paragraph('Section two — a table, pictures and pages', 'Heading1'),
  table(
    [3600, 3600, 2400],
    ['Format', 'Engine', 'License'],
    [
      ['PDF', 'pdfjs-dist', 'Apache-2.0'],
      ['CSV', 'papaparse', 'MIT'],
      ['Word', 'Lembaran DOCX engine', 'GPL-3.0-only'],
    ],
  ),
  paragraph('The picture below is inline and flows with the text. The small square is anchored to the margin.'),
  inlineImage('rId5', 'Sample chart', 3.2, 1.6),
  anchoredImage('rId5', 'Anchored sample mark', 0.9, 0.9, 4.4, 2.2),
  ...Array.from({ length: 10 }, (_, index) =>
    paragraph(
      `Filler paragraph ${index + 1}. Long enough to wrap across a line so pagination has something to do, and to push the next table onto another sheet.`,
    ),
  ),
  paragraph('A long table whose header row repeats on every page it spans', 'Heading2'),
  table(
    [900, 4200, 4500],
    ['#', 'Item', 'Note'],
    Array.from({ length: 34 }, (_, index) => [
      `${index + 1}`,
      `Carried-over row ${index + 1}`,
      index % 2 === 0 ? 'Splits across pages' : 'Header repeats above',
    ]),
  ),
  '<w:p><w:r><w:br w:type="page"/></w:r></w:p>',
  paragraph('Section three — after the page break', 'Heading1'),
  paragraph('If you can read this, the reader honoured an explicit page break in the source document.'),
  richParagraph([
    { text: 'Find the word ' },
    { text: 'banana', bold: true },
    { text: ' in this document to see the search highlight.' },
  ]),
  `<w:p><w:pPr>${firstSectionSectPr}</w:pPr></w:p>`,
  paragraph('Landscape appendix — a second section', 'Heading1'),
  paragraph('This section is Letter landscape with its own margins and the same running header and footer.'),
];

const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
  <w:body>
${body.join('\n')}
    ${landscapeSectionSectPr}
  </w:body>
</w:document>`;

const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault>
    <w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
  <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="48"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/><w:color w:val="1F2937"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/><w:color w:val="1F2937"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:pPr><w:ind w:left="720"/></w:pPr></w:style>
  <w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblCellMar><w:left w:w="108" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
</w:styles>`;

const numbering = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
</w:numbering>`;

const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
  <Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>
  <Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;

const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

const documentRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>
  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>
  <Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
</Relationships>`;

const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>Lembaran reader fixture</dc:title>
  <dc:creator>Lembaran</dc:creator>
  <cp:lastModifiedBy>Lembaran</cp:lastModifiedBy>
  <dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified>
</cp:coreProperties>`;

const app = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
  <Application>Lembaran</Application>
</Properties>`;

const zip = new JSZip();
zip.file('[Content_Types].xml', contentTypes);
zip.file('_rels/.rels', rootRels);
zip.file('word/document.xml', document);
zip.file('word/styles.xml', styles);
zip.file('word/numbering.xml', numbering);
zip.file('word/header1.xml', header);
zip.file('word/footer1.xml', footer);
zip.file('word/media/image1.png', makeSamplePng(), { binary: true });
zip.file('word/_rels/document.xml.rels', documentRels);
zip.file('docProps/core.xml', core);
zip.file('docProps/app.xml', app);

const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
const target = resolve(ROOT, 'samples/hello.docx');
writeFileSync(target, bytes);
console.log(`wrote samples/hello.docx (${(bytes.length / 1024).toFixed(1)} KB)`);
