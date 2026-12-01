import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

const here = import.meta.dirname;
const out = resolve(here, '../../dist/docx-read');

/**
 * The Cendekia plugin for Lembaran's Word reader. It reuses the renderer, the zoom and the page maths from
 * `@lembaran/docs`, and paints its own thin viewer, so it carries no file picker and no shell of its own.
 * Output lands beside the other builds, `Lembaran/dist/docx-read`, on `/docx-read/`.
 */
export default defineConfig({
  base: '/docx-read/',
  plugins: [react()],
  resolve: { dedupe: ['react', 'react-dom'] },
  publicDir: false,
  build: {
    copyPublicDir: false,
    outDir: out,
    emptyOutDir: true,
  },
});
