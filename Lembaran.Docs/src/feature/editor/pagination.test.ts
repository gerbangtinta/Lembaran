/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DocxEngineSession } from '../../engine';
import { buildPmDoc, computeGapSpecs, loadImageSrcMap, sectionIndexPerBlock, sheetLayoutFor } from './index';

const HELLO = resolve(import.meta.dirname, '../../../../samples/hello.docx');

describe('Word Print Layout page-gap computation', () => {
  it('places one gap widget per page boundary at the first new line position', async () => {
    const session = await DocxEngineSession.open(new Uint8Array(readFileSync(HELLO)));
    const layout = session.paginate();
    expect(layout.totalPages).toBeGreaterThanOrEqual(2);
    const pmDoc = buildPmDoc(session.model, await loadImageSrcMap(session, session.model));
    const gaps = computeGapSpecs(layout, pmDoc, new Map());
    expect(gaps).toHaveLength(layout.pages.length - 1);
    expect(gaps.map((g) => g.pageIndex)).toEqual(layout.pages.slice(1).map((_, i) => i + 1));
    for (const gap of gaps) {
      expect(gap.pos).toBeGreaterThanOrEqual(0);
      expect(gap.pos).toBeLessThanOrEqual(pmDoc.content.size);
      expect(gap.height).toBeGreaterThan(0);
      expect(gap.key.length).toBeGreaterThan(0);
    }
    // The keys are unique; heights remembered across edits are reused.
    expect(new Set(gaps.map((g) => g.key)).size).toBe(gaps.length);
    const remembered = new Map(gaps.map((g) => [g.key, 123]));
    const again = computeGapSpecs(layout, pmDoc, remembered);
    expect(again.every((g) => g.height === 123)).toBe(true);
  });

  it('splits a long table across pages by placing a gap between table row nodes', async () => {
    const session = await DocxEngineSession.open(new Uint8Array(readFileSync(HELLO)));
    const layout = session.paginate();
    const longTable = session.model.blocks.find((b) => b.kind === 'table' && b.rows.length > 20);
    expect(longTable?.kind).toBe('table');
    const pmDoc = buildPmDoc(session.model, await loadImageSrcMap(session, session.model));
    const gaps = computeGapSpecs(layout, pmDoc, new Map());
    const tableId = longTable?.kind === 'table' ? longTable.id : '';
    const tableGap = gaps.find((g) => g.key.startsWith(`t:`) && g.key.includes(tableId));
    expect(tableGap).toBeDefined();
    const $pos = pmDoc.resolve(tableGap!.pos);
    expect($pos.parent.type.name).toBe('table');
  });

  it('lays out page sheets at each section paper size and assigns block sections', async () => {
    const session = await DocxEngineSession.open(new Uint8Array(readFileSync(HELLO)));
    const layout = session.paginate();
    const sheets = sheetLayoutFor(layout, session.model);
    expect(sheets.pages).toHaveLength(layout.totalPages);
    expect(sheets.canvasWidth).toBe(1056);
    expect(sheets.pages[1]!.sheetTop).toBeGreaterThan(sheets.pages[0]!.sheetTop);
    const assignments = sectionIndexPerBlock(session.model);
    expect(assignments).toHaveLength(session.model.blocks.length);
    expect(new Set(assignments).size).toBeGreaterThanOrEqual(2);
    const last = sheets.pages[sheets.pages.length - 1]!;
    expect(last.page.widthTwips).toBe(15840);
    expect(sheets.sectionGeometry.get(last.page.sectionIndex)?.pageWidthPx).toBeCloseTo(1056);
  });
});
