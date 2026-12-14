import { PhoneShell, Stage, StageOverlay } from '@lembaran/ui';
import type { RefObject } from 'react';
import type { DocxDocumentLayout, DocxModel } from '../../engine';
import type { FindHit } from '../../feature/find';
import { pageLabel } from '../../feature/paginate';
import type { DocxImages } from '../../feature/render';
import { zoomLabel } from '../../feature/zoom';
import { DocsFindBar } from '../ui/DocsFindBar';
import { DocsViewport } from '../layout/viewport/DocsViewport';
import './docs-mobile.css';

export interface DocsMobileShellProps {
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
  findHits: FindHit[];
  activeHit: number;
  layout: DocxDocumentLayout | null;
  model: DocxModel | null;
  images: DocxImages;
  rootRef: RefObject<HTMLDivElement | null>;
  paperRef: RefObject<HTMLDivElement | null>;
  viewportRef: RefObject<HTMLDivElement | null>;
  onZoomIn(): void;
  onZoomOut(): void;
  onFit(): void;
  onFind(open: boolean): void;
  onQuery(value: string): void;
  onStep(direction: 1 | -1): void;
  onScrollPage(page: number): void;
}

/** The phone reader shell: its own file and stylesheet, reading pages with zoom, navigation and find. */
export function DocsMobileShell(props: DocsMobileShellProps) {
  const noop = () => undefined;
  return (
    <PhoneShell
      rootRef={props.rootRef}
      title={props.name}
      meta={pageLabel(props.page, props.pages)}
      bar={
        <>
          <button type="button" className="lb-phone-action" onClick={props.onZoomOut} aria-label="Zoom out">
            âˆ’
          </button>
          <button
            type="button"
            className="lb-phone-action"
            onClick={props.onFit}
            aria-label={`Zoom ${zoomLabel(props.zoom)}, fit width`}
          >
            {zoomLabel(props.zoom)}
          </button>
          <button type="button" className="lb-phone-action" onClick={props.onZoomIn} aria-label="Zoom in">
            +
          </button>
          <button
            type="button"
            className="lb-phone-action"
            onClick={() => props.onFind(!props.findOpen)}
            aria-label="Find in document"
            aria-pressed={props.findOpen}
          >
            Find
          </button>
        </>
      }
    >
      <div className="docs-mobile-shell">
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
        <Stage innerRef={props.viewportRef}>
          {props.layout && props.model ? (
            <DocsViewport
              layout={props.layout}
              model={props.model}
              zoom={props.zoom}
              editMode={false}
              images={props.images}
              selection={null}
              editing={null}
              ruler={null}
              findHits={props.findHits}
              activeHit={props.activeHit}
              viewportRef={props.viewportRef}
              paperRef={props.paperRef}
              onPage={props.onScrollPage}
              onSelect={noop}
              onStartEdit={noop}
              onCommitEdit={noop}
              onCancelEdit={noop}
              onChangeEdit={noop}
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
      </div>
    </PhoneShell>
  );
}
