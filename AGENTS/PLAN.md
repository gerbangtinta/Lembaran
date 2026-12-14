# Lembaran build plan

The masterplan, by version. A version is a release; inside it a section is a rule about the app,
written in the present tense, and the checkboxes are the work that makes the rule true. The open
version comes first, so "what is next" is the first heading; a shipped version stays below it as the
record, with its checked boxes and its struck-through audit trail intact.

| Version | State | Sections |
| --- | --- | --- |
| `0.1.4-alpha` — 2026-12-15 | open | Word-like DOCX GUI on the in-repo engine: render, ruler/outline, edit (formatting, table builder, picture position), surgical save, phone read shell |
| `0.1.3-alpha` — 2026-12-15 | open | Headless engines only (no UI): Raw WGSL True-DOD Graphics, Direct Binary OPC/ZIP Patcher, DOCX Engine, PPTX + Excel Engine |
| `0.1.0-alpha` — 2026-11-24 | open | A · B · C · D1–D5 (read-only readers, in order) |

A version closes when its boxes are ticked; a new one opens only when the user names it, and the
heading date is the day it was named. Order matters where noted. **One format at a time**: a chunk is
finished, tested and green before the next begins.

# 0.1.4-alpha — open, named 2026-12-15

Product rule: **the Word reader gets a Word-like GUI on the in-repo DOCX engine** — the document's
own paper, margins and text region, text flowing onto the next page at Word's break points, tables
splitting across pages with repeating header rows, pictures at their inline or anchored positions,
and an edit mode whose formatting ribbon, table builder and picture controls save back into the same
`.docx` by binary patch so the format is never broken. No new third-party dependency; the GUI lives
in `Lembaran.Docs`.

- [x] **Engine render path replaces `docx-preview`.** `feature/render/` opens the engine session
      (`DocxEngineSession.open()` → `paginate({ measurer: createCanvasTextMeasurer() })`), lays out
      every page at its own twip size and paints the flat True-DOD `PrimitiveBuffer` (page sheet,
      paragraph shading, table cells/borders, cropped pictures) to a per-page canvas through
      `createDodSurface(..., { preferBackend: 'canvas2d' })`; locked DOM text lines (runs, styles,
      lists, tab spacers, `PAGE`/`NUMPAGES`) sit above it for selection and crisp zoom. Every page
      selects the Canvas 2D tier on purpose: the GPU tiers reserve a 64-layer 1024² texture array
      (~256 MB) per canvas, which a multi-page document would multiply past GPU memory and the
      browser's context limit. Layout engine additions in the same slice: `word/styles.xml` chain
      resolution (`style.inherited`), `word/numbering.xml` list markers with hanging indents and tab
      spacers, cell text wrapping with content-driven row heights, `vMerge` spans, OOXML field
      parsing (`fldSimple` + complex `fldChar`), anchored-image offsets and table borders/cell margins.
      **Measured 2026-12-15:** reader entry **474.1 KB raw / 148.5 KB gzip** JS + **23.1 KB / 4.5 KB
      gzip** CSS; `docx-preview` and its `jszip` runtime dependency removed (`package.json`,
      `package-lock.json`); earlier published reader 148.8 KB gzip, so **+4.1 KB gzip** net for the
      ribbon, ruler, editor and engine UI. Verified headless in Edge: 5 fixture pages, 167 lines,
      header/footer "Page N of 5", landscape appendix 1056×816, zero external requests, no errors.
- [x] **Word chrome.** Horizontal paragraph ruler (shaded page margins, text region, first-line/
      hanging and left/right indent markers, tab stops) computed from the active paragraph's
      effective style; headings outline rail from `getOutline()` that jumps to the heading's page;
      page box and status bar; find moved to layout-driven highlights (`findLayoutHits`) so it
      spans formatting runs inside a line without mutating React-owned DOM.
- [x] **Edit mode.** Toolbar ribbon (`presentations/component/DocsRibbon.tsx`): style presets
      (Normal, Title, Subtitle, Heading 1–3), font family/size, bold/italic/underline, colour and
      highlight, alignment, line spacing, space after, indent, insert-table grid picker (6×6),
      insert image. Inline text editor lays over the selected paragraph or cell (double-click;
      Enter/blur commits, Escape cancels) and keeps the first run's formatting. The session gained
      table builder ops (`createTableGrid`, `insertTableRow`, `deleteTableRow`, `insertTableColumn`,
      `deleteTableColumn`, `setCellFill`, `toggleHeaderRow`, `mergeCellsRight`, section-aware
      `contentWidthTwipsAt`), cell/paragraph text and run/paragraph formatting helpers, block
      deletion and `updateImage`. Selecting a table cell or picture opens its contextual ribbon
      group: row/column add/remove, header repeat, merge right, cell shading; inline/anchored
      placement, width/height, X/Y offsets, rotation, crop per edge, delete.
- [x] **Surgical save.** `feature/save/writeDocx.ts` (mirrors the PDF writer's overwrite/copy/
      OneDrive-conflict flow, own code — never imports the PDF reader): `session.save()` →
      `serializeDocx(model, pkg)` writes only `word/document.xml`, merged `document.xml.rels`,
      merged `[Content_Types].xml` and new header/footer/media parts; an existing document keeps its
      own `styles.xml`, `numbering.xml`, `settings.xml` and every untouched part byte-for-byte
      (fixture test asserts identical CRC-32 for styles, numbering and `docProps/core.xml`, and
      no duplicate relationships). Save over the opened file handle/OneDrive ref, Save copy via the
      save picker, or replace the drive copy after a conflict. Fixture refreshed by
      `scripts/make-sample-docx.mjs`: header/footer with `PAGE`/`NUMPAGES`, inline + anchored PNG,
      page-splitting table with repeating header, explicit page break, landscape section break.
- [x] **Phone shell, own files.** `presentations/mobile/DocsMobileShell.tsx` +
      `presentations/mobile/docs-mobile.css`: pages, zoom/fit, find strip and page readout; phone
      editing is deliberately out of this slice (see `LIMITATION.md`).
- [x] **Gates.** `npm run typecheck`, `npm test` (**33** tests in `@lembaran/docs`: 22 engine + 11
      reader/find/edit), `npm run licenses:check` (10 dependencies), `npm run large-files:check`
      (`layout.ts` 1001 lines recorded), `npm run readers:check`, `npm run build` (11.2 s warm, 18.5 s cold); fonts in
      the built CSS resolved to `/fonts/*` by the Docs build plugin.
- [x] **Changelogs + dev notes:** `CHANGELOG.md` 0.1.4-alpha, `CHANGELOG-DEV.md` 2026-12-15,
      `DEVNOTES.md`, `FRAMEWORK.md` (docx-preview row retired), `LIMITATION.md`.
- [ ] Follow-up (deferred from 0.1.3's worker rule): run the DOCX engine inside a worker — the
      parser is Worker-safe, but `createCanvasTextMeasurer` needs the self-hosted font bytes
      registered in the worker and the session/RPC seam (Comlink) built first. Today it runs on the
      main thread, recorded like Excel and PowerPoint. Also deferred: undo/redo history, footnotes/
      endnotes/comments/tracked changes/text boxes, floating-text wrap around anchored images, row
      splitting across pages, header/footer images and tables, EMF/WMF pictures.

# 0.1.3-alpha — open, named 2026-12-15

Product rule: **headless engines and canonical OOXML document models only (strictly no UI)** so plugins
and format readers can sit on top cleanly. Graphics use **Raw WGSL True-DOD** (`@lembaran/graphics`,
WebGPU → WebGL2 → Canvas 2D fallback), text stays DOM, and saving always binary-patches from the canonical
OOXML model (`@lembaran/ooxml`) without re-compressing untouched media.

- [x] Adaptive long-term memory system (`AGENTS/LEARNED.md`, `AGENTS/PATTERNS.md`, `AGENTS/skills/adaptive-learning/SKILL.md`).
- [x] **`@lembaran/graphics` (`Lembaran.Graphics`):** Raw WGSL True-DOD packed 64-byte `Float32Array`/`Uint32Array` primitive buffer (`PrimitiveBuffer`), SDF WGSL + GLSL ES 3.00 (WebGL2) + Canvas 2D fallback (`createDodSurface`), Dawn lost-device classification, and LRU texture-array slot pool. Measured: **38.9 kB raw / 11.3 kB gzip**, 0 third-party dependencies.
- [x] **`@lembaran/ooxml` (`Lembaran.Ooxml`):** Direct binary OPC/ZIP surgical patcher (`OpcPackage`) — lazy Central Directory index (zero media decompression on open), native `CompressionStream('deflate-raw')` with `STORE` fallback, verbatim raw-stream copy for untouched media on save, OOXML unit & `<a:srcRect>` crop helpers. Measured: **19.4 kB raw / 5.5 kB gzip**, 0 third-party dependencies.
- [x] **`Lembaran.Docs/src/engine/` (Headless DOCX Engine):** Canonical Word-compatible `.docx` model, reader (`parseDocx`), writer/binary patcher (`serializeDocx`), `DocxEngineSession`, and Word-aligned integer-twip pagination & text-flow engine (`layout.ts`, `paper.ts`) covering formatting, font/heading/outline navigation, color/shading/highlight, font size, line spacing (row distance), space before/after, ISO/ANSI/custom paper sizes & margin presets (including mirrored margins & multi-column sections), ruler indents & tab stops, headers/footers + `PAGE`/`NUMPAGES` fields, `keepNext`/`keepLines`/`widowControl`, multi-page tables with repeating `<w:tblHeader/>`, section breaks, `<a:srcRect>` image crop, and True-DOD `PrimitiveBuffer` + locked DOM line projection. Measured: **93.2 kB raw / 23.7 kB gzip**.
- [x] **`Lembaran.Pptx/src/engine/` (Headless PPTX + Excel Engine):** Canonical PowerPoint-compatible `.pptx` model, reader (`parsePptx`), writer/binary patcher (`serializePptx`), and `PptxEngineSession` covering slides (add/delete/reorder/hide/notes), design themes/backgrounds, preset shapes, explicit layers (z-order, visibility, lock, native `<p:grpSp>` groups), cropped images, basic Excel features (formula evaluator `SUM`/`AVERAGE`/`MIN`/`MAX`/`COUNT`/arithmetic, formatted data tables `<a:tbl>`, native `<c:chart>` charts backed by embedded `.xlsx` workbooks), and True-DOD `PrimitiveBuffer` + DOM text projection. Measured: **61.9 kB raw / 16.2 kB gzip**.
- [x] Eliminate large-PDF stalls in `Lembaran.Pdf` (`usePdfDocument.ts`, `renderClient.ts`, `PdfViewport.tsx`, `feature/paginate/store.ts`, `gpuSurface.ts`): parallel render-worker init, windowed lazy page-box measurement (`anchor ± 8`), O(log N) binary-search `pageAtOffset` over cached offsets (zero per-scroll `offsetTop` DOM reads), and Dawn lost-device recovery via `@lembaran/graphics`.

**Out of scope for `0.1.0-alpha`, and not to be re-litigated mid-milestone:** any editing or saving,
annotations, sync, accounts, OCR, encrypted PDFs, forms, and every native shell (Tauri, Electron,
Capacitor). This is a read-only web reader. Cloud drives are *named* for later (see F), not built here.

# 0.1.0-alpha — open, named 2026-11-24

Product rule: **a document is read locally, in the browser, with nothing leaving the machine.** The
shell composes, the worker parses, the engine paints.

## A. Foundation

Rule: the repository builds, lints, type-checks, and enforces its own license and size records before
any reader exists.

- [x] npm workspaces (no task runner); `Lembaran`, `Lembaran.App`, `Lembaran.Pdf` — one folder per
      reader, Sanggar-style, each with its own `package.json`.
- [x] `AGENTS/` scaffold, root `AGENTS.md`, `.github/copilot-instructions.md`; three skills under
      `AGENTS/skills/` (`lembaran`, `license-compliance`, `planning-annotations`).
- [x] `LICENSES/*.txt`, `NOTICE`, `LICENSE` (GPL-3.0-only for the app; dependencies stay permissive),
      `AGENTS/FRAMEWORK.md`, generated `THIRD-PARTY-NOTICES.md`, and `LICENSE.txt`/`NOTICE.txt`/
      `THIRD-PARTY-NOTICES.txt` copied into `dist/` by the build so the served site carries them.
- [ ] In-app attribution dialog, generated from the same manifest, including the source offer.
- [ ] Publish the repository and put its URL in `package.json` `repository`, so the generated notices
      carry the Corresponding Source link the GPL requires.
- [x] `npm run licenses:check` fails on an unrecorded dependency, a missing license text, or a
      GPL/AGPL addition with no ADR. `npm run large-files:check` fails on a stale `LARGEFILES.md`.
- [x] CI: typecheck, test, licenses, large-files, build, and the hub-bundle adapter assertion.
      `.github/workflows/build.yml` runs `npm run gates` on every push and pull request (Node pinned by
      `.nvmrc`), and deploys the verified `dist/` to Cloudflare Pages from `main` — Pages hosts, it
      never builds.
- [x] Standard fonts: Calibri, Arial, Helvetica, Times New Roman, Times and Verdana are never bundled
      or served; Carlito, Liberation Sans, Liberation Serif and DejaVu Sans stand in under the
      document's own family names, vendored in `public/fonts` with their licences.

## B. Primitives (framework)

Rule: the framework supplies what every reader needs and nothing any reader draws.

- [x] `ReaderAdapter` contract + `ReaderContext`, and the source types a reader receives.
- [ ] Comlink worker RPC layer with transferable bytes. pdf.js runs its own worker today, so the seam
      exists before it is needed.
- [x] File System Access open/save-as; `FileSystemFileHandle` persisted in IndexedDB (Dexie) with
      permission re-prompt on gesture; `<input type=file>` fallback by feature detection.
- [x] OPFS source store: `lembaran/sources/<sha256>.bin`, written on ingest and read by the reader.
- [ ] Worker-backed OPFS writes (`createSyncAccessHandle`), thumbnails, text index.
- [x] Theme tokens and the phone hook live in `Lembaran.UI`. `Lembaran` ships no React, no CSS, no
      component — it is the platform layer only.
- [ ] Error boundary and progress events.
- [x] `_headers` with COOP/COEP for the static host.
- [x] Workbox service worker generated over the finished `dist/`, a precache manifest covering the hub
      and every reader entry document, an install button driven by `beforeinstallprompt` (share-sheet
      wording on iOS), and a "new version" reload bar. `sw.js` 21.7 kB raw / **7.6 kB gzip**, 12
      precached documents, 13.4 kB.
- [ ] Single-threaded fallback when `SharedArrayBuffer` is unavailable. Split out of the item above
      because it ships no code yet: the readers run single-threaded, but a host that drops COOP/COEP
      has not been exercised end to end.

## C. The hub is the dev surface

Rule: one server runs everything in development; the production hub imports no reader.

- [x] Format selector in `Lembaran.App`.
- [x] One dev server: Vite at the repo root serves `Lembaran.App/index.html` and every
      `Lembaran.*/index.html`; the hub **iframes** the reader in both dev and production, so the path
      that ships is the path that is tested.
- [ ] CI asserts the production hub bundle contains zero format-adapter references; hub ≤ 120 KB gzip.
- [x] OPFS handoff by iframe query (`?path=…&name=…`) rather than a postMessage handshake: one channel, no ordering to get wrong.
- [x] A hub that reads like an app, not a demo page: one sticky bar (brand, search, bind folder, theme),
      then Folder → Readers → Recent as sections; the phone gets tabs and one column instead.
- [x] Bind a folder once — `showDirectoryPicker` written to Dexie — and browse what is inside it, its
      subfolders included, every session: breadcrumb navigation, folders first, ten rows with their own
      scrollbar, and an `Expand` dialog at 90% of the window over a blurred page. `Change folder` rebinds
      without unbinding first; `Unbind` asks before it forgets. Firefox and iOS get a non-persistent
      `webkitdirectory` pick instead (nested paths included), and the UI says so.
- [x] Drop a single entry from Recent with the × on its row — no confirmation, the file is untouched.
- [x] **Merge PDF** as a hub tool, not a reader: a Tools section between Readers and Recent, a card with
      a small History button, multi-select from the bound folder (tickboxes) or uploads (drop / native
      folder picker), reorderable selection, a worker merge, and Preview / Download / Close. A bound
      folder keeps the result in its `merge/` folder; History lists and deletes those files. No bound
      folder means a memory-only result and no History. Measured: hub first load 120.4 → 122.2 kB gzip
      (the 120 kB target was already 0.4 kB over); merge worker 423.7 kB raw / 176.3 kB gzip as its own
      lazy chunk. Scope note: the “read-only” line above is stale — PDF editing and saving already ship.
- [x] **Compress PDF** as a second hub tool: the same `CompressDialog` DOM/CSS/JSX the PDF reader uses,
      rendered from `@lembaran/pdfkit/ui`; the hub supplies a worker-backed compression runner. A bound
      folder keeps outputs in `compress/` (local or OneDrive); otherwise the result row downloads it.
      The reader's in-place Compress path is untouched. Measured: hub first load 122.2 → 122.4 kB gzip;
      compress worker 425.1 kB raw / 176.8 kB gzip; shared dialog chunk 11.2 kB / 4.2 kB gzip.
- [x] Merge setting **Even page count**: a persisted tickbox on the merge dialog that appends one blank
      page (same paper as the last page) when the result is odd, for double-sided printing. Covered by
      three merge tests.

## D. Readers — one chunk at a time, in this order

Rule: each reader owns its logic and its GUI, runs its engine in a worker, and makes no external
request. Its own Playwright spec is part of the chunk, not a later task.

### D1. PDF
- [ ] `pdfjs-dist` adapter: continuous scroll, text layer, search, zoom, outlines.
- [ ] Self-hosted CMaps and standard font data; no CDN.
- [ ] Measured first load ≤ 0.50 MB gzip engine + ≤ 350 KB shell. Spec: open, page, search, zoom.

### D1b. Reader chrome — what makes it feel finished
- [x] Toolbar: grouped icon controls, page box, zoom readout, fit, annotate with four colours, find,
      theme, full screen. Tooltips and accessible names on every control.
- [x] Full screen on the reader root, with a slim translucent bar instead of the toolbar.
- [x] Page rail: thumbnails rendered lazily, current page marked, a dot where a page has notes.
- [x] Annotations: drag a rectangle, attach a note, four colours, delete. Normalised to the page box and
      stored in IndexedDB by content hash — the PDF itself is never modified.
- [x] Keyboard: `←` `→` `PageUp` `PageDown` pages, `+` `−` zoom, `0` fit, `H` highlight, `F` full screen,
      `Ctrl+F` find, `Esc` closes overlays. Ignored while typing in a field.
- [x] Status bar: page, zoom, note count, shortcut hint.
- [ ] Annotation list panel (jump between notes from a list, not only by scrolling).
- [ ] Export annotations as JSON/Markdown.

### D1c. One build, one site
- [x] `npm run build` builds the hub then every `Lembaran.<Format>` with a `lembaran` block.
- [x] The hub's reader registry is generated from the projects on disk; `readers:check` fails when stale.
- [ ] CI runs `gates` (typecheck, test, licenses, large-files, readers, build).

### D2. DOCX — shipped on the fallback engine
- [x] **Gate before writing the adapter:** the read-only payload question is answered — `@betteroffice/docx`
      keeps its layout in the editor module, so a reader would ship the 23.85 MB editing WASM it must never
      fetch. Gate failed; escalated as the plan allowed.
- [x] ~~`docx-preview` (Apache-2.0) adapter: real pages, zoom, page navigation, find with highlights,
      full screen, keyboard, phone shell. Own GUI. Fixture: `samples/hello.docx`, regenerated by
      `scripts/make-sample-docx.mjs`.~~ Superseded in `0.1.4-alpha`: the reader now renders through
      the in-repo `Lembaran.Docs/src/engine` and `docx-preview` is removed from the bundle.
- [x] ~~Measured: 148.8 KB gzip reader, 2 pages laid out, zero external requests (46 resources).~~
      Superseded by `0.1.4-alpha`: 148.5 KB gzip JS + 4.5 KB gzip CSS, 5 fixture pages, zero
      external requests.
- [ ] 20 real-world files still to be run through it; the fixture proves the pipeline, not the corpus.

### D3. PPTX
- [x] `@betteroffice/pptx` adapter: slide canvas, lazy thumbnail rail, keyboard navigation, zoom, full
      screen, phone shell. Own GUI.
- [x] Measured: 117.4 KB gzip reader + 43.7 KB gzip worker + 2.34 MB gzip self-hosted WASM; zero external
      requests; fixture `samples/hello.pptx`.
- [ ] Speaker notes are in the snapshot (`slide.notes`) but nothing shows them yet.
- [ ] Search inside a deck (`findText`) and hiding hidden slides.

### D4. XLSX
- [x] `@betteroffice/xlsx` adapter: sheet tabs, viewport paint, formula values. Own GUI. Fixture
      `samples/hello.xlsx` — 3 visible sheets + 1 hidden, `COUNTA`/`SUM`/`AVERAGE`/`MAX` formulas with
      calculated values, a merged title, a percentage format — regenerated by
      `scripts/make-sample-xlsx.mjs`.
- [x] Native scrollbars over a virtualized display list, click a cell to read it, find across every
      sheet, frozen panes honoured, hidden sheets kept out of the tab bar, zoom, full screen, phone shell.
- [x] Measured: reader **117.5 KB gzip** + CSS **2.6 KB** + WASM **7.58 MB → 2.91 MB gzip**, zero
      external requests; a 500-row workbook scrolls 9,484 px of content in a 656 px viewport and paints
      only the window.
- [ ] Editing, saving, pivot tables and VBA; the legacy binary `.xls` format.

### D5. CSV
- [x] `papaparse` + own virtualized grid: delimiter sniffing, streaming for large files. Own GUI.
- [x] Hold a note on whether the XLSX engine's grid could replace the custom one; measure before deciding.
      Answered: no — `@betteroffice/xlsx` costs 2.84 MB gzip to draw text that papaparse + 40 lines of
      range arithmetic renders from 7 KB.

## E. Assembly

- [ ] Production hub: launcher grid, iframe host, drag-drop routing, `share_target`.
- [ ] Cross-app e2e: every reader, hub embed, offline reload, mobile viewports, zero external requests.
- [x] Hosting: Cloudflare Pages as a direct-upload project fed by the workflow's artifact
      (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, optional `CLOUDFLARE_PAGES_PROJECT`); the build
      stays in GitHub Actions.
- [ ] ADR-001 TypeScript over C#; ADR-002 engine choice (with the LibreOffice/OnlyOffice rejection
      evidence); ADR-003 dev-hub selector.

## F. Deferred, named so nobody re-opens it

- Editing and saving (milestone 2). The adapter contract reserves the door; nothing else is built for it.
- Native shells. Rejected: web only, by the user's decision.
- Sync, accounts, collaboration. Out of scope *for this version*; a collaboration backend stays rejected,
  while connected drives are planned below.

### Cloud drives — OneDrive built 2026-11-25; Google Drive not started

Asked for by the user: open a document out of a **OneDrive** account, bind a folder from the hub, and save edits
back into it. OneDrive is built (see [ARCHITECTURE.md § Cloud drives](ARCHITECTURE.md#cloud-drives-onedrive-built-google-drive-not-started),
`Lembaran/src/cloud/`, and the 2026-11-25 entry in [CHANGELOG-DEV.md](CHANGELOG-DEV.md)). **Google Drive is
deliberately out of scope** — no provider registry exists, and the code names OneDrive rather than a union, so a
second drive would be a sibling module when it is wanted.

- [x] Treat a drive exactly like a picked file: the bytes land in OPFS and the reader opens a path, so no reader
      and no engine learns a drive exists. `DocumentSource` stays `opfs | bytes`; the drive reference rides on the
      recent record, which is what the save path reads.
- [x] OAuth 2.0 + PKCE through `@azure/msal-browser`, popup based, no client secret, tokens in the browser's own
      storage, `connect-src` listing `login.microsoftonline.com`, `graph.microsoft.com` and `*.sharepoint.com`.
      No Lembaran server, ever.
- [ ] Change detection: a `/delta` poll while the tab is visible. v1 checks the eTag when a save happens and
      reports a conflict, which is honest but not live.
- [x] Write-back: `If-Match` on every overwrite; `409`/`412` becomes a conflict the user resolves (*replace it* /
      *open theirs*), never a silent overwrite.
- [x] The two open questions are answered in ARCHITECTURE.md: the file manager is ours in the hub, and a save lands
      in place with eTag conflicts.
- [x] Disconnect path that forgets the account and the bound folder; offline reads the cached OPFS copy and a save
      says "sign in to OneDrive again" instead of writing anywhere else.
