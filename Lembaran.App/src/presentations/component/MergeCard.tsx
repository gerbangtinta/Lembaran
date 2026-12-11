interface Props {
  onOpen(): void;
  onHistory(): void;
  /** only a folder that is really bound can keep `merge/` between visits */
  historyEnabled: boolean;
}

/** The Tools card. It is deliberately the same shape as a reader card. */
export function MergeCard({ onOpen, onHistory, historyEnabled }: Props) {
  return (
    <article className="hub-card">
      <header>
        <h2>Merge PDF</h2>
        <span className="lb-chip">.pdf</span>
      </header>
      <p>
        Join several PDFs into one, in the order you choose. Saved into a <code>merge</code> folder
        when a folder is bound.
      </p>
      <div className="hub-card-actions">
        <button type="button" className="hub-card-open lb-primary" onClick={onOpen}>
          Choose files
        </button>
        {historyEnabled && (
          <button
            type="button"
            className="hub-card-history lb-ghost"
            onClick={onHistory}
            title="Merged PDFs kept in this folder"
          >
            History
          </button>
        )}
      </div>
    </article>
  );
}
