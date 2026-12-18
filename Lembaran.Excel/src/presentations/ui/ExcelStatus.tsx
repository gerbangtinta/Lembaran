import { StatusBar, StatusHint, StatusName, StatusSeparator } from '@lembaran/ui';
import type { EditApi } from '../../feature/edit';
import { zoomLabel } from '../../feature/view';
import type { CellSelection } from '../../feature/workbook';

interface Props {
  name: string;
  sheet: string;
  selection: CellSelection | null;
  zoom: number;
  edit: EditApi;
}

const MAX_TEXT = 48;

function cellText(selection: CellSelection): string {
  const text = selection.text.length > MAX_TEXT ? `${selection.text.slice(0, MAX_TEXT)}…` : selection.text;
  return text.length > 0 ? `${selection.a1}: ${text}` : selection.a1;
}

export function ExcelStatus({ name, sheet, selection, zoom, edit }: Props) {
  return (
    <StatusBar>
      <StatusName title={name}>{name}</StatusName>
      <StatusSeparator />
      <span>{sheet}</span>
      {selection && (
        <>
          <StatusSeparator />
          <span title={selection.text}>{cellText(selection)}</span>
        </>
      )}
      <StatusSeparator />
      <span>{zoomLabel(zoom)}</span>
      {edit.saving ? (
        <span>· Saving…</span>
      ) : edit.status ? (
        <span role="status">· {edit.status}</span>
      ) : edit.dirty ? (
        <span className="xl-dirty" role="status">
          · Unsaved
        </span>
      ) : null}
      <StatusHint>
        type to edit · Enter commits · Ctrl+S save · Ctrl+Z undo · Ctrl+F find
      </StatusHint>
    </StatusBar>
  );
}
