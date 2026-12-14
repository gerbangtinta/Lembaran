import { useEffect, useRef } from 'react';
import type { DocxLineProjection } from '../../../engine';

interface Props {
  lines: DocxLineProjection[];
  pageWidth: number;
  value: string;
  onChange(value: string): void;
  onCommit(value: string): void;
  onCancel(): void;
}

/** The font of the first real text run on the lines being edited. */
function editorFont(lines: DocxLineProjection[]) {
  for (const line of lines) {
    for (const run of line.runs) {
      if (run.tabTwips !== undefined || run.text.length === 0) continue;
      return {
        fontFamily: `"${run.fontFamily}", sans-serif`,
        fontSize: `${run.fontSizePt}pt`,
        color: run.color,
        fontWeight: run.bold ? 700 : 400,
        fontStyle: run.italic ? 'italic' : 'normal',
        lineHeight: `${line.heightPx}px`,
      };
    }
  }
  return {
    fontFamily: '"Calibri", sans-serif',
    fontSize: '11pt',
    color: '#0F172A',
    fontWeight: 400,
    fontStyle: 'normal',
    lineHeight: '18px',
  };
}

/**
 * Inline text editor laid over the paragraph or table cell selected for editing. It commits on
 * blur, Enter or Ctrl+Enter, and cancels on Escape, so editing text is one surface over the locked
 * page layout instead of a second editable copy of the document.
 */
export function DocsTextEditor({ lines, pageWidth, value, onChange, onCommit, onCancel }: Props) {
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const cancelledRef = useRef(false);

  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    area.focus();
    const end = area.value.length;
    area.setSelectionRange(end, end);
  }, []);

  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const line of lines) {
    left = Math.min(left, line.xPx);
    top = Math.min(top, line.yPx);
    right = Math.max(right, line.xPx + line.widthPx);
    bottom = Math.max(bottom, line.yPx + line.heightPx);
  }
  const first = lines[0]!;
  const font = editorFont(lines);
  const width = Math.max(40, Math.min(right - left, pageWidth - first.xPx));
  const height = Math.max(bottom - top + 6, first.heightPx + 6);

  return (
    <textarea
      ref={areaRef}
      className="docs-text-editor"
      aria-label="Edit paragraph text"
      value={value}
      spellCheck={false}
      style={{
        left,
        top: top - 2,
        width,
        height,
        ...font,
      }}
      onChange={(event) => onChange(event.target.value)}
      onBlur={() => {
        // Read the live textarea value: a blur that lands before React re-renders must still commit.
        if (!cancelledRef.current) onCommit(areaRef.current?.value ?? value);
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') {
          event.preventDefault();
          cancelledRef.current = true;
          onCancel();
          return;
        }
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          onCommit(areaRef.current?.value ?? value);
        }
      }}
    />
  );
}
