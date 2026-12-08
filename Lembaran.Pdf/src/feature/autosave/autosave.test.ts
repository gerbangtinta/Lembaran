import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUTOSAVE_DELAY, loadAutoSave, storeAutoSave } from './index';

function stubStorage() {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  });
}

describe('autosave setting', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is off by default', () => {
    stubStorage();
    expect(loadAutoSave()).toBe(false);
  });

  it('remembers on and off', () => {
    stubStorage();
    storeAutoSave(true);
    expect(loadAutoSave()).toBe(true);
    storeAutoSave(false);
    expect(loadAutoSave()).toBe(false);
  });

  it('stays off when storage throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(loadAutoSave()).toBe(false);
    expect(() => storeAutoSave(true)).not.toThrow();
  });

  it('waits three seconds', () => {
    expect(AUTOSAVE_DELAY).toBe(3000);
  });
});
