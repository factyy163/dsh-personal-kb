import type { Context } from '@deepseek-ai/cordis';
import type { ResolvedConfig } from './config.js';
import type { KbRouter } from './kb-router.js';
import type { KbStore } from './kb-store.js';
import type { KbDistiller, KbLogger } from './kb-distill.js';
export interface LifecycleDeps {
    ctx: Context;
    config: ResolvedConfig;
    router: KbRouter;
    stores: ReadonlyMap<string, KbStore>;
    distiller: KbDistiller;
    logger: KbLogger;
    /** File storing cold-session archive routing ids. Defaults to ~/.dsh/kb/pending-archives.json. */
    pendingArchivesPath?: string;
    now?: () => number;
}
/**
 * Archive -> distill -> keep hidden / restore on failure.
 *
 * DSH 0.4.0-rc.1 commits the archive write before `workspace/session-archived`
 * is dispatched (the pre-archive `workspace/session-activity` hook can only
 * refuse the archive, not defer distillation) and offers no pre-archive
 * interception point. This orchestration
 * therefore runs as a compensating follow-up: a successful distillation keeps
 * the session archived, while a failed one calls the official
 * `workspaceRegistry.unarchiveSession()` so the session returns to the list for
 * inspection. `workspace/session-archived` is admitted inside the registry's
 * write queue, so the listener persists a `queued` marker and returns
 * immediately; all reads, model calls and writes run in the owned background
 * queue. A pending marker is resumed after a plugin reload or restart.
 */
export declare class KbLifecycle {
    private readonly ctx;
    private readonly config;
    private readonly router;
    private readonly stores;
    private readonly distiller;
    private readonly logger;
    private readonly now;
    private readonly abort;
    private readonly pending;
    private readonly claimed;
    private readonly running;
    private readonly unarchiveRequested;
    private readonly rerunRequested;
    private readonly pendingRouting;
    private readonly pendingRoutingFile;
    private active;
    private unloading;
    constructor(deps: LifecycleDeps);
    private loadPendingRouting;
    private persistPendingRouting;
    private markPendingRouting;
    private clearPendingRouting;
    register(): void;
    /** Synchronous admission from the archive event: persist a marker, then return immediately. */
    private onArchived;
    private onUnarchiving;
    private findHeader;
    private resolveVaultSync;
    private enqueue;
    private pump;
    private isArchiveEventUnloading;
    private process;
    private findStateAcrossStores;
    /**
     * Close a queued/distilling marker left by an earlier vault selection after
     * the workspace was switched to "No knowledge base". The Session stays
     * archived; closing the marker keeps a later resumePending() from retrying a
     * job that must not run for an unbound workspace.
     */
    private closeOrphanedPendingState;
    /**
     * Resume queued/distilling markers left by a crash, reload, or shutdown.
     * A marker whose session is no longer archived is closed instead of retried.
     */
    resumePending(): Promise<void>;
    dispose(): Promise<void>;
}
