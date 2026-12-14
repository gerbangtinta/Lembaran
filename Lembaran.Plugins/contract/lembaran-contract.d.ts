export declare const CONTRACT: {
  readonly hostSource: 'host';
  readonly pluginPrefix: 'lembaran:';
  readonly host: {
    readonly hello: 'host:hello';
    readonly theme: 'host:theme';
    readonly open: 'host:open';
    readonly extract: 'host:extract';
    readonly render: 'host:render';
    readonly goTo: 'host:go-to';
    readonly write: 'host:write';
    readonly saved: 'host:saved';
    readonly snipArm: 'host:snip-arm';
    readonly snipCancel: 'host:snip-cancel';
  };
  readonly plugin: {
    readonly ready: 'plugin:ready';
    readonly error: 'plugin:error';
    readonly opened: 'plugin:opened';
    readonly text: 'plugin:text';
    readonly image: 'plugin:image';
    readonly file: 'plugin:file';
    readonly saveDoc: 'plugin:save-doc';
    readonly snip: 'plugin:snip';
  };
};

export declare const TOKEN_PREFIX: '--lem-';
export declare const DESIGN_TOKENS: readonly string[];

export interface HostTheme {
  mode: 'day' | 'night';
  palette: Record<string, string>;
}

export interface PluginMessageContext {
  id?: number;
  host?: string;
  respond(type: string, payload?: Record<string, unknown>, transfer?: Transferable[]): void;
  fail(reason: unknown): void;
}

export interface HostMessage {
  source: 'host';
  type: string;
  id?: number;
  host?: string;
  [key: string]: unknown;
}

export interface AttachPluginChannelOptions {
  /** `lembaran:<plugin>` reply tag, e.g. `pdf-reader`. */
  plugin: string;
  contractVersion: number;
  capabilities?: readonly string[];
  onHostMessage?(data: HostMessage, ctx: PluginMessageContext): void | Promise<void>;
  onTheme?(theme: HostTheme): void;
}

export declare function pluginSource(pluginId: string): string;
export declare function isHostTheme(value: unknown): value is HostTheme;
export declare function applyHostTheme(theme: HostTheme): void;
export declare function clearHostTheme(root?: HTMLElement | null): void;
export declare function attachPluginChannel(options: AttachPluginChannelOptions): () => void;
