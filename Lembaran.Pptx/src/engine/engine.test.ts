import { describe, expect, it } from 'vitest';
import { OpcPackage } from '@lembaran/ooxml';
import { PptxEngineSession, evaluateSheet } from './index';

const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=';

describe('Lembaran.Pptx Headless PPTX + Excel Engine (0.1.3-alpha)', () => {
  it('evaluates spreadsheet formulas (SUM, AVERAGE, MIN, MAX, arithmetic)', () => {
    const rows = evaluateSheet([
      [{ raw: 'Quarter' }, { raw: 'Revenue' }],
      [{ raw: 'Q1' }, { raw: 100 }],
      [{ raw: 'Q2' }, { raw: 150 }],
      [{ raw: 'Q3' }, { raw: 250 }],
      [{ raw: 'Total' }, { raw: '=SUM(B2:B4)' }],
      [{ raw: 'Avg' }, { raw: '=AVERAGE(B2:B4)' }],
      [{ raw: 'Growth' }, { raw: '=B4-B2' }],
    ]);
    expect(rows[4]![1]!.computed).toBe(500);
    expect(rows[5]![1]!.computed).toBeCloseTo(166.6667, 3);
    expect(rows[6]![1]!.computed).toBe(150);
  });

  it('builds slides with design theme, shapes, layers/groups, cropped image, Excel table, native chart + embedded .xlsx, and binary-patches verbatim media', async () => {
    const session = PptxEngineSession.create('Q4 Strategy');
    session.setTheme({ name: 'Emerald', majorFont: 'Arial', minorFont: 'Calibri' });
    session.addSlide({ backgroundGradient: { from: '#0F172A', to: '#1E3A8A', angleDeg: 135 }, notes: 'Opening talking points' });

    session.addElement(0, {
      type: 'shape',
      id: 'bg-card',
      name: 'Hero Card',
      x: 0.5,
      y: 0.5,
      w: 5.5,
      h: 3.0,
      shape: 'roundRect',
      fill: '#1E293B',
      stroke: '#38BDF8',
      strokeWidthPt: 2,
      shadow: true,
      paragraphs: [{ text: 'Native Editable Deck', fontSizePt: 28, bold: true, color: '#FFFFFF' }],
    });

    session.addElement(0, {
      type: 'image',
      id: 'hero-img',
      name: 'Chart Photo',
      x: 6.5,
      y: 0.5,
      w: 4.0,
      h: 2.5,
      dataUrl: TINY_PNG,
      crop: { left: 0.1, top: 0.1, right: 0.1, bottom: 0.1 },
    });

    // Layer z-order & native <p:grpSp> grouping
    expect(session.bringToFront(0, 'bg-card')).toBe(true);
    expect(session.deck.slides[0]!.elements[1]!.id).toBe('bg-card');
    const grpId = session.groupElements(0, ['bg-card', 'hero-img'], 'Hero Group');
    expect(grpId).toBeTruthy();

    // Excel-backed formula data table
    const tblId = session.addDataTable(0, {
      id: 'kpi-tbl',
      name: 'KPI Table',
      x: 0.5,
      y: 4.0,
      w: 5.5,
      h: 2.5,
      headerBg: '#1E3A8A',
      headerColor: '#FFFFFF',
      rows: [
        [{ raw: 'Region' }, { raw: 'Sales' }],
        [{ raw: 'APAC' }, { raw: 420, format: 'currency' }],
        [{ raw: 'EMEA' }, { raw: 380, format: 'currency' }],
        [{ raw: 'Total', bold: true }, { raw: '=SUM(B2:B3)', format: 'currency', bold: true }],
      ],
    });
    expect(session.updateTableCell(0, tblId, 1, 1, 500)).toBe(true);

    // Native OOXML chart backed by embedded .xlsx
    session.addChart(0, {
      id: 'rev-chart',
      name: 'Revenue Chart',
      x: 6.5,
      y: 3.5,
      w: 6.0,
      h: 3.5,
      chartKind: 'column',
      title: 'Quarterly Revenue',
      categories: ['Q1', 'Q2', 'Q3'],
      series: [{ name: '2026', values: [120, 190, 260], color: '#0D9488' }],
    });

    // Hidden second slide
    session.addSlide({ background: '#FFFFFF' });
    session.setSlideHidden(1, true);

    // True-DOD GPU + DOM projection
    const proj = session.projectSlide(0);
    expect(proj.graphics.count).toBeGreaterThan(8);
    expect(proj.textRuns.some((t) => t.text === '$880.00')).toBe(true); // 500 + 380 evaluated!

    // Serialize & inspect OOXML parts
    const bytes1 = await session.save();
    const pkg1 = OpcPackage.open(bytes1);
    const slide1Xml = await pkg1.readText('ppt/slides/slide1.xml');
    expect(slide1Xml).toContain('<p:grpSp>');
    expect(slide1Xml).toContain('<a:srcRect l="10000" t="10000" r="10000" b="10000"/>');
    expect(slide1Xml).toContain('$880.00');
    expect(slide1Xml).toContain('<c:chart');
    expect(await pkg1.readText('ppt/slides/slide2.xml')).toContain('show="0"');
    expect(pkg1.hasPart('ppt/charts/chart1.xml')).toBe(true);
    expect(pkg1.hasPart('ppt/embeddings/Microsoft_Excel_Worksheet1.xlsx')).toBe(true);

    // Verify embedded .xlsx itself is a valid OPC archive
    const embeddedXlsx = await pkg1.readBytes('ppt/embeddings/Microsoft_Excel_Worksheet1.xlsx');
    expect(embeddedXlsx).not.toBeNull();
    const xlsxPkg = OpcPackage.open(embeddedXlsx!);
    expect(await xlsxPkg.readText('xl/worksheets/sheet1.xml')).toContain('Quarterly Revenue'.length > 0 ? '260' : '');

    // Direct Binary Mutation: reopen, toggle slide 2 visible, save -> media CRC verbatim!
    const mediaPart = pkg1.listParts().find((p) => p.startsWith('ppt/media/'))!;
    const mediaBefore = pkg1.entryMeta(mediaPart)!;

    const reopened = await PptxEngineSession.open(bytes1);
    expect(reopened.deck.slides).toHaveLength(2);
    expect(reopened.deck.slides[1]!.hidden).toBe(true);
    reopened.setSlideHidden(1, false);

    const bytes2 = await reopened.save();
    const pkg2 = OpcPackage.open(bytes2);
    expect(pkg2.entryMeta(mediaPart)?.crc32).toBe(mediaBefore.crc32);
    expect(await pkg2.readText('ppt/slides/slide2.xml')).not.toContain('show="0"');
  });
});
