export interface TextMatch {
  start: number;
  end: number;
}

/**
 * Case-insensitive plain-text search with a hard hit cap, returning character offsets. Word's
 * default find is case-insensitive; the caller maps these offsets into document positions.
 */
export function findInText(text: string, query: string, limit: number): TextMatch[] {
  const hits: TextMatch[] = [];
  const needle = query.trim().toLowerCase();
  if (needle.length === 0 || limit <= 0) return hits;
  const haystack = text.toLowerCase();
  let from = 0;
  while (hits.length < limit) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) break;
    hits.push({ start: at, end: at + needle.length });
    from = at + needle.length;
  }
  return hits;
}
