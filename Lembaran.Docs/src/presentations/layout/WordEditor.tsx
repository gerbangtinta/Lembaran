import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { EditorState, NodeSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { keymap } from 'prosemirror-keymap';
import { baseKeymap } from 'prosemirror-commands';
import { history } from 'prosemirror-history';
import { goToNextCell, isInTable, tableEditing } from 'prosemirror-tables';
import type { Node as PMNode } from 'prosemirror-model';
import { twipsToPx as engineTwipsToPx } from '@lembaran/ooxml';
import {
  DOCX_MARGIN_PRESETS,
  type DocxDocumentLayout,
  type DocxEngineSession,
  type DocxOutlineItem,
  type DocxPageBox,
  type DocxParagraphBlock,
  type DocxRun,
  type DocxSectionSpec,
  type TextMeasurer,
} from '../../engine';
import {
  addTabStop,
  applyRunStyle,
  applyStylePreset,
  changeListLevel,
  deleteSelectedImage,
  editorFindKey,
  editorFindPlugin,
  formattingAt,
  indentBy,
  insertImageCommand,
  insertPageBreak,
  insertTableCommand,
  moveTabStop,
  normalizePlugin,
  paginationPlugin,
  removeTabStop,
  runRedo,
  runUndo,
  scrollToActiveHit,
  selectImageById,
  setFindQuery,
  setLineSpacing,
  setParagraphAlign,
  setRulerValue,
  setSpaceAfter,
  setTableCellFill,
  sheetLayoutFor,
  WORD_SHEET_GAP,
  stepEditorHit,
  tableAddColumn,
  tableAddRow,
  tableDelete,
  tableDeleteColumn,
  tableDeleteRow,
  tableMergeCells,
  tableSplitCell,
  toggleHeaderRow,
  toggleList,
  undoCommand,
  redoCommand,
  updateImageById,
  updateSelectedImage,
  withGapSpecs,
  computeGapSpecs,
  computeSectionSpecs,
  runSpanStyle,
  toggleRunStyleCommand,
  wordCount,
  type FormattingInfo,
  type GapSpec,
  type SectionSpec,
  type RunAttrs,
  type RulerKey,
  type SheetLayout,
  type StylePreset,
} from '../../feature/editor';
import { buildPmDoc, loadImageSrcMap, modelFromPm } from '../../feature/editor/bridge';
import { DEFAULT_DOCX_MARGINS, type DocxPaperPreset } from '../../engine';
import { prepareImageFile } from '../../feature/edit/format';

export interface RulerInfo {
  pageWidthPx: number;
  contentWidthPx: number;
  leftMarginPx: number;
  rightMarginPx: number;
  leftIndentX: number;
  firstLineX: number;
  rightIndentX: number;
  tabStopsX: Array<{ x: number; align: string; positionTwips: number }>;
}

export interface HfEditingState {
  kind: 'header' | 'footer';
  pageIndex: number;
  sectionIndex: number;
  slot: 'default' | 'firstPage' | 'evenPage';
}

export interface WordEditorInfo {
  ready: boolean;
  formatting: FormattingInfo | null;
  currentPage: number;
  pageCount: number;
  words: number;
  headings: Array<{ id: string; text: string; level: number; pageIndex: number }>;
  ruler: RulerInfo | null;
  hfEditing: HfEditingState | null;
  findTotal: number;
  findActive: number;
  docDefaults: { baseFont: string; baseSize: number };
  pageSetup: PageSetupInfo;
  /** width of the first page sheet in CSS pixels, for fit-to-width zoom */
  pageWidthPx: number;
}

export interface PageSetupInfo {
  paper: string;
  orientation: 'portrait' | 'landscape';
  marginPreset: string | null;
  differentFirstPage: boolean;
}

export type EditorCommand =
  | { type: 'focus' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'runStyle'; patch: Partial<RunAttrs> }
  | { type: 'align'; align: 'left' | 'center' | 'right' | 'justify' }
  | { type: 'lineSpacing'; line: number }
  | { type: 'spaceAfter'; pt: number | undefined }
  | { type: 'indentBy'; deltaTwips: number }
  | { type: 'setRuler'; key: RulerKey; twips: number }
  | { type: 'addTab'; positionTwips: number }
  | { type: 'moveTab'; fromTwips: number; toTwips: number }
  | { type: 'removeTab'; positionTwips: number }
  | { type: 'preset'; preset: StylePreset }
  | { type: 'toggleList'; kind: 'bullet' | 'numbered' }
  | { type: 'listLevel'; delta: number }
  | { type: 'pageBreak' }
  | { type: 'insertTable'; rows: number; cols: number }
  | { type: 'insertImageFile'; file: File }
  | { type: 'tableAddRow'; where: 'above' | 'below' }
  | { type: 'tableDeleteRow' }
  | { type: 'tableAddColumn'; where: 'left' | 'right' }
  | { type: 'tableDeleteColumn' }
  | { type: 'tableDelete' }
  | { type: 'tableMerge' }
  | { type: 'tableSplit' }
  | { type: 'tableToggleHeader' }
  | { type: 'tableSetFill'; fill: string }
  | { type: 'imageUpdate'; patch: Record<string, unknown> }
  | { type: 'imageDelete' }
  | { type: 'selectImage'; id: string }
  | { type: 'imageById'; id: string; patch: Record<string, unknown> }
  | { type: 'pageSetup'; patch: { paper?: DocxPaperPreset; orientation?: 'portrait' | 'landscape'; marginPreset?: keyof typeof DOCX_MARGIN_PRESETS; margins?: Partial<{ leftTwips: number; rightTwips: number; topTwips: number; bottomTwips: number }> } }
  | { type: 'setMargin'; side: 'left' | 'right'; twips: number }
  | { type: 'editHeader' }
  | { type: 'editFooter' }
  | { type: 'insertPageNumber' }
  | { type: 'toggleFirstPageHeader' };

export interface WordEditorHandle {
  run(command: EditorCommand): unknown;
  focus(): void;
  setFind(query: string): { total: number; active: number };
  stepFind(direction: 1 | -1): { total: number; active: number };
  scrollToPage(pageIndex: number): void;
  refreshInfo(): void;
}

export interface WordEditorProps {
  session: DocxEngineSession;
  measurer: TextMeasurer;
  editable: boolean;
  zoom: number;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  onInfo(info: WordEditorInfo): void;
  onError(message: string): void;
  onChange?(): void;
}

/* ---------- helpers ---------- */

function firstTextPosition(doc: PMNode): number | null {
  let found: number | null = null;
  doc.descendants((node, pos) => {
    if (found !== null) return false;
    if (node.isText) {
      found = pos;
      return false;
    }
    return true;
  });
  if (found !== null) return found;
  return doc.content.size > 0 ? 1 : null;
}

function collectHeadings(session: DocxEngineSession, layout: DocxDocumentLayout): WordEditorInfo['headings'] {
  const outline: DocxOutlineItem[] = session.getOutline();
  return outline.map((item) => {
    const pageIndex = layout.pages.findIndex((p) => p.lines.some((l) => l.blockId === item.id));
    return { id: item.id, text: item.text, level: item.level, pageIndex: Math.max(0, pageIndex) };
  });
}

function sectionSpecsOf(session: DocxEngineSession): DocxSectionSpec[] {
  const specs: DocxSectionSpec[] = [];
  for (const block of session.model.blocks) if (block.kind === 'sectionBreak') specs.push(block.section);
  specs.push(session.model.section);
  return specs;
}

function paragraphSourceText(p: DocxParagraphBlock | undefined): string {
  if (!p) return '';
  return p.runs
    .map((run) => (run.field === 'PAGE' ? '{PAGE}' : run.field === 'NUMPAGES' ? '{NUMPAGES}' : run.text))
    .join('');
}

function hfParagraphs(spec: DocxSectionSpec, kind: 'header' | 'footer', slot: 'default' | 'firstPage' | 'evenPage'): DocxParagraphBlock[] {
  const holder = kind === 'header' ? spec.headers : spec.footers;
  return holder?.[slot] ?? [];
}

function parseHfRuns(value: string): DocxRun[] {
  const runs: DocxRun[] = [];
  const re = /\{(PAGE|NUMPAGES)\}/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(value)) !== null) {
    if (match.index > last) runs.push({ text: value.slice(last, match.index) });
    runs.push({ text: '', field: match[1] as 'PAGE' | 'NUMPAGES' });
    last = match.index + match[0].length;
  }
  if (last < value.length) runs.push({ text: value.slice(last) });
  return runs;
}

function setHfParagraphs(
  spec: DocxSectionSpec,
  kind: 'header' | 'footer',
  slot: 'default' | 'firstPage' | 'evenPage',
  paragraphs: DocxParagraphBlock[] | null,
): void {
  const key = kind === 'header' ? 'headers' : 'footers';
  const holder = { ...(spec[key] ?? {}) };
  if (paragraphs === null) delete holder[slot];
  else holder[slot] = paragraphs;
  if (Object.keys(holder).length === 0) delete spec[key];
  else spec[key] = holder;
}

function runSliceSpanStyle(run: Record<string, unknown> | undefined): CSSProperties {
  const attrs: Record<string, unknown> = {};
  if (run) {
    for (const [key, value] of Object.entries(run)) {
      if (value !== undefined) attrs[key] = value;
    }
  }
  return runSpanStyle(attrs) as CSSProperties;
}

function cropImageStyle(crop: { left: number; top: number; right: number; bottom: number }): CSSProperties {
  const l = Math.max(0, Math.min(0.95, crop.left || 0));
  const t = Math.max(0, Math.min(0.95, crop.top || 0));
  const r = Math.max(0, Math.min(0.95, crop.right || 0));
  const b = Math.max(0, Math.min(0.95, crop.bottom || 0));
  const vw = Math.max(0.01, 1 - l - r);
  const vh = Math.max(0.01, 1 - t - b);
  return {
    position: 'absolute',
    left: `${(-l / vw) * 100}%`,
    top: `${(-t / vh) * 100}%`,
    width: `${(1 / vw) * 100}%`,
    height: `${(1 / vh) * 100}%`,
    maxWidth: 'none',
  };
}

function updateImageNodeDom(dom: HTMLElement, node: PMNode): void {
  const attrs = node.attrs;
  dom.replaceChildren();
  dom.className = 'word-image-node';
  dom.removeAttribute('data-anchor-id');
  dom.dataset.imageId = typeof attrs.id === 'string' ? attrs.id : '';
  const id = typeof attrs.id === 'string' ? attrs.id : '';
  if (attrs.placement === 'anchor') {
    dom.classList.add('word-anchor-marker');
    dom.dataset.anchorId = id;
    dom.style.width = '0px';
    dom.style.height = '1em';
    dom.style.transform = '';
    return;
  }
  dom.classList.add('word-inline-img-wrap');
  const widthPx = (Number(attrs.widthIn) || 1) * 96;
  const heightPx = (Number(attrs.heightIn) || 1) * 96;
  const rotation = Number(attrs.rotationDeg) || 0;
  dom.style.width = `${widthPx}px`;
  dom.style.height = `${heightPx}px`;
  dom.style.position = 'relative';
  dom.style.display = 'inline-block';
  dom.style.overflow = 'hidden';
  dom.style.verticalAlign = 'baseline';
  dom.style.transform = rotation ? `rotate(${rotation}deg)` : '';
  const img = document.createElement('img');
  img.src = typeof attrs.src === 'string' ? attrs.src : '';
  img.alt = typeof attrs.alt === 'string' ? attrs.alt : '';
  img.draggable = false;
  const crop = (attrs.crop as { left: number; top: number; right: number; bottom: number } | null) ?? null;
  if (crop && (crop.left || crop.top || crop.right || crop.bottom)) {
    Object.assign(img.style, cropImageStyle(crop));
  } else {
    img.style.width = '100%';
    img.style.height = '100%';
    img.style.display = 'block';
  }
  const border = attrs.borderColor;
  if (typeof border === 'string' && border) dom.style.outline = `1px solid ${border}`;
  dom.appendChild(img);
}

interface AnchorOverlay {
  id: string;
  src: string;
  left: number;
  top: number;
  widthPx: number;
  heightPx: number;
  rotationDeg: number;
  crop: { left: number; top: number; right: number; bottom: number };
  alt: string;
  selected: boolean;
  wrap: string;
}

interface Controller {
  session: DocxEngineSession;
  measurer: TextMeasurer;
  view: EditorView;
  layout: DocxDocumentLayout;
  sheets: SheetLayout;
  gaps: GapSpec[];
  sections: SectionSpec[];
  gapHeights: Map<string, number>;
  rootEl: HTMLElement;
  refreshInfo: () => void;
  refreshLayout: () => void;
  calibrate: (iteration: number) => void;
  scheduleCalibrate: () => void;
  measureAnchors: () => void;
  run: (command: EditorCommand) => unknown;
}

export const WordEditor = forwardRef<WordEditorHandle, WordEditorProps>(function WordEditor(props, ref) {
  const { session, measurer, editable, zoom, scrollRef, onInfo } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const mountRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<Controller | null>(null);
  const zoomRef = useRef(zoom);
  const editableRef = useRef(editable);
  const pageRef = useRef(0);
  const propsRef = useRef({
    session,
    measurer,
    editable,
    zoom,
    scrollRef,
    onInfo,
    onError: props.onError,
    onChange: props.onChange,
  });
  propsRef.current = {
    session,
    measurer,
    editable,
    zoom,
    scrollRef,
    onInfo,
    onError: props.onError,
    onChange: props.onChange,
  };
  zoomRef.current = zoom;
  editableRef.current = editable;

  const [layoutState, setLayoutState] = useState<DocxDocumentLayout | null>(null);
  const [sheetsState, setSheetsState] = useState<SheetLayout | null>(null);
  const [gapMasks, setGapMasks] = useState<Record<number, { top: number; height: number; background: string }>>({});
  const [anchors, setAnchors] = useState<AnchorOverlay[]>([]);
  const [hfEditing, setHfEditing] = useState<HfEditingState | null>(null);
  const hfEditingRef = useRef<HfEditingState | null>(null);
  hfEditingRef.current = hfEditing;
  const [hfValue, setHfValue] = useState('');
  const hfInitialValueRef = useRef('');
  const hfInputRef = useRef<HTMLTextAreaElement>(null);
  const [ready, setReady] = useState(false);

  const activateHf = useCallback(
    (kind: 'header' | 'footer', pageIndex: number) => {
      const ctl = controllerRef.current;
      if (!ctl || !editableRef.current) return;
      const page = ctl.layout.pages[pageIndex];
      if (!page) return;
      const specs = sectionSpecsOf(ctl.session);
      const sectionIndex = Math.min(page.sectionIndex, specs.length - 1);
      const spec = specs[sectionIndex]!;
      const firstInSection = ctl.layout.pages.findIndex((p) => p.sectionIndex === page.sectionIndex) === pageIndex;
      let slot: 'default' | 'firstPage' | 'evenPage' = 'default';
      if (spec.differentFirstPage && firstInSection) slot = 'firstPage';
      else if (page.pageNumber % 2 === 0 && (kind === 'header' ? spec.headers?.evenPage : spec.footers?.evenPage)) slot = 'evenPage';
      const value = hfParagraphs(spec, kind, slot).map(paragraphSourceText).join('\n');
      const state = { kind, pageIndex, sectionIndex, slot };
      setHfEditing(state);
      hfEditingRef.current = state;
      hfInitialValueRef.current = value;
      setHfValue(value);
      ctl.refreshInfo();
    },
    [],
  );

  const commitHf = useCallback(
    (value: string) => {
      const state = hfEditingRef.current;
      const ctl = controllerRef.current;
      if (!state || !ctl) return;
      setHfEditing(null);
      hfEditingRef.current = null;
      if (value === hfInitialValueRef.current) return;
      const specs = sectionSpecsOf(ctl.session);
      const spec = specs[state.sectionIndex];
      if (!spec) return;
      const existing = hfParagraphs(spec, state.kind, state.slot);
      const baseStyle = existing[0]?.style;
      const lines = value.split('\n');
      const paragraphs: DocxParagraphBlock[] | null =
        value.trim() === '-'
          ? null
          : lines.map((line, index) => ({
              kind: 'paragraph' as const,
              id: `hf-${state.kind}-${state.sectionIndex}-${state.slot}-${index}-${Date.now().toString(36)}`,
              runs: parseHfRuns(line),
              ...(baseStyle ? { style: { ...baseStyle } } : {}),
            }));
      // A lone "-" clears the header/footer (only for one-line inputs); otherwise write the text.
      const cleaned = value === '' || value === '-' ? null : paragraphs;
      setHfParagraphs(spec, state.kind, state.slot, cleaned);
      ctl.refreshLayout();
    },
    [],
  );

  const activateHfRef = useRef(activateHf);
  activateHfRef.current = activateHf;
  const commitHfRef = useRef(commitHf);
  commitHfRef.current = commitHf;

  useEffect(() => {
    if (!hfEditing) return;
    const input = hfInputRef.current;
    if (!input) return;
    input.focus();
    const end = input.value.length;
    input.setSelectionRange(end, end);
  }, [hfEditing]);

  useEffect(() => {
    const mount = mountRef.current;
    const root = rootRef.current;
    if (!mount || !root) return;
    let alive = true;
    let view: EditorView | null = null;
    let controller: Controller | null = null;

    const build = async () => {
      setReady(false);
      setHfEditing(null);
      hfEditingRef.current = null;
      const imageSrc = await loadImageSrcMap(session, session.model);
      if (!alive) return;
      const initialDoc = buildPmDoc(session.model, imageSrc);
      const initialLayout = session.paginate({ measurer });
      const initialSheets = sheetLayoutFor(initialLayout, session.model);

      const ctl = {} as Controller;
      ctl.session = session;
      ctl.measurer = measurer;
      ctl.layout = initialLayout;
      ctl.sheets = initialSheets;
      ctl.gapHeights = new Map();
      ctl.rootEl = root;
      ctl.gaps = computeGapSpecs(initialLayout, initialDoc, ctl.gapHeights);
      ctl.sections = computeSectionSpecs(initialDoc, initialSheets, session.model);

      const state = EditorState.create({
        doc: initialDoc,
        plugins: [
          normalizePlugin(),
          paginationPlugin(),
          editorFindPlugin(),
          history(),
          tableEditing(),
          keymap({
            'Mod-z': undoCommand,
            'Shift-Mod-z': redoCommand,
            'Mod-y': redoCommand,
            'Mod-b': toggleRunStyleCommand('bold'),
            'Mod-i': toggleRunStyleCommand('italic'),
            'Mod-u': toggleRunStyleCommand('underline'),
            Tab: (stateArg, dispatchArg) => {
              if (!isInTable(stateArg) || !dispatchArg) return false;
              return goToNextCell(1)(stateArg, dispatchArg);
            },
            'Shift-Tab': (stateArg, dispatchArg) => {
              if (!isInTable(stateArg) || !dispatchArg) return false;
              return goToNextCell(-1)(stateArg, dispatchArg);
            },
          }),
          keymap(baseKeymap),
        ],
      });

      const initialGapState = withGapSpecs(state, ctl.gaps, ctl.sections);

      const scheduleCalibrate = () => {
        if (!controller) return;
        if (typeof requestAnimationFrame !== 'function') return;
        requestAnimationFrame(() => controller?.calibrate(0));
      };

      const refreshInfo = () => {
        if (!controller) return;
        const v = controller.view;
        const fmt = formattingAt(v.state);
        const pageCount = controller.layout.pages.length;
        const currentPage = Math.max(0, Math.min(pageRef.current, Math.max(0, pageCount - 1)));
        const find = editorFindKey.getState(v.state);
        let ruler: RulerInfo | null = null;
        if (fmt) {
          const geom = controller.sheets.pages[Math.min(currentPage, Math.max(0, controller.sheets.pages.length - 1))]
            ?? controller.sheets.pages[0];
          if (geom) {
            const pageWidthPx = geom.page.widthPx;
            const leftMarginPx = geom.leftMarginPx;
            const rightMarginPx = geom.rightMarginPx;
            ruler = {
              pageWidthPx,
              contentWidthPx: geom.contentWidthPx,
              leftMarginPx,
              rightMarginPx,
              leftIndentX: leftMarginPx + engineTwipsToPx(fmt.leftIndentTwips),
              firstLineX: leftMarginPx + engineTwipsToPx(fmt.leftIndentTwips + fmt.firstDeltaTwips),
              rightIndentX: pageWidthPx - rightMarginPx - engineTwipsToPx(fmt.rightIndentTwips),
              tabStopsX: fmt.tabStops.map((tab) => ({
                x: leftMarginPx + engineTwipsToPx(tab.positionTwips),
                align: tab.align,
                positionTwips: tab.positionTwips,
              })),
            };
          }
        }
        const defaults = defaultDocSizes(controller.session.model);
        propsRef.current.onInfo({
          ready: true,
          formatting: fmt,
          currentPage,
          pageCount,
          words: wordCount(v.state.doc),
          headings: collectHeadings(controller.session, controller.layout),
          ruler,
          hfEditing: hfEditingRef.current,
          findTotal: find?.total ?? 0,
          findActive: find?.active ?? 0,
          docDefaults: defaults,
          pageSetup: pageSetupOf(controller.session.model),
          pageWidthPx: controller.sheets.pages[0]?.page.widthPx ?? 0,
        });
      };
      ctl.refreshInfo = refreshInfo;

      const measureAnchors = () => {
        if (!controller) return;
        const c = controller;
        const canvas = c.rootEl.querySelector('.word-canvas') as HTMLElement | null;
        if (!canvas) return;
        const canvasRect = canvas.getBoundingClientRect();
        const z = zoomRef.current || 1;
        const overlays: AnchorOverlay[] = [];
        const sel = c.view.state.selection;
        const selectedId = sel instanceof NodeSelection && sel.node.type.name === 'image' ? (sel.node.attrs.id as string) : '';
        c.view.state.doc.descendants((node) => {
          if (node.type.name !== 'image' || node.attrs.placement !== 'anchor') return;
          const id = typeof node.attrs.id === 'string' ? node.attrs.id : '';
          if (!id) return;
          const marker = c.rootEl.querySelector(`[data-anchor-id="${id}"]`) as HTMLElement | null;
          if (!marker) return;
          const markerRect = marker.getBoundingClientRect();
          const markerY = (markerRect.top - canvasRect.top) / z;
          const pages = c.sheets.pages;
          if (pages.length === 0) return;
          let page = pages.find((pg) => markerY >= pg.sheetTop && markerY < pg.sheetTop + pg.page.heightPx);
          if (!page) {
            page = pages.reduce((best, pg) =>
              Math.abs(pg.sheetTop - markerY) < Math.abs(best.sheetTop - markerY) ? pg : best,
            pages[0]!);
          }
          const relH = typeof node.attrs.relativeFromH === 'string' ? node.attrs.relativeFromH : 'margin';
          const relV = typeof node.attrs.relativeFromV === 'string' ? node.attrs.relativeFromV : 'margin';
          const xIn = Number(node.attrs.xIn) || 0;
          const yIn = Number(node.attrs.yIn) || 0;
          const widthPx = (Number(node.attrs.widthIn) || 1) * 96;
          const heightPx = (Number(node.attrs.heightIn) || 1) * 96;
          let left: number;
          let top: number;
          if (relV === 'paragraph') {
            left = page.sheetLeft + (relH === 'page' ? 0 : page.leftMarginPx) + xIn * 96;
            top = markerY + yIn * 96;
          } else {
            left = page.sheetLeft + (relH === 'page' ? 0 : page.leftMarginPx) + xIn * 96;
            top = page.sheetTop + (relV === 'page' ? 0 : page.topMarginPx) + yIn * 96;
          }
          const crop = (node.attrs.crop as { left?: number; top?: number; right?: number; bottom?: number } | null) ?? {};
          overlays.push({
            id,
            src: typeof node.attrs.src === 'string' ? node.attrs.src : '',
            left,
            top,
            widthPx,
            heightPx,
            rotationDeg: Number(node.attrs.rotationDeg) || 0,
            crop: { left: crop.left ?? 0, top: crop.top ?? 0, right: crop.right ?? 0, bottom: crop.bottom ?? 0 },
            alt: typeof node.attrs.alt === 'string' ? node.attrs.alt : '',
            selected: id === selectedId,
            wrap: typeof node.attrs.wrap === 'string' ? node.attrs.wrap : 'square',
          });
        });
        setAnchors(overlays);
      };
      ctl.measureAnchors = measureAnchors;

      const calibrate = (iteration: number) => {
        if (!controller) return;
        const c = controller;
        const v = c.view;
        const canvas = c.rootEl.querySelector('.word-canvas') as HTMLElement | null;
        if (!canvas || c.sheets.pages.length === 0) return;
        const canvasRect = canvas.getBoundingClientRect();
        const z = zoomRef.current || 1;
        const toLocalY = (y: number): number => (y - canvasRect.top) / z;
        const pages = c.sheets.pages;
        const docNow = v.state.doc;
        const firstPos = firstTextPosition(docNow);
        if (firstPos !== null) {
          try {
            const coords = v.coordsAtPos(firstPos, 1);
            const cur = toLocalY(coords.top);
            const target = pages[0]!.sheetTop + pages[0]!.topMarginPx;
            const delta = target - cur;
            if (Number.isFinite(delta) && Math.abs(delta) > 0.5) {
              const curPad = Number.parseFloat(v.dom.style.paddingTop || '0') || 0;
              const nextPad = Math.max(0, curPad + delta);
              v.dom.style.paddingTop = `${nextPad}px`;
            }
          } catch {
            // ignore measurement outside the document
          }
        }

        let cumulative = 0;
        let changed = false;
        let relocated = false;
        const nextGaps = c.gaps.map((gap) => ({ ...gap }));
        const gapEls = canvas.querySelectorAll<HTMLElement>('.word-page-gap');
        for (let i = 0; i < nextGaps.length; i += 1) {
          const gap = nextGaps[i]!;
          const geom = pages[gap.pageIndex];
          const prevGeom = pages[gap.pageIndex - 1];
          const el = gapEls[i] ?? null;
          if (!geom || !el) continue;
          const tableRow = el.parentElement?.tagName === 'TD' ? el.closest('tr') : null;
          // If a table row before this gap already overflowed into the previous sheet's bottom margin,
          // pull the page gap back to the first overflowing row (or before the table) so no row sits in the footer.
          if (gap.inTable && tableRow && prevGeom && !relocated) {
            const prevRow = tableRow.previousElementSibling as HTMLElement | null;
            const prevContentBottom = prevGeom.sheetTop + prevGeom.page.heightPx - prevGeom.bottomMarginPx;
            if (prevRow && toLocalY(prevRow.getBoundingClientRect().bottom) + cumulative > prevContentBottom + 4) {
              const tableEl = tableRow.closest('table');
              if (tableEl) {
                const realRows = [...tableEl.querySelectorAll('tr')].filter(
                  (r) => !r.classList.contains('word-page-gap-row'),
                );
                const overIdx = realRows.findIndex(
                  (r) => toLocalY(r.getBoundingClientRect().bottom) + cumulative > prevContentBottom + 4,
                );
                if (overIdx >= 0) {
                  try {
                    const at = docNow.resolve(Math.max(0, Math.min(gap.pos, docNow.content.size)));
                    for (let depth = at.depth; depth > 0; depth -= 1) {
                      const tNode = at.node(depth);
                      if (tNode.type.name === 'table') {
                        const tablePos = at.before(depth);
                        const tableId = typeof tNode.attrs.id === 'string' ? tNode.attrs.id : 'tbl';
                        if (overIdx === 0) {
                          gap.pos = tablePos;
                          gap.inTable = false;
                          gap.key = `t:${gap.pageIndex}:${tableId}:start`;
                          relocated = true;
                        } else {
                          let off = 0;
                          let targetPos = gap.pos;
                          tNode.forEach((rNode, _o, idx) => {
                            if (idx === overIdx) targetPos = tablePos + 1 + off;
                            off += rNode.nodeSize;
                          });
                          if (targetPos < gap.pos) {
                            gap.pos = targetPos;
                            gap.key = `t:${gap.pageIndex}:${tableId}:r${overIdx}`;
                            relocated = true;
                          }
                        }
                        break;
                      }
                    }
                  } catch {
                    // ignore unresolved position
                  }
                }
              }
            }
          }
          // Where the first content after this gap currently starts, measured in the DOM rather
          // than through coordsAtPos (which cannot resolve table-row boundaries): a split
          // paragraph's continuation line starts at the widget's own bottom, a new paragraph's
          // first line at its border-box top plus its margin (the engine suppresses space-before
          // at the top of a page, so the line — not the paragraph box — is the target), and a
          // table row after the row the gap sits in.
          let curTop: number;
          const next = el.nextElementSibling as HTMLElement | null;
          if (tableRow) {
            const nextRow = tableRow.nextElementSibling;
            curTop = nextRow ? nextRow.getBoundingClientRect().top : el.getBoundingClientRect().bottom;
          } else if (next && next.tagName === 'P') {
            const marginTop = Number.parseFloat(getComputedStyle(next).marginTop) || 0;
            curTop = next.getBoundingClientRect().top + marginTop;
          } else {
            curTop = el.getBoundingClientRect().bottom;
          }
          const local = toLocalY(curTop);
          if (!Number.isFinite(local)) continue;
          const target = geom.sheetTop + geom.topMarginPx;
          const delta = target - (local + cumulative);
          const oldHeight = gap.height;
          const newHeight = Math.max(0, Math.round((oldHeight + delta) * 100) / 100);
          const applied = newHeight - oldHeight;
          cumulative += applied;
          gap.height = newHeight;
          if (Math.abs(delta) > 0.5) changed = true;
        }
        c.gaps = nextGaps;
        c.gapHeights = new Map(nextGaps.map((g) => [g.key, g.height]));
        const nextMasks: Record<number, { top: number; height: number; background: string }> = {};
        nextGaps.forEach((gap, i) => {
          const el = gapEls[i];
          if (!el) return;
          if (!relocated && changed) el.style.height = `${gap.height}px`;
          if (gap.inTable) {
            const prevGeom = pages[gap.pageIndex - 1];
            const nextGeom = pages[gap.pageIndex];
            const tableRow = el.closest('tr');
            const prevRow = tableRow?.previousElementSibling as HTMLElement | null;
            if (prevGeom && nextGeom && prevRow) {
              const prevSheetBottom = prevGeom.sheetTop + prevGeom.page.heightPx;
              const prevRowBottom = toLocalY(prevRow.getBoundingClientRect().bottom);
              const maskTop = Math.min(prevSheetBottom - prevGeom.bottomMarginPx, prevRowBottom);
              const maskBottom = nextGeom.sheetTop + nextGeom.topMarginPx;
              const toGapPx = Math.max(0, prevSheetBottom - maskTop);
              const gapEndPx = toGapPx + WORD_SHEET_GAP;
              nextMasks[gap.pageIndex - 1] = {
                top: maskTop,
                height: Math.max(0, maskBottom - maskTop),
                background: `linear-gradient(to bottom, var(--lb-paper) 0px, var(--lb-paper) ${toGapPx}px, var(--lb-bg) ${toGapPx}px, var(--lb-bg) ${gapEndPx}px, var(--lb-paper) ${gapEndPx}px, var(--lb-paper) 100%)`,
              };
            }
          }
        });
        setGapMasks((prev) => {
          const keys = Object.keys(nextMasks);
          if (keys.length === Object.keys(prev).length && keys.every((k) => {
            const a = prev[Number(k)];
            const b = nextMasks[Number(k)];
            return a && b && Math.abs(a.top - b.top) < 0.5 && Math.abs(a.height - b.height) < 0.5;
          })) return prev;
          return nextMasks;
        });
        if (changed || relocated) {
          for (const g of nextGaps) c.gapHeights.set(g.key, g.height);
          v.updateState(withGapSpecs(v.state, nextGaps, c.sections));
        }
        if ((changed || relocated) && iteration < 4) {
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => controller?.calibrate(iteration + 1));
          }
        } else {
          measureAnchors();
        }
      };
      ctl.calibrate = calibrate;
      ctl.scheduleCalibrate = scheduleCalibrate;

      const refreshLayout = () => {
        if (!controller) return;
        const c = controller;
        c.layout = c.session.paginate({ measurer: c.measurer });
        c.sheets = sheetLayoutFor(c.layout, c.session.model);
        c.gaps = computeGapSpecs(c.layout, c.view.state.doc, c.gapHeights);
        c.sections = computeSectionSpecs(c.view.state.doc, c.sheets, c.session.model);
        c.view.updateState(withGapSpecs(c.view.state, c.gaps, c.sections));
        setLayoutState(c.layout);
        setSheetsState(c.sheets);
        scheduleCalibrate();
        refreshInfo();
      };
      ctl.refreshLayout = refreshLayout;

      const runCommand = (command: EditorCommand): unknown => {
        if (!controller || !view) return undefined;
        const c = controller;
        const v = c.view;
        const outcome = executeCommand(command, c, v);
        // Word keeps the caret in the text after every chrome command: a ribbon click never
        // strands the next keystroke (or Ctrl+Z) on the button that was clicked. Header and
        // footer editing is the one exception — its textarea takes the focus itself.
        if (command.type !== 'focus' && command.type !== 'editHeader' && command.type !== 'editFooter') {
          v.focus();
        }
        return outcome;
      };

      const executeCommand = (command: EditorCommand, c: Controller, v: EditorView): unknown => {
        switch (command.type) {
          case 'focus':
            v.focus();
            return true;
          case 'undo':
            return runUndo(v);
          case 'redo':
            return runRedo(v);
          case 'runStyle':
            return applyRunStyle(v, command.patch);
          case 'align':
            return setParagraphAlign(v, command.align);
          case 'lineSpacing':
            return setLineSpacing(v, command.line);
          case 'spaceAfter':
            return setSpaceAfter(v, command.pt);
          case 'indentBy':
            return indentBy(v, command.deltaTwips);
          case 'setRuler':
            return setRulerValue(v, command.key, command.twips);
          case 'addTab':
            return addTabStop(v, command.positionTwips);
          case 'moveTab':
            return moveTabStop(v, command.fromTwips, command.toTwips);
          case 'removeTab':
            return removeTabStop(v, command.positionTwips);
          case 'preset':
            return applyStylePreset(v, command.preset);
          case 'toggleList':
            return toggleList(v, command.kind);
          case 'listLevel':
            return changeListLevel(v, command.delta);
          case 'pageBreak':
            return insertPageBreak(v);
          case 'insertTable':
            return insertTableCommand(v, command.rows, command.cols);
          case 'insertImageFile': {
            void (async () => {
              try {
                const prepared = await prepareImageFile(c.session, command.file);
                const id = insertImageCommand(v, {
                  src: prepared.dataUrl,
                  dataUrl: prepared.dataUrl,
                  mediaPath: null,
                  widthIn: prepared.widthIn,
                  heightIn: prepared.heightIn,
                  alt: prepared.name,
                  placement: 'inline',
                  xIn: 0,
                  yIn: 0,
                  relativeFromH: 'margin',
                  relativeFromV: 'margin',
                  wrap: 'square',
                  rotationDeg: 0,
                  crop: null,
                  borderColor: null,
                  borderWidthPt: null,
                });
                selectImageById(v, id);
                refreshInfo();
              } catch (reason) {
                propsRef.current.onError(reason instanceof Error ? reason.message : String(reason));
              }
            })();
            return undefined;
          }
          case 'tableAddRow':
            return tableAddRow(v, command.where);
          case 'tableDeleteRow':
            return tableDeleteRow(v);
          case 'tableAddColumn':
            return tableAddColumn(v, command.where);
          case 'tableDeleteColumn':
            return tableDeleteColumn(v);
          case 'tableDelete':
            return tableDelete(v);
          case 'tableMerge':
            return tableMergeCells(v);
          case 'tableSplit':
            return tableSplitCell(v);
          case 'tableToggleHeader':
            return toggleHeaderRow(v);
          case 'tableSetFill':
            return setTableCellFill(v, command.fill);
          case 'imageUpdate':
            return updateSelectedImage(v, command.patch);
          case 'imageDelete':
            return deleteSelectedImage(v);
          case 'selectImage':
            return selectImageById(v, command.id);
          case 'imageById':
            return updateImageById(v, command.id, command.patch, { addToHistory: true });
          case 'pageSetup': {
            const sec = c.session.model.section;
            if (command.patch.paper) sec.paper = command.patch.paper;
            if (command.patch.orientation) sec.orientation = command.patch.orientation;
            if (command.patch.marginPreset) {
              sec.margins = { ...DOCX_MARGIN_PRESETS[command.patch.marginPreset] };
            }
            if (command.patch.margins) {
              sec.margins = { ...(sec.margins ?? DEFAULT_DOCX_MARGINS), ...command.patch.margins };
            }
            c.refreshLayout();
            return true;
          }
          case 'setMargin': {
            const sec = c.session.model.section;
            const margins = { ...(sec.margins ?? DEFAULT_DOCX_MARGINS) };
            if (command.side === 'left') margins.leftTwips = Math.max(144, Math.round(command.twips));
            else margins.rightTwips = Math.max(144, Math.round(command.twips));
            sec.margins = margins;
            c.refreshLayout();
            return true;
          }
          case 'editHeader':
            activateHfRef.current('header', Math.min(pageRef.current, Math.max(0, c.layout.pages.length - 1)));
            return true;
          case 'editFooter':
            activateHfRef.current('footer', Math.min(pageRef.current, Math.max(0, c.layout.pages.length - 1)));
            return true;
          case 'insertPageNumber': {
            const pageIndex = Math.min(pageRef.current, Math.max(0, c.layout.pages.length - 1));
            const page = c.layout.pages[pageIndex];
            if (!page) return false;
            const specs = sectionSpecsOf(c.session);
            const spec = specs[Math.min(page.sectionIndex, specs.length - 1)];
            if (!spec) return false;
            const firstInSection = c.layout.pages.findIndex((p) => p.sectionIndex === page.sectionIndex) === pageIndex;
            const slot: 'default' | 'firstPage' | 'evenPage' = spec.differentFirstPage && firstInSection ? 'firstPage' : 'default';
            const existing = hfParagraphs(spec, 'footer', slot);
            if (existing.some((p) => p.runs.some((r) => r.field))) return true;
            if (existing.length === 0) {
              setHfParagraphs(spec, 'footer', slot, [
                {
                  kind: 'paragraph',
                  id: `hf-footer-${page.sectionIndex}-${slot}-pagenum`,
                  runs: [
                    { text: 'Page ' },
                    { text: '', field: 'PAGE' },
                    { text: ' of ' },
                    { text: '', field: 'NUMPAGES' },
                  ],
                  style: { align: 'center' },
                },
              ]);
            } else {
              const updated = existing.map((p, i) =>
                i === existing.length - 1
                  ? { ...p, runs: [...p.runs, { text: ' ' }, { text: '', field: 'PAGE' as const }] }
                  : p,
              );
              setHfParagraphs(spec, 'footer', slot, updated);
            }
            c.refreshLayout();
            return true;
          }
          case 'toggleFirstPageHeader': {
            const pageIndex = Math.min(pageRef.current, Math.max(0, c.layout.pages.length - 1));
            const page = c.layout.pages[pageIndex];
            if (!page) return false;
            const specs = sectionSpecsOf(c.session);
            const spec = specs[Math.min(page.sectionIndex, specs.length - 1)];
            if (!spec) return false;
            if (spec.differentFirstPage) {
              delete spec.differentFirstPage;
            } else {
              spec.differentFirstPage = true;
              if (!spec.headers?.firstPage) setHfParagraphs(spec, 'header', 'firstPage', []);
              if (!spec.footers?.firstPage) setHfParagraphs(spec, 'footer', 'firstPage', []);
            }
            c.refreshLayout();
            return true;
          }
          default:
            return false;
        }
      };
      ctl.run = runCommand;

      view = new EditorView(mount, {
        state: initialGapState,
        editable: () => editableRef.current,
        attributes: {
          class: 'word-flow-doc',
          spellcheck: 'false',
          autocapitalize: 'off',
          autocorrect: 'off',
        },
        nodeViews: {
          image: (node) => {
            const dom = document.createElement('span');
            dom.className = 'word-image-node';
            dom.contentEditable = 'false';
            updateImageNodeDom(dom, node);
            return {
              dom,
              update(nextNode) {
                if (nextNode.type.name !== 'image') return false;
                updateImageNodeDom(dom, nextNode);
                return true;
              },
              ignoreMutation: () => true,
            };
          },
        },
        dispatchTransaction(tr) {
          if (!controller || !view) return;
          const c = controller;
          let next = view.state.apply(tr);
          if (tr.docChanged) {
            const base = c.session.model;
            const model = modelFromPm(next.doc, base);
            c.session.replaceModel(model);
            c.layout = c.session.paginate({ measurer: c.measurer });
            c.sheets = sheetLayoutFor(c.layout, c.session.model);
            const gaps = computeGapSpecs(c.layout, next.doc, c.gapHeights);
            c.gaps = gaps;
            c.sections = computeSectionSpecs(next.doc, c.sheets, c.session.model);
            next = withGapSpecs(next, gaps, c.sections);
          }
          view.updateState(next);
          if (tr.docChanged) {
            setLayoutState(c.layout);
            setSheetsState(c.sheets);
            scheduleCalibrate();
            refreshInfo();
            propsRef.current.onChange?.();
          } else if (tr.selectionSet || tr.getMeta(editorFindKey)) {
            refreshInfo();
            if (tr.selectionSet) scheduleCalibrate();
            if (tr.getMeta(editorFindKey)) {
              const activeView: EditorView = view;
              requestAnimationFrame(() => scrollToActiveHit(activeView));
            }
          }
        },
      });
      // `view` is assigned synchronously by the EditorView constructor.
      const createdView = view;
      ctl.view = createdView;
      controller = ctl;
      controllerRef.current = ctl;

      // Apply the initial gap and section decorations after the view exists.
      ctl.gaps = computeGapSpecs(ctl.layout, createdView.state.doc, ctl.gapHeights);
      ctl.sections = computeSectionSpecs(createdView.state.doc, ctl.sheets, ctl.session.model);
      createdView.updateState(withGapSpecs(createdView.state, ctl.gaps, ctl.sections));
      setLayoutState(ctl.layout);
      setSheetsState(ctl.sheets);
      setReady(true);
      refreshInfo();
      scheduleCalibrate();

      return () => {
        alive = false;
        if (controller === controllerRef.current) controllerRef.current = null;
        createdView.destroy();
      };
    };

    let dispose: (() => void) | undefined;
    void build().then((maybeCleanup) => {
      if (!alive) {
        if (typeof maybeCleanup === 'function') maybeCleanup();
      } else if (typeof maybeCleanup === 'function') {
        dispose = maybeCleanup;
      }
    });
    return () => {
      alive = false;
      dispose?.();
      dispose = undefined;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  // Keep selection formatting info in sync with header/footer editing state changes.
  useEffect(() => {
    controllerRef.current?.refreshInfo();
  }, [hfEditing]);

  // Track the current page from scroll position.
  useEffect(() => {
    const stage = scrollRef.current;
    if (!stage || !ready) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const root = rootRef.current;
      if (!root) return;
      const stageRect = stage.getBoundingClientRect();
      const sheets = root.querySelectorAll<HTMLElement>('.word-sheet');
      let best = 0;
      sheets.forEach((sheet, index) => {
        const r = sheet.getBoundingClientRect();
        if (r.top - stageRect.top <= 110) best = index;
      });
      if (best !== pageRef.current) {
        pageRef.current = best;
        controllerRef.current?.refreshInfo();
      }
    };
    const onScroll = () => {
      if (frame === 0) frame = requestAnimationFrame(measure);
    };
    stage.addEventListener('scroll', onScroll, { passive: true });
    measure();
    return () => {
      stage.removeEventListener('scroll', onScroll);
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  }, [ready, scrollRef, layoutState]);

  // On zoom changes, sheet and flow coordinates scale together; refresh anchors after the layout settles.
  useEffect(() => {
    if (!ready) return;
    const id = requestAnimationFrame(() => controllerRef.current?.calibrate(0));
    return () => cancelAnimationFrame(id);
  }, [zoom, ready]);

  useImperativeHandle(
    ref,
    () => ({
      run(command: EditorCommand) {
        return controllerRef.current?.run(command);
      },
      focus() {
        controllerRef.current?.view.focus();
      },
      setFind(query: string) {
        const ctl = controllerRef.current;
        if (!ctl) return { total: 0, active: 0 };
        const state = setFindQuery(ctl.view, query);
        ctl.refreshInfo();
        return { total: state.total, active: state.active };
      },
      stepFind(direction: 1 | -1) {
        const ctl = controllerRef.current;
        if (!ctl) return { total: 0, active: 0 };
        const state = stepEditorHit(ctl.view, direction);
        ctl.refreshInfo();
        return { total: state.total, active: state.active };
      },
      scrollToPage(pageIndex: number) {
        const root = rootRef.current;
        const sheet = root?.querySelectorAll<HTMLElement>('.word-sheet')[pageIndex];
        sheet?.scrollIntoView({ block: 'start', behavior: 'smooth' });
        pageRef.current = pageIndex;
        controllerRef.current?.refreshInfo();
      },
      refreshInfo() {
        controllerRef.current?.refreshInfo();
      },
    }),
    [],
  );

  const pages = sheetsState?.pages ?? [];
  const hfLinesFor = (page: DocxPageBox, prefix: 'hdr-' | 'ftr-') =>
    layoutState
      ? page.lines.filter((line) => line.blockId.startsWith(prefix))
      : [];

  const startAnchorResize = (event: ReactPointerEvent<HTMLSpanElement>, anchor: AnchorOverlay, mode: 'resize' | 'rotate') => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    const ctl = controllerRef.current;
    if (!ctl) return;
    const z = zoomRef.current || 1;
    const startX = event.clientX;
    const startY = event.clientY;
    const hit = findAnchorAttrs(ctl.view.state.doc, anchor.id);
    if (!hit) return;
    const startW = Number(hit.widthIn) || 1;
    const startH = Number(hit.heightIn) || 1;
    const startRot = Number(hit.rotationDeg) || 0;
    const onMove = (moveEvent: PointerEvent) => {
      if (mode === 'resize') {
        const dx = (moveEvent.clientX - startX) / z / 96;
        const dy = (moveEvent.clientY - startY) / z / 96;
        const ratio = startH / Math.max(0.01, startW);
        const nextW = Math.max(0.2, startW + dx);
        const nextH = Math.max(0.2, Math.abs(dy) > Math.abs(dx * ratio) ? startH + dy : nextW * ratio);
        ctl.run({
          type: 'imageById',
          id: anchor.id,
          patch: { widthIn: Math.round(nextW * 100) / 100, heightIn: Math.round(nextH * 100) / 100 },
        });
      } else {
        const dy = moveEvent.clientY - startY;
        ctl.run({ type: 'imageById', id: anchor.id, patch: { rotationDeg: Math.round(startRot + dy * 0.5) } });
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      ctl.measureAnchors();
      ctl.refreshInfo();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div className="word-editor" ref={rootRef} style={{ zoom }}>
      <div
        className="word-canvas"
        style={{
          width: sheetsState?.canvasWidth ?? 800,
          height: Math.max(sheetsState?.canvasHeight ?? 0, 200),
        }}
      >
        {sheetsState && layoutState && (
          <div className="word-sheets" aria-hidden="false">
            {pages.map((geom, pageIndex) => {
              const page = geom.page;
              const headerLines = hfLinesFor(page, 'hdr-');
              const footerLines = hfLinesFor(page, 'ftr-');
              const editingHere = hfEditing && hfEditing.pageIndex === pageIndex ? hfEditing : null;
              const headerTop =
                headerLines[0]?.yPx ??
                engineTwipsToPx(page.margins.headerTwips ?? 720);
              const footerTop =
                footerLines[0]?.yPx ??
                page.heightPx - engineTwipsToPx(page.margins.footerTwips ?? 720) - 24;
              return (
                <div
                  key={`${pageIndex}-${page.sectionIndex}-${page.widthPx}`}
                  className="word-sheet"
                  data-page-index={pageIndex}
                  style={{
                    left: geom.sheetLeft,
                    top: geom.sheetTop,
                    width: page.widthPx,
                    height: page.heightPx,
                  }}
                >
                  <div className="word-hf-layer">
                    {headerLines.map((line, i) => (
                      <div
                        key={`h-${i}`}
                        className="word-hf-line"
                        style={{
                          left: line.xPx,
                          top: line.yPx,
                          width: line.widthPx,
                          height: line.heightPx,
                          lineHeight: `${line.heightPx}px`,
                          textAlign: line.align === 'justify' ? 'left' : (line.align as CSSProperties['textAlign']),
                        }}
                      >
                        {line.runs.map((run, ri) => (
                          <span key={ri} style={runSliceSpanStyle(run as unknown as Record<string, unknown>)}>
                            {run.text}
                          </span>
                        ))}
                      </div>
                    ))}
                    {footerLines.map((line, i) => (
                      <div
                        key={`f-${i}`}
                        className="word-hf-line"
                        style={{
                          left: line.xPx,
                          top: line.yPx,
                          width: line.widthPx,
                          height: line.heightPx,
                          lineHeight: `${line.heightPx}px`,
                          textAlign: line.align === 'justify' ? 'left' : (line.align as CSSProperties['textAlign']),
                        }}
                      >
                        {line.runs.map((run, ri) => (
                          <span key={ri} style={runSliceSpanStyle(run as unknown as Record<string, unknown>)}>
                            {run.text}
                          </span>
                        ))}
                      </div>
                    ))}
                  </div>

                  {editable && (
                    <>
                      <div
                        className="word-hf-zone word-hf-zone-top"
                        title="Double-click to edit header"
                        style={{ height: Math.max(20, Math.min(geom.topMarginPx, headerTop + 28)) }}
                        onDoubleClick={(event) => {
                          event.stopPropagation();
                          activateHf('header', pageIndex);
                        }}
                      />
                      <div
                        className="word-hf-zone word-hf-zone-bottom"
                        title="Double-click to edit footer"
                        style={{ height: Math.max(20, Math.min(geom.bottomMarginPx, page.heightPx - footerTop + 8)) }}
                        onDoubleClick={(event) => {
                          event.stopPropagation();
                          activateHf('footer', pageIndex);
                        }}
                      />
                    </>
                  )}

                  {editingHere && (
                    <textarea
                      ref={hfInputRef}
                      className="word-hf-editor"
                      aria-label={`Edit ${editingHere.kind}`}
                      value={hfValue}
                      style={{
                        left: geom.leftMarginPx,
                        top: editingHere.kind === 'header' ? Math.max(4, headerTop - 3) : Math.max(4, footerTop - 3),
                        width: Math.max(80, geom.contentWidthPx),
                      }}
                      onChange={(event) => setHfValue(event.target.value)}
                      onBlur={(event) => commitHf(event.target.value)}
                      onKeyDown={(event) => {
                        event.stopPropagation();
                        if (event.key === 'Escape') {
                          event.preventDefault();
                          setHfEditing(null);
                          hfEditingRef.current = null;
                          return;
                        }
                        if (event.key === 'Enter' && !event.shiftKey) {
                          event.preventDefault();
                          commitHf(event.currentTarget.value);
                        }
                      }}
                    />
                  )}
                </div>
              );
            })}
            {/* mask any table rowspan borders in the bottom/top margins and inter-sheet gap */}
            {pages.slice(1).map((geom, i) => {
              const prev = pages[i]!;
              const top = prev.sheetTop + prev.page.heightPx - prev.bottomMarginPx;
              const botH = prev.bottomMarginPx;
              const gapEnd = botH + WORD_SHEET_GAP;
              const totalH = botH + WORD_SHEET_GAP + geom.topMarginPx;
              const left = Math.min(prev.sheetLeft, geom.sheetLeft) + 1;
              const width = Math.max(prev.page.widthPx, geom.page.widthPx) - 2;
              const override = gapMasks[i];
              return (
                <div
                  key={`mask-${i}`}
                  className="word-gap-mask"
                  data-mask-for={i}
                  aria-hidden="true"
                  style={{
                    left,
                    top: override ? override.top : top,
                    width,
                    height: override ? override.height : totalH,
                    background: override
                      ? override.background
                      : `linear-gradient(to bottom, var(--lb-paper) 0px, var(--lb-paper) ${botH}px, var(--lb-bg) ${botH}px, var(--lb-bg) ${gapEnd}px, var(--lb-paper) ${gapEnd}px, var(--lb-paper) 100%)`,
                  }}
                />
              );
            })}
            {/* the break between two sheets says so, the way a stack of paper does */}
            {pages.slice(1).map((_geom, i) => {
              const prev = pages[i]!;
              return (
                <div
                  key={`break-${i}`}
                  className="word-break-label"
                  style={{ top: prev.sheetTop + prev.page.heightPx + WORD_SHEET_GAP / 2 }}
                >
                  Page {i + 2}
                </div>
              );
            })}
          </div>
        )}

        <div className="word-flow-host" ref={mountRef} />

        <div className="word-anchors-layer">
            {anchors.map((anchor) => (
              <div
                key={anchor.id}
                className={`word-anchor-img${anchor.selected ? ' is-selected' : ''}${anchor.wrap === 'behind' ? ' is-behind' : ''}`}
                data-anchor-overlay={anchor.id}
                style={{
                  left: anchor.left,
                  top: anchor.top,
                  width: anchor.widthPx,
                  height: anchor.heightPx,
                  transform: anchor.rotationDeg ? `rotate(${anchor.rotationDeg}deg)` : undefined,
                }}
                onPointerDown={(event) => {
                  if (!editableRef.current || event.button !== 0) return;
                  event.stopPropagation();
                  event.preventDefault();
                  const ctl = controllerRef.current;
                  if (!ctl) return;
                  ctl.run({ type: 'selectImage', id: anchor.id });
                  const startX = event.clientX;
                  const startY = event.clientY;
                  const origX = anchor.left;
                  const origY = anchor.top;
                  void origX;
                  void origY;
                  const nodeHit = findAnchorAttrs(ctl.view.state.doc, anchor.id);
                  if (!nodeHit) return;
                  const startXIn = Number(nodeHit.xIn) || 0;
                  const startYIn = Number(nodeHit.yIn) || 0;
                  const z = zoomRef.current || 1;
                  const onMove = (moveEvent: PointerEvent) => {
                    const dx = (moveEvent.clientX - startX) / z / 96;
                    const dy = (moveEvent.clientY - startY) / z / 96;
                    ctl.run({
                      type: 'imageById',
                      id: anchor.id,
                      patch: { xIn: Math.round((startXIn + dx) * 1000) / 1000, yIn: Math.round((startYIn + dy) * 1000) / 1000 },
                    });
                  };
                  const onUp = () => {
                    window.removeEventListener('pointermove', onMove);
                    window.removeEventListener('pointerup', onUp);
                    ctl.measureAnchors();
                    ctl.refreshInfo();
                  };
                  window.addEventListener('pointermove', onMove);
                  window.addEventListener('pointerup', onUp);
                }}
              >
                <div className="word-anchor-crop" style={{ width: '100%', height: '100%', position: 'relative', overflow: 'hidden' }}>
                  <img
                    src={anchor.src}
                    alt={anchor.alt}
                    draggable={false}
                    style={
                      anchor.crop.left || anchor.crop.top || anchor.crop.right || anchor.crop.bottom
                        ? cropImageStyle(anchor.crop)
                        : { width: '100%', height: '100%', display: 'block' }
                    }
                  />
                </div>
                {editable && anchor.selected && (
                  <>
                    <span
                      className="word-img-handle word-img-handle-resize"
                      title="Drag to resize"
                      onPointerDown={(event) => startAnchorResize(event, anchor, 'resize')}
                    />
                    <span
                      className="word-img-handle word-img-handle-rotate"
                      title="Drag to rotate"
                      onPointerDown={(event) => startAnchorResize(event, anchor, 'rotate')}
                    />
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      {!ready && <div className="word-editor-loading">Opening document…</div>}
    </div>
  );
});

/* ---------- view helpers outside the component ---------- */

function defaultDocSizes(model: { defaultFont?: string; defaultFontSizePt?: number }): { baseFont: string; baseSize: number } {
  return { baseFont: model.defaultFont ?? 'Calibri', baseSize: model.defaultFontSizePt ?? 11 };
}

function pageSetupOf(model: DocxEngineSession['model']): PageSetupInfo {
  const section = model.section;
  const margins = section.margins ?? DEFAULT_DOCX_MARGINS;
  let marginPreset: string | null = null;
  for (const [key, preset] of Object.entries(DOCX_MARGIN_PRESETS)) {
    if (
      preset.topTwips === margins.topTwips &&
      preset.bottomTwips === margins.bottomTwips &&
      preset.leftTwips === margins.leftTwips &&
      preset.rightTwips === margins.rightTwips
    ) {
      marginPreset = key;
      break;
    }
  }
  return {
    paper: typeof section.paper === 'string' ? section.paper : 'Custom',
    orientation: (section.orientation ?? 'portrait') as 'portrait' | 'landscape',
    marginPreset,
    differentFirstPage: Boolean(section.differentFirstPage),
  };
}

function findAnchorAttrs(doc: PMNode, id: string): Record<string, unknown> | null {
  let attrs: Record<string, unknown> | null = null;
  doc.descendants((node) => {
    if (attrs) return false;
    if (node.type.name === 'image' && node.attrs.id === id) {
      attrs = node.attrs as Record<string, unknown>;
      return false;
    }
    return true;
  });
  return attrs;
}
