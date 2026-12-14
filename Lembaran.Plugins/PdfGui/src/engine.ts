/**
 * Client for a sibling Lembaran engine plugin framed on the same origin.
 *
 * The GUI is only a host to the headless `pdf-reader` / `pdf-writer` plugins: it frames one off-screen
 * and speaks Lembaran's contract (`contract/lembaran-contract.js`) to it. A missing plugin is reported
 * honestly — the GUI never pretends an engine it cannot reach is available.
 */
import { CONTRACT, pluginSource } from '../../contract/lembaran-contract.js';

export class FramedEngine {
  private frame: HTMLIFrameElement | null = null;
  private seq = 0;
  private pending = new Map<
    number,
    { resolve(value: unknown): void; reject(reason: Error): void; timer: ReturnType<typeof setTimeout> }
  >();
  private disposed = false;

  readonly replySource: string;

  constructor(
    private readonly mount: string,
    plugin: string,
    private readonly query = '',
  ) {
    this.replySource = pluginSource(plugin);
  }

  get element(): HTMLIFrameElement | null {
    return this.frame;
  }

  /** True when a built plugin (not the host's SPA fallback) answers at the mount. */
  static async served(mount: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
    try {
      const response = await fetchImpl(mount, { cache: 'no-store' });
      if (!response.ok) return false;
      const body = await response.text();
      const pattern = new RegExp(`${mount.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}assets/index-[A-Za-z0-9_-]+\\.js`);
      return pattern.test(body);
    } catch {
      return false;
    }
  }

  /** Frames the engine and completes the `host:hello` → `plugin:ready` handshake. */
  async connect(timeoutMs = 3_000): Promise<number> {
    window.addEventListener('message', this.onMessage);
    const frame = document.createElement('iframe');
    frame.src = `${this.mount}${this.query ? `?${this.query}` : ''}`;
    frame.title = `Lembaran engine ${this.mount}`;
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText = 'position:fixed;left:-10000px;top:-10000px;width:1px;height:1px;border:0';
    this.frame = frame;
    document.body.append(frame);

    const load = new Promise<void>((resolve, reject) => {
      frame.addEventListener('load', () => resolve(), { once: true });
      frame.addEventListener('error', () => reject(new Error(`The engine at ${this.mount} could not be loaded.`)), {
        once: true,
      });
    });
    await Promise.race([
      load,
      new Promise<void>((_, reject) => setTimeout(() => reject(new Error(`The engine at ${this.mount} did not load.`)), timeoutMs)),
    ]);

    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const left = Math.max(1, deadline - Date.now());
      try {
        const version = await this.call<{ contractVersion?: number }>(CONTRACT.host.hello, {}, left);
        return typeof version.contractVersion === 'number' ? version.contractVersion : 0;
      } catch (error) {
        if (Date.now() >= deadline) throw error;
      }
    }
  }

  call<T = Record<string, unknown>>(
    type: string,
    payload: Record<string, unknown> = {},
    timeoutMs = 60_000,
  ): Promise<T> {
    const target = this.frame?.contentWindow;
    if (!target) return Promise.reject(new Error(`The engine at ${this.mount} is not framed.`));
    const id = (this.seq += 1);
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`The engine at ${this.mount} did not answer ${type}.`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
      });
      target.postMessage({ source: CONTRACT.hostSource, type, id, host: 'pdf-gui', ...payload }, location.origin);
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener('message', this.onMessage);
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error('The engine frame was closed.'));
    }
    this.pending.clear();
    this.frame?.remove();
    this.frame = null;
  }

  private readonly onMessage = (event: MessageEvent): void => {
    if (event.origin !== location.origin) return;
    if (!this.frame || event.source !== this.frame.contentWindow) return;
    const data = event.data as { source?: string; type?: string; id?: number; message?: string } | null;
    if (!data || data.source !== this.replySource || typeof data.type !== 'string') return;
    if (typeof data.id !== 'number') return;
    const entry = this.pending.get(data.id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(data.id);
    if (data.type === CONTRACT.plugin.error) {
      entry.reject(new Error(data.message ?? 'The engine refused the request.'));
      return;
    }
    entry.resolve(data);
  };
}
