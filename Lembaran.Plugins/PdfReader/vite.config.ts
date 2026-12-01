import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { cp } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const here = import.meta.dirname;
const out = resolve(here, '../../dist/pdf');

function pdfjsDistDir(): string {
  try {
    return dirname(require.resolve('pdfjs-dist/package.json'));
  } catch {
    return resolve(dirname(require.resolve('pdfjs-dist')), '..');
  }
}

// pdf.js fetches fonts and CMaps at runtime; they must come from this origin, never a CDN.
function pdfjsAssets(): Plugin {
  return {
    name: 'cendekia-pdfjs-assets',
    async closeBundle() {
      const pkg = pdfjsDistDir();
      await cp(resolve(pkg, 'standard_fonts'), resolve(out, 'pdfjs/standard_fonts'), { recursive: true });
      await cp(resolve(pkg, 'cmaps'), resolve(out, 'pdfjs/cmaps'), { recursive: true });
    },
  };
}

/**
 * The Cendekia plugin for the Lembaran PDF reader. It mounts `PdfApp` from `@lembaran/pdf` and owns the
 * host channel, so the reader app itself stays generic and this plugin is the only part that knows the
 * `cendekia` wire token. Output lands beside the reader's other builds, `Lembaran/dist/pdf`, on `/pdf/`.
 */
export default defineConfig({
  base: '/pdf/',
  plugins: [react(), pdfjsAssets()],
  resolve: { dedupe: ['react', 'react-dom'] },
  publicDir: false,
  build: {
    copyPublicDir: false,
    outDir: out,
    emptyOutDir: true,
  },
});
