import { describe, expect, it } from 'vitest';
import { newDocumentHandoff, readerById } from './registry';

describe('reader New capability', () => {
  it('binds New to the card it belongs to, not to another format', () => {
    const word = readerById('docx');
    const excel = readerById('xlsx');
    expect(word?.create).toBe('ready');
    expect(excel?.create).toBe('ready');
    expect(newDocumentHandoff(word!).name).toBe('Untitled.docx');
    expect(newDocumentHandoff(excel!).name).toBe('Untitled.xlsx');
    expect(newDocumentHandoff(excel!).blank).toBe(true);
    expect(newDocumentHandoff(excel!).path).toBe('');
  });

  it('keeps open-only readers open-only', () => {
    expect(readerById('pdf')?.create).toBe('none');
    expect(readerById('csv')?.create).toBe('none');
  });

  it('marks a planned New without enabling it', () => {
    expect(readerById('pptx')?.create).toBe('planned');
  });
});
