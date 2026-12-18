import { describe, expect, it } from 'vitest';
import { OpcPackage } from '@lembaran/ooxml/zip';
import { blankWorkbookBytes } from './seed';

const PARTS = [
  '[Content_Types].xml',
  '_rels/.rels',
  'xl/_rels/workbook.xml.rels',
  'xl/styles.xml',
  'xl/workbook.xml',
  'xl/worksheets/sheet1.xml',
];

describe('blankWorkbookBytes', () => {
  it('writes the smallest package with one sheet', async () => {
    const pkg = OpcPackage.open(await blankWorkbookBytes());
    expect(pkg.listParts()).toEqual(PARTS);
  });

  it('writes well-formed XML parts that name the sheet and its relationships', async () => {
    const pkg = OpcPackage.open(await blankWorkbookBytes());
    const workbook = await pkg.readText('xl/workbook.xml');
    const rels = await pkg.readText('xl/_rels/workbook.xml.rels');
    const sheet = await pkg.readText('xl/worksheets/sheet1.xml');
    expect(workbook).toContain('<sheet name="Sheet1" sheetId="1" r:id="rId1"/>');
    expect(rels).toContain('Target="worksheets/sheet1.xml"');
    expect(rels).toContain('Target="styles.xml"');
    expect(sheet).toContain('<sheetData/>');
    for (const part of PARTS) {
      const text = await pkg.readText(part);
      expect(text?.startsWith('<?xml'), part).toBe(true);
    }
  });

  it('is deterministic', async () => {
    expect(await blankWorkbookBytes()).toEqual(await blankWorkbookBytes());
  });
});
