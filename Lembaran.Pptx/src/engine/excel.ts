/**
 * Basic Excel engine for PPTX data tables and native Excel-backed charts:
 *  - Evaluates spreadsheet formulas (`SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNT`, `+`, `-`, `*`, `/`)
 *    over A1-style cell references and ranges (`B2:B6`).
 *  - Formats values (`general`, `number`, `currency`, `percent`).
 *  - Builds a valid embedded OOXML `.xlsx` workbook via `OpcPackage` for `ppt/embeddings/`.
 */

import { OpcPackage, escapeXml } from '@lembaran/ooxml';
import type { PptxChartNode, PptxSheetCell, SheetCellFormat } from './model';

export function colIndexToLetters(col: number): string {
  let n = col + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function parseCellRef(ref: string): { row: number; col: number } | null {
  const m = /^\$?([A-Z]+)\$?(\d+)$/i.exec(ref.trim());
  if (!m) return null;
  const letters = m[1]!.toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i += 1) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  const row = Number(m[2]) - 1;
  return row >= 0 && col >= 1 ? { row, col: col - 1 } : null;
}

export function formatSheetValue(value: string | number, format: SheetCellFormat = 'general'): string {
  if (typeof value === 'string') return value;
  if (!Number.isFinite(value)) return '0';
  switch (format) {
    case 'currency':
      return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    case 'percent':
      return `${(value * 100).toFixed(1)}%`;
    case 'number':
      return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
    default:
      return String(Math.round(value * 10_000) / 10_000);
  }
}

/** Evaluate all formulas in a 2D sheet grid in place (with cycle protection). */
export function evaluateSheet(rows: PptxSheetCell[][]): PptxSheetCell[][] {
  const memo = new Map<string, number>();
  const visiting = new Set<string>();

  const evalNumeric = (r: number, c: number): number => {
    const key = `${r}:${c}`;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;
    if (visiting.has(key)) return 0;

    const cell = rows[r]?.[c];
    if (!cell) return 0;
    if (typeof cell.raw === 'number') {
      memo.set(key, cell.raw);
      return cell.raw;
    }
    const text = cell.raw.trim();
    if (!text.startsWith('=')) {
      const n = Number(text);
      const val = Number.isFinite(n) && text.length > 0 ? n : 0;
      memo.set(key, val);
      return val;
    }

    visiting.add(key);
    const val = evalFormulaExpr(text.slice(1).trim(), evalNumeric);
    visiting.delete(key);
    memo.set(key, val);
    return val;
  };

  for (let r = 0; r < rows.length; r += 1) {
    const row = rows[r]!;
    for (let c = 0; c < row.length; c += 1) {
      const cell = row[c]!;
      if (typeof cell.raw === 'string' && cell.raw.trim().startsWith('=')) {
        cell.computed = evalNumeric(r, c);
      } else {
        cell.computed = cell.raw;
      }
    }
  }
  return rows;
}

function collectRangeValues(
  rangeExpr: string,
  evalCell: (r: number, c: number) => number,
): number[] {
  const values: number[] = [];
  for (const part of rangeExpr.split(',')) {
    const trimmed = part.trim();
    if (trimmed.includes(':')) {
      const [startStr, endStr] = trimmed.split(':');
      const a = parseCellRef(startStr ?? '');
      const b = parseCellRef(endStr ?? '');
      if (!a || !b) continue;
      for (let r = Math.min(a.row, b.row); r <= Math.max(a.row, b.row); r += 1) {
        for (let c = Math.min(a.col, b.col); c <= Math.max(a.col, b.col); c += 1) {
          values.push(evalCell(r, c));
        }
      }
    } else {
      const ref = parseCellRef(trimmed);
      if (ref) values.push(evalCell(ref.row, ref.col));
      else {
        const num = Number(trimmed);
        if (Number.isFinite(num)) values.push(num);
      }
    }
  }
  return values;
}

function evalFormulaExpr(expr: string, evalCell: (r: number, c: number) => number): number {
  const fnMatch = /^(SUM|AVERAGE|AVG|MIN|MAX|COUNT)\s*\(([^)]+)\)$/i.exec(expr);
  if (fnMatch) {
    const fn = fnMatch[1]!.toUpperCase();
    const nums = collectRangeValues(fnMatch[2]!, evalCell);
    if (nums.length === 0) return 0;
    switch (fn) {
      case 'SUM':
        return nums.reduce((a, b) => a + b, 0);
      case 'AVERAGE':
      case 'AVG':
        return nums.reduce((a, b) => a + b, 0) / nums.length;
      case 'MIN':
        return Math.min(...nums);
      case 'MAX':
        return Math.max(...nums);
      case 'COUNT':
        return nums.length;
    }
  }

  // Binary arithmetic over cell refs / numbers (e.g. B2+B3, B4*1.1, C2/B2)
  const binMatch = /^([A-Z0-9$.]+)\s*([+\-*/])\s*([A-Z0-9$.]+)$/i.exec(expr);
  if (binMatch) {
    const resolveAtom = (s: string): number => {
      const ref = parseCellRef(s);
      if (ref) return evalCell(ref.row, ref.col);
      const n = Number(s);
      return Number.isFinite(n) ? n : 0;
    };
    const lhs = resolveAtom(binMatch[1]!);
    const rhs = resolveAtom(binMatch[3]!);
    switch (binMatch[2]) {
      case '+':
        return lhs + rhs;
      case '-':
        return lhs - rhs;
      case '*':
        return lhs * rhs;
      case '/':
        return rhs === 0 ? 0 : lhs / rhs;
    }
  }

  const singleRef = parseCellRef(expr);
  if (singleRef) return evalCell(singleRef.row, singleRef.col);
  const literal = Number(expr);
  return Number.isFinite(literal) ? literal : 0;
}

/** Build a valid minimal embedded `.xlsx` workbook for a PowerPoint native `<c:chart>`. */
export async function buildEmbeddedChartXlsx(chart: PptxChartNode): Promise<Uint8Array> {
  const pkg = OpcPackage.create();

  const headerCells = [
    `<c r="A1" t="inlineStr"><is><t>Category</t></is></c>`,
    ...chart.series.map(
      (s, idx) => `<c r="${colIndexToLetters(idx + 1)}1" t="inlineStr"><is><t>${escapeXml(s.name)}</t></is></c>`,
    ),
  ].join('');

  const dataRows = chart.categories
    .map((cat, rIdx) => {
      const rowNum = rIdx + 2;
      const cells = [
        `<c r="A${rowNum}" t="inlineStr"><is><t>${escapeXml(cat)}</t></is></c>`,
        ...chart.series.map((s, sIdx) => {
          const ref = `${colIndexToLetters(sIdx + 1)}${rowNum}`;
          const raw = s.values[rIdx] ?? 0;
          if (typeof raw === 'string' && raw.trim().startsWith('=')) {
            return `<c r="${ref}"><f>${escapeXml(raw.trim().slice(1))}</f><v>0</v></c>`;
          }
          const num = Number(raw);
          return `<c r="${ref}"><v>${Number.isFinite(num) ? num : 0}</v></c>`;
        }),
      ].join('');
      return `<row r="${rowNum}">${cells}</row>`;
    })
    .join('');

  const sheetXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetData><row r="1">${headerCells}</row>${dataRows}</sheetData></worksheet>`;

  pkg.setText(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
      `</Types>`,
  );
  pkg.setText(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
      `</Relationships>`,
  );
  pkg.setText(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  );
  pkg.setText(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
      `</Relationships>`,
  );
  pkg.setText('xl/worksheets/sheet1.xml', sheetXml);

  return pkg.save();
}
