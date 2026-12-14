/**
 * Deterministic table picker on a page's text layer.
 *
 * Pure function: given text boxes (normalised 0..1 to the page) and the click point, grow the
 * connected, column-aligned row block around the clicked row and return its bounding box.
 * No model, no PDF API — the engine only supplies the boxes.
 */

export interface GridItem {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TableBox {
  x: number;
  y: number;
  w: number;
  h: number;
  rows: number;
  cols: number;
}

interface Row {
  items: GridItem[];
  top: number;
  bottom: number;
  center: number;
  height: number;
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function buildRows(items: readonly GridItem[]): Row[] {
  const usable = items
    .filter((item) => item.text.trim().length > 0 && item.w > 0.0005 && item.h > 0.0005)
    .sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2));
  if (usable.length === 0) return [];
  const medH = median(usable.map((item) => item.h));
  const tol = Math.max(0.004, medH * 0.55);
  const rows: Row[] = [];
  for (const item of usable) {
    const center = item.y + item.h / 2;
    const last = rows[rows.length - 1];
    if (last && Math.abs(center - last.center) <= tol) {
      last.items.push(item);
      last.top = Math.min(last.top, item.y);
      last.bottom = Math.max(last.bottom, item.y + item.h);
      last.center = last.items.reduce((sum, entry) => sum + entry.y + entry.h / 2, 0) / last.items.length;
      last.height = last.bottom - last.top;
    } else {
      rows.push({ items: [item], top: item.y, bottom: item.y + item.h, center, height: item.h });
    }
  }
  for (const row of rows) row.items.sort((a, b) => a.x - b.x);
  rows.sort((a, b) => a.center - b.center);
  return rows;
}

function columnStarts(items: readonly GridItem[], tolerance: number): number[] {
  const starts: number[] = [];
  for (const x of [...items].map((item) => item.x).sort((a, b) => a - b)) {
    if (starts.length === 0 || x - starts[starts.length - 1]! > tolerance) starts.push(x);
  }
  return starts;
}

function alignedSlots(row: Row, slots: readonly number[], tolerance: number): number {
  let count = 0;
  for (const slot of slots) {
    if (row.items.some((item) => Math.abs(item.x - slot) <= tolerance)) count += 1;
  }
  return count;
}

/** Finds the table around `(clickX, clickY)` (normalised page coordinates), or null when there is none. */
export function pickTable(items: readonly GridItem[], clickX: number, clickY: number): TableBox | null {
  const rows = buildRows(items);
  if (rows.length < 2) return null;
  const medH = median(rows.flatMap((row) => row.items.map((item) => item.h))) || 0.012;
  const rowGap = median(
    rows.slice(1).map((row, index) => Math.max(0, row.top - rows[index]!.bottom)),
  );

  // The row under the click (its horizontal span includes the click when possible); when the click
  // lands in the gap between two rows, take the nearest row within one row height.
  let anchor = -1;
  let bestDistance = Infinity;
  const rowSpan = (row: Row): [number, number] => [
    Math.min(...row.items.map((item) => item.x)),
    Math.max(...row.items.map((item) => item.x + item.w)),
  ];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]!;
    const [left, right] = rowSpan(row);
    const insideY = clickY >= row.top - medH * 0.5 && clickY <= row.bottom + medH * 0.5;
    const insideX = clickX >= left - 0.04 && clickX <= right + 0.04;
    const distance = Math.abs(clickY - row.center);
    if (insideY && insideX && distance < bestDistance) {
      anchor = index;
      bestDistance = distance;
    }
  }
  if (anchor < 0) {
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index]!;
      const [left, right] = rowSpan(row);
      const nearY = Math.abs(clickY - row.center) <= medH * 1.8;
      const insideX = clickX >= left - 0.04 && clickX <= right + 0.04;
      const distance = Math.abs(clickY - row.center);
      if (nearY && insideX && distance < bestDistance) {
        anchor = index;
        bestDistance = distance;
      }
    }
  }
  if (anchor < 0) return null;

  const slotTolerance = Math.max(0.018, medH * 2.4);
  const anchorSlots = columnStarts(rows[anchor]!.items, slotTolerance);
  if (anchorSlots.length < 2) return null;

  const maxGap = Math.max(0.012, rowGap * 2.4, medH * 1.7);
  const singleLineGap = Math.max(0.008, rowGap * 1.5, medH * 1.15);

  let top = anchor;
  let bottom = anchor;
  const expand = (direction: -1 | 1): void => {
    for (;;) {
      const next = direction < 0 ? top - 1 : bottom + 1;
      if (next < 0 || next >= rows.length) return;
      const current = direction < 0 ? rows[top]! : rows[bottom]!;
      const candidate = rows[next]!;
      const gap = direction < 0 ? current.top - candidate.bottom : candidate.top - current.bottom;
      if (gap > maxGap) return;
      const slots = alignedSlots(candidate, anchorSlots, slotTolerance * 1.4);
      if (slots >= 2) {
        if (direction < 0) top = next;
        else bottom = next;
        continue;
      }
      // A wrapped line inside one cell can carry a single aligned fragment; keep it only when it
      // hugs the previous row (never across a paragraph-sized gap).
      if (slots >= 1 && gap <= singleLineGap) {
        if (direction < 0) top = next;
        else bottom = next;
        continue;
      }
      return;
    }
  };
  expand(-1);
  expand(1);

  const block = rows.slice(top, bottom + 1);
  if (block.length < 2) return null;

  // Final column count: column starts seen in at least two rows of the block.
  const allItems = block.flatMap((row) => row.items);
  const merged = [...allItems].sort((a, b) => a.x - b.x);
  const clusters: Array<{ start: number; rows: Set<number> }> = [];
  for (const item of merged) {
    const last = clusters[clusters.length - 1];
    const rowIndex = block.findIndex((row) => row.items.includes(item));
    if (last && item.x - last.start <= slotTolerance) last.rows.add(rowIndex);
    else clusters.push({ start: item.x, rows: new Set([rowIndex]) });
  }
  const cols = clusters.filter((cluster) => cluster.rows.size >= 2).length;
  if (cols < 2) return null;

  const minX = Math.max(0, Math.min(...allItems.map((item) => item.x)) - 0.004);
  const minY = Math.max(0, Math.min(...allItems.map((item) => item.y)) - 0.003);
  const maxX = Math.min(1, Math.max(...allItems.map((item) => item.x + item.w)) + 0.004);
  const maxY = Math.min(1, Math.max(...allItems.map((item) => item.y + item.h)) + 0.003);
  return {
    x: minX,
    y: minY,
    w: Math.max(0.01, maxX - minX),
    h: Math.max(0.01, maxY - minY),
    rows: block.length,
    cols,
  };
}
