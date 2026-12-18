# Changelog

What the app can do, by version, in plain terms. The code-level record is
[CHANGELOG-DEV.md](CHANGELOG-DEV.md).

# 0.1.4-alpha — in progress

- **Excel writes now, not just reads.** Open a workbook, click a cell and type a value or a formula; Enter commits and moves down, Tab moves right, Escape cancels, and cells that depend on the edited one recalculate. Undo and redo work, a pasted block from another spreadsheet lands as one change, and **Save** writes the workbook back to the file you opened (or asks where to put a copy). A new spreadsheet starts from an empty one-sheet workbook, and saving keeps every part of the file the edit did not touch byte-for-byte.
- **New belongs to the document it starts.** The landing page's Word and Excel cards now each carry their own **New** and **Open**; PowerPoint's New is shown but disabled until its writer is wired, and PDF and CSV stay open-only. The single "New document" button that always opened Word regardless of the card is gone.
- **Word, the way Word works: one continuous, editable document.** The Word reader is now a Word-like editor. The text you see is the text you edit — click anywhere and type, select across pages, arrow through the words; there are no locked line boxes and no separate edit mode. Pages are drawn behind the words as Word-shaped sheets, and the words flow onto the next sheet at the same break points Word computes. Every page keeps the document's own paper size, orientation and margins; running headers and footers resolve `PAGE`/`NUMPAGES`; bullets and numbering hang the way Word hangs them; and inline or anchored pictures sit where the document placed them — drag an anchored picture to move it, or use its handles to resize and rotate. Page-break chips ("Page N") and section-break markers are **hidden by default** and can be shown or hidden with the **`¶ Breaks`** toggle in the title bar; tables crossing a page break terminate cleanly at the page edge without drawing lines through the margin or gap.
- **A standard Word ribbon that never turns into a pile.** A clean title bar (New, Open, Save, Save copy, Undo, Redo), a one-row tab strip (Home, Insert, Layout, Header & Footer, plus Table and Picture when the caret is inside one) and labelled groups: styles (Normal, Title, Subtitle, Heading 1–3), font family and size, bold/italic/underline, colour and highlight, alignment, line spacing, space after, indent and lists; Insert brings page breaks, the table grid picker, pictures, and header/footer and page-number buttons. On a narrow window the ribbon scrolls sideways — it never stacks into a second storey. Every formatting control is a **two-way toggle** (bold can be unbolded, on text the file itself made bold), the caret returns to the words after every ribbon click, and Ctrl+Z/Ctrl+Y/Ctrl+B/Ctrl+I/Ctrl+U behave.
- **The ruler is real, the header is editable, the pages are navigable.** Drag the ruler's margin boundaries to change the page margins, drag the indent markers, click to add a tab stop, drag one to move it, double-click to remove it — everything snaps to Word's 1/8-inch grid, hold Alt to place freely. Double-click a page's header or footer area and type — `{PAGE}` and `{NUMPAGES}` become live fields. The navigation pane lists every page and every heading; the status bar shows the page you are on, steps to the next page or page break, counts the words, and zooms.
- **Tables and pictures, built like Word builds them.** Insert a table by sweeping the grid; add or delete rows and columns, merge and split cells, repeat a header row on every page the table spans, shade cells, or delete the table — all while the caret is inside it. A document's own table keeps its real column grid and never stretches past its page's margins. Insert a picture at the caret, or float it anchored to the page or paragraph with square/tight/through/top-and-bottom/behind wrapping, X/Y offsets, rotation and per-edge crop.
- **Saving keeps the file's own bones.** Save writes back into the file you opened by surgical OOXML patch: the document's own styles, numbering, settings and every untouched part (photos, document properties) stay byte-for-byte the same. Save copy and OneDrive conflict handling work as in the PDF reader, and an unsaved document asks before it is replaced.
- **Start from a blank page — from the landing window.** The hub itself now has **New** and **Open**: New starts a blank Word document, Open picks any file every reader knows and routes it by its actual bytes — so the writer and the reader both start from the launcher, not only from inside a format.
- **Opening files with Lembaran routes itself.** Set Lembaran as the default app for PDF, Word, PowerPoint, Excel or CSV files and opening one from the desktop lands in the matching reader: the app looks at the file's actual bytes, not just its name, so even a mislabelled file opens in the reader that can read it. Files shared to Lembaran from Android's share sheet get the same byte check before they route.
- **Scanned look (new tool).** Under Tools: flatten a PDF into pages that look photographed — tilt, paper warp, washed colour, sensor grain — with four sliders (Shape, Color, Scale, Rotation), a Color / Black & white switch, a live page-1 preview, **Randomize** for a fresh believable setup and **Reset** back to a flat, undistorted default. Every Generate re-shoots the scan; each page gets its own tilt. The result goes to the bound folder's `scanned/` or downloads; the original is untouched.
- **Uploaded signatures, cleaned automatically.** Upload a photo of a signature (or a stamp) and the paper behind the ink is removed automatically (adapting to uneven lighting and shadows) — no model, no network. A **Black & white ink** toggle, three sliders (**Blend**, **Color ramp**, **Cease**), and a **Reset** button back to the immutable initial auto-removed result tune the ink, and your slider choices are remembered on this device. The cleaned picture is what is kept and placed.
# 0.1.3-alpha — in progress

- **Faster large-PDF opening and scrolling.** `Lembaran.Pdf` now initializes its off-thread render worker in parallel with opening the document, measures page sizes lazily around the visible page instead of flooding all 500+ pages at once, uses cached binary-searched page offsets during scroll, and recovers cleanly if the browser loses its WebGPU device.
- **Shared Raw-WGSL True-DOD Graphics Engine (`@lembaran/graphics`).** Built a zero-dependency, data-oriented graphics engine powered by raw WGSL (WebGPU) with automatic WebGL2 and Canvas 2D fallbacks. Shapes, rounded rectangles, ellipses, gradients, borders, and cropped images pack into a single flat binary buffer for near-native speed, while text stays in DOM for crisp editing and selection.
- **Direct Binary OOXML Patching (`@lembaran/ooxml`).** Opening and saving `.docx` and `.pptx` files now indexes the ZIP archive without decompressing untouched photos or media; saving copies untouched binary media verbatim so large graphic-heavy documents mutate in milliseconds without bloat.
- **Headless Word-Compatible DOCX Engine & Pagination (`Lembaran.Docs`).** Full document model, reader, writer, binary mutator, and Word-aligned pagination engine (no UI yet) supporting fonts, headings and navigation outlines, colors and highlights, font sizes, line spacing (row distance), space before/after, full ISO/ANSI/custom paper sizes, margin presets (including mirrored book margins) and multi-column sections, ruler indents and tab stops, headers and footers with `PAGE`/`NUMPAGES`, keep-with-next headings, widow/orphan control, multi-page tables with repeating headers, multi-section breaks, and non-destructive image cropping.
- **Headless PowerPoint + Basic Excel Engine (`Lembaran.Pptx`).** Full presentation model, reader, writer, and binary mutator (no UI yet) supporting slides, design themes and backgrounds, shapes, explicit layers and groups, cropped images, formula-evaluating data tables (`SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNT`), and native charts backed by embedded `.xlsx` worksheets.

# 0.1.0-alpha — in progress

Five readers work: **PDF**, **CSV**, **Word**, **PowerPoint** and **Excel**.

- **Merge PDF.** A new **Tools** section sits between Readers and Recent, with a **Merge PDF** card that opens a popup over the page. Tick PDFs from a folder bound on this device or inside OneDrive, or upload them from the PC by dropping them or choosing a folder, then put them in the order you want and merge. A bound folder keeps the result in its own **`merge`** folder, and a small **History** button on the card lists those merged PDFs — Preview, Download, or Delete. With no folder bound, nothing is kept: the result has Preview, Download and Close, and closing it throws it away. The merge runs in the browser in its own worker, and Preview opens the reader in a window; reading a OneDrive-bound folder goes only to Microsoft, exactly as the Folder section already does.

- **Compress PDF as its own tool.** The **Tools** section now has a **Compress PDF** card. It opens the same Compress window the PDF reader uses — same layout, same options, same controls — so nothing has to be relearned. Pick one PDF from a bound folder or upload it, choose Low / Medium / High, a target size, or every dial by hand, and save the compressed copy into the folder's `compress/` folder (local or OneDrive) or download it. The original file is never changed. The reader's own Compress button is still there and works exactly as before.

- **Even page count for printing.** The Merge PDF window has a new **Even page count** tickbox. When it is on, an odd result gets one blank page at the end, on the same paper as the last page, so every printed sheet has two sides. The choice is remembered on this device.

- **Refreshed Lembaran app logo and install icons.** Rebuilt the hub header mark, browser favicon, iOS home-screen icon, and installable app icons from the updated Lembaran logo.

- **PDF AutoSave.** A Microsoft-style **AutoSave** switch (off by default) in the PDF toolbar, and an **AutoSave** on/off row in the phone's **...** menu. When on, edits are written over the file 3 seconds after you stop; if the drive's copy changed, it stops and asks. It needs a file that can be written over, otherwise the switch is greyed out. Your choice is remembered on this device.

- **Native Editable PowerPoint (`.pptx`) Writer & `Lembaran.Plugins/PptxWriter`.** Added a zero-dependency pure-OOXML `.pptx` document model and serializer inside `Lembaran.Pptx` (native editable shapes, rich text boxes, tables, vector bar charts, embedded images, and speaker notes — never flattened slide images) and exposed it as the framed `Lembaran.Plugins/PptxWriter` plugin (`/pptx-writer/`, contract v1).

- **Sharp in-app pinch zoom & smoother scrolling.** Two-finger pinch on phones now zooms the PDF reader's own canvas sharply (locking out browser-level zoom), zooming on desktop re-renders the canvas immediately without waiting for a scroll, and adjacent pages stay pre-rendered so mobile scrolling shows pages immediately.

- **Viewer-level Rotate & full mobile PDF editor.** A single **Rotate** button on both desktop and phone toolbars rotates the entire document view by 90° without modifying the saved PDF (per-page rotation stays in the thumbnail menu). On phones, a streamlined two-bar workspace now exposes drawing, text boxes, inline text editing, pictures, signatures/stamps, highlights, undo/redo, save, compress, search, zoom/fit, and a Pages drawer.

- **PDF editing polish.** Editing text in a page now opens an inline editor right on the words instead of a popup box, toolbar menus and the highlight palette open in the browser top layer above attachments, saved signatures and stamps are mirrored in the browser cache so they survive reloads, and added blank pages accept attachments, text, and ink and display at full height in the page rail.

- **Share files directly to Lembaran.** Once installed, Lembaran appears in Android's **Share** sheet for PDF, Word, PowerPoint, Excel, and CSV files and opens the matching reader directly instead of stopping at the launcher.

- **Sharp zoom on phones.** Pinch-to-zoom in the browser is disabled on mobile so pinching does not blur the page; use the zoom buttons in the reader bar to resize pages crisply.

- **Install it as an app.** Lembaran can be installed from the browser — the **Install** button in the
  hub's bar, or *Share* → *Add to Home Screen* on an iPhone or iPad, where the bar says which two taps
  to use. Installed, it opens in its own window with no address bar, from the home screen or the
  desktop. It also **works offline**: the hub and every reader you have opened at least once reload
  with no network, because the browser keeps a copy of the shell on this device. Documents are not
  downloaded again — they are the copies Lembaran already kept, and nothing is uploaded. When a new
  version is deployed, a bar offers **Reload** instead of replacing the page under your hands.

- **PDF** — continuous scrolling, selectable text, find in document, zoom, a page rail, full screen, and
  highlights with notes that stay on this device. It also **edits**: rotate a page, delete a page, insert a
  blank one; draw with a pen, place a text box or an image on the page; then **save over the file you opened**,
  optionally rewriting the structure (lossless) and recompressing its photos. Text is never turned into a
  picture. Pages can be dragged into a new order, right-clicked for rotate / insert / delete, and a blank page
  takes the same paper as the page it follows; undo and redo are on the bar and on `Ctrl+Z` / `Ctrl+Y`, and the
  fit button switches between fitting the width and fitting the height. A signature or a stamp can be drawn on a
  pad or uploaded, then placed like any picture. The page you are on and the way to another one sit **under the
  thumbnails**, in the rail's own footer, so the bar above the page stays a bar of tools. A page keeps its shape when it is turned or zoomed past the
  window instead of being squeezed, a blank page shows its own paper, drawn ink keeps the thickness it will have
  in the file, and one Undo takes back exactly one change. **Scanned drawings and mixed paper sizes work cleanly and stay responsive**:
  JBIG2 and JPEG2000 images inside PDFs now decode locally via self-hosted WASM codecs, all page and tile
  rasterization runs off the main thread in a dedicated render worker (transferring `ImageBitmap`s zero-copy into
  a WebGPU `texture_2d_array` compositor with WebGL2 fallback, prioritizing the visible page ahead of neighbors
  and thumbnails), **Fit** adapts to the page you are currently viewing, and each thumbnail card matches its own
  page's aspect ratio.
  **The folder can live in OneDrive.** Bind a folder on this device — or, in a browser without folder access such as
  Firefox, **upload** one, which is listed until you reload — or connect OneDrive and pick a folder inside it —
  personal, work, or a SharePoint library — then open what is in it and save straight back into the
  drive. If someone else saved that file in the meantime, Lembaran says so and lets you replace their copy or
  open theirs; it never overwrites one silently. Choosing the folder happens in a window of its own — pick a drive,
  step inside, **Use this folder**, or Cancel and nothing changes. **Connecting a drive needs nothing from you** —
  no Microsoft developer account, no registering an app: this copy carries its own, you sign in with your own
  Microsoft account (or use *Use my own app registration* if you keep one). While it connects, the folder section
  says what it is doing with a moving indicator, so a slow sign-in never looks like nothing happened. Only the drives you actually use are listed
  (your own OneDrive plus any document library you can reach), and the account line can **Add account** or
  **Remove** it — right-click it, or press Shift+F10 — one account and one folder at a time. A drive folder expands
  into the same large window a local folder does. The heading names where a folder comes from — **Local** or
  **OneDrive** — and each recent says where it came from too (`Local`, `OneDrive`, or **OPFS** for a file that lives
  only in this browser's storage); **Clear** on the Recent list forgets all of them *and* deletes the copies
  Lembaran stored, while the files themselves are never touched. Connecting a drive is the only time anything
  leaves this device, and then only to Microsoft. A drive needs an app registration that only you (or whoever hosts the app)
  can create — one registration serves everyone who uses the app, and each person signs in with their own
  account. The folder card walks you through the five steps, takes the id and, if the registration allows only
  one organisation, its tenant — once, kept on this device, with nothing to rebuild. A sign-in that never
  finishes can be cancelled instead of leaving the folder waiting. Once connected you **stay connected**: reloading,
  opening a new tab or restarting the browser asks for nothing, and the account is matched silently for a day;
  after that Microsoft requires one confirm, which normally needs no password and no typing — the page simply
  leaves for Microsoft and comes back.
  **Save asks and then replaces the file**: `Ctrl+S` too, and nothing else is asked — the edits are written in as
  they are. A save with nothing changed does nothing at all, and the window says so. Because a save writes the whole
  file (that is how the drive's API works), a file of a few megabytes offers **Compress first** when you are on a slow
  or metered connection. **Compress is its own button**, for when the file has to be smaller: pick **Low, Medium or High**, name
  the **size you want it to end at**, or set it all by hand — photos (quality and the largest edge they keep) and
  the structure that carries the text and the vector lines, each on its own. It shows what each attempt came to
  before anything is written, and says plainly when a size cannot be reached because the rest of the file is the
  document's own words.
  **Anything you place can be changed after it lands**: drag it to move it, drag a corner to resize it (a picture
  keeps its shape), double-click a text box to rewrite it, and Delete or the `×` takes it away.
  **Text already in the page can be replaced**: pick the run, write the new words, and a patch hides the old ones.
  **A signature is drawn once**: it is kept with your stamps and offered again in the next document.
  **A stamp is built, not typed in one field**: heading, name, position, organisation, date and any row you add —
  each one bold or not and each one small, medium or large, in the order you drag them into — inside a paper-stamp
  frame or a clean digital one, with four inks and capitals. A stamp is **pressed, not printed**: *Perfect* is a
  clean mark, *Natural press* leans a little off square and lays its ink twice, and *Worn rubber* also grains it,
  so no two impressions are quite the same. A preview that redraws as you type sits in a window of its own, so a
  long line shrinks the mark instead of stretching the room around it. It is kept with its settings, so you can
  reopen it next month and change the position without drawing it again, and it lands on the page at the size it
  was designed at. APPROVED, REVIEWED, DRAFT, PAID and VOID are one click; a scanned stamp can be uploaded too.
  An image, a signature or a stamp is placed where you click, and the status line says so until you click. A tool
  never traps you: the bar shows a **Done** button while one is armed, and `Enter`, `Esc` or `D` put the pen down.
  A highlight opens its note again and takes typing: the note is kept when you close it, and Delete takes the
  highlight away (on an empty note one Delete is enough). A blank page you inserted can be deleted like any
  other. Find in document jumps to each hit, marks it on the page, and starts fresh the next time you open it.
  A text box you place can sit on a white patch so it reads over a picture, and text that replaces the page's
  own words always gets one.
  The bar stays one row beside the pages: the page's own
  actions (rotate, insert a blank, delete) and the things you add (text, text edits, pictures, signatures) sit
  behind two labelled menus, the highlight colours open under their button, and the page switch — previous,
  the page number to jump to, next — sits under the thumbnails, next to the pages it moves through.
  On a phone the PDF still reads, searches and highlights; the editing tools are on the computer.
- **CSV** — delimiter detection with a manual override, a sticky header and row gutter, cell selection in
  the status bar, and **cells you can resize**: drag the line between two column headers to widen a column,
  drag the line under a row number to make every row taller (double-click either one to put it back). The
  shape you give a file is remembered the next time you open it; four hundred rows or four hundred thousand
  cost the same to display.
- **Word** — a `.docx` is laid out as pages, with headings, bold and italic runs, lists, tables, headers
  and footnotes. Zoom, page navigation, find, full screen and the phone shell are the same in every reader.
- **PowerPoint** — a `.pptx` is painted slide by slide by a Rust/WASM layout engine, with a thumbnail rail,
  arrow-key navigation, zoom and full screen.
- **Excel** — an `.xlsx` or `.xlsm` opens as a painted grid: the workbook's own sheet tabs at the bottom,
  every formula already calculated, frozen panes held in place, hidden sheets left out of the tabs.
  Click a cell to read its address and value, scroll a sheet of any size, find across all sheets, zoom,
  go full screen — and the phone gets its own sheet-stepping bar.

Every reader now draws its side rail, its paper, its top bar and its status line from one shared set of
components, so a page and a slide cannot drift apart. A properties window is prepared in the same frame
and is not opened anywhere yet. Fixed on the way: a page rail with more pages than fit used to stack its
thumbnails on top of each other instead of scrolling.

The shared layout hooks now ask one question each — is this a phone (mobile), a wide screen (desktop),
or is the reader in full screen — and every reader answers them the same way. A phone layout is its own
file with its own styles, so a phone screen and a desktop screen can no longer grow inside one component.
CSV gained the phone reader it was missing: the same grid, with the selected cell read out under it and
Open, separator and full screen within thumb reach.

Nothing is uploaded; a reader writes only the file you ask it to save, and the file is remembered so it opens again from the recent
list. Excel was the last reader marked "coming next"; it is built now.

Lembaran is free software under the GNU General Public License v3: anyone may study it, change it and
share it, and a changed version must stay free in the same way. The libraries it is built on keep their
own permissive licenses (MIT, Apache-2.0), and their notices ship with the app. The full license is in
`LICENSE`, and the source of any published build is its public repository.

Documents keep their proportions even when the font they name is Microsoft's. Calibri, Arial, Times New
Roman and Verdana cannot be given away with an app, so Lembaran brings open equivalents instead — Carlito
for Calibri, Liberation Sans for Arial, Liberation Serif for Times, DejaVu Sans for Verdana — and uses them
under the name the document asks for. Word pages break where they should, and slides keep their spacing.
Verdana is the one approximation: its stand-in is slightly wider. Every one of these fonts is free to
redistribute, and their licenses are in the app's license folder.

The site builds itself: every push is type-checked, tested, license-checked and built, and every build on
`main` is published to Cloudflare Pages. Nothing is compiled on the hosting side, so the file that runs is
exactly the file the checks passed.

The app is green now, and nothing in it is white except the paper a document is drawn on. A pastel green
ground, a darker green for the buttons that do something, and a clay tone for the things that want your
attention; the dark theme follows the same three colours. The hub became an app instead of a demo page: one
strip across the top with the name, a search box that filters readers and files, the folder button and the
theme switch, then three sections — Folder, Readers, Recent — on a phone three tabs instead. On a computer
that strip and the line at the foot stay put: only the part between them scrolls, so nothing ever slides
under the header, and a list on a phone keeps a gap from its own scrollbar instead of touching it.

**Binding a folder is the new one.** Pick a folder once and Lembaran keeps it: what is inside is browsed
like a folder — subfolders first, a breadcrumb to step back out, `..` at the top of the list to go up — and
any file opens straight into the right reader. Typing in the search box searches the **whole folder**, not just
the level you are looking at: matching folders appear first (tap one to step into it) and then matching files
from any subfolder, each showing where it lives. The list shows ten rows and scrolls inside itself; on a
computer **Expand** puts the same folder in a window over 90% of the screen on a blurred, dimmed page, with its
own search and read two ways: step through folders, or **All files** — every document in the tree in one list.
A phone has no Expand button: the folder is already a tab of its own filling the screen. The header's actions are
icons, and the count beside the folder name explains itself on hover: how many folders, and how many PDFs,
Word files, slides, sheets and CSVs are inside. It is still there next session — the browser asks once more
for permission and Reconnect brings the list back; Change folder repoints it without unbinding first, and
Unbind asks before it forgets. A browser that cannot remember a folder (Firefox, iOS) says so instead of
pretending, and there is no Refresh button: the list is read when the folder is bound, when permission
returns, and when the app is reloaded.

Recent entries each end with a small ×: one click drops that shortcut, no question asked, because the file
itself is not touched.

**Ctrl + scroll zooms what you are looking at.** Over the hub it scales the app — the percentage sits at the
end of the desk's bar, where clicking it goes back to 100%, and the scale is remembered and shared, so a
document opened here keeps the same size as the pages behind it; a phone shows no percentage because it has no
Ctrl + scroll. Over an open document the same gesture now
zooms **the document**, which is redrawn at the new size, so a PDF page stays sharp instead of turning into
pixels. While a document is open the hub's own strip is a single thin
line — a way back and the file name — and on a phone the reader below it no longer repeats that name: the one
line it keeps holds the reader's own icons, with **full screen at its far end** and the theme switch right
before it. In the CSV reader those icons are Open, the
separator and full screen, and the sheet's size (`401 × 7`) sits at the **bottom right** beside
the read-out of the cell you tapped. The separator starts on **comma** for a `.csv` and on tab for a `.tsv`,
because that is what the extension means, with `Detect` one choice away; on a computer Open and full screen are
icons too, the search box fills the bar, and the count bubble that explains a folder (`1 folder Â· 2 PDF Â·
1 Slides Â· 1 Word`) draws every tile the same width. Inside a folder,
the way up is the `..` row at the top of the list, and the mouse's **back and forward buttons walk the folder
tree** instead of leaving the page. On a phone the folder fills the screen: the page no longer scrolls behind
it, only the list does, every scrollbar is thin and quiet, the search box is still there — on the same top row as
the name, the version and the theme switch — and the count beside the folder name says `6 files` and opens a
little board of tiles on hover (on a phone, a tap opens it and a tap elsewhere closes it): `1 folder Â· 2 PDF Â·
1 CSV Â· 1 Excel Â· 1 PowerPoint Â· 1 Word`.

Not in this version, written down so it is not improvised later: opening a document out of a **OneDrive**
or **Google Drive** account, keeping it in step with the drive while it is open, and saving edits back to
it. The intent is that a drive behaves exactly like a file you picked — same open, same save, same "did it
change" — so no reader has to learn about providers. Where that integrated file manager lives, and where a
save lands, are open questions recorded with the design. Until then Lembaran starts and ends with files on
this device, and there is no Lembaran server anything could sync through.

Planned for this version:

- [x] Open a PDF from disk, and come back to it later from the recent list.
- [x] Read a PDF with selectable text, find, zoom, thumbnails and a page box.
- [x] Full screen, with keyboard shortcuts for the whole reader.
- [x] Highlight an area of a page and write a note on it; notes persist and never change the file.
- [x] Build everything with one command: the hub and every reader.
- [x] Read CSV files over a virtualized grid with delimiter detection.
- [x] Read Word documents as pages, with find and page navigation.
- [x] Read PowerPoint decks as painted slides with a thumbnail rail.
- [x] Read Excel workbooks, with sheet tabs, column and row headers, formulas and frozen panes.
- [x] Bind a folder once and open any readable file inside it, next session too.
- [ ] Keep working offline once a reader has been used.
- [ ] Read every third-party license that ships inside the app.
- [x] Nothing native to install — the browser is the app.


- **New logo.** Lembaran now uses logo 03 for the browser tab, the installed app icon and the iPhone home-screen icon.

- **Header under the window bar.** The installed app's header is no longer cut in half by the title bar, and the header shows the new logo.
