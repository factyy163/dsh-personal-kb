import Schema from '@deepseek-ai/schemastery';
export type DistillMode = 'auto' | 'llm' | 'rule';
export type DistillModelMode = 'follow' | 'fixed';
/** Vault names may use any Unicode letter/number (including Chinese), ".", "_" or "-". */
export declare const VAULT_ID_PATTERN: RegExp;
export interface VaultConfig {
    /** Stable name/identifier used in prompts, tools and the database. Supports Chinese and other Unicode letters. */
    id: string;
    /** Directory holding the vault's SQLite database. `~` expands to the user's home. */
    path: string;
    /** Workspace path prefixes routed to this vault. The longest matching prefix wins. */
    match: string[];
    /** Fallback vault when no prefix matches. At most one vault may be the default. */
    default: boolean;
}
export interface RecallConfig {
    enabled: boolean;
    limit: number;
    minConfidence: number;
    maxContentChars: number;
    maxTotalChars: number;
    maxQueryChars: number;
}
export interface DistillConfig {
    mode: DistillMode;
    /**
     * Where the extraction model comes from:
     * - `follow`: the archived session's last request route (falling back to the DSH default model)
     * - `fixed`: `provider`/`model`, regardless of the archived session
     *
     * Optional on input so profiles written before this field existed keep working:
     * `resolveConfig()` infers `fixed` when a provider/model pair is present and `follow` otherwise.
     */
    modelMode?: DistillModelMode;
    /** Fixed extraction route. Required in fixed mode; retained but ignored in follow mode. */
    provider: string;
    model: string;
    maxTokens: number;
    temperature: number;
    /** Explicit reasoning effort for the extraction call; empty lets the plugin pick the model's lowest offered level. */
    reasoningEffort: string;
    timeoutMs: number;
    concurrency: number;
    /** Candidates below this confidence enter the pending pool instead of active recall. */
    minConfidence: number;
    maxItems: number;
    maxTranscriptChars: number;
    maxMessageChars: number;
    /** Token-cosine threshold above which a new candidate reinforces an existing entry. */
    dedupSimilarity: number;
    /** In auto mode, use rule extraction when no LLM route exists or the LLM call fails. */
    fallbackToRules: boolean;
}
export interface Config {
    vaults: VaultConfig[];
    recall: RecallConfig;
    distill: DistillConfig;
    /** JSON file holding per-workspace vault overrides. `~` expands to the home directory. */
    workspaceRoutesPath: string;
}
export type PartialConfig = {
    vaults?: VaultConfig[];
    recall?: Partial<RecallConfig>;
    distill?: Partial<DistillConfig>;
};
export interface ResolvedConfig {
    vaults: VaultConfig[];
    recall: RecallConfig;
    distill: ResolvedDistillConfig;
}
export interface ResolvedDistillConfig extends Omit<DistillConfig, 'modelMode'> {
    modelMode: DistillModelMode;
}
export declare const DEFAULT_VAULTS: VaultConfig[];
export declare const DEFAULT_RECALL: RecallConfig;
export declare const DEFAULT_DISTILL: ResolvedDistillConfig;
export declare const DEFAULT_WORKSPACE_ROUTES_PATH = "~/.dsh/kb/workspace-vaults.json";
/** Schemastery schema consumed by the DSH loader. Cross-field checks run in {@link resolveConfig}. */
export declare const Config: Schema<Config>;
/** Expand a leading `~` and resolve against the current directory. */
export declare function expandPath(value: string): string;
/** Validate cross-field constraints and materialize every default once at plugin load. */
export declare function resolveConfig(input?: PartialConfig): ResolvedConfig;
