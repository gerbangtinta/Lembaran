/**
 * A `.docx`, written here.
 *
 * A Word file is a ZIP of XML parts. Everything the three documents need — headings, paragraphs, bullets, a table
 * — is a few hundred bytes of `wordprocessingml`, so this is written rather than depended on: no library, no
 * licence row, no second writer to keep in step, and the bytes can be asserted in a test.
 *
 * The ZIP entries are **stored**, not deflated. Word accepts that, and a page of prose is a few kB, so the trade
 * is a slightly larger file for a writer with no compressor in it.
 */

export type HeadingLevel = 1 | 2 | 3;

export type DocxBlock =
  | { kind: 'heading'; level: HeadingLevel; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'bullet'; text: string }
  | { kind: 'table'; head: readonly string[]; rows: readonly (readonly string[])[] };

export interface DocxDocument {
  title: string;
  subtitle?: string;
  blocks: readonly DocxBlock[];
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** A run of text; `**bold**` inside a paragraph becomes a bold run, because a model writes that by habit. */
function runs(text: string, bold = false): string {
  const parts = text.split(/(\*\*[^*]+\*\*)/g).filter((part) => part.length > 0);
  return parts
    .map((part) => {
      const strong = bold || (part.startsWith('**') && part.endsWith('**'));
      const clean = strong && part.startsWith('**') ? part.slice(2, -2) : part;
      const props = strong ? '<w:rPr><w:b/></w:rPr>' : '';
      return `<w:r>${props}<w:t xml:space="preserve">${escapeXml(clean)}</w:t></w:r>`;
    })
    .join('');
}

function paragraph(text: string, options: { style?: string; bullet?: boolean; bold?: boolean } = {}): string {
  const props = [
    options.style ? `<w:pStyle w:val="${options.style}"/>` : '',
    options.bullet ? '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>' : '',
  ]
    .filter((part) => part.length > 0)
    .join('');
  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ''}${runs(text, options.bold)}</w:p>`;
}

function table(head: readonly string[], rows: readonly (readonly string[])[]): string {
  const cell = (value: string, header: boolean) =>
    `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/>${
      header ? '<w:shd w:val="clear" w:fill="EEF2F7"/>' : ''
    }</w:tcPr>${paragraph(value, header ? { bold: true } : {})}</w:tc>`;
  const row = (cells: readonly string[], header = false) =>
    `<w:tr>${cells.map((value) => cell(value, header)).join('')}</w:tr>`;
  return [
    '<w:tbl>',
    '<w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/></w:tblPr>',
    row(head, true),
    ...rows.map((cells) => row(cells)),
    '</w:tbl>',
  ].join('');
}

function blockXml(block: DocxBlock): string {
  switch (block.kind) {
    case 'heading':
      return paragraph(block.text, { style: `Heading${block.level}` });
    case 'paragraph':
      return paragraph(block.text);
    case 'bullet':
      return paragraph(block.text, { bullet: true });
    case 'table':
      return `${table(block.head, block.rows)}${paragraph('')}`;
  }
}

/** `word/document.xml`, exposed so a test can read the prose without unpacking a ZIP. */
export function documentXml(document: DocxDocument): string {
  const body = [
    ...(document.title ? [paragraph(document.title, { style: 'Title' })] : []),
    ...(document.subtitle ? [paragraph(document.subtitle, { style: 'Subtitle' })] : []),
    ...document.blocks.map(blockXml),
    // A section with a page size is what makes Word paginate instead of opening in "web layout".
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>',
  ].join('');
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${body}</w:body>` +
    '</w:document>'
  );
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:color w:val="5A6B7C"/><w:sz w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:pPr><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:pPr><w:spacing w:before="200" w:after="60"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:i/><w:sz w:val="22"/></w:rPr></w:style>
<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders>
<w:top w:val="single" w:sz="4" w:color="D6DFE8"/><w:left w:val="single" w:sz="4" w:color="D6DFE8"/>
<w:bottom w:val="single" w:sz="4" w:color="D6DFE8"/><w:right w:val="single" w:sz="4" w:color="D6DFE8"/>
<w:insideH w:val="single" w:sz="4" w:color="D6DFE8"/><w:insideV w:val="single" w:sz="4" w:color="D6DFE8"/>
</w:tblBorders></w:tblPr></w:style>
</w:styles>`;

const NUMBERING = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>
<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
</w:numbering>`;

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
</Types>`;

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

const DOCUMENT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>
</Relationships>`;

const ENCODER = new TextEncoder();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let at = 0; at < bytes.length; at += 1) {
    crc ^= bytes[at]!;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface Entry {
  name: string;
  bytes: Uint8Array;
}

/** The DOS date a ZIP wants; a fixed stamp keeps two builds of one document byte-identical. */
const DOS_TIME = 0;
const DOS_DATE = 0x2821; // 2000-01-01

function writeZip(entries: readonly Entry[]): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = ENCODER.encode(entry.name);
    const crc = crc32(entry.bytes);

    const local = new Uint8Array(30 + name.length + entry.bytes.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0, true);
    localView.setUint16(8, 0, true); // stored
    localView.setUint16(10, DOS_TIME, true);
    localView.setUint16(12, DOS_DATE, true);
    localView.setUint32(14, crc, true);
    localView.setUint32(18, entry.bytes.length, true);
    localView.setUint32(22, entry.bytes.length, true);
    localView.setUint16(26, name.length, true);
    localView.setUint16(28, 0, true);
    local.set(name, 30);
    local.set(entry.bytes, 30 + name.length);
    locals.push(local);

    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint16(12, DOS_TIME, true);
    centralView.setUint16(14, DOS_DATE, true);
    centralView.setUint32(16, crc, true);
    centralView.setUint32(20, entry.bytes.length, true);
    centralView.setUint32(24, entry.bytes.length, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint16(30, 0, true);
    centralView.setUint16(32, 0, true);
    centralView.setUint16(34, 0, true);
    centralView.setUint16(36, 0, true);
    centralView.setUint32(38, 0, true);
    centralView.setUint32(42, offset, true);
    central.set(name, 46);
    centrals.push(central);

    offset += local.length;
  }

  const centralSize = centrals.reduce((sum, entry) => sum + entry.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);

  const out = new Uint8Array(offset + centralSize + end.length);
  let at = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The file, ready to hand to a download. */
export function serializeDocx(document: DocxDocument): Uint8Array {
  const entries: Entry[] = [
    { name: '[Content_Types].xml', bytes: ENCODER.encode(CONTENT_TYPES) },
    { name: '_rels/.rels', bytes: ENCODER.encode(ROOT_RELS) },
    { name: 'word/document.xml', bytes: ENCODER.encode(documentXml(document)) },
    { name: 'word/_rels/document.xml.rels', bytes: ENCODER.encode(DOCUMENT_RELS) },
    { name: 'word/styles.xml', bytes: ENCODER.encode(STYLES) },
    { name: 'word/numbering.xml', bytes: ENCODER.encode(NUMBERING) },
  ];
  return writeZip(entries);
}

/** A file name a filesystem and a person both accept. */
export function docxFileName(title: string): string {
  const clean = title
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return `${clean.length > 0 ? clean : 'document'}.docx`;
}
