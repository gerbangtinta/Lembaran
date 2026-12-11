import { describe, expect, it } from 'vitest';
import { defaultMergeName, freePdfName, safePdfName } from './names';

describe('merge file names', () => {
  it('builds a timestamped default name that is always a PDF', () => {
    expect(defaultMergeName(new Date(2026, 11, 11, 14, 32, 5))).toBe('merged-20261211-143205.pdf');
  });

  it('replaces characters a filesystem refuses and forces the .pdf extension', () => {
    expect(safePdfName('Q1 / Q2: "final"?')).toBe('Q1 - Q2- -final--.pdf');
    expect(safePdfName('report.XLSX')).toBe('report.pdf');
    expect(safePdfName('report.PDF')).toBe('report.pdf');
    expect(safePdfName('  .  ')).toBe('merged.pdf');
  });

  it('keeps Windows device names usable', () => {
    expect(safePdfName('CON.pdf')).toBe('CON-file.pdf');
    expect(safePdfName('lpt9')).toBe('lpt9-file.pdf');
  });

  it('finds the next free name instead of overwriting', () => {
    expect(freePdfName(['a.pdf'], 'a.pdf')).toBe('a (2).pdf');
    expect(freePdfName(['a.pdf', 'a (2).pdf'], 'a.pdf')).toBe('a (3).pdf');
    expect(freePdfName(['B.PDF'], 'b.pdf')).toBe('b (2).pdf');
    expect(freePdfName([], 'fresh.pdf')).toBe('fresh.pdf');
  });
});
