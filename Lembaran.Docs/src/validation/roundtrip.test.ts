import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OpcPackage } from '@lembaran/ooxml';
import { DocxEngineSession } from '../engine';

/**
 * Validation against the real world: every `.docx` the user actually keeps in
 * `INPUT/DocxSample` must open in this engine, survive a save with every untouched part
 * byte-identical, and survive a small edit the same way. The saved bytes are written to
 * `.tmp/validation/{saved,edited}/` for `scripts/validate-docx.mjs`, which makes Word itself
 * reopen them and compares page counts. The whole suite skips when the folder is absent,
 * so a checkout without the user's documents still runs green.
 */

const INPUT_DIR = join(import.meta.dirname, '../../../INPUT/DocxSample');
const OUTPUT_ROOT = join(import.meta.dirname, '../../../.tmp/validation');

/** Parts a save is allowed to rewrite; everything else must stay byte-for-byte. */
const REWRITTEN = new Set([
  'word/document.xml',
  'word/_rels/document.xml.rels',
  '[Content_Types].xml',
  'word/settings.xml',
]);

const samples = existsSync(INPUT_DIR)
  ? readdirSync(INPUT_DIR)
      .filter((name) => name.toLowerCase().endsWith('.docx'))
      .sort()
  : [];

describe.skipIf(samples.length === 0)('DOCX validation against INPUT/DocxSample', () => {
  for (const name of samples) {
    it(`opens, saves and re-edits ${name} without touching the rest of the package`, async () => {
      const bytes = new Uint8Array(readFileSync(join(INPUT_DIR, name)));

      // 1. the engine must be able to open the real file at all
      const session = await DocxEngineSession.open(bytes);
      expect(session.model.blocks.length).toBeGreaterThan(0);

      // 2. an unmodified save keeps every non-rewritten part byte-identical (CRC-32 level)
      const saved = await session.save();
      const before = OpcPackage.open(bytes);
      const after = OpcPackage.open(saved);
      for (const part of before.listParts()) {
        if (REWRITTEN.has(part)) continue;
        const metaBefore = before.entryMeta(part);
        const metaAfter = after.entryMeta(part);
        expect(metaAfter, `${part} vanished from the saved package`).toBeDefined();
        expect(metaAfter!.crc32, `${part} changed in the saved package`).toBe(metaBefore!.crc32);
      }

      // 3. a small controlled edit still saves without collateral damage
      const firstParagraph = session.model.blocks.find((b) => b.kind === 'paragraph');
      expect(firstParagraph).toBeDefined();
      session.setParagraphText(
        firstParagraph!.id,
        `Validated by Lembaran — ${firstParagraph!.id}`,
      );
      const edited = await session.save();
      const editedPkg = OpcPackage.open(edited);
      for (const part of before.listParts()) {
        if (REWRITTEN.has(part)) continue;
        expect(editedPkg.entryMeta(part)?.crc32, `${part} changed during the edited save`).toBe(
          before.entryMeta(part)!.crc32,
        );
      }

      // hand the bytes to the Word-side pass of scripts/validate-docx.mjs
      for (const [kind, out] of [
        ['saved', saved],
        ['edited', edited],
      ] as const) {
        const dir = join(OUTPUT_ROOT, kind);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, name), out);
      }
    });
  }
});
