/**
 * Criterion highlight matching for one PDF page.
 *
 * Pure and dependency-free so the geometry can be unit-tested outside the framed plugin:
 * the engine turns pdf.js text items into page-normalized text boxes, then this module runs
 * the protocol terms over them (longest term first, earlier group wins duplicates) and returns
 * normalized rectangles for the GUI overlay.
 */

export interface HighlightGroupRequest {
  key: string;
  terms: string[];
}

export interface HighlightBox {
  x: number;
  y: number;
  w: number;
  h: number;
  key: string;
}

export interface PreparedTextItem {
  str: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

const MAX_HIGHLIGHT_BOXES = 600;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function highlightBoxesFromItems(
  items: readonly PreparedTextItem[],
  groups: readonly HighlightGroupRequest[],
  pageWidth: number,
  pageHeight: number,
): HighlightBox[] {
  if (pageWidth <= 0 || pageHeight <= 0) return [];
  const owner = new Map<string, string>();
  const terms: string[] = [];
  for (const group of groups) {
    for (const rawTerm of group.terms) {
      const term = rawTerm.trim();
      const lower = term.toLowerCase();
      if (term.length < 2 || owner.has(lower)) continue;
      owner.set(lower, group.key);
      terms.push(term);
    }
  }
  if (terms.length === 0) return [];
  terms.sort((a, b) => b.length - a.length);
  const pattern = new RegExp(`(${terms.map(escapeRegExp).join('|')})`, 'gi');

  const parts: Array<{ start: number; end: number; item: PreparedTextItem }> = [];
  let text = '';
  for (const item of items) {
    const str = item.str;
    if (!str) continue;
    const previous = parts[parts.length - 1]?.item;
    const separated =
      !previous ||
      Math.abs(item.top - previous.top) > Math.max(previous.height, item.height) * 0.5 ||
      item.left > previous.left + previous.width + 0.25;
    if (text.length > 0 && separated && !/\s$/.test(text) && !/^\s/.test(str)) text += ' ';
    const start = text.length;
    text += str;
    parts.push({ start, end: text.length, item });
  }
  if (text.length === 0) return [];

  const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
  const boxes: HighlightBox[] = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null && boxes.length < MAX_HIGHLIGHT_BOXES) {
    const matched = match[0];
    const key = owner.get(matched.toLowerCase());
    if (!key) continue;
    const matchStart = match.index;
    const matchEnd = matchStart + matched.length;
    for (const part of parts) {
      if (part.end <= matchStart) continue;
      if (part.start >= matchEnd) break;
      const start = Math.max(matchStart, part.start);
      const end = Math.min(matchEnd, part.end);
      if (end <= start) continue;
      const length = part.end - part.start;
      if (length <= 0) continue;
      const item = part.item;
      const left = item.left + ((start - part.start) / length) * item.width;
      const right = item.left + ((end - part.start) / length) * item.width;
      const w = clamp01((right - left) / pageWidth);
      const h = clamp01(item.height / pageHeight);
      if (w <= 0.0005 || h <= 0.0005) continue;
      boxes.push({
        x: clamp01(left / pageWidth),
        y: clamp01(item.top / pageHeight),
        w,
        h,
        key,
      });
      if (boxes.length >= MAX_HIGHLIGHT_BOXES) break;
    }
  }
  return boxes;
}
