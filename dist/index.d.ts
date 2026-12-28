import type { Context } from '@deepseek-ai/cordis';
import './dsh-augments.js';
import { Config as ConfigSchema, type Config as PersonalKbConfig } from './config.js';
export { ConfigSchema as Config };
export declare const name = "personal-kb";
/**
 * Required Host services. `llm` is deliberately optional (read through
 * `ctx.get`): without it, auto/rule distillation still works.
 */
export declare const inject: readonly ["tools", "systemPrompt", "std:timer", "sessionQuery", "workspaceRegistry"];
export declare function apply(ctx: Context, config: PersonalKbConfig): void;
