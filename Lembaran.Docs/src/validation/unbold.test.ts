import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TextSelection } from 'prosemirror-state';
import { DocxEngineSession } from '../engine';
import { buildPmDoc, loadImageSrcMap } from '../feature/editor/bridge';
import { applyRunStyleTransaction, formattingAt } from '../feature/editor/commands';
import { RUN_MARK } from '../feature/editor/schema';

const SAMPLE = join(import.meta.dirname, '../../../INPUT/DocxSample/Hydrogen Carrier - Hussein Nawoor.docx');

/** Runs only where the user's real documents live; a checkout without them skips it. */
const maybe = existsSync(SAMPLE) ? describe : describe.skip;

maybe('unbold in isolation', () => {
  it('flips an explicit file bold to false inside the editing document', async () => {
    const session = await DocxEngineSession.open(new Uint8Array(readFileSync(SAMPLE)));
    const doc = buildPmDoc(session.model, await loadImageSrcMap(session, session.model));

    // find the "Task 1:" text and the mark it carries
    let found: { from: number; to: number; bold: unknown } | null = null;
    doc.descendants((node, pos) => {
      if (found || !node.isText) return true;
      if (!node.text?.startsWith('Task 1:')) return true;
      const mark = node.marks.find((m) => m.type.name === RUN_MARK);
      found = { from: pos, to: pos + node.nodeSize, bold: mark?.attrs.bold ?? null };
      return false;
    });
    expect(found).not.toBeNull();
    expect(found!.bold).toBe(true);

    // select exactly that run and unbold it through the same command the ribbon uses
    const base = (
      await import('prosemirror-state')
    ).EditorState.create({ doc });
    const sel = TextSelection.create(base.doc, found!.from, found!.to);
    const withSelection = base.apply(base.tr.setSelection(sel));
    expect(formattingAt(withSelection)?.bold).toBe(true);

    const next = withSelection.apply(applyRunStyleTransaction(withSelection, { bold: false }));
    expect(formattingAt(next)?.bold).toBe(false);

    const after = next.doc.resolve(found!.from + 1);
    const mark = after.marks().find((m) => m.type.name === RUN_MARK);
    expect(mark?.attrs.bold).toBe(false);
  });
});
