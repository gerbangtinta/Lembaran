/** The draft a cell editor is holding: where it sits and the raw input being typed. */
export interface EditDraft {
  row: number;
  col: number;
  value: string;
}

/** Where a commit sends the selection next. */
export type EditMove = 'down' | 'up' | 'right' | 'left';

/** The edit/save surface the shells render: state from the app, actions back to it. */
export interface EditApi {
  dirty: boolean;
  saving: boolean;
  /** last save result or failure, shown in the status line */
  status: string | null;
  editing: EditDraft | null;
  /** the formula bar's current text */
  formula: string;
  canUndo: boolean;
  canRedo: boolean;
  /** an unsaved-changes prompt is waiting: start a new document or open another file */
  confirmAction: 'new' | 'open' | null;
  onNew(): void;
  onSave(): void;
  onSaveCopy(): void;
  onUndo(): void;
  onRedo(): void;
  onFormulaChange(value: string): void;
  onFormulaCommit(): void;
  onFormulaCancel(): void;
  onBeginEdit(row: number, col: number): void;
  onEditChange(value: string): void;
  onEditCommit(move: EditMove): void;
  onEditCancel(): void;
  onConfirmSave(): void;
  onConfirmDiscard(): void;
  onConfirmCancel(): void;
}
