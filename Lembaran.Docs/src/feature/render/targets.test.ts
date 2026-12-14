import { describe, expect, it } from 'vitest';
import { DocxEngineSession } from '../../engine';
import {
  blockBounds,
  buildTargetMap,
  cellBlockId,
  findPageForTarget,
  hitTargetOnPage,
  primsForPage,
  rectForElement,
  rulerMetrics,
  styleSnapshot,
  targetForBlockId,
  targetKey,
} from './index';

const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=';

function buildSession() {
  const session = DocxEngineSession.create();
  session.setPaperSize('A4', 'portrait');
  session.insertParagraph('First paragraph', undefined, { bold: true, fontSizePt: 14, color: '#1E3A8A' }, 0);
  const styledId = session.insertParagraph(
    'Indented paragraph',
    {
      align: 'center',
      ruler: { leftIndentTwips: 720, firstLineTwips: 360, tabs: [{ positionTwips: 4320, align: 'right' }] },
    },
    undefined,
    1,
  );
  const grid = session.createTableGrid(2, 2, { headerRow: true });
  const tableId = session.insertTable(grid);
  session.setCellText(tableId, 1, 1, 'Cell B2');
  const imageId = session.insertImage({ dataUrl: TINY_PNG, widthIn: 1, heightIn: 1, placement: 'inline' });
  const layout = session.paginate();
  return { session, styledId, tableId, imageId, layout };
}

describe('DOCX reader targets, geometry and ruler', () => {
  it('maps layout block ids to selectable targets and ignores header/footer lines', () => {
    const { session, tableId } = buildSession();
    expect(targetForBlockId(session.model, 'gen-p-1')).toEqual({ kind: 'paragraph', blockId: 'gen-p-1' });
    expect(targetForBlockId(session.model, cellBlockId(tableId, 1, 1))).toEqual({
      kind: 'tableCell',
      tableId,
      row: 1,
      col: 1,
    });
    expect(targetForBlockId(session.model, 'hdr-p1-h1')).toBeNull();
    expect(targetForBlockId(session.model, 'nope')).toBeNull();

    const map = buildTargetMap(session.model);
    expect(map.get('gen-p-1')?.kind).toBe('paragraph');
    expect(map.get(cellBlockId(tableId, 0, 0))?.kind).toBe('tableCell');
    expect(targetKey(null)).toBe('');
    expect(targetKey({ kind: 'image', blockId: 'img' })).toBe('img:img');
  });

  it('measures paragraph bounds, table cell and image rectangles, and hit-tests them on the page', () => {
    const { session, tableId, imageId, layout } = buildSession();
    const page = layout.pages[0]!;
    const bounds = blockBounds(page, 'gen-p-1')!;
    expect(bounds.width).toBeGreaterThan(100);
    expect(bounds.height).toBeGreaterThan(8);

    const cellElement = cellBlockId(tableId, 1, 1);
    const cellRect = rectForElement(page, cellElement)!;
    expect(cellRect).not.toBeNull();
    const hitCell = hitTargetOnPage(session.model, page, cellRect.x + cellRect.w / 2, cellRect.y + cellRect.h / 2);
    expect(hitCell).toEqual({ kind: 'tableCell', tableId, row: 1, col: 1 });

    const imageRect = rectForElement(page, imageId)!;
    expect(imageRect.w).toBeCloseTo(96);
    const hitImage = hitTargetOnPage(session.model, page, imageRect.x + 10, imageRect.y + 10);
    expect(hitImage).toEqual({ kind: 'image', blockId: imageId });

    expect(primsForPage(page).length).toBe(page.graphics.count);
    expect(findPageForTarget(layout, { kind: 'image', blockId: imageId })).toBe(0);
    expect(findPageForTarget(layout, { kind: 'paragraph', blockId: 'gen-p-1' })).toBe(0);
  });

  it('computes the ruler from the page margins and the active paragraph indents and tabs', () => {
    const { session, styledId, layout } = buildSession();
    const page = layout.pages[0]!;
    const paragraph = session.findParagraph(styledId)!;
    const metrics = rulerMetrics(page, paragraph);
    // A4 page width 11906 twips = 793.73 px; margin 1440 twips = 96 px
    expect(metrics.pageWidthPx).toBeCloseTo(793.73, 1);
    expect(metrics.leftMarginPx).toBeCloseTo(96);
    expect(metrics.rightMarginPx).toBeCloseTo(96);
    // left indent 720 twips = 48 px; first line +360 twips = +24 px
    expect(metrics.leftIndentX).toBeCloseTo(144);
    expect(metrics.firstLineX).toBeCloseTo(168);
    expect(metrics.rightIndentX).toBeCloseTo(metrics.pageWidthPx - 96);
    expect(metrics.tabStopsX).toHaveLength(1);
    expect(metrics.tabStopsX[0]!.x).toBeCloseTo(96 + 288);
    expect(metrics.tabStopsX[0]!.align).toBe('right');
  });

  it('reads the selected paragraph formatting from explicit and inherited styles', () => {
    const { session, styledId } = buildSession();
    const first = session.findParagraph('gen-p-1')!;
    const snap = styleSnapshot(session.model, first)!;
    expect(snap.bold).toBe(true);
    expect(snap.fontSizePt).toBe(14);
    expect(snap.color).toBe('#1E3A8A');
    expect(snap.align).toBe('left');

    const styled = session.findParagraph(styledId)!;
    const snap2 = styleSnapshot(session.model, styled)!;
    expect(snap2.align).toBe('center');
    expect(snap2.bold).toBe(false);
    expect(styleSnapshot(session.model, null)).toBeNull();
  });
});
