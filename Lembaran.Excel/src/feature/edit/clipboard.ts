/** One cell of a pasted block: where it lands on the active sheet and the raw input. */
export interface CellEditInput {
  row: number;
  col: number;
  input: string;
}

/**
 * Parse spreadsheet clipboard text: records by newline, fields by tab, with Excel's quoting
 * (`"a\tb"`, `""` for a literal quote, newlines allowed inside quotes). A trailing newline
 * is the end of the last record, not an extra empty row.
 */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];

    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"' && field.length === 0) {
      quoted = true;
    } else if (char === '\t') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }

  // a final record without a newline; a single trailing newline leaves nothing behind
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** The inverse: TSV with quotes only where a cell would otherwise break the format. */
export function toTsv(rows: readonly (readonly string[])[]): string {
  return rows
    .map((row) =>
      row
        .map((cell) =>
          /[\t\r\n"]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell,
        )
        .join('\t'),
    )
    .join('\n');
}

/** Flatten a pasted block onto the sheet, anchored at the selected cell. */
export function clipboardEdits(
  rows: readonly (readonly string[])[],
  origin: { row: number; col: number },
): CellEditInput[] {
  const edits: CellEditInput[] = [];
  rows.forEach((row, rowOffset) => {
    row.forEach((input, colOffset) => {
      if (input.length === 0) return;
      edits.push({ row: origin.row + rowOffset, col: origin.col + colOffset, input });
    });
  });
  return edits;
}

/** Where a commit moves the selection next; `null` stays put. */
export function nextCell(
  row: number,
  col: number,
  move: 'down' | 'up' | 'right' | 'left' | null,
): { row: number; col: number } {
  switch (move) {
    case 'down':
      return { row: row + 1, col };
    case 'up':
      return { row: Math.max(0, row - 1), col };
    case 'right':
      return { row, col: col + 1 };
    case 'left':
      return { row, col: Math.max(0, col - 1) };
    default:
      return { row, col };
  }
}
