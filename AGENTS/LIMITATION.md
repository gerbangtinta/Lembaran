# Limitations

What Lembaran cannot do yet, by area. This is not a roadmap — it is the honest list an agent reads so
it does not promise a capability the app does not have.

## Reading

| Area | Cannot do | Why |
| --- | --- | --- |
| All formats except PDF, Word and Excel | edit, annotate, or save changes back | the PDF, Word and Excel readers have edit modes; PowerPoint and CSV are read-only |
| PDF | edit text inside the existing content stream | what is built is **cover-and-replace**: the picked run's box gets an opaque patch and the new words are written over it. The old glyphs stay in the content stream — still extractable and still found by search — and `Tj`/`TJ` surgery (which would need the run's operator and a font that covers the new characters) is not built |
| PDF | replace text in the original font, or on a quarter-turned page in the run's direction | a replacement is drawn with an embedded standard face (Helvetica, WinAnsi only), so characters outside Latin-1 become `?`; on a page turned 90° the patch matches the run but the new words are written horizontally into the run's narrow box and wrap |
| PDF | rotate a placed text box, picture or signature | the frame moves and resizes; there is no rotate handle, so a sideways placement is only possible by baking the page turned |
| PDF | save over the original without a file handle | Firefox and iOS have no File System Access; there the same bytes go to a copy through the save picker, and the reader says so. A document opened from OneDrive is the exception: it is written back through the drive reference, which needs no handle |
| PDF (OneDrive) | know that someone changed the file while it is open | no push channel is possible without a server, so the drive's version is checked when a save happens: a mismatch is a conflict the user resolves by replacing the copy or opening theirs |
| PDF (OneDrive) | keep a sign-in past 24 hours, or renew it with no interaction at all | a refresh token issued to a `spa` redirect URI lives **24 hours** and cannot be extended by activity (Microsoft's documented rule, because SPAs cannot rely on third-party cookies for a hidden frame). Inside that window everything is silent: the access token is renewed from the refresh token every hour. After it, one interactive step is required — the page leaves for Microsoft and comes back, usually with no password and nothing to click. Without the Microsoft cookie (private window, cleared cookies, "KMSI" elapsed) a real sign-in is needed. There is no silent iframe path: `frame-src` is `'self'`, and third-party cookies would block it for a SPA anyway |
| PDF (OneDrive) | save over a file shared with you as view-only, or into a folder you cannot write | the drive answers 403 and the save fails with the provider's reason; sharing and permission management are not built |
| PDF (OneDrive) | read or write Google Drive, Dropbox, or a SharePoint *site* that is not a drive | OneDrive only (personal, work, and document libraries the account can already see); there is no provider registry yet |
| PDF (OneDrive) | be signed in to two drive accounts at once, or bind a folder in each | one account and one bound folder at a time, by design: *Add account* replaces the account and releases the folder the previous one had bound; *Remove* forgets both. Two accounts would need separate caches and a per-folder account, which the single `cloudFolder` row does not carry |
| PDF (OneDrive) | see every drive Microsoft knows about | only the default drive (`/me/drive`) and document libraries from `/me/drives` are listed. A personal account's `/me/drives` also returns auxiliary drives (GUID-named, `Bundles_…`, `ODCMetadataArchive`) that hold no documents, and those are dropped on purpose |
| PDF | keep a signature, a form field or a tagged-PDF structure intact across a save | the save rewrites the document; a signed file is re-written without its signature, and encrypted PDFs are refused |
| PDF | make a stamp a *vector* or selectable text in the file | a composed stamp is drawn at 4× into a transparent PNG and placed as a picture: sharp at its printed size, but it is one image, not text runs — editing its words means reopening the design and stamping again |
| PDF | reach a compression target below the size of the document's own text | the size ladder stops at its smallest pass (photos at 35%, 800 px) and the dialog says what it did reach: the words, the vector lines and the page structure are never turned into pixels, so they are the floor |
| PDF | recompress every kind of image | only `DCTDecode` JPEGs with no mask and no CMYK colour space are re-encoded; JPX or Flate images, masks and spot colours are left exactly as they are, and counted as untouched |
| PDF | select text accurately on a page the reader rotated | the page is re-drawn turned inside a form XObject, so pdf.js reports the runs in the turned space and the text layer is approximate |
| PDF | fill a whole document with overlays above roughly 150 MB | pdf-lib holds the document in memory; there is no streaming writer |
| Merge PDF | choose a page range from each input | the tool takes whole PDFs and joins them in the order shown; splitting or selecting pages inside an input is not built |
| Merge PDF | carry bookmarks, forms, comments, attachments, signatures or encryption into the result | `pdf-lib` copies pages into a new document; only the page content comes with them. A password-protected input is refused by name |
| Merge PDF | keep History without a bound folder | the merged file is written into a real `merge/` folder inside the bound directory or OneDrive folder. An uploaded-only or one-off `webkitdirectory` selection has no folder to write to, so its result is memory-only, has no History, and is gone when the panel closes |
| Merge PDF | merge more than 50 PDFs or 250 MB in one go | the whole set is held in memory to build the destination; above 100 MB the panel warns, and the hard guard is 50 files / 250 MB |
| Merge PDF | write into a folder whose `readwrite` permission was refused, or into OneDrive while signed out | the merge still completes and offers Download; the result says it was not saved to the folder, and History has nothing to list |
| Merge PDF (OneDrive) | pick PDFs from a subfolder of the bound drive folder | a drive is listed one level at a time, so Local shows the bound folder's own PDFs; bind the subfolder or use Upload for it |
| Merge PDF | make every input PDF even before joining | the **Even page count** toggle pads the whole result to an even count; it does not insert a blank between documents or pad each document |
| Compress PDF | compress several PDFs in one run, or keep a compress history | the dedicated tool opens one PDF at a time in the reader's dialog; bound outputs land in `compress/`, which the Folder section already treats as an ordinary folder |
| Compress PDF | recompress every kind of image | same engine as the reader: only plain `DCTDecode` JPEGs with no mask or CMYK are re-encoded; JPX/Flate images, masks and spot colours are left as they are and counted as untouched |
| Compress PDF | make a document smaller than its own text and vector content | the structure pass only drops unreferenced objects and packs the rest; text is never rasterised, so its own words are the floor |
| Compress PDF | overwrite the original from the hub tool | the dedicated tool always writes a copy (`compress/`) or downloads one; the reader's own Compress dialog still offers its in-place/copy save unchanged |
| PDF | shape a placed text box to its content | resizing changes the box the file wraps to, but the box does not grow by itself when the words need more room; text beyond the box is drawn, not clipped, in both the reader and the file |
| PDF | undo a save | the record is cleared once the baked bytes are written, and the saved file becomes the new baseline |
| PDF (phone) | place text, images or ink | the tools are on the desk first; the phone shell still reads, searches and highlights |
| All formats | print except via the browser's own print dialog | no print pipeline is built |
| DOCX | render footnotes/endnotes, comments, tracked changes, text boxes, shapes or SmartArt | the parser keeps paragraphs, runs, tables, pictures, headers/footers and sections; those constructs are not modelled and are dropped from `word/document.xml` when the file is saved |
| DOCX | split a single table row across pages, or carry a vertical merge across a page break | a row moves whole to the next page; a row taller than the text region overflows the page |
| DOCX | pictures inside headers/footers or table cells, tables inside headers/footers, EMF/WMF/SVG pictures | layout paints body pictures only; unsupported image formats are skipped silently |
| DOCX | repeat a table's header row on the continuation pages of the live flow | the engine's layout repeats it (and a save keeps the repeat), but the editing flow is one continuous table whose rows follow the caret, so the repeated header text does not appear above the split |
| DOCX | find a phrase that spans a paragraph break | a hit spans formatting runs and soft line breaks inside one paragraph; it cannot cross from one paragraph into the next |
| DOCX | keep anchored-picture text wrap interactive | an anchored picture is placed at its X/Y over the page (drag, resize, rotate), but the text keeps the full column width — square/tight/through wrap positions the picture, it does not reflow the words around it |
| DOCX | edit, build tables or handle a OneDrive save conflict on a phone | the desktop shell carries the ribbon, editor and save-conflict dialogs; the phone shell reads, zooms, navigates, finds and shows page numbers in the same Print Layout (the engine runs on the main thread beside the editing flow for now — the worker boundary is a follow-up item) |
| DOCX | keep unmodelled XML inside `word/document.xml` intact on save | the main part is rebuilt from the model, so markup the parser does not model is lost there; untouched parts (styles, numbering, settings, media, document properties) stay byte-identical, and `document.xml.rels`/`[Content_Types].xml` are merged rather than replaced |
| DOCX (save) | replace an existing header/footer part in place | each save writes a fresh `headerN.xml`/`footerN.xml` part and relationship; the previous parts remain in the package (valid, slightly larger with repeated saves) |
| DOCX | legacy `.doc`, macro documents, tracked-change review UI | engine reads OOXML only |
| PPTX | legacy `.ppt`, animations, transitions, embedded video playback | the engine paints a static slide |
| PPTX | speaker notes and in-deck search | the snapshot carries `notes` and the handle has `findText`; the reader shows neither yet |
| XLSX | run macros | cells edit and save through the engine's writer; `.xlsm` opens and saves, but its VBA never runs |
| XLSX | the legacy binary `.xls` format, pivot tables, conditional-format editing | the engine reads OOXML; the editing surface is cells and pasted blocks |
| XLSX | select a range, style cells, insert or delete rows/sheets | the editor commits one cell or a pasted block at a time; the toolbar has no formatting or sheet structure controls yet |
| XLSX (save) | force-replace a OneDrive copy that changed underneath | a conflicting save reports it; Save copy is the way out |
| XLSM | guarantee that VBA survives a save | the engine's untouched save is CRC-identical on `.xlsx`; a macro-enabled round-trip has no fixture yet |
| PDF | encrypted/password PDFs, forms, digital signatures | pdf.js supports some of this; none is wired |
| PDF | OCR of scanned pages | no OCR engine; text search returns nothing on an image-only PDF |
| All formats | render a document larger than available memory | viewport and page virtualization only go so far |
| All formats | reproduce Calibri/Arial/Times/Verdana exactly | those fonts are proprietary and are never bundled or served; open substitutes stand in (Carlito, Liberation Sans/Serif, DejaVu Sans). The first three are metric-compatible, so pagination holds; **DejaVu Sans is only an approximation of Verdana** |
| All formats | fall back to a substitute for every typeface a document might name | only the six Microsoft core families are aliased; a document using a brand font (e.g. Roboto, Aptos, a corporate face) is drawn with whatever the machine or the engine has |
| All formats | CJK, Indic, Arabic or Hebrew shaping | no CJK/shingle font is bundled and no shaping engine is wired; those runs fall back to system faces, and `@betteroffice/fonts-cjk` is deliberately not installed |

## Platform

| Area | Cannot do | Why |
| --- | --- | --- |
| iOS Safari | persist a file handle between visits | no File System Access API; the OPFS copy is the fallback |
| Firefox | pick files with the File System Access API | same; `<input type=file>` fallback |
| Any browser | run on a static host without COOP/COEP at full speed | threaded WASM needs them; single-threaded still works |
| Native | mobile and desktop apps | web only, by decision — no Tauri, Electron or Capacitor |
| Any browser | open a file from Google Drive, Dropbox, or a SharePoint *site* that is not a drive, keep it in sync, or save back to it | OneDrive is built; the seam takes another provider, but nothing else implements it yet |
| Any browser | read a document from a drive account while Lembaran is off the network | the listing and the bytes come from Graph and nothing is cached for offline use; the OPFS copy of a file opened earlier still opens |
| Any browser | open a reader offline on a device that has never loaded it | the service worker precaches only the shell (the hub and each reader's entry page, 13.4 kB); a reader's own bundle, pdf.js files and WASM are cached on first use, so a reader's **first** visit — and any engine it has not used — needs the network. After that it reloads with no network |
| Firefox desktop, iOS | show an install button from Lembaran's own chrome | only Chromium fires `beforeinstallprompt`. Firefox has no installation path at all; iOS has one, but it lives in Safari's share sheet, so the bar shows *Share → Add to Home Screen* instead of a button that could not work |
| Any browser | install an app that keeps its state across devices | OPFS, IndexedDB, recents, annotations and the bound folder are per-device, so a fresh install starts empty |
| Any browser | offer OneDrive with no app registration | a client id exists only inside a Microsoft tenant, so someone has to create one; the hub asks for it once and keeps it on the device, and a build can carry it as `VITE_MS_CLIENT_ID` instead |
| Firefox, iOS Safari | keep a bound folder between sessions | no directory-handle API; the folder is picked with `<input webkitdirectory>` and the listing is gone after a reload, which the panel says in place. Subfolders are still listed there, because the input walks the tree |
| All formats | list a subtree deeper than 8 levels, or more than 300 files in a bound folder | the walk is deliberately shallow and capped: a launcher shows a document library, not a disk. Both limits are constants in `Lembaran/src/folders/entries.ts` |

## Engineering

| Area | Cannot do yet | Why |
| --- | --- | --- |
| Tests | no cross-app e2e | arrives with the assembly chunk (E) |
| Tests | no automated install or offline test | `manifest.test.ts` checks the install identity and icon sizes, and the worker is proven by hand against `vite preview` (registration, caches, offline reload). A browser automation session suppresses `beforeinstallprompt`, so a real prompt cannot be asserted headlessly yet |
| Weight | no size budget that fails a build | the GitHub Actions workflow runs the gates on every push and PR, but no budget is enforced yet. The hub entry chunk is **122.4 kB gzip** after the Merge and Compress cards (it was already **120.4 kB**, 0.4 kB past the intended 120 kB, before them); the tool panel/history/preview and the shared compress dialog are lazy chunks, and `pdf-lib` ships only in the **176.4 / 176.8 kB gzip** merge and compress workers, fetched when that tool first runs |
