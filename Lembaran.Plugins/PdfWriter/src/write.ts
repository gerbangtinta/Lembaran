/**
 * Lembaran's zero-dependency pure-vector PDF writer engine.
 *
 * The input is a small, explicit document model (title, author, plain body text). Output is a
 * selectable-text PDF 1.4 binary using the PDF Standard 14 Helvetica faces — no raster images, no
 * third-party packages. It is deliberately minimal: the PDF writer plugin exists so a host can turn
 * a document model into real `.pdf` bytes without bundling a PDF library.
 */

export interface PdfWriteDocument {
  title?: string;
  author?: string;
  subject?: string;
  /** Plain text body. Blank lines separate paragraphs; every line is wrapped to the page width. */
  body: string;
  /** Page geometry. Defaults to A4. */
  page?: 'a4' | 'letter';
  /** Body font size in points. Defaults to 11. */
  fontSize?: number;
}

export interface PdfWriteResult {
  bytes: Uint8Array;
  pageCount: number;
}

const PAGE_SIZES = {
  a4: { width: 595.28, height: 841.89 },
  letter: { width: 612, height: 792 },
} as const;

// Adobe AFM advance widths (1/1000 em) for Helvetica, ASCII 32–126.
const HELVETICA_WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778,
  722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278,
  278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

function charWidth(char: string, fontSize: number, bold: boolean): number {
  const code = char.charCodeAt(0);
  const base = code >= 32 && code <= 126 ? (HELVETICA_WIDTHS[code - 32] ?? 556) : 556;
  return (base * fontSize * (bold ? 1.06 : 1)) / 1000;
}

function measure(text: string, fontSize: number, bold: boolean): number {
  let width = 0;
  for (const char of text) width += charWidth(char, fontSize, bold);
  return width;
}

function wrapLine(text: string, maxWidth: number, fontSize: number, bold: boolean): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (current && measure(next, fontSize, bold) > maxWidth) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** PDF text is ASCII-safe in this minimal writer; common typographic punctuation is normalised. */
function pdfText(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\t/g, '    ')
    .replace(/[^\x20-\x7e]/g, '?')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

interface Line {
  text: string;
  size: number;
  bold: boolean;
  gapAfter: number;
  /** gap between lines inside the same paragraph; a new paragraph sets a larger gap on its last line */
  leading: number;
}

interface WrittenPage {
  ops: string[];
}

function encodePdfAscii(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i) & 0xff;
  return bytes;
}

/** Serialise a document model into a real PDF 1.4 byte stream and its page count. */
export function writePdf(document: PdfWriteDocument): PdfWriteResult {
  const geometry = PAGE_SIZES[document.page ?? 'a4'] ?? PAGE_SIZES.a4;
  const bodySize = Math.min(24, Math.max(7, document.fontSize ?? 11));
  const margin = 56;
  const contentWidth = geometry.width - margin * 2;
  const top = geometry.height - margin;
  const bottom = margin;

  // 1. Lay out every line in reading order.
  const lines: Line[] = [];
  const title = (document.title ?? '').trim();
  if (title) {
    for (const part of wrapLine(title, contentWidth, 18, true)) {
      lines.push({ text: part, size: 18, bold: true, gapAfter: 0, leading: 24 });
    }
    lines.push({ text: '', size: bodySize, bold: false, gapAfter: 0, leading: 10 });
  }
  const author = (document.author ?? '').trim();
  if (author) {
    for (const part of wrapLine(author, contentWidth, 10, false)) {
      lines.push({ text: part, size: 10, bold: false, gapAfter: 0, leading: 14 });
    }
    lines.push({ text: '', size: bodySize, bold: false, gapAfter: 0, leading: 10 });
  }

  const body = (document.body ?? '').replace(/\r\n?/g, '\n');
  const paragraphs = body.split(/\n{2,}/);
  for (const paragraph of paragraphs) {
    const rawLines = paragraph.split('\n');
    for (const raw of rawLines) {
      const wrapped = wrapLine(raw, contentWidth, bodySize, false);
      for (const part of wrapped) {
        lines.push({ text: part, size: bodySize, bold: false, gapAfter: 0, leading: bodySize * 1.45 });
      }
    }
    if (lines.length > 0 && lines[lines.length - 1]) lines[lines.length - 1]!.gapAfter = bodySize * 0.6;
  }

  // 2. Flow the lines into pages.
  const pages: WrittenPage[] = [];
  let page: WrittenPage = { ops: [] };
  let cursorY = top;

  const startPage = () => {
    pages.push(page);
    page = { ops: [] };
    cursorY = top;
  };

  for (const line of lines) {
    const needed = line.leading + line.gapAfter;
    if (cursorY - needed < bottom && page.ops.length > 0) startPage();
    if (line.text) {
      cursorY -= line.size;
      const font = line.bold ? '/F2' : '/F1';
      page.ops.push(
        `BT ${font} ${line.size} Tf 1 0 0 1 ${margin.toFixed(2)} ${cursorY.toFixed(2)} Tm (${pdfText(line.text)}) Tj ET`,
      );
      cursorY -= line.leading - line.size + line.gapAfter;
    } else {
      cursorY -= line.leading;
    }
  }
  pages.push(page); // A document always has at least one page (even an empty body).

  // 3. Serialise objects with byte-accurate xref offsets.
  const objects: string[] = [];
  const pageCount = pages.length;
  const firstPageObject = 6;
  const kids = Array.from({ length: pageCount }, (_, index) => `${firstPageObject + index * 2} 0 R`).join(' ');

  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push(`<< /Type /Pages /Count ${pageCount} /Kids [${kids}] >>`);
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const info = [
    '<< /Producer (Lembaran PdfWriter)',
    document.title ? ` /Title (${pdfText(document.title)})` : '',
    document.author ? ` /Author (${pdfText(document.author)})` : '',
    document.subject ? ` /Subject (${pdfText(document.subject)})` : '',
    ' >>',
  ].join('');
  objects.push(info);

  for (let index = 0; index < pageCount; index += 1) {
    const contentObject = firstPageObject + index * 2 + 1;
    const stream = pages[index]!.ops.join('\n');
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${geometry.width.toFixed(2)} ${geometry.height.toFixed(2)}] ` +
        `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObject} 0 R >>`,
    );
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefAt = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;

  return { bytes: encodePdfAscii(pdf), pageCount };
}
