import { attachHostChannel, type PptxApiRef } from './host/channel';

const apiRef: PptxApiRef = { current: null };
const cleanup = attachHostChannel(apiRef);

const root = document.getElementById('root');
if (root) {
  root.textContent = 'Cendekia presentation writer — this page is framed by the studio.';
  root.setAttribute('style', 'font:13px/1.5 system-ui,sans-serif;padding:1.5rem;color:#5a6b7c');
}

window.addEventListener('pagehide', () => cleanup(), { once: true });
