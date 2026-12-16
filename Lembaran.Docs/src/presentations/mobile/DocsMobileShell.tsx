import { PhoneShell, Stage, StageOverlay } from '@lembaran/ui';
import type { RefObject } from 'react';
import type { DocxEngineSession, TextMeasurer } from '../../engine';
import { zoomLabel } from '../../feature/zoom';
import { WordEditor, type WordEditorHandle, type WordEditorInfo } from '../layout/WordEditor';
import { DocsFindBar } from '../ui/DocsFindBar';
import './docs-mobile.css';

export interface DocsMobileShellProps {
  name: string;
  zoom: number;
  busy: boolean;
  error: string | null;
  info: WordEditorInfo | null;
  findOpen: boolean;
  query: string;
  session: DocxEngineSession | null;
  measurer: TextMeasurer | null;
  rootRef: RefObject<HTMLDivElement | null>;
  scrollRef: RefObject<HTMLDivElement | null>;
  wordRef: RefObject<WordEditorHandle | null>;
  onZoomIn(): void;
  onZoomOut(): void;
  onFit(): void;
  onFind(open: boolean): void;
  onQuery(value: string): void;
  onStep(direction: 1 | -1): void;
  onInfo(info: WordEditorInfo): void;
  onError(message: string): void;
}

/**
 * The phone shell: a read-only Print Layout view of the same continuous editor the desktop draws.
 * Editing stays a desktop capability for now; here the document is for reading, zooming and find.
 */
export function DocsMobileShell(props: DocsMobileShellProps) {
  const pageCount = props.info?.pageCount ?? 0;
  const currentPage = props.info?.currentPage ?? 0;
  const hits = props.info?.findTotal ?? 0;
  const hitIndex = props.info?.findActive ?? 0;

  return (
    <PhoneShell
      rootRef={props.rootRef}
      title={props.name}
      meta={pageCount === 0 ? '' : `${currentPage + 1} / ${pageCount}`}
      actions={
        <>
          <button type="button" className="lb-phone-action" onClick={props.onZoomOut} aria-label="Zoom out">
            −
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
            hits={hits}
            current={hitIndex}
            onQuery={props.onQuery}
            onStep={props.onStep}
            onClose={() => props.onFind(false)}
          />
        )}
        <Stage innerRef={props.scrollRef}>
          {props.session && props.measurer ? (
            <WordEditor
              ref={props.wordRef}
              session={props.session}
              measurer={props.measurer}
              editable={false}
              zoom={props.zoom}
              scrollRef={props.scrollRef}
              onInfo={props.onInfo}
              onError={props.onError}
            />
          ) : (
            <div className="docs-empty-stage" />
          )}
        </Stage>
        {(props.busy || props.error !== null) && (
          <StageOverlay tone={props.error ? 'error' : undefined}>
            {props.error ?? 'Laying out pages…'}
          </StageOverlay>
        )}
      </div>
    </PhoneShell>
  );
}
