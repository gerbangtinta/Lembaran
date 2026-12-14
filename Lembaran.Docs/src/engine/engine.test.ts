import { describe, expect, it } from 'vitest';
import { OpcPackage } from '@lembaran/ooxml';
import { PrimKind, decodeKind } from '@lembaran/graphics';
import { DocxEngineSession } from './index';

// Minimal 1x1 PNG data URL
const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=';

describe('Lembaran.Docs Headless DOCX Engine (0.1.3-alpha)', () => {
  it('builds a full Word-compatible .docx with formatting, ruler, spacing, headers/footers, tables, sections, and cropped image', async () => {
    const session = DocxEngineSession.create({
      defaultFont: 'Calibri',
      defaultFontSizePt: 11,
      pageColor: '#FFFDF7',
    });

    session.setPaperSize('A4', 'portrait');
    session.setMargins({ topTwips: 1440, leftTwips: 1800, rightTwips: 1440, bottomTwips: 1440 });
    session.setHeaders({
      default: [{ kind: 'paragraph', id: 'h1', runs: [{ text: 'Quarterly Report' }], style: { align: 'right' } }],
    });
    session.setFooters({
      default: [
        {
          kind: 'paragraph',
          id: 'f1',
          runs: [{ text: 'Page ' }, { text: '1', field: 'PAGE' }],
          style: { align: 'center' },
        },
      ],
    });

    session.insertParagraph('1. Executive Summary', { heading: 1, spacing: { beforePt: 16, afterPt: 8 } });
    const bodyId = session.insertParagraph(
      'Revenue grew 28% with zero cloud upload.',
      {
        align: 'justify',
        spacing: { beforePt: 6, afterPt: 12, line: 1.5, lineRule: 'auto' },
        ruler: {
          leftIndentTwips: 720,
          firstLineTwips: 360,
          tabs: [{ positionTwips: 4320, align: 'right', leader: 'dot' }],
        },
      },
      { fontFamily: 'Arial', fontSizePt: 12, color: '#1E3A8A', bold: true, highlight: 'yellow' },
    );

    const imgId = session.insertImage({
      dataUrl: TINY_PNG,
      widthIn: 3.5,
      heightIn: 2.0,
      alt: 'Architecture Diagram',
      crop: { left: 0.1, top: 0.05, right: 0.1, bottom: 0.15 },
    });

    session.insertTable({
      colWidthsTwips: [4000, 4000],
      borderColor: '#94A3B8',
      rows: [
        {
          header: true,
          cells: [
            { fill: '#1E3A8A', paragraphs: [{ kind: 'paragraph', id: 'c1', runs: [{ text: 'Metric', style: { bold: true, color: '#FFFFFF' } }] }] },
            { fill: '#1E3A8A', paragraphs: [{ kind: 'paragraph', id: 'c2', runs: [{ text: 'Value', style: { bold: true, color: '#FFFFFF' } }] }] },
          ],
        },
        {
          cells: [
            { paragraphs: [{ kind: 'paragraph', id: 'c3', runs: [{ text: 'Latency' }] }] },
            { paragraphs: [{ kind: 'paragraph', id: 'c4', runs: [{ text: '4 ms' }] }] },
          ],
        },
      ],
    });

    session.insertSectionBreak({ paper: 'Letter', orientation: 'landscape', breakType: 'nextPage' });
    session.insertParagraph('2. Landscape Appendix', { heading: 2 });

    // Outline & Sectioning checks
    const outline = session.getOutline();
    expect(outline).toHaveLength(2);
    expect(outline[0]!.level).toBe(1);
    expect(outline[0]!.text).toBe('1. Executive Summary');
    expect(outline[1]!.sectionIndex).toBe(1);

    const sections = session.getSections();
    expect(sections).toHaveLength(2);
    expect(sections[0]!.orientation).toBe('landscape');
    expect(sections[1]!.orientation).toBe('portrait');

    // DOD GPU graphics + DOM text + Ruler projection
    const proj = session.projectSection(0, bodyId);
    expect(proj.graphics.count).toBeGreaterThanOrEqual(6); // page + image + 4 table cells
    expect(proj.textRuns.length).toBeGreaterThanOrEqual(2);
    expect(proj.ruler.tabStopsPx).toHaveLength(1);
    expect(proj.ruler.leftIndentPx).toBeCloseTo(48); // 720 twips = 0.5 in = 48 px

    // Verify cropped image UVs landed in the flat DOD Float32Array
    let foundImg = false;
    for (let i = 0; i < proj.graphics.count; i += 1) {
      if (proj.graphics.elementIdAt(i) === imgId) {
        const o = i * 16;
        expect(decodeKind(proj.graphics.u32[o + 11]!)).toBe(PrimKind.Image);
        expect(proj.graphics.f32[o + 12]).toBeCloseTo(0.1);
        expect(proj.graphics.f32[o + 14]).toBeCloseTo(0.9);
        foundImg = true;
      }
    }
    expect(foundImg).toBe(true);

    // Serialize -> Reopen -> Mutate -> Binary-Patch save
    const bytes1 = await session.save();
    const pkg1 = OpcPackage.open(bytes1);
    const docXml1 = await pkg1.readText('word/document.xml');
    expect(docXml1).toContain('<w:pStyle w:val="Heading1"/>');
    expect(docXml1).toContain('w:line="360" w:lineRule="auto"');
    expect(docXml1).toContain('<w:tab w:val="right" w:pos="4320" w:leader="dot"/>');
    expect(docXml1).toContain('<a:srcRect l="10000" t="5000" r="10000" b="15000"/>');
    expect(docXml1).toContain('<w:tblHeader/>');
    expect(docXml1).toContain('<w:headerReference');
    expect(docXml1).toContain('<w:footerReference');

    const mediaPart = pkg1.listParts().find((p) => p.startsWith('word/media/'))!;
    const mediaMetaBefore = pkg1.entryMeta(mediaPart)!;

    // Reopen, mutate crop + text, save -> untouched media stays verbatim!
    const reopened = await DocxEngineSession.open(bytes1);
    expect(reopened.getOutline()).toHaveLength(2);
    const parsedImg = reopened.model.blocks.find((b) => b.kind === 'image')!;
    reopened.cropImage(parsedImg.id, { left: 0.2, top: 0.2, right: 0.2, bottom: 0.2 });

    const bytes2 = await reopened.save();
    const pkg2 = OpcPackage.open(bytes2);
    expect(await pkg2.readText('word/document.xml')).toContain('<a:srcRect l="20000" t="20000" r="20000" b="20000"/>');
    expect(pkg2.entryMeta(mediaPart)?.crc32).toBe(mediaMetaBefore.crc32);
  });
});
