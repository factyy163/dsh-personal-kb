import type { KbLogger } from './kb-distill.js';
/** Browser-safe vault descriptor returned by the workspace routing RPC. */
export interface WorkspaceVaultView {
    id: string;
    path: string;
    default: boolean;
}
/** Complete workspace routing snapshot consumed by the Settings page and menu. */
export interface WorkspaceVaultAssignments {
    vaults: WorkspaceVaultView[];
    assignments: Record<string, string>;
}
/**
 * Host-side adapter for workspace -> vault assignments. Kept structural so the
 * settings RPC can be tested without a live DSH workspace registry.
 */
export interface WorkspaceVaultRpcAdapter {
    hasWorkspace(workspaceId: string): boolean;
    read(): WorkspaceVaultAssignments;
    save(workspaceId: string, vaultId: string | null): WorkspaceVaultAssignments;
}
export interface WorkspaceRegistryLike {
    list(): Iterable<unknown>;
}
/** Return the workspace that accounts this Session, using durable membership first. */
export declare function workspaceIdOfSession(registry: WorkspaceRegistryLike | undefined, sessionId: string): string | undefined;
/** Whether a workspace id is still present in the live registry. */
export declare function workspaceExists(registry: WorkspaceRegistryLike | undefined, workspaceId: string): boolean;
/**
 * Durable workspace -> vault selections.
 *
 * The mapping is intentionally independent from the per-vault SQLite databases:
 * a workspace may be switched before any vault has been resolved for its
 * sessions, and a workspace's selection survives vault reconfiguration as long
 * as the selected vault id still exists. A workspace without a stored selection
 * (including a dangling selection) has no knowledge base: workspace-bound
 * sessions do not fall back to path-prefix/default routing.
 */
export declare class WorkspaceVaultStore {
    private readonly filePath;
    private readonly vaultIds;
    private readonly logger?;
    private readonly assignments;
    constructor(options: {
        filePath: string;
        vaultIds: readonly string[];
        logger?: KbLogger;
        /** Old vault ids adopted by renamed vaults; their workspace selections follow the rename. */
        renamedVaultIds?: ReadonlyMap<string, string>;
    });
    private applyRenames;
    private load;
    private persist;
    /** Selected vault for a workspace; undefined means no knowledge base. */
    get(workspaceId: string): string | undefined;
    /** Effective assignments (only still-configured vault ids). */
    list(): Record<string, string>;
    /** Set or clear one workspace selection. Persists atomically and rolls back memory on failure. */
    set(workspaceId: string, vaultId: string | null): Record<string, string>;
}
export interface WorkspaceVaultAdapterDeps {
    store: WorkspaceVaultStore;
    registry: WorkspaceRegistryLike | undefined;
    vaults: () => readonly {
        id: string;
        path: string;
        default: boolean;
    }[];
    onChanged?: (workspaceId: string) => void;
}
/** Combine the store and live registry for the settings RPC. */
export declare function createWorkspaceVaultAdapter(deps: WorkspaceVaultAdapterDeps): WorkspaceVaultRpcAdapter;
