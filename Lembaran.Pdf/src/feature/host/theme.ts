/**
 * A host that frames this reader may want its own palette, so the reader does not arrive looking like
 * a different application. The host sends its tokens; this file renames them onto ours. Nothing else
 * changes: a page is still paper, and every control is still the reader's own.
 */

export interface HostTheme {
  mode: 'day' | 'night';
  /** Host token name → value, e.g. `{ '--pk-bg': '#080d12' }`. */
  palette: Record<string, string>;
}

/**
 * Host token → the tokens it stands for. `--lb-paper` is deliberately absent: a document keeps the
 * colour its file says, whatever the chrome around it is doing.
 */
const MAP: Record<string, string[]> = {
  '--pk-bg': ['--lb-bg'],
  '--pk-panel': ['--lb-surface'],
  '--pk-panel-2': ['--lb-surface-2'],
  '--pk-line': ['--lb-border', '--lb-border-strong'],
  '--pk-ink': ['--lb-text'],
  '--pk-dim': ['--lb-text-dim'],
  '--pk-accent': ['--lb-accent', '--lb-accent-strong'],
  '--pk-accent-ink': ['--lb-accent-contrast'],
  '--pk-warn': ['--lb-accent-2'],
  '--pk-danger': ['--lb-danger'],
  '--pk-radius': ['--lb-radius'],
  '--pk-gap': ['--lb-gap'],
  '--pk-font': ['--lb-font'],
  '--pk-mono': ['--lb-mono'],
};

/** The declarations this theme stands for, so the mapping can be read (and tested) without a DOM. */
export function hostThemeDeclarations(theme: HostTheme): Record<string, string> {
  const declarations: Record<string, string> = {};
  for (const [hostToken, ours] of Object.entries(MAP)) {
    const value = theme.palette[hostToken];
    if (typeof value !== 'string' || value.trim() === '') continue;
    for (const token of ours) declarations[token] = value;
  }
  // The clay "this is what you are pointing at" colour is the host's warning colour's own ink, which
  // no host token names — the surface it sits on is the honest stand-in.
  const panel = theme.palette['--pk-panel'];
  if (panel) declarations['--lb-accent-2-contrast'] = panel;
  return declarations;
}

const TOKENS = new Set(Object.values(MAP).flat().concat('--lb-accent-2-contrast'));

/** Writes the theme onto the document, as inline properties, so it beats the app's own `:root` rules. */
export function applyHostTheme(theme: HostTheme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.hostTheme = theme.mode;
  root.style.colorScheme = theme.mode === 'day' ? 'light' : 'dark';
  for (const [token, value] of Object.entries(hostThemeDeclarations(theme))) {
    root.style.setProperty(token, value);
  }
}

/** Back to Lembaran's own palette. */
export function clearHostTheme(): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  delete root.dataset.hostTheme;
  root.style.removeProperty('color-scheme');
  for (const token of TOKENS) root.style.removeProperty(token);
}

export function isHostTheme(value: unknown): value is HostTheme {
  if (typeof value !== 'object' || value === null) return false;
  const theme = value as HostTheme;
  if (theme.mode !== 'day' && theme.mode !== 'night') return false;
  if (typeof theme.palette !== 'object' || theme.palette === null) return false;
  return Object.values(theme.palette).every((entry) => typeof entry === 'string');
}
