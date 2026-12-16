import { describe, expect, it } from 'vitest';
import { DocxEngineSession, type DocxRunStyle } from '../../engine';
import {
  applyParagraphStyle,
  applyRunStyle,
  applyStylePreset,
  insertionIndex,
  paragraphsForTarget,
  setTargetText,
  targetText,
} from './format';

const runStyleOf = (session: DocxEngineSession, id: string): DocxRunStyle =>
  session.findParagraph(id)?.runs[0]?.style ?? {};

describe('DOCX edit helpers', () => {
  it('applies run and paragraph styles to a selected paragraph', () => {
    const session = DocxEngineSession.create();
    const id = session.insertParagraph('Hello world', undefined, undefined, 0);
    const target = { kind: 'paragraph' as const, blockId: id };

    expect(applyRunStyle(session, target, { bold: true, italic: true, color: '#C2410C' })).toBe(true);
    expect(applyParagraphStyle(session, target, { align: 'right' })).toBe(true);
    const paragraph = session.findParagraph(id)!;
    expect(runStyleOf(session, id).bold).toBe(true);
    expect(runStyleOf(session, id).italic).toBe(true);
    expect(runStyleOf(session, id).color).toBe('#C2410C');
    expect(paragraph.style?.align).toBe('right');

    // Clearing a property with `undefined` removes it again.
    applyRunStyle(session, target, { italic: undefined, highlight: 'yellow' });
    expect(runStyleOf(session, id).italic).toBeUndefined();
    expect(runStyleOf(session, id).highlight).toBe('yellow');
  });

  it('switches style presets (Normal, Title, Heading 1) and clears inherited style formatting', () => {
    const session = DocxEngineSession.create();
    const id = session.insertParagraph('Chapter', undefined, undefined, 0);
    const target = { kind: 'paragraph' as const, blockId: id };

    applyStylePreset(session, target, 'heading1');
    const heading = session.findParagraph(id)!;
    expect(heading.style?.heading).toBe(1);
    expect(heading.style?.styleId).toBe('Heading1');
    expect(runStyleOf(session, id).bold).toBe(true);
    expect(runStyleOf(session, id).fontSizePt).toBe(16);
    expect(heading.style?.keepNext).toBe(true);
    expect(paragraphsForTarget(session, target)).toHaveLength(1);

    applyStylePreset(session, target, 'title');
    const title = session.findParagraph(id)!;
    expect(title.style?.heading).toBeUndefined();
    expect(title.style?.styleId).toBe('Title');
    expect(runStyleOf(session, id).fontSizePt).toBe(24);

    applyStylePreset(session, target, 'normal');
    const normal = session.findParagraph(id)!;
    expect(normal.style?.heading).toBeUndefined();
    expect(normal.style?.styleId).toBeUndefined();
    expect(runStyleOf(session, id).bold).toBeUndefined();
  });

  it('edits table cell text and formatting through the cell selection', () => {
    const session = DocxEngineSession.create();
    const tableId = session.insertTable(session.createTableGrid(2, 2, { headerRow: true }));
    const target = { kind: 'tableCell' as const, tableId, row: 1, col: 1 };

    expect(setTargetText(session, target, 'Quarterly')).toBe(true);
    expect(targetText(session, target)).toBe('Quarterly');
    expect(applyRunStyle(session, target, { bold: true })).toBe(true);
    expect(applyParagraphStyle(session, target, { align: 'center' })).toBe(true);
    const cell = session.getTable(tableId)!.rows[1]!.cells[1]!;
    expect(cell.paragraphs[0]!.runs[0]!.style?.bold).toBe(true);
    expect(cell.paragraphs[0]!.style?.align).toBe('center');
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
