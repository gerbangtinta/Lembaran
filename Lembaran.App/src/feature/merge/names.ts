const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MAX_NAME = 120;

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** `merged-20261211-143205.pdf` — a name that never collides in practice, still editable. */
export function defaultMergeName(now = new Date()): string {
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `merged-${date}-${time}.pdf`;
}

/**
 * A name that is safe on every filesystem the browser can write to: no separators, no Windows
 * device names, no trailing dot or space — and always `.pdf`.
 */
export function safePdfName(input: string, fallback = 'merged'): string {
  let name = input
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');

  if (name.length === 0) name = fallback;

  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const base = (stem.length > 0 ? stem : fallback).slice(0, MAX_NAME);
  const safeBase = RESERVED.test(base) ? `${base}-file` : base;
  return `${safeBase || fallback}.pdf`;
}

/** The first free variant of `wanted`: `report.pdf`, `report (2).pdf`, `report (3).pdf`. */
export function freePdfName(taken: Iterable<string>, wanted: string): string {
  const used = new Set([...taken].map((name) => name.toLowerCase()));
  const name = safePdfName(wanted);
  if (!used.has(name.toLowerCase())) return name;

  const dot = name.toLowerCase().lastIndexOf('.pdf');
  const stem = dot === -1 ? name : name.slice(0, dot);
  for (let index = 2; ; index += 1) {
    const candidate = `${stem} (${index}).pdf`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}
