import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DocxEngineSession, createFallbackTextMeasurer } from '../engine';

/**
 * Real-world section check: `Hydrogen Carrier - Hussein Nawoor.docx` is portrait → landscape →
 * portrait (its wide table only fits the landscape column). Every page must carry the paper of
 * the section it belongs to — the sheet the GUI paints takes its width from the page box.
 */

const INPUT_DIR = join(import.meta.dirname, '../../../INPUT/DocxSample');
const SAMPLE = join(INPUT_DIR, 'Hydrogen Carrier - Hussein Nawoor.docx');

describe.skipIf(!existsSync(SAMPLE))('real-file section paper sizes', () => {
  it('lays out the middle landscape section on landscape pages', async () => {
    const session = await DocxEngineSession.open(new Uint8Array(readFileSync(SAMPLE)));
    const layout = session.paginate({ measurer: createFallbackTextMeasurer() });

    const sectionIndexes = new Set(layout.pages.map((p) => p.sectionIndex));
    expect(sectionIndexes.size).toBe(3);

    const widths = new Set(layout.pages.map((p) => p.widthPx));
    // portrait Letter = 816 px wide, landscape Letter = 1056 px wide
    expect(widths.has(1056)).toBe(true);
    const landscapePages = layout.pages.filter((p) => p.widthPx === 1056);
    expect(landscapePages.length).toBeGreaterThan(0);
    for (const page of landscapePages) {
      expect(page.sectionIndex).toBe(1);
    }
    for (const page of layout.pages.filter((p) => p.widthPx === 816)) {
      expect(page.sectionIndex === 0 || page.sectionIndex === 2).toBe(true);
    }
  });
});
