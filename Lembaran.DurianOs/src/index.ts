/**
 * Lembaran's DurianOS guest: handshake, heartbeat, core broker calls and intents.
 * Lembaran has no native branch or daemon; this module only talks to the shell
 * over the MessagePort the DurianOS window hands it. Inert when opened as a
 * normal top-level web page.
 */
export const DURIAN_HANDSHAKE = 'durian:handshake';
export const DURIAN_READY = 'durian:ready';
export const DURIAN_BIND = 'durian:bind';

export interface IntentResource {
  kind: 'file' | 'text';
  path?: string;
  value?: string;
  mime?: string;
}

export interface IntentPayload {
  action: string;
  resource: IntentResource;
  from: string;
}

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void };

let started = false;
let port: MessagePort | null = null;
let hostOrigin: string | null = null;
let requestId = 0;
let settled = false;
let onDurian = false;
const waiters: Array<(value: boolean) => void> = [];
const pending = new Map<number, Pending>();
const intentListeners = new Set<(intent: IntentPayload) => void>();
const queuedIntents: IntentPayload[] = [];

function settle(value: boolean): void {
  if (settled) return;
  settled = true;
  onDurian = value;
  for (const waiter of waiters.splice(0)) waiter(value);
}

function bind(next: MessagePort, origin: string): void {
  if (port) return;
  port = next;
  port.addEventListener('message', (event) => {
    const message = event.data as
      | { kind?: string; seq?: number; id?: number; ok?: boolean; result?: unknown; error?: { message?: string }; event?: string; payload?: unknown }
      | null;
    if (!message || typeof message !== 'object') return;
    if (message.kind === 'ping') {
      port?.postMessage({ kind: 'pong', seq: message.seq });
      return;
    }
    if (message.kind === 'event' && message.event === 'intent') {
      const intent = message.payload as IntentPayload;
      if (intentListeners.size === 0) {
        if (queuedIntents.length < 8) queuedIntents.push(intent);
        return;
      }
      for (const listener of intentListeners) listener(intent);
      return;
    }
    if (message.kind === 'response' && typeof message.id === 'number') {
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      if (message.ok) entry.resolve(message.result);
      else entry.reject(new Error(message.error?.message ?? 'DurianOS host call failed'));
    }
  });
  port.start();
  window.addEventListener(
    'pointerdown',
    () => port?.postMessage({ kind: 'request', id: ++requestId, method: 'window.focus', params: {} }),
    { capture: true, passive: true },
  );
  hostOrigin = origin;
  settle(true);
}

/** Starts the handshake listener once. Top-level pages settle to web immediately. */
export function startDurianHost(timeoutMs = 2000): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  if (window.parent === window) {
    settle(false);
    return;
  }
  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window.parent) return;
    const data = event.data as { type?: unknown; nonce?: unknown } | null;
    if (!data || typeof data !== 'object') return;
    if (data.type === DURIAN_HANDSHAKE && typeof data.nonce === 'string') {
      if (hostOrigin === null) hostOrigin = event.origin;
      if (event.origin !== hostOrigin) return;
      window.parent.postMessage({ type: DURIAN_READY, nonce: data.nonce }, event.origin);
      return;
    }
    if (data.type === DURIAN_BIND) {
      if (hostOrigin !== null && event.origin !== hostOrigin) return;
      const incoming = event.ports[0];
      if (incoming) bind(incoming, event.origin);
    }
  });
  setTimeout(() => {
    if (!settled) settle(false);
  }, timeoutMs);
}

export function whenHostSettled(): Promise<boolean> {
  if (settled) return Promise.resolve(onDurian);
  return new Promise((resolve) => waiters.push(resolve));
}

export function isOnDurianOs(): boolean {
  return settled && onDurian;
}

export function isOnWeb(): boolean {
  return settled && !onDurian;
}

export async function hostRequest<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  startDurianHost();
  const connected = await whenHostSettled();
  if (!connected || !port) throw new Error('This page is not connected to a DurianOS host');
  const id = ++requestId;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
    port!.postMessage({ kind: 'request', id, method, params });
  });
}

/** Subscribe to intents routed to Lembaran by the shell (e.g. Cendekia's "edit"). */
export function onIntent(handler: (intent: IntentPayload) => void): () => void {
  intentListeners.add(handler);
  for (const intent of queuedIntents.splice(0)) handler(intent);
  return () => {
    intentListeners.delete(handler);
  };
}

/** Ask the shell to open another app's intent handler. */
export function openWith(request: { action: string; resource: IntentResource }): Promise<{ appId: string; windowId: string }> {
  return hostRequest('intent.open', request);
}

/** Broker VFS helpers (shell-side OPFS/IDB; no daemon involved). */
export const fs = {
  list: (path: string) => hostRequest<Array<{ name: string; kind: 'file' | 'folder'; path: string }>>('fs.list', { path }),
  readText: (path: string) => hostRequest<string>('fs.readText', { path }),
  writeText: (path: string, text: string) => hostRequest<null>('fs.writeText', { path, text }),
  readFile: (path: string) => hostRequest<ArrayBuffer>('fs.readFile', { path }),
  writeFile: (path: string, data: ArrayBuffer) => hostRequest<null>('fs.writeFile', { path, data }),
};

startDurianHost();
