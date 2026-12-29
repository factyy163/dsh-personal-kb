import path from 'node:path';
import './dsh-augments.js';
import { Config as ConfigSchema, DEFAULT_WORKSPACE_ROUTES_PATH, expandPath, resolveConfig, } from './config.js';
import { KbRouter } from './kb-router.js';
import { KbStore } from './kb-store.js';
import { KbDistiller } from './kb-distill.js';
import { RecallService } from './kb-recall.js';
import { KbLifecycle } from './kb-lifecycle.js';
import { installSettingsRpc } from './kb-settings.js';
import { VaultSummaryService } from './kb-summary.js';
import { createWorkspaceVaultAdapter, WorkspaceVaultStore, workspaceIdOfSession, } from './kb-workspace-routes.js';
import { registerTools } from './tools.js';
export { ConfigSchema as Config };
export const name = 'personal-kb';
/**
 * Required Host services. `llm` is deliberately optional (read through
 * `ctx.get`): without it, auto/rule distillation still works.
 */
export const inject = ['tools', 'systemPrompt', 'sessionQuery', 'workspaceRegistry'];
/**
 * Follow-mode fallback for archived sessions with no model request in their log.
 * The DSH default model is what a new conversation would use.
 */
function readDefaultRoute(ctx) {
    try {
        const service = ctx.get('agentDefaultModel');
        const selection = service?.currentSelection?.();
        if (selection !== undefined
            && typeof selection.provider === 'string'
            && typeof selection.model === 'string'
            && selection.provider !== ''
            && selection.model !== '') {
            return { provider: selection.provider, model: selection.model };
        }
    }
    catch {
        // The default-model service is optional; fall back to rule extraction.
    }
    return undefined;
}
export function apply(ctx, config) {
    const cfg = resolveConfig(config ?? {});
    const logger = ctx.logger;
    const stores = new Map();
    let summaries;
    const refreshSummary = (vaultId) => {
        try {
            summaries?.sync(vaultId);
        }
        catch (error) {
            logger.warn(`personal-kb: could not refresh summary for vault ${vaultId}: ${error instanceof Error ? error.message : String(error)}`);
        }
    };
    try {
        for (const vault of cfg.vaults) {
            stores.set(vault.id, new KbStore(vault.id, path.join(vault.path, 'kb.sqlite'), {
                onChange: () => refreshSummary(vault.id),
            }));
        }
    }
    catch (error) {
        for (const store of stores.values())
            store.close();
        throw error;
    }
    // Each vault's human-readable summary.md is derived from SQLite and is
    // refreshed at startup and after every knowledge/meta change.
    summaries = new VaultSummaryService({ vaults: cfg.vaults, stores, logger });
    summaries.syncAll();
    // A renamed vault keeps its data directory; KbStore adopts the previous
    // vault id from that database, and existing workspace selections follow it.
    const renamedVaultIds = new Map();
    const ambiguousRenames = new Set();
    for (const store of stores.values()) {
        const previousId = store.adoptedVaultId;
        if (previousId === undefined || ambiguousRenames.has(previousId))
            continue;
        const existing = renamedVaultIds.get(previousId);
        if (existing === undefined) {
            renamedVaultIds.set(previousId, store.vaultId);
        }
        else if (existing !== store.vaultId) {
            renamedVaultIds.delete(previousId);
            ambiguousRenames.add(previousId);
        }
    }
    const workspaceRoutesPath = typeof config?.workspaceRoutesPath === 'string' && config.workspaceRoutesPath.trim() !== ''
        ? config.workspaceRoutesPath.trim()
        : DEFAULT_WORKSPACE_ROUTES_PATH;
    const workspaceVaults = new WorkspaceVaultStore({
        filePath: expandPath(workspaceRoutesPath),
        vaultIds: cfg.vaults.map(vault => vault.id),
        logger,
        renamedVaultIds,
    });
    // Cold-session archive routing lives beside the workspace routing file, so
    // the default location stays ~/.dsh/kb/pending-archives.json.
    const pendingArchivesPath = path.join(path.dirname(expandPath(workspaceRoutesPath)), 'pending-archives.json');
    const registry = ctx.workspaceRegistry;
    const router = new KbRouter(cfg.vaults, {
        workspaceOf: sessionId => workspaceIdOfSession(registry, sessionId),
        getWorkspaceVault: workspaceId => workspaceVaults.get(workspaceId),
    });
    const distiller = new KbDistiller({
        config: cfg.distill,
        getLlm: () => ctx.get('llm'),
        getDefaultRoute: () => readDefaultRoute(ctx),
        logger,
    });
    const lifecycle = new KbLifecycle({
        ctx,
        config: cfg,
        router,
        stores,
        distiller,
        logger,
        pendingArchivesPath,
    });
    const recall = new RecallService({
        ctx,
        config: cfg.recall,
        router,
        stores,
        logger,
    });
    const workspaceVaultAdapter = createWorkspaceVaultAdapter({
        store: workspaceVaults,
        registry,
        vaults: () => cfg.vaults.map(vault => ({ id: vault.id, path: vault.path, default: vault.default })),
        onChanged: (workspaceId) => {
            // Workspace overrides apply immediately: drop pinned routes and cached
            // recall snapshots so the next resolution uses the newly selected vault.
            router.invalidateWorkspace(workspaceId);
            recall.clear();
        },
    });
    ctx.effect(() => async () => {
        await lifecycle.dispose();
        recall.clear();
        for (const store of stores.values()) {
            try {
                store.close();
            }
            catch (error) {
                logger.warn(`personal-kb: failed to close vault ${store.vaultId}: ${error instanceof Error ? error.message : String(error)}`);
            }
        }
    });
    registerTools({
        ctx,
        config: cfg,
        router,
        stores,
        logger,
    });
    recall.register();
    lifecycle.register();
    installSettingsRpc(ctx, () => cfg, logger, {
        workspaceVaults: workspaceVaultAdapter,
        vaultInspector: summaries,
    });
    void lifecycle.resumePending().catch((error) => {
        logger.warn(`personal-kb: pending archive resume failed: ${error instanceof Error ? error.message : String(error)}`);
    });
    const vaultSummary = cfg.vaults.length === 0
        ? 'no vaults configured'
        : cfg.vaults.map(vault => `${vault.id} -> ${vault.path}`).join(', ');
    logger.info(`personal-kb: loaded (${vaultSummary}; distill=${cfg.distill.mode})`);
    if (renamedVaultIds.size > 0) {
        const renames = [...renamedVaultIds].map(([previousId, currentId]) => `${previousId} -> ${currentId}`).join(', ');
        logger.info(`personal-kb: adopted renamed vault ids (${renames})`);
    }
}
//# sourceMappingURL=index.js.map