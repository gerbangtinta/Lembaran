interface Props {
  onOpen(): void;
}

/** The Tools card for the Scanned-look tool: a clean PDF re-shot as if it came from a scanner. */
export function ScanCard({ onOpen }: Props) {
  return (
    <article className="hub-card">
      <header>
        <h2>Scanned look</h2>
        <span className="lb-chip">.pdf</span>
      </header>
      <p>
        Flatten a PDF into pages that look photographed: tilt, paper warp, washed colour and
        sensor grain — randomized per run, yours to tune. The original file is never changed.
      </p>
      <div className="hub-card-actions">
        <button type="button" className="hub-card-open lb-primary" onClick={onOpen}>
          Choose a PDF
        </button>
      </div>
    </article>
  );
}
