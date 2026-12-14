/**
 * Lembaran's host-agnostic plugin contract.
 *
 * A plugin is a framed program on the same origin as its host. The two only ever exchange
 * versioned `postMessage` envelopes defined here — no plugin imports a host's code, and no
 * plugin branches on who is hosting it.
 *
 *   Host   → plugin : { source: 'host', type: 'host:*', id?, ... }
 *   Plugin → host   : { source: 'lembaran:<plugin-id>', type: 'plugin:*', id?, ... }
 *
 * The host identifies itself as data (`?host=<id>` and/or the `host` field on `host:hello`); the
 * plugin never checks that value. Styling travels through `--lem-*` design tokens: every plugin
 * ships Lembaran defaults in its stylesheet, and `host:theme` sends token overrides that any host
 * may derive from its own design tokens.
 */

export const CONTRACT = Object.freeze({
  hostSource: 'host',
  pluginPrefix: 'lembaran:',
  host: Object.freeze({
    hello: 'host:hello',
    theme: 'host:theme',
    open: 'host:open',
    extract: 'host:extract',
    render: 'host:render',
    goTo: 'host:go-to',
    write: 'host:write',
    saved: 'host:saved',
    snipArm: 'host:snip-arm',
    snipCancel: 'host:snip-cancel',
  }),
  plugin: Object.freeze({
    ready: 'plugin:ready',
    error: 'plugin:error',
    opened: 'plugin:opened',
    text: 'plugin:text',
    image: 'plugin:image',
    file: 'plugin:file',
    saveDoc: 'plugin:save-doc',
    snip: 'plugin:snip',
  }),
});

/** The reply source a plugin answers on: `lembaran:<id>` (e.g. `lembaran:pdf-reader`). */
export function pluginSource(pluginId) {
  return `${CONTRACT.pluginPrefix}${pluginId}`;
}

/** Lembaran's design-token prefix. A plugin styles itself only through these names. */
export const TOKEN_PREFIX = '--lem-';

/** The token names every plugin may receive (and define defaults for in its own stylesheet). */
export const DESIGN_TOKENS = Object.freeze([
  '--lem-bg',
  '--lem-surface',
  '--lem-surface-2',
  '--lem-border',
  '--lem-text',
  '--lem-text-dim',
  '--lem-accent',
  '--lem-accent-contrast',
  '--lem-accent-2',
  '--lem-danger',
  '--lem-paper',
  '--lem-paper-ink',
  '--lem-paper-dim',
  '--lem-radius',
  '--lem-gap',
  '--lem-font',
  '--lem-mono',
]);

/**
 * A host theme is the colour mode plus a map of `--lem-*` token overrides. Hosts map their own
 * design tokens onto these names before sending; plugins never know the host's token names.
 */
export function isHostTheme(value) {
  if (typeof value !== 'object' || value === null) return false;
  const theme = value;
  if (theme.mode !== 'day' && theme.mode !== 'night') return false;
  if (typeof theme.palette !== 'object' || theme.palette === null) return false;
  return Object.values(theme.palette).every((entry) => typeof entry === 'string');
}

/** Applies host token overrides onto the document root. Only `--lem-*` names are accepted. */
export function applyHostTheme(theme) {
  if (!isHostTheme(theme) || typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.lemMode = theme.mode;
  root.style.colorScheme = theme.mode === 'day' ? 'light' : 'dark';
  for (const [token, value] of Object.entries(theme.palette)) {
    if (!token.startsWith(TOKEN_PREFIX) || typeof value !== 'string' || value.trim() === '') continue;
    root.style.setProperty(token, value);
  }
}

/** Clears host overrides so the plugin's own defaults take over again. */
export function clearHostTheme(root = typeof document !== 'undefined' ? document.documentElement : null) {
  if (!root) return;
  delete root.dataset.lemMode;
  root.style.removeProperty('color-scheme');
  for (const token of DESIGN_TOKENS) root.style.removeProperty(token);
}

/**
 * Attaches the plugin end of the contract.
 *
 * `onHostMessage(data, ctx)` receives every host message except `hello` / `theme` (handled here).
 * `ctx.respond(type, payload?, transfer?)` answers on `lembaran:<pluginId>` with the same `id`;
 * `ctx.fail(reason)` sends `plugin:error`. A promise returned/rejected by the handler is caught and
 * sent as `plugin:error` too.
 */
export function attachPluginChannel(options) {
  const { plugin, contractVersion, capabilities = [], onHostMessage, onTheme } = options;
  const source = pluginSource(plugin);
  const replyTarget = (event) => event.source;

  const listener = (event) => {
    if (event.origin !== location.origin) return;
    if (event.source !== window.parent) return;
    const data = event.data;
    if (!data || data.source !== CONTRACT.hostSource || typeof data.type !== 'string') return;

    const target = replyTarget(event);
    const id = typeof data.id === 'number' ? data.id : undefined;
    const send = (type, payload = {}, transfer = []) => {
      const message = { source, type, ...(id !== undefined ? { id } : {}), ...payload };
      if (transfer.length > 0) target.postMessage(message, location.origin, transfer);
      else target.postMessage(message, location.origin);
    };
    const ctx = {
      id,
      host: typeof data.host === 'string' ? data.host : undefined,
      respond: (type, payload = {}, transfer = []) => send(type, payload, transfer),
      fail: (reason) => send(CONTRACT.plugin.error, { message: reason instanceof Error ? reason.message : String(reason) }),
    };

    if (data.type === CONTRACT.host.hello) {
      if (isHostTheme(data.theme)) applyHostTheme(data.theme);
      send(CONTRACT.plugin.ready, {
        contractVersion,
        ...(capabilities.length > 0 ? { capabilities } : {}),
      });
      return;
    }

    if (data.type === CONTRACT.host.theme) {
      if (isHostTheme(data.theme)) applyHostTheme(data.theme);
      if (typeof onTheme === 'function') onTheme(data.theme);
      return;
    }

    if (typeof onHostMessage !== 'function') return;
    try {
      const result = onHostMessage(data, ctx);
      if (result && typeof result.then === 'function') result.catch((reason) => ctx.fail(reason));
    } catch (reason) {
      ctx.fail(reason);
    }
  };

  window.addEventListener('message', listener);
  return () => window.removeEventListener('message', listener);
}
