import { useEffect, useMemo, type RefObject } from 'react';
import { currentPage } from '../../../feature/paginate';
import type { FindHit } from '../../../feature/find';
import {
  buildTargetMap,
  findPageForTarget,
  targetKey,
  type DocxImages,
  type DocsTarget,
  type RulerMetrics,
} from '../../../feature/render';
import type { DocxDocumentLayout, DocxModel } from '../../../engine';
import { DocsPage, type EditState } from './DocsPage';
import { DocsRuler } from './DocsRuler';

export interface DocsViewportProps {
  layout: DocxDocumentLayout;
  model: DocxModel;
  zoom: number;
  editMode: boolean;
  images: DocxImages;
  selection: DocsTarget | null;
  editing: EditState | null;
  ruler: RulerMetrics | null;
  findHits: FindHit[];
  activeHit: number;
  /** the scrolling element the shell's Stage renders */
  viewportRef: RefObject<HTMLDivElement | null>;
  paperRef: RefObject<HTMLDivElement | null>;
  onPage(page: number): void;
  onSelect(target: DocsTarget | null): void;
  onStartEdit(target: DocsTarget): void;
  onCommitEdit(value: string): void;
  onCancelEdit(): void;
  onChangeEdit(value: string): void;
}

/** The document sheets: each page is a DOD-painted canvas with a locked, selectable DOM text layer. */
export function DocsViewport(props: DocsViewportProps) {
  const { viewportRef, layout, model, zoom, editMode, images, selection, editing, findHits, activeHit, onPage } = props;

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const top = viewport.getBoundingClientRect().top;
      const sections = viewport.querySelectorAll<HTMLElement>('section.docs-page');
      const tops = [...sections].map((section) => section.getBoundingClientRect().top - top);
      onPage(currentPage(tops, 0));
    };
    const onScroll = () => {
      if (frame === 0) frame = requestAnimationFrame(measure);
    };
    viewport.addEventListener('scroll', onScroll, { passive: true });
    measure();
    return () => {
      viewport.removeEventListener('scroll', onScroll);
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  }, [onPage, layout.totalPages, viewportRef]);

  // `layout` is a fresh object after every re-pagination, so derived lookups refresh with edits.
  const targetMap = useMemo(() => buildTargetMap(model), [model, layout]);
  const selectionKey = targetKey(selection);
  const editorPage = editing ? findPageForTarget(layout, editing.target) : -1;

  return (
    <div className="docs-viewport">
      <div className="docs-paper" ref={props.paperRef} style={{ zoom }}>
        {props.ruler && <DocsRuler metrics={props.ruler} />}
        {layout.pages.map((page, index) => (
          <DocsPage
            key={index}
            page={page}
            pageIndex={index}
            model={model}
            zoom={zoom}
            editMode={editMode}
            images={images}
            selection={selection}
            selectionKey={selectionKey}
            targetMap={targetMap}
            editing={editing}
            showEditor={editorPage === index}
            findHits={findHits}
            activeHit={activeHit}
            onSelect={props.onSelect}
            onStartEdit={props.onStartEdit}
            onCommitEdit={props.onCommitEdit}
            onCancelEdit={props.onCancelEdit}
            onChangeEdit={props.onChangeEdit}
          />
        ))}
      </div>
    </div>
  );
}
