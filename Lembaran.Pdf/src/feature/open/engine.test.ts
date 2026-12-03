/// <reference types="node" />
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const ROOT = resolve(import.meta.dirname, '../../../../');
const SHOP_DRAWING = resolve(ROOT, 'samples/shop drawing.pdf');

describe('samples/shop drawing.pdf (JBIG2 + uneven A4/A1 pages)', () => {
  it.skipIf(!existsSync(SHOP_DRAWING))('opens and decodes both pages cleanly when wasmUrl is provided', async () => {
    const bytes = new Uint8Array(readFileSync(SHOP_DRAWING));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const task = getDocument({
      data: bytes,
      standardFontDataUrl: `${resolve(ROOT, 'node_modules/pdfjs-dist/standard_fonts')}/`,
      cMapUrl: `${resolve(ROOT, 'node_modules/pdfjs-dist/cmaps')}/`,
      cMapPacked: true,
      wasmUrl: `${resolve(ROOT, 'node_modules/pdfjs-dist/wasm')}/`,
    });

    try {
      const doc = await task.promise;
      expect(doc.numPages).toBe(2);

      const p1 = await doc.getPage(1);
      const vp1 = p1.getViewport({ scale: 1 });
      const ops1 = await p1.getOperatorList();
      expect(vp1.width).toBeCloseTo(599.04, 1);
      expect(vp1.height).toBeCloseTo(846.72, 1);
      expect(ops1.fnArray.length).toBeGreaterThan(0);

      const p2 = await doc.getPage(2);
      const vp2 = p2.getViewport({ scale: 1 });
      const ops2 = await p2.getOperatorList();
      expect(vp2.width).toBeCloseTo(2381.76, 1);
      expect(vp2.height).toBeCloseTo(1684.8, 1);
      expect(ops2.fnArray.length).toBeGreaterThan(0);

      // No JBIG2 or wasmUrl warnings
      const warnings = warn.mock.calls.map((args) => args.join(' '));
      expect(warnings.some((line) => /Jbig2Error|wasmUrl/i.test(line))).toBe(false);
    } finally {
      warn.mockRestore();
      await task.destroy();
    }
  });
});
