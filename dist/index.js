import path from 'node:path';
import './dsh-augments.js';
import { Config as ConfigSchema, resolveConfig } from './config.js';
import { KbRouter } from './kb-router.js';
import { KbStore } from './kb-store.js';
import { KbDistiller } from './kb-distill.js';
import { RecallService } from './kb-recall.js';
import { DailyScheduler, DailyService } from './kb-daily.js';
import { KbLifecycle } from './kb-lifecycle.js';
import { installSettingsRpc } from './kb-settings.js';
import { registerTools } from './tools.js';
export { ConfigSchema as Config };
export const name = 'personal-kb';
/**
 * Required Host services. `llm` is deliberately optional (read through
 * `ctx.get`): without it, auto/rule distillation still works.
 */
export const inject = ['tools', 'systemPrompt', 'std:timer', 'sessionQuery', 'workspaceRegistry'];
export function apply(ctx, config) {
    const cfg = resolveConfig(config ?? {});
    const logger = ctx.logger;
    const stores = new Map();
    try {
        for (const vault of cfg.vaults) {
            stores.set(vault.id, new KbStore(vault.id, path.join(vault.path, 'kb.sqlite')));
        }
    }
    catch (error) {
        for (const store of stores.values())
            store.close();
        throw error;
    }
    const router = new KbRouter(cfg.vaults);
    const distiller = new KbDistiller({
        config: cfg.distill,
        getLlm: () => ctx.get('llm'),
        logger,
    });
    const lifecycle = new KbLifecycle({
        ctx,
        config: cfg,
        router,
        stores,
        distiller,
        logger,
    });
    const recall = new RecallService({
        ctx,
        config: cfg.recall,
        router,
        stores,
        logger,
    });
    const daily = new DailyService({
        config: cfg,
        router,
        stores,
        logger,
    });
    const scheduler = new DailyScheduler({
        ctx,
        daily,
        config: cfg.daily,
        logger,
    });
    ctx.effect(() => async () => {
        await scheduler.dispose();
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
        daily,
        logger,
    });
    recall.register();
    lifecycle.register();
    scheduler.start();
    installSettingsRpc(ctx, () => cfg, logger);
    void lifecycle.resumePending().catch((error) => {
        logger.warn(`personal-kb: pending archive resume failed: ${error instanceof Error ? error.message : String(error)}`);
    });
    const vaultSummary = cfg.vaults.length === 0
        ? 'no vaults configured'
        : cfg.vaults.map(vault => `${vault.id} -> ${vault.path}`).join(', ');
    logger.info(`personal-kb: loaded (${vaultSummary}; distill=${cfg.distill.mode}, daily=${cfg.daily.enabled ? `${String(cfg.daily.hour).padStart(2, '0')}:${String(cfg.daily.minute).padStart(2, '0')}` : 'off'})`);
}
//# sourceMappingURL=index.js.map