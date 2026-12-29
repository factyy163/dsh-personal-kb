import type { VaultConfig } from './config.js';
export interface SessionRoute {
    sessionId: string;
    vaultId: string;
    cwd: string;
    resolvedAt: number;
}
/**
 * Deterministic workspace router.
 *
 * The longest matching prefix wins, and a prefix only matches on a path boundary:
 * `/work/alpha` matches `/work/alpha` and `/work/alpha/sub`, never `/work/alphabet`.
 * A workspace-bound Session uses only its workspace selection (from
 * `workspaceRoutesPath`): a missing or dangling selection means the workspace
 * has no knowledge base, and it never falls back to prefix rules or the default
 * vault. Sessions that do not belong to any workspace still route by prefix or
 * the default vault. A route is pinned to the session on first use and reused
 * for every later recall, tool call and archive distillation in that session.
 */
export declare class KbRouter {
    private readonly vaults;
    private readonly byId;
    private readonly rules;
    private readonly defaultVault;
    private readonly sessionRoutes;
    private readonly routeWorkspaces;
    private readonly workspaceOf?;
    private readonly getWorkspaceVault?;
    private readonly now;
    constructor(vaults: readonly VaultConfig[], options?: {
        now?: () => number;
        /** Durable workspace membership for a Session, when the Host can supply it. */
        workspaceOf?: (sessionId: string) => string | undefined;
        /** Selected vault id for a workspace; undefined means "no knowledge base". */
        getWorkspaceVault?: (workspaceId: string) => string | undefined;
    });
    /** Resolve a plain workspace path. Pure: does not touch the per-session pin cache. */
    resolve(workspacePath: string | undefined | null): VaultConfig | null;
    /**
     * Resolve a Session. Workspace-bound Sessions use only their workspace
     * selection (and can resolve without a cwd); an unselected or dangling
     * workspace has no vault and never falls back to prefix/default routing.
     * Sessions outside any workspace use an existing pin, then the cwd
     * prefix/default route.
     */
    resolveForSession(sessionId: string, workspacePath?: string | null): VaultConfig | null;
    private pinSession;
    routeOf(sessionId: string): SessionRoute | undefined;
    /** Whether the Session belongs to a workspace, whose selection owns its route. */
    hasWorkspace(sessionId: string): boolean;
    forgetSession(sessionId: string): void;
    /**
     * Drop pins belonging to a workspace after its vault selection changes, so
     * existing Sessions resolve again from the new mapping (or no knowledge base).
     */
    invalidateWorkspace(workspaceId: string): void;
    getVault(vaultId: string): VaultConfig | undefined;
    getVaults(): readonly VaultConfig[];
    getDefaultVault(): VaultConfig | null;
    /** Exposed for diagnostics and tests. */
    getRuleCount(): number;
}
