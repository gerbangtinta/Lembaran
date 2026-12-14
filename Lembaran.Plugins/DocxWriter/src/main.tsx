/**
 * Lembaran's document writer engine plugin.
 *
 * It is the write half of the DOCX pair: the reader plugin frames a Word document, this one turns a document
 * model into `.docx` bytes. The program is Lembaran's — the writer lives in `@lembaran/framework` — and this
 * plugin speaks only Lembaran's host-agnostic contract (`contract/lembaran-contract.js`).
 *
 * It paints nothing: the host frames it off-screen, sends one document, takes the bytes, and the frame is
 * disposed. That keeps the studio's bundle free of the writer and the writer's version in one place.
 */
import { attachHostChannel, type DocsApiRef } from './host/channel';

const apiRef: DocsApiRef = { current: null };

// Before anything renders: the host greets on its frame's `load`, which can land before an effect runs.
const cleanup = attachHostChannel(apiRef);

// Nothing to paint. The page exists to run the channel, and says so if someone opens it by hand.
const root = document.getElementById('root');
if (root) {
  root.textContent = 'Lembaran document writer — this page is framed by its host.';
  root.setAttribute('style', 'font:13px/1.5 system-ui,sans-serif;padding:1.5rem;color:#5a6b7c');
}

window.addEventListener('pagehide', () => cleanup(), { once: true });
