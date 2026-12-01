import { describe, expect, it } from 'vitest';
import { docxFileName, documentXml, serializeDocx, type DocxDocument } from './docx';

const DOC: DocxDocument = {
  title: 'Conceptual framework — urban heat',
  subtitle: 'Generated from 12 papers we have read',
  blocks: [
    { kind: 'heading', level: 1, text: 'Constructs' },
    { kind: 'paragraph', text: 'Heat exposure acts on **admissions** through shade.' },
    { kind: 'bullet', text: 'Canopy cover (Tan, 2021)' },
    {
      kind: 'table',
      head: ['Construct', 'Source'],
      rows: [['Heat exposure', 'Rahman, 2024, p. 4']],
    },
  ],
};

describe('a docx we write ourselves', () => {
  it('puts the heading, the bold run and the table into document.xml', () => {
    const xml = documentXml(DOC);
    expect(xml).toContain('w:pStyle w:val="Heading1"');
    expect(xml).toContain('Constructs');
    expect(xml).toContain('<w:b/>');
    expect(xml).toContain('<w:tbl>');
    expect(xml).toContain('Rahman, 2024, p. 4');
    // A section, or Word opens in web layout instead of a page.
    expect(xml).toContain('<w:sectPr>');
  });

  it('escapes what would otherwise break the XML', () => {
    const xml = documentXml({ title: 'A & B', blocks: [{ kind: 'paragraph', text: '<not> "xml"' }] });
    expect(xml).toContain('A &amp; B');
    expect(xml).toContain('&lt;not&gt; &quot;xml&quot;');
  });

  it('is a zip of the six parts Word expects, stored not deflated', () => {
    const bytes = serializeDocx(DOC);
    // Local file header, and the end of central directory.
    expect([...bytes.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect([...bytes.slice(-22, -18)]).toEqual([0x50, 0x4b, 0x05, 0x06]);

    const text = new TextDecoder().decode(bytes);
    for (const name of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml']) {
      expect(text).toContain(name);
    }
    // Stored: the method field of the first local header is 0, not 8.
    expect(new DataView(bytes.buffer).getUint16(8, true)).toBe(0);
  });

  it('is byte-identical across builds of the same document, so a diff is the content', () => {
    expect(serializeDocx(DOC)).toEqual(serializeDocx(DOC));
  });

  it('names the file after the document, without a character a filesystem refuses', () => {
    expect(docxFileName('Proposal: heat / health?')).toBe('Proposal- heat - health-.docx');
    expect(docxFileName('   ')).toBe('document.docx');
  });
});
