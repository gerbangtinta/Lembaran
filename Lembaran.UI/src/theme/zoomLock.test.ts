import { describe, expect, it } from 'vitest';

const entryHtmls = import.meta.glob<string>('../../../Lembaran.*/index.html', {
  query: '?raw',
  import: 'default',
  eager: true,
});

const EXPECTED_ENTRIES = [
  '../../../Lembaran.App/index.html',
  '../../../Lembaran.Pdf/index.html',
  '../../../Lembaran.Docs/index.html',
  '../../../Lembaran.Pptx/index.html',
  '../../../Lembaran.Excel/index.html',
  '../../../Lembaran.Csv/index.html',
];

function readTokensCss(): string {
  const proc = (
    globalThis as {
      process?: { getBuiltinModule?(id: string): { readFileSync(path: URL, encoding: 'utf8'): string } };
    }
  ).process;
  const fs = proc?.getBuiltinModule?.('node:fs');
  if (!fs) throw new Error('node:fs builtin unavailable in vitest');
  return fs.readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');
}

describe('DOM pinch-zoom lock', () => {
  it('disables browser pinch-zoom in shared tokens.css while preserving panning', () => {
    const tokensCss = readTokensCss();
    expect(tokensCss).toMatch(/html,\s*body\s*\{[^}]*touch-action:\s*pan-x pan-y;/);
  });

  it.each(EXPECTED_ENTRIES)('%s locks the viewport scale against pinch-zoom', (entryPath) => {
    const html = entryHtmls[entryPath];
    expect(html, `missing ${entryPath} from glob`).toBeDefined();
    const match = html!.match(/<meta\s+name="viewport"\s+content="([^"]+)"/i);
    expect(match).not.toBeNull();
    const content = match![1]!;
    expect(content).toContain('maximum-scale=1');
    expect(content).toContain('user-scalable=no');
  });
});
