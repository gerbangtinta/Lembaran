# Dev notes

What is true now. Read this before touching the app; update the sections a change touches, in the same
edit. When the user says **summarize**, refresh this file and answer with build, architecture,
limitations and bugs.

## Handoff status (2026-12-16)

All handoff slices are completed and verified (`Lembaran.Plugins/*` untouched):
- **Docs page-break & section-break toggle (`WordShell.tsx`, `docs.css`):** `¶ Breaks` toggle in the title bar defaults to **OFF** (`data-show-breaks="0"`), hiding `.word-break-label` ("Page N") and `.word-section-break` ("Section Break (Next Page)") until toggled ON.
- **Docs Nawoor section & table break fixes (`bridge.ts`, `WordEditor.tsx`, `docs.css`):** Fixed OOXML section-spec indexing in `buildPmDoc` (`sectionBreak[i]` governs blocks *before* it, `model.section` governs the final section) so landscape tables receive their full 864 px column width; added `.word-gap-mask` (`z-index: 3`) + `td.word-page-gap-cell { border: 0 }` so `rowspan` vertical borders never bleed into margins or inter-sheet gaps; fixed `prevGeom.page.heightPx` in `calibrate()` so overflowing table rows relocate cleanly to the next page (zero `TR` overflows across all 20 Nawoor pages).
- **Docs ruler snap (`WordRuler.tsx`):** Verified left-indent drag snaps to 180 twips (1/8 in) in headless Edge (`75.6 → 99.6 px`, `+360 twips`).
- **Signature background remover (`inkImage.ts`, `SignatureDialog.tsx`, `inkImage.test.ts`):** Upgraded `removePaperBackground` with a 16×16 local adaptive paper-colour grid (handles uneven lighting/shadows on photos), added **Black & white ink** toggle (`applyInkMono`), **Cease** edge-halo cleanup (`ceaseInkEdge`), live **Blend** preview opacity, an immutable initial auto-removed baseline with **Reset**, and per-device `localStorage` persistence (`lembaran.pdf.inkAdjust`, 8 unit tests passing).
- **ScanPanel UI (`hub.css`, `ScanPanel.tsx`, `MobileScanPanel.tsx`):** Verified desktop & mobile flows end-to-end (`hasDownload: true`, zero overflow/errors); capped `.hub-scan-preview img` `max-height: 360px` so desktop controls stay in view.
- **Word COM validation (`scripts/validate-docx.mjs`):** Phase `[1/3]` (14-sample round-trip) passed (`roundtrip.test.ts`); phase `[2/3]` (headless `WINWORD` COM) stalled without producing PDFs and was cancelled — run `scripts/word-reference.ps1` in an interactive desktop session if Word COM PDFs are needed.

## Build

All commands work today, from the repository root, with npm (no pnpm, no Turborepo):

```powershell
npm install
npm run dev            # one Vite server: /Lembaran.App/index.html and /Lembaran.Pdf/index.html
npm run build          # scripts/build-all.mjs — hub first, then every reader with a `lembaran` block
npm run typecheck      # every workspace
npm test               # vitest, per workspace
npm run licenses:check # records, texts, copyleft gate
npm run readers        # regenerate the hub's reader registry from the projects on disk
npm run large-files    # regenerate AGENTS/LARGEFILES.md; :check fails when stale
npm run notices        # regenerate THIRD-PARTY-NOTICES.md and the in-app list
npm run icons          # verify Lembaran.App/public/icons/* and apple-touch-icon.png (--write on Windows resizes from logo_lembaran_512px.png)
npm run gates          # all of the above
```

Measured 2026-12-01 from `npm run build`: hub entry chunk **120.4 kB gzip** + 5.9 kB CSS, service
worker **7.6 kB gzip** (`sw.js` 21.7 kB raw, 12 precached shell documents / 13.4 kB), in **16 s** for
the whole site. The install slice measures **1.66 kB gzip** on its own — so the entry chunk now sits
0.4 kB past the 120 kB budget, with this change the one that carried it over: trimming it or raising
the budget is a C-item decision, not something to hide in a rounding.

Measured 2026-11-24 from `npm run build`: hub **99.7 kB gzip** (budget 120), PDF reader
**234.3 kB gzip** plus a 372 kB gzip pdf.js worker, CSV reader **106.7 kB gzip**, Word reader
**148.8 kB gzip**, PowerPoint reader **117.4 kB gzip + 43.7 kB worker + 2.34 MB WASM**, Excel reader
**120.1 kB gzip (117.5 JS + 2.6 CSS) + 2.91 MB gzip WASM**, in **8 s** for the whole site
(19 MB in `dist/`).

Measured 2026-12-16 from `npm run build` (whole site **~11 s** warm): Word reader **751.8 KB raw /
232.2 KB gzip** JS + **31.9 KB / 6.0 KB gzip** CSS — `docx-preview` is removed, the in-repo
DOCX engine stayed, and the Word-like editor added a **ProseMirror core (MIT, 7 packages,
270.0 KB raw / 83.0 KB gzip minified ESM)** for the continuous editable flow. OneDrive's MSAL stays its own lazy
**316.97 KB / 81.44 KB gzip** chunk; the Scanned-look worker is its own lazy **872.7 KB raw** chunk
(pdf.js + pdf-lib inside, fetched only when the tool first runs).

A new reader is added by creating `Lembaran.<Format>` with a `lembaran` block in its package.json
(`id`, `slug`, `name`, `blurb`, `extensions`, `mimeTypes`). The build and the hub's registry both pick it
up from there — nothing else to register.

### Run it

`npm run dev` works from the repository root **and** from `Lembaran.App` or `Lembaran.Pdf`: every one of
those scripts starts the same config, whose `root` is absolute, so the whole repository is served.

```
http://localhost:5173/       the hub — the site root, in dev as in production
http://localhost:5173/pdf/   the PDF reader (302 → /Lembaran.Pdf/index.html)
```

The root `index.html` is a development entry only; it renders the hub so `/` is the same address it has in
production. A reader also has a short link in dev — `/<slug>/` redirects to its project folder — because
Vite still serves the real paths underneath.

The **service worker is not registered in development** (`import.meta.env.PROD` is false), because Vite's
module graph changes on every edit and a worker holding yesterday's modules looks like a broken build. To
test installation and offline, build and serve the real thing:
`npm run build; npx vite preview --config Lembaran.App/vite.config.ts --port 4173`.

Starting a plain `vite` inside one project serves only that folder, and the hub's iframe will report
"this reader did not start" — that is the signal you are on the wrong server, not a reader bug.

## Architecture

| Project | Package | Job |
| --- | --- | --- |
| `Lembaran` | `@lembaran/framework` | platform only: `adapter/` contract, `files/` pick + hash, `folders/` bind/list/write, `opfs/` source + preview store, `handles/` Dexie store, `cloud/` drive access, `licenses/` notice data. **No React, no CSS, no component.** |
| `Lembaran.UI` | `@lembaran/ui` | reusable GUI: theme tokens (pastel green default, light, dark), `ThemeProvider`, `ThemeToggle`, `useIsDesktop` / `useIsMobile` / `useIsFullscreen`, the reader frames — `shell/desktop/ReaderShell` and `shell/mobile/PhoneShell` (with `mobile/phone.css`) — and `src/components/` — the rail (`SidePanel`, `PanelItem`, `RailThumb`), `Surface`, `Toolbar`, `StatusBar`, `PropertiesPanel` | draw a document, or know a format |
| `Lembaran.App` | `@lembaran/app` | the hub: `feature/{choose,launch,embed,recents,folder,merge,compress}`, `presentations/{layout,component,mobile}`; merge and compress each have their own worker, and no reader is imported. `feature/launch` owns the OS "open with Lembaran" flow: `launchQueue` + magic-byte sniff → route to the matching reader |
| `Lembaran.PdfKit` | `@lembaran/pdfkit` | the shared PDF library: compression engine + the one `CompressDialog`/`compress.css` used by the reader and the hub. Not a reader, no reader shell |
| `Lembaran.Graphics` | `@lembaran/graphics` | shared Raw WGSL True-DOD graphics engine (`PrimitiveBuffer`, SDF WGSL/WebGL2/Canvas 2D `createDodSurface`, Dawn lost-device recovery, LRU `TextureSlotPool`). Zero UI, zero third-party deps (**38.9 kB raw / 11.3 kB gzip**) |
| `Lembaran.Ooxml` | `@lembaran/ooxml` | shared zero-dep direct binary OPC/ZIP surgical patcher (`OpcPackage`, verbatim untouched-media copy, `deflate-raw` with `STORE` fallback, OOXML unit/`<a:srcRect>` helpers; **19.4 kB raw / 5.5 kB gzip**) |
| `Lembaran.Pdf` | `@lembaran/pdf` | the reader: `feature/{open,paginate,zoom,search,annotate,fullscreen,shortcuts}`, `storage/annotations.ts`, `presentations/{layout/viewport,ui,component,mobile}`; Compress and its dialog come from `@lembaran/pdfkit` |
| `Lembaran.Csv` | `@lembaran/csv` | the reader: `feature/{open,grid}`, `presentations/{layout/viewport,ui,mobile}` |
| `Lembaran.Docs` | `@lembaran/docs` | the Word reader-editor on the in-repo engine: `feature/{open,render,editor,edit,save,zoom}` + Word-compatible DOCX engine (`src/engine/`: model, style-chain/numbering parser, integer-twip layout/pagination, binary-patching serializer, `DocxEngineSession`) — the GUI is one **continuous ProseMirror flow** over painted page sheets (`presentations/layout/WordEditor.tsx` calibrates engine-placed page-gap widgets against the sheets; `WordShell`/`WordRibbon`/`WordRuler` are the Word chrome, `mobile/DocsMobileShell` the read-only phone shell). No third-party renderer; the editing core is MIT ProseMirror |
| `Lembaran.Pptx` | `@lembaran/pptx` | the reader (`feature/{open,deck,view,writer}`, `presentations/{layout/viewport,component,ui,mobile}`) + headless PowerPoint+Excel engine (`src/engine/`: model, formula/embedded-xlsx engine, parser, binary-patching serializer, `PptxEngineSession`, DOD/DOM projection) |
| `Lembaran.Excel` | `@lembaran/excel` | the reader-writer: `feature/{open,new,workbook,edit,save,view}`, `presentations/{layout/viewport,component,ui,mobile}`; edits and saves through the engine's own writer, the blank seed is the only hand-written OOXML |

Import direction is one way: `Lembaran.App` -> `Lembaran.Pdf` -> `Lembaran.PdfKit`; `Lembaran.App` ->
`Lembaran.PdfKit`; both -> `Lembaran.UI` -> `Lembaran`. Never the reverse, and never reader -> reader.
`Lembaran.PdfKit` is the shared PDF engine/dialog, not a reader. Full rules:
`AGENTS/skills/lembaran/references/slices.md`.

## Data flow (verified end to end in a browser)

1. The hub or the reader takes a `FileSystemFileHandle` (or `<input type=file>` bytes on a browser
   without the File System Access API).
2. Bytes are hashed (SHA-256) and copied to OPFS at `lembaran/sources/<hash>.bin`; the handle and
   metadata go to IndexedDB through Dexie.
3. The hub loads the reader as an iframe with `?path=...&name=...`; the reader reads the bytes from OPFS
   by path. No blob crosses the boundary.
4. `openPdf` hands the bytes to pdf.js (with same-origin `standard_fonts/`, `cmaps/`, and `wasm/` for JBIG2/OpenJPEG/QCMS); `render.worker.ts` owns all `OffscreenCanvas` rasterization with a pooled `CanvasFactory` and priority scheduler, transferring `ImageBitmap`s zero-copy back to the main thread.
5. `PageCanvas` composites the capped base preview (`<= 4096 px`) plus debounced viewport-culled `512×512` tiles on a single **WebGPU** `texture_2d_array` canvas (1 instanced draw call, zero per-tile allocations, with pooled **WebGL2** and Canvas 2D fallbacks) in `gpuSurface.ts`, and overlays a cached DOM text layer strictly for selection, find, annotations, and edits.

Verified on a generated two-page PDF: dropped on the hub -> iframe at
`/Lembaran.Pdf/index.html?path=lembaran/sources/<sha>.bin` -> both pages painted, text selectable,
find "banana" -> 2 hits, jumping to page 2. Resource timeline: **83 requests, zero external hosts.**

**Merge** is a second path, from the hub's Tools section: ticked `FolderFile`s and uploaded `File`s
become `MergePick`s (order is the merge order) -> `readPick` reads one file at a time -> the bytes are
transferred to `merge.worker.ts` -> `PdfMerger` copies pages into one `PDFDocument` -> the result is
written to `<bound>/merge/` through the folder handle (or uploaded into a drive `merge` child) and the
same bytes are kept for Download. With no bound folder the bytes stay in the panel's memory only. A
preview writes a temporary `lembaran/preview/<uuid>.pdf` and iframes `/pdf/` at it; closing removes it.

**Compress** selects one file (bound folder or upload), reads its bytes once, and opens the same
`CompressDialog` the reader uses. The reader's wrapper gives it `compress(baked, options)`; the hub gives
it a `compress.worker.ts` client that receives the file once with `open` and only options per pass. The
Save writes into `<bound>/compress/` (or a OneDrive `compress` child); with no writable folder the result
row keeps the bytes and its Download button asks for a destination in a fresh gesture. The original file
is never touched.

## Measured facts (2026-11-24)

| | raw | gzip |
| --- | --- | --- |
| `pdfjs-dist` (main + worker) | 1.71 MB | 0.50 MB |
| Hub first load, before the merge card (2026-12-11) | 402.3 kB | 120.4 kB |
| Hub first load, with Merge + Compress cards (2026-12-12) | 410.2 kB | **122.4 kB** |
| Hub CSS after both tool popups (2026-12-12) | 44.0 kB | 7.37 kB |
| Merge worker: `pdf-lib` + glue (2026-12-12) | 423.9 kB | **176.4 kB** |
| Compress worker: `pdf-lib` + PdfKit (2026-12-12) | 425.1 kB | **176.8 kB** |
| Merge panel / history / preview lazy chunks (2026-12-12) | 11.2 / 3.7 / 1.8 kB | 3.2 / 1.4 / 0.9 kB |
| Compress dialog / picker / mobile picker (2026-12-12) | 11.3 / 7.5 / 6.7 kB | 4.2 / 2.2 / 2.0 kB |
| Compress dialog CSS chunk (2026-12-12) | 3.3 kB | 0.95 kB |
| `@betteroffice/xlsx` (engine) | 7.58 MB WASM | 2.91 MB |
| `@betteroffice/pptx` (engine) | 6.15 MB WASM | 2.34 MB |
| `@betteroffice/docx` read-only subset (not installed yet) | 10.65 MB | 4.03 MB |
| `@betteroffice/docx` edit module - **never fetched by a reader** | 23.85 MB | 8.23 MB |
| `papaparse` | 20 KB | 7 KB |
| Word reader (in-repo engine + GUI, 2026-12-15) | 474.1 kB JS + 23.1 kB CSS | **148.5 kB JS + 4.5 kB CSS** |
| `@azure/msal-browser` lazy chunk (OneDrive only) | 316.97 kB | 81.44 kB |
| `@betteroffice/pptx` + the PowerPoint reader | 391.6 KB + 163.2 KB worker + 6.15 MB WASM | 117.4 KB + 43.7 KB + 2.34 MB |
| `@betteroffice/xlsx` + the Excel reader | 420.2 KB + 19.2 KB CSS + 7.58 MB WASM | 129.5 KB + 3.7 KB + 2.91 MB |
| Substitute fonts (16 faces, `public/fonts`) | 8.2 MB | 4.1 MB |
| — per family | Carlito 2.61 MB, DejaVu Sans 2.62 MB, Liberation Sans 1.57 MB, Liberation Serif 1.45 MB | 1.12 / 1.35 / 0.83 / 0.81 MB |

## Fonts

Calibri, Arial, Helvetica, Times New Roman, Times and Verdana are proprietary: they are never served,
downloaded or embedded. Lembaran ships **open faces as substitutes** and aliases them under the
document's own family names, so a document that asks for "Arial" gets Liberation Sans without knowing
it, and PDF text stays the size the file intends:

| Document family | Substitute | Licence | Metrics |
| --- | --- | --- | --- |
| Calibri | Carlito | OFL-1.1 | metric-compatible |
| Arial, Helvetica | Liberation Sans | OFL-1.1 | metric-compatible |
| Times New Roman, Times | Liberation Serif | OFL-1.1 | metric-compatible |
| Verdana | DejaVu Sans | Bitstream Vera | **approximate**, wider than Verdana |

Where it plugs in:

- `public/fonts/` holds the 16 TTFs, `manifest.json` (family, faces, weight, style, licence file,
  copyright, source, version), `README.txt` and `licenses/`. The hub's `publicDir` is the repository's
  `public/`, so `dist/` gets `fonts/` and `_headers` at the site root; `scripts/build-all.mjs` copies
  `public/fonts` again and fails if a face or `dist/fonts` is missing.
- `Lembaran.UI/src/theme/fonts.css` declares 24 `@font-face` rules that name the **document** family
  (`font-family: Calibri`) and point at `/fonts/*.ttf`. A `local("Calibri")` source comes first: a
  machine that owns the real font uses it, and only then the substitute downloads. This is what lets
  the Word reader's DOM line spans (`font-family: Calibri`) and its canvas measurer
  (`ctx.font = '11pt "Calibri"'`) resolve to the same face. The Docs Vite config carries a
  `fontsAtSiteRoot()` plugin because `base: '/docs/'` makes Vite rebase those shared CSS URLs to
  `/docs/fonts/*`, where nothing is served; `dist/fonts` lives at the site root.
- `Lembaran.UI/src/theme/standardFonts.ts` exposes `loadStandardFonts()`, which asks
  `document.fonts.load()` for the 24 specs. The Word reader awaits it before opening/paginating the
  engine session, because the engine's `createCanvasTextMeasurer()` breaks lines with the loaded faces:
  measuring before the substitute exists bakes the wrong page breaks in. The Excel grid repaints once
  when the faces are ready. It never rejects — a missing face must degrade to the browser fallback,
  not fail a document. It warms all six families because a `.docx` does not say which ones it will use
  until it is laid out; a face whose `local()` matches an installed original costs nothing, so the worst
  case (**4.1 MB gzip**) only happens on a machine that owns none of the four Microsoft families, and
  only once per browser cache.
- The PowerPoint engine paints in WASM and never sees CSS, so it needs bytes:
  `Lembaran.Pptx/src/feature/fonts/fonts.ts` fetches faces and `openDeck` registers them with
  `handle.registerFont(face)` under the document's family names. **Only the families the deck names
  are fetched** — `namedFamilies(handle.snapshot())` walks every slide's shapes and runs first. A deck
  that uses only Arial pulls 0.83 MB, not 4.1 MB. Registration happens after `openPresentation` and
  before the first `layoutSlide`, so the first paint already has the metrics.
- Fetch failures are skipped (`Promise.all` of byte fetches that resolve to `null`), and an unknown
  family is simply not registered: the engine draws those runs with its own face. Better a slightly
  wrong glyph than an empty slide.

## The palette, and where white is allowed

One palette, two modes: **pastel green** (default) and **dark**, both in
`Lembaran.UI/src/theme/tokens.css`. Green acts, clay points: `--lb-accent` (dark green) is the only
colour a filled button may use, `--lb-accent-2` (clay) marks attention — conflicts, warnings, the
"this is not remembered" flag — and is never a commit colour. `--lb-text`, `--lb-surface` and
`--lb-bg` are all green-tinted, so the chrome reads as one material.

`--lb-paper` is the **only white in the app** and it means one thing: the sheet a document is drawn on.
`surface.css`, the rail thumbnail and the Excel canvas point at it; nothing else may be `#fff`. The
retired warm `light` theme is folded into pastel by `normalisePreference`, so a browser that stored
`light` lands on pastel rather than on no theme at all.

Shared control classes live at the bottom of `tokens.css` (`lb-primary`, `lb-ghost`, `lb-marker`,
`lb-chip`, `lb-label`, `lb-field`) — a hub, a reader toolbar and a phone bar then look like the same app
without either of them importing the other.

## The hub

**New/Open live on the landing window (2026-12-16).** `openAnyDocument` picks any file every reader
knows and routes it by its magic bytes (`feature/launch`'s sniffer — the bytes decide, not the
name); `New document` hands the frame a `Handoff.blank`, which `frameUrl` renders as `/docs/?new=1`
(the docs entry starts a blank editable document from that flag). The hub still never imports a
reader — both are handoffs to an iframe.

**Scanned look (2026-12-16).** The third Tools card rasterises a PDF in its own lazy worker
(`feature/scan/`, chunk 872.7 KB raw: pdf.js + pdf-lib, fetched on first use), gives every page a
re-shot look (tilt, feeder warp, tonal wash, sensor grain, JPEG re-embed at the original page
size), and writes to `scanned/` in the bound folder or downloads. pdf.js inside a worker needs
`document` **and** `window` shims (`scan.worker.ts`) or it silently falls back to fake-worker mode
and leaks its internal messages onto the worker's own channel. The default setup is a flat,
undistorted scan; Randomize rolls a believable one; Generate re-seeds per-page tilt and warp.

**Uploaded signatures are conditioned (`feature/annotate/inkImage.ts`).** The paper behind the
ink is dropped automatically (border-mode flood fill, soft halo only where paper was removed —
closed letters keep their pockets), and three sliders tune the result: Blend becomes placement
opacity (`ImageItem.opacity`, applied in the edit layer and at bake), Color ramp is a gamma toward
dark ink, Edge feathers the alpha. The cleaned PNG is what is kept and placed.

**PDF editing (0.2 of the reader).** The PDF reader writes now, and the shape of that is: an edit record in
IndexedDB (`storage/edits.ts`, database `lembaran-pdf-edits`, tables `edits` + `blobs`) holds a **page plan**
(order, per-page rotation, blank pages) and the **items** placed on pages (text, image, ink, highlight). The
viewer draws `source pages + record` through a **display list** (`feature/edit/model.ts` → `displayPages`), so a
deleted page is absent, a rotated page renders with pdf.js's own `rotation` argument, and a blank page is a
`Surface` with no canvas. Saving (`feature/save/`) replays the record with **pdf-lib**: pages are copied in
order, a rotated page becomes a new page of the swapped size with the old one drawn into it (so `/Rotate` is
always 0 and normalised item boxes mean the same thing on every page), items are drawn in display coordinates,
then the bytes go **over the file the user opened** through the `FileSystemFileHandle` the recents table kept
(`recentByPath` + `ensureWritePermission`), falling back to `saveBytesAs` when there is no handle. Compression is
two opt-in passes: a lossless structural rewrite, and an image pass that re-encodes JPEG XObjects only —
**text is never rasterised**.

`Lembaran.App` is two layouts and one feature layer. `HubShell` (desktop) is a fixed bar — brand,
search, scale, theme — over three sections in a fixed order (Folder, Readers, Recent);
`HubMobileShell` is brand + theme over three tabs with one section visible. They share only
`presentations/props.ts` and `ReaderCard`; the folder panel is `layout/FolderLibrary.tsx` on desktop and
`mobile/MobileFolderList.tsx` on a phone.

**The desk shell is a window, not a page.** `.hub-shell` is `height: 100%; overflow: hidden`, the bar and the
foot are `flex: none`, and `.hub-main` takes the remainder and scrolls — so the scroll region begins exactly at
the bar's bottom edge and nothing ever slides underneath it (a sticky bar with a blurred backdrop let the
content show through). `.hub-main` is full width so its scrollbar ends at the window's edge; the 1080 px
reading column lives inside it in `.hub-main-inner`.

A reader is framed, not re-skinned: `layout/HubShell` hands the document to `ReaderFrame`, whose bar is a
**single 30 px line** — a `‹` back control and the document's file name. Everything else in that strip is the
reader's own toolbar, so the hub never repeats a title the reader already shows.

`Ctrl`/`⌘` + wheel is a **document** zoom where a reader owns the view and the **app's** zoom in the hub:
`Lembaran.UI/src/theme/appScale.ts` cancels the browser's own zoom (both `Ctrl`/`⌘` + wheel and multi-touch
pinch / `gesture*` events), then either dispatches `lembaran:zoom` to a registered reader (`onZoomRequest`) or
moves a stored app scale between 80% and 150%. In `Lembaran.Pdf`, `PdfViewport` handles two-finger pinch
directly (previewing with CSS transform and committing clamped scale + anchored scroll on release), keeps
`<= 3` pages around `anchor` mounted for immediate mobile scrolling, and `PageCanvas` schedules GPU tiles right
after `surface.render()` so desktop zoom paints immediately. A reader
re-lays the page at the new scale — the PDF canvas is re-rastered, so it stays sharp — while the app path
puts the scale on `#root` as `zoom` with the viewport divided out (`width: calc(100vw / s); height:
calc(100dvh / s)`), so the shell keeps filling the window instead of overflowing it. The app-scale preference
is shared the way the theme is (localStorage + storage events), a frame embedded in the hub does **not**
scale itself — its parent already does. The percentage always sits at the end of a **desk** bar as a button
that puts it back to 100%; the phone bar carries none, because a phone has no Ctrl + wheel and the value
could only ever read 100%. Browser DOM pinch-zoom is disabled (`touch-action: pan-x pan-y` on `html, body` in
`tokens.css` plus `maximum-scale=1, user-scalable=no` in each entry `index.html`) so Android pinch gestures
cannot blur the visual viewport; phone users zoom via the reader's own zoom buttons.

The desk bar is brand, then a **search field that takes the rest of the width** (`flex: 1`, no cap), then the
scale chip and the theme switch, so the bar has no dead gap between them.

**Bound folder** (`feature/folder/store.ts` over `Lembaran/src/folders/`): `showDirectoryPicker` →
`{ id: 'bound', name, handle, boundAt }` in Dexie → `listFolder` walks the tree once and offers only
files a built reader accepts, skipping dot-files, dot-folders and `~$` locks. The walk is bounded by
`FOLDER_DEPTH_LIMIT` (8) and `FOLDER_FILE_LIMIT` (300) and keeps handles rather than bytes, so a folder
that turns out to be a home directory cannot hang the tab.

The section is a **browser**, not a dump: `folderView(files, path)` (pure, in `entries.ts`) turns that one
listing into one level — subfolders first, then the files that live here — and the breadcrumb
(`pathSegments`) walks back up. Stepping into a folder never touches the disk again, and the way out is a
`..` row at the top of the list (an up arrow and the two dots), not a button beside the breadcrumb — the
same row a file manager draws. **A search term replaces the level with results from the whole tree**:
`searchFolder` returns matching folders (tap one to navigate to it) and matching files wherever they live,
each row carrying its folder in the meta line, so `q1` finds `reports/2024/q1.pdf` from the top of the
folder and `2024` offers the folder itself. The list is exactly **ten 44 px rows** (`max-height: 440px;
overflow-y: auto`) so the page never grows with the folder. On a desk, `Expand` opens the same browser in a
dialog at **90 vw × 90 vh** over `blur(10px)` on a darkened page (`layout/FolderOverlay.tsx`), with its own
search field, a **Folders / All files** switch, and the list taking the height instead of stopping at ten
rows; Escape, the Close button and the backdrop all dismiss it. **A phone has no expand**: the folder is
already its own tab with the whole screen, so the phone panel is the browser alone (`mobile/`) and the
overlay files are gone.

The header's actions are **icons** (`component/icons.tsx`, 18 px glyphs in 34 px buttons on a desk, 16 px in
36 px buttons on a phone — the phone comes down a size so the header fits) with `title` and `aria-label`:
expand (arrows out of a frame, desk only), change folder (folder with a circular arrow), unbind (broken
chain) — no labels to read. The count chip says just `6 files`; `CountChip` is a toggle, not a
hover-only target — a desk opens the tile board on hover (`@media (hover: hover)`), a finger opens it with a tap
and closes it by tapping anywhere else or pressing Escape, because a touch screen has no hover to leave and the
old `:focus` rule left the helper stuck over the list. The line under the list reads `1 folder · 5 files` and
drops the word "here" — and when a folder holds no documents it simply says `0 files`. The `..` row carries an
up arrow and no chevron: a forward arrow on a step out was the wrong direction.

**The folder area owns its history.** `useFolderPath` (`feature/folder/history.ts`) pushes one
`history.pushState` entry per folder step, carrying `{ lbFolder: path }`, and a `popstate` listener applies it
back. So the mouse's back/forward buttons (and Alt+Left/Right) walk the folder tree instead of leaving the hub,
`mousedown` on buttons 3 and 4 is `preventDefault`ed so they cannot act as page controls, and the hook lives
only inside the folder panel — a reader keeps ordinary browser history because the panel is unmounted then.

On a phone the shell itself never scrolls: `.hub-shell` is `overflow: hidden`, `.hub-main` is the flex
remainder, the active section owns `height: 100%` and the folder pane hands its height to the list, so there is
exactly **one** scrollbar — the folder list's — filling the screen instead of stacking a page scrollbar next to
an inner one. Every hub scroller (`.hub-shell`, `.hub-browse`, `.hub-browse-phone`, `.hub-main > section`) is
`scrollbar-width: thin` with an 8 px transparent-track thumb, so the scrollbar reads as a hint, not a widget.
**The scroller owns the right padding, not the shell**: `.hub-main` keeps only a left inset, so a section (or
the folder list inside the pane, which drops the pane's right padding for the same reason) reaches the window's
end and its bar is drawn there instead of floating inside the margin — with 14 px of padding as the gap between
a card and its bar, plus 14 px under the last card, and `scrollbar-gutter: stable` so the cards do not jump when
the bar appears. Measured at 390 × 560: scroller right edge `390`, bar `10 px`, card right edge `366`, gap under
the last card `14`, on both the Readers and the Folder tab. A folder row carries its own padding —
`10px 14px` on a 52 px row, with the 15 px folder icon and a 10 px gap to the name — so the button's edge and
the card's edge are the same box instead of text sitting on the line. In the folder pane only the **list**
reaches the window's end (`margin-right: -14px` cancels the pane inset and the list puts the gap back as its
own padding), so the head keeps its 14 px inset and the action icons stop short of the border — measured head
right `376`, last icon `376`, list right `390`, row chevron inset `14`.
The phone keeps the **search box** the desk has (it filters readers and the bound folder) on the **same top row**
as the wordmark, the version chip and the theme toggle — the chip drops to 9 px there so the row still fits at
390 px, and the toggle is pushed to the end by `.hub-bar-actions`. The version string is not typed twice: Vite
defines `__APP_VERSION__` from `Lembaran.App/package.json` in both `vite.config.ts` and `vite.dev.config.ts`.

A reload keeps the handle but not the permission, so the first look uses `folderPermission` (no prompt) and
Reconnect uses `ensureFolderPermission` (prompt, inside the click). `Change folder` re-puts the same `bound`
record (no unbind first), `Unbind` swaps itself for an inline `Forget / Cancel` pair, and a **recent** can be
dropped with the × at the end of its row — no confirmation, because the file on disk is untouched and the
shortcut is the only thing that goes.

There is deliberately **no Refresh button**: on Chromium a re-walk reads the same directory the tab already
listed, so it can only produce what is already on screen; on Firefox the `webkitdirectory` fallback imported
every file at pick time and cannot see the disk again at all. The listing is re-read when the folder is
bound, when permission is granted again, and on reload — three moments that actually change something.

## Install and offline

- The install identity lives in `public/manifest.webmanifest` (`id`, `start_url` and `scope` all `/`): the hub
  at `/` is the app, and every reader at `/<slug>/` is inside its scope. Icons come from
  `scripts/make-icons.mjs` — accent `#2c6a43`, a paper sheet with a folded corner — written as PNG through
  `zlib`, plus an SVG for the tab.
- The worker is generated **last** in `scripts/build-all.mjs`, by `workbox-build`, over the finished `dist/`.
  It precaches the **shell only** — hub `index.html`, each reader's `index.html`, the manifest and the icons
  (12 files, 13.4 kB) — because installing must not download the readers' engines. JS/CSS (`lembaran-code`),
  pdf.js assets (`lembaran-engine`), WASM and fonts (`lembaran-heavy`) are `CacheFirst` on first use, 30 days,
  bounded. So: the hub reloads offline always; a reader reloads offline **after it has been opened once**.
- `ignoreURLParametersMatching: [/.*/]` makes `/pdf/?path=…&name=…` resolve to the precached `/pdf/index.html`.
  Without it the query string would miss the precache and an offline navigation to an opened document would 404.
- Updates are `skipWaiting` + `clientsClaim`, so the new worker takes over without a dialog; the page keeps
  its old code until the user acts. `feature/install/store.ts` listens for `controllerchange` and only raises
  the bar when a controller existed **before** this load — otherwise a first install would announce an update.
- `beforeinstallprompt` is captured once and replayed by our own **Install** button; it can only be used once.
  iOS has no such event, so the bar shows *Share → Add to Home Screen* instead; `installHint()` is the only
  place a platform is named.
- `public/_headers` carries `manifest-src 'self'`, `worker-src 'self'`, `Cache-Control: no-cache` for `sw.js`
  and `application/manifest+json` for the manifest. A host that drops `_headers` still serves the app, but a
  cached `sw.js` is a cached app — keep the no-cache rule.
- **PDF edit blobs & menus**: `Lembaran.Pdf/src/storage/edits.ts` stores `editDb.blobs` as `ArrayBuffer` bytes
  (reconstructing `Blob` on read) and mirrors saved signature/stamp presets to `caches.open('lembaran-presets-v1')`
  so they survive reloads; `Menu.tsx`, `ThumbnailRail.tsx`, and `PdfToolbar.tsx` portal `.pdf-menu-list`,
  `.pdf-rail-menu`, and `.pdf-palette` to `document.body` with `popover="manual"` (Top Layer, no permanent
  `z-index`) so menus always sit above page layers and attachments. Items placed on added blank pages carry
  `blankId` (keyed separately from source-page numbers in `feature/edit/store.ts` and `feature/save/bake.ts`)
  and render inside `PdfViewport`'s blank `PageSlot`. Viewer-level `viewRotation` (`0 | 90 | 180 | 270`) in
  `App.tsx`/`PdfViewport.tsx` rotates the whole document view without mutating `PagePlan`, and `PdfMobileShell`
  exposes all editing, save, rotate, and page-drawer controls in its own `mobile/` shell and `pdf-phone.css`.
  Plugin packages (`Lembaran.Plugins/PdfReader`, `DocxWriter`) include `"types": ["vite/client"]` in their
  `tsconfig.json` for CSS imports and `import.meta.env`.
- **Share target (`POST /share`)**: `public/manifest.webmanifest` declares `share_target` for `.pdf`, `.docx`,
  `.pptx`, `.xlsx`/`.xlsm`, and `.csv`/`.tsv`; `public/share-sw.js` (imported by `sw.js` via `importScripts`)
  sniffs the shared file's **bytes** (`%PDF-`, ZIP part names `word/`/`ppt/`/`xl/`) before its name, ingests it
  into OPFS (`lembaran/sources/<sha256>.bin`) and redirects `303` directly to `/<slug>/?path=...&name=...` —
  skipping the hub when the format is recognized, or falling back to `/` when no file or an unknown format
  arrives.
- **OS "open with Lembaran" (`file_handlers`)**: the manifest declares one handler at `/` for the same
  extensions, so Windows/Chrome file associations land in the hub. `src/feature/launch/` registers
  `launchQueue.setConsumer` **before the first render** in `main.tsx` (a launch that arrived during load is
  queued and replayed to the first consumer), sniffs the bytes (`sniff.ts`, same magic rules as the share
  worker, mirrored by hand because the SW cannot import app code), keeps the handed `FileSystemFileHandle`
  with the recents entry so saving writes back to the same file, and `location.replace`s the reader's URL.
  Unknown files stay on the hub. Sniffing matters because the OS hands over whatever the user associated:
  a `.docx` renamed to `.pdf` still opens the Word reader.

## Deploy

GitHub Actions builds, Cloudflare Pages only hosts — no build minutes spent on the host side.

- `.github/workflows/build.yml`, Node pinned by `.nvmrc` (22). One job runs `npm run gates`
  (typecheck, tests, licenses, large-files, `readers:check`, build) and uploads the verified `dist/` as
  an artifact; the deploy job downloads that same artifact, so Cloudflare receives exactly what the
  gates passed.
- A second job deploys with `cloudflare/wrangler-action@v3`:
  `pages deploy dist --project-name=${{ vars.CLOUDFLARE_PAGES_PROJECT || 'lembaran' }} --branch=main`.
  It runs on pushes to `main` and on `workflow_dispatch`, never on a pull request (PRs build only).
- Required on the repository: secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, and optionally
  the variable `CLOUDFLARE_PAGES_PROJECT`. The Pages project must already exist as a **direct upload**
  project — the workflow uploads files, it does not create the project.
- `dist/_headers` (written by the build from `public/_headers`) carries COOP/COEP/CSP. Those headers are
  load-bearing: `SharedArrayBuffer` and the WASM workers need cross-origin isolation, and `font-src 'self'`
  is what keeps a substitute font from ever leaving the origin. A host that drops `_headers` breaks both.

### OneDrive on a hosted copy

`VITE_MS_CLIENT_ID` and `VITE_MS_TENANT` are **build-time only**: Vite inlines them as string literals into
`dist/assets/*.js`, so a static host needs no server, no runtime configuration and no environment file. Verified
2026-11-25 by building with a marker value and finding `clientId:\`deadbeef-…\`` in the hub's chunk *and* the PDF
reader's. The value is public by design — a single-page app has no secret, and the id is visible in the sign-in URL
anyway. `.env.local` is gitignored (`*.local`); CI supplies the same value:

```yaml
      - run: npm run gates
        env:
          VITE_MS_CLIENT_ID: ${{ vars.VITE_MS_CLIENT_ID }}
          VITE_MS_TENANT: ${{ vars.VITE_MS_TENANT || 'common' }}
```

- The Entra registration must list the **deployed origin** as a Single-page application redirect URI —
  `https://<project>.pages.dev/` — beside `http://localhost:5173/` for development. Any other origin is refused
  before the app is even reached.
- With no id in the build, the folder card offers *Set up OneDrive* and each visitor can enter their own; with one
  inlined, nobody sees that step and everybody signs in to the same registration with their own account.
- The sign-in is a popup to `login.microsoftonline.com`; `connect-src` already allows it, and COOP/COEP do not
  block a normal popup (`frame-src 'self'` only rules out the silent SSO iframe).


## Known bugs

- None open. Fit-to-width needed a retry loop because `clientWidth` is 0 on the first frame; 20 attempts
  at 50 ms covers a cold iframe.

## Annotations

A highlight is a rectangle normalised to the page box (`x`, `y`, `w`, `h` in 0–1), so it holds still at
any zoom or width. Four colours, a note, delete. Stored in IndexedDB database `lembaran-annotations`,
table `items`, keyed by `docKey` — the document's content hash, taken from the OPFS path, or a
name+size+byte-sample key when the reader was handed bytes. **The PDF is never modified**: annotations
live beside it, so a read-only reader can still take notes.

## Deliberate decisions that look wrong

- **pdf.js runs on the main thread.** Its *parser* runs in a worker already; the paint cannot. So a
  reader has one worker, not two, and the Comlink RPC layer is still a plan item rather than a fact.
- **The hub iframes in development too.** One server serves every HTML entry, so the shipped path is
  the tested path. There is no dev-only import of a reader.
- **`Lembaran.UI` is a separate project.** Theme and device hooks are reusable GUI, not platform; putting
  them in `Lembaran` would have made the framework depend on React.
- **Chrome is shared, documents are not.** `Lembaran.UI/src/components/` owns what every reader draws the
  same way — a rail card and its lazy thumbnail (`RailThumb` takes a painter), the paper frame
  (`Surface`), the top bar, the status line, the inspector — while each format still paints its own
  document and keeps its own controls. The rail is geometry and timing, not a slide strip: the reader
  supplies the pixels, so PowerPoint's engine never enters the GUI package.
- **The Excel engine runs on the main thread.** `openWorkbook` returns a synchronous handle and is the
  stable API; `openWorkbookSession` (worker) is marked experimental. A reader that must ship therefore
  uses the sync path, exactly as PowerPoint does: one WASM parse when the file opens, then a display
  list per painted frame. The scroll handler repaints on `requestAnimationFrame`, never per event.
- **The Excel writer is the engine's, not ours.** `WorkbookHandle.save()` serializes back to `.xlsx`,
  and an untouched save copies every part's compressed stream verbatim: `workbook.test.ts` asserts
  identical CRC-32 for every part of `samples/hello.xlsx` after open → save. Edits go through
  `editCell`/`editCells` (one undo step each), undo/redo through `undo()`/`redo()`, and dirty state is
  the engine's `version()` compared with the version at the last save. The only OOXML we compose by
  hand is the blank six-part seed (`feature/new/seed.ts`) that a New workbook starts from.
- **The app is GPL-3.0-only; the dependencies are not.** The project itself is strong copyleft
  (`docs/adr/0001-adopt-copyleft-license.md`), which Apache-2.0 and MIT components permit as a one-way
  move; each of them keeps its own license and notices. Because the shipped artifact is JavaScript and
  WASM, a public build owes its Corresponding Source: `NOTICE`, `THIRD-PARTY-NOTICES.md` and the
  generated `ownLicense` say so, and the generator prints `package.json.repository` once the repository
  is public. `npm run licenses:check` now also requires the project's own license text in `LICENSES/`,
  and `npm run build` copies `LICENSE`, `NOTICE` and `THIRD-PARTY-NOTICES.md` into `dist/` as `.txt`
  files — the built site is the object code, so the license travels with it, not only beside the source.
- **DOCX renders with the in-repo engine, not a third-party renderer.** `docx-preview` (Apache-2.0)
  shipped the read-only reader in 0.1.0 but could not edit, could not flow text by measured page height
  and pulled `jszip`. 0.1.4-alpha removes it: `DocxEngineSession.open()` → `paginate({ measurer })`
  produces integer-twip pages with the document's own styles (`styles.xml` chain resolved into
  `style.inherited`, never serialized), list markers, wrapped table cells, repeating headers and
  image placements. The GUI is one **continuous ProseMirror flow** (MIT) over those pages painted as
  plain DOM sheets — no per-page canvases, no locked line boxes: the words are the document, the
  caret is native, and page gaps are widgets the engine's own break positions place. ProseMirror was
  picked over CKEditor 5 (GPL), ONLYOFFICE (AGPL) and SuperDoc (unresolved licensing) precisely so
  no editor GUI could contaminate ours; only its model/view/history/table primitives are used. The
  DOCX engine runs on the main thread beside the editing flow for now (parser is Worker-safe; the
  measurer needs font bytes in the worker, and the Comlink RPC seam is still a plan item) — recorded
  like Excel and PowerPoint.
- **The DOCX save patches an existing package instead of rebuilding it.** `serializeDocx` writes
  `word/document.xml`, merged `document.xml.rels`, merged `[Content_Types].xml` and only new
  header/footer/media parts; an opened file keeps its own `styles.xml`, `numbering.xml`, `settings.xml`
  and untouched parts byte-for-byte (the fixture test asserts identical CRC-32 for styles, numbering
  and `docProps/core.xml`). Header/footer references are re-registered as fresh non-colliding parts
  each save (valid, but repeated saves add parts — a known cleanup).
- **URLs are short (`/pdf/`) while folders keep the full name (`Lembaran.Pdf/`).** The folder is the
  identity; the URL is the address.
- **No native shell, ever.** Web only, by instruction.
- **CSV has its own grid, not a table library.** A data grid costs 200 KB+ and still needs a custom cell
  renderer for this; the virtualized window is 40 lines of arithmetic, tested in
  `feature/grid/viewport.test.ts`.
- **A grid cell can be resized, and the shape is remembered per file.** `feature/grid/sizes.ts` holds one
  `GridSizes` — a sparse `columns` map of dragged widths plus a single `rowHeight`, since a sheet is read as a
  table, not as a pile of boxes — clamped to 64–520 px and 20–96 px. The header's right edge and the gutter's
  bottom edge are 9 px `.csv-grip` spans (18 px wide / 14 px tall on a phone) that start a pointer drag on the
  window, so the pointer may leave the grip; a double-click on one resets it. Widths feed `columnOffsets`, a
  prefix sum, and the visible slice is a **binary search over those offsets** (`visibleSlice`), so an uneven
  sheet virtualizes as cheaply as a uniform one. The store is `localStorage['lembaran.csv.sizes']` keyed by the
  document's name, written 300 ms after the last change rather than once per pointer move.

## Traps

- **`beforeinstallprompt` does not fire in an automation-controlled browser.** Chrome's prompt is suppressed
  when the session is driven by DevTools, so a headless check sees no Install button and still reports
  `Page.getInstallabilityErrors` empty. Prove the button by dispatching the event by hand, not by waiting.
- **The player that decides offline is `sw.js`, so a stale worker looks like a stale app.** In development
  there is no worker at all; in production, `Cache-Control: no-cache` on `/sw.js` plus `cleanupOutdatedCaches`
  is what keeps a deploy from being held back by yesterday's precache.
- **A hook after an early return is a crash, not a warning.** Wiring the PDF save handler placed a `useCallback`
  below `if (!current) return …`; React then rendered one more hook than the previous render and the whole reader
  unmounted ("Rendered more hooks than during the previous render"). Every hook — including callbacks that only
  the loaded state uses — belongs above the first conditional return.
- **`Omit<Union, 'id'>` is not a union of omits.** `Omit` keeps only the keys every member shares, so
  `Omit<EditItem, 'id'>` lost `points`, `blobId` and the box fields. The edit store exports `NewEditItem`, a
  distributive omit (`T extends { id: string } ? Omit<T, 'id'> : never`), which is what the tools and the bake
  signature take.
- **pdf-lib cannot embed a page with no contents.** `embedPage` throws "Can't embed page with missing Contents";
  the bake checks `page.node.Contents()` and writes an empty page of the right size instead.
- **Merge output lives in a real `merge/` folder, so the Folder section sees it too.** That is deliberate:
  the files are ordinary PDFs and can be opened or deleted there. The merge checklist excludes paths
  under `merge/`; forgetting that would offer the tool its own output.
- **`pdf-lib` belongs to `merge.worker.ts` only.** The panel must import `client.ts` and never
  `merge.ts`; an accidental import would put a 400 kB writer in the hub's first load.
- **Binding a folder is still read-only.** The merge asks for `readwrite` inside the Merge click, so
  the first write is a second permission prompt; a denial produces a downloadable result, not a failure.
- **A preview is a temporary OPFS copy, not a recent.** `putPreview` writes a fresh
  `lembaran/preview/<uuid>.pdf`; `removeSource` on close is safe because that path is not
  content-addressed and never shares a real source. `clearPreviews()` sweeps a crashed tab's leftovers.
- **A merge with no bound folder is memory-only.** Closing the panel is the delete button; no OPFS
  copy and no History row should survive it.
- **History Delete removes the actual file.** It is inline-confirmed and refreshes the folder listing
  afterwards; there is no undo, so the confirmation wording says what disappears.
- **The Compress dialog is one component, not two.** `@lembaran/pdfkit/ui`'s `CompressDialog` and
  `compress.css` are rendered by the reader and the hub; do not fork a hub copy. The reader wrapper
  supplies `compress(baked, options)`; the hub supplies a worker runner. The `compress.css` rules are
  currently duplicated in `Lembaran.Pdf/src/presentations/pdf.css` for the reader's other dialogs — keep
  the copies identical.
- **The hub's UI chunk must not import the compression engine.** `CompressDialog` imports only
  `settings.ts` (presets, ladder, types); `compressWith` is required. Importing `compress` into the
  shared UI would put `pdf-lib` in the hub's main-thread chunk and break the worker boundary.
- **The compression worker has no `document`.** `images.ts` uses `OffscreenCanvas` when available and
  falls back to a DOM canvas only on the main thread; where neither exists, images are counted as
  skipped and the structure pass still runs.
- **The even-pages pad takes the last page's paper.** `PdfMerger.finish({ evenPages })` appends one
  blank page only when the total is odd; it does not pad each source PDF. The tickbox persists in
  `localStorage['lembaran.merge.even']`.
- **A compressed copy with no writable folder is downloaded from the result row, not inside the save
  handler.** The compression is async; a save picker opened after it can lose the click's transient
  activation, so the result keeps the bytes and the Download button asks in a fresh gesture.
- **`compress/` is a normal folder like `merge/`.** It appears in the Folder section, and the Compress
  picker excludes it so a result is not offered as its own input.
- **The hub's 120 kB first-load target was already 0.4 kB over before the Tools work.** The two cards
  and their section add 2.0 kB gzip; the heavy pieces are lazy chunks and the workers. The panels are
  popups mounted at the shell root, not inline markup: folding them back into
  `HubShell`/`HubMobileShell` would push the page down again and defeat the lazy chunks.

- `tsconfig.json` extends `../tsconfig.base.json` - one level, not two, since the projects moved out of
  `packages/` and `apps/`. If that path breaks, `tsc` stops reading `noEmit` and **emits `.js` files into
  `src/`**, which then shadow `.tsx` in Vite and break the build with a JSX error. If a build complains
  about JSX in a `.js` file, delete the emitted files first.
- `index.html` must load `./src/main.tsx`, not `/src/main.tsx`: the dev server serves each project from
  its own subdirectory.
- pdf.js needs `standardFontDataUrl` and `cMapUrl` on the same origin. Dev reads
  `/node_modules/pdfjs-dist`, production copies them to `/pdf/pdfjs` at build time. A CDN default would
  break the local-only promise.
- **Vite's module cache can serve a stale file after an in-place edit.** Symptom seen today: the disk had
  the fix, the server served the old module, and a runtime recursion survived two reloads. Restarting
  `npm run dev` cleared it. If a change appears not to apply at all, fetch the module URL and grep it
  before doubting the change.
- **A relative `outDir` is resolved against the workspace folder, not the repo.** When the projects moved
  out of `apps/` and `formats/`, `'../../dist'` started pointing at `E:\Programming\dist` — outside the
  repository — while the real `dist/` stayed stale from the previous build, so the build looked fine and
  served old files. Both Vite configs now use absolute paths, and `scripts/build-all.mjs` fails loudly when
  the expected `dist/index.html` or `dist/<slug>/index.html` is missing.
- A callback that both *requests* a fit and *receives* the computed scale must be two props. Wiring
  `onFitScale` to the fit action recurses: `fitWidth → onFitScale → fitWidth`. Types will not catch it.
- The global `button` rule sets a 44 px tap target. An absolutely positioned element that is a `button` —
  an annotation rectangle — inherits it and is inflated. Set `min-width: 0` on anything positioned.
- **Never read `event.currentTarget` inside a `setState` updater.** React runs the updater after the
  handler returns and has already reset `currentTarget` to `null`, so the first scroll of the CSV grid
  threw and unmounted it. Read the fields into locals first.
- `Papa.parse` picks its **worker** overload (which returns `void`) whenever the config carries a field
  the sync overload's type forbids — `newline: ''` did exactly that. Passing `worker: false` and
  `download: false` selects the synchronous string overload, and the result types again.
- `:nth-child` follows **DOM order**, so striping a virtualized list moves as you scroll. Derive the
  stripe class from the row index instead.
- `text-overflow: ellipsis` needs a block container; on a `display: flex` cell it silently does nothing.
- **Find marks are ProseMirror decorations, never DOM mutation.** `feature/editor/find.ts` matches
  against the PM document (spanning runs and soft line breaks inside a paragraph) and paints
  `word-hit` decorations; touching the contenteditable's text nodes behind PM's back breaks the next
  reconciliation.
- **A same-key ProseMirror widget never re-runs its builder.** The page-gap widgets carry stable keys
  so PM reuses their DOM elements across transactions — which means a height-only recalibration
  through `withGapSpecs` changes the decoration but never the element. `WordEditor.calibrate` writes
  the new height straight into the live `.word-page-gap` element and keeps the state in sync for the
  next rebuild. (There is no `spec.update` for widgets — that hook exists for inline marks and node
  views only.)
- **A mark's `toDOM` style must be a string.** ProseMirror hands attribute values straight to
  `dom.style.cssText`; a style *object* becomes `cssText = "[object Object]"`, which the browser
  silently discards — the mark lands on the model but nothing renders, and it looks like every
  formatting tool is broken at once. `runSpanStyleText` serializes before it reaches the spec.
- **`selection.$from.marks()` reports the run BEFORE a boundary.** Selecting a bold word that is not
  the first run of its paragraph puts `$from` exactly between two runs; PM's resolved-pos marks
  then belong to the *preceding* (plain) run, and every toggle computes the wrong "active" state —
  bold becomes one-way. `runMarksAtSelection` (commands.ts) reads the first text node inside the
  selection instead.
- **A break between table rows needs a real `<tr>`.** A bare div inside `<tbody>` is wrapped in an
  anonymous cell only as wide as one column, and an oversized `colspan` invents phantom columns; the
  gap widget builds `tr > td[colspan=grid]` from the table's own `colWidths`, and the page-boundary
  borders go on the real rows around it (`tr:has(+ .word-page-gap-row)`), so a vertical merge stays
  open through the break the way Word draws it.
- **`coordsAtPos` cannot resolve a position between table rows.** The first gap-calibration pass
  aligned page gaps through PM coordinates and silently never corrected the mid-table splits (the
  call throws or returns box coordinates that already satisfy the target). The calibrator measures
  the DOM instead: the `<tr>` after a row gap, the first line (border-box top + computed margin-top)
  of a paragraph after a block gap, and the widget's own bottom for a mid-paragraph split. The engine
  suppresses space-before at the top of a page, so the *line*, not the paragraph box, is the target.
- **The flow host and the document root never swallow pointer events.** `.word-flow-host` and
  `.word-flow-doc` are `pointer-events: none` and only their contents are `auto`, so a double-click
  on a header/footer zone passes through the flow's own padding and lands on the zone behind it.
- **The header/footer editor commits the textarea's live value.** A blur that fires before React
  re-renders still sees the previous state value; `WordEditor` passes `event.currentTarget.value` to
  `commitHf` so Enter/blur commits what was typed. Headless Edge does not dispatch `blur`/
  `focusout` for `element.blur()` when the page lacks focus, so smoke tests commit via Enter.
- **A new DOCX table takes the width of the section at its insertion point.** `createTableGrid` used
  the final section's content width, so inserting a table on page 1 of a document with a Letter
  landscape appendix made the columns overflow A4; `contentWidthTwipsAt(index)` fixes both new tables
  and column add/delete (`tableContentWidth`).
- **The trailing `<w:sectPr>` is located from the end of `<w:body>`.** A lazy regex from the first
  `<w:sectPr` bridged a mid-body section-break paragraph to the final closing tag and parsed the
  first section's paper size as the last section's. `parse.ts` searches backwards from the last
  `</w:sectPr>` that ends the body.
- **A table crossing a page gap is one DOM table.** The gap widget sits inside `<tbody>` between
  `<tr>`s; CSS anonymous-table boxes render it as a full-width row break, which keeps ProseMirror
  table editing (caret, row commands) working across pages instead of splitting the table into two
  pieces that would each need their own state.
- **Reader CSS font URLs need `/fonts/*`, not `/<slug>/fonts/*`.** With `base: '/docs/'` Vite rewrote
  the shared `@font-face` URLs in the built CSS; the Docs config's `fontsAtSiteRoot()` plugin restores
  the site-root path. The other readers' configs do not have it yet (only visible on machines without
  local Calibri/Arial, where the substitute fetch would 404 and fall back to the system face).
- Reader zoom uses CSS `zoom` on the paper element, not `transform: scale`. `zoom` participates in layout,
  so the scroll height stays correct and `getBoundingClientRect` distances stay comparable between pages;
  `transform` would need the container height patched by hand.
- **A package's `exports` map hides its own WASM from a bare import.** `@betteroffice/pptx` publishes only
  `.`, `./worker` and `./collaboration`, so `@betteroffice/pptx/dist/generated/…wasm` does not resolve;
  importing it by relative path (`../../../node_modules/@betteroffice/pptx/dist/generated/…wasm?url`)
  works, and Vite then serves it in dev and emits a hashed asset in the build. The alternative — a copied
  `public/` blob — drifts from the installed version.
- The slide canvas is sized by the engine (`sizeCanvasForSlide(canvas, list, dpr, scale)`), which sets both
  the backing store and the CSS box. Setting `canvas.width` by hand instead makes every slide blurry at
  `devicePixelRatio > 1`.
- **`RailThumb` paints once per painter identity.** Pass a `useCallback` — an inline `paint` arrow is a new
  function on every render, so the card repaints forever (and a pdf.js render restarts mid-paint). The
  canvas is measured before painting; a painter that hard-codes `RAIL_THUMB_WIDTH` instead of using the
  width it is handed draws a thumbnail wider than its card.
- **A phone layout never shares a file with a desktop layout.** `PhoneShell` lives in
  `Lembaran.UI/src/shell/mobile/`, imports its own `phone.css`, and shares only the neutral
  `Stage`/`Root`/`Body` classes with `shell/desktop/ReaderShell`. Copy markup instead of adding a
  `mobile` prop or a phone `@media` block to a desktop component; `App.tsx` is the only chooser.
- **A framed reader does not print its own name.** The hub's strip already says `‹ file name` one line
  above the frame, so `PhoneShell` asks `isFramed()` (`shell/frame.ts`, `window.top !== window.self`) and
  drops the title when it is inside the hub; standing alone it still shows it. The header row then carries
  `actions` — icon buttons, `lb-phone-icon`, 44 px — at its left, and always ends with the **theme switch**
  plus an optional `end` control after it (PDF draws its own header and follows the same order by hand): on a
  phone the hub's bar is not on screen while a document is open, so the reader has to offer the theme.
- **The sheet canvas is sticky, not absolutely positioned.** The scroller carries a spacer the size of
  the sheet's extent and the canvas is `position: sticky; top: 0; left: 0`; scrolling only changes the
  offsets handed to `displayList`. Moving the canvas with a `translate(scrollTop)` fights the native
  scrollbar and flickers at the edges.
- **Zoom divides the viewport, it does not resize the canvas.** Build the display list at
  `clientWidth / zoom`, paint with `dpr × zoom`, and map a click back through `/ zoom`. Scaling the
  canvas box instead makes the scroll extent and the hit-testing disagree.
- **`@betteroffice/xlsx` hides its WASM behind its `exports` map.** Import
  `node_modules/@betteroffice/xlsx/dist/generated/xlsx_wasm_bg.wasm?url` and pass it to `initWasm(url)`;
  the package's own `new URL(..., import.meta.url)` default is not an asset Vite has emitted.
- **A `@font-face` family name must be the document's, not the substitute's.** Declaring
  `font-family: 'Liberation Sans'` helps nothing: the docx HTML says `Calibri` and a canvas says
  `16px Arial`, and neither ever sees it. Every alias rule names the document family and points at the
  substitute file, with `local()` first so a machine that owns the real font wins.
- **The PowerPoint engine takes font bytes, not CSS.** The tempting code is "fetch all 16 faces and
  register them" — 4.1 MB gzip for a deck that only uses Arial. Ask `handle.snapshot()` for the families
  the deck names, fetch only those, and register them with `registerFont` **after** `openPresentation`
  and **before** the first `layoutSlide`, or the first paint is measured with the wrong face.
- **`dist/_headers` is part of the build, not of the host.** COOP/COEP enable `SharedArrayBuffer` for
  the threaded WASM, and `font-src 'self'` is the promise that no font request ever leaves the origin.
  A static host that ignores `_headers` (or a preview URL that strips them) degrades both silently.
- **Vite resolves `url('/…')` in CSS against that project's `publicDir`.** The fonts are site-root
  assets, so a reader build whose `publicDir` is its own (empty, absent) folder warns "didn't resolve at
  build time" for all 16 faces and leaves the URLs alone. Every reader config now points `publicDir` at
  the repository's `public/` with `build.copyPublicDir: false`; only the hub, which builds into the site
  root, copies it.
- **A directory handle survives a reload; its permission does not.** `queryPermission` returns `prompt`
  or `denied` for a restored handle, and `requestPermission` only works inside a user gesture — calling
  it on mount is silently refused. Ask the cheap question on mount, render a Reconnect button, and let
  that click ask the real one.
- **`FileSystemDirectoryHandle.values()` is missing from this TypeScript's `lib.dom`.** It exists in
  Chromium, so the type is declared in `Lembaran/src/folders/store.ts` beside the picker declaration.
  Without it the listing has to go through `keys()`, which is not the same walk.
- **A Dexie table needs a `version()` block.** Adding `folders` to the existing `lembaran` database is
  `this.version(2).stores({ recent: …, folders: 'id, boundAt' })`; forget it and `db.folders` throws at
  runtime while types stay happy.
- **`--lb-paper` is the only white.** A new surface that wants "card background" takes
  `var(--lb-surface)`; reaching for `#fff` in the chrome undoes the palette. Only the sheet a document is
  drawn on — `surface.css`, the rail thumbnail, the Excel canvas — may use paper.
- **`zoom` on `#root` needs the viewport divided out.** Setting `zoom: 1.1` alone makes a `100dvh` root
  taller than the window and every fixed overlay too big; `width: calc(100vw / s); height: calc(100dvh / s)`
  beside it keeps the app inside the window at any scale. And a document inside the hub must **not** apply
  the scale again (`ownsScale()` in `appScale.ts` compares `window.top`), or 110% becomes 121%.

## PDF AutoSave

Off by default, stored in `localStorage` (`lembaran.pdf.autosave`). On: 3 s after the last edit, `App.tsx` bakes and overwrites the file (`writePdf` `overwrite: true`); only for documents `canOverwrite` accepts. Not the same as the edit draft cache in `feature/edit/store.ts`, which only keeps unsaved edits in IndexedDB. Desktop switch: `ui/AutoSaveSwitch.tsx`; phone: row in the 'more' sheet of `PdfMobileShell`.
