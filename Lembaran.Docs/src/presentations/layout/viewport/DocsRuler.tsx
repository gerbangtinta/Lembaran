import type { RulerMetrics } from '../../../feature/render';

interface Props {
  metrics: RulerMetrics;
}

/**
 * Word-style horizontal ruler: shaded page margins, the text region, the active paragraph's
 * indent markers (first-line/hanging and left/right indent) and its tab stops. Coordinates are
 * page pixels so it lines up with the sheet under the reader's zoom.
 */
export function DocsRuler({ metrics }: Props) {
  const { pageWidthPx, leftMarginPx, rightMarginPx, leftIndentX, firstLineX, rightIndentX } = metrics;
  return (
    <div
      className="docs-ruler"
      style={{ width: pageWidthPx }}
      role="img"
      aria-label="Paragraph ruler with margins, indents and tab stops"
      title="Ruler: paragraph indents and tab stops"
    >
      <span className="docs-ruler-margin" style={{ left: 0, width: leftMarginPx }} />
      <span className="docs-ruler-margin" style={{ left: pageWidthPx - rightMarginPx, width: rightMarginPx }} />
      <span className="docs-ruler-body" style={{ left: leftMarginPx, width: pageWidthPx - leftMarginPx - rightMarginPx }} />

      {metrics.tabStopsX.map((tab, index) => (
        <span
          key={index}
          className="docs-ruler-tab"
          data-align={tab.align}
          style={{ left: tab.x }}
          title={`${tab.align} tab stop`}
        />
      ))}

      <span className="docs-ruler-marker docs-ruler-right" style={{ left: rightIndentX }} title="Right indent" />
      <span className="docs-ruler-marker docs-ruler-first" style={{ left: firstLineX }} title="First line indent" />
      <span className="docs-ruler-marker docs-ruler-left" style={{ left: leftIndentX }} title="Left indent" />
    </div>
  );
}
