import { defineConfig } from 'vite';
import { resolve } from 'node:path';

const here = import.meta.dirname;
const out = resolve(here, '../../dist/docs');

/**
 * The Cendekia plugin for Lembaran's document writer. It carries no UI: it mounts the host channel that turns a
 * document model into `.docx` bytes. Output lands beside the reader's build, `Lembaran/dist/docs`, on `/docs/`.
 */
export default defineConfig({
  base: '/docs/',
  publicDir: false,
  build: {
    copyPublicDir: false,
    outDir: out,
    emptyOutDir: true,
  },
});
