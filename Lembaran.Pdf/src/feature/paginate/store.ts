/** Placeholder height while a page has not been rendered yet. Roughly ISO A4. */
export const PAGE_ASPECT = 1.4142;

/**
 * Which page the reader is looking at, given every page's offset from the top of
 * the scroll container. Binary-searched in O(log N) so 1,000+ page documents never
 * scan linearly per scroll frame.
 */
export function pageAtOffset(offsets: readonly number[], scrollTop: number, slack = 8): number {
  if (offsets.length === 0) return 1;
  const target = scrollTop + slack;
  let lo = 0;
  let hi = offsets.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if ((offsets[mid] ?? 0) <= target) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best + 1;
}

/**
 * Scroll offset that puts a page near the top of the container. The margin stays inside `pageAtOffset`'s slack,
 * so the reader still names the page it was just sent to instead of the one before it.
 */
export function offsetForPage(offsets: readonly number[], page: number, margin = 8): number {
  const index = Math.max(0, Math.min(offsets.length - 1, page - 1));
  return Math.max(0, (offsets[index] ?? 0) - margin);
}

/**
 * Returns the unique 1-based source page numbers within `[anchor - radius, anchor + radius]`
 * (always including page 1) that have not yet been measured.
 */
export function windowedUnmeasuredSources(
  pages: readonly { source: number | null }[],
  anchor: number,
  measured: Readonly<Record<number, unknown>>,
  radius = 8,
): number[] {
  if (pages.length === 0) return [];
  const start = Math.max(0, anchor - 1 - radius);
  const end = Math.min(pages.length - 1, anchor - 1 + radius);
  const out = new Set<number>();
  const firstSource = pages[0]?.source;
  if (firstSource !== null && firstSource !== undefined && !(firstSource in measured)) {
    out.add(firstSource);
  }
  for (let i = start; i <= end; i += 1) {
    const src = pages[i]?.source;
    if (src !== null && src !== undefined && !(src in measured)) {
      out.add(src);
    }
  }
  return [...out];
}
