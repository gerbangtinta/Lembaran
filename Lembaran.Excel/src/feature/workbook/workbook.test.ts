/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { initWasm, openWorkbook, type WorkbookHandle } from '@betteroffice/xlsx';
import { OpcPackage } from '@lembaran/ooxml/zip';
import { blankWorkbookBytes } from '../new';

/**
 * The engine is the writer, so the test opens the real WASM in Node and round-trips real
 * packages: no browser is needed to prove that a save preserves what it did not touch.
 */
const WASM = fileURLToPath(
  new URL('../../../../node_modules/@betteroffice/xlsx/dist/generated/xlsx_wasm_bg.wasm', import.meta.url),
);
const SAMPLE = new URL('../../../../samples/hello.xlsx', import.meta.url);

beforeAll(async () => {
  await initWasm(new Uint8Array(readFileSync(WASM)));
});

function a1(handle: WorkbookHandle, address: string): string {
  const catalog = handle.readCells({ ranges: [] });
  if (!catalog.ok) return '';
  const sheet = catalog.sheets[0];
  if (!sheet) return '';
  const read = handle.readCells({
    ranges: [{ sheetId: sheet.sheetId, range: { kind: 'a1', a1: address } }],
  });
  if (!read.ok) return '';
  return read.ranges[0]?.cells[0]?.[0]?.displayText ?? '';
}

describe('the engine writer', () => {
  it('saves an untouched workbook without rewriting a single part', () => {
    const original = new Uint8Array(readFileSync(SAMPLE));
    const handle = openWorkbook(original);
    try {
      const saved = handle.save();
      const before = OpcPackage.open(original);
      const after = OpcPackage.open(saved);
      expect(after.listParts()).toEqual(before.listParts());
      for (const part of before.listParts()) {
        // same CRC-32: the compressed stream's own bytes are copied, not re-encoded
        expect(after.entryMeta(part)?.crc32, part).toBe(before.entryMeta(part)?.crc32);
      }
    } finally {
      handle.dispose();
    }
  });

  it('edits a cell, saves, and reopens with the new value', () => {
    const handle = openWorkbook(new Uint8Array(readFileSync(SAMPLE)));
    try {
      expect(a1(handle, 'A1')).toBe('City');
      const edit = handle.editCell(0, 0, 0, 'Lembaran');
      expect(edit.applied).toBe(true);
      expect(a1(handle, 'A1')).toBe('Lembaran');

      const reopened = openWorkbook(handle.save());
      try {
        expect(a1(reopened, 'A1')).toBe('Lembaran');
      } finally {
        reopened.dispose();
      }
    } finally {
      handle.dispose();
    }
  });

  it('undoes and redoes an edit', () => {
    const handle = openWorkbook(new Uint8Array(readFileSync(SAMPLE)));
    try {
      handle.editCell(0, 0, 0, 'changed');
      expect(handle.historyState()).toMatchObject({ canUndo: true, canRedo: false });
      handle.undo();
      expect(a1(handle, 'A1')).toBe('City');
      expect(handle.historyState()).toMatchObject({ canUndo: false, canRedo: true });
      handle.redo();
      expect(a1(handle, 'A1')).toBe('changed');
    } finally {
      handle.dispose();
    }
  });
});

describe('a new workbook', () => {
  it('opens the generated seed, takes an edit, and saves as a normal package', async () => {
    const seed = await blankWorkbookBytes();
    const handle = openWorkbook(seed);
    try {
      expect(handle.sheetCount()).toBe(1);
      expect(handle.sheetInfo().sheetNames).toEqual(['Sheet1']);
      expect(handle.editCell(0, 0, 0, 'hello').applied).toBe(true);

      const saved = handle.save();
      const pkg = OpcPackage.open(saved);
      expect(pkg.listParts()).toContain('[Content_Types].xml');

      const reopened = openWorkbook(saved);
      try {
        expect(a1(reopened, 'A1')).toBe('hello');
      } finally {
        reopened.dispose();
      }
    } finally {
      handle.dispose();
    }
  });
});
