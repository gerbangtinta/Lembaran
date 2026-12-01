import { markInstalled, takePrompt } from './store';

export type InstallOutcome = 'accepted' | 'dismissed' | 'unavailable';

/**
 * Replays the browser's install prompt from our own button. The event can only be used once, so it is
 * taken before the dialog opens; a dismissal simply means the button goes away until the next visit.
 */
export async function promptInstall(): Promise<InstallOutcome> {
  const event = takePrompt();
  if (!event) return 'unavailable';
  await event.prompt();
  const choice = await event.userChoice;
  if (choice.outcome === 'accepted') markInstalled();
  return choice.outcome;
}

/** The worker already took over; a reload is the only thing left to do. */
export function reloadForUpdate(): void {
  window.location.reload();
}
