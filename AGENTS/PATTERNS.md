# Patterns

The patterns Lembaran actually uses, each with the file that proves it and the reason it exists. A lesson
from [LEARNED.md](LEARNED.md) that survives consolidation lands here; a pattern that stops being true is
struck through with one line saying why, never deleted.

Add a pattern only when the code exists to point at, or when a document is the current owner and will become
the code's owner.

## 1. Vertical slice per format

**One format, one project; one capability, one folder.** `Lembaran.<Format>/src/feature/<name>/` holds
logic/store/actions/tests; `src/engine/` holds headless document models, parsers, mutators, and serializers;
`src/presentations/` holds every pixel. One-way import graph only: never reader → reader, never hub → reader.

Why: a reader's engine or GUI can be evolved or replaced without reading or risking the other four formats.

Where: [ARCHITECTURE.md](ARCHITECTURE.md), [skills/lembaran/references/slices.md](skills/lembaran/references/slices.md).

## 2. One shell per platform

**`presentations/mobile/` is its own `.tsx` and `.css`**, and `App.tsx` is the only file that chooses
between desktop and phone. Desktop stylesheets never carry phone `@media` rules.

Why: responsive branches inside one component produce a layout that compromises both desktop and phone.

Where: `Lembaran.App/src/App.tsx`, `Lembaran.Pdf/src/App.tsx`, `Lembaran.UI/src/shell/`.

## 3. Worker boundary + zero-copy transfer

**Kernels run off the main thread.** Bytes move as `Transferable` `ArrayBuffer` (or `SharedArrayBuffer`
under COOP/COEP), never redundant copies. The main thread composes UI and DOM text only.

Why: parsing a 50 MB PDF/DOCX/PPTX or rasterizing high-DPI pages on the UI thread freezes scrolling and input.

Where: `Lembaran.Pdf/src/feature/open/render.worker.ts`, `Lembaran.App/src/feature/merge/merge.worker.ts`.

## 4. Raw WGSL True-DOD graphics with 3-tier fallback

**One shared Data-Oriented graphics engine (`@lembaran/graphics`) fed by a flat packed `Float32Array`.**
Every primitive (rect, rounded rect, ellipse, line, gradient, shadow, cropped image, raster tile) is a
fixed-stride 64-byte record in a contiguous `Float32Array`. WebGPU (WGSL SDF + `texture_2d_array`, 1
instanced draw call) is primary, with automatic fallback to WebGL2 (GLSL 3.00) and Canvas 2D — all three
reading the exact same flat buffer with zero per-frame JS object allocations.

Why: true DOD eliminates scene-graph GC overhead and object-tree traversal while keeping bundle weight
under ~12 kB gzip and delivering sharp SDF shapes at any zoom.

Where: `Lembaran.Graphics/src/`, `Lembaran.Pdf/src/presentations/layout/viewport/gpuSurface.ts`.

## 5. Canonical OOXML source of truth (Graphics GPU + Text DOM)

**GPU buffers render graphics; DOM renders selectable/editable text; neither is ever exported.** Both are
pure coordinate-mapped projections (`EMU ↔ CSS px`) of the canonical OOXML document model (EMU, twips,
half-points). Saving always serializes or binary-patches directly from the OOXML model.

Why: guarantees 100% round-trip compatibility with Microsoft Word, PowerPoint, LibreOffice, and Google Docs.

Where: `Lembaran.Docs/src/engine/`, `Lembaran.Pptx/src/engine/`.

## 6. Direct binary OPC/ZIP surgical patching

**Never decompress or re-compress untouched ZIP entries on save.** On open, parse only the ZIP Central
Directory into a lightweight byte-range index. On mutate, re-encode only dirty XML parts via native
`CompressionStream('deflate-raw')` (with `STORE` fallback) and copy all untouched compressed media streams
verbatim (`subarray` + preserved CRC-32).

Why: mutating a paragraph or shape inside a 50 MB image-heavy `.docx`/`.pptx` finishes in milliseconds,
preserves unknown Office extensions (themes, SmartArt, custom XML), and adds 0 third-party dependencies.

Where: `Lembaran.Ooxml/src/`.

## 7. OPFS handoff by path, never blob

**Hub and readers share an origin, so OPFS is the data bus.** Files are hashed (SHA-256) and stored at
`lembaran/sources/<hash>.bin`; the hub opens a reader iframe with `?path=...&name=...`.

Why: zero serialization overhead across the iframe boundary and clean separation between hub and readers.

Where: `Lembaran/src/opfs/store.ts`, `Lembaran.App/src/feature/embed/`.

## 8. Bounded adaptive memory

**`AGENTS/LEARNED.md` is capped at 200 lines.** Surviving lessons promote here with code pointers; current
state moves to `DEVNOTES.md`; obsolete notes are deleted.

Why: an unbounded memory file becomes a second changelog nobody reads.

Where: [LEARNED.md](LEARNED.md), [skills/adaptive-learning/SKILL.md](skills/adaptive-learning/SKILL.md).
