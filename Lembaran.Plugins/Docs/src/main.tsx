/**
 * The Cendekia plugin for Lembaran's document engine.
 *
 * It is the write half of the pair: the reader plugin frames a PDF, this one turns a document model into `.docx`
 * bytes. The program is Lembaran's — the writer lives in `@lembaran/framework` — and this plugin is the only part
 * that knows the `cendekia` wire token, exactly as `PdfReader` does for reading.
 *
 * It paints nothing: the host frames it off-screen, sends one document, takes the bytes, and the frame is disposed.
 * That keeps the studio's bundle free of the writer and the writer's version in one place.
 */
import { attachHostChannel, type DocsApiRef } from './host/channel';

const apiRef: DocsApiRef = { current: null };

// Before anything renders: the host greets on its frame's `load`, which can land before an effect runs.
const cleanup = attachHostChannel(apiRef);

// Nothing to paint. The page exists to run the channel, and says so if someone opens it by hand.
const root = document.getElementById('root');
if (root) {
  root.textContent = 'Cendekia document writer — this page is framed by the studio.';
  root.setAttribute('style', 'font:13px/1.5 system-ui,sans-serif;padding:1.5rem;color:#5a6b7c');
}

window.addEventListener('pagehide', () => cleanup(), { once: true });
