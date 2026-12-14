import { defineConfig, type Plugin } from 'vite';
import { cp } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const here = import.meta.dirname;
const out = resolve(here, '../../dist/pdf-reader');

function pdfjsDistDir(): string {
  try {
    return dirname(require.resolve('pdfjs-dist/package.json'));
  } catch {
    return resolve(dirname(require.resolve('pdfjs-dist')), '..');
  }
}

// pdf.js fetches fonts, CMaps and wasm at runtime; they must come from this origin, never a CDN.
function pdfjsAssets(): Plugin {
  return {
    name: 'lembaran-pdfjs-assets',
    async closeBundle() {
      const pkg = pdfjsDistDir();
      await cp(resolve(pkg, 'standard_fonts'), resolve(out, 'pdfjs/standard_fonts'), { recursive: true });
      await cp(resolve(pkg, 'cmaps'), resolve(out, 'pdfjs/cmaps'), { recursive: true });
    },
  };
}

/**
 * Lembaran's PDF reader engine plugin — headless and minimal.
 *
 * It carries no React and no viewer UI: only the engine channel (`openPdf`, `exportDocumentPages`,
 * page rendering). Output lands at `Lembaran/dist/pdf-reader`, served at `/pdf-reader/`.
 */
export default defineConfig({
  base: '/pdf-reader/',
  plugins: [pdfjsAssets()],
  publicDir: false,
  build: {
    copyPublicDir: false,
    outDir: out,
    emptyOutDir: true,
  },
});
