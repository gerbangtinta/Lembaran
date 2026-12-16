import { Plugin, PluginKey, type EditorState } from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import type { Node as PMNode } from 'prosemirror-model';
import { findInText } from './match';

export interface EditorHit {
  from: number;
  to: number;
}

export interface FindState {
  query: string;
  active: number;
  total: number;
  /** Document offsets of every hit, in document order. */
  hits: EditorHit[];
}

export const editorFindKey = new PluginKey<FindState>('wordEditorFind');

interface TextSegment {
  text: string;
  startPos: number;
}

/** Plain text of a paragraph and where each text segment starts in the ProseMirror document. */
function paragraphSegments(paragraph: PMNode, pos: number): TextSegment[] {
  const segments: TextSegment[] = [];
  let rel = 1;
  paragraph.forEach((child) => {
    if (child.isText) {
      segments.push({ text: child.text ?? '', startPos: pos + rel });
      rel += child.nodeSize;
    } else {
      rel += child.nodeSize;
    }
  });
  return segments;
}

function computeFind(doc: PMNode, query: string, active: number): FindState {
  if (query.length === 0) return { query, active: 0, total: 0, hits: [] };
  const hits: EditorHit[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== 'paragraph') return true;
    const segments = paragraphSegments(node, pos);
    const full = segments.map((s) => s.text).join('');
    if (full.length === 0) return false;
    const raw = findInText(full, query, 500);
    for (const hit of raw) {
      // Split a hit at segment boundaries so each decoration covers contiguous text.
      let cursor = 0;
      for (const segment of segments) {
        const segStart = cursor;
        const segEnd = cursor + segment.text.length;
        cursor = segEnd;
        const from = Math.max(hit.start, segStart);
        const to = Math.min(hit.end, segEnd);
        if (from < to) {
          hits.push({ from: segment.startPos + (from - segStart), to: segment.startPos + (to - segStart) });
          if (to === hit.end) break;
        }
      }
      if (hits.length >= 500) break;
    }
    return false;
  });
  const total = hits.length;
  return { query, active: total > 0 ? ((active % total) + total) % total : 0, total, hits };
}

export function editorFindPlugin(): Plugin<FindState> {
  return new Plugin<FindState>({
    key: editorFindKey,
    state: {
      init: () => ({ query: '', active: 0, total: 0, hits: [] }),
      apply(tr, value, _oldState, newState) {
        const meta = tr.getMeta(editorFindKey) as { query?: string; active?: number } | undefined;
        if (meta) {
          return computeFind(newState.doc, meta.query ?? value.query, meta.active ?? value.active);
        }
        if (tr.docChanged && value.query.length > 0) {
          return computeFind(newState.doc, value.query, value.active);
        }
        return value;
      },
    },
    props: {
      decorations(state: EditorState) {
        const find = editorFindKey.getState(state);
        if (!find || find.hits.length === 0) return null;
        const decos: Decoration[] = [];
        const activeFrom = find.hits[find.active]?.from;
        find.hits.forEach((hit, index) => {
          decos.push(
            Decoration.inline(hit.from, hit.to, {
              class: `word-hit${index === find.active ? ' word-hit-active' : ''}`,
              'data-hit': String(index),
            }),
          );
        });
        void activeFrom;
        return DecorationSet.create(state.doc, decos);
      },
    },
  });
}

export function setFindQuery(view: EditorView, query: string): FindState {
  const tr = view.state.tr.setMeta(editorFindKey, { query, active: 0 }).setMeta('addToHistory', false);
  view.dispatch(tr);
  return editorFindKey.getState(view.state)!;
}

export function stepEditorHit(view: EditorView, direction: 1 | -1): FindState {
  const current = editorFindKey.getState(view.state);
  if (!current || current.total === 0) return current ?? { query: '', active: 0, total: 0, hits: [] };
  const active = (current.active + direction + current.total) % current.total;
  const tr = view.state.tr.setMeta(editorFindKey, { active }).setMeta('addToHistory', false);
  view.dispatch(tr);
  // Bring the active mark into view.
  requestAnimationFrame(() => {
    const mark = view.dom.querySelector('.word-hit-active');
    mark?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });
  return editorFindKey.getState(view.state)!;
}

export function scrollToActiveHit(view: EditorView): void {
  requestAnimationFrame(() => {
    const mark = view.dom.querySelector('.word-hit-active');
    mark?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });
}
