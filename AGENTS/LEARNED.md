# Learned

Durable lessons, one line each. **Hard cap: 200 lines.** At the cap, consolidate before appending: promote
to [PATTERNS.md](PATTERNS.md) with a code pointer, move current state to
[DEVNOTES.md](DEVNOTES.md), move product direction to [PLAN.md](PLAN.md) §Product rule only with the
user's agreement, delete the rest. See
[skills/adaptive-learning/SKILL.md](skills/adaptive-learning/SKILL.md).

Checked against [PLAN.md](PLAN.md): a lesson that contradicts the product rule is a question, not a lesson.

## Standing rules

- a request arrives → confirm the plan in the user's own terms (what it does, done when, fallback, proof, files) and stop before editing · proven: `AGENTS.md` rule 1
- a feature ships → update both `AGENTS/CHANGELOG.md` (user terms) and `AGENTS/CHANGELOG-DEV.md` (code terms + measured numbers) in the same turn · proven: `AGENTS.md` rule 2
- a format needs a mobile layout → give it its own `.tsx` and `.css` under `presentations/mobile/`; never add phone `@media` rules or `isMobile` branches to desktop files · proven: `AGENTS.md` rule 8
- the hub is about to import a reader → stop; hub reaches every reader only through an iframe URL so the hub bundle cannot grow a reader by accident · proven: `Lembaran.App` + `readers:check`
- an engine is about to run on the main thread → move it behind a worker and transfer bytes as `Transferable` `ArrayBuffer`, never copy · proven: `AGENTS.md` rule 5
- a PDF opens a large file slowly → avoid copying `Uint8Array` twice and parsing `getDocument()` twice (main thread + render worker), never fire `Promise.all(doc.getPage)` across all pages on mount, and never read `offsetTop` in a per-scroll loop · proven: 2026-12-15 audit of `Lembaran.Pdf` (`usePdfDocument.ts`, `PdfViewport.tsx`, `renderClient.ts`)
- a GPU render fails with a Dawn buffer-size complaint on a tiny buffer → read it as a lost WebGPU device, not a size bug; classify the wording, fall back cleanly to WebGL2 (then Canvas 2D), and report the active backend · proven: 2026-12-15, `Lembaran.Graphics` (adopted from Cendekia/Lakaran)
- graphics rendering is needed across formats → use the shared Raw WGSL True-DOD `@lembaran/graphics` engine (packed `Float32Array` instance buffer + SDF shading + WebGL2/Canvas 2D fallback) instead of PixiJS or per-app ad-hoc shaders · proven: 2026-12-15 user decision, `Lembaran.Graphics`
- graphics are GPU-rendered and text is DOM-rendered → neither GPU buffers nor DOM HTML are ever the export source of truth; always serialize and binary-patch from the canonical OOXML model (EMU / twips / half-points) so Word/PowerPoint compatibility is never broken · proven: 2026-12-15, `0.1.3-alpha` architecture
- an OOXML `.docx` or `.pptx` is mutated → index only the ZIP Central Directory on open, re-compress only dirty XML parts (`CompressionStream('deflate-raw')` with `STORE` fallback), and copy untouched binary media streams verbatim so large graphic-heavy files mutate in milliseconds without bloat · proven: 2026-12-15, `Lembaran.Ooxml`
- the user asks for engine/model only → build strictly inside `Lembaran.<Pkg>/src/engine/` (or shared engine packages) with zero React/CSS/UI chrome · proven: 2026-12-15, `0.1.3-alpha`
- a code file reaches 1,000 lines → run `npm run large-files` so `AGENTS/LARGEFILES.md` stays in sync; a stale table fails `npm run gates` · proven: `scripts/large-files.mjs`
- DOCX pagination must match MS Word → never let browser DOM wrap prose; break lines and compute page/column/table splits in integer twips (`1/1440 in`) using OS/2 font metrics (`WinAscent + WinDescent`), `max(after, before)` spacing collapse, `keepNext`, `widowControl`, and repeating `<w:tblHeader/>`, then emit locked `(xPx, yPx)` coordinates to DOM · proven: `Lembaran.Docs/src/engine/layout.ts`
