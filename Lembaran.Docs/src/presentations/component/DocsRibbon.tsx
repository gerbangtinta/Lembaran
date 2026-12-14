import { useRef, useState } from 'react';
import type { DocxImageBlock, DocxParagraphStyle, DocxRunStyle } from '../../engine';
import {
  DOCX_FONT_FAMILIES,
  DOCX_FONT_SIZES,
  DOCX_HIGHLIGHTS,
  type StylePreset,
} from '../../feature/edit';
import type { FontSnapshot } from '../../feature/render';

export interface SelectedTableInfo {
  tableId: string;
  row: number;
  col: number;
  rowIsHeader: boolean;
  cellFill?: string;
}

export interface SelectedImageInfo {
  blockId: string;
  placement: 'inline' | 'anchor';
  widthIn: number;
  heightIn: number;
  xIn: number;
  yIn: number;
  rotationDeg: number;
  crop: { left: number; top: number; right: number; bottom: number };
}

export interface DocsRibbonProps {
  snapshot: FontSnapshot | null;
  selectedTable: SelectedTableInfo | null;
  selectedImage: SelectedImageInfo | null;
  onRunStyle(patch: Partial<DocxRunStyle>): void;
  onParagraphStyle(patch: Partial<DocxParagraphStyle>): void;
  onStylePreset(preset: StylePreset): void;
  onLineSpacing(line: number): void;
  onSpaceAfter(pt: number | undefined): void;
  onIndent(deltaTwips: number): void;
  onInsertTable(rows: number, cols: number): void;
  onInsertImage(file: File): void;
  onTableRow(where: 'above' | 'below'): void;
  onTableDeleteRow(): void;
  onTableCol(where: 'left' | 'right'): void;
  onTableDeleteCol(): void;
  onToggleHeader(): void;
  onMergeRight(): void;
  onCellFill(color: string): void;
  onImagePatch(patch: Partial<Omit<DocxImageBlock, 'kind' | 'id'>>): void;
  onDeleteImage(): void;
}

function styleSelectValue(snapshot: FontSnapshot | null): string {
  if (!snapshot) return 'normal';
  if (snapshot.heading) return `heading${Math.min(3, snapshot.heading)}`;
  if (snapshot.styleId === 'Title') return 'title';
  if (snapshot.styleId === 'Subtitle') return 'subtitle';
  return 'normal';
}

function toNumber(value: string, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** Word-like formatting ribbon shown under the toolbar while edit mode is on. */
export function DocsRibbon(props: DocsRibbonProps) {
  const { snapshot, selectedTable, selectedImage } = props;
  const disabled = snapshot === null;
  const [gridOpen, setGridOpen] = useState(false);
  const [gridSize, setGridSize] = useState({ rows: 2, cols: 3 });
  const imageInputRef = useRef<HTMLInputElement>(null);

  const align = snapshot?.align ?? 'left';
  const lineSpacing = snapshot?.lineSpacing ?? 1.08;

  return (
    <div className="docs-ribbon" role="toolbar" aria-label="Word formatting">
      <div className="docs-rgroup">
        <span className="docs-rgroup-label">Style</span>
        <select
          className="docs-input"
          aria-label="Paragraph style"
          value={styleSelectValue(snapshot)}
          disabled={disabled}
          onChange={(event) => props.onStylePreset(event.target.value as StylePreset)}
        >
          <option value="normal">Normal</option>
          <option value="title">Title</option>
          <option value="subtitle">Subtitle</option>
          <option value="heading1">Heading 1</option>
          <option value="heading2">Heading 2</option>
          <option value="heading3">Heading 3</option>
        </select>
      </div>

      <div className="docs-rgroup">
        <span className="docs-rgroup-label">Font</span>
        <select
          className="docs-input"
          aria-label="Font family"
          value={snapshot?.fontFamily ?? 'Calibri'}
          disabled={disabled}
          onChange={(event) => props.onRunStyle({ fontFamily: event.target.value })}
        >
          {DOCX_FONT_FAMILIES.map((family) => (
            <option key={family} value={family}>
              {family}
            </option>
          ))}
          {snapshot && !(DOCX_FONT_FAMILIES as readonly string[]).includes(snapshot.fontFamily) && (
            <option value={snapshot.fontFamily}>{snapshot.fontFamily}</option>
          )}
        </select>
        <select
          className="docs-input docs-input-num"
          aria-label="Font size"
          value={String(snapshot?.fontSizePt ?? 11)}
          disabled={disabled}
          onChange={(event) => props.onRunStyle({ fontSizePt: Number(event.target.value) })}
        >
          {DOCX_FONT_SIZES.map((size) => (
            <option key={size} value={String(size)}>
              {size}
            </option>
          ))}
          {snapshot && !(DOCX_FONT_SIZES as readonly number[]).includes(snapshot.fontSizePt) && (
            <option value={String(snapshot.fontSizePt)}>{snapshot.fontSizePt}</option>
          )}
        </select>
        <button
          type="button"
          className="docs-rbtn docs-rbtn-strong"
          aria-label="Bold"
          aria-pressed={Boolean(snapshot?.bold)}
          title="Bold"
          disabled={disabled}
          onClick={() => props.onRunStyle({ bold: !snapshot?.bold })}
        >
          B
        </button>
        <button
          type="button"
          className="docs-rbtn docs-rbtn-italic"
          aria-label="Italic"
          aria-pressed={Boolean(snapshot?.italic)}
          title="Italic"
          disabled={disabled}
          onClick={() => props.onRunStyle({ italic: !snapshot?.italic })}
        >
          I
        </button>
        <button
          type="button"
          className="docs-rbtn docs-rbtn-underline"
          aria-label="Underline"
          aria-pressed={Boolean(snapshot?.underline)}
          title="Underline"
          disabled={disabled}
          onClick={() => props.onRunStyle({ underline: !snapshot?.underline })}
        >
          U
        </button>
        <input
          type="color"
          className="docs-color"
          aria-label="Text colour"
          title="Text colour"
          value={/^#[0-9a-f]{6}$/i.test(snapshot?.color ?? '') ? snapshot!.color : '#0f172a'}
          disabled={disabled}
          onChange={(event) => props.onRunStyle({ color: event.target.value.toUpperCase() })}
        />
        <select
          className="docs-input"
          aria-label="Highlight colour"
          value={snapshot?.highlight ?? ''}
          disabled={disabled}
          onChange={(event) => props.onRunStyle({ highlight: event.target.value || undefined })}
        >
          {DOCX_HIGHLIGHTS.map((entry) => (
            <option key={entry.value} value={entry.value}>
              {entry.label}
            </option>
          ))}
        </select>
      </div>

      <div className="docs-rgroup">
        <span className="docs-rgroup-label">Paragraph</span>
        {(['left', 'center', 'right', 'justify'] as const).map((value) => (
          <button
            key={value}
            type="button"
            className="docs-rbtn"
            aria-label={`Align ${value}`}
            aria-pressed={align === value}
            title={`Align ${value}`}
            disabled={disabled}
            onClick={() => props.onParagraphStyle({ align: value })}
          >
            {value === 'justify' ? 'Justify' : value[0]!.toUpperCase() + value.slice(1)}
          </button>
        ))}
        <label className="docs-rfield">
          <span>Line</span>
          <select
            className="docs-input docs-input-num"
            aria-label="Line spacing"
            value={String(lineSpacing)}
            disabled={disabled}
            onChange={(event) => props.onLineSpacing(Number(event.target.value))}
          >
            {[1, 1.08, 1.15, 1.5, 2].map((value) => (
              <option key={value} value={String(value)}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <label className="docs-rfield">
          <span>After</span>
          <input
            type="number"
            className="docs-input docs-input-num"
            aria-label="Space after in points"
            min={0}
            max={72}
            step={1}
            value={snapshot?.afterPt ?? ''}
            placeholder="8"
            disabled={disabled}
            onChange={(event) =>
              props.onSpaceAfter(event.target.value === '' ? undefined : Math.max(0, toNumber(event.target.value, 0)))
            }
          />
        </label>
        <button
          type="button"
          className="docs-rbtn"
          aria-label="Decrease indent"
          title="Decrease indent"
          disabled={disabled}
          onClick={() => props.onIndent(-360)}
        >
          Indent −
        </button>
        <button
          type="button"
          className="docs-rbtn"
          aria-label="Increase indent"
          title="Increase indent"
          disabled={disabled}
          onClick={() => props.onIndent(360)}
        >
          Indent +
        </button>
      </div>

      <div className="docs-rgroup docs-rgroup-insert">
        <span className="docs-rgroup-label">Insert</span>
        <div className="docs-table-picker">
          <button
            type="button"
            className="docs-rbtn"
            aria-label="Insert table"
            aria-expanded={gridOpen}
            onClick={() => setGridOpen((open) => !open)}
          >
            Table
          </button>
          {gridOpen && (
            <div
              className="docs-table-grid"
              role="group"
              aria-label="Choose table size"
              onMouseLeave={() => setGridSize({ rows: 2, cols: 3 })}
            >
              <div className="docs-table-grid-head">{`${gridSize.rows} × ${gridSize.cols}`}</div>
              {Array.from({ length: 6 }, (_, r) => (
                <div className="docs-table-grid-row" key={r}>
                  {Array.from({ length: 6 }, (_, c) => (
                    <button
                      key={c}
                      type="button"
                      className={`docs-table-cellbtn${r < gridSize.rows && c < gridSize.cols ? ' is-on' : ''}`}
                      aria-label={`Insert ${r + 1} by ${c + 1} table`}
                      onMouseEnter={() => setGridSize({ rows: r + 1, cols: c + 1 })}
                      onFocus={() => setGridSize({ rows: r + 1, cols: c + 1 })}
                      onClick={() => {
                        setGridOpen(false);
                        props.onInsertTable(r + 1, c + 1);
                      }}
                    />
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
        <button
          type="button"
          className="docs-rbtn"
          aria-label="Insert image"
          onClick={() => imageInputRef.current?.click()}
        >
          Image
        </button>
        <input
          ref={imageInputRef}
          type="file"
          className="docs-hidden-input"
          accept="image/png,image/jpeg,image/gif,image/webp"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) props.onInsertImage(file);
          }}
        />
        <span className="docs-rhint">Double-click text to edit</span>
      </div>

      {selectedTable && (
        <div className="docs-rgroup docs-rgroup-table">
          <span className="docs-rgroup-label">Table</span>
          <button type="button" className="docs-rbtn" onClick={() => props.onTableRow('above')}>
            Row above
          </button>
          <button type="button" className="docs-rbtn" onClick={() => props.onTableRow('below')}>
            Row below
          </button>
          <button type="button" className="docs-rbtn" onClick={props.onTableDeleteRow}>
            Delete row
          </button>
          <button type="button" className="docs-rbtn" onClick={() => props.onTableCol('left')}>
            Col left
          </button>
          <button type="button" className="docs-rbtn" onClick={() => props.onTableCol('right')}>
            Col right
          </button>
          <button type="button" className="docs-rbtn" onClick={props.onTableDeleteCol}>
            Delete col
          </button>
          <button
            type="button"
            className="docs-rbtn"
            aria-pressed={selectedTable.rowIsHeader}
            title="Repeat this row at the top of every page the table spans"
            onClick={props.onToggleHeader}
          >
            Header row
          </button>
          <button type="button" className="docs-rbtn" onClick={props.onMergeRight}>
            Merge →
          </button>
          <label className="docs-rfield">
            <span>Fill</span>
            <input
              type="color"
              className="docs-color"
              aria-label="Cell shading"
              value={/^#[0-9a-f]{6}$/i.test(selectedTable.cellFill ?? '') ? selectedTable.cellFill! : '#ffffff'}
              onChange={(event) => props.onCellFill(event.target.value.toUpperCase())}
            />
          </label>
          <button type="button" className="docs-rbtn" aria-label="Clear cell shading" onClick={() => props.onCellFill('')}>
            No fill
          </button>
        </div>
      )}

      {selectedImage && (
        <div className="docs-rgroup docs-rgroup-image">
          <span className="docs-rgroup-label">Picture</span>
          <button
            type="button"
            className="docs-rbtn"
            aria-pressed={selectedImage.placement === 'inline'}
            onClick={() => props.onImagePatch({ placement: 'inline' })}
          >
            Inline
          </button>
          <button
            type="button"
            className="docs-rbtn"
            aria-pressed={selectedImage.placement === 'anchor'}
            onClick={() => props.onImagePatch({ placement: 'anchor' })}
          >
            Anchored
          </button>
          <label className="docs-rfield">
            <span>W</span>
            <input
              type="number"
              className="docs-input docs-input-num"
              aria-label="Picture width in inches"
              step={0.1}
              min={0.2}
              max={30}
              value={selectedImage.widthIn}
              onChange={(event) => {
                const widthIn = Math.max(0.2, toNumber(event.target.value, selectedImage.widthIn));
                const ratio = selectedImage.heightIn / Math.max(0.01, selectedImage.widthIn);
                props.onImagePatch({ widthIn, heightIn: Math.round(widthIn * ratio * 100) / 100 });
              }}
            />
          </label>
          <label className="docs-rfield">
            <span>H</span>
            <input
              type="number"
              className="docs-input docs-input-num"
              aria-label="Picture height in inches"
              step={0.1}
              min={0.2}
              max={30}
              value={selectedImage.heightIn}
              onChange={(event) =>
                props.onImagePatch({ heightIn: Math.max(0.2, toNumber(event.target.value, selectedImage.heightIn)) })
              }
            />
          </label>
          <label className="docs-rfield">
            <span>X</span>
            <input
              type="number"
              className="docs-input docs-input-num"
              aria-label="Anchored picture X offset in inches"
              step={0.1}
              disabled={selectedImage.placement !== 'anchor'}
              value={selectedImage.xIn}
              onChange={(event) => props.onImagePatch({ xIn: toNumber(event.target.value, selectedImage.xIn) })}
            />
          </label>
          <label className="docs-rfield">
            <span>Y</span>
            <input
              type="number"
              className="docs-input docs-input-num"
              aria-label="Anchored picture Y offset in inches"
              step={0.1}
              disabled={selectedImage.placement !== 'anchor'}
              value={selectedImage.yIn}
              onChange={(event) => props.onImagePatch({ yIn: toNumber(event.target.value, selectedImage.yIn) })}
            />
          </label>
          <label className="docs-rfield">
            <span>Rot°</span>
            <input
              type="number"
              className="docs-input docs-input-num"
              aria-label="Picture rotation in degrees"
              step={5}
              value={selectedImage.rotationDeg}
              onChange={(event) =>
                props.onImagePatch({ rotationDeg: toNumber(event.target.value, selectedImage.rotationDeg) })
              }
            />
          </label>
          {(['left', 'top', 'right', 'bottom'] as const).map((edge) => (
            <label className="docs-rfield" key={edge}>
              <span title={`Crop ${edge}`}>{edge[0]!.toUpperCase()}%</span>
              <input
                type="number"
                className="docs-input docs-input-num"
                aria-label={`Crop ${edge} percent`}
                step={5}
                min={0}
                max={90}
                value={Math.round(selectedImage.crop[edge] * 100)}
                onChange={(event) => {
                  const pct = Math.min(90, Math.max(0, toNumber(event.target.value, 0)));
                  props.onImagePatch({ crop: { ...selectedImage.crop, [edge]: pct / 100 } });
                }}
              />
            </label>
          ))}
          <button type="button" className="docs-rbtn" onClick={props.onDeleteImage}>
            Delete picture
          </button>
        </div>
      )}
    </div>
  );
}
