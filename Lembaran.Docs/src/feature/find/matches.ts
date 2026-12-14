export interface TextHit {
  start: number;
  end: number;
}

/**
 * Case-insensitive, non-overlapping hits inside one string. The layout scanner runs this over a
 * whole line's plain text (all its runs joined), so a query that spans a bold boundary still hits.
 */
export function findInText(text: string, query: string, limit = 500): TextHit[] {
  if (query.length === 0) return [];
  const haystack = text.toLowerCase();
  const needle = query.toLowerCase();
  const hits: TextHit[] = [];
  let from = 0;
  while (hits.length < limit) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) break;
    hits.push({ start: at, end: at + needle.length });
    from = at + needle.length;
  }
  return hits;
}

/** Wraps around the hit list, so "next" on the last hit returns to the first. */
export function stepHit(current: number, total: number, direction: 1 | -1): number {
  if (total <= 0) return -1;
  return (current + direction + total) % total;
}
