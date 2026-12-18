interface Props {
  action: 'new' | 'open';
  saving: boolean;
  onSave(): void;
  onDiscard(): void;
  onCancel(): void;
}

/** The unsaved-changes gate: a new document or another file never silently drops edits. */
export function SavePrompt({ action, saving, onSave, onDiscard, onCancel }: Props) {
  return (
    <div className="xl-prompt-scrim" role="alertdialog" aria-modal="true" aria-label="Unsaved changes">
      <div className="xl-prompt">
        <h2>Unsaved changes</h2>
        <p>
          {action === 'new'
            ? 'Save this workbook before starting a new one?'
            : 'Save this workbook before opening another file?'}
        </p>
        <div className="xl-prompt-actions">
          <button type="button" className="lb-primary" onClick={onSave} disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </button>
          <button type="button" className="lb-ghost" onClick={onDiscard} disabled={saving}>
            Don&apos;t save
          </button>
          <button type="button" className="lb-ghost" onClick={onCancel} disabled={saving}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
