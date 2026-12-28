import type { Context } from '@deepseek-ai/cordis';
import type { RecallConfig } from './config.js';
import type { KbRouter } from './kb-router.js';
import type { SearchHit } from './kb-store.js';
import type { KbStore } from './kb-store.js';
import type { KbLogger } from './kb-distill.js';
export interface RecallSnapshot {
    sessionId: string;
    vaultId: string;
    query: string;
    hitCount: number;
    text: string;
    at: number;
}
export interface RecallServiceDeps {
    ctx: Context;
    config: RecallConfig;
    router: KbRouter;
    stores: ReadonlyMap<string, KbStore>;
    logger: KbLogger;
    now?: () => number;
}
declare const RECALL_CONTEXT_NAME = "personal-kb:recall";
declare const RECALL_CONTEXT_ORDER = 850;
/**
 * Format recalled hits as a compact, bounded reference block. The block is
 * labelled as reference data and safe to place in a `<system-reminder>`.
 */
export declare function formatRecall(vaultId: string, hits: readonly SearchHit[], config: Pick<RecallConfig, 'maxContentChars' | 'maxTotalChars'>): string;
/**
 * Turns each new human input into a vault query during `agent/pre-step`.
 * The search is synchronous; the resulting text is cached by session id and
 * read by the synchronous `systemPrompt.context` callback after pre-step.
 */
export declare class RecallService {
    private readonly ctx;
    private readonly config;
    private readonly router;
    private readonly stores;
    private readonly logger;
    private readonly now;
    private readonly cache;
    constructor(deps: RecallServiceDeps);
    register(): void;
    private prepare;
    getSnapshot(sessionId: string): RecallSnapshot | undefined;
    clear(sessionId?: string): void;
}
export { RECALL_CONTEXT_NAME, RECALL_CONTEXT_ORDER };
