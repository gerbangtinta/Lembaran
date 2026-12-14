/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OpcPackage } from '@lembaran/ooxml';
import { PrimKind, decodeKind } from '@lembaran/graphics';
import { DocxEngineSession, paragraphPlainText } from './index';

const HELLO = resolve(import.meta.dirname, '../../../samples/hello.docx');
const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=';

describe('DOCX Word-aligned rendering engine (0.1.4-alpha)', () => {
  it('opens the real fixture with resolved style chains, list markers, table borders and page flow', async () => {
    const bytes = readFileSync(HELLO);
    const session = await DocxEngineSession.open(new Uint8Array(bytes));
    const layout = session.paginate();

    // Document defaults + style chain from word/styles.xml
    expect(session.model.defaultFont).toBe('Calibri');
    expect(session.model.defaultFontSizePt).toBe(11);

    const title = session.model.blocks.find((b) => b.kind === 'paragraph' && b.style?.styleId === 'Title');
    expect(title?.kind).toBe('paragraph');
    if (title?.kind === 'paragraph') {
      expect(title.style?.inherited?.run?.fontSizePt).toBe(24);
      expect(title.style?.inherited?.run?.bold).toBe(true);
    }

    // A bullet paragraph renders its Word marker, with a tab spacer to the text indent.
    const bulletLine = layout.pages[0]!.lines.find((l) => l.blockId === 'p-4');
    expect(bulletLine?.runs[0]?.text).toBe('•');
    expect(bulletLine?.runs[1]?.tabTwips).toBeGreaterThan(0);
    // left margin 1134 twips + 360 twip hanging start = 1494 twips = 99.6 px
    expect(bulletLine?.xPx).toBeCloseTo(99.6);

    // Table borders come from the document's own tblBorders, not defaults.
    const table = session.model.blocks.find((b) => b.kind === 'table');
    expect(table?.kind).toBe('table');
    if (table?.kind === 'table') {
      expect(table.borderColor).toBe('#BFBFBF');
      expect(table.rows[0]!.cells[0]!.paragraphs[0]!.runs[0]!.text).toBe('Format');
      const cellLine = layout.pages[0]!.lines.find((l) => l.blockId === `${table.id}-r0-c0`);
      expect(cellLine).toBeDefined();
    }

    // Explicit page break splits onto a later page; filler prose that overflowed lands on another page.
    expect(layout.totalPages).toBeGreaterThanOrEqual(2);
    const pageText = (index: number) =>
      layout.pages[index]!.lines.map((l) => l.runs.map((r) => r.text).join('')).join('\n');
    const sectionPage = layout.pages.findIndex((p) => p.lines.some((l) => l.runs.map((r) => r.text).join('').includes('after the page break')));
    expect(sectionPage).toBeGreaterThan(0);
    // The paragraph after the break starts at the top of its page region (inside the top margin), not mid-page.
    const sectionLine = layout.pages[sectionPage]!.lines.find((l) =>
      l.runs.map((r) => r.text).join('').includes('after the page break'),
    )!;
    expect(sectionLine.yPx).toBeLessThan(layout.pages[sectionPage]!.heightPx / 3);
    expect(pageText(sectionPage)).toContain('after the page break');
  });

  it('paginates the enriched fixture with header/footer fields, pictures, repeating table headers and a landscape section', async () => {
    const session = await DocxEngineSession.open(new Uint8Array(readFileSync(HELLO)));
    const layout = session.paginate();

    // Running header and PAGE/NUMPAGES footer resolved per page.
    const textOf = (lines: typeof layout.pages[0]['lines']) => lines.map((l) => l.runs.map((r) => r.text).join('')).join('');
    const headerText = textOf(layout.pages[0]!.lines.filter((l) => l.blockId.startsWith('hdr-')));
    expect(headerText).toContain('running header');
    const footerText = (idx: number) =>
      textOf(layout.pages[idx]!.lines.filter((l) => l.blockId.startsWith('ftr-')));
    expect(footerText(0)).toBe(`Page 1 of ${layout.totalPages}`);
    expect(footerText(1)).toBe(`Page 2 of ${layout.totalPages}`);

    // Inline + anchored picture blocks, anchor offset and media accessible.
    const images = session.model.blocks.filter((b) => b.kind === 'image');
    expect(images).toHaveLength(2);
    const placements = images.map((b) => (b.kind === 'image' ? b.placement : undefined)).sort();
    expect(placements).toEqual(['anchor', 'inline']);
    const anchored = images.find((b) => b.kind === 'image' && b.placement === 'anchor');
    expect(anchored?.kind === 'image' && anchored.xIn).toBeCloseTo(4.4, 2);
    expect(anchored?.kind === 'image' && anchored.yIn).toBeCloseTo(2.2, 2);

    // The first page's graphics contain both image primitives.
    const imageIds = new Set(images.map((b) => b.id));
    let imagePrims = 0;
    for (let i = 0; i < layout.pages[0]!.graphics.count; i += 1) {
      const id = layout.pages[0]!.graphics.elementIdAt(i);
      if (id && imageIds.has(id)) imagePrims += 1;
    }
    expect(imagePrims).toBe(2);

    // The long table splits and repeats its header row on a continuation page.
    const longTable = session.model.blocks.find((b) => b.kind === 'table' && b.rows.length > 20);
    expect(longTable?.kind).toBe('table');
    if (longTable?.kind === 'table') {
      expect(longTable.rows[0]!.header).toBe(true);
      const headerPages = layout.pages.filter((p) => p.lines.some((l) => l.blockId === `${longTable.id}-r0-c0`));
      expect(headerPages.length).toBeGreaterThanOrEqual(2);
    }

    // The final section is the Letter landscape appendix.
    const sections = session.getSections();
    expect(sections.length).toBeGreaterThanOrEqual(2);
    const lastPage = layout.pages[layout.pages.length - 1]!;
    expect(lastPage.widthTwips).toBe(15840);
    expect(lastPage.heightTwips).toBe(12240);
    expect(lastPage.lines.some((l) => l.runs.map((r) => r.text).join('').includes('Landscape appendix'))).toBe(true);
  });

  it('sizes a new table to the paper section where it is inserted, not always the last section', async () => {
    const session = await DocxEngineSession.open(new Uint8Array(readFileSync(HELLO)));
    // Section 1 is A4 portrait with 1134-twip margins; the final section is Letter landscape.
    expect(session.contentWidthTwipsAt(0)).toBe(11906 - 2268);
    expect(session.contentWidthTwipsAt(session.model.blocks.length)).toBe(15840 - 2268);
    const atStart = session.createTableGrid(1, 2, { atIndex: 0 });
    expect(atStart.colWidthsTwips).toEqual([Math.floor((11906 - 2268) / 2), Math.floor((11906 - 2268) / 2)]);
    const atEnd = session.createTableGrid(1, 2, { atIndex: session.model.blocks.length });
    expect(atEnd.colWidthsTwips).toEqual([Math.floor((15840 - 2268) / 2), Math.floor((15840 - 2268) / 2)]);
  });

  it('saving an opened document leaves styles, rels, content types and untouched parts intact', async () => {
    const original = new Uint8Array(readFileSync(HELLO));
    const session = await DocxEngineSession.open(original);
    const before = OpcPackage.open(original);
    const stylesCrc = before.entryMeta('word/styles.xml')?.crc32;
    const numberingCrc = before.entryMeta('word/numbering.xml')?.crc32;

    // Edit only text, then save.
    session.setParagraphText('p-0', 'Edited fixture title');
    const saved = await session.save();
    const pkg = OpcPackage.open(saved);

    expect(await pkg.readText('word/document.xml')).toContain('Edited fixture title');
    // Preserved parts are byte-identical (same CRC).
    expect(pkg.entryMeta('word/styles.xml')?.crc32).toBe(stylesCrc);
    expect(pkg.entryMeta('word/numbering.xml')?.crc32).toBe(numberingCrc);
    expect(pkg.entryMeta('docProps/core.xml')?.crc32).toBe(before.entryMeta('docProps/core.xml')?.crc32);

    // Content types keep the original overrides (docProps) and add nothing duplicating them.
    const ct = (await pkg.readText('[Content_Types].xml'))!;
    expect(ct).toContain('/docProps/core.xml');
    expect(ct).toContain('/word/document.xml');
    expect(ct.match(/PartName="\/word\/document.xml"/g)).toHaveLength(1);

    // Document rels keep original relationships without duplicates.
    const rels = (await pkg.readText('word/_rels/document.xml.rels'))!;
    expect(rels.match(/Target="styles\.xml"/g)).toHaveLength(1);
    expect(rels.match(/Target="numbering\.xml"/g)).toHaveLength(1);
    expect((await pkg.readText('_rels/.rels'))!).toContain('docProps/core.xml');

    // Reopened document still lays out the same number of pages.
    const reopened = await DocxEngineSession.open(saved);
    expect(reopened.paginate().totalPages).toBe(session.paginate().totalPages);
  });

  it('builds and edits tables: grid insert, rows, columns, merge, fill, header repeat', () => {
    const session = DocxEngineSession.create();
    session.setPaperSize('A4', 'portrait');
    const grid = session.createTableGrid(2, 3, { headerRow: true });
    const tableId = session.insertTable(grid);

    expect(session.insertTableRow(tableId, 0, 'below')).toBe(1);
    expect(session.insertTableColumn(tableId, 2, 'right')).toBe(true);
    expect(session.setCellText(tableId, 1, 1, 'Cell text')).toBe(true);
    expect(session.setCellFill(tableId, 1, 1, '#FDE68A')).toBe(true);
    expect(session.toggleHeaderRow(tableId, 1)).toBe(true);

    const before = session.getTable(tableId)!;
    expect(before.rows).toHaveLength(3);
    expect(before.rows[0]!.cells).toHaveLength(4);
    expect(before.rows[1]!.cells[1]!.fill).toBe('#FDE68A');
    expect(before.rows[1]!.header).toBe(true);

    expect(session.mergeCellsRight(tableId, 1, 0)).toBe(true);
    const table = session.getTable(tableId)!;
    expect(table.rows[1]!.cells[0]!.colSpan).toBe(2);
    expect(table.rows[1]!.cells).toHaveLength(3);
    // The merged cell keeps the left cell's fill; its paragraphs include the right cell's text.
    expect(table.rows[1]!.cells[0]!.paragraphs.some((p) => paragraphPlainText(p) === 'Cell text')).toBe(true);

    const layout = session.paginate();
    // Merged cell (row 1, cell 0) carries both paragraphs, so its block lines include the text.
    expect(
      layout.pages[0]!.lines.some((l) => l.blockId === `${tableId}-r1-c0` && l.runs.map((r) => r.text).join('') === 'Cell text'),
    ).toBe(true);

    expect(session.deleteTableRow(tableId, 1)).toBe(true);
    expect(session.deleteTableColumn(tableId, 0)).toBe(true);
    expect(session.getTable(tableId)!.rows).toHaveLength(2);
    expect(session.getTable(tableId)!.rows[0]!.cells).toHaveLength(3);
  });

  it('wraps table cell text into multiple lines and grows the row height to fit', () => {
    const session = DocxEngineSession.create();
    const grid = session.createTableGrid(1, 2, {
      colWidthsTwips: [2000, 6000],
      headerRow: false,
    });
    const tableId = session.insertTable(grid);
    session.setCellText(
      tableId,
      0,
      0,
      'A long sentence inside a narrow table cell that must wrap across several lines instead of overflowing.',
    );
    const layout = session.paginate();
    const lines = layout.pages[0]!.lines.filter((l) => l.blockId === `${tableId}-r0-c0`);
    expect(lines.length).toBeGreaterThan(2);
    // Lines belong to the same cell and step down the page.
    expect(lines[1]!.yPx).toBeGreaterThan(lines[0]!.yPx);
    // The cell rectangle grew past a single empty row.
    let rectH = 0;
    const graphics = layout.pages[0]!.graphics;
    for (let i = 0; i < graphics.count; i += 1) {
      if (graphics.elementIdAt(i) === `${tableId}-r0-c0`) rectH = graphics.f32[i * 16 + 3]!;
    }
    expect(rectH).toBeGreaterThan(40);
  });

  it('numbers and bullets list paragraphs in order with hanging indents', () => {
    const session = DocxEngineSession.create();
    session.insertParagraph('First item', { list: { kind: 'numbered', level: 0 } });
    session.insertParagraph('Second item', { list: { kind: 'numbered', level: 0 } });
    session.insertParagraph('Nested bullet', { list: { kind: 'bullet', level: 1 } });
    session.insertParagraph('A normal paragraph resets numbering.');
    session.insertParagraph('Restarted first item', { list: { kind: 'numbered', level: 0 } });

    const layout = session.paginate();
    const lines = layout.pages[0]!.lines;
    const first = (blockId: string) => lines.find((l) => l.blockId === blockId)!;
    expect(first('gen-p-1').runs[0]?.text).toBe('1.');
    expect(first('gen-p-2').runs[0]?.text).toBe('2.');
    expect(first('gen-p-3').runs[0]?.text).toBe('◦');
    expect(first('gen-p-5').runs[0]?.text).toBe('1.');
    // Hanging indent: left margin 1440 twips + left indent 720 - hanging 360 = 1800 twips = 120 px.
    expect(first('gen-p-1').xPx).toBeCloseTo(120);
    expect(first('gen-p-1').runs[1]?.tabTwips).toBeGreaterThan(0);
  });

  it('round-trips an anchored, cropped picture without touching its media bytes, and exposes image data', async () => {
    const session = DocxEngineSession.create();
    const imageId = session.insertImage({
      dataUrl: TINY_PNG,
      widthIn: 2,
      heightIn: 1,
      placement: 'anchor',
      xIn: 1,
      yIn: 0.5,
      crop: { left: 0.1, top: 0, right: 0.1, bottom: 0 },
    });
    session.insertParagraph('Body text beside the picture.');

    const layout = session.paginate();
    let found = false;
    for (let i = 0; i < layout.pages[0]!.graphics.count; i += 1) {
      if (layout.pages[0]!.graphics.elementIdAt(i) === imageId) {
        const o = i * 16;
        expect(decodeKind(layout.pages[0]!.graphics.u32[o + 11]!)).toBe(PrimKind.Image);
        // margin left 1440 twips (96 px) + xIn 1 (96 px)
        expect(layout.pages[0]!.graphics.f32[o]).toBeCloseTo(192);
        found = true;
      }
    }
    expect(found).toBe(true);

    const bytes = await session.save();
    const mediaPart = OpcPackage.open(bytes).listParts().find((p) => p.startsWith('word/media/'))!;
    const mediaCrc = OpcPackage.open(bytes).entryMeta(mediaPart)!.crc32;

    const reopened = await DocxEngineSession.open(bytes);
    const img = reopened.model.blocks.find((b) => b.kind === 'image');
    expect(img?.kind).toBe('image');
    if (img?.kind === 'image') {
      expect(img.placement).toBe('anchor');
      expect(img.xIn).toBeCloseTo(1, 3);
      expect(img.yIn).toBeCloseTo(0.5, 3);
      expect(img.crop?.left).toBeCloseTo(0.1, 3);
      const dataUrl = await reopened.imageDataUrl(img.id);
      expect(dataUrl?.startsWith('data:image/png;base64,')).toBe(true);
    }

    // Move the image anchor and save again: media stays verbatim.
    const again = reopened.model.blocks.find((b) => b.kind === 'image')!;
    reopened.updateImage(again.id, { xIn: 2, yIn: 1 });
    const bytes2 = await reopened.save();
    expect(OpcPackage.open(bytes2).entryMeta(mediaPart)?.crc32).toBe(mediaCrc);
    const third = await DocxEngineSession.open(bytes2);
    const moved = third.model.blocks.find((b) => b.kind === 'image');
    expect(moved?.kind === 'image' && moved.xIn).toBeCloseTo(2, 3);
  });

  it('resolves paragraph alignment and spacing from styles.xml and lets direct formatting win', async () => {
    const session = DocxEngineSession.create({ defaultFont: 'Calibri', defaultFontSizePt: 11 });
    session.insertParagraph('Centered by style', undefined, undefined, 0);
    // Save, then inject a paragraph style into styles.xml and apply it through document.xml.
    const bytes = await session.save();
    const pkg = OpcPackage.open(bytes);
    const doc = (await pkg.readText('word/document.xml'))!;
    pkg.setText('word/document.xml', doc.replace('<w:p><w:r><w:t xml:space="preserve">Centered by style</w:t></w:r></w:p>', '<w:p><w:pPr><w:pStyle w:val="BodyCentered"/></w:pPr><w:r><w:t xml:space="preserve">Centered by style</w:t></w:r></w:p>'));
    pkg.setText(
      'word/styles.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
        `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160"/></w:pPr></w:pPrDefault></w:docDefaults>` +
        `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>` +
        `<w:style w:type="paragraph" w:styleId="BodyCentered"><w:name w:val="Body Centered"/><w:basedOn w:val="Normal"/><w:pPr><w:jc w:val="center"/><w:spacing w:before="120"/></w:pPr><w:rPr><w:color w:val="C2410C"/></w:rPr></w:style>` +
        `</w:styles>`,
    );
    const reopened = await DocxEngineSession.open(await pkg.save());
    const para = reopened.model.blocks.find((b) => b.kind === 'paragraph')!;
    if (para.kind !== 'paragraph') throw new Error('expected paragraph');
    expect(para.style?.inherited?.paragraph?.align).toBe('center');
    expect(para.style?.inherited?.paragraph?.spacing?.afterPt).toBe(8);
    expect(para.style?.inherited?.paragraph?.spacing?.beforePt).toBe(6);
    expect(para.style?.inherited?.run?.color).toBe('#C2410C');

    const line = reopened.paginate().pages[0]!.lines.find((l) => l.blockId === para.id)!;
    expect(line.align).toBe('center');
    expect(line.runs[0]?.color).toBe('#C2410C');

    // Direct alignment overrides the style.
    reopened.updateParagraphStyle(para.id, { align: 'right' });
    const line2 = reopened.paginate().pages[0]!.lines.find((l) => l.blockId === para.id)!;
    expect(line2.align).toBe('right');
  });

  it('keeps the first-run formatting when editing paragraph and cell text', () => {
    const session = DocxEngineSession.create();
    const id = session.insertParagraph('Hello', { heading: 2 }, { bold: true, color: '#1E3A8A' }, 0);
    expect(session.setParagraphText(id, 'Changed')).toBe(true);
    const para = session.findParagraph(id)!;
    expect(paragraphPlainText(para)).toBe('Changed');
    expect(para.runs[0]?.style?.bold).toBe(true);
    expect(para.runs[0]?.style?.color).toBe('#1E3A8A');

    // Text edit overrides inherited run properties on the paragraph.
    session.updateAllRunsStyle(id, { italic: true });
    expect(para.runs[0]?.style?.italic).toBe(true);

    const tableId = session.insertTable(session.createTableGrid(1, 1));
    expect(session.setCellText(tableId, 0, 0, 'Edited cell')).toBe(true);
    expect(session.getTable(tableId)!.rows[0]!.cells[0]!.paragraphs[0]!.runs[0]!.text).toBe('Edited cell');
  });
});
