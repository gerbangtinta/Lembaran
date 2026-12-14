import { defineConfig } from 'vite';
import { resolve } from 'node:path';

const here = import.meta.dirname;
const out = resolve(here, '../../dist/pdf-writer');

/**
 * Lembaran's PDF writer engine plugin — headless and minimal.
 * Carries no UI: mounts the contract channel that turns a `PdfWriteDocument` into PDF 1.4 bytes.
 * Output lands at `Lembaran/dist/pdf-writer`, served at `/pdf-writer/`.
 */
export default defineConfig({
  base: '/pdf-writer/',
  publicDir: false,
  build: {
    copyPublicDir: false,
    outDir: out,
    emptyOutDir: true,
  },
});
