import { useEffect, useRef, useState, type ReactNode } from 'react';
import { DOCX_FONT_FAMILIES, DOCX_FONT_SIZES, DOCX_HIGHLIGHTS } from '../../feature/edit';
import type { FormattingInfo, StylePreset } from '../../feature/editor';
import type { DocxMarginPreset, DocxPaperPreset } from '../../engine';
import type { EditorCommand, HfEditingState, WordEditorInfo } from '../layout/WordEditor';

export type RibbonTab = 'home' | 'insert' | 'layout' | 'headerfooter' | 'table' | 'picture';

const BASE_TABS: Array<{ id: RibbonTab; label: string }> = [
  { id: 'home', label: 'Home' },
  { id: 'insert', label: 'Insert' },
  { id: 'layout', label: 'Layout' },
  { id: 'headerfooter', label: 'Header & Footer' },
];

export interface WordRibbonProps {
  formatting: FormattingInfo | null;
  hfEditing: HfEditingState | null;
  pageSetup: WordEditorInfo['pageSetup'];
  docDefaults: { baseFont: string; baseSize: number };
  onCommand(command: EditorCommand): void;
}

function selectedStyle(formatting: FormattingInfo | null): string {
  if (!formatting) return 'normal';
  if (formatting.heading) return `heading${Math.min(3, formatting.heading)}`;
  if (formatting.styleId === 'Title') return 'title';
  if (formatting.styleId === 'Subtitle') return 'subtitle';
  return 'normal';
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="word-group" role="group" aria-label={label}>
      <div className="word-group-body">{children}</div>
      <div className="word-group-label">{label}</div>
    </div>
  );
}

function Btn({
  label,
  title,
  pressed,
  disabled,
  onClick,
  children,
}: {
  label: string;
  title?: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick(): void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="word-btn"
      aria-label={label}
      title={title ?? label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function Row({ children }: { children: ReactNode }) {
  return <div className="word-row">{children}</div>;
}

function toNum(value: string, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * The fixed-height Word ribbon: a single-row tab strip and labelled groups. Controls never wrap:
 * a narrow window scrolls the strip horizontally instead of stacking controls into extra rows.
 */
export function WordRibbon({ formatting: fmt, hfEditing, pageSetup, docDefaults, onCommand }: WordRibbonProps) {
  const [tab, setTab] = useState<RibbonTab>('home');
  const [gridOpen, setGridOpen] = useState(false);
  const [gridSize, setGridSize] = useState({ rows: 2, cols: 3 });
  const imageInputRef = useRef<HTMLInputElement>(null);
  const disabled = fmt === null;

  const hasTable = Boolean(fmt?.table);
  const hasImage = Boolean(fmt?.image);
  const tabs = [
    ...BASE_TABS,
    ...(hasTable ? [{ id: 'table' as const, label: 'Table' }] : []),
    ...(hasImage ? [{ id: 'picture' as const, label: 'Picture' }] : []),
  ];
  const effectiveTab: RibbonTab = tabs.some((t) => t.id === tab) ? tab : 'home';

  useEffect(() => {
    if (effectiveTab !== tab) setTab(effectiveTab);
  }, [effectiveTab, tab]);

  const runToggle = (key: 'bold' | 'italic' | 'underline') => {
    if (!fmt) return;
    const active = key === 'bold' ? fmt.bold : key === 'italic' ? fmt.italic : fmt.underline;
    onCommand({ type: 'runStyle', patch: { [key]: active ? false : true } });
  };

  const table = fmt?.table ?? null;
  const image = fmt?.image ?? null;

  return (
    <div className="word-ribbon-region">
      <nav className="word-tabs" aria-label="Ribbon tabs">
        {tabs.map((entry) => (
          <button
            key={entry.id}
            type="button"
            className={`word-tab${effectiveTab === entry.id ? ' is-active' : ''}`}
            aria-selected={effectiveTab === entry.id}
            onClick={() => {
              setTab(entry.id);
              setGridOpen(false);
            }}
          >
            {entry.label}
          </button>
        ))}
        <span className="word-tabs-spacer" />
        {hfEditing && (
          <span className="word-tabs-note">
            Editing {hfEditing.kind} — Enter applies, Esc cancels
          </span>
        )}
      </nav>

      <div className="word-ribbon" data-tab={effectiveTab}>
        {effectiveTab === 'home' && (
          <>
            <Group label="Style">
              <select
                className="word-select"
                aria-label="Paragraph style"
                value={selectedStyle(fmt)}
                disabled={disabled}
                onChange={(event) => onCommand({ type: 'preset', preset: event.target.value as StylePreset })}
              >
                <option value="normal">Normal</option>
                <option value="title">Title</option>
                <option value="subtitle">Subtitle</option>
                <option value="heading1">Heading 1</option>
                <option value="heading2">Heading 2</option>
                <option value="heading3">Heading 3</option>
              </select>
            </Group>

            <Group label="Font">
              <Row>
                <select
                  className="word-select"
                  aria-label="Font family"
                  value={fmt?.fontFamily ?? docDefaults.baseFont}
                  disabled={disabled}
                  onChange={(event) => onCommand({ type: 'runStyle', patch: { fontFamily: event.target.value } })}
                >
                  {DOCX_FONT_FAMILIES.map((family) => (
                    <option key={family} value={family}>
                      {family}
                    </option>
                  ))}
                  {fmt && !(DOCX_FONT_FAMILIES as readonly string[]).includes(fmt.fontFamily) && (
                    <option value={fmt.fontFamily}>{fmt.fontFamily}</option>
                  )}
                </select>
                <select
                  className="word-select word-select-num"
                  aria-label="Font size"
                  value={String(fmt?.fontSizePt ?? docDefaults.baseSize)}
                  disabled={disabled}
                  onChange={(event) => onCommand({ type: 'runStyle', patch: { fontSizePt: Number(event.target.value) } })}
                >
                  {DOCX_FONT_SIZES.map((size) => (
                    <option key={size} value={String(size)}>
                      {size}
                    </option>
                  ))}
                  {fmt && !(DOCX_FONT_SIZES as readonly number[]).includes(fmt.fontSizePt) && (
                    <option value={String(fmt.fontSizePt)}>{fmt.fontSizePt}</option>
                  )}
                </select>
                <Btn label="Decrease font size" title="Decrease font size" disabled={disabled} onClick={() => onCommand({ type: 'runStyle', patch: { fontSizePt: Math.max(6, (fmt?.fontSizePt ?? 11) - 1) } })}>
                  A−
                </Btn>
                <Btn label="Increase font size" title="Increase font size" disabled={disabled} onClick={() => onCommand({ type: 'runStyle', patch: { fontSizePt: Math.min(72, (fmt?.fontSizePt ?? 11) + 1) } })}>
                  A+
                </Btn>
                <Btn label="Bold" title="Bold (Ctrl+B)" pressed={Boolean(fmt?.bold)} disabled={disabled} onClick={() => runToggle('bold')}>
                  <strong>B</strong>
                </Btn>
                <Btn label="Italic" title="Italic (Ctrl+I)" pressed={Boolean(fmt?.italic)} disabled={disabled} onClick={() => runToggle('italic')}>
                  <em>I</em>
                </Btn>
                <Btn label="Underline" title="Underline (Ctrl+U)" pressed={Boolean(fmt?.underline)} disabled={disabled} onClick={() => runToggle('underline')}>
                  <span style={{ textDecoration: 'underline' }}>U</span>
                </Btn>
                <input
                  type="color"
                  className="word-color"
                  aria-label="Text colour"
                  title="Text colour"
                  disabled={disabled}
                  value={/^#[0-9a-f]{6}$/i.test(fmt?.color ?? '') ? fmt!.color : '#0f172a'}
                  onChange={(event) => onCommand({ type: 'runStyle', patch: { color: event.target.value.toUpperCase() } })}
                />
                <select
                  className="word-select"
                  aria-label="Highlight colour"
                  value={fmt?.highlight ?? ''}
                  disabled={disabled}
                  onChange={(event) => onCommand({ type: 'runStyle', patch: { highlight: event.target.value || null } })}
                >
                  {DOCX_HIGHLIGHTS.map((entry) => (
                    <option key={entry.value} value={entry.value}>
                      {entry.label}
                    </option>
                  ))}
                </select>
              </Row>
            </Group>

            <Group label="Paragraph">
              <Row>
                {(['left', 'center', 'right', 'justify'] as const).map((align) => (
                  <Btn
                    key={align}
                    label={`Align ${align}`}
                    title={`Align ${align}`}
                    pressed={fmt?.align === align}
                    disabled={disabled}
                    onClick={() => onCommand({ type: 'align', align })}
                  >
                    {align === 'justify' ? 'Just' : align[0]!.toUpperCase() + align.slice(1)}
                  </Btn>
                ))}
                <Btn label="Bullets" title="Bulleted list" pressed={fmt?.listKind === 'bullet'} disabled={disabled} onClick={() => onCommand({ type: 'toggleList', kind: 'bullet' })}>
                  • List
                </Btn>
                <Btn label="Numbering" title="Numbered list" pressed={fmt?.listKind === 'numbered'} disabled={disabled} onClick={() => onCommand({ type: 'toggleList', kind: 'numbered' })}>
                  1. List
                </Btn>
                <Btn label="Decrease indent" title="Decrease indent" disabled={disabled} onClick={() => onCommand({ type: 'indentBy', deltaTwips: -360 })}>
                  Outdent
                </Btn>
                <Btn label="Increase indent" title="Increase indent" disabled={disabled} onClick={() => onCommand({ type: 'indentBy', deltaTwips: 360 })}>
                  Indent
                </Btn>
              </Row>
            </Group>

            <Group label="Spacing">
              <Row>
                <label className="word-field">
                  <span>Line</span>
                  <select
                    className="word-select word-select-num"
                    aria-label="Line spacing"
                    value={String(fmt?.lineSpacing ?? 1.08)}
                    disabled={disabled}
                    onChange={(event) => onCommand({ type: 'lineSpacing', line: Number(event.target.value) })}
                  >
                    {[1, 1.08, 1.15, 1.5, 2].map((value) => (
                      <option key={value} value={String(value)}>
                        {value}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="word-field">
                  <span>After</span>
                  <input
                    type="number"
                    className="word-input word-input-num"
                    aria-label="Space after in points"
                    min={0}
                    max={72}
                    step={1}
                    value={fmt?.afterPt ?? ''}
                    placeholder="8"
                    disabled={disabled}
                    onChange={(event) =>
                      onCommand({
                        type: 'spaceAfter',
                        pt: event.target.value === '' ? undefined : Math.max(0, toNum(event.target.value, 0)),
                      })
                    }
                  />
                </label>
              </Row>
            </Group>
          </>
        )}

        {effectiveTab === 'insert' && (
          <>
            <Group label="Pages">
              <Row>
                <Btn label="Insert page break" title="Start the next text on a new page" onClick={() => onCommand({ type: 'pageBreak' })}>
                  Page Break
                </Btn>
              </Row>
            </Group>
            <Group label="Tables">
              <Row>
                <div className="word-table-picker">
                  <Btn label="Insert table" title="Choose a table size" onClick={() => setGridOpen((open) => !open)}>
                    Table ▾
                  </Btn>
                  {gridOpen && (
                    <div className="word-table-grid" role="group" aria-label="Choose table size">
                      <div className="word-table-grid-head">{`${gridSize.rows} × ${gridSize.cols}`}</div>
                      {Array.from({ length: 8 }, (_, r) => (
                        <div className="word-table-grid-row" key={r}>
                          {Array.from({ length: 6 }, (_, c) => (
                            <button
                              key={c}
                              type="button"
                              className={`word-table-cellbtn${r < gridSize.rows && c < gridSize.cols ? ' is-on' : ''}`}
                              aria-label={`Insert ${r + 1} by ${c + 1} table`}
                              onMouseEnter={() => setGridSize({ rows: r + 1, cols: c + 1 })}
                              onFocus={() => setGridSize({ rows: r + 1, cols: c + 1 })}
                              onClick={() => {
                                setGridOpen(false);
                                onCommand({ type: 'insertTable', rows: r + 1, cols: c + 1 });
                              }}
                            />
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </Row>
            </Group>
            <Group label="Illustrations">
              <Row>
                <Btn label="Insert picture" title="Insert a picture at the caret" onClick={() => imageInputRef.current?.click()}>
                  Picture
                </Btn>
                <input
                  ref={imageInputRef}
                  type="file"
                  className="word-hidden-input"
                  accept="image/png,image/jpeg,image/gif,image/webp"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    if (file) onCommand({ type: 'insertImageFile', file });
                  }}
                />
              </Row>
            </Group>
            <Group label="Header & Footer">
              <Row>
                <Btn label="Edit header" title="Click in the header area (or double-click it on the page)" onClick={() => onCommand({ type: 'editHeader' })}>
                  Header
                </Btn>
                <Btn label="Edit footer" title="Click in the footer area (or double-click it on the page)" onClick={() => onCommand({ type: 'editFooter' })}>
                  Footer
                </Btn>
                <Btn label="Insert page number" title="Add PAGE and NUMPAGES fields to the footer" onClick={() => onCommand({ type: 'insertPageNumber' })}>
                  Page Number
                </Btn>
              </Row>
            </Group>
          </>
        )}

        {effectiveTab === 'layout' && (
          <>
            <Group label="Orientation">
              <Row>
                <Btn
                  label="Portrait orientation"
                  title="Portrait"
                  pressed={pageSetup.orientation === 'portrait'}
                  onClick={() => onCommand({ type: 'pageSetup', patch: { orientation: 'portrait' } })}
                >
                  Portrait
                </Btn>
                <Btn
                  label="Landscape orientation"
                  title="Landscape"
                  pressed={pageSetup.orientation === 'landscape'}
                  onClick={() => onCommand({ type: 'pageSetup', patch: { orientation: 'landscape' } })}
                >
                  Landscape
                </Btn>
              </Row>
            </Group>
            <Group label="Paper Size">
              <Row>
                <select
                  className="word-select"
                  aria-label="Paper size"
                  value={pageSetup.paper}
                  onChange={(event) => onCommand({ type: 'pageSetup', patch: { paper: event.target.value as DocxPaperPreset } })}
                >
                  {['A4', 'A3', 'A5', 'Letter', 'Legal', 'Tabloid', 'Executive', 'Statement', 'Folio'].map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                  {!['A4', 'A3', 'A5', 'Letter', 'Legal', 'Tabloid', 'Executive', 'Statement', 'Folio'].includes(pageSetup.paper) && (
                    <option value={pageSetup.paper}>{pageSetup.paper}</option>
                  )}
                </select>
              </Row>
            </Group>
            <Group label="Margins">
              <Row>
                <select
                  className="word-select"
                  aria-label="Margin preset"
                  value={pageSetup.marginPreset ?? ''}
                  onChange={(event) => {
                    if (event.target.value) {
                      onCommand({ type: 'pageSetup', patch: { marginPreset: event.target.value as DocxMarginPreset } });
                    }
                  }}
                >
                  {pageSetup.marginPreset === null && <option value="">Custom</option>}
                  {(['normal', 'narrow', 'moderate', 'wide', 'mirrored'] as const).map((preset) => (
                    <option key={preset} value={preset}>
                      {preset[0]!.toUpperCase() + preset.slice(1)}
                    </option>
                  ))}
                </select>
              </Row>
            </Group>
            <Group label="Header & Footer">
              <Row>
                <Btn
                  label="Different first page"
                  title="Give the first page its own header and footer"
                  pressed={pageSetup.differentFirstPage}
                  onClick={() => onCommand({ type: 'toggleFirstPageHeader' })}
                >
                  Different First Page
                </Btn>
                <span className="word-hint">Drag ruler margins, indents and tab stops directly on the page ruler.</span>
              </Row>
            </Group>
          </>
        )}

        {effectiveTab === 'headerfooter' && (
          <>
            <Group label="Header & Footer">
              <Row>
                <Btn label="Edit header" title="Edit the header for this page" onClick={() => onCommand({ type: 'editHeader' })}>
                  Edit Header
                </Btn>
                <Btn label="Edit footer" title="Edit the footer for this page" onClick={() => onCommand({ type: 'editFooter' })}>
                  Edit Footer
                </Btn>
                <Btn label="Insert page number" title="Add PAGE/NUMPAGES fields to the footer" onClick={() => onCommand({ type: 'insertPageNumber' })}>
                  Page Number
                </Btn>
                <Btn
                  label="Different first page"
                  title="Give the first page its own header and footer"
                  pressed={pageSetup.differentFirstPage}
                  onClick={() => onCommand({ type: 'toggleFirstPageHeader' })}
                >
                  Different First Page
                </Btn>
              </Row>
            </Group>
            <Group label="Tip">
              <span className="word-hint">
                Double-click the header or footer area on any page to edit it. Use {'{PAGE}'} and {'{NUMPAGES}'} for
                page numbers.
              </span>
            </Group>
          </>
        )}

        {effectiveTab === 'table' && table && (
          <>
            <Group label="Rows & Columns">
              <Row>
                <Btn label="Row above" title="Insert a row above" onClick={() => onCommand({ type: 'tableAddRow', where: 'above' })}>
                  Row Above
                </Btn>
                <Btn label="Row below" title="Insert a row below" onClick={() => onCommand({ type: 'tableAddRow', where: 'below' })}>
                  Row Below
                </Btn>
                <Btn label="Delete row" title="Delete the current row" onClick={() => onCommand({ type: 'tableDeleteRow' })}>
                  Delete Row
                </Btn>
                <Btn label="Column left" title="Insert a column to the left" onClick={() => onCommand({ type: 'tableAddColumn', where: 'left' })}>
                  Col Left
                </Btn>
                <Btn label="Column right" title="Insert a column to the right" onClick={() => onCommand({ type: 'tableAddColumn', where: 'right' })}>
                  Col Right
                </Btn>
                <Btn label="Delete column" title="Delete the current column" onClick={() => onCommand({ type: 'tableDeleteColumn' })}>
                  Delete Col
                </Btn>
              </Row>
            </Group>
            <Group label="Merge">
              <Row>
                <Btn label="Merge cells" title="Select multiple cells (drag) then merge" disabled={!table.canMerge} onClick={() => onCommand({ type: 'tableMerge' })}>
                  Merge
                </Btn>
                <Btn label="Split cell" title="Split the current cell" disabled={!table.canSplit} onClick={() => onCommand({ type: 'tableSplit' })}>
                  Split
                </Btn>
                <Btn label="Header row" title="Repeat this row at the top of every page the table spans" pressed={table.rowIsHeader} onClick={() => onCommand({ type: 'tableToggleHeader' })}>
                  Header Row
                </Btn>
              </Row>
            </Group>
            <Group label="Shading">
              <Row>
                <input
                  type="color"
                  className="word-color"
                  aria-label="Cell shading"
                  title="Cell shading"
                  value={/^#[0-9a-f]{6}$/i.test(table.cellFill ?? '') ? table.cellFill! : '#ffffff'}
                  onChange={(event) => onCommand({ type: 'tableSetFill', fill: event.target.value.toUpperCase() })}
                />
                <Btn label="No fill" title="Clear cell shading" onClick={() => onCommand({ type: 'tableSetFill', fill: '' })}>
                  No Fill
                </Btn>
                <Btn label="Delete table" title="Delete the whole table" onClick={() => onCommand({ type: 'tableDelete' })}>
                  Delete Table
                </Btn>
              </Row>
            </Group>
          </>
        )}

        {effectiveTab === 'picture' && image && (
          <>
            <Group label="Wrap & Position">
              <Row>
                <label className="word-field">
                  <span>Placement</span>
                  <select
                    className="word-select"
                    aria-label="Picture placement"
                    value={image.placement}
                    onChange={(event) => onCommand({ type: 'imageUpdate', patch: { placement: event.target.value } })}
                  >
                    <option value="inline">In line with text</option>
                    <option value="anchor">Anchored (floating)</option>
                  </select>
                </label>
                <label className="word-field">
                  <span>Wrap</span>
                  <select
                    className="word-select"
                    aria-label="Text wrapping"
                    value={image.wrap}
                    disabled={image.placement !== 'anchor'}
                    onChange={(event) => onCommand({ type: 'imageUpdate', patch: { wrap: event.target.value } })}
                  >
                    <option value="square">Square</option>
                    <option value="tight">Tight</option>
                    <option value="through">Through</option>
                    <option value="topAndBottom">Top and bottom</option>
                    <option value="behind">Behind text</option>
                  </select>
                </label>
                <label className="word-field">
                  <span>X</span>
                  <input
                    type="number"
                    className="word-input word-input-num"
                    aria-label="Picture X offset in inches"
                    step={0.1}
                    disabled={image.placement !== 'anchor'}
                    value={image.xIn}
                    onChange={(event) => onCommand({ type: 'imageUpdate', patch: { xIn: toNum(event.target.value, image.xIn) } })}
                  />
                </label>
                <label className="word-field">
                  <span>Y</span>
                  <input
                    type="number"
                    className="word-input word-input-num"
                    aria-label="Picture Y offset in inches"
                    step={0.1}
                    disabled={image.placement !== 'anchor'}
                    value={image.yIn}
                    onChange={(event) => onCommand({ type: 'imageUpdate', patch: { yIn: toNum(event.target.value, image.yIn) } })}
                  />
                </label>
                <label className="word-field">
                  <span>Relative to</span>
                  <select
                    className="word-select"
                    aria-label="Horizontal position relative to"
                    value={image.relativeFromH}
                    disabled={image.placement !== 'anchor'}
                    onChange={(event) => onCommand({ type: 'imageUpdate', patch: { relativeFromH: event.target.value } })}
                  >
                    <option value="margin">Margin</option>
                    <option value="page">Page</option>
                    <option value="column">Column</option>
                  </select>
                </label>
              </Row>
            </Group>
            <Group label="Size & Rotate">
              <Row>
                <label className="word-field">
                  <span>W</span>
                  <input
                    type="number"
                    className="word-input word-input-num"
                    aria-label="Picture width in inches"
                    step={0.1}
                    min={0.2}
                    value={image.widthIn}
                    onChange={(event) => {
                      const widthIn = Math.max(0.2, toNum(event.target.value, image.widthIn));
                      const ratio = image.heightIn / Math.max(0.01, image.widthIn);
                      onCommand({
                        type: 'imageUpdate',
                        patch: { widthIn: Math.round(widthIn * 100) / 100, heightIn: Math.round(widthIn * ratio * 100) / 100 },
                      });
                    }}
                  />
                </label>
                <label className="word-field">
                  <span>H</span>
                  <input
                    type="number"
                    className="word-input word-input-num"
                    aria-label="Picture height in inches"
                    step={0.1}
                    min={0.2}
                    value={image.heightIn}
                    onChange={(event) =>
                      onCommand({ type: 'imageUpdate', patch: { heightIn: Math.max(0.2, toNum(event.target.value, image.heightIn)) } })
                    }
                  />
                </label>
                <label className="word-field">
                  <span>Rot°</span>
                  <input
                    type="number"
                    className="word-input word-input-num"
                    aria-label="Rotation in degrees"
                    step={5}
                    value={image.rotationDeg}
                    onChange={(event) => onCommand({ type: 'imageUpdate', patch: { rotationDeg: toNum(event.target.value, image.rotationDeg) } })}
                  />
                </label>
                <Btn label="Delete picture" title="Remove this picture" onClick={() => onCommand({ type: 'imageDelete' })}>
                  Delete
                </Btn>
              </Row>
            </Group>
            <Group label="Crop (%)">
              <Row>
                {(['left', 'top', 'right', 'bottom'] as const).map((edge) => (
                  <label className="word-field" key={edge}>
                    <span>{edge[0]!.toUpperCase()}</span>
                    <input
                      type="number"
                      className="word-input word-input-num"
                      aria-label={`Crop ${edge} percent`}
                      step={5}
                      min={0}
                      max={90}
                      value={Math.round(image.crop[edge] * 100)}
                      onChange={(event) => {
                        const pct = Math.min(90, Math.max(0, toNum(event.target.value, 0)));
                        onCommand({ type: 'imageUpdate', patch: { crop: { ...image.crop, [edge]: pct / 100 } } });
                      }}
                    />
                  </label>
                ))}
              </Row>
            </Group>
          </>
        )}
      </div>
    </div>
  );
}


