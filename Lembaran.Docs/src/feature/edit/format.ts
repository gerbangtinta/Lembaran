import {
  resolvePaperSize,
  type DocxEngineSession,
  type DocxParagraphBlock,
  type DocxParagraphStyle,
  type DocxRunStyle,
} from '../../engine';

/** A place an edit applies to: one paragraph, one table cell, or a standalone image block. */
export type EditTarget =
  | { kind: 'paragraph'; blockId: string }
  | { kind: 'tableCell'; tableId: string; row: number; col: number }
  | { kind: 'image'; blockId: string };

export const DOCX_FONT_FAMILIES = ['Calibri', 'Arial', 'Helvetica', 'Times New Roman', 'Verdana'] as const;
export const DOCX_FONT_SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 22, 24, 28, 32, 36, 48] as const;
export const DOCX_HIGHLIGHTS = [
  { value: '', label: 'No highlight' },
  { value: 'yellow', label: 'Yellow' },
  { value: 'green', label: 'Green' },
  { value: 'cyan', label: 'Cyan' },
  { value: 'magenta', label: 'Magenta' },
  { value: 'blue', label: 'Blue' },
  { value: 'red', label: 'Red' },
  { value: 'darkBlue', label: 'Dark blue' },
  { value: 'darkGreen', label: 'Dark green' },
  { value: 'darkRed', label: 'Dark red' },
  { value: 'lightGray', label: 'Light gray' },
] as const;

export type StylePreset = 'normal' | 'title' | 'subtitle' | 'heading1' | 'heading2' | 'heading3';

const PRESETS: Record<StylePreset, { paragraph: Partial<DocxParagraphStyle>; run: Partial<DocxRunStyle> }> = {
  normal: {
    paragraph: { heading: undefined, styleId: undefined, keepNext: undefined, inherited: undefined },
    run: { fontSizePt: undefined, bold: undefined, italic: undefined, color: undefined, underline: undefined },
  },
  title: {
    paragraph: { heading: undefined, styleId: 'Title', keepNext: undefined, inherited: undefined },
    run: { fontSizePt: 24, bold: true, italic: undefined, color: '#1F2937' },
  },
  subtitle: {
    paragraph: { heading: undefined, styleId: 'Subtitle', keepNext: undefined, inherited: undefined },
    run: { fontSizePt: 13, bold: false, italic: true, color: '#5A6B7C' },
  },
  heading1: {
    paragraph: { heading: 1, styleId: 'Heading1', keepNext: true, inherited: undefined },
    run: { fontSizePt: 16, bold: true, color: '#1E3A8A' },
  },
  heading2: {
    paragraph: { heading: 2, styleId: 'Heading2', keepNext: true, inherited: undefined },
    run: { fontSizePt: 13, bold: true, color: '#1E3A8A' },
  },
  heading3: {
    paragraph: { heading: 3, styleId: 'Heading3', keepNext: true, inherited: undefined },
    run: { fontSizePt: 12, bold: true, color: '#334155' },
  },
};

/** Every paragraph a selection touches (one paragraph, or all paragraphs of a table cell). */
export function paragraphsForTarget(session: DocxEngineSession, target: EditTarget | null): DocxParagraphBlock[] {
  if (!target) return [];
  if (target.kind === 'paragraph') {
    const p = session.findParagraph(target.blockId);
    return p ? [p] : [];
  }
  if (target.kind === 'tableCell') {
    const table = session.getTable(target.tableId);
    return table?.rows[target.row]?.cells[target.col]?.paragraphs ?? [];
  }
  return [];
}

export function applyRunStyle(session: DocxEngineSession, target: EditTarget | null, patch: Partial<DocxRunStyle>): boolean {
  const paragraphs = paragraphsForTarget(session, target);
  let changed = false;
  for (const p of paragraphs) changed = session.updateAllRunsStyle(p.id, patch) || changed;
  return changed;
}

export function applyParagraphStyle(
  session: DocxEngineSession,
  target: EditTarget | null,
  patch: Partial<DocxParagraphStyle>,
): boolean {
  const paragraphs = paragraphsForTarget(session, target);
  let changed = false;
  for (const p of paragraphs) changed = session.updateParagraphStyle(p.id, patch) || changed;
  return changed;
}

export function applyStylePreset(session: DocxEngineSession, target: EditTarget | null, preset: StylePreset): boolean {
  const paragraphs = paragraphsForTarget(session, target);
  const def = PRESETS[preset];
  let changed = false;
  for (const p of paragraphs) {
    session.updateParagraphStyle(p.id, def.paragraph);
    // Keys set to `undefined` in the patch delete the explicit property; inherited run defaults
    // were already dropped with `inherited: undefined` above.
    changed = session.updateAllRunsStyle(p.id, def.run) || changed;
  }
  return changed;
}

/** Write edited text into a selection's paragraph or table cell. */
export function setTargetText(session: DocxEngineSession, target: EditTarget, text: string): boolean {
  if (target.kind === 'paragraph') return session.setParagraphText(target.blockId, text);
  if (target.kind === 'tableCell') return session.setCellText(target.tableId, target.row, target.col, text);
  return false;
}

/** Plain text of the paragraph a text edit will change. */
export function targetText(session: DocxEngineSession, target: EditTarget): string {
  if (target.kind === 'paragraph') {
    return session.findParagraph(target.blockId)?.runs.map((r) => r.text).join('') ?? '';
  }
  if (target.kind === 'tableCell') {
    const table = session.getTable(target.tableId);
    const paragraph = table?.rows[target.row]?.cells[target.col]?.paragraphs[0];
    return paragraph?.runs.map((r) => r.text).join('') ?? '';
  }
  return '';
}

/** Index of the block that follows the selection, where a newly inserted table or image lands. */
export function insertionIndex(session: DocxEngineSession, target: EditTarget | null): number {
  if (!target) return session.model.blocks.length;
  const anchorId = target.kind === 'paragraph' || target.kind === 'image' ? target.blockId : target.tableId;
  const index = session.blockIndex(anchorId);
  return index >= 0 ? index + 1 : session.model.blocks.length;
}

export interface PreparedImage {
  dataUrl: string;
  widthIn: number;
  heightIn: number;
  name: string;
}

const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp']);

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolveFile, rejectFile) => {
    const reader = new FileReader();
    reader.onload = () => resolveFile(String(reader.result ?? ''));
    reader.onerror = () => rejectFile(new Error('The image could not be read.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Validate and normalise a picked picture for `DocxImageBlock`: keeps the original bytes as a
 * data URL (PNG/JPEG/GIF/WebP), measures the natural size, and scales it down to the text region.
 */
export async function prepareImageFile(
  session: DocxEngineSession,
  file: File,
  maxWidthIn?: number,
): Promise<PreparedImage> {
  const type = file.type.toLowerCase();
  if (!ALLOWED_IMAGE_TYPES.has(type)) {
    throw new Error('Only PNG, JPEG, GIF and WebP pictures can be placed in a Word document here.');
  }
  const dataUrl = await readFileAsDataUrl(file);
  const mime = type === 'image/jpg' ? 'image/jpeg' : type;
  const normalized = dataUrl.startsWith('data:image/') ? dataUrl : dataUrl.replace(/^data:[^;]+/, `data:${mime}`);
  const bitmap = await createImageBitmap(file).catch(() => null);
  const width = bitmap?.width ?? 480;
  const height = bitmap?.height ?? 320;
  bitmap?.close();
  const sz = resolvePaperSize(session.model.section);
  const margins = session.model.section.margins;
  const contentIn = (sz.widthTwips - (margins?.leftTwips ?? 1440) - (margins?.rightTwips ?? 1440)) / 1440;
  const capIn = Math.max(1, Math.min(maxWidthIn ?? contentIn, contentIn));
  const naturalIn = width / 96;
  const scale = naturalIn > capIn ? capIn / naturalIn : 1;
  return {
    dataUrl: normalized,
    widthIn: Math.round(width * scale * 96) / 96,
    heightIn: Math.round(height * scale * 96) / 96,
    name: file.name,
  };
}
