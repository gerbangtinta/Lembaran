import { describe, expect, it } from 'vitest';
import { PDFDocument, degrees } from 'pdf-lib';
import { PdfMerger } from './merge';

async function sample(width: number, height: number, rotation = 0): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([width, height]);
  if (rotation !== 0) page.setRotation(degrees(rotation));
  page.drawText('Lembaran', { x: 20, y: 20 });
  return doc.save();
}

describe('merging PDFs', () => {
  it('copies pages in the chosen order and keeps each page size and rotation', async () => {
    const merger = await PdfMerger.create();
    await merger.add('first.pdf', await sample(200, 300));
    await merger.add('second.pdf', await sample(400, 500, 90));
    const result = await merger.finish();

    expect(result.pages).toBe(2);
    expect(result.sources).toBe(2);
    expect(result.bytes.subarray(0, 5)).toEqual(new TextEncoder().encode('%PDF-'));

    const merged = await PDFDocument.load(result.bytes);
    expect(merged.getPageCount()).toBe(2);
    expect(merged.getPage(0).getSize()).toEqual({ width: 200, height: 300 });
    expect(merged.getPage(1).getSize()).toEqual({ width: 400, height: 500 });
    expect(merged.getPage(1).getRotation().angle).toBe(90);
  });

  it('pads an odd result with one blank page when even pages is on', async () => {
    const merger = await PdfMerger.create();
    await merger.add('a.pdf', await sample(200, 300));
    await merger.add('b.pdf', await sample(200, 300));
    await merger.add('c.pdf', await sample(400, 500));
    const result = await merger.finish({ evenPages: true });

    expect(result.pages).toBe(4);
    expect(result.padded).toBe(true);
    const merged = await PDFDocument.load(result.bytes);
    expect(merged.getPageCount()).toBe(4);
    // the pad takes the paper of the page it follows, so it prints at the same size
    expect(merged.getPage(3).getSize()).toEqual({ width: 400, height: 500 });
  });

  it('leaves an already-even result alone', async () => {
    const merger = await PdfMerger.create();
    await merger.add('a.pdf', await sample(200, 300));
    await merger.add('b.pdf', await sample(400, 500));
    const result = await merger.finish({ evenPages: true });
    expect(result.pages).toBe(2);
    expect(result.padded).toBe(false);
  });

  it('does not pad when the switch is off', async () => {
    const merger = await PdfMerger.create();
    await merger.add('a.pdf', await sample(200, 300));
    await merger.add('b.pdf', await sample(200, 300));
    await merger.add('c.pdf', await sample(200, 300));
    const result = await merger.finish();
    expect(result.pages).toBe(3);
    expect(result.padded).toBe(false);
  });

  it('keeps a blank page', async () => {
    const blank = await PDFDocument.create();
    blank.addPage([100, 100]);
    const merger = await PdfMerger.create();
    await merger.add('blank.pdf', await blank.save());
    await merger.add('text.pdf', await sample(200, 300));
    const result = await merger.finish();

    const merged = await PDFDocument.load(result.bytes);
    expect(merged.getPageCount()).toBe(2);
    expect(merged.getPage(0).getSize()).toEqual({ width: 100, height: 100 });
  });

  it('reports the file that could not be read', async () => {
    const merger = await PdfMerger.create();
    await expect(merger.add('broken.pdf', new Uint8Array([1, 2, 3, 4]))).rejects.toThrow(
      /broken\.pdf/,
    );
  });

  it('will not call one page a merge', async () => {
    const merger = await PdfMerger.create();
    await merger.add('only.pdf', await sample(200, 300));
    await expect(merger.finish()).rejects.toThrow(/at least two/i);
  });
});
