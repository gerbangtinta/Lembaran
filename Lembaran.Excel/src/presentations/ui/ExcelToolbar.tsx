import { ThemeToggle, Toolbar, ToolbarGroup, ToolbarSpacer, ToolButton, ToolReadout, type FullscreenState } from '@lembaran/ui';
import type { EditApi } from '../../feature/edit';
import { zoomLabel } from '../../feature/view';

export interface ExcelToolbarProps {
  zoom: number;
  busy: boolean;
  findOpen: boolean;
  fullscreen: FullscreenState;
  edit: EditApi;
  onOpen(): void;
  onZoomIn(): void;
  onZoomOut(): void;
  onResetZoom(): void;
  onToggleFind(): void;
}

export function ExcelToolbar(props: ExcelToolbarProps) {
  const { zoom, busy, findOpen, fullscreen, edit } = props;

  return (
    <Toolbar label="Excel controls">
      <ToolbarGroup>
        <ToolButton outline label="New spreadsheet" title="New spreadsheet" onClick={edit.onNew} disabled={busy}>
          New
        </ToolButton>
        <ToolButton outline label="Open a spreadsheet" onClick={props.onOpen} disabled={busy}>
          Open
        </ToolButton>
      </ToolbarGroup>

      <ToolbarGroup>
        <ToolButton label="Undo" title="Undo (Ctrl+Z)" onClick={edit.onUndo} disabled={busy || !edit.canUndo}>
          ↶
        </ToolButton>
        <ToolButton label="Redo" title="Redo (Ctrl+Y)" onClick={edit.onRedo} disabled={busy || !edit.canRedo}>
          ↷
        </ToolButton>
      </ToolbarGroup>

      <ToolbarGroup>
        <ToolButton label="Save workbook" title="Save (Ctrl+S)" onClick={edit.onSave} disabled={busy || edit.saving}>
          {edit.dirty ? 'Save •' : 'Save'}
        </ToolButton>
        <ToolButton outline label="Save a copy" title="Save a copy to another file" onClick={edit.onSaveCopy} disabled={busy || edit.saving}>
          Save copy
        </ToolButton>
      </ToolbarGroup>

      <ToolbarGroup>
        <ToolButton label="Zoom out" title="Zoom out (−)" onClick={props.onZoomOut} disabled={busy}>
          −
        </ToolButton>
        <ToolReadout label={`Zoom ${zoomLabel(zoom)}, reset to 100%`} title="Reset zoom (0)" onClick={props.onResetZoom}>
          {zoomLabel(zoom)}
        </ToolReadout>
        <ToolButton label="Zoom in" title="Zoom in (+)" onClick={props.onZoomIn} disabled={busy}>
          +
        </ToolButton>
      </ToolbarGroup>

      <ToolButton
        outline
        label="Find in workbook"
        title="Find in workbook (Ctrl+F)"
        pressed={findOpen}
        onClick={props.onToggleFind}
        disabled={busy}
      >
        Find
      </ToolButton>

      <ToolbarSpacer />
      <ThemeToggle />
      {fullscreen.supported && (
        <ToolButton
          outline
          label={fullscreen.active ? 'Exit full screen' : 'Full screen'}
          title="Full screen (F)"
          pressed={fullscreen.active}
          onClick={fullscreen.toggle}
        >
          {fullscreen.active ? 'Exit full screen' : 'Full screen'}
        </ToolButton>
      )}
    </Toolbar>
  );
}
