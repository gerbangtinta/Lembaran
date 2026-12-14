import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

/**
 * The standard-font substitutes are served once at the site root (`/fonts/*`) from `dist/fonts`.
 * With `base: '/docs/'` Vite rebases the `@font-face` URLs from the shared theme stylesheet to
 * `/docs/fonts/*`, where nothing is served; rewrite them back to the site-root path in the built CSS.
 */
function fontsAtSiteRoot(): Plugin {
  return {
    name: 'docs-fonts-site-root',
    enforce: 'post',
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type !== 'asset' || !file.fileName.endsWith('.css')) continue;
        if (typeof file.source !== 'string') continue;
        file.source = file.source.replaceAll('/docs/fonts/', '/fonts/');
      }
    },
  };
}

export default defineConfig({
  base: '/docs/',
  plugins: [react(), fontsAtSiteRoot()],
  resolve: { dedupe: ['react', 'react-dom'] },
  // `/fonts/*` is a site-root asset: `scripts/build-all.mjs` copies `public/fonts` to `dist/fonts`
  // once. Pointing publicDir at it lets the CSS `url('/fonts/…')` resolve instead of warning, and
  // `copyPublicDir: false` stops Vite from copying 8.2 MB of faces into every reader's folder.
  publicDir: resolve(import.meta.dirname, '../Lembaran.App/public'),
  build: {
    copyPublicDir: false,
    outDir: resolve(import.meta.dirname, '../dist/docs'),
    emptyOutDir: true,
  },
});
