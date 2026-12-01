/**
 * Why there is no install button, when there is none: an iPhone or iPad has no `beforeinstallprompt`,
 * so the only way in is Safari's share sheet — *Share*, then *Add to Home Screen*. Feature detection
 * cannot see that, and a service worker cannot add the sheet, so the platform is named once, here,
 * and only to word the hint.
 */
export function installHint(
  userAgent: string,
  installed: boolean,
  maxTouchPoints = 0,
): 'ios' | null {
  if (installed) return null;
  const iOS = /iPad|iPhone|iPod/.test(userAgent);
  // iPadOS reports a desktop Safari string; the touch points are what give it away
  const iPadOS = /Macintosh/.test(userAgent) && maxTouchPoints > 1;
  return iOS || iPadOS ? 'ios' : null;
}
