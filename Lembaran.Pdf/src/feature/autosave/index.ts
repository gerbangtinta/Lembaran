/** How long the edits sit still before they are written over the file. */
export const AUTOSAVE_DELAY = 3000;

const KEY = 'lembaran.pdf.autosave';

/** AutoSave is off until the reader turns it on; the choice is kept on this device only. */
export function loadAutoSave(): boolean {
  try {
    return globalThis.localStorage?.getItem(KEY) === 'on';
  } catch {
    return false;
  }
}

export function storeAutoSave(on: boolean): void {
  try {
    globalThis.localStorage?.setItem(KEY, on ? 'on' : 'off');
  } catch {
    // a browser with storage blocked simply forgets the choice
  }
}
