import { describe, expect, it } from 'vitest';
import { OpcPackage } from '@lembaran/ooxml';
import {
  DOCX_MARGIN_PRESETS,
  DOCX_PAPER_SIZES,
  DocxEngineSession,
  customPaperMm,
  os2LineHeightTwips,
} from './index';

describe('Lembaran.Docs Word-Aligned Pagination & Paper Formatting', () => {
  it('supports full ISO/ANSI/custom paper sizes, margin presets, columns, and OOXML round-trip', async () => {
    expect(DOCX_PAPER_SIZES.A4).toEqual({ widthTwips: 11_906, heightTwips: 16_838 });
    expect(DOCX_PAPER_SIZES.Letter).toEqual({ widthTwips: 12_240, heightTwips: 15_840 });
    expect(DOCX_PAPER_SIZES.Tabloid).toEqual({ widthTwips: 15_840, heightTwips: 24_480 });
    expect(customPaperMm(210, 297).widthTwips).toBeCloseTo(11_906, -1);

    const session = DocxEngineSession.create();
    session.setPaperSize('A5', 'landscape');
    session.setMarginPreset('mirrored');
    session.setColumns({ count: 2, spaceTwips: 720, separator: true });
    session.setPageBorders({ color: '#1E3A8A', sizePt: 1.5 });

    session.insertParagraph('Two-column A5 landscape mirrored document.');

    const layout = session.paginate();
    expect(layout.totalPages).toBe(1);
    expect(layout.pages[0]!.widthTwips).toBe(11_906);
    expect(layout.pages[0]!.heightTwips).toBe(8_391);
    expect(layout.pages[0]!.margins).toEqual(DOCX_MARGIN_PRESETS.mirrored);

    const bytes = await session.save();
    const pkg = OpcPackage.open(bytes);
    const docXml = await pkg.readText('word/document.xml');
    expect(docXml).toContain('<w:cols w:num="2" w:space="720" w:sep="1"/>');
    expect(docXml).toContain('<w:pgBorders');
    expect(await pkg.readText('word/settings.xml')).toContain('<w:mirrorMargins/>');

    const reopened = await DocxEngineSession.open(bytes);
    expect(reopened.model.section.columns?.count).toBe(2);
    expect(reopened.model.section.orientation).toBe('landscape');
  });

  it('paginates multi-page prose with Word OS/2 line metrics, keepNext headings, and PAGE/NUMPAGES', () => {
    // Calibri 11pt single line in Word is ~269 twips (13.43 pt)
    expect(os2LineHeightTwips('Calibri', 11)).toBe(269);

    const session = DocxEngineSession.create({ defaultFont: 'Calibri', defaultFontSizePt: 11 });
    session.setPaperSize('A4', 'portrait');
    session.setMarginPreset('normal');
    session.setFooters({
      default: [
        {
          kind: 'paragraph',
          id: 'ftr-1',
          runs: [
            { text: 'Page ' },
            { text: '1', field: 'PAGE' },
            { text: ' of ' },
            { text: '1', field: 'NUMPAGES' },
          ],
        },
      ],
    });

    // Fill ~92% of page 1 so a keepNext heading at the bottom is pulled to page 2 with its body
    for (let i = 0; i < 34; i += 1) {
      session.insertParagraph(
        `Paragraph ${i + 1}: Standard body prose line that occupies vertical space on the first page.`,
        { spacing: { beforePt: 0, afterPt: 6, line: 1.15, lineRule: 'auto' } },
      );
    }
    session.insertParagraph('2. Next Section Heading', { heading: 1, keepNext: true });
    session.insertParagraph('First paragraph under the heading that must stay attached to it.');

    const layout = session.paginate();
    expect(layout.totalPages).toBe(2);

    const page2Texts = layout.pages[1]!.lines.map((l) => l.runs.map((r) => r.text).join(''));
    expect(page2Texts.some((t) => t.includes('2. Next Section Heading'))).toBe(true);
    expect(page2Texts.some((t) => t.includes('First paragraph under the heading'))).toBe(true);

    // PAGE and NUMPAGES resolved per page
    const page1Footer = layout.pages[0]!.lines.find((l) => l.blockId.startsWith('ftr-'));
    const page2Footer = layout.pages[1]!.lines.find((l) => l.blockId.startsWith('ftr-'));
    expect(page1Footer?.runs.map((r) => r.text).join('')).toBe('Page 1 of 2');
    expect(page2Footer?.runs.map((r) => r.text).join('')).toBe('Page 2 of 2');
  });

  it('splits large tables across pages and repeats <w:tblHeader/> rows on continuation pages', () => {
    const session = DocxEngineSession.create();
    session.setPaperSize('A6', 'portrait'); // small paper so 20 rows overflow cleanly
    session.setMarginPreset('narrow');

    session.insertTable({
      rows: [
        {
          header: true,
          cells: [
            { fill: '#1E3A8A', paragraphs: [{ kind: 'paragraph', id: 'th1', runs: [{ text: 'ID' }] }] },
            { fill: '#1E3A8A', paragraphs: [{ kind: 'paragraph', id: 'th2', runs: [{ text: 'Item' }] }] },
          ],
        },
        ...Array.from({ length: 24 }, (_, idx) => ({
          cells: [
            { paragraphs: [{ kind: 'paragraph' as const, id: `r${idx}-a`, runs: [{ text: `${idx + 1}` }] }] },
            { paragraphs: [{ kind: 'paragraph' as const, id: `r${idx}-b`, runs: [{ text: `Row ${idx + 1}` }] }] },
          ],
        })),
      ],
    });

    const layout = session.paginate();
    expect(layout.totalPages).toBeGreaterThanOrEqual(2);

    // Continuation page must repeat the header row (`ID` / `Item`)
    const page2Texts = layout.pages[1]!.lines.map((l) => l.runs.map((r) => r.text).join(''));
    expect(page2Texts[0]).toBe('ID');
    expect(page2Texts[1]).toBe('Item');
  });

  it('reuses cached paragraph line boxes on incremental re-pagination', () => {
    const session = DocxEngineSession.create();
    for (let i = 0; i < 20; i += 1) {
      session.insertParagraph(`Cached paragraph ${i} with enough words to wrap neatly across lines.`);
    }
    const first = session.paginate();
    const second = session.paginate();
    expect(second.totalPages).toBe(first.totalPages);
    expect(second.pages[0]!.lines.length).toBe(first.pages[0]!.lines.length);
  });
});
