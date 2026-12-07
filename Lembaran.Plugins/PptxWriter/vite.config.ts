import { defineConfig } from 'vite';
import { resolve } from 'node:path';

const here = import.meta.dirname;
const out = resolve(here, '../../dist/pptx-writer');

/**
 * The Cendekia plugin for Lembaran.Pptx's native editable OOXML writer.
 * Carries no UI: mounts the host channel that turns a `PptxDeck` model into `.pptx` bytes.
 * Output lands at `Lembaran/dist/pptx-writer`, served at `/pptx-writer/`.
 */
export default defineConfig({
  base: '/pptx-writer/',
  publicDir: false,
  resolve: {
    alias: {
      '@lembaran/pptx/writer': resolve(here, '../../Lembaran.Pptx/src/feature/writer/index.ts'),
    },
  },
  build: {
    copyPublicDir: false,
    outDir: out,
    emptyOutDir: true,
  },
});
