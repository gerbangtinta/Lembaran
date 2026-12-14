import { describe, expect, it } from 'vitest';
import { DocxEngineSession } from '../../engine';
import { styleSnapshot, targetForBlockId } from '../render';
import {
  applyParagraphStyle,
  applyRunStyle,
  applyStylePreset,
  insertionIndex,
  paragraphsForTarget,
  setTargetText,
  targetText,
} from './format';

describe('DOCX edit helpers', () => {
  it('applies run and paragraph styles to a selected paragraph', () => {
    const session = DocxEngineSession.create();
    const id = session.insertParagraph('Hello world', undefined, undefined, 0);
    const target = targetForBlockId(session.model, id)!;

    expect(applyRunStyle(session, target, { bold: true, italic: true, color: '#C2410C' })).toBe(true);
    expect(applyParagraphStyle(session, target, { align: 'right' })).toBe(true);
    const snap = styleSnapshot(session.model, session.findParagraph(id)!)!;
    expect(snap.bold).toBe(true);
    expect(snap.italic).toBe(true);
    expect(snap.color).toBe('#C2410C');
    expect(snap.align).toBe('right');

    // Clearing a property with `undefined` removes it again.
    applyRunStyle(session, target, { italic: undefined, highlight: 'yellow' });
    const snap2 = styleSnapshot(session.model, session.findParagraph(id)!)!;
    expect(snap2.italic).toBe(false);
    expect(snap2.highlight).toBe('yellow');
  });

  it('switches style presets (Normal, Title, Heading 1) and clears inherited style formatting', () => {
    const session = DocxEngineSession.create();
    const id = session.insertParagraph('Chapter', undefined, undefined, 0);
    const target = targetForBlockId(session.model, id)!;

    applyStylePreset(session, target, 'heading1');
    const heading = styleSnapshot(session.model, session.findParagraph(id)!)!;
    expect(heading.heading).toBe(1);
    expect(heading.styleId).toBe('Heading1');
    expect(heading.bold).toBe(true);
    expect(heading.fontSizePt).toBe(16);
    expect(session.findParagraph(id)!.style?.keepNext).toBe(true);
    expect(paragraphsForTarget(session, target)).toHaveLength(1);

    applyStylePreset(session, target, 'title');
    const title = styleSnapshot(session.model, session.findParagraph(id)!)!;
    expect(title.heading).toBeUndefined();
    expect(title.styleId).toBe('Title');
    expect(title.fontSizePt).toBe(24);

    applyStylePreset(session, target, 'normal');
    const normal = styleSnapshot(session.model, session.findParagraph(id)!)!;
    expect(normal.heading).toBeUndefined();
    expect(normal.styleId).toBeUndefined();
    expect(normal.bold).toBe(false);
  });

  it('edits table cell text and formatting through the cell selection', () => {
    const session = DocxEngineSession.create();
    const tableId = session.insertTable(session.createTableGrid(2, 2, { headerRow: true }));
    const target = targetForBlockId(session.model, `${tableId}-r1-c1`)!;

    expect(setTargetText(session, target, 'Quarterly')).toBe(true);
    expect(targetText(session, target)).toBe('Quarterly');
    expect(applyRunStyle(session, target, { bold: true })).toBe(true);
    expect(applyParagraphStyle(session, target, { align: 'center' })).toBe(true);
    const cell = session.getTable(tableId)!.rows[1]!.cells[1]!;
    const snap = styleSnapshot(session.model, cell.paragraphs[0]!)!;
    expect(snap.bold).toBe(true);
    expect(snap.align).toBe('center');
    expect(paragraphsForTarget(session, target)).toHaveLength(1);
  });

  it('finds the insertion index after the selected block', () => {
    const session = DocxEngineSession.create();
    const first = session.insertParagraph('One');
    session.insertParagraph('Two');
    const target = { kind: 'paragraph' as const, blockId: first };
    expect(insertionIndex(session, target)).toBe(1);
    expect(insertionIndex(session, null)).toBe(2);
  });
});
