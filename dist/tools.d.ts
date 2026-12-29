import type { Context } from '@deepseek-ai/cordis';
import type { ResolvedConfig } from './config.js';
import type { KbRouter } from './kb-router.js';
import type { KbStore } from './kb-store.js';
import type { KbLogger } from './kb-distill.js';
export interface ToolDeps {
    ctx: Context;
    config: ResolvedConfig;
    router: KbRouter;
    stores: ReadonlyMap<string, KbStore>;
    logger: KbLogger;
}
export declare function registerTools(deps: ToolDeps): void;
