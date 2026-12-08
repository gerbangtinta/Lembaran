// Install icons come from the supplied logo, `lembaran_logo_03_{128,256,512}.png` in
// `Lembaran.App/public/icons/`. The 128/256/512 files are the source; these derived files are
// resized from the 512 and committed (Windows: System.Drawing; no image library in the repo):
//
//   icons/icon-192.png          192 px, transparent, purpose any
//   icons/icon-maskable-512.png 512 px, 10% padding on #2c6a43, purpose maskable
//   apple-touch-icon.png        180 px, opaque on #2c6a43, for the iOS home screen
//
// This script only checks that they exist; regenerate by resizing logo_03_512 the same way.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const PUBLIC = join(resolve(import.meta.dirname, '..'), 'Lembaran.App', 'public');
for (const file of ['icons/icon-192.png', 'icons/icon-maskable-512.png', 'apple-touch-icon.png']) {
  if (!existsSync(join(PUBLIC, file))) {
    console.error(`missing Lembaran.App/public/${file}`);
    process.exitCode = 1;
  }
}
