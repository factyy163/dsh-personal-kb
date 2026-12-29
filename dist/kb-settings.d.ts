import { type ResolvedConfig } from './config.js';
import type { KbLogger } from './kb-distill.js';
import { type ModelCatalogView } from './kb-model-catalog.js';
import { type VaultInspectorAdapter } from './kb-summary.js';
import type { WorkspaceVaultRpcAdapter } from './kb-workspace-routes.js';
/** Authenticated Connection RPC channel used by the bundle's Client settings page. */
export declare const SETTINGS_RPC_CHANNEL = "/personal-kb";
export declare const SETTINGS_RPC_READ = "read";
export declare const SETTINGS_RPC_SAVE = "save";
export declare const SETTINGS_RPC_MODELS = "models";
export declare const SETTINGS_RPC_WORKSPACE_READ = "workspace-read";
export declare const SETTINGS_RPC_WORKSPACE_SAVE = "workspace-save";
export declare const SETTINGS_RPC_VAULT_READ = "vault-read";
export declare const SETTINGS_RPC_VAULT_ENTRY_UPDATE = "vault-entry-update";
export declare const SETTINGS_RPC_VAULT_ENTRY_DELETE = "vault-entry-delete";
export declare const SETTINGS_RPC_VAULT_EXPORT = "vault-export";
export interface SettingsRpcPeer {
    principal?: {
        kind?: string;
    };
}
export type SettingsRpcResult = {
    ok: true;
    value: unknown;
} | {
    ok: false;
    error: {
        code: string;
        message: string;
        details: Record<string, unknown>;
    };
};
/** The decoded endpoint signature of `HostConnectionRpc.handle`. */
export type SettingsRpcHandler = (endpoint: string, payload: unknown, signal: AbortSignal, peer: SettingsRpcPeer) => Promise<SettingsRpcResult>;
export interface ConfigEditorLike {
    edit(entry: unknown, change: (current: Record<string, unknown>, inherited: Record<string, unknown>) => Record<string, unknown>): Promise<void>;
    entries?(): Array<{
        options?: {
            id?: string;
            name?: string;
        };
    }>;
}
export interface SettingsRpcDeps {
    getEntry: () => unknown;
    getEditor: () => ConfigEditorLike | undefined;
    /** Effective config of the running plugin instance. */
    getConfig: () => ResolvedConfig;
    /** Live model catalog shared with the conversation model picker. */
    getModelCatalog?: () => Promise<ModelCatalogView | undefined>;
    /** Durable per-workspace vault selections for the workspace routing endpoints. */
    workspaceVaults?: WorkspaceVaultRpcAdapter;
    /** Vault summaries, entry corrections and exports for the viewer endpoints. */
    vaultInspector?: VaultInspectorAdapter;
    packageName?: string;
    logger?: KbLogger;
}
export interface SettingsHostMeta {
    home: string;
    cwd: string;
    pathSeparator: string;
    caseInsensitivePaths: boolean;
}
export interface SettingsRpcScope {
    connection?: {
        rpc?: {
            handle(channel: string, handler: SettingsRpcHandler): () => Promise<void>;
        };
    };
    get?: (name: string) => unknown;
}
export interface SettingsRpcContextLike {
    fiber?: {
        entry?: unknown;
    };
    inject?: (deps: string[], callback: (scope: SettingsRpcScope) => void) => unknown;
    get?: (name: string) => unknown;
}
/** The editable, home-contracted configuration returned to the Client page. */
export declare function editableConfig(config: ResolvedConfig): ResolvedConfig;
/**
 * Validate a submitted Client configuration through the same cross-field checks
 * as plugin load, and return the normalized/portable config that will be written.
 */
export declare function validateSettingsPayload(payload: unknown): ResolvedConfig;
export declare function createSettingsRpcHandler(deps: SettingsRpcDeps): SettingsRpcHandler;
/** Register the settings RPC channel on the calling scope's Connection service. */
export declare function registerSettingsRpc(scope: SettingsRpcScope, deps: SettingsRpcDeps): (() => Promise<void>) | undefined;
/**
 * Wire the settings RPC only when the Desktop/Web host exposes Connection and a
 * WebServer. Profiles without them (CLI, tests) keep running without a settings
 * page transport.
 */
export declare function installSettingsRpc(ctx: SettingsRpcContextLike, getConfig: () => ResolvedConfig, logger?: KbLogger, options?: {
    workspaceVaults?: WorkspaceVaultRpcAdapter;
    getModelCatalog?: () => Promise<ModelCatalogView | undefined>;
    vaultInspector?: VaultInspectorAdapter;
}): void;
