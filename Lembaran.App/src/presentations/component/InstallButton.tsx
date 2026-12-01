import { useState } from 'react';
import { installHint, promptInstall, usePwa } from '../../feature/install';

/**
 * The bar's way into the home screen. It draws itself only when a click can actually do something:
 * a captured `beforeinstallprompt` on Chromium, the share-sheet wording on an iPhone or iPad, and
 * nothing at all once the app is already installed.
 */
export function InstallButton() {
  const { canInstall, installed } = usePwa();
  const [note, setNote] = useState(false);
  const [busy, setBusy] = useState(false);

  if (installed) return null;

  const hint = canInstall
    ? null
    : installHint(navigator.userAgent, installed, navigator.maxTouchPoints);
  if (!canInstall && hint === null) return null;

  const onClick = () => {
    if (hint !== null) {
      setNote((open) => !open);
      return;
    }
    setBusy(true);
    void promptInstall().finally(() => setBusy(false));
  };

  return (
    <span className="hub-install">
      <button
        type="button"
        className="hub-install-button"
        disabled={busy}
        onClick={onClick}
        aria-expanded={hint === null ? undefined : note}
        title={hint === null ? 'Install Lembaran on this device' : 'Add Lembaran to the Home Screen'}
      >
        <svg
          viewBox="0 0 24 24"
          width="14"
          height="14"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 4v11" />
          <path d="m7.5 10.5 4.5 4.5 4.5-4.5" />
          <path d="M4.5 19.5h15" />
        </svg>
        Install
      </button>
      {hint !== null && note && (
        <span className="hub-install-note" role="status">
          In Safari, tap <b>Share</b>, then <b>Add to Home Screen</b>.
        </span>
      )}
    </span>
  );
}
