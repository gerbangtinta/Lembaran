import { describe, expect, it } from 'vitest';
import { installHint } from './selectors';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
const IPADOS =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

describe('installHint', () => {
  it('names iOS, where only the share sheet can add the app', () => {
    expect(installHint(IPHONE, false, 5)).toBe('ios');
  });

  it('recognises an iPad that reports a Macintosh browser', () => {
    expect(installHint(IPADOS, false, 5)).toBe('ios');
  });

  it('says nothing on a platform with a real install prompt', () => {
    expect(installHint(ANDROID, false, 5)).toBeNull();
    expect(installHint(IPADOS, false, 0)).toBeNull();
  });

  it('says nothing once the app is installed', () => {
    expect(installHint(IPHONE, true, 5)).toBeNull();
  });
});
