import { Plugin, PluginKey } from 'prosemirror-state';
import type { DocxParagraphStyle } from '../../engine';
import { newNodeId } from './ids';

const normalizeKey = new PluginKey('wordNormalize');

const BULLETS = ['•', '◦', '▪'];

/**
 * Keeps every editable node addressable after normal editing:
 *  - paragraphs, tables, section breaks and pictures always carry a unique id (splitting a
 *    paragraph copies its attrs, so duplicates are re-keyed);
 *  - list paragraphs carry their visible marker (`listMarker`) for CSS `::before`, numbered per
 *    level and reset after a non-list paragraph, so markers are never part of the editable text.
 */
export function normalizePlugin(): Plugin {
  return new Plugin({
    key: normalizeKey,
    appendTransaction(transactions, _oldState, newState) {
      if (!transactions.some((tr) => tr.docChanged)) return null;
      const seen = new Set<string>();
      const counters: number[] = [];
      const tr = newState.tr;
      let changed = false;

      newState.doc.descendants((node, pos) => {
        if (node.type.name === 'paragraph') {
          let id = typeof node.attrs.id === 'string' && node.attrs.id ? node.attrs.id : '';
          if (!id || seen.has(id)) {
            id = newNodeId('p');
            changed = true;
          }
          seen.add(id);

          const style = (node.attrs.style as DocxParagraphStyle | null | undefined) ?? undefined;
          let marker: string | null = null;
          if (style?.list) {
            const level = Math.max(0, Math.min(8, style.list.level));
            if (style.list.kind === 'bullet') {
              marker = BULLETS[Math.min(level, BULLETS.length - 1)]!;
            } else {
              counters[level] = (counters[level] ?? 0) + 1;
              for (let deeper = level + 1; deeper < counters.length; deeper += 1) counters[deeper] = 0;
              marker = `${counters[level]}.`;
            }
          } else {
            counters.length = 0;
          }

          if (id !== node.attrs.id || marker !== node.attrs.listMarker) {
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, id, listMarker: marker });
            changed = true;
          }
          return true;
        }
        if (node.type.name === 'image') {
          let id = typeof node.attrs.id === 'string' && node.attrs.id ? node.attrs.id : '';
          if (!id || seen.has(id)) {
            id = newNodeId('img');
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, id });
            changed = true;
          }
          seen.add(id);
          return false;
        }
        if (node.type.name === 'table') {
          let id = typeof node.attrs.id === 'string' && node.attrs.id ? node.attrs.id : '';
          if (!id || seen.has(id)) {
            id = newNodeId('tbl');
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, id });
            changed = true;
          }
          seen.add(id);
          return true;
        }
        if (node.type.name === 'sectionBreak') {
          let id = typeof node.attrs.id === 'string' && node.attrs.id ? node.attrs.id : '';
          if (!id || seen.has(id)) {
            id = newNodeId('sect');
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, id });
            changed = true;
          }
          seen.add(id);
          return false;
        }
        return true;
      });

      if (!changed) return null;
      tr.setMeta('addToHistory', false);
      return tr;
    },
  });
}
