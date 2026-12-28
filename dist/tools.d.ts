import type { Context } from '@deepseek-ai/cordis';
import type { ResolvedConfig } from './config.js';
import type { KbRouter } from './kb-router.js';
import type { KbStore } from './kb-store.js';
import type { KbLogger } from './kb-distill.js';
import type { DailyService } from './kb-daily.js';
export interface ToolDeps {
    ctx: Context;
    config: ResolvedConfig;
    router: KbRouter;
    stores: ReadonlyMap<string, KbStore>;
    daily: DailyService;
    logger: KbLogger;
}
export declare function registerTools(deps: ToolDeps): void;
