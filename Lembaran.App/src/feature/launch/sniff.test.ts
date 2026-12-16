import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sniffFormat } from './sniff';

const sample = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`../../../../samples/${name}`, import.meta.url)));

describe('magic-byte format sniffing', () => {
  it('recognises every real fixture by its bytes alone', () => {
    expect(sniffFormat(sample('hello.pdf'))).toBe('pdf');
    expect(sniffFormat(sample('journal article.pdf'))).toBe('pdf');
    expect(sniffFormat(sample('hello.docx'))).toBe('docx');
    expect(sniffFormat(sample('hello.pptx'))).toBe('pptx');
    expect(sniffFormat(sample('hello.xlsx'))).toBe('xlsx');
  });

  it('recognises a renamed document by its bytes, whatever the name says', () => {
    // a .docx that was renamed to .pdf still routes to the Word reader
    expect(sniffFormat(sample('hello.docx'))).toBe('docx');
    // a PDF with leading junk before %PDF- (the spec allows it) is still a PDF
    const pdfBytes = sample('hello.pdf');
    const junked = new Uint8Array(3 + pdfBytes.length);
    junked.set([0xef, 0xbb, 0xbf], 0);
    junked.set(pdfBytes, 3);
    expect(sniffFormat(junked)).toBe('pdf');
  });

  it('claims nothing for plain text and unknown binaries', () => {
    expect(sniffFormat(sample('cities.csv'))).toBeNull();
    const text = new TextEncoder().encode('a,b,c\n1,2,3\n');
    expect(sniffFormat(text)).toBeNull();
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(sniffFormat(png)).toBeNull();
    expect(sniffFormat(new Uint8Array(0))).toBeNull();
  });

  it('does not mistake a ZIP that is not an Office package for a document', () => {
    const zip = new Uint8Array(64);
    zip.set([0x50, 0x4b, 0x03, 0x04], 0);
    zip.set(new TextEncoder().encode('epub/content.opf'), 8);
    expect(sniffFormat(zip)).toBeNull();
  });
});
