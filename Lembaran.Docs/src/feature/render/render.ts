import { loadStandardFonts } from '@lembaran/ui';
import {
  DocxEngineSession,
  createCanvasTextMeasurer,
  type DocxDocumentLayout,
  type TextMeasurer,
} from '../../engine';

export interface OpenedDocx {
  session: DocxEngineSession;
  layout: DocxDocumentLayout;
  measurer: TextMeasurer;
}

/**
 * Open a `.docx` into the canonical engine session and paginate it immediately.
 *
 * Fonts are warmed before the first measure: the canvas measurer breaks lines with the exact
 * faces the DOM will paint, so a substitute face that arrives late would shift every break.
 */
export async function openDocx(bytes: Uint8Array): Promise<OpenedDocx> {
  await loadStandardFonts().catch(() => undefined);
  const session = await DocxEngineSession.open(bytes);
  const measurer = createCanvasTextMeasurer();
  const layout = session.paginate({ measurer });
  return { session, layout, measurer };
}

/**
 * A brand-new blank document: one empty paragraph on a default A4 section. Fonts are warmed for the
 * same reason as `openDocx` — the measurer must see the exact faces the DOM will paint.
 */
export async function newBlankDocx(): Promise<OpenedDocx> {
  await loadStandardFonts().catch(() => undefined);
  const session = DocxEngineSession.create({
    blocks: [{ kind: 'paragraph', id: 'blank-para-1', runs: [{ text: '' }] }],
  });
  const measurer = createCanvasTextMeasurer();
  const layout = session.paginate({ measurer });
  return { session, layout, measurer };
}

/** Re-flow after an edit: unchanged paragraphs come back from the block layout cache. */
export function relayout(session: DocxEngineSession, measurer: TextMeasurer): DocxDocumentLayout {
  return session.paginate({ measurer });
}

/** Width of the first page in CSS pixels, used for fit-to-width zoom. */
export function layoutPageWidth(layout: DocxDocumentLayout | null): number {
  return layout?.pages[0]?.widthPx ?? 0;
}
