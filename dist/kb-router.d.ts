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
 * A per-workspace vault override (from `workspaceRoutesPath`) wins over prefix
 * rules and the default vault. Otherwise a route is pinned to the session on
 * first use and reused for every later recall, tool call and archive
 * distillation in that session.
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
        /** Selected vault id for a workspace; undefined means automatic. */
        getWorkspaceVault?: (workspaceId: string) => string | undefined;
    });
    /** Resolve a plain workspace path. Pure: does not touch the per-session pin cache. */
    resolve(workspacePath: string | undefined | null): VaultConfig | null;
    /**
     * Resolve a Session through its workspace override first, then an existing pin,
     * then the cwd prefix/default route. A workspace selection wins over prefix rules,
     * applies even when the Session has no cwd, and updates active Sessions on their
     * next resolution. A missing cwd can still use the mapped/pinned route.
     */
    resolveForSession(sessionId: string, workspacePath?: string | null): VaultConfig | null;
    private pinSession;
    routeOf(sessionId: string): SessionRoute | undefined;
    forgetSession(sessionId: string): void;
    /**
     * Drop pins belonging to a workspace after its vault selection changes, so
     * existing Sessions resolve again from the new mapping (or auto rules).
     */
    invalidateWorkspace(workspaceId: string): void;
    getVault(vaultId: string): VaultConfig | undefined;
    getVaults(): readonly VaultConfig[];
    getDefaultVault(): VaultConfig | null;
    /** Exposed for diagnostics and tests. */
    getRuleCount(): number;
}
