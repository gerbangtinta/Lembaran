/**
 * Magic-byte format detection. A file's name lies more often than its bytes: an OS "open with"
 * hands us whatever the user associated, and a renamed document still has to land in the reader
 * that can parse it. Only unambiguous binary signatures are claimed here — plain-text formats
 * (CSV) have no signature and are routed by name by the caller.
 */

export type SniffedFormat = 'pdf' | 'docx' | 'pptx' | 'xlsx';

const PDF_SCAN_LIMIT = 1024;
const OOXML_SCAN_LIMIT = 65536;

function asciiIndexOf(haystack: Uint8Array, needle: string): number {
  outer: for (let i = 0; i + needle.length <= haystack.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle.charCodeAt(j)) continue outer;
    }
    return i;
  }
  return -1;
}

/**
 * The format the bytes themselves declare, or null when they do not declare one:
 * `%PDF-` within the first kilobyte, or a ZIP whose early local-file entries name
 * `word/`, `ppt/` or `xl/` parts.
 */
export function sniffFormat(bytes: Uint8Array): SniffedFormat | null {
  if (bytes.length === 0) return null;
  if (asciiIndexOf(bytes.subarray(0, PDF_SCAN_LIMIT), '%PDF-') !== -1) return 'pdf';
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
    const window = bytes.subarray(0, Math.min(bytes.length, OOXML_SCAN_LIMIT));
    // ZIP local-file headers store entry names verbatim, so the part names are readable
    // without inflating anything; [Content_Types].xml and the first parts sit at the head.
    if (asciiIndexOf(window, 'word/document.xml') !== -1) return 'docx';
    if (asciiIndexOf(window, 'ppt/presentation.xml') !== -1) return 'pptx';
    if (asciiIndexOf(window, 'xl/workbook.xml') !== -1) return 'xlsx';
  }
  return null;
}
