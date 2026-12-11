interface Props {
  onOpen(): void;
}

/** The Tools card for the dedicated Compress tool. The dialog itself is the reader's own. */
export function CompressCard({ onOpen }: Props) {
  return (
    <article className="hub-card">
      <header>
        <h2>Compress PDF</h2>
        <span className="lb-chip">.pdf</span>
      </header>
      <p>
        Shrink photos and pack the structure, with the same options as the reader's Compress dialog.
        The original file is never changed.
      </p>
      <div className="hub-card-actions">
        <button type="button" className="hub-card-open lb-primary" onClick={onOpen}>
          Choose a PDF
        </button>
      </div>
    </article>
  );
}
