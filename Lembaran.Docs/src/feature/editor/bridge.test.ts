import { describe, expect, it } from 'vitest';
import { DocxEngineSession } from '../../engine';
import {
  buildPmDoc,
  loadImageSrcMap,
  modelFromPm,
  newNodeId,
  normalizePlugin,
  wordCount,
  wordSchema,
} from './index';
import { EditorState } from 'prosemirror-state';

const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=';

describe('ProseMirror ↔ DOCX engine model bridge', () => {
  it('round-trips paragraphs, runs, lists, tables and pictures through the schema', async () => {
    const session = DocxEngineSession.create({ defaultFont: 'Calibri', defaultFontSizePt: 11 });
    const p1 = session.insertParagraph(
      'Rich text',
      { align: 'center', spacing: { afterPt: 10 }, ruler: { leftIndentTwips: 360 } },
      { bold: true, color: '#C2410C', fontSizePt: 14 },
    );
    session.insertParagraph('Bullet item', { list: { kind: 'bullet', level: 0 } });
    const tableId = session.insertTable(session.createTableGrid(2, 2, { headerRow: true }));
    session.setCellText(tableId, 1, 1, 'Cell');
    session.insertImage({ dataUrl: TINY_PNG, widthIn: 2, heightIn: 1, placement: 'anchor', xIn: 1, yIn: 0.5, relativeFromH: 'page', wrap: 'topAndBottom' });
    const layout = session.paginate();
    expect(layout.totalPages).toBeGreaterThan(0);

    const srcMap = await loadImageSrcMap(session, session.model);
    const pmDoc = buildPmDoc(session.model, srcMap);
    expect(pmDoc.childCount).toBe(4);
    expect(wordCount(pmDoc)).toBe(5);

    const model = modelFromPm(pmDoc, session.model);
    session.replaceModel(model);
    expect(model.blocks).toHaveLength(4);
    const para = model.blocks[0]!;
    expect(para.kind).toBe('paragraph');
    if (para.kind === 'paragraph') {
      expect(para.id).toBe(p1);
      expect(para.runs[0]!.text).toBe('Rich text');
      expect(para.runs[0]!.style?.bold).toBe(true);
      expect(para.runs[0]!.style?.color).toBe('#C2410C');
      expect(para.style?.align).toBe('center');
    }
    const list = model.blocks[1]!;
    expect(list.kind === 'paragraph' && list.style?.list).toEqual({ kind: 'bullet', level: 0 });
    const table = model.blocks[2]!;
    expect(table.kind).toBe('table');
    if (table.kind === 'table') {
      expect(table.rows).toHaveLength(2);
      expect(table.rows[0]!.header).toBe(true);
      expect(table.rows[1]!.cells[1]!.paragraphs[0]!.runs[0]!.text).toBe('Cell');
    }
    const image = model.blocks[3]!;
    expect(image.kind).toBe('image');
    if (image.kind === 'image') {
      expect(image.placement).toBe('anchor');
      expect(image.xIn).toBeCloseTo(1);
      expect(image.yIn).toBeCloseTo(0.5);
      expect(image.relativeFromH).toBe('page');
      expect(image.wrap).toBe('topAndBottom');
      expect(image.dataUrl).toBe(TINY_PNG);
    }

    // The saved document keeps every block after editing via the bridge.
    const saved = await session.save();
    const reopened = await DocxEngineSession.open(saved);
    expect(reopened.model.blocks).toHaveLength(4);
  });

  it('keeps inline pictures inside text paragraphs and parses their anchor metadata back', async () => {
    const session = DocxEngineSession.create();
    const id = session.insertParagraph('Before');
    const para = session.findParagraph(id)!;
    para.runs = [
      { text: 'Before ' },
      { text: '', image: { id: 'run-img-1', dataUrl: TINY_PNG, widthIn: 1, heightIn: 1, placement: 'inline' } },
      { text: ' after', style: { italic: true } },
    ];
    const pmDoc = buildPmDoc(session.model, await loadImageSrcMap(session, session.model));
    const model = modelFromPm(pmDoc, session.model);
    const out = model.blocks[0]!;
    expect(out.kind).toBe('paragraph');
    if (out.kind === 'paragraph') {
      expect(out.runs.map((r) => (r.image ? '[img]' : r.text)).join('')).toBe('Before [img] after');
      expect(out.runs[1]!.image?.widthIn).toBe(1);
    }
    session.replaceModel(model);
    const saved = await session.save();
    const reopened = await DocxEngineSession.open(saved);
    const para2 = reopened.model.blocks[0]!;
    expect(para2.kind).toBe('paragraph');
    if (para2.kind === 'paragraph') {
      const imgRun = para2.runs.find((r) => r.image);
      expect(imgRun?.image?.mediaPath).toBeTruthy();
      expect(para2.runs.map((r) => (r.image ? '[img]' : r.text)).join('')).toBe('Before [img] after');
    }
  });

  it('normalizes duplicate paragraph ids and computes visible list markers outside the text', () => {
    const doc = wordSchema.nodes.doc!.create(null, [
      wordSchema.nodes.paragraph!.create({ id: 'same', style: { list: { kind: 'numbered', level: 0 } }, listMarker: null, baseFont: 'Calibri', baseSize: 11 }, [
        wordSchema.text('One'),
      ]),
      wordSchema.nodes.paragraph!.create({ id: 'same', style: { list: { kind: 'numbered', level: 0 } }, listMarker: null, baseFont: 'Calibri', baseSize: 11 }, [
        wordSchema.text('Two'),
      ]),
    ]);
    const state = EditorState.create({ doc, plugins: [normalizePlugin()] });
    // appendTransaction runs on transaction; simulate a doc-changing tr.
    const tr = state.tr.insertText('!', 4);
    const next = state.apply(tr);
    const ids = [next.doc.child(0).attrs.id, next.doc.child(1).attrs.id];
    expect(ids[0]).not.toBe(ids[1]);
    expect(next.doc.child(0).attrs.listMarker).toBe('1.');
    expect(next.doc.child(1).attrs.listMarker).toBe('2.');
    expect(newNodeId('p')).not.toBe(newNodeId('p'));
  });
});
