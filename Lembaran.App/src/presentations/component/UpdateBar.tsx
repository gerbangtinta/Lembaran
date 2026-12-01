import { dismissUpdate, reloadForUpdate, usePwa } from '../../feature/install';

/**
 * A deploy landed while this tab was open. The new worker is already serving; the running page is
 * still the old one, so the bar offers the one action that changes anything — a reload — and can be
 * put aside without losing what is on screen.
 */
export function UpdateBar() {
  const { updateReady } = usePwa();
  if (!updateReady) return null;

  return (
    <div className="hub-update" role="status">
      <span className="hub-update-text">A new version of Lembaran is ready.</span>
      <button type="button" className="lb-primary hub-update-reload" onClick={reloadForUpdate}>
        Reload
      </button>
      <button type="button" className="lb-ghost" onClick={dismissUpdate} aria-label="Not now">
        ✕
      </button>
    </div>
  );
}
