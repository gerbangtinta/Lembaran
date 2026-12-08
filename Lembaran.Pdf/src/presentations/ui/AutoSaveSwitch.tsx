interface AutoSaveSwitchProps {
  on: boolean;
  /** the document has no file to write over: the switch cannot be on */
  available: boolean;
  onToggle(): void;
}

/** The title-bar switch: a label and a sliding track, the way an office suite shows AutoSave. */
export function AutoSaveSwitch({ on, available, onToggle }: AutoSaveSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label="AutoSave"
      className={`pdf-autosave${on ? ' is-on' : ''}`}
      disabled={!available}
      title={
        available
          ? on
            ? 'AutoSave is on: edits are written over the file 3 seconds after you stop'
            : 'Turn on AutoSave'
          : 'AutoSave needs a file that can be written over'
      }
      onClick={onToggle}
    >
      <span className="pdf-autosave-label">AutoSave</span>
      <span className="pdf-autosave-track" aria-hidden="true">
        <span className="pdf-autosave-knob" />
      </span>
      <span className="pdf-autosave-state">{on ? 'On' : 'Off'}</span>
    </button>
  );
}
