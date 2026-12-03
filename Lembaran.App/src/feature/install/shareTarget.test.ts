import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

interface ShareApi {
  slugForFile(name: string, mime: string): string | null;
  routeForShare(name: string, mime: string, opfsPath: string): string;
}

function loadShareHelper(): ShareApi {
  const source = readFileSync(new URL('../../../../public/share-sw.js', import.meta.url), 'utf8');
  const sandbox: Record<string, unknown> = {
    URL,
    Response,
  };
  sandbox.globalThis = sandbox;
  runInNewContext(source, sandbox);
  return sandbox.__lembaranShare as ShareApi;
}

const share = loadShareHelper();

describe('share_target format routing', () => {
  it('routes every supported extension directly to its reader, skipping the hub', () => {
    expect(share.slugForFile('report.pdf', '')).toBe('pdf');
    expect(share.slugForFile('letter.DOCX', '')).toBe('docs');
    expect(share.slugForFile('deck.pptx', '')).toBe('pptx');
    expect(share.slugForFile('sheet.xlsx', '')).toBe('xlsx');
    expect(share.slugForFile('macro.xlsm', '')).toBe('xlsx');
    expect(share.slugForFile('data.csv', '')).toBe('csv');
    expect(share.slugForFile('data.tsv', '')).toBe('csv');
  });

  it('falls back to MIME type when the filename has no extension', () => {
    expect(share.slugForFile('document', 'application/pdf')).toBe('pdf');
    expect(
      share.slugForFile('', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
    ).toBe('docs');
    expect(share.slugForFile('untitled', 'text/csv; charset=utf-8')).toBe('csv');
  });

  it('builds a direct reader URL with OPFS path and filename, or falls back to the hub', () => {
    const opfs = 'lembaran/sources/abc123.bin';
    expect(share.routeForShare('invoice.pdf', 'application/pdf', opfs)).toBe(
      '/pdf/?path=lembaran%2Fsources%2Fabc123.bin&name=invoice.pdf',
    );
    expect(share.routeForShare('', 'application/pdf', opfs)).toBe(
      '/pdf/?path=lembaran%2Fsources%2Fabc123.bin&name=shared.pdf',
    );
    expect(share.routeForShare('photo.png', 'image/png', opfs)).toBe('/');
    expect(share.routeForShare('', '', opfs)).toBe('/');
    expect(share.routeForShare('invoice.pdf', 'application/pdf', '')).toBe('/');
  });
});
