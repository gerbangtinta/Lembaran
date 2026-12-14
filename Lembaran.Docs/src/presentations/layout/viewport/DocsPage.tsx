import { useMemo, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import type { DocxLineProjection, DocxModel, DocxPageBox, DocxRunSlice } from '../../../engine';
import { findLineKey, type FindHit, type LineMark } from '../../../feature/find';
import {
  cellBlockId,
  editableBlockId,
  hitTargetOnPage,
  rectForElement,
  targetKey,
  type DocsTarget,
  type DocxImages,
} from '../../../feature/render';
import { DocsPageCanvas } from './DocsPageCanvas';
import { DocsTextEditor } from './DocsTextEditor';

export interface EditState {
  target: DocsTarget;
  value: string;
}

export interface DocsPageProps {
  page: DocxPageBox;
  pageIndex: number;
  model: DocxModel;
  zoom: number;
  editMode: boolean;
  images: DocxImages;
  selection: DocsTarget | null;
  selectionKey: string;
  targetMap: Map<string, DocsTarget>;
  editing: EditState | null;
  showEditor: boolean;
  findHits: FindHit[];
  activeHit: number;
  onSelect(target: DocsTarget | null): void;
  onStartEdit(target: DocsTarget): void;
  onCommitEdit(value: string): void;
  onCancelEdit(): void;
  onChangeEdit(value: string): void;
}

const HIGHLIGHT_COLORS: Record<string, string> = {
  yellow: '#FFF59D',
  green: '#B9F6CA',
  cyan: '#B2EBF2',
  magenta: '#F8BBD0',
  blue: '#BBDEFB',
  red: '#FFCDD2',
  darkBlue: '#9FA8DA',
  darkCyan: '#80CBC4',
  darkGreen: '#A5D6A7',
  darkMagenta: '#CE93D8',
  darkRed: '#EF9A9A',
  darkYellow: '#E6EE9C',
  darkGray: '#B0BEC5',
  lightGray: '#E0E0E0',
  black: '#424242',
  white: '#FFFFFF',
};

function runStyle(run: DocxRunSlice): CSSProperties {
  const decoration = [run.underline ? 'underline' : '', run.strike ? 'line-through' : ''].filter(Boolean).join(' ');
  return {
    fontFamily: `"${run.fontFamily}", sans-serif`,
    fontSize: `${run.fontSizePt}pt`,
    color: run.color,
    fontWeight: run.bold ? 700 : 400,
    fontStyle: run.italic ? 'italic' : 'normal',
    ...(decoration ? { textDecoration: decoration } : {}),
    ...(run.highlight && HIGHLIGHT_COLORS[run.highlight] ? { backgroundColor: HIGHLIGHT_COLORS[run.highlight] } : {}),
    ...(run.shading ? { backgroundColor: run.shading } : {}),
    ...(run.superscript ? { verticalAlign: 'super', fontSize: '0.72em' } : {}),
    ...(run.subscript ? { verticalAlign: 'sub', fontSize: '0.72em' } : {}),
  };
}

function lineAlignStyle(line: DocxLineProjection): CSSProperties {
  if (line.align === 'justify') {
    return line.lastInBlock
      ? { textAlign: 'left' }
      : { textAlign: 'justify', textAlignLast: 'justify' };
  }
  if (line.align === 'center' || line.align === 'right') return { textAlign: line.align };
  return { textAlign: 'left' };
}

/** Render a line's runs, splitting text at find-hit offsets and wrapping each piece in `<mark>`. */
function renderLineRuns(line: DocxLineProjection, marks: LineMark[], activeHit: number): ReactNode[] {
  const nodes: ReactNode[] = [];
  let offset = 0;

  const pushText = (text: string, style: CSSProperties, runStart: number) => {
    let cursor = 0;
    while (cursor < text.length) {
      const absolute = runStart + cursor;
      const hit = marks.find((mark) => absolute >= mark.start && absolute < mark.end);
      if (hit) {
        const end = Math.min(text.length, hit.end - runStart);
        nodes.push(
          <mark
            key={`h${nodes.length}`}
            data-hit={hit.hitIndex}
            className={`docs-hit${hit.hitIndex === activeHit ? ' docs-hit-active' : ''}`}
            style={style}
          >
            {text.slice(cursor, end)}
          </mark>,
        );
        cursor = end;
        continue;
      }
      let nextStart = Infinity;
      for (const mark of marks) if (mark.start > absolute) nextStart = Math.min(nextStart, mark.start);
      const end = Math.min(text.length, nextStart === Infinity ? text.length : nextStart - runStart);
      nodes.push(
        <span key={`s${nodes.length}`} style={style}>
          {text.slice(cursor, end)}
        </span>,
      );
      cursor = end;
    }
  };

  line.runs.forEach((run, runIndex) => {
    if (run.tabTwips !== undefined) {
      nodes.push(
        <span key={`t${runIndex}`} className="docs-tab" style={{ width: `${(run.tabTwips / 1440) * 96}px` }} />,
      );
      return;
    }
    pushText(run.text, runStyle(run), offset);
    offset += run.text.length;
  });
  return nodes;
}

/** One paper sheet: painted graphics underneath, locked DOM text lines on top, selection overlays. */
export function DocsPage(props: DocsPageProps) {
  const { page, pageIndex, model, zoom, editMode, images, selection, selectionKey, targetMap, editing, showEditor, findHits, activeHit } = props;

  const marksByLine = useMemo(() => {
    const map = new Map<string, LineMark[]>();
    findHits.forEach((hit, hitIndex) => {
      if (hit.pageIndex !== pageIndex) return;
      const list = map.get(hit.lineKey) ?? [];
      list.push({ hitIndex, start: hit.start, end: hit.end });
      map.set(hit.lineKey, list);
    });
    return map;
  }, [findHits, pageIndex]);

  const cellRect =
    selection?.kind === 'tableCell' ? rectForElement(page, cellBlockId(selection.tableId, selection.row, selection.col)) : null;
  const imageRect = selection?.kind === 'image' ? rectForElement(page, selection.blockId) : null;

  const editBlockId = showEditor && editing ? editableBlockId(editing.target) : null;
  const editLines = editBlockId ? page.lines.filter((line) => line.blockId === editBlockId) : [];

  const handlePageClick = (event: MouseEvent<HTMLElement>) => {
    if (!editMode) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const scale = rect.width / page.widthPx;
    const x = (event.clientX - rect.left) / scale;
    const y = (event.clientY - rect.top) / scale;
    props.onSelect(hitTargetOnPage(model, page, x, y));
  };

  return (
    <section
      className={`docs-page${editMode ? ' is-editing' : ''}`}
      data-page={pageIndex}
      style={{ width: page.widthPx, height: page.heightPx }}
      onClick={handlePageClick}
    >
      <DocsPageCanvas page={page} zoom={zoom} images={images} />

      <div className="docs-text-layer">
        {page.lines.map((line, index) => {
          const target = targetMap.get(line.blockId) ?? null;
          const selected = target !== null && selectionKey !== '' && targetKey(target) === selectionKey;
          const clickable = editMode && target !== null;
          const marks = marksByLine.get(findLineKey(line)) ?? [];
          return (
            <div
              key={`${line.blockId}-${line.lineIndex}-${index}`}
              className={`docs-line${selected ? ' is-selected' : ''}${line.align === 'center' ? ' is-center' : ''}`}
              data-block={line.blockId}
              data-line={line.lineIndex}
              style={{
                left: line.xPx,
                top: line.yPx,
                width: line.widthPx,
                height: line.heightPx,
                lineHeight: `${line.heightPx}px`,
                ...lineAlignStyle(line),
                ...(clickable ? { cursor: 'text' } : {}),
              }}
              onClick={
                clickable
                  ? (event) => {
                      event.stopPropagation();
                      props.onSelect(target);
                    }
                  : undefined
              }
              onDoubleClick={
                clickable
                  ? (event) => {
                      event.stopPropagation();
                      props.onSelect(target);
                      props.onStartEdit(target);
                    }
                  : undefined
              }
            >
              {renderLineRuns(line, marks, activeHit)}
            </div>
          );
        })}
      </div>

      {cellRect && (
        <div
          className="docs-select-box"
          aria-hidden="true"
          style={{ left: cellRect.x, top: cellRect.y, width: cellRect.w, height: cellRect.h }}
        />
      )}
      {imageRect && (
        <div
          className="docs-select-box docs-select-image"
          aria-hidden="true"
          style={{
            left: imageRect.x,
            top: imageRect.y,
            width: imageRect.w,
            height: imageRect.h,
            ...(imageRect.rotationRad ? { transform: `rotate(${imageRect.rotationRad}rad)` } : {}),
          }}
        />
      )}

      {editing && editBlockId && editLines.length > 0 && (
        <DocsTextEditor
          lines={editLines}
          pageWidth={page.widthPx}
          value={editing.value}
          onChange={props.onChangeEdit}
          onCommit={props.onCommitEdit}
          onCancel={props.onCancelEdit}
        />
      )}
    </section>
  );
}
