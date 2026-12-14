import { defineConfig } from 'vite';
import { resolve } from 'node:path';

const here = import.meta.dirname;
const out = resolve(here, '../../dist/pdf-gui');

/**
 * Lembaran PdfGui — the visible PDF viewer / minimal writer GUI plugin.
 * It frames the headless `pdf-reader` and `pdf-writer` engine plugins through Lembaran's contract.
 * Output lands at `Lembaran/dist/pdf-gui`, served at `/pdf-gui/`.
 */
export default defineConfig({
  base: '/pdf-gui/',
  publicDir: false,
  build: {
    copyPublicDir: false,
    outDir: out,
    emptyOutDir: true,
  },
});
