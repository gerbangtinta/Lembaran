// DOCX validation harness: our Word reader against Microsoft Word itself.
//
//   1. the engine round-trip test regenerates .tmp/validation/{saved,edited} for every
//      INPUT/DocxSample/*.docx (untouched parts must stay byte-identical);
//   2. scripts/word-reference.ps1 drives the installed Word headlessly: page count + reference
//      PDF per input, and "does Word still open what we saved" for the saved/edited files;
//   3. this script opens every sample in our built Word reader and every reference PDF in our
//      built PDF reader (headless Edge), screenshots each page, and writes a side-by-side
//      report to .tmp/validation/index.html with the page-count comparison table.
//
// Run it from the repository root:  node scripts/validate-docx.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';

const ROOT = resolve(import.meta.dirname, '..');
const INPUT_DIR = join(ROOT, 'INPUT', 'DocxSample');
const OUT_DIR = join(ROOT, '.tmp', 'validation');
const SHOTS_DIR = join(OUT_DIR, 'shots');
const DIST = join(ROOT, 'dist');
const PORT = 4192;
const CDP_PORT = 9352;

if (!existsSync(INPUT_DIR)) {
  console.error('INPUT/DocxSample does not exist — nothing to validate.');
  process.exit(1);
}
const samples = readdirSync(INPUT_DIR)
  .filter((name) => name.toLowerCase().endsWith('.docx'))
  .sort();
if (samples.length === 0) {
  console.error('INPUT/DocxSample holds no .docx files.');
  process.exit(1);
}
mkdirSync(OUT_DIR, { recursive: true });
mkdirSync(SHOTS_DIR, { recursive: true });

const run = (commandLine, cwd) =>
  new Promise((done) => {
    const child = spawn(commandLine, { cwd, stdio: 'ignore', shell: true });
    child.on('exit', (code) => done(code === 0));
  });

/* ---------- static server over dist/ ---------- */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
};
const server = createServer((req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    let pathname = decodeURIComponent(url.pathname);
    if (pathname.endsWith('/')) pathname += 'index.html';
    const filePath = normalize(join(DIST, pathname));
    if (!filePath.startsWith(normalize(DIST))) return res.writeHead(403).end();
    if (!existsSync(filePath)) return res.writeHead(404).end('not found');
    const data = readFileSync(filePath);
    res.writeHead(200, {
      'content-type': MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(data);
  } catch (err) {
    res.writeHead(500).end(String(err));
  }
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

/* ---------- headless Edge over CDP ---------- */

const userDataDir = mkdtempSync(join(tmpdir(), 'edge-validate-'));
const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', [
  '--headless=new',
  '--disable-gpu',
  `--remote-debugging-port=${CDP_PORT}`,
  `--user-data-dir=${userDataDir}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--window-size=1280,1600',
  'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 50; i++) {
  try { await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).json(); break; } catch { await sleep(200); }
}
const target = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: 'PUT' })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
let seq = 0;
const pending = new Map();
ws.addEventListener('message', (event) => {
  const msg = JSON.parse(String(event.data));
  if (msg.id) {
    const p = pending.get(msg.id);
    if (p) { pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); }
  }
});
function send(method, params = {}) {
  const id = ++seq;
  return new Promise((resolveP, rejectP) => { pending.set(id, { resolve: resolveP, reject: rejectP }); ws.send(JSON.stringify({ id, method, params })); });
}
async function evaluate(expression, awaitPromise = true) {
  const result = await send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true });
  if (result.exceptionDetails) throw new Error('eval failed: ' + JSON.stringify(result.exceptionDetails.exception?.description ?? result.exceptionDetails));
  return result.result?.value;
}
async function navigate(url) {
  await send('Page.navigate', { url });
  for (let i = 0; i < 100; i++) {
    await sleep(150);
    try { if ((await evaluate('document.readyState')) === 'complete') return; } catch { /* navigating */ }
  }
}
/** Screenshot exactly one element: scroll it into view, then clip to its viewport rect. */
async function shootElement(selector, index, outPath) {
  const rect = await evaluate(`(() => {
    const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
    if (!el) return null;
    el.scrollIntoView({ block: 'start' });
    return null;
  })()`, false).catch(() => null);
  void rect;
  await sleep(500);
  const box = await evaluate(`(() => {
    const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.max(0, r.x), y: Math.max(0, r.y), width: r.width, height: r.height };
  })()`, false);
  if (!box || box.width < 4) return null;
  const shot = await send('Page.captureScreenshot', {
    format: 'png',
    clip: { x: box.x, y: box.y, width: box.width, height: box.height, scale: 1 },
  });
  writeFileSync(outPath, Buffer.from(shot.data, 'base64'));
  return outPath;
}

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1600, deviceScaleFactor: 1, mobile: false });

/** Copy one file into the reader's OPFS sources, the way the hub hands files over. */
async function ingest(absPath, opfsName) {
  const base64 = readFileSync(absPath).toString('base64');
  await evaluate(`(async () => {
    const bin = atob(${JSON.stringify(base64)});
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const root = await navigator.storage.getDirectory();
    const lembaran = await root.getDirectoryHandle('lembaran', { create: true });
    const sources = await lembaran.getDirectoryHandle('sources', { create: true });
    const fh = await sources.getFileHandle(${JSON.stringify(opfsName)}, { create: true });
    const w = await fh.createWritable();
    await w.write(bytes);
    await w.close();
    return bytes.length;
  })()`);
}

/* ---------- 1. engine round-trip (regenerates saved/edited bytes) ---------- */

console.log('[1/3] engine round-trip over INPUT samples…');
if (!(await run('npx vitest run src/validation/roundtrip.test.ts', join(ROOT, 'Lembaran.Docs')))) {
  console.error('round-trip test failed — the harness stops before asking Word anything.');
  cleanup(1);
}

/* ---------- 2. Word reference pass ---------- */

console.log('[2/3] Microsoft Word reference pass…');
const wordJsonPath = join(OUT_DIR, 'word.json');
const psArgs = `-InputDir "${INPUT_DIR}" -PdfDir "${join(OUT_DIR, 'pdf')}" -SavedDir "${join(OUT_DIR, 'saved')}" -EditedDir "${join(OUT_DIR, 'edited')}" -OutJson "${wordJsonPath}"`;
const psCommand = `-NoProfile -ExecutionPolicy Bypass -File "${join(ROOT, 'scripts', 'word-reference.ps1')}" ${psArgs}`;
if (!(await run(`powershell ${psCommand}`, ROOT))) {
  console.error('the Word reference pass failed to run.');
  cleanup(1);
}
const wordEntries = JSON.parse(readFileSync(wordJsonPath, 'utf8'));
const wordPages = (name) => wordEntries.find((e) => e.name === name && !e.kind)?.pages ?? null;
const wordError = (name) => wordEntries.find((e) => e.name === name && !e.kind)?.error ?? null;
const savedPages = (name) => wordEntries.find((e) => e.name === name && e.kind === 'saved')?.pages ?? null;
const editedPages = (name) => wordEntries.find((e) => e.name === name && e.kind === 'edited')?.pages ?? null;
const savedError = (name) => wordEntries.find((e) => e.name === name && e.kind === 'saved')?.error ?? null;
const editedError = (name) => wordEntries.find((e) => e.name === name && e.kind === 'edited')?.error ?? null;

/* ---------- 3. our readers, page counts and side-by-side screenshots ---------- */

console.log('[3/3] our Word + PDF readers, headless…');
const report = [];
const firstTab = await evaluate('1', false); // warm the tab after navigate churn
void firstTab;

for (let i = 0; i < samples.length; i += 1) {
  const name = samples[i];
  const safe = name.replace(/[^\w.-]+/g, '_');
  const entry = { name, wordPages: wordPages(name), wordError: wordError(name), savedPages: savedPages(name), editedPages: editedPages(name), savedError: savedError(name), editedError: editedError(name) };
  const dir = join(SHOTS_DIR, safe);
  mkdirSync(dir, { recursive: true });

  // our Word reader
  try {
    await navigate(`http://127.0.0.1:${PORT}/docs/index.html`);
    await ingest(join(INPUT_DIR, name), `val-${i}.bin`);
    await navigate(`http://127.0.0.1:${PORT}/docs/index.html?path=lembaran/sources/val-${i}.bin&name=${encodeURIComponent(name)}`);
    let sheets = 0;
    for (let t = 0; t < 80; t += 1) {
      await sleep(250);
      sheets = await evaluate('document.querySelectorAll(".word-sheet").length').catch(() => 0);
      if (sheets > 0) break;
    }
    await sleep(2000);
    const error = await evaluate(`document.querySelector('.lb-empty-error')?.textContent ?? document.querySelector('.word-overlay[data-tone="error"]')?.textContent ?? null`, false).catch(() => null);
    if (sheets === 0 || error) {
      entry.ourError = error ?? 'the reader produced no pages';
    } else {
      entry.ourPages = sheets;
      for (let p = 0; p < sheets; p += 1) {
        await shootElement('.word-sheet', p, join(dir, `ours-${String(p + 1).padStart(2, '0')}.png`));
      }
    }
  } catch (reason) {
    entry.ourError = String(reason).slice(0, 300);
  }

  // Word's reference PDF, in our own PDF reader
  const pdfName = `${safe}.pdf`;
  const refPdf = join(OUT_DIR, 'pdf', name.replace(/\.docx$/i, '.pdf'));
  if (existsSync(refPdf)) {
    try {
      await navigate(`http://127.0.0.1:${PORT}/pdf/index.html`);
      await ingest(refPdf, `valpdf-${i}.bin`);
      await navigate(`http://127.0.0.1:${PORT}/pdf/index.html?path=lembaran/sources/valpdf-${i}.bin&name=${encodeURIComponent(pdfName)}`);
      let pages = 0;
      for (let t = 0; t < 80; t += 1) {
        await sleep(300);
        pages = await evaluate('document.querySelectorAll(".pdf-page").length').catch(() => 0);
        if (pages > 0) break;
      }
      await sleep(1500);
      if (pages > 0) {
        entry.pdfPages = pages;
        for (let p = 0; p < pages; p += 1) {
          await shootElement('.pdf-page', p, join(dir, `word-${String(p + 1).padStart(2, '0')}.png`));
        }
      }
    } catch { /* the reference render is optional in the report */ }
  }
  report.push(entry);
  console.log(
    `  ${name}: Word ${entry.wordPages ?? 'ERR'} pages, ours ${entry.ourPages ?? (entry.ourError ?? 'ERR')}${entry.ourPages && entry.wordPages ? ` (delta ${entry.ourPages - entry.wordPages})` : ''}`,
  );
}

/* ---------- report ---------- */

writeFileSync(join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const rows = report
  .map((r) => {
    const delta = r.ourPages != null && r.wordPages != null ? r.ourPages - r.wordPages : null;
    return `<tr>
  <td>${esc(r.name)}</td>
  <td>${r.wordPages ?? esc(r.wordError ?? '—')}</td>
  <td>${r.ourPages ?? esc(r.ourError ?? '—')}</td>
  <td>${delta === null ? '' : delta}</td>
  <td>${r.savedPages ?? esc(r.savedError ?? '—')}</td>
  <td>${r.editedPages ?? esc(r.editedError ?? '—')}</td>
</tr>`;
  })
  .join('\n');
const sections = report
  .map((r) => {
    const safe = r.name.replace(/[^\w.-]+/g, '_');
    const pages = Math.max(r.ourPages ?? 0, r.pdfPages ?? 0);
    let body = '';
    for (let p = 0; p < pages; p += 1) {
      const ours = `shots/${safe}/ours-${String(p + 1).padStart(2, '0')}.png`;
      const word = `shots/${safe}/word-${String(p + 1).padStart(2, '0')}.png`;
      body += `<tr><th>Page ${p + 1}</th><th>Microsoft Word (reference PDF)</th></tr>
<tr><td>${existsSync(join(SHOTS_DIR, safe, `ours-${String(p + 1).padStart(2, '0')}.png`)) ? `<img src="${ours}">` : '—'}</td>
<td>${existsSync(join(SHOTS_DIR, safe, `word-${String(p + 1).padStart(2, '0')}.png`)) ? `<img src="${word}">` : '—'}</td></tr>`;
    }
    return `<section><h2>${esc(r.name)}</h2>${pages === 0 ? `<p class="err">${esc(r.ourError ?? 'no pages')}</p>` : `<table class="side">${body}</table>`}</section>`;
  })
  .join('\n');
const html = `<!doctype html><html><head><meta charset="utf-8"><title>Lembaran DOCX validation</title><style>
body { font: 14px/1.4 system-ui, sans-serif; margin: 24px; color: #13251a; }
h1 { font-size: 20px; } h2 { font-size: 16px; margin-top: 32px; }
table { border-collapse: collapse; } td, th { border: 1px solid #c2d7c4; padding: 6px 10px; text-align: left; }
table.summary td:nth-child(4) { text-align: right; }
table.side td, table.side th { width: 46vw; vertical-align: top; }
table.side img { width: 100%; display: block; border: 1px solid #c2d7c4; }
table.side th { background: #f2f8f1; }
.err { color: #9b3f32; }
</style></head><body>
<h1>Lembaran DOCX validation — our reader vs Microsoft Word</h1>
<p>Inputs: <code>INPUT/DocxSample</code> (${samples.length} .docx). “Saved” and “Edited” are the bytes this engine
wrote; Word's column there means Word reopened them without a repair and repaginated them.</p>
<table class="summary"><tr><th>File</th><th>Word pages</th><th>Our pages</th><th>Δ</th><th>Word opens our save</th><th>Word opens our edit</th></tr>
${rows}
</table>
${sections}
</body></html>`;
writeFileSync(join(OUT_DIR, 'index.html'), html);

const mismatches = report.filter((r) => r.ourPages != null && r.wordPages != null && r.ourPages !== r.wordPages);
const broken = report.filter((r) => r.ourError || r.savedError || r.editedError);
console.log('');
console.log(`report:    ${join(OUT_DIR, 'index.html')}`);
console.log(`page counts match Word on ${report.length - mismatches.length}/${report.length} files`);
if (mismatches.length) console.log('mismatched:', mismatches.map((m) => `${m.name} (${m.wordPages}→${m.ourPages})`).join(', '));
if (broken.length) console.log('errors:', broken.map((b) => `${b.name}: ${b.ourError ?? b.savedError ?? b.editedError}`).join('; '));

cleanup(mismatches.length || broken.length ? 2 : 0);

function cleanup(code) {
  try { ws.close(); } catch { /* already gone */ }
  edge.kill();
  server.close();
  process.exit(code);
}
