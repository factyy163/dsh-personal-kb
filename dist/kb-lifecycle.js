import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { truncateCharacters } from './kb-distill.js';
function errorMessage(error) {
    return truncateCharacters(error instanceof Error ? error.message : String(error), 500);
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
export class KbLifecycle {
    ctx;
    config;
    router;
    stores;
    distiller;
    logger;
    now;
    abort = new AbortController();
    pending = [];
    claimed = new Set();
    running = new Set();
    unarchiveRequested = new Set();
    rerunRequested = new Set();
    pendingRouting = new Set();
    pendingRoutingFile;
    active = 0;
    unloading = false;
    constructor(deps) {
        this.ctx = deps.ctx;
        this.config = deps.config;
        this.router = deps.router;
        this.stores = deps.stores;
        this.distiller = deps.distiller;
        this.logger = deps.logger;
        this.now = deps.now ?? Date.now;
        // Cold sessions with no live handle or workspace header cannot be routed
        // synchronously. Persist their ids so a reload/restart can finish routing
        // from readSession().session.cwd instead of losing the archive event.
        this.pendingRoutingFile = deps.pendingArchivesPath
            ?? path.join(homedir(), '.dsh', 'kb', 'pending-archives.json');
        this.loadPendingRouting();
    }
    loadPendingRouting() {
        try {
            const parsed = JSON.parse(readFileSync(this.pendingRoutingFile, 'utf8'));
            if (!Array.isArray(parsed.sessions))
                return;
            for (const item of parsed.sessions) {
                if (typeof item === 'string' && item !== '')
                    this.pendingRouting.add(item);
            }
        }
        catch {
            // No file yet or malformed: start with an empty deferred-routing set.
        }
    }
    persistPendingRouting() {
        try {
            mkdirSync(path.dirname(this.pendingRoutingFile), { recursive: true });
            const temp = `${this.pendingRoutingFile}.${process.pid}.${Date.now()}.tmp`;
            writeFileSync(temp, JSON.stringify({ sessions: [...this.pendingRouting].sort() }, null, 2), 'utf8');
            try {
                renameSync(temp, this.pendingRoutingFile);
            }
            catch (error) {
                try {
                    unlinkSync(temp);
                }
                catch {
                    // Preserve the rename failure.
                }
                throw error;
            }
        }
        catch (error) {
            this.logger.warn(`personal-kb: could not persist pending archive routing: ${errorMessage(error)}`);
        }
    }
    markPendingRouting(sessionId) {
        if (this.pendingRouting.has(sessionId))
            return;
        this.pendingRouting.add(sessionId);
        this.persistPendingRouting();
    }
    clearPendingRouting(sessionId) {
        if (this.pendingRouting.delete(sessionId))
            this.persistPendingRouting();
    }
    register() {
        this.ctx.on('workspace/session-archived', (request) => {
            this.onArchived(request.sessionId);
        });
        this.ctx.on('workspace/session-unarchiving', (request) => {
            this.onUnarchiving(request.sessionId);
        });
    }
    /** Synchronous admission from the archive event: persist a marker, then return immediately. */
    onArchived(sessionId) {
        if (this.unloading)
            return;
        try {
            this.unarchiveRequested.delete(sessionId);
            if (!this.ctx.workspaceRegistry.archivedSessionIds.includes(sessionId))
                return;
            // The task may still be waiting in the pending queue (not started).
            // Unarchiving changed its marker to `unarchived`; re-archiving should put
            // it back to `queued` and let the existing pending task read the latest
            // snapshot once. Only a task that is already running needs a rerun flag.
            const queuedItem = this.pending.find(item => item.sessionId === sessionId);
            if (queuedItem !== undefined) {
                this.rerunRequested.delete(sessionId);
                const resolvedQueued = this.resolveVaultSync(sessionId, queuedItem.preferredVaultId);
                if (resolvedQueued !== null) {
                    this.clearPendingRouting(sessionId);
                    resolvedQueued.store.setSessionState(sessionId, 'queued', {
                        error: null,
                        runId: null,
                        startedAt: null,
                        finishedAt: null,
                    });
                }
                else if (this.router.hasWorkspace(sessionId)) {
                    this.clearPendingRouting(sessionId);
                    this.closeOrphanedPendingState(sessionId);
                }
                else if (this.config.vaults.length > 0) {
                    this.markPendingRouting(sessionId);
                }
                return;
            }
            // A new archive arrived while a job for this session is still running
            // (for example unarchive -> new archive during an LLM call). Remember to
            // run one more distillation after the current job releases the session.
            if (this.claimed.has(sessionId)) {
                this.rerunRequested.add(sessionId);
                return;
            }
            this.rerunRequested.delete(sessionId);
            const resolved = this.resolveVaultSync(sessionId);
            if (resolved === null) {
                if (this.router.hasWorkspace(sessionId)) {
                    this.clearPendingRouting(sessionId);
                    this.closeOrphanedPendingState(sessionId);
                    this.logger.debug?.(`personal-kb: archived session ${sessionId} belongs to a workspace with no knowledge base; leaving it untouched`);
                    return;
                }
                if (this.config.vaults.length === 0) {
                    this.logger.debug?.(`personal-kb: archived session ${sessionId} has no vault binding; leaving it untouched`);
                    return;
                }
                // Cold, ungrouped sessions may be absent from both the live store and
                // workspace headers. Defer routing to the background job, where
                // readSession() supplies the immutable header.cwd before we choose a vault.
                this.markPendingRouting(sessionId);
                this.enqueue({ sessionId });
                return;
            }
            this.clearPendingRouting(sessionId);
            resolved.store.setSessionState(sessionId, 'queued', {
                error: null,
                runId: null,
                itemCount: null,
                startedAt: null,
                finishedAt: null,
            });
            this.enqueue({ sessionId, preferredVaultId: resolved.vault.id });
        }
        catch (error) {
            this.logger.warn(`personal-kb: could not admit archive follow-up for ${sessionId}: ${errorMessage(error)}`);
        }
    }
    onUnarchiving(sessionId) {
        if (this.unloading)
            return;
        try {
            this.rerunRequested.delete(sessionId);
            this.clearPendingRouting(sessionId);
            // Only an in-flight/queued job needs a cancellation flag; a completed
            // archived session just gets its state closed below.
            if (this.claimed.has(sessionId))
                this.unarchiveRequested.add(sessionId);
            for (const store of this.stores.values()) {
                const existing = store.getSessionState(sessionId);
                if (existing?.state === 'queued') {
                    store.setSessionState(sessionId, 'unarchived', { error: null, finishedAt: this.now() });
                }
                else if (existing?.state === 'archived' && !this.claimed.has(sessionId)) {
                    store.setSessionState(sessionId, 'unarchived', { error: null, finishedAt: this.now() });
                }
            }
        }
        catch (error) {
            this.logger.warn(`personal-kb: could not record unarchive for ${sessionId}: ${errorMessage(error)}`);
        }
    }
    findHeader(sessionId) {
        const live = this.ctx.get('sessions')?.get(sessionId);
        if (live !== undefined)
            return live.header;
        try {
            for (const workspace of this.ctx.workspaceRegistry.list()) {
                for (const header of workspace.getSessionHeaders()) {
                    if (header.id === sessionId)
                        return header;
                }
            }
        }
        catch (error) {
            this.logger.debug?.(`personal-kb: header lookup failed for ${sessionId}: ${errorMessage(error)}`);
        }
        return undefined;
    }
    resolveVaultSync(sessionId, preferredVaultId) {
        // A workspace selection (or an existing pin derived from it) wins, including
        // when the session has no cwd available here. A workspace without a
        // selection has no knowledge base at all; never reuse a stale queued job's
        // preferred vault or fall back to path rules for it.
        const routed = this.router.resolveForSession(sessionId);
        if (routed !== null) {
            const store = this.stores.get(routed.id);
            if (store !== undefined)
                return { vault: routed, store };
        }
        if (this.router.hasWorkspace(sessionId))
            return null;
        if (preferredVaultId !== undefined) {
            const preferredVault = this.router.getVault(preferredVaultId);
            const preferredStore = this.stores.get(preferredVaultId);
            if (preferredVault !== undefined && preferredStore !== undefined) {
                return { vault: preferredVault, store: preferredStore };
            }
        }
        const header = this.findHeader(sessionId);
        if (header?.cwd === undefined)
            return null;
        const vault = this.router.resolveForSession(sessionId, header.cwd);
        if (vault === null)
            return null;
        const store = this.stores.get(vault.id);
        return store === undefined ? null : { vault, store };
    }
    enqueue(item) {
        if (this.unloading)
            return;
        if (this.claimed.has(item.sessionId))
            return;
        this.claimed.add(item.sessionId);
        this.pending.push(item);
        this.pump();
    }
    pump() {
        while (!this.unloading && this.active < this.config.distill.concurrency && this.pending.length > 0) {
            const item = this.pending.shift();
            if (this.unarchiveRequested.has(item.sessionId)) {
                // The user already asked to restore this session; do not start a
                // queued job while the archive removal is still being committed.
                this.claimed.delete(item.sessionId);
                this.unarchiveRequested.delete(item.sessionId);
                this.clearPendingRouting(item.sessionId);
                continue;
            }
            this.active += 1;
            const task = this.process(item).catch((error) => {
                this.logger.error(`personal-kb: uncaught distillation error for ${item.sessionId}: ${errorMessage(error)}`);
            }).finally(() => {
                this.running.delete(task);
                this.claimed.delete(item.sessionId);
                this.unarchiveRequested.delete(item.sessionId);
                this.active -= 1;
                let queuedRerun = false;
                if (!this.unloading && this.rerunRequested.has(item.sessionId)) {
                    this.rerunRequested.delete(item.sessionId);
                    try {
                        if (this.ctx.workspaceRegistry.archivedSessionIds.includes(item.sessionId)) {
                            const rapid = this.resolveVaultSync(item.sessionId, item.preferredVaultId);
                            if (rapid === null) {
                                if (this.router.hasWorkspace(item.sessionId)) {
                                    this.clearPendingRouting(item.sessionId);
                                    this.closeOrphanedPendingState(item.sessionId);
                                }
                                else {
                                    this.markPendingRouting(item.sessionId);
                                    this.enqueue({ sessionId: item.sessionId });
                                    queuedRerun = true;
                                }
                            }
                            else {
                                this.clearPendingRouting(item.sessionId);
                                rapid.store.setSessionState(item.sessionId, 'queued', {
                                    error: null,
                                    runId: null,
                                    itemCount: null,
                                    startedAt: null,
                                    finishedAt: null,
                                });
                                this.enqueue({ sessionId: item.sessionId, preferredVaultId: rapid.vault.id });
                                queuedRerun = true;
                            }
                        }
                        else {
                            this.clearPendingRouting(item.sessionId);
                            this.closeOrphanedPendingState(item.sessionId);
                        }
                    }
                    catch (error) {
                        this.logger.warn(`personal-kb: could not enqueue rerun for ${item.sessionId}: ${errorMessage(error)}`);
                    }
                }
                if (!queuedRerun)
                    this.pump();
            });
            this.running.add(task);
        }
    }
    isArchiveEventUnloading() {
        return this.unloading || this.abort.signal.aborted;
    }
    async process(item) {
        const { sessionId } = item;
        let resolved = null;
        let prefetched;
        let runId = null;
        let lastSeq = null;
        try {
            if (this.isArchiveEventUnloading())
                return;
            if (this.unarchiveRequested.has(sessionId)) {
                const known = this.findStateAcrossStores(sessionId);
                known?.store.setSessionState(sessionId, 'unarchived', { error: null, finishedAt: this.now() });
                this.clearPendingRouting(sessionId);
                return;
            }
            if (!this.ctx.workspaceRegistry.archivedSessionIds.includes(sessionId)) {
                const known = this.findStateAcrossStores(sessionId);
                known?.store.setSessionState(sessionId, 'unarchived', { error: null, finishedAt: this.now() });
                this.clearPendingRouting(sessionId);
                return;
            }
            resolved = this.resolveVaultSync(sessionId, item.preferredVaultId);
            if (resolved === null && this.router.hasWorkspace(sessionId)) {
                this.clearPendingRouting(sessionId);
                this.closeOrphanedPendingState(sessionId);
                this.logger.debug?.(`personal-kb: archived session ${sessionId} belongs to a workspace with no knowledge base; leaving it untouched`);
                return;
            }
            if (resolved === null) {
                prefetched = await this.ctx.sessionQuery.readSession(sessionId);
                if (this.isArchiveEventUnloading())
                    throw new Error('plugin unloading during distillation');
                const vault = this.router.resolveForSession(sessionId, prefetched.session.cwd);
                const store = vault === null ? undefined : this.stores.get(vault.id);
                if (vault === null || store === undefined) {
                    this.closeOrphanedPendingState(sessionId);
                    this.logger.debug?.(`personal-kb: archived session ${sessionId} has no vault binding; leaving it untouched`);
                    this.clearPendingRouting(sessionId);
                    return;
                }
                resolved = { vault, store };
            }
            const startedAt = this.now();
            resolved.store.setSessionState(sessionId, 'distilling', {
                error: null,
                runId: null,
                startedAt,
                finishedAt: null,
            });
            runId = resolved.store.beginDistillRun({ sessionId, startedAt });
            resolved.store.setSessionState(sessionId, 'distilling', { runId, startedAt });
            this.clearPendingRouting(sessionId);
            const snapshot = prefetched ?? await this.ctx.sessionQuery.readSession(sessionId);
            if (this.isArchiveEventUnloading())
                throw new Error('plugin unloading during distillation');
            lastSeq = snapshot.events.length === 0 ? -1 : Number(snapshot.events[snapshot.events.length - 1]?.seq ?? -1);
            resolved.store.setSessionState(sessionId, 'distilling', { lastSeq });
            const outcome = await this.distiller.distill({
                snapshot,
                store: resolved.store,
                sessionId,
                signal: this.abort.signal,
            });
            const finishedAt = this.now();
            resolved.store.markDistilled(finishedAt);
            const stillArchived = !this.unarchiveRequested.has(sessionId)
                && this.ctx.workspaceRegistry.archivedSessionIds.includes(sessionId);
            const finalState = stillArchived ? 'archived' : 'unarchived';
            const itemCount = outcome.stats.inserted + outcome.stats.merged + outcome.stats.promoted;
            resolved.store.setSessionState(sessionId, finalState, {
                error: null,
                runId,
                lastSeq,
                itemCount,
                finishedAt,
            });
            resolved.store.finishDistillRun(runId, {
                finishedAt,
                state: 'success',
                ...outcome.stats,
                mode: outcome.mode,
                route: outcome.route,
                error: null,
            });
            this.logger.info(`personal-kb: distilled ${sessionId} -> vault ${resolved.vault.id} [${outcome.mode}] `
                + `+${outcome.stats.inserted} new, ${outcome.stats.merged} merged, ${outcome.stats.promoted} promoted, ${outcome.stats.pending} pending`
                + (outcome.fallbackReason === undefined ? '' : ` (fallback: ${outcome.fallbackReason})`));
        }
        catch (error) {
            if (resolved === null) {
                const message = errorMessage(error);
                this.logger.warn(`personal-kb: distillation failed before vault resolution for ${sessionId}: ${message}`);
                let retryRouting = false;
                if (!this.isArchiveEventUnloading() && !this.unarchiveRequested.has(sessionId)) {
                    // The session is archived (checked before resolution) but we could not
                    // read it to determine its vault. Restore visibility rather than
                    // leaving a possibly failed archive silently hidden.
                    try {
                        if (this.ctx.workspaceRegistry.archivedSessionIds.includes(sessionId)) {
                            await this.ctx.workspaceRegistry.unarchiveSession(sessionId);
                            this.logger.info(`personal-kb: restored ${sessionId} after cold-session read failure`);
                        }
                    }
                    catch (restoreError) {
                        retryRouting = true;
                        this.logger.error(`personal-kb: failed to unarchive ${sessionId} after cold-session read failure: ${errorMessage(restoreError)}`);
                    }
                }
                // On plugin unload the deferred marker must survive so the next load
                // can resume cold-session routing. Every non-unload outcome either
                // restored visibility or resolved/abandoned the route, so it clears.
                if (!retryRouting && !this.isArchiveEventUnloading())
                    this.clearPendingRouting(sessionId);
                return;
            }
            const store = resolved.store;
            const finishedAt = this.now();
            if (this.isArchiveEventUnloading()) {
                if (runId !== null) {
                    try {
                        store.finishDistillRun(runId, { finishedAt, state: 'aborted', error: 'plugin unloading; queued for resume' });
                    }
                    catch {
                        // Best-effort bookkeeping during teardown.
                    }
                }
                try {
                    store.setSessionState(sessionId, 'queued', {
                        error: null,
                        runId: null,
                        startedAt: null,
                        finishedAt: null,
                        ...(lastSeq === null ? {} : { lastSeq }),
                    });
                }
                catch {
                    // The queued marker written in onArchived already allows a later resume.
                }
                return;
            }
            const message = errorMessage(error);
            this.logger.warn(`personal-kb: distillation failed for archived session ${sessionId} (vault ${resolved.vault.id}): ${message}`);
            try {
                if (runId !== null) {
                    store.finishDistillRun(runId, {
                        finishedAt,
                        state: 'failed',
                        error: message,
                    });
                }
                store.setSessionState(sessionId, 'distill_failed', {
                    error: message,
                    runId,
                    finishedAt,
                    ...(lastSeq === null ? {} : { lastSeq }),
                });
            }
            catch (bookkeepingError) {
                this.logger.error(`personal-kb: could not record failure for ${sessionId}: ${errorMessage(bookkeepingError)}`);
            }
            // Compensation: a failed distillation must not leave the session hidden.
            try {
                if (!this.unarchiveRequested.has(sessionId)
                    && this.ctx.workspaceRegistry.archivedSessionIds.includes(sessionId)) {
                    await this.ctx.workspaceRegistry.unarchiveSession(sessionId);
                    this.logger.info(`personal-kb: restored ${sessionId} to the session list after distillation failure`);
                }
            }
            catch (restoreError) {
                this.logger.error(`personal-kb: failed to unarchive ${sessionId} after distillation failure: ${errorMessage(restoreError)}`);
            }
        }
    }
    findStateAcrossStores(sessionId) {
        for (const [vaultId, store] of this.stores) {
            if (store.getSessionState(sessionId) !== undefined)
                return { vaultId, store };
        }
        return undefined;
    }
    /**
     * Close a queued/distilling marker left by an earlier vault selection after
     * the workspace was switched to "No knowledge base". The Session stays
     * archived; closing the marker keeps a later resumePending() from retrying a
     * job that must not run for an unbound workspace.
     */
    closeOrphanedPendingState(sessionId) {
        const known = this.findStateAcrossStores(sessionId);
        if (known === undefined)
            return;
        const existing = known.store.getSessionState(sessionId);
        if (existing === undefined || (existing.state !== 'queued' && existing.state !== 'distilling'))
            return;
        try {
            known.store.setSessionState(sessionId, 'unarchived', {
                error: null,
                runId: null,
                itemCount: null,
                startedAt: null,
                finishedAt: this.now(),
            });
        }
        catch (error) {
            this.logger.warn(`personal-kb: could not close stale distillation state for ${sessionId}: ${errorMessage(error)}`);
        }
    }
    /**
     * Resume queued/distilling markers left by a crash, reload, or shutdown.
     * A marker whose session is no longer archived is closed instead of retried.
     */
    async resumePending() {
        if (this.unloading)
            return;
        let archived;
        try {
            archived = this.ctx.workspaceRegistry.archivedSessionIds;
        }
        catch (error) {
            this.logger.warn(`personal-kb: cannot read archive set while resuming: ${errorMessage(error)}`);
            return;
        }
        const archivedSet = new Set(archived);
        for (const [vaultId, store] of this.stores) {
            let states;
            try {
                states = store.listPendingSessionStates();
            }
            catch (error) {
                this.logger.warn(`personal-kb: cannot list pending distillations for vault ${vaultId}: ${errorMessage(error)}`);
                continue;
            }
            for (const state of states) {
                if (this.unloading)
                    return;
                if (!archivedSet.has(state.sessionId)) {
                    try {
                        store.setSessionState(state.sessionId, 'unarchived', { error: null, finishedAt: this.now() });
                    }
                    catch (error) {
                        this.logger.warn(`personal-kb: could not close stale marker ${state.sessionId}: ${errorMessage(error)}`);
                    }
                    continue;
                }
                if (this.router.getVault(vaultId) === undefined) {
                    this.logger.warn(`personal-kb: pending distillation ${state.sessionId} refers to removed vault ${vaultId}`);
                    continue;
                }
                this.enqueue({ sessionId: state.sessionId, preferredVaultId: vaultId });
            }
        }
        // Cold sessions awaiting routing were persisted outside the per-vault
        // state table because their vault is not known yet. Route them from the
        // snapshot's immutable cwd. Skip ids already picked up from a store marker.
        for (const sessionId of [...this.pendingRouting]) {
            if (this.unloading)
                return;
            if (!archivedSet.has(sessionId)) {
                this.clearPendingRouting(sessionId);
                continue;
            }
            if (!this.claimed.has(sessionId))
                this.enqueue({ sessionId });
        }
        // A failed distillation normally restored visibility immediately. If that
        // compensating unarchive also failed (or the process died before it ran),
        // retry the restore for still-archived failed sessions without re-running
        // the failed extraction itself.
        for (const store of this.stores.values()) {
            let failedStates;
            try {
                failedStates = store.listSessionStates(['distill_failed']);
            }
            catch (error) {
                this.logger.warn(`personal-kb: cannot list failed distillations: ${errorMessage(error)}`);
                continue;
            }
            for (const state of failedStates) {
                if (this.unloading)
                    return;
                if (!archivedSet.has(state.sessionId) || this.claimed.has(state.sessionId))
                    continue;
                try {
                    await this.ctx.workspaceRegistry.unarchiveSession(state.sessionId);
                    this.logger.info(`personal-kb: retried restoring ${state.sessionId} after an earlier failed distillation`);
                }
                catch (error) {
                    this.logger.warn(`personal-kb: retry restore failed for ${state.sessionId}: ${errorMessage(error)}`);
                }
            }
        }
    }
    async dispose() {
        if (this.unloading)
            return;
        this.unloading = true;
        this.abort.abort(new Error('personal-kb plugin unloading'));
        this.pending.length = 0;
        // Tasks dropped here already have a `queued` marker from onArchived; the
        // next load's resumePending() picks them up. Active tasks observe abort and
        // write their own queued marker in process()'s catch block.
        await Promise.allSettled([...this.running]);
    }
}
//# sourceMappingURL=kb-lifecycle.js.map