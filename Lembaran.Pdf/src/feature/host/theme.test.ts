import { describe, expect, it } from 'vitest';
import { hostThemeDeclarations, isHostTheme, type HostTheme } from './theme';

const NIGHT: HostTheme = {
  mode: 'night',
  palette: {
    '--pk-bg': '#080d12',
    '--pk-panel': '#0f1720',
    '--pk-panel-2': '#16212c',
    '--pk-line': '#22303f',
    '--pk-ink': '#e7eef6',
    '--pk-dim': '#8ea2b6',
    '--pk-accent': '#5eead4',
    '--pk-accent-ink': '#04241f',
    '--pk-warn': '#f5b942',
    '--pk-danger': '#f87171',
    '--pk-radius': '12px',
    '--pk-gap': '12px',
    '--pk-font': 'system-ui',
    '--pk-mono': 'monospace',
  },
};

describe('the host theme', () => {
  it('renames every host token onto the reader token that means the same thing', () => {
    const declarations = hostThemeDeclarations(NIGHT);
    expect(declarations['--lb-bg']).toBe('#080d12');
    expect(declarations['--lb-surface']).toBe('#0f1720');
    expect(declarations['--lb-surface-2']).toBe('#16212c');
    expect(declarations['--lb-border']).toBe('#22303f');
    expect(declarations['--lb-border-strong']).toBe('#22303f');
    expect(declarations['--lb-text']).toBe('#e7eef6');
    expect(declarations['--lb-text-dim']).toBe('#8ea2b6');
    expect(declarations['--lb-accent']).toBe('#5eead4');
    expect(declarations['--lb-accent-strong']).toBe('#5eead4');
    expect(declarations['--lb-accent-contrast']).toBe('#04241f');
    expect(declarations['--lb-accent-2']).toBe('#f5b942');
    expect(declarations['--lb-danger']).toBe('#f87171');
    expect(declarations['--lb-radius']).toBe('12px');
  });

  it('never repaints a page: the paper stays paper', () => {
    expect(hostThemeDeclarations(NIGHT)['--lb-paper']).toBeUndefined();
  });

  it('ignores a token the host left empty instead of writing an unusable value', () => {
    const declarations = hostThemeDeclarations({ mode: 'day', palette: { '--pk-bg': '  ', '--pk-ink': '#0e1a24' } });
    expect(declarations['--lb-bg']).toBeUndefined();
    expect(declarations['--lb-text']).toBe('#0e1a24');
  });

  it('refuses a message that is not a theme', () => {
    expect(isHostTheme({ mode: 'dusk', palette: {} })).toBe(false);
    expect(isHostTheme({ mode: 'day' })).toBe(false);
    expect(isHostTheme({ mode: 'day', palette: { '--pk-bg': 4 } })).toBe(false);
    expect(isHostTheme(NIGHT)).toBe(true);
  });
});
