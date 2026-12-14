import { StatusBar, StatusHint, StatusName, StatusSeparator } from '@lembaran/ui';
import { pageLabel } from '../../feature/paginate';
import { zoomLabel } from '../../feature/zoom';

interface Props {
  name: string;
  pages: number;
  page: number;
  zoom: number;
  editMode: boolean;
  dirty: boolean;
  status: string | null;
}

export function DocsStatus({ name, pages, page, zoom, editMode, dirty, status }: Props) {
  return (
    <StatusBar>
      <StatusName title={name}>{name}</StatusName>
      <StatusSeparator />
      <span>{pages === 1 ? '1 page' : `${pages} pages`}</span>
      <StatusSeparator />
      <span>{pageLabel(page, pages)}</span>
      <StatusSeparator />
      <span>{zoomLabel(zoom)}</span>
      {editMode && (
        <>
          <StatusSeparator />
          <span>{dirty ? 'Unsaved changes' : 'Editing'}</span>
        </>
      )}
      {status !== null && (
        <>
          <StatusSeparator />
          <span role="status">{status}</span>
        </>
      )}
      <StatusHint>+ − zoom · ← → pages · 0 fit · F full screen · Ctrl+F find</StatusHint>
    </StatusBar>
  );
}
