import type { VaultConfig } from './config.js';
export interface SessionRoute {
    sessionId: string;
    vaultId: string;
    cwd: string;
    resolvedAt: number;
}
/**
 * Deterministic workspace-prefix router.
 *
 * The longest matching prefix wins, and a prefix only matches on a path boundary:
 * `/work/alpha` matches `/work/alpha` and `/work/alpha/sub`, never `/work/alphabet`.
 * A route is pinned to the session on first use and reused for every later recall,
 * tool call and archive distillation in that session.
 */
export declare class KbRouter {
    private readonly vaults;
    private readonly byId;
    private readonly rules;
    private readonly defaultVault;
    private readonly sessionRoutes;
    private readonly now;
    constructor(vaults: readonly VaultConfig[], options?: {
        now?: () => number;
    });
    /** Resolve a plain workspace path. Pure: does not touch the per-session pin cache. */
    resolve(workspacePath: string | undefined | null): VaultConfig | null;
    /**
     * Resolve once, then pin the result to the session. A missing cwd can still use an
     * existing pin; a pinned route always wins over the current directory.
     */
    resolveForSession(sessionId: string, workspacePath?: string | null): VaultConfig | null;
    routeOf(sessionId: string): SessionRoute | undefined;
    forgetSession(sessionId: string): void;
    getVault(vaultId: string): VaultConfig | undefined;
    getVaults(): readonly VaultConfig[];
    getDefaultVault(): VaultConfig | null;
    /** Exposed for diagnostics and tests. */
    getRuleCount(): number;
}
