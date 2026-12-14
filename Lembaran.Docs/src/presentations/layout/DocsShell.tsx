import { ReaderShell, Stage, StageOverlay, type FullscreenState } from '@lembaran/ui';
import type { RefObject } from 'react';
import type { DocxDocumentLayout, DocxModel, DocxOutlineItem } from '../../engine';
import type { FindHit } from '../../feature/find';
import type { DocxImages, DocsTarget, FontSnapshot, RulerMetrics } from '../../feature/render';
import { DocsRibbon, type DocsRibbonProps } from '../component/DocsRibbon';
import { DocsOutline } from '../component/DocsOutline';
import { DocsFindBar } from '../ui/DocsFindBar';
import { DocsStatus } from '../ui/DocsStatus';
import { DocsToolbar } from '../ui/DocsToolbar';
import type { EditState } from './viewport/DocsPage';
import { DocsViewport } from './viewport/DocsViewport';

export interface DocsShellProps {
  name: string;
  zoom: number;
  page: number;
  pages: number;
  busy: boolean;
  error: string | null;
  findOpen: boolean;
  query: string;
  hits: number;
  hitIndex: number;
  fullscreen: FullscreenState;
  editMode: boolean;
  dirty: boolean;
  saving: boolean;
  status: string | null;
  conflict: boolean;
  outlineOpen: boolean;
  outline: DocxOutlineItem[];
  activeBlockId: string | null;
  layout: DocxDocumentLayout | null;
  model: DocxModel | null;
  images: DocxImages;
  selection: DocsTarget | null;
  editing: EditState | null;
  ruler: RulerMetrics | null;
  findHits: FindHit[];
  activeHit: number;
  snapshot: FontSnapshot | null;
  ribbon: DocsRibbonProps;
  rootRef: RefObject<HTMLDivElement | null>;
  paperRef: RefObject<HTMLDivElement | null>;
  viewportRef: RefObject<HTMLDivElement | null>;
  onOpen(): void;
  onZoomIn(): void;
  onZoomOut(): void;
  onFit(): void;
  onPage(delta: 1 | -1): void;
  onFind(open: boolean): void;
  onToggleEdit(): void;
  onSave(): void;
  onSaveCopy(): void;
  onReplaceDrive(): void;
  onDismissConflict(): void;
  onToggleOutline(): void;
  onOutlineGo(blockId: string): void;
  onOutlineClose(): void;
  onQuery(value: string): void;
  onStep(direction: 1 | -1): void;
  onScrollPage(page: number): void;
  onSelect(target: DocsTarget | null): void;
  onStartEdit(target: DocsTarget): void;
  onCommitEdit(value: string): void;
  onCancelEdit(): void;
  onChangeEdit(value: string): void;
}

export function DocsShell(props: DocsShellProps) {
  const ribbon: DocsRibbonProps = { ...props.ribbon, snapshot: props.snapshot };
  return (
    <ReaderShell
      rootRef={props.rootRef}
      toolbar={
        <DocsToolbar
          zoom={props.zoom}
          page={props.page}
          pages={props.pages}
          busy={props.busy}
          fullscreen={props.fullscreen}
          findOpen={props.findOpen}
          editMode={props.editMode}
          dirty={props.dirty}
          saving={props.saving}
          outlineOpen={props.outlineOpen}
          onOpen={props.onOpen}
          onZoomIn={props.onZoomIn}
          onZoomOut={props.onZoomOut}
          onFit={props.onFit}
          onPage={props.onPage}
          onFind={props.onFind}
          onToggleEdit={props.onToggleEdit}
          onSave={props.onSave}
          onSaveCopy={props.onSaveCopy}
          onToggleOutline={props.onToggleOutline}
        />
      }
      banner={
        <>
          {props.editMode && !props.busy && <DocsRibbon {...ribbon} />}
          {props.conflict && (
            <div className="docs-conflict" role="alert">
              <span>The copy in OneDrive changed since you opened it.</span>
              <button type="button" className="docs-rbtn docs-rbtn-primary" onClick={props.onReplaceDrive}>
                Replace the drive copy
              </button>
              <button type="button" className="docs-rbtn" onClick={props.onSaveCopy}>
                Save a copy instead
              </button>
              <button type="button" className="docs-rbtn" onClick={props.onDismissConflict}>
                Dismiss
              </button>
            </div>
          )}
          {props.findOpen && (
            <DocsFindBar
              query={props.query}
              hits={props.hits}
              current={props.hitIndex}
              onQuery={props.onQuery}
              onStep={props.onStep}
              onClose={() => props.onFind(false)}
            />
          )}
        </>
      }
      panel={
        props.outlineOpen ? (
          <DocsOutline
            items={props.outline}
            activeBlockId={props.activeBlockId}
            onGo={props.onOutlineGo}
            onClose={props.onOutlineClose}
          />
        ) : undefined
      }
      footer={
        <DocsStatus
          name={props.name}
          pages={props.pages}
          page={props.page}
          zoom={props.zoom}
          editMode={props.editMode}
          dirty={props.dirty}
          status={props.status}
        />
      }
    >
      <Stage innerRef={props.viewportRef}>
        {props.layout && props.model ? (
          <DocsViewport
            layout={props.layout}
            model={props.model}
            zoom={props.zoom}
            editMode={props.editMode}
            images={props.images}
            selection={props.selection}
            editing={props.editing}
            ruler={props.ruler}
            findHits={props.findHits}
            activeHit={props.activeHit}
            viewportRef={props.viewportRef}
            paperRef={props.paperRef}
            onPage={props.onScrollPage}
            onSelect={props.onSelect}
            onStartEdit={props.onStartEdit}
            onCommitEdit={props.onCommitEdit}
            onCancelEdit={props.onCancelEdit}
            onChangeEdit={props.onChangeEdit}
          />
        ) : (
          <div className="docs-empty-stage" />
        )}
      </Stage>
      {(props.busy || props.error !== null) && (
        <StageOverlay tone={props.error ? 'error' : undefined}>
          {props.error ?? 'Laying out pagesâ€¦'}
        </StageOverlay>
      )}
    </ReaderShell>
  );
}
