interface Props {
  address: string;
  value: string;
  /** the in-cell editor owns the cell; the bar is a read-out until it closes */
  locked: boolean;
  disabled: boolean;
  onChange(value: string): void;
  onCommit(): void;
  onCancel(): void;
}

/** The address, the fx mark, and the raw input of the selected cell. */
export function FormulaBar({ address, value, locked, disabled, onChange, onCommit, onCancel }: Props) {
  return (
    <div className="xl-formula">
      <span className="xl-formula-address" title="Selected cell">
        {address}
      </span>
      <span className="xl-formula-fx" aria-hidden="true">
        fx
      </span>
      <input
        className="xl-formula-input"
        value={value}
        disabled={disabled || locked}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            onCommit();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            onCancel();
          }
        }}
        spellCheck={false}
        autoComplete="off"
        aria-label="Formula bar"
        placeholder={disabled ? '' : 'Value or formula'}
      />
    </div>
  );
}
