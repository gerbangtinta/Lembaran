import type { ReaderEntry } from '../../feature/choose';

interface Props {
  entry: ReaderEntry;
  busy: boolean;
  onLaunch(entry: ReaderEntry): void;
  onNew(entry: ReaderEntry): void;
}

export function ReaderCard({ entry, busy, onLaunch, onNew }: Props) {
  const article = /^[aeiou]/i.test(entry.name) ? 'an' : 'a';
  const label = entry.available
    ? `Open ${article} ${entry.name} file`
    : `${entry.name} reader is not built yet`;
  const canCreate = entry.create !== 'none';
  const newReady = entry.create === 'ready' && entry.available;

  return (
    <article className={`hub-card${entry.available ? '' : ' is-planned'}`}>
      <header>
        <h2>{entry.name}</h2>
        <span className="lb-chip">.{entry.extensions.join(' .')}</span>
      </header>
      <p>{entry.blurb}</p>
      <div className="hub-card-actions">
        {canCreate && (
          <button
            type="button"
            className="hub-card-open hub-card-new lb-ghost"
            onClick={() => onNew(entry)}
            disabled={busy || !newReady}
            title={newReady ? `New ${entry.name} document` : 'Coming next'}
            aria-label={newReady ? `New ${entry.name} document` : `${entry.name} New is not built yet`}
          >
            New
          </button>
        )}
        <button
          type="button"
          className={`hub-card-open ${entry.available ? 'lb-primary' : 'lb-ghost'}`}
          onClick={() => onLaunch(entry)}
          disabled={busy || !entry.available}
          aria-label={label}
        >
          {busy ? 'Opening…' : entry.available ? 'Open' : 'Coming next'}
        </button>
      </div>
    </article>
  );
}
