# Dev changelog

What moved, by date, newest first. Files, tests, gates and numbers live here; the user-facing record
is in [CHANGELOG.md](CHANGELOG.md). Never rewrite an older day — append, and reverse a decision with a
`Reverted:` line that keeps its reason.

Current version: `0.1.4-alpha`, named 2026-12-15 (previous: `0.1.3-alpha`, named 2026-12-15; `0.1.0-alpha`, named 2026-11-24).

## 2026-12-17

- **Excel writer + New, and a per-card New | Open on the landing page:**
  - **The engine already ships the writer, so no second serializer was written (`Lembaran.Excel/src/feature/{workbook,new,save,edit}`).** `@betteroffice/xlsx`'s `WorkbookHandle` exposes `save(): Uint8Array`, `editCell`/`editCells`, `undo`/`redo`, `historyState()`, `cell()` and `cellRect()`; no dependency or WASM changed. The only hand-written OOXML is the blank seed (`feature/new/seed.ts`): a six-part one-sheet package (`[Content_Types].xml`, `_rels/.rels`, `xl/workbook.xml`, `xl/_rels/workbook.xml.rels`, `xl/worksheets/sheet1.xml`, `xl/styles.xml`) composed through `OpcPackage` (`@lembaran/ooxml/zip`) and opened by the engine, so a New workbook and an opened one take the same writer path afterwards. `feature/save/save.ts` mirrors Docs' handle/OneDrive/copy/conflict flow (its own copy, never imports another reader).
  - **GUI (`Lembaran.Excel/src/App.tsx`, `presentations/{layout,component,ui,mobile}`):** one absolutely placed in-cell editor in `.xl-holder` content space (scrolls with its cell, not over the grid), a formula bar, toolbar New/Open/Undo/Redo/Save/Save copy, dirty state read from the engine's `version()` against the last saved version (not a guess), `copy`/`paste` events with a quote-aware TSV parser (`feature/edit/clipboard.ts`), an unsaved-changes prompt before New/Open, a `beforeunload` guard, and the phone shell gets the formula bar plus New/Save actions. `?new=1` is handled in `main.tsx` → `ExcelApp autoNew`.
  - **Hub (`scripts/gen-readers.mjs`, `Lembaran.App/src/{App.tsx,feature/choose,feature/embed,presentations}`):** the `lembaran` manifest block gains `create: ready | planned` (default `none`), the generated registry carries it, `ReaderCard` renders New | Open from that card's own capability, `newDocumentHandoff` binds New to the card's own extension, and the global New-document button (always Word) is removed from both shells. Word `ready`, Excel `ready`, PowerPoint `planned` (disabled), PDF/CSV `none`.
  - **Tests:** `@lembaran/excel` **22 tests / 4 files**: the Node WASM round-trip proves an untouched `samples/hello.xlsx` save keeps every part's CRC-32 identical, edit → save → reopen keeps the value, undo/redo, and the generated seed opens, edits and saves. `@lembaran/app` **38 tests / 8 files**, including the new `registry.test.ts` (New binds to each card's own format; PDF/CSV stay open-only; PowerPoint stays planned).
  - **Measured:** Excel reader **420.25 KB raw / 129.49 KB gzip** JS (+12.0 gzip) + **19.21 KB / 3.73 KB gzip** CSS (+1.13) + unchanged **7,581.71 KB / 2,955.56 KB gzip** WASM; hub first load **414.65 KB / 123.51 KB gzip** (+1.11). No new third-party dependency; no network call added.
  - **Verified:** `npm run typecheck` (all workspaces), `npm test` (**286 passed, 1 skipped**), `npm run licenses:check` (17), `npm run large-files:check`, `npm run readers:check`, `npm run build` (14.8 s). Interactive GUI behaviour (editor placement, focus, save prompt) is covered by typecheck/build and the writer tests, not by a browser e2e run this turn.

## 2026-12-16

- **Handoff completion, table-break/orientation fixes, signature conditioning upgrade, and `¶ Breaks` toggle:**
  - **Docs section-table width & clean page termination (`Lembaran.Docs/src/feature/editor/bridge.ts`, `WordEditor.tsx`, `WordShell.tsx`, `docs.css`):** Fixed `buildPmDoc` section indexing (`sectionBreak[i]` governs preceding blocks, `model.section` governs the final section) so landscape tables in `Hydrogen Carrier - Hussein Nawoor.docx` use their 864 px column instead of portrait 624 px; added `.word-gap-mask` (`z-index: 3`) + `td.word-page-gap-cell { border: 0 }` so `rowspan` vertical borders never draw into margins or gaps; fixed `prevGeom.page.heightPx` in `calibrate()` so overflowing table rows relocate cleanly to the next page (zero `TR` overflows across all 20 Nawoor pages); added **`¶ Breaks`** toggle in `WordShell.tsx` (default OFF via `data-show-breaks="0"`).
  - **Signature conditioning & persistence (`Lembaran.Pdf/src/feature/annotate/inkImage.{ts,test.ts}`, `SignatureDialog.tsx`):** Replaced global-only background removal on `>= 24×24` images with a 16×16 local adaptive paper-colour grid (`buildLocalPaperGrid`), added `applyInkMono` (B&W toggle), `ceaseInkEdge` (Cease slider), live preview opacity via `blendOpacity`, an immutable initial auto-removed baseline with **Reset**, and `localStorage` persistence (`lembaran.pdf.inkAdjust`). `@lembaran/pdf` unit tests: 81 passed (1 skipped).
  - **ScanPanel UI & desktop preview cap (`Lembaran.App/src/presentations/hub.css`):** Capped `.hub-scan-preview img` at `max-height: 360px` after verifying `ScanPanel` (desktop) and `MobileScanPanel` (mobile) in headless Edge (`hasDownload: true`, zero overflow/errors).

- **Real-file hardening round — driven by `INPUT/DocxSample` and the user's own testing (`Lembaran.Docs`):**
  - **Section styling moved to node decorations (`feature/editor/pagination.ts` + `WordEditor.tsx`).** `applySectionWidths` wrote `marginLeft`/`width` onto PM-owned DOM via `nodeDOM` — explicitly forbidden territory, dropped on every redraw, and boundary positions resolve to the container so a multi-section document (portrait → landscape → portrait, e.g. `Hydrogen Carrier - Hussein Nawoor.docx`) got the last section's width everywhere. `computeSectionSpecs` now emits `Decoration.node` styles per top-level block; PM re-applies them on every redraw. Verified headless: the first paragraph sits at sheet-left + 96 px margin, three distinct section geometries, text never escapes its paper.
  - **`sectPr` parse fix (`engine/parse.ts`).** Real Word writes attributes on the tag (`<w:sectPr w:rsidR="…">`); the parser required a bare `<w:sectPr>` and silently dropped **every mid-body section break of every real file** (the Nawoor file parsed as 1 portrait section instead of 3; 17 all-portrait sheets). With the tolerant `<w:sectPr[^>]*>` match the engine lays out portrait 1 → landscape 6 (1056×816) → portrait 12. Regression test `src/validation/sections.test.ts` (skips when `INPUT/` is absent).
  - **Real table grids (`feature/editor/{schema,bridge,commands}.ts`, `engine/layout.ts`).** `toDOM` emits a `<colgroup>` from `colWidths` (a 3:1:1 file no longer renders 1:1:1 under `table-layout: fixed`); `buildPmDoc` scales each table's grid to **its own section's** text column (the landscape appendix no longer stretches an A4 table — both Nawoor tables now render exactly 864 px); the engine layout clamps its grid the same way; and column add/delete repairs `colWidths` after prosemirror-tables' structural change so the model keeps real widths.
  - **One-way formatting fixed twice over (`feature/editor/{commands,schema}.ts`).** (1) The run mark's `toDOM` passed a **style object** where ProseMirror assigns `dom.style.cssText` — the browser discarded it, so bold/size/colour/highlight applied to the model but never rendered; now serialized with `runSpanStyleText`. (2) `formattingAt` read `selection.$from.marks()` for a range — at a run boundary PM reports the *preceding* run's marks, so selecting a file-bold word that isn't first in its paragraph made every toggle re-apply bold ("can bold but not unbold"); `runMarksAtSelection` now reads the first text node inside the selection. Verified end-to-end headless on real-file bold (`Task 1:`): ribbon and Ctrl+B both cycle 700→400→700. Regression test `src/validation/unbold.test.ts`.
  - **Page breaks made visible (`schema.ts`, `WordEditor.tsx`, `docs.css`).** `WORD_SHEET_GAP` 24 → 40 and every inter-sheet gap carries a "Page N" chip (`.word-break-label`). A table crossing a page break ends and restarts on paper: the break between rows renders as a real `<tr><td colspan=grid>` (a bare div gets wrapped in an anonymous cell only as wide as one column), and `tr:has(+ .word-page-gap-row)` rules draw the closing/opening borders on the actual rows — a vertical merge stays open through the break exactly the way Word draws it.
  - **Ruler snapping (`WordRuler.tsx`).** Margin boundaries, indents and tab stops snap to 1/8 inch (180 twips); hold **Alt** to place freely.
  - **Ctrl+Z/Ctrl+Y after chrome clicks (`WordEditor.tsx`, `App.tsx`).** The real bug was focus: a ribbon/title-bar click moves focus to the button, and ProseMirror's keymap never sees the next Ctrl+Z. Every `runCommand` now returns the caret to the document (header/footer editing excepted) and the caret goes back after a save. Keyboard undo/redo verified with real CDP key events.
- **Hub New/Open on the landing window (`Lembaran.App`):** `Handoff.blank` + `frameUrl` → `/docs/?new=1`; `openAnyDocument` picks any known extension, routes by magic bytes (`feature/launch`'s sniffer), keeps the handle for save-back. Docs `main.tsx` accepts `?new=1` → `DocsApp autoNew`. Verified headless: New opens `/docs/?new=1` inside the hub frame with a blank editable page; the landing carries "Open a file" + "New document" on desktop and phone.
- **Scanned-look tool (`Lembaran.PdfKit/src/scan/` + `Lembaran.App/src/feature/scan/` + `ScanCard`/`ScanPanel`/`MobileScanPanel`):** pdf.js rasterises each page in a lazy worker (chunk 872.7 kB raw, fetched only when the tool first runs; `window`/`document` shims so pdf.js spawns a real nested worker instead of leaking its fake-worker traffic), then tilt → feeder warp → tonal wash → sensor grain → JPEG re-embed via pdf-lib. Sliders Shape/Color/Scale/Rotation, Color|Black & white, live page-1 preview (debounced, one page), Randomize/Reset, Generate re-seeds the per-page tilt/warp, output to `scanned/` or download. **The default is a flat, undistorted scan** (Shape 0, Rotation 0) — Randomize makes it look re-shot. Scale also softens focus at the low end so the slider reads at a glance (verified headless: raster 954 px at 10 → 1706 px at 90; mono preview valid). Pure math unit-tested in `scan.test.ts` (13 tests): determinism, believable random ranges, warp bounds, colour wash, B&W luma collapse, grain growth, edge vignette.
- **Signature auto background remover (`Lembaran.Pdf/src/feature/annotate/inkImage.ts` + `SignatureDialog.tsx` + `ImageItem.opacity` plumbing):** uploaded signature/stamp photos get their paper dropped automatically — border colour is the lightest frequent border bin (robust to a stroke touching the photo edge), a flood fill removes edge-connected paper without punching holes into closed letters, and only pixels touching removed paper get the soft halo. Sliders: **Blend** (placement opacity 1 → 0.5, applied in preview and at bake via `drawImage opacity`), **Color ramp** (gamma toward dark ink, endpoints preserved), **Edge** (alpha box blur, sharp → feathered). The cleaned PNG is what is kept and placed; `PresetPick.opacity` carries the blend into `ImageItem`. Verified headless end-to-end with a synthetic photographed signature (CDP file injection): adjust panel → sliders → placed ink at `opacity: 0.6`. Unit tests in `inkImage.test.ts` (closed-letter pockets survive, edge-touching ink survives, ramp/edge/blend math).
- **Validation harness against the user's Microsoft Word (`scripts/validate-docx.mjs` + `scripts/word-reference.ps1` + `Lembaran.Docs/src/validation/roundtrip.test.ts`):** engine round-trip (every real sample parses, saves and re-edits with untouched parts CRC-identical — 46 tests incl. 14 file cases), Word COM as the oracle (page counts + reference PDFs + reopening what we saved), our readers headless for page counts and side-by-side screenshots, and `dist` → `.tmp/validation/index.html` report. `npm run validate:docx`.
- **Verified today:** all workspaces typecheck; 149 tests green (docs 48 incl. 2 new real-file regressions, app 35, pdfkit 13, pdf 80, framework/… rest); `licenses:check` 17 deps (pdfjs-dist recorded already; scan adds no dependency); `large-files` refreshed (6 files); full `npm run build`; headless smokes: unbold cycle, ruler-snap targets, Nawoor tables (864 px grids, break borders, vMerge spans), scan worker (mono/scale/generate), signature flow, hub New/Open, zero external requests. Reader bundle: **751.8 KB raw / 232.2 KB gzip** JS (+ 0.6 KB CSS) after the section decorations and break labels; scan worker is its own lazy 872.7 KB chunk.

## 2026-12-15

- **Word-like continuous editor on a ProseMirror core — supersedes the same day's earlier "Reader GUI" bullet above (`Lembaran.Docs`, `0.1.4-alpha`):**
  - **Editing core: `prosemirror-*` (MIT, 7 direct packages).** Chosen over CKEditor 5 (GPL), ONLYOFFICE (AGPL) and SuperDoc (unresolved licensing) to avoid GUI contamination, and over a hand-rolled contenteditable. Installed: `prosemirror-model` 1.25.13, `state` 1.4.4, `view` 1.44.4, `keymap` 1.2.3, `commands` 1.7.2, `history` 1.5.3, `tables` 1.8.5 (unused direct deps `gapcursor`/`inputrules`/`schema-list`/`transform` removed from `package.json`; `transform` stays transitive). `AGENTS/FRAMEWORK.md` gained the row (270.0 KB raw / 83.0 KB gzip minified ESM), the reader row and the totals were re-measured, and `THIRD-PARTY-NOTICES.md` was regenerated (licenses:check 17 direct deps).
  - **Editor feature layer (`Lembaran.Docs/src/feature/editor/`):** `schema.ts` (wordSchema: paragraph/run/image/sectionBreak/table nodes with Word CSS emitted inline from `paragraphCss`, list markers via `data-list-marker` + `--word-marker-w`), `bridge.ts` (`buildPmDoc`/`modelFromPm` — every PM transaction syncs the canonical engine model, `loadImageSrcMap`, `wordCount`), `pagination.ts` (`computeGapSpecs` places one page-gap widget per page at the engine's own break position — inside a split paragraph, before a block, or between table rows; `sheetLayoutFor` paints page geometry), `commands.ts` (~formatting/table/image/ruler commands, `formattingAt` snapshot, undo/redo), `find.ts` + `match.ts` (find over PM text spanning runs and soft line breaks, decorations `word-hit`), `plugins.ts`, `ids.ts`. Tests: `bridge.test.ts` + `pagination.test.ts` + `match.test.ts`.
  - **Word GUI (`src/presentations/`):** `layout/WordEditor.tsx` (1400+ lines, now recorded in `AGENTS/LARGEFILES.md`) mounts one ProseMirror flow over painted page sheets, calibrates the page-gap widget heights against the sheets by DOM measurement, hosts editable header/footer zones (`{PAGE}`/`{NUMPAGES}`), the anchored-picture overlay (drag/resize/rotate) and section widths; `layout/WordShell.tsx` (title bar New/Open/Save/Save copy/Undo/Redo, nav pane Pages/Headings, status bar with page/break navigation, word count, zoom, unsaved-changes and OneDrive-conflict dialogs); `component/WordRibbon.tsx` (fixed-height, never-wrapping Home/Insert/Layout/Header&Footer + contextual Table/Picture tabs); `layout/WordRuler.tsx` (draggable margins, indents, tab stops); `App.tsx` rewritten around `session`/`measurer` state, New blank documents (`newBlankDocx`), dirty tracking, find via the editor handle, fit-to-width zoom and `Ctrl+S`/`Ctrl+F` only (the document owns every other key); `DocsMobileShell.tsx` + `docs-mobile.css` rewritten as the read-only phone shell; `docs.css` rewritten for the `word-*` chrome. Deleted the superseded first-attempt GUI: `DocsShell`, `DocsViewport`, `DocsPage*`, `DocsRuler`, `DocsTextEditor`, `DocsRibbon`, `DocsOutline`, `DocsToolbar`, `DocsStatus`, `feature/find/`, `feature/paginate/`, `feature/render/{targets,images}.ts` (the find matcher moved to `feature/editor/match.ts`; `format.test.ts` re-targeted at the session API).
  - **Calibration fix worth remembering:** ProseMirror reuses a same-key widget's DOM element and never re-runs its builder, so height-only recalibration must write the live element directly (`WordEditor.tsx` does, after `coordsAtPos` proved unable to resolve table-row boundaries — the loop now measures the `<tr>`/first-line/widget-bottom in the DOM; every page of the fixture lands within 2 px of its sheet's top margin band).
  - **Hub auto-routing (`Lembaran.App`):** `public/manifest.webmanifest` declares `file_handlers` (one handler at `/` for `.pdf/.docx/.pptx/.xlsx/.xlsm/.csv/.tsv`); new `src/feature/launch/` — `sniff.ts` (magic bytes: `%PDF-` in the first KB, ZIP local-entry names `word/document.xml`/`ppt/presentation.xml`/`xl/workbook.xml`) and `launch.ts` (`launchQueue.setConsumer` before first render in `main.tsx`; ingest + keep the handle + `location.replace('/<slug>/?path=…')`); `public/share-sw.js` now sniffs bytes before the file name, so a renamed file routes to the reader that can parse it. Tests: `launch/sniff.test.ts` (4), `manifest.test.ts` file_handlers, `shareTarget.test.ts` sniff/override.
  - **Verified:** `@lembaran/docs` typecheck + **32 tests** (8 files), `@lembaran/app` typecheck + **35 tests** (7 files), full `npm run gates` (typecheck, test, licenses:check 17, large-files:check 6 files, readers:check, build 14.1 s) clean. Headless Edge smoke over `dist/` (CDP, real typing): 5 fixture sheets + 145 paragraphs, gap calibration within 2 px on every page (including the mid-table split), caret typing → dirty dot → undo/redo, ribbon grid 2×3 table insert → contextual Table tab → row add, find "banana" 2 hits with stepping, header edit committing `{PAGE}`, unsaved-changes dialog → Don't save → blank `Document1.docx` typed into, zero external requests. **Measured reader: 748.3 KB raw / 231.2 KB gzip JS + 31.2 KB / 5.9 KB gzip CSS** (was 474.1/148.5 JS; the ProseMirror core is the +83.0 KB gzip); MSAL stays a lazy 317.0 KB / 81.4 KB gzip chunk.

- **Word-like DOCX GUI on the in-repo engine (`Lembaran.Docs`, `0.1.4-alpha`):**
  - **Engine upgrades (`Lembaran.Docs/src/engine/`):** `model.ts` adds `DocxStyleDefaults` (`style.inherited`, never serialized) with `effectiveParagraph` / `effectiveRunStyle`, and `DocxTableBlock.cellPaddingTwips`. `parse.ts` resolves `word/styles.xml` (`docDefaults` + basedOn chain + outline levels + heading names), `word/numbering.xml` (bullet vs numbered, per-level indents), complex and simple OOXML fields (`fldChar`/`instrText`/`fldSimple` → `DocxRun.field`), all header/footer reference types, anchored-image `posOffset`, picture rotation/border, table borders, cell margins/widths and row heights, and finds the trailing `<w:sectPr>` from the end of the body so a mid-body section break no longer corrupts the final section. `layout.ts` (1001 lines, now recorded in `AGENTS/LARGEFILES.md`) consults the style chain, emits list markers (`•`, `◦`, `▪`, `1.`, `2.`…) with hanging indents and tab-spacer run slices (`tabTwips`), measures table cells paragraph-by-paragraph with wrapped lines and content-driven row heights, honours `gridSpan`/`vMerge` spans and runs cell line indices continuously, and adds `lastInBlock` to `DocxLineProjection`. `session.ts` adds table builder ops (`createTableGrid` with section-aware `atIndex`, `insertTableRow`, `deleteTableRow`, `insertTableColumn`, `deleteTableColumn`, `setCellFill`, `toggleHeaderRow`, `mergeCellsRight`), `contentWidthTwipsAt`, `findParagraph`, `setParagraphText`, `setCellText`, `updateAllRunsStyle`, `updateCellRunsStyle`, `updateCellParagraphStyle`, `deleteBlock`, `updateImage`, `imageBytes`, and generated ids now use the `gen-` prefix so they cannot collide with parsed ids. `serialize.ts` keeps an existing document's `styles.xml`/`numbering.xml`/`settings.xml`, merges `[Content_Types].xml` and `word/_rels/document.xml.rels` instead of replacing them, allocates collision-free `rId`/media/header/footer names, remembers a freshly allocated media path on the block so a second save reuses the part, writes `<w:tab/>` for tab characters, emits `tblCellMar` when set, and prefers an explicit `styleId` over a derived `HeadingN`.
  - **Reader GUI (`Lembaran.Docs/src/feature/`, `src/presentations/`):** removed `docx-preview` from `package.json`/`package-lock.json`. `feature/render/render.ts` (`openDocx`, `relayout`, `layoutPageWidth`), `images.ts` (`loadDocxImages`/`disposeImageCache` via `session.imageBytes` + `createImageBitmap`), `targets.ts` (target map, paragraph/cell/picture hit-testing, bounds, ruler metrics, `styleSnapshot`). `presentations/layout/viewport/` now owns `DocsViewport`, `DocsPage` (DOD canvas canvas + locked DOM line layer + selection boxes + inline editor + find `<mark>`s), `DocsPageCanvas` (`createDodSurface(canvas, { preferBackend: 'canvas2d' })` — GPU tiers reserve a 64×1024² texture array ≈ 256 MB per canvas, too heavy for one surface per page), `DocsRuler`, `DocsTextEditor` (commits the textarea's live value on Enter/blur, cancels on Escape), plus `DocsRibbon`, `DocsOutline`, updated `DocsToolbar`/`DocsStatus`/`DocsShell`, and its own phone shell `presentations/mobile/DocsMobileShell.tsx` + `docs-mobile.css`. `feature/edit/format.ts` adds style presets, run/paragraph patches, target text get/set, insertion index and `prepareImageFile` (PNG/JPEG/GIF/WebP → data URL scaled to the text region). `feature/save/save.ts` is the Docs copy of the handle/OneDrive overwrite/copy/conflict flow (no PDF-reader import). Find is now layout-driven (`feature/find/highlight.ts`: `findLayoutHits`, `lineText`, `lineKey`) so hits span formatting runs inside a line and React-owned DOM is never mutated. `App.tsx` wires open, session, layout refresh, selection, edit/save/conflict, outline, ruler, find and mobile/desktop shells; `vite.config.ts` gained `fontsAtSiteRoot()` because `base: '/docs/'` rebased the shared `@font-face` URLs to `/docs/fonts/*` (404) instead of the site-root `/fonts/*`.
  - **Fixture & docs:** `scripts/make-sample-docx.mjs` regenerates `samples/hello.docx` (6.8 KB) with header/footer (`PAGE`/`NUMPAGES`), generated PNG, inline + anchored pictures, a 35-row page-splitting table with a repeating header, explicit page break and Letter-landscape section break. `AGENTS/PLAN.md` opens `0.1.4-alpha`; `AGENTS/FRAMEWORK.md` retires the `docx-preview`/`jszip` reader rows (10 third-party dependencies remain); `THIRD-PARTY-NOTICES.md` regenerated (15 notices incl. tooling); `AGENTS/LIMITATION.md`, `AGENTS/DEVNOTES.md` updated.
  - **Verified:** `@lembaran/docs` **33 tests** (8 files; +19: 9 in `render-engine.test.ts`, 4 in `targets.test.ts`, 4 in `format.test.ts`, 2 in `matches.test.ts` additions); `npm run typecheck`, `npm test`, `npm run licenses:check` (10), `npm run large-files:check`, `npm run readers:check`, `npm run build` clean. Headless Edge smoke (CDP over `dist/`): 5 fixture pages, 167 line elements, 5 canvases, header/footer "Page N of 5", 1056×816 landscape page, zoom/fit, edit ribbon, paragraph selection + ruler markers, text edit commit, 2×3 table insertion (fits section width) and find "banana" → 2 marks; only a bare-server favicon 404. Measured reader: **474.1 KB raw / 148.5 KB gzip** JS + **23.1 KB / 4.5 KB gzip** CSS (previously 148.8 KB gzip JS; `docx-preview` removed, +4.1 KB net for the GUI). MSAL stays a lazy 317 KB / 81.4 KB gzip chunk.

- **Word-aligned DOCX pagination & paper formatting (`Lembaran.Docs/src/engine/`):**
  - Added `paper.ts` (`DOCX_PAPER_SIZES` for A3–A6, B4–B5, Letter, Legal, Tabloid, Executive, Statement, Folio, `customPaperMm`/`customPaperIn`, `DOCX_MARGIN_PRESETS` including `mirrored`, `DocxColumns`, `DocxPageBorders`) and wired `w:cols`, `w:pgBorders`, `w:mirrorMargins`, `w:keepLines`, `w:widowControl`, `<w:br w:type="page"/>`, and `<w:lastRenderedPageBreak/>` into `model.ts`, `parse.ts`, and `serialize.ts`.
  - Added `layout.ts` (`layoutDocument`, `BlockLayoutCache`, `os2LineHeightTwips`, `createCanvasTextMeasurer`, `createFallbackTextMeasurer`): computes line breaks, ruler indents/tabs, `max(prevAfter, nextBefore)` spacing collapse, `keepNext`, `keepLines`, `widowControl`, multi-page table splitting with repeating `<w:tblHeader/>`, multi-column/multi-section breaks, and `PAGE`/`NUMPAGES` resolution in integer twips, emitting locked `DocxPageBox[]` (`PrimitiveBuffer` + `DocxLineProjection[]`).
  - Wired `paginate()`, `setMarginPreset()`, `setColumns()`, `setPageBorders()` into `DocxEngineSession` and verified with 4 new tests in `layout.test.ts` (**14 tests** passing in `@lembaran/docs`).
- **Large-PDF stall fixes (`Lembaran.Pdf`):**
  - `Lembaran.Pdf/src/feature/open/{usePdfDocument.ts,renderClient.ts}`: start `createPdfRenderClient` in parallel with `openPdf` instead of sequentially after it.
  - `Lembaran.Pdf/src/feature/paginate/store.ts` (+ `store.test.ts`, +1 test) & `PdfViewport.tsx`: replaced linear `pageAtOffset` with O(log N) binary search over `cachedOffsetsRef` (zero `offsetTop` DOM reads per scroll frame), and replaced eager `Promise.all(doc.getPage)` over `1..N` pages with `windowedUnmeasuredSources(pages, anchor, measured, 8)`.
  - `Lembaran.Pdf/src/presentations/layout/viewport/gpuSurface.ts` & `Lembaran.Pdf/package.json`: wired `isDawnDeviceLostError` from `@lembaran/graphics` into `createGpuTileSurface` so Dawn device loss clears `sharedGpuPromise` and falls back to WebGL2 / Canvas 2D.
- **Adaptive memory system (`AGENTS/LEARNED.md`, `AGENTS/PATTERNS.md`, `AGENTS/skills/adaptive-learning/SKILL.md`, `AGENTS.md`, `AGENTS/skills/lembaran/SKILL.md`):**
  - Adopted Cendekia's two-surface long-term memory discipline: `LEARNED.md` (durable one-line lessons, 200-line cap) and `PATTERNS.md` (proven architectural patterns with real file pointers), seeded with Lembaran's architecture rules, the 4 large-PDF bottleneck findings, Dawn lost-device classification, Raw WGSL True-DOD graphics, and direct binary OPC patching.
- **`0.1.3-alpha` headless engine stack — strictly model + engine only, zero UI, zero new third-party dependencies:**
  - **`Lembaran.Graphics/` (`@lembaran/graphics`, 38.9 kB raw / 11.3 kB gzip):** Added True-DOD `PrimitiveBuffer` (`dod.ts`, 64-byte cache-line-aligned `Float32Array`/`Uint32Array` dual views, zero-copy transferable & `SharedArrayBuffer`-ready, back-to-front `hitTest`), raw SDF WGSL + GLSL ES 3.00 shaders (`shaders.ts`), Dawn lost-device error classifier (`diagnostics.ts`), and 3-tier `createDodSurface` (`surface.ts`: WebGPU → WebGL2 → Canvas 2D with LRU `TextureSlotPool`). Verified with 5 unit tests (`dod.test.ts`).
  - **`Lembaran.Ooxml/` (`@lembaran/ooxml`, 19.4 kB raw / 5.5 kB gzip):** Added `OpcPackage` (`zip.ts`, `crc32.ts`, `deflate.ts`) for direct binary ZIP surgical patching (lazy Central Directory index, native `CompressionStream('deflate-raw')` with `STORE` fallback, verbatim raw-stream copy for untouched media preserving CRC-32) plus OOXML unit/XML/`<a:srcRect>` crop helpers (`xml.ts`). Verified with 3 unit tests (`zip.test.ts`).
  - **`Lembaran.Docs/src/engine/` (57.3 kB raw / 14.7 kB gzip):** Added Word-compatible headless DOCX `model.ts`, `parse.ts`, `serialize.ts`, and `session.ts` (`DocxEngineSession`) supporting formatting, headings/outline navigation, color/highlight/shading, font size, line spacing, space before/after, paper sizes, margins, ruler indents & tab stops, headers/footers + `PAGE`/`NUMPAGES` fields, tables (`tblGrid`, `gridSpan`, `vMerge`, `tblHeader`, shading), multi-section breaks, `<a:srcRect>` image crop, verbatim binary patching, and True-DOD `PrimitiveBuffer` + DOM text/ruler projection. Verified with `engine.test.ts` (10 total tests in `@lembaran/docs`).
  - **`Lembaran.Pptx/src/engine/` (61.9 kB raw / 16.2 kB gzip):** Added PowerPoint-compatible headless PPTX `model.ts`, `excel.ts`, `parse.ts`, `serialize.ts`, and `session.ts` (`PptxEngineSession`) supporting slides (add/delete/reorder/hide/notes), design themes/backgrounds, preset shapes, layers (z-order, visibility, lock, `<p:grpSp>` groups), cropped images, basic Excel formula engine (`SUM`/`AVERAGE`/`MIN`/`MAX`/`COUNT`/arithmetic + currency/percent/number formatting), native `<c:chart>` with embedded `.xlsx` workbook (`ppt/embeddings/Microsoft_Excel_WorksheetN.xlsx`), verbatim binary patching, and True-DOD `PrimitiveBuffer` + DOM text projection. Verified with `engine.test.ts` (7 total tests in `@lembaran/pptx`).

## 2026-12-12

- **Compress PDF as a hub tool, on the reader's own dialog (`Lembaran.PdfKit/`, `Lembaran.App/src/feature/compress/`, `presentations/component/{CompressCard,CompressPanel}`, `mobile/MobileCompressPanel`, `Lembaran.Pdf/src/presentations/ui/CompressDialog.tsx`):**
  - Added `@lembaran/pdfkit` (`Lembaran.PdfKit`) as the shared PDF library: the compression engine moved
    out of `Lembaran.Pdf/src/feature/compress/` (that folder is now a one-line re-export), the
    `CompressDialog` moved to `@lembaran/pdfkit/ui`, and its `compress.css` carries the exact
    `pdf-modal`/`pdf-check`/`pdf-chip`/`pdf-size`/`pdf-ghost`/`pdf-primary` rules. The reader and the hub
    render the same component and classes; the reader's `pdf.css` still has its copy, so the reader is
    visually unchanged.
  - `images.ts` now encodes through `OffscreenCanvas` when it exists and falls back to a DOM canvas, so
    the engine works in a worker. `Lembaran.PdfKit/src/settings.ts` holds the presets/ladder/types with
    no `pdf-lib` import; the shared dialog imports that, which keeps `pdf-lib` out of the hub's UI chunk.
  - `CompressDialog` takes a required `compressWith(options)` runner. The reader's wrapper supplies
    `compress(baked, options)`; the hub supplies `compress.worker.ts` over a client that writes the file
    once and sends only options per pass. `canOverwrite` stays false in the hub; the save writes into
    `compress/` (local `readwrite` or a OneDrive child) or leaves a Download row when no folder is bound.
  - Added the **Compress PDF** card to both Tools layouts and the lazy `CompressPanel` /
    `MobileCompressPanel` popups. The original reader Compress button/dialog is untouched.
  - Merge gained a persisted **Even page count** toggle (`localStorage['lembaran.merge.even']`):
    `PdfMerger.finish({ evenPages })` appends one blank page of the last page's paper when the count is
    odd, and `MergeOutcome.padded` carries it into the result strip.
  - Measured: hub first load **122.2 → 122.4 kB gzip** (CSS 7.37 kB gzip), merge worker
    **423.9 kB raw / 176.4 kB gzip**, compress worker **425.1 kB raw / 176.8 kB gzip**, shared compress
    dialog chunk **11.3 kB / 4.2 kB gzip**, compress CSS **3.3 kB / 0.95 kB gzip**; the hub's initial
    and compress UI chunks contain no `PDFDocument`/`pdf-lib`.
  - Verified: `npm run typecheck` clean; **45** framework tests, **29** hub tests (merge even-pages +3),
    **72** PDF reader tests, **3** PdfKit tests, all workspaces green; `licenses:check`, `large-files:check`
    (`hub.css` 1,871 lines), `readers:check`, `npm run build` (10.9 s).

## 2026-12-11

- **Merge PDF hub tool (`Lembaran.App/src/feature/merge/`, `presentations/component/Merge*`, `mobile/MobileMergePanel`, `Lembaran/src/{folders,opfs,cloud}`):**
  - Added a **Tools** section between Readers and Recent and a phone **Tools** tab. The card has
    **Choose files** and a small **History** button; the panel, history and preview are lazy chunks, so
    the hub's first load only grows by the card and section. New files: `feature/merge/{store,select,names,merge,merge.worker,client,history,index}.ts`
    (+ `names.test.ts`, `select.test.ts`, `merge.test.ts`; 14 new tests), `MergeCard`, `MergePanel`,
    `MergeHistory`, `MergePreview`, `MobileMergePanel`.
  - Selection is tick-order and reorderable: bound-folder PDFs in a filterable checklist (outputs under
    `merge/` excluded), or uploads by drop, multi-file picker or one-off native directory picker.
    Guarded at 50 PDFs / 250 MB, warning above 100 MB.
  - The merge runs in `merge.worker.ts` with **`pdf-lib` 1.17.1 (MIT, already recorded)**. `PdfMerger`
    keeps one destination open, copies one source at a time, reports progress after each, and transfers
    each input and the result as an `ArrayBuffer`. Encrypted/corrupt inputs are refused by file name.
  - A bound local folder gets `<bound>/merge/<name>.pdf`; `readwrite` is requested on the Merge click,
    not at bind. A bound OneDrive folder gets a `merge` child through Graph
    (`ensureChildFolder`/`uploadFile`), with `fakeEnsureFolder`/`fakeUpload`/`fakeDelete` for
    `?drive=fake`. History reads that folder (`listFolder` / `listChildren`) and supports Preview,
    Download and **Delete** (local `removeFolderEntry`, drive `deleteItem`). No bound folder (or the
    one-off `webkitdirectory` fallback) means a memory-only result with Preview / Download / Close and
    no History.
  - Preview is the PDF reader in an iframe at a temporary `lembaran/preview/<uuid>.pdf` OPFS copy;
    `putPreview` / `clearPreviews` were added and the copy is removed when the window closes.
  - Measured: hub first load **120.4 → 122.2 kB gzip** (the 120 kB target was already 0.4 kB over
    before this change), CSS **5.93 → 7.31 kB gzip**, merge worker **423.7 kB raw / 176.3 kB gzip**,
    lazy chunks **1.3–4.7 kB gzip**; `pdf-lib` does not appear in the initial bundle. The merge panel
    and history are popup overlays; neither pushes the page down.
  - Verified: `npm run typecheck` clean; **45** framework tests, **26** hub tests (14 merge), all
    workspaces green; `licenses:check` (11 deps), `large-files:check` (2 files), `readers:check` (5),
    `npm run build` (14.7 s). `AGENTS/LARGEFILES.md` regenerated for the 1,849-line `hub.css`.

## 2026-12-08

- **Hub logo & install icons rebuilt from `logo_lembaran_512px.png`** (`Lembaran.App`, `index.html`, `scripts/`). Removed old `lembaran_logo_0{1,2,3}_*` references and generated `Lembaran.App/public/icons/icon-128.png` (`39,404` B), `icon-192.png` (`79,127` B), `icon-maskable-512.png` (`317,893` B, 10% padded on `#2c6a43`), and `Lembaran.App/public/apple-touch-icon.png` (`47,816` B, 180×180, 10% padded on `#2c6a43`) from `Lembaran.App/public/icons/logo_lembaran_512px.png` (`316,850` B, 512×512). Updated `index.html`, `Lembaran.App/index.html`, `Lembaran.App/public/manifest.webmanifest`, `HubShell.tsx`, `HubMobileShell.tsx`, `scripts/make-icons.mjs` (added `--write` flag on Windows via `System.Drawing` while preserving cross-platform existence checks), and `scripts/build-all.mjs`. Verified: `node scripts/make-icons.mjs --write`, `npm run icons`, and `npm run gates` (`typecheck`, `test` across 8 workspaces including `manifest.test.ts`, `licenses:check`, `large-files:check`, `readers:check`, `build` in `11.9 s`, `sw.js` `21.8 kB` raw / `7.6 kB` gzip, `12` precached files / `787.7 kB`).

- **Native Editable `.pptx` Writer & Framed Plugin (`Lembaran.Pptx/src/feature/writer/{schema,serialize,serialize.test,index}.ts`, `Lembaran.Plugins/PptxWriter/`):**
  - Added zero-dependency OOXML PresentationML + PKZIP writer (`serializePptx`) inside `@lembaran/pptx` (`PptxDeck`, `PptxSlide`, `PptxElement` union supporting shapes, gradients, drop shadows, rich text boxes, `<a:tbl>` tables, native vector bar/hbar charts, `<p:pic>` embedded media, and `notesSlide*.xml`).
  - Added `Lembaran.Plugins/PptxWriter` (framed `/pptx-writer/` `postMessage` contract v1, `21.5 kB` raw / `6.34 kB` gzip) importing `@lembaran/pptx/writer`.
  - Verified Lembaran gates: `typecheck` (0 errors across all workspaces), `test`, `licenses:check` (11 deps), `large-files:check`, `readers:check` (5 built).

## 2026-12-03

- **In-app PDF pinch zoom, immediate post-zoom tile render & wider page window** (`Lembaran.UI`, `Lembaran.Pdf`, 2026-12-04):
  - `Lembaran.UI/src/theme/appScale.ts`: added non-passive `touchstart` / `touchmove` (`touches.length > 1`)
    and `gesturestart` / `gesturechange` `preventDefault()` guards in `installAppScale()` to block browser-level
    pinch-zoom across the hub and framed readers.
  - `Lembaran.Pdf/src/feature/zoom/pinch.ts` (+ `pinch.test.ts`, 3 tests), `PdfViewport.tsx`, `pdf.css`:
    added `touch-action: pan-x pan-y;` on `.pdf-viewport` and two-finger pinch-to-zoom on `PdfViewport` (live
    CSS transform preview around the pinch midpoint, committing clamped `onFitScale` and scroll-anchor offset
    on finger lift); widened the active page window from `<= 1` to `<= 3` around `anchor` so mobile scrolling
    shows pre-rendered pages immediately without blank delay; recomputed `anchor` whenever `scale` or
    `viewRotation` changes.
  - `Lembaran.Pdf/src/presentations/layout/viewport/PageCanvas.tsx`: scheduled high-res GPU tiles immediately
    after `surface.render()` (before `textPieces`, with `TILE_SETTLE_MS = 30`) so desktop zoom renders tiles
    without waiting for a scroll.
  - Gates: `npm run typecheck` clean, **170 tests** passing across 8 workspaces (**72** in `Lembaran.Pdf`),
    `licenses:check`, `large-files:check` (updated `AGENTS/LARGEFILES.md`), `readers:check`, and `npm run build`
    (`16.5 s`, `Lembaran.Pdf` entry `1,332.79 kB` raw / `453.91 kB` gzip).

- **Plugin `vite/client` TypeScript declarations** (`Lembaran.Plugins/PdfReader`, `DocxWriter`, 2026-12-04):
  - `Lembaran.Plugins/PdfReader/tsconfig.json`, `Lembaran.Plugins/DocxWriter/tsconfig.json`: added
    `"types": ["vite/client"]` so TypeScript resolves CSS side-effect imports (`ts(2882)`) and
    `import.meta.env` (`ts(2339)`).
  - Verified `npx tsc -p Lembaran.Plugins/PdfReader/tsconfig.json` and `npx tsc -p Lembaran.Plugins/DocxWriter/tsconfig.json`
    exit `0`, plus `npm run gates` (**167 tests** passing, `dist/` built in `14 s`).

- **Viewer-level document Rotate button & pro-style mobile PDF editor UI** (`Lembaran.Pdf`, 2026-12-04):
  - `Lembaran.Pdf/src/App.tsx`, `PdfShell.tsx`, `PdfViewport.tsx`, `PdfToolbar.tsx`, `feature/edit/model.test.ts`
    (+1 test): replaced `PageMenu` dropdown in `PdfToolbar` with a direct **Rotate** button (`viewRotation`
    `0 | 90 | 180 | 270`, composed with per-page `rotation` via `rotateBy` in `PdfViewport`), rotating the
    viewer without mutating `edits.plan.rotation` or marking the file dirty; `ThumbnailRail` per-page context
    menu remains unchanged.
  - `Lembaran.Pdf/src/presentations/mobile/PdfMobileShell.tsx` + `pdf-phone.css`: redesigned phone UI with
    a compact header (`Pages` drawer, `PageBox`, `Undo`, `Save` + dirty dot, `Rotate`, `Search`, `More` sheet
    with Open/Redo/Compress/Fit/Fullscreen/Theme), active tool banner with **Done** pill, and 5-action bottom
    dock (`Draw`, `Text` tray, `Insert` tray, `Highlight`, `Zoom` tray) plus a slide-up `ThumbnailRail` drawer.
  - Gates: `npm run typecheck` clean, **167 tests** passing across 8 workspaces (**69** in `Lembaran.Pdf`),
    `licenses:check`, `large-files:check`, `readers:check`, and `npm run build` (`16.1 s`, `Lembaran.Pdf` entry
    `1,330.68 kB` raw / `453.34 kB` gzip).

- **In-place PDF text editor, Top Layer menus & Cache API preset mirror** (`Lembaran.Pdf`, 2026-12-04):
  - `Lembaran.Pdf/src/presentations/layout/viewport/PageCanvas.tsx`, `EditLayer.tsx`, `App.tsx`, `pdf.css`:
    clicking a run in `textEdit` mode now opens an inline `<input class="pdf-run-input">` directly on the
    run's box (`Enter`/blur commits via `commitRun`, `Esc` cancels) instead of `TextDialog`; inline replacements
    stay locked in `EditLayer` (non-draggable, no resize handles).
  - `Lembaran.Pdf/src/presentations/ui/PdfToolbar.tsx`, `ThumbnailRail.tsx`, `pdf.css`: removed permanent
    `z-index` values from `.pdf-menu-list.is-portal`, `.pdf-rail-menu`, and `.pdf-palette.is-portal`, and
    promoted all three to the browser Top Layer via `document.body` portals + `popover="manual"` (`showPopover()`).
  - `Lembaran.Pdf/src/storage/edits.ts` (+1 test in `edits.test.ts`): mirrors saved signature/stamp presets
    and bytes to `caches.open('lembaran-presets-v1')` (`savePreset` / `deletePreset`) and restores from Cache
    API in `listPresets` / `readBlob` when IndexedDB is empty.
  - Gates: `npm run typecheck` clean, **166 tests** passing across 8 workspaces (**68** in `Lembaran.Pdf`),
    `licenses:check`, `large-files:check` (updated `AGENTS/LARGEFILES.md`), `readers:check`, and `npm run build`
    (`14.4 s`, `Lembaran.Pdf` entry `1,324.23 kB` raw / `452.25 kB` gzip).

- **Blank-page attachments & full-height thumbnail aspect ratio** (`Lembaran.Pdf`, 2026-12-04):
  - `Lembaran.Pdf/src/storage/edits.ts`, `feature/edit/store.ts`, `App.tsx`, `PageCanvas.tsx`, `EditLayer.tsx`,
    `PdfViewport.tsx`, `feature/save/bake.ts` (+1 test in `bake.test.ts`): added optional `blankId` to `EditItem`
    so items placed on added blank pages are keyed by `blankId`, rendered inside `PdfViewport`'s blank `PageSlot`
    via `<EditLayer>`, and baked onto the inserted blank `PDFPage`.
  - `Lembaran.Pdf/src/presentations/component/ThumbnailRail.tsx`: fixed inverted blank-page thumbnail aspect
    ratio (`entry.width / entry.height` instead of `height / width`) so added blank pages display at full height.
  - Gates: `npm run typecheck` clean, **165 tests** passing across 8 workspaces (**67** in `Lembaran.Pdf`),
    `licenses:check`, `large-files:check`, `readers:check`, and `npm run build` (`20.6 s`, `Lembaran.Pdf` entry
    `1,320.99 kB` raw / `451.36 kB` gzip).

- **PDF inline text alignment, top-layer menu portal & IndexedDB blob persistence** (`Lembaran.Pdf`):
  - `Lembaran.Pdf/src/App.tsx`, `EditLayer.tsx`, `pdf.css`, `feature/save/bake.ts`: inline run edits keep the
    run's exact `box` (`0.005` min clamp instead of `0.03`/`0.05` inflation), render with `padding: 0;
    line-height: 1; white-space: pre` (`.is-inline-edit`), and bake at `top - item.size * 0.9` without
    multi-line wrapping so edited text sits on the original baseline instead of floating above.
  - `Lembaran.Pdf/src/presentations/ui/Menu.tsx` + `pdf.css`: `.pdf-menu-list` now portals to `document.body`
    with `popover="manual"` (`showPopover()` top layer) and `position: fixed` anchored to the trigger button,
    escaping `.pdf-topbar`'s `z-index: 3` stacking context so dropdowns always sit above page layers.
  - `Lembaran.Pdf/src/storage/edits.ts` (+ `edits.test.ts`, 1 test): `putBlob` stores raw `ArrayBuffer` bytes
    in IndexedDB (`editDb.blobs`) and `readBlob` reconstructs `Blob` (with legacy `Blob` row fallback) so
    saved stamps and signatures survive browser reloads.
  - Gates: `npm run typecheck` clean, **164 tests** passing across 8 workspaces (**66** in `Lembaran.Pdf`),
    `licenses:check`, `large-files:check` (updated `AGENTS/LARGEFILES.md`), `readers:check`, and `npm run build`
    (`13.3 s`, `Lembaran.Pdf` entry `1,320.19 kB` raw / `451.07 kB` gzip).

- **Web Share Target & direct format routing** (`public/manifest.webmanifest`, `public/share-sw.js`,
  `scripts/build-all.mjs`, `Lembaran.App`). Installed PWAs on Android can now receive shared documents via
  Android's **Share** sheet and open straight into the matching reader, skipping the hub:
  - `public/manifest.webmanifest`: added `share_target` (`POST /share`, `multipart/form-data`) accepting
    `.pdf`, `.docx`, `.pptx`, `.xlsx`, `.xlsm`, `.csv`, `.tsv` and their MIME types.
  - `public/share-sw.js` (imported by `dist/sw.js` via `importScripts: ['/share-sw.js']` in `scripts/build-all.mjs`):
    intercepts `POST /share`, matches the incoming file's extension (with MIME fallback) to a reader slug
    (`pdf`, `docs`, `pptx`, `xlsx`, `csv`), ingests the bytes into OPFS (`lembaran/sources/<sha256>.bin`), and
    responds with a `303` redirect directly to `/<slug>/?path=...&name=...`, or `/` when no file / unsupported
    format / OPFS error occurs.
  - `Lembaran.App/src/feature/install/manifest.test.ts` (+1 test) and `shareTarget.test.ts` (3 tests): verify
    `share_target` manifest fields and extension/MIME/fallback routing.
  - Gates: `npm run typecheck` clean, **163 tests** passing across 8 workspaces (**12** in `Lembaran.App`),
    `licenses:check` (11 deps), `large-files:check`, `readers:check`, and `npm run build` (`13.3 s`,
    `sw.js` `21.8 kB` raw / `7.6 kB` gzip).

- **Disable DOM pinch-zoom on mobile** (`Lembaran.UI`, `Lembaran.App`, all 5 readers). Browser pinch-zoom on
  Android phones scaled the visual viewport/DOM without re-rasterizing canvases, causing blurry pages while
  in-app button zoom remained sharp:
  - `Lembaran.UI/src/theme/tokens.css`: added `touch-action: pan-x pan-y;` on `html, body` so single-finger
    panning/scrolling and existing `touch-action: none` drawing/grid surfaces continue to work while browser
    pinch-zoom and double-tap zoom are disabled.
  - `Lembaran.App/index.html`, `Lembaran.Pdf/index.html`, `Lembaran.Docs/index.html`, `Lembaran.Pptx/index.html`,
    `Lembaran.Excel/index.html`, `Lembaran.Csv/index.html`: set `<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />`.
  - `Lembaran.UI/src/theme/zoomLock.test.ts` (7 tests): verifies `touch-action: pan-x pan-y;` in `tokens.css`
    and viewport lock attributes across all 6 entry HTML files.
  - Gates: `npm run typecheck` clean, **159 tests** passing across 8 workspaces (**10** in `Lembaran.UI`),
    `licenses:check` (11 deps), `large-files:check`, `readers:check`, and `npm run build` (`16.5 s`).

- **Off-main-thread PDF render worker, pooled `OffscreenCanvas` arena & zero-allocation WebGPU `texture_2d_array`**
  (`Lembaran.Pdf`). Eliminated main-thread blocking and `_scaleImage` GC spikes on 124 MP JBIG2 scans
  (`samples/shop drawing.pdf` Page 2):
  - `Lembaran.Pdf/src/feature/open/canvasPool.ts` (+ `canvasPool.test.ts`, 3 tests): `PooledCanvasFactory` recycles
    up to 6 `OffscreenCanvas` scratch buffers (`<= 2048 px`) for `pdfjs-dist` and releases oversized transient
    buffers immediately.
  - `Lembaran.Pdf/src/feature/open/render.worker.ts` + `renderClient.ts`: moves 100% of `page.render()` off the
    main thread into a dedicated module worker (`render.worker` `449.54 kB` raw); transfers PDF bytes once as a
    `Transferable` `ArrayBuffer` and returns rendered `ImageBitmap`s zero-copy; schedules jobs by priority
    (`0 = active base`, `1 = active tiles`, `2 = neighbor base`, `3 = thumbnails`, preempting low-priority work
    when the active page needs painting) and reuses a small cached base preview for thumbnails (`< 1 ms`, avoiding
    re-rendering 124 MP pages).
  - `Lembaran.Pdf/src/presentations/layout/viewport/gpuSurface.ts`: upgraded WebGPU path to a single lazily
    allocated `texture_2d_array` (`512 × 512 × 48`) + pre-allocated `Float32Array` instance span + storage
    `GPUBuffer` + 1 instanced draw call (`pass.draw(6, count)`), eliminating per-tile `createTexture`/`createBuffer`/
    `createBindGroup`/`Float32Array` allocations; WebGL2 fallback reuses pooled `WebGLTexture` slots via
    `texSubImage2D`.
  - `Lembaran.Pdf/src/feature/zoom/tiling.ts`: raised GPU `BASE_MAX_EDGE` to `4096` (`BASE_MAX_AREA = 12_000_000`)
    so A1 Fit–100% renders in 1 single worker pass (0 repeated `_scaleImage` tile passes); `PageCanvas.tsx`
    snaps non-tiled backing/CSS dimensions to exact integer `baseViewport` pixels (`baseW / dpr`), uses
    `nearest` GPU sampling in `gpuSurface.ts` when 1:1 (and `linear` only for scaled previews/tiles), always
    renders exact `baseScale` on zoom changes, debounces high-zoom tile streaming by `80 ms`, `render.worker.ts`
    wires `self.fonts` into the worker `document` shim so `pdfjs-dist` uses native hinted `FontFace` text
    rasterization (`disableFontFace: !workerFonts`), and `engine.ts` caches `page.getTextContent()` in a `WeakMap`.
  - Gates: `npm run typecheck` clean, **151 tests** passing across 8 workspaces (**64** in `Lembaran.Pdf`),
    `licenses:check` (11 deps, 0 new), `large-files:check`, `readers:check`, and `npm run build` (`14.7 s`,
    `Lembaran.Pdf` entry chunk `1,318.42 kB` raw / `450.53 kB` gzip, `+1.40 kB` gzip over the prior build).

- **Self-hosted pdf.js WASM decoders (`jbig2.wasm`, `openjpeg.wasm`, `qcms_bg.wasm`)** (`Lembaran.Pdf`).
  `samples/shop drawing.pdf` failed to decode its monochrome JBIG2 images (`Jbig2Error: JBig2 failed to initialize`)
  because `pdfjs-dist` 6.5.438 requires `wasmUrl`. Wired `wasmUrl: \`\${options.assetBase}/wasm/\`` in
  `Lembaran.Pdf/src/feature/open/engine.ts` and copied `pdfjs-dist/wasm/` (including `jbig2.wasm` 103.7 kB,
  `openjpeg.wasm` 220.8 kB, `qcms_bg.wasm` 96.6 kB, JS fallbacks, and bundled `LICENSE_*` texts) to
  `dist/pdf/pdfjs/wasm/` in `Lembaran.Pdf/vite.config.ts`. Lazy-loaded only when a PDF contains those codecs
  (**+0 kB** first-load JS). Added `Lembaran.Pdf/src/feature/open/engine.test.ts` asserting `samples/shop drawing.pdf`
  decodes both pages (A4 `599.0 × 846.7 pt` and A1 `2381.8 × 1684.8 pt`) with zero `Jbig2Error` / `wasmUrl` warnings.
- **Native WebGPU/WebGL2 tiled GPU compositor + uneven page sizes** (`Lembaran.Pdf`).
  Large sheets (such as Page 2 of `samples/shop drawing.pdf`: A1 with a 9,360 × 13,232 px / 124 MP JBIG2 scan)
  previously allocated a single monolithic `<canvas>` up to 19,054 × 13,478 px (~1 GB RGBA) at 400% zoom, exceeding
  browser canvas limits. Added:
  - `Lembaran.Pdf/src/feature/zoom/tiling.ts` (+ `tiling.test.ts`, 5 tests): caps the base preview texture at
    `BASE_MAX_EDGE = 2048` / `BASE_MAX_AREA = 4_000_000`, caps display backing store at `SURFACE_MAX_EDGE = 4096`,
    and computes viewport-culled `512×512` `TileSpec` rects.
  - `Lembaran.Pdf/src/presentations/layout/viewport/gpuSurface.ts`: zero-dependency WebGPU compositor (shared
    `GPUDevice` singleton, per-tile 16-byte uniform + bind group, LRU cap of 48 tiles) with automatic WebGL2 and
    Canvas 2D fallbacks.
  - `Lembaran.Pdf/src/presentations/layout/viewport/PageCanvas.tsx`: rasterizes the capped base preview and visible
    `512×512` tiles off-DOM via `OffscreenCanvas` → `ImageBitmap` and uploads straight to GPU textures (zero React
    DOM nodes for tiles); keeps DOM overlay strictly for text selection, search highlights, annotations, and edits;
    stops premature `page.cleanup()` calls that were evicting decoded 124 MP images.
  - `Lembaran.Pdf/src/presentations/layout/viewport/PdfViewport.tsx`, `PdfShell.tsx`, `ThumbnailRail.tsx`: `fitWidth`,
    `fitHeight`, and `refit` now measure the **current** page instead of hardcoding Page 1; `ThumbnailRail` renders
    each card using its own page's measured aspect ratio; removed `page.cleanup()` from box measurement and thumbnail
    painting.
  - Gates: `npm run typecheck` clean, **148 tests** passing across 8 workspaces (**61** in `Lembaran.Pdf`),
    `licenses:check` (11 deps), `large-files:check`, `readers:check`, and `npm run build` (`Lembaran.Pdf` entry
    chunk `1,314.12 kB` raw / `449.13 kB` gzip, zero new third-party dependencies).

## 2026-12-01

- **Installable, and offline after the first visit** (PWA). `public/manifest.webmanifest` (`id`/`start_url`/`scope`
  `/`, `display: standalone`, 192/512 + maskable icons) and `public/icons/*` + `public/apple-touch-icon.png`, drawn
  by `scripts/make-icons.mjs` — a dependency-free per-pixel renderer writing RGBA PNG through `zlib`, so no image
  library entered the tree. `scripts/build-all.mjs` now runs `workbox-build` **last**, over the finished `dist/`:
  `skipWaiting` + `clientsClaim` + `cleanupOutdatedCaches`, Workbox runtime inlined, **12 precached documents
  (13.4 kB), `sw.js` 21.7 kB raw / 7.6 kB gzip**. Precache is the shell only (`index.html`, `*/index.html`,
  manifest, icons); reader bundles, WASM and fonts go through three `CacheFirst` routes (`lembaran-code`,
  `lembaran-engine`, `lembaran-heavy`, 30 days, bounded entries), so installing does not download 20 MB. Reader
  navigations carry `?path=lembaran%2Fsources%2F…`, which the precache route would not match, so
  `ignoreURLParametersMatching: [/.*/]` is set — the query names an OPFS copy, not a different page.
  `public/_headers` gains `manifest-src 'self'`, `worker-src 'self'`, `Cache-Control: no-cache` on `/sw.js` and
  `application/manifest+json` for the manifest. Verified against `vite preview` on :4173: manifest 200
  `application/manifest+json`, registration scope `/`, `active` worker, DevTools `Page.getInstallabilityErrors`
  **empty**, caches `workbox-precache-v2` (12) + `lembaran-code` (2), and after one online visit the **hub reloads
  offline** (`.hub-tab` present) and **`/csv/` reloads offline** with its assets. `beforeinstallprompt` is
  suppressed in the automation-controlled browser, so the button was proven by dispatching the event: it renders,
  reads `Install`, and disappears once the choice is `accepted`.
- **Install UI as its own slice** (hub). `Lembaran.App/src/feature/install/` — `store.ts` (module store over
  `useSyncExternalStore`, `beforeinstallprompt`/`appinstalled`/`display-mode` capture, worker registration on
  `load` **only when `import.meta.env.PROD`**, `controllerchange` → "ready" only when a controller already
  existed, so a first install never shows an update bar), `actions.ts` (`promptInstall` takes the event once,
  `reloadForUpdate`), `selectors.ts` (`installHint` names iOS/iPadOS for the share-sheet wording),
  `index.ts`. UI: `presentations/component/InstallButton.tsx` and `UpdateBar.tsx`, rendered by both
  `HubShell` and `HubMobileShell` (the bar's actions and directly under the header); styles in `hub.css`
  (`.hub-install*`, `.hub-update*`) — no phone-specific rule was added to either stylesheet.
  `main.tsx` calls `bootPwa()` before the first render. `Lembaran.App` gained `"test": "vitest run"` and
  `types: ["vite/client", "node"]`; **8 tests**: `manifest.test.ts` (required fields, every icon exists, PNG IHDR
  size equals the declared size, a maskable icon, the 180 px iOS icon) and `selectors.test.ts` (iPhone, iPadOS
  reporting Macintosh, Android, installed).
- **License record for a build-only dependency.** `workbox-build@7.4.1` (MIT) is a devDependency whose runtime is
  inlined into the served `sw.js`, so `scripts/gen-notices.mjs` now has an `INLINED_DEV` list and discloses it
  (`Copyright 2018 Google LLC`, `LICENSES/MIT.txt`) — 16 notices entries. `AGENTS/FRAMEWORK.md` carries the
  measured `sw.js` payload instead of "build-generated" in both table blocks. Gates: typecheck clean, **137 tests**
  across 8 workspaces, `licenses:check` 11 dependencies, `large-files:check` (regenerated: `hub.css` 1310 lines),
  `readers:check`, `build` — hub entry chunk **120.38 kB gzip** (the slice measures **1.66 kB gzip** on its own,
  4.29 kB raw, built in isolation).
- **A head that names the install identity.** Both `index.html` entries link `/manifest.webmanifest`, the SVG icon,
  `/apple-touch-icon.png`, carry light/dark `theme-color` (`#2c6a43` / `#1d4c2f`) and the iOS/Android standalone
  meta tags.

## 2026-11-25

- **"Upload a folder" where there is no File System Access** (copy). Firefox and iOS get `<input webkitdirectory>`, which
  is an upload-style pick, not a bindable handle — the card now says so: **Upload a folder** (heading and button) with
  *Choose another folder* → *Upload another folder* when one is already listed, while Chromium keeps **Bind a folder** /
  **This device**. The phone's folder tab follows the same two words. Verified in Chromium with
  `showDirectoryPicker` deleted at boot: heading and button read *Upload a folder*, OneDrive beside it; in the
  untouched browser the card still reads *Bind a folder · This device*.
- **A wait that looks like a wait, and Cancel beside Use** (UX). Connecting a drive fetches an 80 kB sign-in library,
  leaves for Microsoft and comes back, so the folder section could sit on a bare sentence long enough to read as
  "nothing happened". `Loading.tsx` is now a real panel — spinner (`hub-spin`, 0.72 s, halved for
  `prefers-reduced-motion`), `role="status"` + `aria-live="polite"`, a bold line and a hint — used for all three
  waits: *Reading the folder*, *Signing in to OneDrive* (with Cancel), and *Opening your drives*, which used to fall
  through to the stale card while `/me/drive` was answering. In the picker, Cancel moved out of the left edge and sits
  in a `.hub-picker-actions` group with **Use this folder** at the right; the account switch, when it is shown at the
  drive list, is the only thing on the left. Verified: the boot wait renders the panel with the animation running;
  with the MSAL chunk delayed, *Signing in to OneDrive* + Cancel is what the section shows; and in the picker Cancel
  (x=655) and Use (x=743) are adjacent at both the root and inside a drive.
- **The build ships a registration, so nobody has to create an Entra app** (decision made by the owner). `config.ts`
  now carries `SHIPPED_CLIENT_ID = d7eca84d-3ce5-4cbc-b018-cc567a88adc8`, and `cloudClientId()` is *build env → typed in
  the hub → shipped*. That makes `cloudConfigured()` true out of the box, so the folder card offers **OneDrive**
  instead of *Set up OneDrive*; the setup dialog stays reachable from the sign-in card as **Use my own app
  registration**, which is the self-hoster's escape hatch (their redirect URI would not be on this registration).
  Verified in Chromium with nothing stored: card reads `This device | OneDrive`, and clicking it navigates to
  `login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=d7eca84d-3ce5-4cbc-b018-cc567a88adc8
  &redirect_uri=http%3A%2F%2Flocalhost%3A5173%2F&response_type=code&code_challenge_method=S256`. **The registration
  must list every origin the app is served from** — `http://localhost:5173/` and `https://lembaran.pages.dev/` —
  because the allow-list, not the id's secrecy, is what keeps tokens where they belong. **Tests:** `config.test.ts`
  rewritten for the new precedence (37 framework tests).
- **A source label, and a way to reclaim what Lembaran stored** (feature + data hygiene). The folder heading now names
  where the folder comes from — **Local** or **OneDrive** (`presentations/sources.ts`, with `Google Drive` waiting for a
  provider registry) — while the breadcrumb underneath keeps the folder's own name, so "Engineering" is not repeated
  twice. Recent rows carry the same vocabulary: `OneDrive`, `Local` (a file with a handle) or **OPFS** (bytes that
  exist only in the copy Lembaran keeps in browser storage). Unbinding still deletes nothing but its own record — the
  folder on disk is untouched, and the OPFS copies stay so Recent can still open them — but a recent can now be
  cleared properly: `forget(id)` removes its OPFS copy, and a **Clear** button on the Recent section (desktop and
  phone, two-step like *Forget*) calls `clearRecent()` → `clearSources()`, emptying `lembaran/sources` with it.
  `removeSource` also stopped throwing when the file was already gone. Verified in Chromium against the fake drive:
  heading `OneDrive` with crumbs `OneDrive / OneDrive (sample)`; opening `hello.pdf` and returning showed
  `hello.pdf · OneDrive · Nov 25` and a **Clear** button beside the count.
- **The drive folder expands, and the account menu lost its button** (fix). The *Expand* icon was gated on `!onDrive`,
  so a OneDrive folder could not be opened in the big window at all; it is now shown whenever a folder is bound, and
  `FolderOverlay` takes an optional `drive` node that replaces its tree views — the drive panel brings its own
  breadcrumb, paging and walking, so the overlay's search field and Folders/All-files tabs are simply not rendered
  (they would have been inert; `hidden` alone did nothing, since the class rules set `display`). The `⋯` next to the
  account chip is gone: the chip itself answers a right-click (and Shift+F10) with the two account actions, with
  `cursor: context-menu` as the hint. Verified against the fake drive: header now reads `1 files · OneDrive · you@…
  · Expand · Choose another · Unbind` with no `⋯`; Expand opens a 1014×760 window titled `OneDrive (sample)` with the
  drive breadcrumb, `Reports` and `hello.pdf`, header holding only Close.
- **A save with nothing changed is skipped, and the bytes now say so** (perf/bytes). Writing always replaces the whole
  file — Graph has no partial update — so every Save used to bake and (on a drive) upload the identical file again.
  `saveNow` now returns early when `edits.dirty` is false ("Nothing to save — no changes since the file was last
  written."), and remembers a **SHA-256 of the last written bytes** (`digestOf`, first 12 bytes as hex) so an edit that
  bakes back to the same file ("Already saved — the edits came back to the same file.") also costs nothing; on an
  insecure origin without SubtleCrypto the digest is empty and the write happens as before. The Save dialog, for files
  of 4 MB or more, now says plainly that a save writes the whole file and offers **Compress first**, which reuses the
  Compress window. Verified through the hub's fake drive with `hello.pdf`: Save with no edits → dialog closes with that
  notice and nothing is written; rotate a page → Save → "Saved over the original: 2 KB" and the status bar echoes it.
- **The page switch lives only under the thumbnails now** (fix). With the rail closed, the bar still showed `‹ 1 of 19 ›`,
  which read as a second, competing control — the rail already carries it in its footer. `PdfToolbar` no longer renders
  `PageSwitch` at all (and lost the `numPages`/`onGoTo` props it only existed for); the rail footer is the one place,
  the mobile shell keeps `PageBox`, and the status bar still names the page. Reopening the rail is the toolbar's
  own *Show pages* button. `PageSwitch` is now referenced only by `ThumbnailRail` (verified by grep across the reader).
- **Only the drives a person actually uses are listed, and the account can be swapped** (fix + feature). A personal
  account's `/me/drives` answers with a pile of auxiliary "personal" drives — GUID-named ones, `Bundles_…`,
  `ODCMetadataArchive` — and the picker was showing all of them as if they were the person's OneDrive. `listDrives`
  now reads `/me/drive` for the default drive and adds only non-`personal` drives from `/me/drives` (document
  libraries and work drives), via the pure `primaryDrives()` rule (**3 tests**: the noise dropped, libraries kept
  default-first and deduped, a failed `/me/drive` still answering). The account line in the folder header grew
  **Add account** and **Remove**: removing calls the existing `signOut` (clears the session, the bound folder and the
  Microsoft cookie); adding calls `cloudSignIn({ chooseAccount: true })`, which is the same redirect with
  `prompt=select_account`, and releases the folder that belonged to the previous account — one account and one folder
  at a time, which is the whole model. The picker's footer carries the same switch as a button — *Sign in with
  another account* on the left, Cancel and **Use this folder** on the right — so switching never means closing the
  picker first. Verified against the fake drive: bound header shows `OneDrive · test.account@example.com` with both
  buttons; **Remove** returns the card with no chip; the footer's switch closes the picker and drops the account
  cleanly.
- **Choosing a OneDrive folder happens in its own window** (UX). Binding is a decision, but it used to look like the
  folder was already bound: the drive panel replaced the card in place, and the only way out was the icon that also
  means "unbind". `DrivePickerDialog.tsx` now puts the same panel in a modal — *"Choose the folder to bind"*, the
  drive list and breadcrumb, **Use this folder** where it was, and **Cancel** in the header (plus Escape and a click
  outside). `cancelDrivePicker()` closes it and reopens the bound folder if there was one; the card behind says
  *"Choosing a folder in OneDrive…"* so the two surfaces cannot disagree. The phone's folder tab uses the same
  dialog. Verified in Chromium against the fake drive: picker 792×302 labelled "Choose a OneDrive folder" with both
  sample drives; drive → folder → **Use this folder** closes it and shows the bound header with `Reports` and
  `hello.pdf`; reopening and **Cancel** closes it and restores the bound folder; the reload before that still had the
  binding and the `OneDrive · test.account@example.com` chip, so the persisted state and the panel agree.
- **Sign-in leaves the page and comes back, instead of opening a popup** (fix, found in Chromium). The popup never
  closed: the response lands on `redirectUri`, which is *this app*, and a second copy of an SPA cannot read the
  interaction state MSAL keeps in the opener's `sessionStorage` — so the opener waited on a popup that waited on the
  opener, until the 120 s watchdog said "timed out". `cloudSignIn` now calls `loginRedirect` (the flow Microsoft
  documents for SPAs, and the top-level frame its own refresh-token note asks for). Supporting that: `redirect.ts` +
  `signInResponseFrom` (pure, 3 tests) recognises a response URL without loading the library;
  `lembaran.onedrive.resuming` in `sessionStorage` survives the round trip and makes the folder store reopen the
  chooser it was heading for; `handleRedirectPromise` is reached on boot whenever a response is present (not only
  when a drive folder already exists) or the first sign-in would have been thrown away; a spent or failed response
  is stripped from the address bar (`settleSignInUrl`) so a reload cannot replay it; and `authMessage` now names
  `timed_out`/network and `access_denied` in plain words. Verified in Chromium: clicking OneDrive leaves the page for
  `login.microsoftonline.com/common/oauth2/v2.0/authorize?…client_id=…&redirect_uri=http%3A%2F%2Flocalhost%3A5173%
  2F…&response_type=code&code_challenge_method=S256`, i.e. a top-level navigation with PKCE; a bogus
  `/#code=…&state=…` returns to a working hub, the flag consumed and the URL cleaned to `/`, with no stuck
  "Signing in…" and no banner.
- **The sign-in is silent unless it truly cannot be** (fix). `cloudSignIn` passed `prompt: 'select_account'`, which
  forces Microsoft's account chooser on every interaction — the opposite of "stay signed in". It is gone: the popup
  now reuses the Microsoft session cookie and closes by itself, and switching accounts is done by signing out
  (which clears it). The lifetimes are now written down where the next reader will look (`ARCHITECTURE.md`,
  `LIMITATION.md`): access token ≈ 1 h renewed silently from the refresh token, refresh token **24 h for a `spa`
  redirect URI** and not extendable by activity — Microsoft's rule, since a SPA cannot rely on third-party cookies
  for a hidden frame. So a reload, a new tab or a browser restart costs nothing for a day; after a day there is one
  interactive step that normally needs no typing.
- **Hosting it for others is a static build with one inlined value** (docs/ops). `VITE_MS_CLIENT_ID` is
  build-time: `npm run build` inlines it as a string literal into `dist/assets/*.js` — proven by building with a
  marker and finding `clientId:\`deadbeef-…\`` in the hub's chunk *and* the PDF reader's — so a static host needs
  no server, no runtime env and no `.env` on the host. `.github/workflows/build.yml` now passes
  `VITE_MS_CLIENT_ID`/`VITE_MS_TENANT` from repository **variables** to `npm run gates` (unset ⇒ each visitor is
  offered *Set up OneDrive*, exactly as before). The setup dialog stops hard-coding `http://localhost:5173/`: it
  prints the address MSAL will really return to (`cloudConfig().redirectUri`, i.e. this deployment's URL) and, on a
  hosted copy, says that the id typed there applies to this browser only while the maintainer can set it once for
  everyone. `DEVNOTES.md § Deploy` gained the recipe; `.env.example` says the values are inlined.
- **The tenant is asked for beside the id** (feature, same round). `unauthorized_client … not enabled for
  consumers` is what `common` gets from a registration that excludes personal accounts, and the only way round it
  used to be `VITE_MS_TENANT` and a rebuild. The setup dialog now has a **Tenant (optional)** field
  (`rememberTenant`, `lembaran.onedrive.tenant`), `cloudTenant()` = typed tenant → build tenant → `common`, and the
  MSAL instance is keyed on `id|authority` so changing either rebuilds it. `authMessage` translates the two errors
  people actually hit instead of relaying Microsoft's text: *not enabled for consumers* → say to set the Manifest
  `signInAudience` to `AzureADandPersonalMicrosoftAccount` or enter the tenant, and `AADSTS9002326` → the redirect
  URI belongs under **Single-page application**, not *Web*. The dialog's own copy answers the question the error
  raises: **one registration serves everyone who uses a copy of the app** — each person signs in to it with their
  own account, and only the host has to register anything. Verified: both values land in `localStorage`; a
  Build-id-vs-typed-id and tenant precedence suite (**5 tests**, `config.test.ts`).
- **The client id can be typed into the hub** (feature, the missing piece of the round below). A build that
  shipped without `VITE_MS_CLIENT_ID` used to show a dead disabled "OneDrive" chip — and since `.env.local` was
  never created and no app registration existed, that is exactly what the first real run hit. The folder card now
  reads **Set up OneDrive** when nothing is configured: it opens `OneDriveSetup.tsx`, which lists the five
  registration steps (new app registration, **Single-page application** platform, the `http://localhost:5173/`
  redirect in development plus the https one, delegated `Files.ReadWrite` + `User.Read`, copy the *application
  (client) id*), takes the id, and stores it with `rememberClientId` under `lembaran.onedrive.clientId` in
  `localStorage` — then goes straight on to sign in. `cloudClientId()` is now *build id, else stored id*, and
  `cloudConfigured()` keeps the fake drive working. The phone's folder tab got the same two buttons; it also
  learned the drive states it never rendered (`drive-signing-in`, `drive-signed-out`, `drive-expired`) and shows
  the panel itself when a drive is open. **Bug found while testing:** `loginPopup` settles only when its window
  closes, so a popup that the browser blocked or that a user left open froze the section on "Signing in to
  OneDrive…" forever — the wait is now bounded (`SIGN_IN_LIMIT` 120 s) and a **Cancel** button rejects it at once,
  landing on "Sign-in was cancelled." with the card back. Verified in Chromium: no id → `This device | Set up
  OneDrive`; dialog 616×542 with the id box 546 px wide and no vertical overflow; Save disabled until an id is
  typed; the id lands in `localStorage`, the dialog closes, the card flips to `OneDrive`; a reload keeps it; Cancel
  during a hung popup returns the card with the message and no stray "Forget the drive"; deleting the override
  brings "Set up OneDrive" back.
- **OneDrive is a folder you can bind** (feature, the cloud chunk). The hub's bind card asks **This device |
  OneDrive**; choosing OneDrive signs in with a popup, lists the account's drives (personal, work, SharePoint
  document libraries), steps into folders one level at a time, and **Use this folder** binds it. From there the
  rows are the same as a local folder's, and opening one copies its bytes into OPFS exactly like a picked file —
  the reader still reads a path and knows nothing about a drive. **Saving goes back where it came from**:
  `writePdf` finds a drive reference on the recent record instead of a file handle, `If-Match`es the eTag the file
  was opened at, and a `412` stops the save with a choice — *Replace it* (re-read the current eTag, then write) or
  *Open theirs* (fetch, re-ingest, discard this window's edits). **Framework** (`Lembaran/src/cloud/`):
  `types.ts`, `config.ts` (client id, tenant, redirect, primed by each app's `main.tsx` because a workspace package
  does not keep `import.meta.env` — the first bug found, and it read as "OneDrive is disabled"), `oauth.ts` (the
  only importer of `@azure/msal-browser`, dynamically, so nothing in the hub's first payload changed),
  `onedrive.ts` (Graph: drives, paged listings capped at 300, read, write, upload sessions above 4 MB in 10 MiB
  chunks), `graph.ts` (pure mapping/paging/status rules), `entries.ts` (`CloudEntry → FolderFile` with `cloud`
  instead of `handle`), `store.ts` (Dexie v3: the account and the bound drive folder), and `fake.ts` (`?drive=fake`,
  a drive in memory, gone from a build — `import.meta.env.DEV` in `fakeGate` removes the chunk). Hub:
  `useBoundFolder` owns both sources, `DriveFolder.tsx` is the drive panel, `FolderLibrary` asks where a folder
  lives before it opens a picker, and the badge reads `OneDrive · account`. CSP grew exactly
  `login.microsoftonline.com`, `graph.microsoft.com`, `*.sharepoint.com`; `.env.example` documents the Entra app
  registration (SPA platform, `Files.ReadWrite`). **Traps:** the fake flag was read with
  `URLSearchParams.has('drive=fake')` — `has` takes a key, so it was always false; and `cloudConfigured()` first
  read `import.meta.env` inside the framework, which a pre-bundled workspace package does not carry. Verified in
  Chromium against the fake drive: bind → drive list → root (Reports + hello.pdf, `notes.txt` filtered) → bound
  header and count → open (iframe URL carries `drive=fake`, 2 pages) → edit → **Save over it** wrote and moved the
  fake version v1 → v2 with "Saved over hello.pdf"; a staged version bump made the next save show the conflict
  (nothing written), **Replace it** wrote v3 → v4 with "Replaced the copy in OneDrive", and **Open theirs** reopened
  the drive copy with the edits discarded; a fresh load restored the bound drive folder without a sign-in.
  **23 framework tests** (17 new: item mapping, page merge and cap, chunk maths, status → error kind, drive rows).
  MSAL measures 316.97 kB → **81.44 kB gzip** as its own lazy chunk, recorded in `FRAMEWORK.md`.
- **Save and Compress are two features, not one dialog with checkboxes** (split). **Save** asks every time and then
  writes: no options in the way. `Ctrl+S` opens the same question. `savePdf` became `bakePdf` (record → the file's
  own bytes) and `writePdf` (bytes → the file, or a copy when it cannot be written), with `canOverwrite(path)` so
  the confirm can say "Save over it" or "Save a copy" *before* the button is pressed instead of finding out after.
  Nothing is re-compressed on that path: the bytes are the edits, baked. **Compress** has its own window and its own
  button, and three ways in: Low/Medium/High presets (`COMPRESS_PRESETS`), **fit a final size** (a KB target walked
  down `TARGET_LADDER` from the best-looking pass to the smallest by `fitToSize`, which stops at the first pass that
  fits), or every dial by hand — with the two weights kept apart, photos (`compressImages(bytes, quality, maxEdge)`)
  and the structure that carries text and vectors (`rewriteStructure`). "Check the size" reports before → after, the
  share saved, and how many photos were rewritten; a target that cannot be met says what it reached and why (the
  document's own text and lines are never rasterised, so that is the floor). The save writes over the original by
  default and a copy on request. Verified in Chromium with a 212 KB sample holding one 215 KB photo: Medium 212 →
  111 KB (−48%, 1 photo rewritten), a 40 KB target reached 33 KB at 35% / 800 px, an impossible 2 KB target answered
  "the smallest it would go is 33 KB", **Save** wrote 212 KB through the picker and reported it on the status line,
  **Save compressed** wrote 113,439 bytes which reopened as a valid 2-page PDF with both text runs still text.
  `fitToSize` is tested with a fake compressor (3 tests: the first fit wins, a miss says so, and the ladder only
  ever gets stronger) — **45 PDF tests**.
- **The thumbnail menu is a popup over the page, not a row in the rail** (fix). It was rendered as a child of
  `SidePanel` with `position: sticky`, so opening it took a slot in the rail's flex column and pushed every card
  below it down. It is now portalled to `document.body` and `position: fixed` at the pointer, clamped inside the
  window by a `useLayoutEffect` that measures it after mount, and it closes on scroll and resize because a fixed
  menu would otherwise stay behind while the card it belongs to scrolls away. The 44 px it had per row was the
  global `button { min-height: var(--lb-tap) }` — a finger size — so the rows are 28 px now and the whole menu is
  172 × 153 instead of 172 × 217. Verified in Chromium at 1200 × 760: card tops 59/151 before and after opening,
  rail `scrollHeight === clientHeight` (nothing added to the column), menu `position: fixed`, parent `BODY`, inside
  the viewport, Rotate right turned the slot 420 × 595 → 595 × 420 and closed it, Escape closed it, an outside click
  closed it with `getSelection()` empty, and a rail scroll closed it.
- **Stamp rows are dragged into order, the mark can look pressed, and the preview has its own window** (feature
  round). **Rows, not lines:** each row begins with a grip (`⠿`) at the left, and the row is dragged onto the row
  it should take the place of (`moveStampLineTo`, which reuses the tested delta move); the grip also answers
  ArrowUp/ArrowDown when focused, so the order is reachable without a mouse. The ↑/↓ buttons are gone and every
  label says *row*. **A stamp can look pressed:** `StampDesign.finish` is `perfect`, `natural` or `worn` (plus the
  `seed` the hand-made marks come from). `paintStamp(canvas, design, scale, seed)` now draws the frame and the rows
  through one `drawPass` — at wobble 0 it is the exact print it always was — and for the other finishes adds a
  whole-mark rotation of up to ±1.5°, a corner jitter on the frame, a per-row offset, and a second, fainter
  impression, the way a rubber stamp lays ink twice; `season()` then grains the canvas's own pixels with smooth
  value noise (`feature/stamp/noise.ts`: mulberry32 `seededRandom` and a bilinear-smoothstep `valueNoise`) and, for
  `worn`, speckle where the rubber is dry. The preview draws from `design.seed`, so it does not shimmer while you
  type; `renderStamp(design, fresh = true)` mixes a fresh seed per placement, because no two presses match —
  measured in Chromium: two *natural* placements stored different PNG hashes, two *perfect* ones stored the same,
  and the same design's preview was byte-identical across a finish round-trip. **A window of its own:** the preview
  is `.pdf-stamp-preview` at a fixed 320 px around a fixed 220 px `.pdf-stamp-stage`, and the canvas is fitted from
  both sides, so a long row shrinks the mark (294 × 23 measured) instead of widening the dialog; eleven rows scroll
  the panel (which already had `max-height: 88vh`) instead of stretching it. **The pen could not be put down:**
  `D` was printed on its button but no shortcut handled it, there was no confirm, and Escape — the one key everyone
  reaches for — never arrived: Chrome marks Escape's keydown as already used while a pointer gesture is in flight,
  and `useShortcuts` returned on `defaultPrevented` before it looked at the key. Escape is handled before that guard
  now, `Enter` and a `Done` chip in the bar finish the armed tool, and `closeOverlays` clears the highlight tool
  (`annotations.setTool('none')`) — the dead `editTool === 'highlight'` sync effect is deleted, because it fought
  the annotate button whenever `annotations.setTool` changed identity, which is why `H` sometimes did nothing.
  Verified in Chromium at 1200 × 760: grip at x = 239 with the field at 261, dragging row 3 onto row 1 reordered it,
  ArrowUp on the last grip moved it, `H` → Escape, `D` → Done, and `D` → Enter all put the tool down, and the
  status line names the armed tool. `42 PDF tests` (7 new).
- **The page switch moved under the thumbnails** (layout). `‹ 1 of 2 ›` sat on the top bar, away from the pages it
  moves through. It is now the rail's footer: `SidePanel` takes an optional `footer`, `.lb-panel-foot` sticks to
  the bottom of the rail (and is pushed there even when the cards are few), and `ThumbnailRail` passes a compact
  `PageSwitch` — new `presentations/ui/PageSwitch.tsx`, which also owns `PageBox` now that the mobile header and
  the bar both use it. The bar keeps the switch **only while the rail is hidden**, so closing the rail cannot take
  navigation away. Traps: the footer is sticky rather than positioned, because the rail is its own scroll
  container — with `margin-top: auto` it is at the bottom whether the cards fill the rail or not, and
  `margin-right/-bottom: -8px` cancels the rail's padding so its rule reaches the edges; the compact seg is a size
  down (28 px buttons, 4ch box) because 168 px of rail minus the scrollbar gutter leaves 141 px. Verified in
  Chromium at 1200 × 760: no `Navigation` group in `.pdf-topbar` while the rail is open; the footer measured
  157 × 45 at the rail's bottom and stayed at y = 693 with the rail scrolled 276 px; Next took page 2 and typing 1
  returned to page 1 with the card's `aria-current` following; with the rail hidden the switch came back to the
  bar at x = 228 in the same 51 px row, moved to page 2, and returned to the footer when the rail reopened.
- **Find marks its hits, a note takes Delete, and a blank page can be deleted** (bug round, four reports plus
  follow-ups). **Find:** search already returned `1/2`, but the box reopened holding the old term with nothing
  marked, so it looked broken. `SearchBox` selects its text on open, and the query travels down
  `PdfShell`/`PdfMobileShell` → `PdfViewport` → `PageSlot` — `PageCanvas` draws `.pdf-search-mark` over every run
  whose text contains the needle. Closing the box now **clears** the query and the hits (`closeSearch()`), which
  removes the marks instead of leaving them behind. **Delete:** the handler that removes a picked item never
  looked at annotations, so Delete did nothing on a highlight. It now removes the picked item, else the picked
  note, and skips the key whenever a field or `contenteditable` has the focus so a note's own typing is untouched.
  A note that is still **empty** drops its highlight on Delete/Backspace from the textarea itself — the card
  autofocuses that field, so otherwise the key was swallowed and the highlight could only be removed from the
  card's button. Note text is also written on unmount (refs, not the closing render's state) so closing the card
  cannot lose the last keystrokes. **Blank pages:** the rail and the page menu both act on a **display** index, but
  a blank slot has no source page, so deleting one fell through to `removePage` with a null source. `DisplayPage`
  gained `blankId`, the model `removeBlank`, the store `removeBlankPage`, and `App.deleteAt` picks the right one;
  `canDeletePage` keeps the last page. **The rail menu** lost its "Close" row (the card closes with a click
  anywhere else), and that dismissal is swallowed: `Menu.tsx` and `ThumbnailRail.tsx` listen for **click** in the
  capture phase and call `preventDefault` + `stopPropagation`, so the press that closes a menu neither selects
  page text nor opens the note under the pointer. Traps: `MenuItem` passed the click **event** as its argument, so
  `insertBlankPage(event)` inserted at a non-number index (front of the document) — the handler now calls
  `onSelect()` with no argument; and the dismissal cannot be done on `pointerdown`, because React removes that
  listener when the menu closes, before the click of the same gesture arrives, which is exactly how the click got
  through and reopened a note. Navigation by page box also snapped back: `offsetForPage` used an 8 px margin while
  `pageAtOffset` allowed 8 px of slack, so a freshly scrolled page fell outside its own band — the margin is 8 and
  a round-trip test pins it. **White backing:** a placed text box may now ask for one (`TextItem.background:
  'white'`, a "White background" checkbox in the dialog); `bake` draws the same patch as a replacement, and the
  frame shows it, while a replacement is always forced, since it has to hide the run it covers. Verified in
  Chromium: search `1/2` with 2 marks and 0 after close, box empty on reopen; Delete on an empty note took the
  highlight from 3 to 2 and held after a reload; the rail menu has four rows and an outside click left
  `getSelection()` empty, 0 notes open; the blank inserted at display 2 and deleted from the page menu;
  "White backing" stored `{ kind: 'text', background: 'white' }` and rendered `has-cover`. `npm run gates` exits 0
  (**34 PDF tests**).
- **A stamp is composed, not just picked** (feature). The stamp tab is a builder: the usual lines (heading, name,
  position, organisation, date or reference) plus "+ Add a line", each with **bold** and Small/Medium/Large,
  inside a **paper stamp** frame (double or single rule, four inks, capitals) or a clean **digital** frame, with
  alignment; a live preview draws the stamp as it is typed. The design is kept with the preset (`StampDesign` on
  `SignaturePreset`), so a saved stamp reopens in the form (`✎` on its tile) and updates in place — `savePreset`
  now takes an optional `id` — and picking it re-renders from the settings, so the picture is never stale. Any
  line left empty is not drawn, and a multiline entry is split into its own lines. The stock words are one-line
  designs and are not saved. A stamp's **size is in points**, and the page places it at that size
  (`PresetPick.widthPoints` ÷ the page's own width in `App`) rather than at a guessed share of the page, so 19 pt
  text is 19 pt on the paper. Bytes are drawn at 4× into a transparent PNG — a raster picture in the file, sharp
  at print size but not vector text. Traps: the canvas resolution must not decide the physical size (hence points
  in `stampLayout` and a scale used only for pixels), and line ids are made when a line is created so React keys
  stay put when one is removed. Verified in Chromium: the builder is 760 px wide with five line rows; the preview
  grew 189 × 83 → 246 × 178 as the lines were filled; the placed stamp measured 246 × 178 px at 100 % on a 420 pt
  page (its designed width); the preset stored `design` with all five lines; `✎` loaded them back; **Save and
  place** updated the same id after the position was changed; the paper and digital renders carry `#b03a2e` /
  `#17251b` ink and a frame in the pixels. **6 tests** for `stampLayout`, `stampLabel` and the stock design.
- **A highlight opens its note again, and the toolbar is one row** (fix + layout round). **The note:** every
  highlight was drawn twice — once by `AnnotationLayer` (the button that selects it and mounts the note card) and
  once by `EditLayer` as an inert span, which had `z-index: 3` over the button and `pointer-events: auto`, so it
  took the click and nothing happened; the second copy also darkened the tint and re-drew baked highlights after
  a save. `EditLayer` no longer draws highlights at all: the annotation layer is their one owner, and the bake
  still reads them from the notes table. **The bar:** 21 controls wrapped onto a second row at 808 px, which put
  the page box over the 168 px rail column (reported as the page count appearing "within the thumbnail area").
  Rotation went back into the page menu, the four insert tools (text box, edit text, picture, signature/stamp)
  went into an `insert` menu with labels, and the highlight swatches became a palette that hangs below their
  button instead of widening the bar. New `presentations/ui/Menu.tsx` (`MenuButton`, `MenuItem`, outside-click and
  Escape close, a ✓ on a mode that is on) is shared with `PageMenu`. 16 controls, one 51 px row at 808 px, nav at
  x = 228 — right of the rail. Verified in Chromium at 808 × 700: the note card opens on a highlight click and
  keeps typed text; the insert menu lists the four items and places a text box; the page menu lists rotate
  left/right, insert blank and delete; the palette shows four swatches without changing the bar's width.
  `npm run gates` exits 0 (26 PDF tests).
- **Placed items get handles, a text box opens again, the page's own text can be replaced, and signatures and
  stamps have a shelf** (feature round on the edit milestone).
  **The text field that ate words:** `TextDialog`'s effect depended on `text`, so every keystroke re-ran
  `field.select()`; the next character replaced the selection, and "typed words" arrived as `s`. Focus and select
  happen once now, in their own mount effect. The same dialog serves three modes (`new`, `placed`, `run`).
  **Items are editable:** `EditLayer` draws a text or picture as a `.pdf-edit-item` frame — drag the frame to move,
  drag a corner to resize (pictures keep their shape, text boxes do not), `×` or `Delete` removes it. A gesture
  writes one history state on pointer-up, and a click that moved nothing writes none. Items are the only
  interactive thing in the layer and only while no tool is armed (`is-idle`), so drawing, highlighting and the
  page's text selection are untouched. Double-clicking a box reopens the text dialog and updates it in place.
  **Replacing the page's own text:** `TextPiece` gained `box` (normalised, measured on the scale-1 viewport with the
  page's turn applied) and `points`; `PageCanvas` paints a `.pdf-run-layer` of those boxes in `textEdit` mode and a
  click opens the dialog prefilled with the run. The replacement is a `text` item with `replaced` set; `bake`
  draws a white rectangle over the box before the words, and the frame paints the same white on screen, so
  moving or resizing the box moves the patch with it. An empty replacement erases the run. Trap recorded: the
  transform's axes already carry the font size, so multiplying them by `points` again produced a page-sized
  cover — the axes are divided by `points` first, which also makes a quarter-turned run's box (28 × 169, not
  169 × 28) correct. The invisible spans could not be the click targets: on a rotated page two runs overlap.
  **Wrapping:** `drawText` breaks lines at spaces to the item's width (`wrapLine`, **2 tests**), matching the box
  on screen, which no longer clips its text.
  **The shelf:** the edit database went to **v2** with a `presets` table (`listPresets`, `savePreset`,
  `deletePreset`); a drawn or uploaded signature is kept automatically, and the dialog has `Signature` / `Stamp`
  tabs, a grid of saved pictures, `×` per preset, five stock stamps (APPROVED, REVIEWED, DRAFT, PAID, VOID) and a
  field that turns a word into a stamp (a bordered PNG on a transparent ground) and keeps it. A placed picture is
  copied into its own blob, so deleting a preset cannot break a document that used it.
  **Placing where you click:** choosing a picture stores it and arms the page (`EditTool 'place'`); the next click
  drops it centred there with its own aspect (page width ÷ height taken into account), selects it for moving, and
  the status bar says so; Escape cancels. The toolbar gained **Edit text already in the page (E)** and the
  `editText` icon. Verified in Chromium: typing kept the whole string; a box moved by exactly 50 px and resized by
  60 px, one Undo restored it and one Redo re-applied it; a run replacement's patch measured `169 × 28` at the run
  box and `30 × 169` on a quarter-turned page; a saved signature reappeared in the shelf and placed again; a stock
  stamp and a saved custom stamp both landed; the baked copy of a replaced run extracts `Hi Lembaran` as real text.
  `npm run gates` exits 0 (26 PDF tests).
- **The view catches up with the record: strokes, turned pages, blanks, zoom, text and undo** (fix round on the
  same milestone). Six bugs, all in how the edit round *drew* what it had recorded — the bytes were right.
  **Ink:** a stored stroke was drawn with `vector-effect: non-scaling-stroke` and `stroke-width: 0.005` (from
  `item.width / 400`), which is 0.005 of a CSS pixel, so the line disappeared the moment the pointer came up while
  the in-progress preview (no `vector-effect`) looked correct. `EditLayer` now takes the page's `scale` and draws
  `item.width * scale` non-scaling, and the preview uses the same rule. **Turned pages:** the slot was sized from
  the page's own paper (`box.width`) while pdf.js drew the turned viewport (`box.height` wide), and the shared
  `.lb-surface > canvas { max-width: 100% }` then squeezed that canvas into the narrow slot — a 90° A4 page came
  out `420 × 420`. `displayBox(page, source)` in `feature/edit/model.ts` returns the paper a display position
  shows (turned with the page, or the blank's own size) and **3 tests** cover it; `PdfViewport` sizes a slot and
  answers `pageBox()`/`fitWidth()` from it. **Zoom past the window:** `.pdf-slot { max-width: 100% }` and the same
  canvas rule clamped every page to the reader's width while the height kept growing, so 400% drew a 1680 px page
  as 799 px of stretched pixels; `.pdf-pages` is `align-items: flex-start` with `.pdf-slot { margin-inline: auto }`,
  which keeps a fitting page centred and lets a larger one overflow and scroll, and `.pdf-page > canvas` has
  `max-width: none`. **Blank pages:** the blank's `Surface` held only a clipped span, so `width: fit-content`
  collapsed the sheet to `0 × 0` — the *slot* was paper-sized (which is what was measured last round) and the
  page itself was invisible; `.pdf-page-blank` is `width/height: 100%`. **Text:** a placed box drew at `size` CSS
  px at any zoom, so it shrank against the page as the reader zoomed and no longer matched the `size` points baked
  into the file; it draws `size * scale` now, like ink. **Undo:** `usePdfEdits` pushed history *inside* the
  `setState` updater, which StrictMode invokes twice, so every edit left a duplicate state and Undo worked on the
  first press then looked dead; history moves outside the updater and every mutator reads a state ref, so two
  commits in one tick compose. **Pictures:** the edit layer revoked every object URL whenever `items` changed,
  breaking pictures already on the page (`ERR_FILE_NOT_FOUND` in the console) and re-reading them; one URL is made
  per blob and revoked with the page. Smaller: the rail's `Insert blank after` ignored the card it was opened on
  and inserted after the current page (`onInsertBlankPage(display?)`), the phone's page box counted `doc.numPages`
  instead of the edited sequence, and Undo/Redo wore the prev/next chevrons — `undo`/`redo` icons were added to
  the shared set. Verified in Chromium: a committed stroke computes `2px` (`6px` at 300%), a quarter-turned page
  is `595 × 420` with a canvas of the same size, a blank sheet measures `595 × 420` and its rail card `118 × 83`,
  300% draws a `1780px` slot that scrolls, `24 px` text draws at `72 px`, one Undo removes exactly one item, and
  placing a signature leaves the older picture loaded with no console error. `npm run gates` exits 0 (23 PDF tests).
- **The PDF reader can write: page tools, placed items, save and compression** (feature, desktop first).
  `pdf-lib` 1.17.1 (MIT) joined `Lembaran.Pdf`; it is the only writer, and it is loaded with the reader, not the
  hub (bundle 804.6 kB -> 1244.6 kB raw, 245.8 -> 426.9 kB gzip).
  `storage/edits.ts` opens database `lembaran-pdf-edits` (tables `edits`, `blobs`); `feature/edit/` holds the
  record (`usePdfEdits`: plan + items, undo/redo as whole states, a dirty flag, a 300 ms write) and the pure
  model (`displayPages`, `displayToSource`, `sourceToDisplay`, `deleteSourcePage`, `rotateSourcePage`,
  `insertBlank`, `rotateBy`) with **7 tests**. `PdfViewport` and `ThumbnailRail` now draw a **display list**
  instead of `1..numPages`, so a deleted page is absent, a rotated page renders with pdf.js's own rotation and a
  blank page is a `Surface`. The toolbar gained a **page menu** (rotate left/right, insert blank after, delete)
  and a **save button** with a dirty dot; the `Place` segment holds ink, text and image tools, and
  `EditLayer` draws what they produce (ink as a polyline, text as a positioned box, images from IndexedDB
  blobs) plus the highlights that still live in the notes table.
  `feature/save/bake.ts` replays the record with pdf-lib: pages in order, a rotated page rebuilt as a page of
  the swapped size with the old one drawn inside it (so `/Rotate` stays 0 and normalised boxes mean one thing),
  blanks at their index, then highlights, ink, images and text in display coordinates.
  `feature/save/save.ts` writes the bytes **over the original file** through the handle the recents table kept
  (`recentByPath`, new `ensureWritePermission` in the framework), re-ingests the saved bytes to OPFS, repoints
  the recent row, re-keys the notes to the new document key (`rekeyAnnotations`, marked `baked` so the overlay
  stops drawing them), clears the record and reloads the viewer; with no handle it falls back to
  `saveBytesAs` and says it saved a copy.
  `feature/compress/` adds the two passes the Save dialog offers ? `rewriteStructure` (lossless: fresh document,
  object streams) and `compressImages` (DCTDecode XObjects only: decode, shrink past 1600 px, re-encode as JPEG,
  never grow; CMYK/masked/JPX streams are counted as skipped) ? and **text is never rasterised**.
  Traps recorded: a hook placed below an early return unmounted the reader; `Omit` on a union lost every
  variant's own fields (fixed with a distributive `NewEditItem`); `embedPage` refuses a page with no contents.
  Verified in Chromium against `samples/hello.pdf` seeded into OPFS with a real handle: the page menu reported
  `[Rotate left, Rotate right, Insert blank after, Delete page]`; rotate turned page 1's canvas `420x595 ->
  595x420` and its rail card `118x167 -> 118x83`; insert blank gave 3 slots with one `data-blank`; delete went
  back to 2; Save (overwrite + structure) answered "Saved over the original: 1 KB." and the reloaded document
  drew page 1 at `595x420` ? the rotation was in the bytes; a text box and an ink stroke placed through the
  tools persisted as `items: [text, ink(3 points)]` and marked the button "Save PDF, edited". `pdf-lib` row
  added to `FRAMEWORK.md`, notices regenerated (14 dependencies), `licenses:check` passed for 10.
- **Undo/redo, page tools on the bar, fit toggle, rail menu and reorder, and a signature pad** (UI round on the
  same milestone). `usePdfEdits` gained `movePage` (a splice of `order`) and `insertBlankPage(at, size)`;
  `PdfViewport` measures every page's paper once (`getViewport({scale:1, rotation:0})`) so a slot's placeholder,
  a blank page and the rendered page agree ? the hard-coded `PAGE_ASPECT` was why a non-A4 page looked stretched ?
  and its API grew `fitHeight()` and `pageBox(display)`. The toolbar now carries **Undo / Redo** (`Ctrl+Z`,
  `Ctrl+Shift+Z`, `Ctrl+Y`), **rotate left/right as their own icons**, and the fit control left the zoom segment
  to become a width/height toggle. `ThumbnailRail` cards are draggable (drop writes the new order) and answer a
  right-click with rotate / insert blank / delete. The image tool opens the picker from the icon and drops the
  picture on the current page. The edit layer is inert (`pointer-events: none`) unless a tool is active, so it no
  longer eats text selection, and a one-point tap becomes a dot instead of nothing ? the "cannot draw" report.
  `SignatureDialog` combines signature and stamp: draw on a pad (transparent PNG via `toBlob`) or upload a file,
  and it is stored as an `image` item with `role: 'signature'`, so it places, moves and bakes through the path
  that already existed. Verified in Chromium: rotate via the bar `420x420 -> 420x595`, Undo `-> 420x420`, Redo
  `-> 420x595`; rail menu `[Rotate left, Rotate right, Insert blank after, Delete page, Close]`; a blank page
  measured the same paper as the page it followed; a drawn signature placed one image item and stored
  `{kind: image, role: signature}` with a 2.3 kB PNG.
- **Not built yet, recorded so it is not assumed**: editing text that is already in the page (the plan's
  cover-and-replace patch, then the `Tj`/`TJ` spike), resizing or moving a placed item with handles, an undo
  control in the UI (the store has the history), and the same tools on the phone. Each is listed in
  [LIMITATION.md](LIMITATION.md).

## 2026-11-24

- **Pastel green becomes the palette, the hub becomes an app, and a folder can be bound for good** (UI
  feature + new capability). `tokens.css` now carries two palettes only — pastel green (default) and a
  green-charcoal dark — built from one green that acts (`--lb-accent` #2c6a43), one clay that marks
  (`--lb-accent-2` #b06a4a) and green-tinted surfaces, so no chrome colour is `#fff`. The single white
  left is `--lb-paper`, documented as "the sheet a document is drawn on" and used by `surface.css`, the
  rail thumbnail and the Excel canvas; `pdf.css`/`excel.css`/`rail.css` lost their literal `#fff`. The
  retired warm `light` theme is folded into pastel (`normalisePreference`), so `THEME_ORDER` is
  `['pastel','dark']` and a stored `light` still resolves. Shared control classes (`lb-primary`,
  `lb-ghost`, `lb-marker`, `lb-chip`, `lb-label`, `lb-field`) were added to `tokens.css` so the hub and
  every reader toolbar share one vocabulary.
  The hub is now a sticky bar (brand + version chip, search over readers and files, bind-folder button,
  theme toggle) over three sections in a fixed order — Folder, Readers, Recent — with a `ReaderCard`
  that puts the extension in a chip and the only filled button on the card. `HubShell` and
  `HubMobileShell` were rewritten as separate files with rewritten stylesheets (`hub.css`,
  `mobile/hub-phone.css`); the phone got tabs (`Readers` / `Folder · n` / `Recent`) instead of one long
  scroll, and its own folder list (`mobile/MobileFolderList.tsx`) beside the desktop panel
  (`layout/FolderLibrary.tsx`). New `presentations/props.ts` is the only thing they share.
  **Bound folder**: `Lembaran/src/folders/` (`showDirectoryPicker`, Dexie v2 table `folders`,
  `folderPermission` vs `ensureFolderPermission`, a `listFolder` walk bounded by `FOLDER_DEPTH_LIMIT` 8 and
  `FOLDER_FILE_LIMIT` 300, `readFolderFile`, and a persistence-free `pickFolderFallback` via
  `webkitdirectory` that reads `webkitRelativePath` so nested files survive there too) with pure helpers
  `shouldListPath` / `eligiblePaths` / `sortFolderFiles` / `folderView` / `pathSegments` and the hook
  `Lembaran.App/src/feature/folder/store.ts`; opening a folder file is `handoffFromFolderFile` (read through
  the handle → OPFS → remember → hand over a path). The section browses one level at a time instead of
  printing paths: subfolders first, breadcrumb to walk up, **ten 44 px rows** in a `max-height: 440px`
  scroller, and an `Expand` dialog at **90 vw × 90 vh** over `backdrop-filter: blur(10px)` on a darkened
  page — `layout/FolderOverlay.tsx` and `mobile/MobileFolderOverlay.tsx`, each with its own browser
  component. The bar carries no bind button, `Change folder` re-puts the same `bound` record, `Unbind` swaps
  itself for an inline `Forget / Cancel` pair, and recents gained a per-row **×** (`forget(id)` through
  `useRecents().remove`) with no confirmation.
  Two chrome fixes after that: the hub's reader strip is now a **single 30 px line** — a `‹` button plus the
  file name, no `Format — ` prefix — because the reader's own toolbar already shows the title; and
  **Ctrl/⌘ + wheel scales the app instead of the browser** — `theme/appScale.ts` cancels the wheel event,
  clamps 80–150%, persists `lembaran.scale`, shares it across frames through storage events, and `#root`
  applies `zoom` with `width/height: calc(100vw | 100dvh / s)` so nothing overflows (measured at 110%:
  `#root` still 1440 px wide in a 1440 px window). Frames embedded in the hub skip their own scaling
  (`ownsScale()`), and the hub bar shows the percentage as a reset button.
  Follow-ups the same hour: the percentage chip is **hidden at 100%** (only a changed scale is information),
  and the breadcrumb lost its `Up` label — the way out is a **`..` row at the top of the list**, with an up
  arrow and `up one folder` under it, in both the desktop and the phone browser.
  The folder's **Refresh button was removed** (and `refresh` from `BoundFolderApi`): on Chromium a re-walk
  returns the listing already on screen, and on Firefox the `webkitdirectory` fallback imported every file at
  pick time, so it could not show anything new either. The listing now re-reads on bind, on Reconnect and on
  reload, which are the moments something actually changes.
  Then the folder header became icons — `component/icons.tsx` (`ExpandIcon`, `SwapFolderIcon`, `UnlinkIcon`)
  on 28 px `.hub-icon-btn`s with `title` + `aria-label`; the **"first 300 shown" flag was dropped** (the cap is
  a guard, not information); and the count chip grew a hover/focus tooltip built from `folderCounts` (folders
  holding documents + a per-extension count mapped to reader names), so `126 readable` explains itself as
  `3 folders / 5 Excel / 6 Word …` without spending a line of the page. The expanded dialog also learned the
  second way to read a folder: a **Folders / All files** switch, with `FlatFileList` (desktop) and
  `MobileFlatList` (phone) listing every document in the tree with its folder in the meta line. Verified:
  expanding from `samples / reports` opens at that path with `["..", "2024"]`, All files lists all 6 documents,
  panel still 1296 × 810 in 1440 × 900, Escape closes, and the tooltip goes from opacity 0 to 1 with
  `1 folder / 2 PDF / 1 CSV / 1 Excel / 1 PowerPoint / 1 Word`.
  Then the folder area took over the browser's own back/forward: `feature/folder/history.ts` (`useFolderPath`)
  pushes `{ lbFolder: path }` per step and restores it on `popstate`, so the mouse thumb buttons and
  Alt+Left/Right walk the folder tree instead of leaving the hub; `mousedown` on buttons 3/4 is
  `preventDefault`ed so they cannot act as page controls. The hook is mounted inside the folder panel only, so
  an open reader keeps ordinary history. Verified: root `state ''` → `reports` `state 'reports'` →
  `history.back()` returns to `samples` with the URL still `/` → `history.forward()` returns into `reports`;
  a synthetic `mousedown({button: 3})` is cancelled.
  Then the phone layout stopped double-scrolling: `.hub-shell-phone` is `overflow: hidden`, `.hub-main` is the
  flex remainder (`min-height: 0`), the active section takes `height: 100%`, and the folder pane hands that
  height to `.hub-browse-phone` (`flex: 1; max-height: none`) — the ten-row cap stays a desktop rule, which is
  where a page scroll and a list scroll never coexist. Measured in a 390 × 844 frame with 20 files: list
  `636 px` tall, content `1496 px`, `documentScrolls: false`, `shell overflow: hidden`, and every hub scroller
  is `scrollbar-width: thin` with an 8 px transparent-track thumb (`::-webkit-scrollbar-thumb` too).
  Final polish from the same review: the chip reads `N files` instead of `N readable`, the footer line lost
  "here" (`1 folder · 5 files`, or just `0 files`), the `..` row lost its forward chevron (an up arrow is the
  only direction it goes), the tooltip became a **tile board** (`1 folder / 2 PDF / …`, one tile per kind,
  singular-aware), the folder icons grew to 34 px (40 px on a phone) with clearer glyphs — arrows out of a
  frame for expand, a folder with a circular arrow for change, a broken chain for unbind — and the phone gained
  the search box back (`hub-search-phone`, filtering readers and folder files) with the theme toggle pushed to
  the bar's end. Measured in the 390 px frame: icon 40 px, toggle gap 14 px (the bar's own padding), search
  present, `hello` filters the folder to four files, `documentScrolls: false`.
  Then search learned the whole tree and the wheel learned which view it is over. `searchFolder` (pure, in
  `entries.ts`) returns matching **folders anywhere** — tap one to walk to it — and matching **files anywhere**
  with their folder in the meta line, and both browsers render those results in place of the level view; the
  expanded dialog got the same field beside its **Folders / All files** switch. `theme/appScale.ts` stopped
  scaling the app whenever a reader was on screen: `onZoomRequest` registers a reader's document zoom, and
  Ctrl/⌘ + wheel now dispatches `lembaran:zoom` (`ZOOM_REQUEST`) instead of touching `--lb-app-scale` — so the
  PDF **re-rasterises its canvas** at the new scale rather than being zoomed as pixels, which is what made a
  zoomed page blurry. All four readers register it (`App.tsx` in `Lembaran.{Pdf,Docs,Excel,Pptx}` →
  `zoomIn`/`zoomOut`, `scaleIn`/`scaleOut`); the hub, with no reader in its own window, still moves the app
  scale. Verified in Chromium: one `ctrlKey` wheel inside the PDF frame took the reader from `100%` to `125%`
  with `detail {direction: 1}`, the fit canvas went from `630 × 892` to `1218 × 1725` device pixels (a fresh
  raster, not a stretched bitmap), and neither window carried `--lb-app-scale`; on the hub chrome the same
  wheel moved `--lb-app-scale` `1 → 1.1 → 1`. The phone tile board was also still stretching: it reserved
  four columns whatever the folder held, so `1 folder / 2 PDF` sat in a half-empty box — `hub-phone.css` now
  lays it out as **two wrapping columns at `width: max-content`**, measured at 390 px as `166 × 163` inside the
  window, with the desktop board unchanged at one row of six (`396 × 64`).
- **`Reverted:` the phone's folder expand dialog** (UI simplification, same day). A phone already gives the
  folder its own tab and the whole remaining screen, so a 90 vh sheet over it was a second copy of a view the
  user was already in. `mobile/MobileFolderList.tsx` lost its `Expand` button, its `expanded` state and the
  `<MobileFolderOverlay>` render; `mobile/MobileFolderOverlay.tsx` and `mobile/MobileFlatList.tsx` were deleted
  (they existed only for that sheet) along with the phone-only `.hub-overlay-sheet`,
  `.hub-overlay-modes` and `.hub-search-overlay-phone` rules in `hub-phone.css`. The desk keeps its overlay
  untouched. The phone panel is now exactly: header (name, count chip, change folder, unbind), breadcrumb, list,
  footer — one scroller, no dialog.
- **A phone reader stopped repeating the file name, and CSV moved its controls into the header** (UI polish,
  same day). The hub's strip already prints `‹ cities.csv` one line above the frame, so every phone shell
  printed the same name a second time: `isFramed()` (`Lembaran.UI/src/shell/frame.ts`, `window.top !==
  window.self`) makes `PhoneShell` drop its title while framed, and `PdfMobileShell` does the same by hand.
  `PhoneShell` gained an `actions` slot at the left of that now-single header line, with
  `.lb-phone-end` pushing a control to the far right. CSV uses it: the old bottom bar of three labelled
  buttons became three 44 px icons on the header row — `open` (folder) at the left, the separator as a
  `columns` icon with the native `<select>` laid over it at opacity 0 (so the words live in the list, one tap,
  no popover to build), and full screen as `lb-phone-end` at the right edge. The sheet's shape moved out of
  the header to the **bottom right** (`401 × 7`, `csv-phone-size`) beside the selected-cell read-out, which
  stayed bottom left. The glyph set itself became shared: `Icon`/`IconName` moved from
  `Lembaran.Pdf/src/presentations/library/Icon.tsx` into `Lembaran.UI/src/components/icons/Icon.tsx` (plus a
  `columns` glyph) and is exported from `@lembaran/ui`; PDF's `IconButton` and `PdfMobileShell` import it
  from there. Measured at 390 × 844 with `cities.csv` open: hub bar `‹ cities.csv` 30 px, reader header 49 px
  with no `.lb-phone-title`, icons at `x 2 / 48` and full screen at `x 334` (the far end), bottom bar 32 px
  with the read-out at `x 12` and `401 × 7` at `x 341`, grid stage 733 px tall.
- **CSV cells resize, and the shape is kept per file** (feature). `feature/grid/sizes.ts` adds `GridSizes`
  (sparse `columns` map + one `rowHeight`), `clampColumnWidth`/`clampRowHeight`, `columnOffsets` (prefix sum)
  and `visibleSlice` (binary search over the offsets, replacing uniform-width arithmetic in the grid) plus the
  hook `useGridSizes(docKey)`; `CsvGrid` renders a 9 px `.csv-grip` on each header's right edge (drag a
  column's width) and on each gutter row's bottom edge (drag one height for every row), tracked on `window`
  during the drag and reset by double-click; `is-col-resizing`/`is-row-resizing` on the grid make the cursor
  follow the whole surface. Widths persist in `localStorage['lembaran.csv.sizes']` under the file's name,
  written 300 ms after the last move. Both shells pass `docKey={props.name}`. New
  `feature/grid/sizes.test.ts` (4 tests) covers clamping, the offsets and the slice. Verified with synthetic
  pointer drags: column A 148 → 288 with its cells and the canvas total (`1232 px`) following, the header
  staying in step at `scrollLeft 200`, a row drag 26 → 40 on every row, double-click back to 148, and the
  saved shape reapplied on reopen; on a phone the grips measure 18 × 28 and 55 × 14.
- **Header round two: uniform tiles, a theme switch on a phone, icon-only desk controls, comma by default**
  (UI polish). The tile board drew its tiles at whatever width each label needed, so `POWERPOINT` made one
  box half again as wide as the rest — tiles are now a fixed `62 px` and the long reader name is shown as
  `Slides` (`SHORT_LABELS` in `CountChip.tsx`), measured at `62 / 62 / 62 / 62 / 62 / 62` in a `420 px`
  board. `PhoneShell` now always ends its header line with `<ThemeToggle />` plus an optional `end` control
  after it (a phone has no hub bar while a document is open), so CSV's full screen lands at the far right
  with the theme switch to its left (`x 296` and `x 342` in a 390 px frame, after `open` at `2` and the
  separator at `48`); `PdfMobileShell` puts the same switch before its full-screen button. The CSV desk
  toolbar lost its words: `Open` and `Full screen` are `Icon` buttons now (`open`, `fullscreen` /
  `exitFullscreen`), and the separator defaults from the extension — `defaultDelimiter()` in
  `feature/grid/store.ts` returns `,` for a `.csv` and `\t` for a `.tsv`, so a CSV opens as `Comma` with
  `Detect` still one choice away (new test in `store.test.ts`). The desk bar's search lost its 460 px cap
  (`flex: 1`, measured `789 px` in a 1200 px window) and the scale chip is shown at every value on a desk
  and not at all on a phone.
- **The phone's scrollbar moved to the window's end** (UI fix). It floated 14 px inside the shell's padding,
  which read as an unfinished box with a cut-off card under it. `.hub-main` now keeps only its left inset and
  the scrolling element owns the right padding: a section on Readers/Recent, and the folder list inside the
  pane (the pane itself drops the right padding through `.hub-main > section.hub-pane`, since the plain
  `> section` rule outranks `.hub-pane` on specificity). Each scroller adds 14 px of right padding as the gap to
  its bar, 14 px under the last card, and `scrollbar-gutter: stable`. Verified at 390 × 560 on both tabs:
  scroller right edge `390`, bar `10 px`, card edge `366` (24 px gap), `14 px` under the last card when
  scrolled to the end.
- **The desk hub scrolls below its bar, not under it** (UI fix). `HubShell` had a sticky `blur` bar over a
  scrolling `.hub-shell`, so content slid behind the header and the page's own scrollbar ran the whole window
  height. The shell is now `overflow: hidden` with a `flex: none` bar and foot, and `.hub-main` is the
  remainder (`flex: 1; min-height: 0; overflow-y: auto`, thin bar, overscroll contained); the 1080 px measure
  moved into a new `.hub-main-inner` so the scroller itself is full width and its scrollbar ends at the window's
  edge. Verified in 900 × 620 and 1440 × 900 frames: bar `0–57`, main top `57` (exactly under it), foot pinned
  at the bottom (`559–620` / `839–900`), `main.scrollTop` accepted `400`, and `documentScrolls: false` in both —
  the phone shell is untouched (`mainOverflow: hidden`, its section still scrolls to `390`).
- **The phone folder pane keeps its inset where it matters** (UI fix). Letting the list reach the window's end
  had also pulled the folder head to the border, so the change/expand icons sat against it. The pane's
  `padding-right` is back and only `.hub-browse-phone` steps past it (`margin-right: -14px`, with the gap
  restored as its own padding), and a folder row now carries `padding: 10px 14px` instead of `0 12px` so its
  label, icon and chevron sit inside the button. Verified at 390 px: head right `376`, last action icon `376`,
  list right `390`, rows `14 → 366`, chevron `14` from the row's edge.
  Then the phone bar became **one row** — mark, wordmark, a 9 px `0.1.0-alpha` chip, the search field and the
  theme toggle (`__APP_VERSION__`, defined by both Vite configs from `Lembaran.App/package.json`, so the version
  is not typed twice) — and the stuck helper was fixed: `CountChip` replaced the span-with-`:focus` chip, so a
  desk opens the tiles on hover (`@media (hover: hover)`) and a finger toggles them, with `pointerdown` outside
  and Escape closing it. Verified at 390 × 844: bar children share one row (`tops 9/8/8`), version font 9 px,
  tooltip `opacity 0` → tap → `1` (`is-open`) → outside tap → `0`.
  Verified in Chromium (342 px pane, plus a 980 px iframe for the desktop layout): bar/tabs/sections
  render, the palette computes to `#e6f0e7` ground / `#f2f8f1` surfaces / `#2c6a43` primary in pastel and
  `#0f1712` / `#17231a` in dark, the bound folder **survived a reload** and listed 5 files
  (`cities.csv`, `hello.docx`, `hello.pdf`, `hello.pptx`, `hello.xlsx`) with sizes and dates, clicking
  `hello.pdf` opened the PDF reader with 2 pages inside the hub frame, and the dark theme propagates into
  a reader's iframe. `npm run typecheck` and `npm test` pass (new `Lembaran/src/folders/entries.test.ts`).
  Files: `Lembaran.UI/src/theme/{tokens.css,preference.ts,preference.test.ts,ThemeProvider.tsx,ThemeToggle.tsx}`,
  `Lembaran.UI/src/components/{surface/surface.css,rail/rail.css}`,
  `Lembaran.Pdf/src/presentations/pdf.css`, `Lembaran.Excel/src/presentations/excel.css`,
  `Lembaran/src/{folders/**,handles/store.ts,index.ts}`, `Lembaran/package.json`,
  `Lembaran.App/src/{App.tsx,presentations/**,feature/folder/**,feature/embed/**}`,
  `AGENTS/{ARCHITECTURE,DEVNOTES,PLAN,LIMITATION,CHANGELOG}.md`.

- **Cloud drives are named for a later version, and the seam they will use is documented** (design only,
  no code). The user wants OneDrive and Google Drive accounts with live sync and, eventually, editing.
  Recorded in [ARCHITECTURE.md](ARCHITECTURE.md) as a new § Cloud drives (planned, not built) and in
  [PLAN.md](PLAN.md) § F as named work with unticked boxes; `0.1.0-alpha` stays a read-only local reader.
  The decision that matters for today's code: **a drive is another `DocumentSource`, not another reader**.
  It answers the same three questions as File System Access — give me the bytes, tell me if they changed,
  take new bytes back — so the framework resolves a `{kind:'cloud'}` source into an OPFS copy exactly as
  it resolves a picked file, and no reader or engine ever learns a provider exists. The rule that Lembaran
  runs no server survives with one wording change: the only added endpoints are the provider's own API
  origins (`connect-src` grows those and nothing else), so "no file leaves the device" becomes "none
  leaves unless you connected a drive". Shape recorded for `Lembaran/src/cloud/`: OAuth 2.0 + PKCE in a
  popup with no client secret, tokens in IndexedDB beside the handle records, delta polling (`/delta`,
  `changes.list`) while the tab is visible instead of a push channel, and `write(bytes, etag)` where a
  `412`/`409` is a conflict shown to the user, never a silent overwrite. Two questions are deliberately
  left open for that version: **where the integrated file manager lives** (a Lembaran-side library across
  local + both drives, or the provider's own picker with no local library) and **where a save lands** (in
  place with `etag` conflicts, or a local OPFS copy plus an explicit upload). No file changed under `src/`.
  Files: `AGENTS/{ARCHITECTURE,PLAN,LIMITATION,CHANGELOG,CHANGELOG-DEV}.md`.

- **Standard fonts fall back to open substitutes, and CI now builds while Cloudflare Pages only hosts**
  (feature + infrastructure). The four Microsoft core families are proprietary and are never bundled or
  served, so 16 OFL-1.1 / Bitstream-Vera faces were vendored into `public/fonts/` — **Carlito**
  (Calibri), **Liberation Sans** (Arial, Helvetica), **Liberation Serif** (Times New Roman, Times) and
  **DejaVu Sans** (Verdana) — with `manifest.json` (family, faces, weight, style, copyright, source,
  version, licence file), `README.txt` and `licenses/`. `Lembaran.UI/src/theme/fonts.css` aliases them
  **under the document's own family names** (24 `@font-face` rules, `local()` first so an installed
  original wins), which is what lets docx-preview's inline `font-family: Calibri` and a canvas
  `ctx.font = '16px Arial'` resolve at all; `standardFonts.ts` exposes `loadStandardFonts()` (never
  rejects) for the Word reader to await before `renderAsync` and for the Excel grid to repaint after.
  PowerPoint paints in WASM and takes *bytes*, so `Lembaran.Pptx/src/feature/fonts/fonts.ts` fetches
  faces and `openDeck` registers them with `handle.registerFont` — but only for the families the deck
  names, read from `handle.snapshot()` before the first `layoutSlide`: fetching the whole set for every
  deck was 4.1 MB gzip against 0.83 MB for an Arial-only deck, measured and fixed the same day.
  DejaVu Sans is **not** metric-compatible with Verdana (the other three are), which is documented as a
  limitation rather than hidden. `scripts/build-all.mjs` copies `public/fonts` to `dist/fonts`,
  `gen-notices.mjs` adds a vendored-font section (13 notice entries: 9 dependencies + 4 families) and
  `licenses-check.mjs` now fails when a face or its licence text disappears. `.github/workflows/build.yml`
  runs `npm run gates` on every push and pull request with Node from `.nvmrc` (22), uploads `dist`, and
  deploys that same artifact to Cloudflare Pages from `main` or `workflow_dispatch` via
  `cloudflare/wrangler-action@v3` (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`,
  `vars.CLOUDFLARE_PAGES_PROJECT || 'lembaran'`) — Pages never builds.
  Verified in Chromium: `hello.docx` fetches exactly the 8 Liberation faces it needs
  (`/fonts/LiberationSans-*.ttf`, `/fonts/LiberationSerif-*.ttf`) and renders 2 pages with the fixture
  text; `hello.pptx` fetches only `/fonts/LiberationSans-*.ttf` (4 files, not 16) and paints slide 1 of 3
  with no overlay; the hub's 24 alias faces are present and `unloaded` until used. `npm run typecheck`
  and `npm run build` pass, `dist/fonts` and `dist/_headers` (`font-src 'self'`) ship.
  Files: `public/fonts/**` (new), `Lembaran.UI/src/theme/{fonts.css,standardFonts.ts}`,
  `Lembaran.UI/src/index.ts`, `Lembaran.Pptx/src/feature/fonts/**` (new),
  `Lembaran.Pptx/src/feature/deck/deck.ts`, `Lembaran.Docs/src/feature/render/render.ts`,
  `Lembaran.Excel/src/presentations/layout/viewport/GridCanvas.tsx`, `scripts/{build-all,gen-notices,
  licenses-check}.mjs`, `.github/workflows/build.yml` (new), `.nvmrc` (new), `NOTICE`,
  `AGENTS/{FRAMEWORK,DEVNOTES,PLAN,LIMITATION,CHANGELOG}.md`.

- **Excel reads workbooks, and the hub's last "coming next" card is gone** (feature). `Lembaran.Excel`
  composes `@betteroffice/xlsx@0.5.1` (Apache-2.0): `openWorkbook(bytes)` gives a synchronous handle,
  `readCells({ranges: []})` the sheet catalog with visibility, `sheetInfo()` the active sheet's content
  extent and frozen panes, `displayList({x,y,width,height})` the visible window and `paintDisplayList`
  the canvas. The reader paints only that window: a native scroller holds a spacer the size of the sheet
  and a sticky canvas repaints at the scroll offset on `requestAnimationFrame`; zoom builds the list at
  `viewport / zoom` and paints at `dpr × zoom`; a click maps back through the same factor, and the
  selected cell is read through `readCells` for the status line. Find uses `searchText` across sheets and
  jumps by activating the sheet and scrolling to `cellPosition`. Hidden sheets are filtered from the
  tabs, frozen panes come from the engine, `.xlsm` opens and its VBA never runs, `.xls` is rejected in
  the prompt. Own GUI in `Lembaran.Excel/src/presentations/` with a `mobile/ExcelMobileShell` (sheet
  stepping in the phone bar) and no shared chrome beyond `@lembaran/ui`.
  Fixture: `samples/hello.xlsx`, generated by `scripts/make-sample-xlsx.mjs` — 3 visible sheets + 1
  hidden, merged title, header fill, `COUNTA`/`SUM`/`AVERAGE`/`MAX` with cached values, a percentage
  cell. Measured: JS **117.5 KB gzip**, CSS **2.6 KB**, WASM **7.58 MB → 2.91 MB gzip**; verified in
  Chromium — tabs `Cities/Summary/Notes` with `Raw` hidden, `A1: City` on open, formulas read
  `B3 5`, `B4 32275814`, `B5 727.87`, `B6 43.25%`, find "Tokyo" → `1 of 2` on Cities A6 then Summary A9,
  a 500-row workbook scrolls 9,484 px in a 656 px viewport and repaints the window with the header row
  and first column pinned (frozen pane at `scrollTop` 3000), the built site on a plain static server
  opens the same fixture with its WASM fetched from `/xlsx/assets/`, and at 360 px the phone shell
  shows its sheet bar. `npm run gates` passes; notices now list 9 dependencies.
  Files: `Lembaran.Excel/**` (new), `scripts/make-sample-xlsx.mjs`, `samples/hello.xlsx`,
  `Lembaran.App/src/presentations/component/ReaderCard.tsx` ("Open an Excel file"),
  `Lembaran.App/src/feature/choose/registry.generated.ts`, `package.json` (+`@betteroffice/xlsx`,
  `jszip` dev), `package-lock.json`, notices, `AGENTS/{FRAMEWORK,LIMITATION,PLAN,DEVNOTES}.md`.

- **Site-root assets moved to the repository's `public/`** (build). `_headers` (COOP/COEP/CSP) used to
  live in `Lembaran.App/public/`, while the fonts live in `public/fonts/`; Vite then warned 16 times per
  build that `url('/fonts/…')` in `fonts.css` "didn't resolve at build time". Both now sit in
  `public/`: the hub sets `publicDir` to it and keeps copying into the site root, while the five readers
  set the same `publicDir` with `build.copyPublicDir: false` so they resolve the URLs quietly and never
  copy 8.2 MB of faces into their own folder. `npm run build` is now warning-free.
  `Moved: Lembaran.App/public/_headers → public/_headers` (the note in the 2026-11-24 `_headers` entry
  above points at the old path).
  Files: `public/_headers`, `Lembaran.App/public/` (removed), `Lembaran.App/vite.config.ts`,
  `Lembaran.{Csv,Docs,Excel,Pdf,Pptx}/vite.config.ts`.

- **The version is `0.1.0-alpha`** (release metadata). Every manifest (root + 7 workspaces) carries the
  prerelease id, `package-lock.json` was resynced from them, and `npm run notices` regenerated
  `ownLicense.version` from the manifest rather than a literal. The heading the user reads
  (`AGENTS/CHANGELOG.md`), the plan table and its milestone heading, `FRAMEWORK.md`'s own row and the
  skill's "last named version" line all say `0.1.0-alpha`. No code or dependency changed.
  Files: `package.json`, `Lembaran*/package.json`, `package-lock.json`,
  `Lembaran/src/licenses/notices.ts`, `AGENTS/{CHANGELOG,CHANGELOG-DEV,FRAMEWORK,PLAN}.md`,
  `AGENTS/skills/lembaran/SKILL.md`.

- **The whole repository is now `GPL-3.0-only`** (license). `LICENSE` was Apache-2.0; it is the verbatim
  GNU GPL version 3, 29 June 2007 (35,149 bytes, fetched from gnu.org — never retyped), with a copy in
  `LICENSES/GPL-3.0-only.txt`. Root and all seven workspace manifests declare the id, `package-lock.json`
  was resynced from them, and `NOTICE` now carries the GPL notice plus the Corresponding Source
  statement a static build owes. Every dependency stays permissive — MIT (`react`, `papaparse`),
  Apache-2.0 (`pdfjs-dist`, `dexie`, `comlink`, `docx-preview`, `@betteroffice/*`), OFL-1.1 for future
  font assets — so no dependency was relicensed and no text changed in `LICENSES/*.txt` except the
  addition. `scripts/gen-notices.mjs` no longer hardcodes the app license: it reads `license`,
  `version` and a `repository`/`homepage` URL from `package.json`, so `ownLicense` and the notice header
  cannot drift. Both files regenerate byte-identically on a second `npm run notices`. `npm run
  licenses:check` now also fails when the project's own license has no text in `LICENSES/` (it checked
  only dependencies before). `npm run build` copies `LICENSE`, `NOTICE` and `THIRD-PARTY-NOTICES.md`
  into `dist/` as `LICENSE.txt`, `NOTICE.txt` and `THIRD-PARTY-NOTICES.txt` and fails if a copy is
  missing — the served bundle is the object code the license is about. The decision and its obligations
  are in `docs/adr/0001-adopt-copyleft-license.md`; the rule is stated in `AGENTS.md` rule 7, the
  lembaran and license-compliance skills, and `.github/copilot-instructions.md`. Follow-up, tracked in
  `AGENTS/PLAN.md`: publish the repository and add `repository` to `package.json` so the source offer
  prints a URL.
  Files: `LICENSE`, `LICENSES/GPL-3.0-only.txt`, `NOTICE`, `THIRD-PARTY-NOTICES.md`, `package.json`,
  `Lembaran*/package.json`, `package-lock.json`, `scripts/{build-all,gen-notices,licenses-check}.mjs`,
  `Lembaran/src/licenses/notices.ts`, `docs/adr/0001-adopt-copyleft-license.md`,
  `AGENTS/{FRAMEWORK,PLAN,DEVNOTES,CHANGELOG,CHANGELOG-DEV}.md`, `AGENTS/skills/*/SKILL.md`,
  `AGENTS.md`, `.github/copilot-instructions.md`.

- **A phone layout now has its own files, starting with the frame** (architecture). `ReaderShell.tsx` held
  the desktop frame and `PhoneShell` in one module, and `shell.css` carried every `.lb-phone-*` rule
  beside the desktop frame. The two platforms are separate files now:
  `shell/desktop/ReaderShell.tsx`, `shell/mobile/PhoneShell.tsx` (+ `shell/mobile/phone.css`, imported by
  the component itself), with `shell/Stage.tsx` holding the only shared pieces and `shell/shell.css`
  reduced to the desktop frame plus the neutral root/stage/body classes (122 lines, phone block gone).
  The rule is written into `AGENTS.md` (rule 8), `.github/copilot-instructions.md` and
  `AGENTS/ARCHITECTURE.md`: a mobile view gets its own `.tsx` and its own CSS, never a branch or a phone
  `@media` block in a desktop file, and only `App.tsx` chooses between the shells.
  CSV was the one reader with no phone shell — it now has `presentations/mobile/CsvMobileShell.tsx`
  (+ `mobile/csv-phone.css`) rendering the same grid with a name/size header, a live selected-cell
  read-out and three thumb-sized controls (Open, separator, full screen), while `CsvShell` stays
  desktop-only. The same split reached the two phone styles that were still living in desktop
  stylesheets: PDF's `.pdf-phone*` block left `pdf.css` for `presentations/mobile/pdf-phone.css`
  (imported by `PdfMobileShell`), and the hub's list layout left `hub.css` for
  `presentations/mobile/hub-phone.css`.
  Verified at 360×800 in the Word reader: `.lb-phone-header` computed `display: flex`,
  `.lb-phone-action` `min-height: 44px`, `.lb-phone-bar` with its safe-area padding, and no `.lb-toolbar`
  in the DOM — so `phone.css` travels with the phone component. In CSV at 360×800: header `cities.csv`
  `401 × 7`, tapping Jakarta read `B2: Jakarta`, no toolbar/status; at 1280×800 the toolbar and status
  line return with the selection. PDF at 360×800 still computes `.pdf-phone-header`/`.pdf-phone-bar`
  `display: flex`, 44 px `.pdf-phonebtn` and its 6 px safe-area padding from the moved file; the hub at
  360 px still gets `.hub-list` `gap: 10px` and `16px` under its header. Built CSS (gzip) after the
  split: PDF 4,018 B (+22), Word 2,533 B (+18), PowerPoint 2,372 B (+21), CSV 2,779 B (+70, the new
  phone stylesheet), hub 1,850 B. `npm run typecheck`, `npm test` and `npm run build` pass.
  Files: `Lembaran.UI/src/shell/{Stage.tsx,index.ts,shell.css,desktop/ReaderShell.tsx,mobile/PhoneShell.tsx,mobile/phone.css}`,
  `Lembaran.Csv/src/{App.tsx,presentations/layout/CsvShell.tsx,presentations/mobile/{CsvMobileShell.tsx,csv-phone.css}}`,
  `Lembaran.Pdf/src/presentations/{pdf.css,mobile/{PdfMobileShell.tsx,pdf-phone.css}}`,
  `Lembaran.App/src/presentations/{hub.css,mobile/{HubMobileShell.tsx,hub-phone.css}}`,
  `AGENTS.md`, `.github/copilot-instructions.md`, `AGENTS/{ARCHITECTURE,DEVNOTES}.md`.

- **The layout hooks answer three questions, with names that say which one they answer** (API). `layout/`
  held `useIsPhone.ts` and `useFullscreen.ts`, so a reader asked "phone?" and got back a state object when
  it asked for fullscreen. It now holds `desktop.ts` (`useIsDesktop`), `mobile.ts` (`useIsMobile`, the same
  720 px breakpoint) and `fullscreen.ts` (`useIsFullscreen` boolean, plus `useFullscreen` returning
  `supported` / `active` / `toggle` and built on the boolean). Both device hooks read one
  `matchMedia` subscription through `useSyncExternalStore`, so a resize re-renders without a
  mount-time listener and `useIsDesktop` cannot disagree with `useIsMobile`. `useIsPhone` is gone —
  the hub, PDF, Word and PowerPoint `App.tsx` call `useIsMobile()` and name the result `mobile`.
  Verified in a 360×800 and a 1280×800 viewport: the hub switches `hub-shell-phone` ↔ `hub-grid`, the PDF
  switches `.pdf-shell-phone` (no rail) ↔ `.pdf-topbar` + rail, and switching back leaves the page painted.
  Files: `Lembaran.UI/src/layout/{desktop,mobile,fullscreen}.ts`, `Lembaran.UI/src/index.ts`,
  `Lembaran.{App,Pdf,Docs,Pptx}/src/App.tsx`.

- **The general components left the readers and became one library** (architecture). The rail, the paper
  and the bars were either duplicated between readers or buried in the frame's CSS: PDF and PowerPoint
  each hand-rolled a lazy thumbnail canvas with their own observer, eager limit and failure state, and
  each styled its own paper. `Lembaran.UI/src/components/` is now that library — `rail/` (`SidePanel`,
  `PanelItem`, and the new `RailThumb`: card geometry, the lazy paint, pending/ready/failed),
  `surface/` (`Surface`: white sheet, hairline edge, shadow, shrink-to-content), `header/` (`Toolbar` +
  controls), `footer/` (`StatusBar` + items), `properties/` (`PropertiesPanel`: titled groups of
  label/value rows, not opened by a reader yet) — and `ReaderShell` gained the matching `properties`
  slot on the right of the body. `shell.css` imports `components/components.css`, so
  `@lembaran/ui/shell.css` still gives a reader the whole GUI layer in one file. The rails now pass a
  painter instead of owning an effect: pdf.js and `paintDeckSlide` both receive
  `(canvas, width, signal)` and cancel through the signal. Measured after the move (built CSS, gzip):
  PDF **3,996 B** (was 3.9 kB), Word **2,515 B** (2.2 kB), PowerPoint **2,351 B** (2.0 kB), CSV
  **2,709 B** (2.4 kB); the +0.2–0.3 kB is the inspector's CSS shipping ahead of its first user.
  Verified in Chromium: PDF 14/14 thumbs `ready`, cards 173 px, page sheet 420×595 equal to its canvas;
  PowerPoint 31/31 thumbs `ready`, cards 69 px, slide sheet 742×418 equal to its canvas; clicking a card
  navigates in both.
  Files: `Lembaran.UI/src/components/*` (new), `Lembaran.UI/src/shell/{shell.css,index.ts,ReaderShell.tsx}`,
  `Lembaran.Pdf/src/presentations/{component/ThumbnailRail.tsx,layout/viewport/PageCanvas.tsx,pdf.css}`,
  `Lembaran.Pptx/src/presentations/{component/SlideRail.tsx,layout/viewport/SlideCanvas.tsx,pptx.css}`.

- **The rail shrank its own cards, so every thumbnail overlapped the next** (fix). `.lb-panel` is a
  scrolling flex column and `.lb-panel-item` had no `flex`, so a document with more cards than fit
  compressed each item's box (49 px) while the card kept its inline 173 px height — a 14-page PDF read
  as a stack of thumbnails spilling into the following cards. The item is `flex: none` now and the rail
  scrolls. Verified with the 14-page PDF (cards 173 px, panel `scrollHeight` 2516 vs 774) and the
  31-slide deck (cards 69 px).
  Files: `Lembaran.UI/src/components/rail/rail.css` (was `shell/shell.css`).

- **The page stack was gated on an IntersectionObserver, so it could stop updating entirely** (fix).
  Pages painted only when their slot's observer reported intersection. In a browser/iframe where those
  callbacks are delayed or dropped, scrolling kept the first two pages and filled the rest with the dotted
  stage background — "the stack is not updating". The stack now decides from the scroll position it already
  tracks: the page under the viewport is the anchor, and the anchor ±1 (plus pages 1–2) are painted, so
  what is on screen is always drawn and the rest stay correctly sized placeholders. Verified by wheel
  scrolling a 14-page document at 1136×900: status/rail marched `3 → 5 → 7 → 9` and the painted pages went
  `1,2,4` → `1,2,8,9,10`, with 14 slots kept in the DOM for the scrollbar.
  Files: `Lembaran.Pdf/src/presentations/layout/viewport/PdfViewport.tsx`.

- **Three colour modes, and pastel green is the default** (UI). `ThemePreference` is now
  `pastel | light | dark` — the `system` mode is gone by instruction. `[data-theme='pastel']` adds a mint
  paper world (`--lb-bg #f1f7f2`, `--lb-surface-2 #e4efe6`, accent `#5f9d6d`, text `#1e2a22`) while the
  existing `light` and `dark` blocks are untouched. The toggle cycles pastel → light → dark → pastel with a
  leaf, sun and moon icon, the choice is stored in `localStorage['lembaran.theme']`, and a `storage`
  listener applies it to every reader iframe at once. The cycle order and the accepted values are pure
  functions (`theme/preference.ts`) with a unit test, so `npm test` covers them.
  Verified: a fresh profile paints `data-theme="pastel"` with `--lb-bg #f1f7f2`, and three clicks return to
  pastel (`pastel → light → dark → pastel`).

- **The rail's geometry is now plain pixels, because a rail that sizes itself cannot be trusted** (fix).
  `.lb-panel` and `.lb-panel-card` took their width from `--lb-rail` and their height from `aspect-ratio`,
  so a missing custom property or an engine that resolves the aspect differently collapses the column —
  which is what a squashed or empty left panel looks like. `SidePanel` sets `width: 168` and `PanelItem`
  sets `width: 122` plus a computed `height` inline; nothing about the rail depends on a CSS variable,
  `aspect-ratio` or the canvas. Measured: panel 168, both PDF cards **122×173**, raster painted at 118 wide,
  both `ready`.

- **The reader frame moved into `Lembaran.UI`, and every reader now composes it** (architecture). Four
  readers had four copies of a toolbar, a status bar, an empty-state card, a side rail and a phone bar, and
  they had already drifted: the PowerPoint rail rendered squashed thumbnails, the CSV status bar spelled
  its separator itself, the Word prompt had its own button style. `@lembaran/ui` now ships the frame —
  `ReaderShell` (toolbar · banner · body{panel, stage} · status), `PhoneShell`, `Toolbar`/`ToolbarGroup`/
  `ToolButton`/`ToolReadout`, `SidePanel`/`PanelItem` (aspect-driven cards), `StatusBar` + items,
  `EmptyState`, `Stage`/`StageOverlay` — plus `shell.css` and two new tokens (`--lb-control`, `--lb-rail`).
  Each reader keeps its own feature logic and its own document presentation; CSS that laid out the frame is
  gone from all four projects (PDF 14.2 → 3.9 kB gzip, Word 5.6 → 2.2, PowerPoint 5.6 → 2.0, CSV 6.3 →
  2.4). Verified in Chromium with all four fixtures: `.lb-root` height equals the viewport (no page
  growth), the panel scrolls internally, toolbar/stage/status are present in each, no overlays.
  Files: `Lembaran.UI/src/shell/*`, and every `presentations` tree of `Lembaran.{Pdf,Csv,Docs,Pptx}`.

- **The PowerPoint rail was not broken, it was distorted — and it was distorted by a 4 px guess** (fix).
  Thumbnails were painted at `RAIL_THUMB_WIDTH` (124 px) while the card's content box was 112 px (the
  panel reserves a scrollbar gutter), so `max-width: 100%` clamped the width and left the height alone:
  a 960×540 slide drew as 112×70 instead of 112×63 and every thumbnail in the user's 31-slide deck looked
  squeezed. A thumbnail is now painted at the width its card actually has, the card takes its aspect from
  the deck, and the first twelve paint eagerly (an IntersectionObserver is not delivered in a backgrounded
  tab, which is why the rail could look empty). Unpainted cards show a shimmer, failed ones a dashed
  outline, so neither reads as "error". Measured after the fix: card content 112, canvas 112×63, ratio
  1.78 — no distortion, and the rail scrolls 1625 px of content inside a 774 px column.

- **"No hot reload" was a stale transform, not a missing watcher** (fix). The dev server kept serving a
  module from before an edit — `/Lembaran.Pptx/src/App.tsx` came back with `EmptyState` from the first
  edit but still the wrapper `div` from before the second, so the layout stayed broken through reloads
  until the process was killed. Windows drops native file-watch events often enough for that to happen
  repeatedly; the dev server now polls (`watch: { usePolling: true, interval: 150 }`), keeps
  `react`/`react-dom` pre-bundled so a page load cannot trigger a re-optimize, and shows the HMR overlay.
  Verified live: a CSS edit changed the running reader in 1.8 s and a TSX edit swapped the component
  without a page load (a `window` marker survived both).

- **A reader that failed to start can be reloaded from the hub** (fix). The banner used to instruct the
  user to restart the dev server; it now offers a **Reload reader** button (the iframe remounts), and the
  hub remembers the open document in `sessionStorage`, so the full reload Vite sends when a reader entry
  module changes no longer drops you on the launcher. Verified: drop a deck, reload the page, the deck
  reopens at the same OPFS path.

- **The PDF reader paints its first two pages without an observer** (fix). With pages gated on
  `IntersectionObserver` alone, a tab that had not delivered callbacks showed an empty document.
  Files: `Lembaran.Pdf/src/presentations/layout/viewport/PdfViewport.tsx`.

- **PowerPoint reader shipped on the WASM engine the plan named** (D3). `@betteroffice/pptx` parses a deck
  and hands back a display list; the reader paints it to a canvas, one canvas for the current slide and a
  thumbnail canvas per slide painted only when it scrolls into the rail's observer window. Fixture
  `samples/hello.pptx` (3 slides, generated by `scripts/make-sample-pptx.mjs`) renders with real text,
  heading sizes, a filled rounded rect and slide backgrounds. Measured payload: reader 391.6 KB →
  **117.4 KB gzip**, its layout worker 163.2 KB → 43.7 KB gzip, WASM 6.15 MB → **2.34 MB gzip** — the
  earlier tarball estimate, confirmed in a build. Verified in Chromium at 1200×900: fit 78%, `+` reaches
  98%, page keys move the canvas (`aria-label` follows), full screen on the reader root, and **zero
  external requests across 43 resources**. Opening from the hub's recent list re-runs the same path.
  Files: `Lembaran.Pptx/src/{App.tsx,feature/{deck,view,open},presentations/*}`,
  `scripts/make-sample-pptx.mjs`, `samples/hello.pptx`.

- **Word reader shipped, and the DOCX engine gate resolved the other way** (D2). The gate asked whether
  `@betteroffice/docx` could render read-only without ever fetching its 23.85 MB editing WASM. It cannot:
  the package exposes `parseDocx`/`repackDocx`/`createDocx` and puts layout in an editor-oriented module,
  so the reader would pay the editor's weight to show a page. `docx-preview` (Apache-2.0) lays real OOXML
  out as pages instead: `samples/hello.docx` renders as **2 pages** with a title, heading styles, bold /
  italic / coloured runs, a bullet list with real numbering, a bordered table, and an explicit page break
  honoured between them. Reader bundle: **496 KB raw → 148.8 KB gzip** (React included). Verified in
  Chromium at 1000 px: page 794×1122, fit width 100%, zoom to 120% measures 952 px, `0` restores 100%,
  find "banana" → `1 / 2` with the second hit in the following page, page 2 scrolls to a section top of
  0 px, full screen on the reader root, **zero external requests** across 46 resources.
  Files: `Lembaran.Docs/src/{App.tsx,feature/{open,render,zoom,paginate,find},presentations/*}`,
  `scripts/make-sample-docx.mjs`, `samples/hello.docx`.

- **Two license gates were auditing only the projects that existed when they were written** (A, fix).
  `scripts/licenses-check.mjs` and `scripts/gen-notices.mjs` each carried a hardcoded
  `['Lembaran','Lembaran.UI','Lembaran.App','Lembaran.Pdf']`, so `papaparse`, `docx-preview` and `jszip`
  were never audited — the gate reported "passed for 10 dependencies" while 12 were installed. Both now
  discover every `Lembaran*` folder with a `package.json`. `gen-notices` also tried to read a package's
  `LICENSES/` folder as a file (`EISDIR`); it now filters to files. Gate now covers **11 declared
  dependencies**, and `jszip` — dual `MIT OR GPL-3.0-or-later`, transitive through docx-preview — is
  recorded in `AGENTS/FRAMEWORK.md` with the permissive option named.
  Files: `scripts/licenses-check.mjs`, `scripts/gen-notices.mjs`.

- **CSV reader shipped** (D5). `papaparse` parses text once per delimiter change and a bespoke grid
  renders only the visible window: `samples/cities.csv` (20 KB, 401 rows) keeps **40 row nodes** in the
  DOM at 900×800 instead of 401. Delimiter detection with a manual override, a sticky row-number gutter,
  a sticky column header that follows `scrollLeft` by transform, cell selection in the status bar
  (`B15: City 14`), theme and full screen. Measured payload: **341.8 KB raw → 106.7 KB gzip** JS plus
  1.7 KB gzip CSS. Verified in Chromium at 1400/900/640 px: header and cells share one x, gutter holds
  at x=0 under 207 px of horizontal scroll, separator switch collapses 7 columns to 1 and back.
  Files: `Lembaran.Csv/src/{App.tsx,feature/grid/*,presentations/*}`.

- **Four defects in the CSV grid, all found by scrolling it** (D5, fix). (1) The scroll handler read
  `event.currentTarget.scrollTop` *inside* the `setState` updater, which React runs after the handler
  returns and after it has reset `currentTarget` — the first scroll threw `Cannot read properties of null`
  and unmounted the grid; the values are now read into locals first. (2) `Papa.parse` with
  `newline: ''` failed to type-check and fell through to papaparse's worker overload, whose return type is
  `void`; `worker: false, download: false` selects the synchronous string overload and the result types
  again. (3) Row banding used `:nth-child(even)`, which follows DOM order — with virtualization the
  stripes moved as you scrolled, so the class is now derived from the row number. (4) `text-overflow:
  ellipsis` did nothing on a `display: flex` cell; cells are block boxes with an explicit line height.
  Also: the visible-range helpers clamp `first` to `rowCount - 1`, so a stale `scrollTop` cannot produce
  an inverted range that renders nothing.

- **The page rail did not stack like a column, and the page sat in a guessed slot** (D1b, fix). Every
  thumbnail card is now one geometry — `123×184`, frame `104`, number gap `6`, for current and idle alike —
  and the current page is marked with an outline that does not change its box, instead of a border plus a
  fill that made the selected card look like a different element. The slot was `640 × scale`, a guess, so a
  420 pt page floated inside 640 px of phantom space; it now uses the page's own width, so slot and page
  both measure 420 and the page is centred. `scrollbar-gutter: stable both-edges` removes the last
  7.5 px of asymmetry the 15 px scrollbar caused — measured offset from centre is now 0.
  Files: `Lembaran.Pdf/src/presentations/{pdf.css,component/ThumbnailRail.tsx,layout/viewport/PdfViewport.tsx}`.

- **The hub is the site root in development too** (C). `http://localhost:5173/` served nothing because
  Vite serves files, and the hub lived at `/Lembaran.App/index.html`. A development-only root
  `index.html` now renders the hub, so `/` is the same address it has in production, and a reader gets a
  short link: `/pdf/` redirects to its project entry. The dev server prints both.
  Files: `index.html`, `vite.dev.config.ts`.

- **The build was writing outside the repository.** After the projects moved from `apps/` and `formats/`
  to the repo root, `outDir: '../../dist'` resolved against the workspace folder and landed in
  `E:\Programming\dist`; `Lembaran\dist` kept the previous run's files, so the build printed success and
  the site served stale output. Both Vite configs now use absolute paths, `scripts/build-all.mjs` asserts
  `dist/index.html` and `dist/<slug>/index.html` after each build, and a clean run writes only inside the
  repo (verified: stray `E:\Programming\dist` gone, `dist/_headers` 596 bytes with `#` comments).
  Files: `Lembaran.App/vite.config.ts`, `Lembaran.Pdf/vite.config.ts`, `scripts/build-all.mjs`.

- **Five UI defects found by driving the app, not by reading it** (D1b, fix). (1) `.pdf-page` stretched
  to the slot (640 px) while the canvas was 420 px, so the annotation overlay was wider than the paper and
  a highlight's normalised rect meant the wrong area — the page now uses `width: fit-content`, and
  page and overlay both measure 420×595. (2) The global `button { min-width: var(--lb-tap) }` inflated
  every annotation rectangle to at least 44×44; `.pdf-highlight` now sets `min-width: 0`. Measured: a
  50×20 drag renders 50×20. (3) `ThemeToggle` rendered with class `lb-icon-button`, which had no styles
  anywhere, so it fell back to a 44 px default button — the class is now defined in `Lembaran.UI`'s tokens
  and measures 32×32 like every other icon control. (4) `_headers` used `/* … */` comments, which the
  static host does not understand; Cloudflare/Netlify want `#`, so the whole file was misparsed and COOP/
  COEP would never have been sent. (5) Clicking the page away from a note did not close it, because the
  overlay is `pointer-events: none` when not annotating; the page itself now clears the selection.
  Files: `Lembaran.Pdf/src/presentations/{pdf.css,layout/viewport/PageCanvas.tsx}`, `Lembaran.UI/src/theme/tokens.css`, `Lembaran.App/public/_headers`.

- **`npm run dev` inside `Lembaran.App` served only that folder, so the reader 404'd** (fix). The dev
  config's `root` was `'.'`, resolved against the working directory — correct from the repo root and
  useless from a project. `root` is now absolute (`import.meta.dirname`), and both `Lembaran.App` and
  `Lembaran.Pdf` point their own `dev` script at the same config, so any entry point serves the whole
  repository. The server prints the URL of every project it serves, and `strictPort` is off so a busy
  5173 falls through instead of failing. The hub now also notices a reader that never mounted and says
  so, instead of showing a blank frame.
  Files: `vite.dev.config.ts`, `Lembaran.App/package.json`, `Lembaran.Pdf/package.json`, `Lembaran.App/src/presentations/component/ReaderFrame.tsx`.

- **The reader is a reader now: full screen, annotations, page rail, shortcuts** (D1b). Toolbar rebuilt
  around grouped icon controls with a light/no-chrome look; a 136 px thumbnail rail renders each page
  lazily through an `IntersectionObserver`; a status bar carries page, zoom and note count. Full screen
  uses the real Fullscreen API on `.pdf-root` and swaps the toolbar for a slim, hover-opaque bar.
  Annotations are rectangles normalised to the page box, drawn in an overlay above the text layer, with a
  note card, four colours and delete — stored in IndexedDB (`lembaran-annotations`, keyed by content hash),
  never written into the PDF. Verified: drag → note → `1 note` in the status bar; after reload the
  highlight and its aria-label survive; `Escape` closes find, `ArrowRight` moves to page 2, `h` arms the
  highlighter, `0` performs a true fit (301% on a 420 pt page in a 1289 px viewport).
  Files: `Lembaran.Pdf/src/{feature/annotate,feature/fullscreen,feature/shortcuts,storage/annotations.ts,presentations/**}`.

- **Two defects the browser caught.** `fitWidth` called back into itself because the viewport's
  `onFitScale` was wired to the *fit action* instead of to `setZoom` — an infinite recursion that only
  appears at runtime, not in types. And the initial fit magnified a small page to 301%; opening now uses
  `min(1, fitZoom(...))`, so a small page reads at 100% while the Fit button still does a true fit.
  Files: `Lembaran.Pdf/src/App.tsx`, `presentations/layout/viewport/PdfViewport.tsx`.

- **One build command assembles the whole site and links every reader** (C). `npm run build` runs
  `scripts/build-all.mjs`: the hub builds first and owns `dist/` (it empties it), then each
  `Lembaran.<Format>` that declares a `lembaran` block in its package.json builds into `dist/<slug>/`.
  The hub's registry is generated by `scripts/gen-readers.mjs` from the projects on disk, so a new reader
  appears in the app by existing — no list to forget. Verified: `Building the hub, then 1 reader(s)` →
  `dist/index.html` + `dist/pdf/`, and the hub lists PDF (openable) then Word, PowerPoint, Excel, CSV as
  planned. `npm run readers:check` fails when the generated registry is stale.
  Files: `scripts/{build-all.mjs,gen-readers.mjs}`, `Lembaran.App/src/feature/choose/{registry.ts,registry.generated.ts}`, `Lembaran.Pdf/package.json`.

- **`Lembaran` holds no UI; `Lembaran.UI` is a project of its own** (A). The framework had picked up
  `theme/ThemeProvider.tsx`, `theme/tokens.css` and `layout/useIsPhone.ts`, which made it depend on React
  and made "framework" mean two things. Those moved to `Lembaran.UI` (`@lembaran/ui`), joined by
  `ThemeToggle`. `Lembaran` is now platform only: adapter contract, file access, OPFS, handle store,
  notice data — 7 files, **zero `.tsx`, zero `.css`**.
  Files: `Lembaran.UI/**`, `Lembaran/src/index.ts`, `Lembaran/package.json`.

- **The PDF reader ships, read-only, and the whole path is verified in a browser** (D1). `pdfjs-dist`
  renders pages to a canvas with an overlaid text layer, virtualized by an `IntersectionObserver` with an
  800 px margin; pages are placeholders until they are near the viewport. Verified on a generated
  two-page PDF dropped on the hub: the iframe received
  `/Lembaran.Pdf/index.html?path=lembaran/sources/<sha256>.bin`, both pages painted, text selectable, and
  find "banana" returned 2 hits and jumped to page 2. Resource timeline: **83 requests, zero external
  hosts**. Build: reader **238 kB gzip** + 372 kB worker; hub **102.7 kB gzip**, and the hub bundle
  contains no reference to `pdfjs`, `PdfApp`, `PdfViewport` or `lembaran/pdf`.
  Files: `Lembaran.Pdf/src/{App.tsx,main.tsx,adapter.tsx,feature/**,presentations/**}`.

- **Fit-to-width, because a 420 pt page was wider than the phone.** The first render put a 420 px canvas
  into a 512 px viewport at scale 1 and clipped it on anything narrower. `fitZoom(available, pageWidth)`
  now runs once per document; the first attempt read `clientWidth === 0` on a cold iframe, so the effect
  retries up to 20 times at 50 ms. Result on the test viewport: canvas 488×691 inside 512, no horizontal
  overflow (`scrollWidth === clientWidth`). Test: `feature/zoom/store.test.ts` covers the fit and its
  floor.
  Files: `Lembaran.Pdf/src/feature/zoom/store.ts`, `presentations/layout/viewport/PdfViewport.tsx`.

- **`Lembaran` holds no UI; `Lembaran.UI` is a project of its own** (A). The framework had picked up
  `theme/ThemeProvider.tsx`, `theme/tokens.css` and `layout/useIsPhone.ts`, which made it depend on React
  and made "framework" mean two things. Both moved to `Lembaran.UI` (`@lembaran/ui`), whose job is the
  reusable GUI layer every front-end project can share. `Lembaran` is now platform only: adapter
  contract, file access, OPFS, handle store, notice data — no React, no CSS, no component.
  Files: `Lembaran.UI/**`, `Lembaran/src/index.ts`, `Lembaran/package.json`.

- **A broken `tsconfig` path silently emitted 46 `.js` files into `src/`** (fix). Moving the projects out
  of `packages/` and `apps/` left `extends: "../../tsconfig.base.json"` pointing at
  `E:/Programming/tsconfig.base.json`; `tsc` then ran without the base, ignored `noEmit`, and wrote
  JavaScript beside every source file. Vite preferred the `.js`, and the build died on
  `Unexpected JSX expression` in `src/App.js`. The extends paths are now `../`, the emitted files are
  deleted, and the trap is recorded in `DEVNOTES.md`.
  Files: `Lembaran*/tsconfig.json`, `AGENTS/DEVNOTES.md`.

- **The engine question is settled with measured numbers, not estimates** (A). Every candidate was
  downloaded and its shipped files gzipped, because "about 5 MB" had already led the plan wrong once.
  Read-only payloads: `pdfjs-dist` 1.71 MB → **0.50 MB**, `@betteroffice/xlsx` 7.23 MB → **2.84 MB**,
  `@betteroffice/pptx` 6.01 MB → **2.34 MB**, `@betteroffice/docx` (parse + layout + opc) 10.65 MB →
  **4.03 MB**, `papaparse` 19 KB → **7 KB**. All five formats together are 25.6 MB raw / 9.7 MB gzip,
  loaded per format. The answer to "can the kernel stay under 100 MB" is yes, by roughly 4×.
  Files: `AGENTS/FRAMEWORK.md`, `AGENTS/skills/lembaran/references/engines.md`.

- **`@betteroffice/docx` hides a 23.85 MB edit module beside the read-only set** — the trap that would
  have made DOCX look like a 34.5 MB reader. The read-only path is `parse` (6.27 MB) + `layout`
  (4.27 MB) + `opc` (0.38 MB); `docx_edit_bg.wasm` (23.85 MB, 8.23 MB gzip) must never be fetched by a
  reader. The DOCX chunk is now gated on a network trace proving it, recorded as D2 in `PLAN.md`.
  Files: `AGENTS/PLAN.md`, `AGENTS/skills/lembaran/references/engines.md`.

- **GPL and AGPL were measured and rejected on evidence, not taste** (A). LibreOffice→WASM has no
  maintained browser port (`chase/lok-wasm` 11★, `szsz/libreoffice-core-wasm` 2★,
  `liudonghua123/libreoffice_wasm` last push 2022), ships 300 MB+ with a virtual filesystem and a
  multi-minute cold start; ONLYOFFICE `sdkjs` is AGPL-3.0 and its network clause reaches the whole
  combined work; `pptx-preview` is ISC on npm but **minified-only with non-open source**, which
  disqualifies it for an open-source repository. Recorded that a license has no performance property:
  in a browser the cost is download → compile → instantiate → startup.
  Files: `AGENTS/skills/lembaran/references/engines.md`, `AGENTS/FRAMEWORK.md`.

- **Web only, with no native shell** (A). Tauri, Electron and Capacitor were removed from the design on
  the user's instruction; desktop and mobile are the same static `dist/` in a browser, and the only
  install path is *Add to Home Screen*. The consequence is written down instead: capability gaps are
  handled by feature detection and fallback (no File System Access API on iOS → `<input type=file>` +
  OPFS copy; no `SharedArrayBuffer` → single-threaded WASM), never by a platform branch.
  Files: `AGENTS.md`, `.github/copilot-instructions.md`, `PLAN.md`.

- **Each reader owns its logic and its GUI, as vertical slices; one dev server** (C, D). Adopted
  Sanggar.Editor's shape: `feature/<name>/` per capability (store, actions, selectors, test beside it)
  and `presentations/{layout,component,library,ui,mobile}/` for every pixel. Canonical statement:
  `AGENTS/skills/lembaran/references/slices.md`. In development one Vite server at the repo root serves
  the hub and every reader, and the hub **iframes** the chosen reader — the user has no capacity to run
  five servers.
  Files: `AGENTS/skills/lembaran/references/slices.md`, `AGENTS/ARCHITECTURE.md`, `AGENTS/PLAN.md`.

- **Superseded: the dev-mode dynamic import.** The earlier plan had `import.meta.env.DEV` import a
  reader's `./dev` entry into the hub document. Replaced by an iframe in both modes: a
  dead-code-eliminated import is only *probably* gone, while an iframe makes it structural — and the
  path that ships is then the path that is tested.
  Files: `Lembaran.App/src/feature/embed/handoff.ts`.

- **Package manager is npm, and there is no Turborepo.** `pnpm` is not installed here and
  `corepack enable` needs admin; npm workspaces do the job with zero setup and root scripts fan out with
  `--workspaces`. Turborepo went with it — less tooling for the same result.
  Files: `package.json`.

- **The repo is a master folder with one project per folder, Sanggar-style.** `Lembaran` (framework),
  `Lembaran.App` (hub), `Lembaran.Pdf` (reader), and later `Lembaran.Docs`, `Lembaran.Pptx`,
  `Lembaran.Excel`, `Lembaran.Csv`. Packages are `@lembaran/framework`, `@lembaran/app`,
  `@lembaran/pdf`. Deployed URLs stay short (`/pdf/`) while folders keep the full name.
  Files: `package.json`, `Lembaran*/package.json`, all `AGENTS/*.md`.

- **The `AGENTS/` structure is adopted from Sanggar** (A). Root `AGENTS.md` as a thin contract,
  `.github/copilot-instructions.md` for standing rules, and `AGENTS/` holding `ARCHITECTURE.md`,
  `PLAN.md`, `CHANGELOG.md`, `CHANGELOG-DEV.md`, `DEVNOTES.md`, `LIMITATION.md`, `LARGEFILES.md` and
  `skills/`. The earlier plan's `.github/skills/` plus an `agents/skills/` mirror is **superseded**: one
  copy per skill, under `AGENTS/skills/`, or the two drift.
  Files: `AGENTS.md`, `.github/copilot-instructions.md`, `AGENTS/**`.

- **The two skills the user asked for exist as skills, not notes.** `license-compliance` encodes
  record → classify → place → disclose, with the copyleft table and the rule that a license living only
  in `node_modules` has not been disclosed. `planning-annotations` requires every plan to annotate
  framework, license, size, use case and plumbing, with the rejected alternative named.
  Files: `AGENTS/skills/license-compliance/SKILL.md`, `AGENTS/skills/planning-annotations/SKILL.md`.

- **Read order is PDF → DOCX → PPTX → XLSX → CSV, one chunk at a time** (D). A chunk is done when its
  reader builds, its own Playwright spec passes, and it makes no external request. PDF first because it
  is the cheapest proof of the whole stack (0.50 MB engine, text layer and search included) and needs no
  gate; the OOXML formats follow the engine gate.
  Files: `AGENTS/PLAN.md`.

- **`FRAMEWORK.md` is the registry of record**, not documentation. One row per dependency: engine,
  pinned version, license, measured raw→gzip size, and the reason it was chosen. A version bump
  re-measures in the same commit, and drift against `package-lock.json` and the build report fails the gate.
  Files: `AGENTS/FRAMEWORK.md`.

## 2026-12-08

- **PDF AutoSave, off by default.** New `Lembaran.Pdf/src/feature/autosave/` (`AUTOSAVE_DELAY` = 3000 ms, `loadAutoSave`/`storeAutoSave` on `localStorage` key `lembaran.pdf.autosave`; 4 unit tests). `App.tsx`: an effect writes the baked record through `writePdf({ overwrite: true })` after 3 s of no change to `edits.items`/`edits.plan`; it skips while saving, a dialog or a conflict is open, and after a failure waits for a new edit. A drive conflict opens the existing Save dialog's conflict choice. `canOverwrite` is resolved per document (`autoAvailable`); a copy-only document disables the switch. Desktop: `presentations/ui/AutoSaveSwitch.tsx` in `PdfToolbar` + rules in `pdf.css`. Phone: own switch row in `PdfMobileShell` 'more' sheet + `pdf-phone.css`. `ShellProps`/`ToolbarProps` gained `autoSave`, `autoSaveAvailable`, `onToggleAutoSave`. No new dependency, no network, no weight change measured.
  Note: the pre-existing edit draft (`saveEdits`/`loadEdits` in `feature/edit/store.ts`) is a local cache of unsaved edits, not a write to the file; AutoSave is separate from it.

- **Hub logo -> lembaran_logo_03.** Favicon in `index.html` and `Lembaran.App/index.html` now `/icons/lembaran_logo_03_128.png`; `public/manifest.webmanifest` icons are logo_03 256 and 512 (any); `public/apple-touch-icon.png` is the 256 copy. Removed `icon-192/512`, `icon-maskable-512` and `icon.svg`; `scripts/make-icons.mjs` now only copies the apple-touch icon; `scripts/build-all.mjs` expects the new names. No maskable icon any more (logo not padded for it). No dependency or network change.

- **Hub header logo + no title-bar overlay.** `HubShell.tsx` / `HubMobileShell.tsx`: leaf SVG replaced by `<img class=hub-mark src=/icons/lembaran_logo_03_128.png>`; `hub.css` `.hub-mark` is now a 30px image (no accent tile). `manifest.webmanifest` `display_override` dropped `window-controls-overlay` (now `standalone`, `minimal-ui`); reinstall the PWA to pick it up. No dependency or weight change measured.

- **public/ moved into the hub.** `public/` -> `Lembaran.App/public/`; `publicDir` in `Lembaran.App/vite.config.ts` is `./public`, the five readers point at `../Lembaran.App/public`; `scripts/build-all.mjs`, `gen-notices.mjs`, `licenses-check.mjs`, `make-icons.mjs` and two install tests updated. `AGENTS/LARGEFILES.md` regenerated. dist/ contents unchanged.

- **Install icons restored from logo_03.** `manifest.test.ts` requires 192, maskable and a 180 px opaque apple-touch icon, so those are resized from `lembaran_logo_03_512` (`icon-192.png`, `icon-maskable-512.png` 10% padded on #2c6a43, `apple-touch-icon.png` 180). Manifest lists 192, logo_03_512 and maskable; `make-icons.mjs` only verifies they exist.

- **Dev server publicDir.** `vite.dev.config.ts` sets `publicDir` to `Lembaran.App/public` after the move; without it the dev header logo and fonts 404.
