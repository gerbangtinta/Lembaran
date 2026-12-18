import { PhoneShell, StageOverlay } from '@lembaran/ui';
import { FormulaBar } from '../component/FormulaBar';
import { GridCanvas } from '../layout/viewport/GridCanvas';
import type { WorkbookShellProps } from '../layout/WorkbookShell';
import { FindBar } from '../ui/FindBar';
import { SavePrompt } from '../ui/SavePrompt';

/** Phone: one grid, the formula bar as the only editor, sheet stepping and save in the bottom bar. */
export function ExcelMobileShell(props: WorkbookShellProps) {
  const sheetName = props.workbook
    ? (props.workbook.sheets[props.workbook.info.activeSheet]?.name ?? 'Sheet')
    : undefined;
  const edit = props.edit;
  const selection = props.selection;

  return (
    <PhoneShell
      rootRef={props.rootRef}
      title={props.name}
      meta={sheetName}
      bar={
        <>
          <button
            type="button"
            className="lb-phone-action"
            onClick={() => props.onStepSheet(-1)}
            disabled={!props.workbook}
            aria-label="Previous sheet"
          >
            ‹
          </button>
          <button
            type="button"
            className="lb-phone-action"
            onClick={props.onToggleFind}
            disabled={!props.workbook}
            aria-pressed={props.find.open}
            aria-label="Find in workbook"
          >
            Find
          </button>
          <button
            type="button"
            className="lb-phone-action"
            onClick={edit.onNew}
            disabled={props.busy}
            aria-label="New spreadsheet"
          >
            New
          </button>
          <button
            type="button"
            className="lb-phone-action"
            onClick={props.onOpen}
            aria-label="Open a spreadsheet"
          >
            Open
          </button>
          <button
            type="button"
            className="lb-phone-action"
            onClick={edit.onSave}
            disabled={props.busy || edit.saving}
            aria-label="Save workbook"
          >
            {edit.dirty ? 'Save •' : 'Save'}
          </button>
          <button
            type="button"
            className="lb-phone-action"
            onClick={() => props.onStepSheet(1)}
            disabled={!props.workbook}
            aria-label="Next sheet"
          >
            ›
          </button>
        </>
      }
    >
      <div className="xl-book">
        <FormulaBar
          address={selection?.a1 ?? ''}
          value={edit.formula}
          locked={edit.editing !== null}
          disabled={!props.workbook}
          onChange={edit.onFormulaChange}
          onCommit={edit.onFormulaCommit}
          onCancel={edit.onFormulaCancel}
        />
        {props.find.open && (
          <FindBar
            query={props.find.query}
            found={props.find.found}
            index={props.find.index}
            onQuery={props.onQuery}
            onStep={props.onFindStep}
            onClose={props.onCloseFind}
          />
        )}
        {props.workbook ? (
          <GridCanvas
            workbook={props.workbook}
            zoom={props.zoom}
            scroll={props.scroll}
            selection={selection}
            edit={edit}
            onScroll={props.onScroll}
            onSelect={props.onSelect}
            onViewport={props.onViewport}
            onPaintError={props.onPaintError}
          />
        ) : (
          <p className="xl-waiting">Opening the workbook…</p>
        )}
      </div>
      {edit.confirmAction && (
        <SavePrompt
          action={edit.confirmAction}
          saving={edit.saving}
          onSave={edit.onConfirmSave}
          onDiscard={edit.onConfirmDiscard}
          onCancel={edit.onConfirmCancel}
        />
      )}
      {(props.busy || props.error !== null) && (
        <StageOverlay tone={props.error ? 'error' : undefined}>
          {props.error ?? 'Reading the workbook…'}
        </StageOverlay>
      )}
    </PhoneShell>
  );
}
