import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { EditorCommand, RulerInfo } from './WordEditor';

export interface WordRulerProps {
  ruler: RulerInfo;
  zoom: number;
  formatting: {
    leftIndentTwips: number;
    rightIndentTwips: number;
    firstDeltaTwips: number;
    hangingTwips: number;
  } | null;
  onCommand(command: EditorCommand): void;
}

type DragKind = 'left' | 'first' | 'right' | 'marginLeft' | 'marginRight';

/** Word's drag grid: markers snap to 1/8 inch (180 twips); hold Alt to place freely. */
const SNAP_GRID_TWIPS = 180;

function snapTwips(twips: number, snapOn: boolean): number {
  return snapOn ? Math.round(twips / SNAP_GRID_TWIPS) * SNAP_GRID_TWIPS : Math.round(twips);
}

/** Word-style horizontal ruler: draggable margin boundaries, indents and tab stops. */
export function WordRuler({ ruler, zoom, formatting, onCommand }: WordRulerProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [tabPreview, setTabPreview] = useState<{ from: number; to: number } | null>(null);
  const fmt = formatting;

  const twipsFromPx = (px: number): number => Math.round(px * 15);

  const beginDrag = (event: ReactPointerEvent<HTMLElement>, kind: DragKind) => {
    if (!fmt) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const origLeft = fmt.leftIndentTwips;
    const origRight = fmt.rightIndentTwips;
    const origFirstDelta = fmt.firstDeltaTwips;
    const origMarginLeft = twipsFromPx(ruler.leftMarginPx);
    const origMarginRight = twipsFromPx(ruler.rightMarginPx);
    const z = zoom || 1;
    let last = '';
    const onMove = (move: PointerEvent) => {
      const twips = Math.round(((move.clientX - startX) / z) * 15);
      const snapped = snapTwips(twips, !move.altKey);
      const stamp = `${snapped}${move.altKey ? 'f' : ''}`;
      if (stamp === last) return;
      last = stamp;
      if (kind === 'left') {
        onCommand({ type: 'setRuler', key: 'leftIndentTwips', twips: Math.max(0, snapTwips(origLeft + twips, !move.altKey)) });
      } else if (kind === 'right') {
        onCommand({ type: 'setRuler', key: 'rightIndentTwips', twips: Math.max(0, snapTwips(origRight - twips, !move.altKey)) });
      } else if (kind === 'first') {
        const delta = snapTwips(origFirstDelta + twips, !move.altKey);
        if (delta >= 0) onCommand({ type: 'setRuler', key: 'firstLineTwips', twips: delta });
        else onCommand({ type: 'setRuler', key: 'hangingTwips', twips: -delta });
      } else if (kind === 'marginLeft') {
        onCommand({ type: 'setMargin', side: 'left', twips: Math.max(144, snapTwips(origMarginLeft + twips, !move.altKey)) });
      } else if (kind === 'marginRight') {
        onCommand({ type: 'setMargin', side: 'right', twips: Math.max(144, snapTwips(origMarginRight - twips, !move.altKey)) });
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const beginTabDrag = (event: ReactPointerEvent<HTMLElement>, fromTwips: number) => {
    if (!fmt) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const z = zoom || 1;
    const onMove = (move: PointerEvent) => {
      const delta = Math.round(((move.clientX - startX) / z) * 15);
      setTabPreview({ from: fromTwips, to: Math.max(0, snapTwips(fromTwips + delta, !move.altKey)) });
    };
    const onUp = (up: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const delta = Math.round(((up.clientX - startX) / z) * 15);
      const to = Math.max(0, snapTwips(fromTwips + delta, !up.altKey));
      setTabPreview(null);
      if (to !== fromTwips) onCommand({ type: 'moveTab', fromTwips, toTwips: to });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const addTabAt = (event: React.MouseEvent<HTMLElement>) => {
    if (!fmt || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    const x = (event.clientX - rect.left) / (zoom || 1);
    const positionTwips = Math.round(((x - ruler.leftMarginPx) * 15) / 360) * 360;
    if (positionTwips <= 0) return;
    const pageWidthTwips = Math.round(ruler.pageWidthPx * 15);
    if (positionTwips >= pageWidthTwips - 720) return;
    onCommand({ type: 'addTab', positionTwips });
  };

  const z = zoom || 1;
  const tabs = ruler.tabStopsX.map((tab) =>
    tabPreview && Math.abs(tab.positionTwips - tabPreview.from) < 40
      ? { ...tab, x: ruler.leftMarginPx + tabPreview.to / 15 }
      : tab,
  );

  return (
    <div
      ref={ref}
      className="word-ruler"
      style={{ width: ruler.pageWidthPx * z, height: 22 }}
      role="img"
      aria-label="Paragraph ruler — drag indent and margin markers, click to add a tab stop, double-click a tab stop to remove it; markers snap to 1/8 inch, hold Alt to place freely"
    >
      <span className="word-ruler-margin" style={{ left: 0, width: ruler.leftMarginPx * z }} />
      <span
        className="word-ruler-margin"
        style={{ left: (ruler.pageWidthPx - ruler.rightMarginPx) * z, width: ruler.rightMarginPx * z }}
      />
      <span
        className="word-ruler-ticks"
        style={{
          left: ruler.leftMarginPx * z,
          width: (ruler.pageWidthPx - ruler.leftMarginPx - ruler.rightMarginPx) * z,
          backgroundSize: `${24 * z}px 6px`,
        }}
      />
      <span
        className="word-ruler-content"
        style={{
          left: ruler.leftMarginPx * z,
          width: Math.max(0, (ruler.pageWidthPx - ruler.leftMarginPx - ruler.rightMarginPx) * z),
        }}
        onClick={addTabAt}
        title="Click to add a tab stop"
      />

      {fmt && (
        <>
          <span
            className="word-ruler-margin-handle"
            style={{ left: ruler.leftMarginPx * z }}
            title={`Left margin (${Math.round((ruler.leftMarginPx * 15) / 20)} pt) — drag to change`}
            onPointerDown={(event) => beginDrag(event, 'marginLeft')}
          />
          <span
            className="word-ruler-margin-handle"
            style={{ left: (ruler.pageWidthPx - ruler.rightMarginPx) * z }}
            title={`Right margin (${Math.round((ruler.rightMarginPx * 15) / 20)} pt) — drag to change`}
            onPointerDown={(event) => beginDrag(event, 'marginRight')}
          />
          <span
            className="word-ruler-indent word-ruler-indent-left"
            style={{ left: ruler.leftIndentX * z }}
            title="Left indent — drag to change"
            onPointerDown={(event) => beginDrag(event, 'left')}
          />
          <span
            className="word-ruler-indent word-ruler-indent-first"
            style={{ left: ruler.firstLineX * z }}
            title="First line / hanging indent — drag to change"
            onPointerDown={(event) => beginDrag(event, 'first')}
          />
          <span
            className="word-ruler-indent word-ruler-indent-right"
            style={{ left: ruler.rightIndentX * z }}
            title="Right indent — drag to change"
            onPointerDown={(event) => beginDrag(event, 'right')}
          />
        </>
      )}

      {tabs.map((tab) => (
        <span
          key={`${tab.positionTwips}-${tab.align}`}
          className="word-ruler-tab"
          data-align={tab.align}
          style={{ left: ruler.leftMarginPx * z + (tab.positionTwips / 15) * z }}
          title={`${tab.align} tab stop (${(tab.positionTwips / 1440).toFixed(2)} in) — drag to move, double-click to remove`}
          onPointerDown={(event) => beginTabDrag(event, tab.positionTwips)}
          onDoubleClick={(event) => {
            event.stopPropagation();
            onCommand({ type: 'removeTab', positionTwips: tab.positionTwips });
          }}
        />
      ))}
    </div>
  );
}
