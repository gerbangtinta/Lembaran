import { defineConfig } from 'vite';
import { resolve } from 'node:path';

const here = import.meta.dirname;
const out = resolve(here, '../../dist/docx-writer');

/**
 * The Cendekia plugin for Lembaran's document writer. It carries no UI: it mounts the host channel that turns a
 * document model into `.docx` bytes. Output lands beside the reader's build, `Lembaran/dist/docx-writer`, on
 * `/docx-writer/`.
 */
export default defineConfig({
  base: '/docx-writer/',
  publicDir: false,
  build: {
    copyPublicDir: false,
    outDir: out,
    emptyOutDir: true,
  },
});
