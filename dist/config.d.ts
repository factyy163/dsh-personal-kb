import Schema from '@deepseek-ai/schemastery';
export type DistillMode = 'auto' | 'llm' | 'rule';
export interface VaultConfig {
    /** Stable identifier used in prompts, reports and the database. */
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
    /** Fixed extraction route. Leave both empty to use the archived session's last request route. */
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
export interface DailyConfig {
    enabled: boolean;
    hour: number;
    minute: number;
    runOnStartupIfDue: boolean;
    reportDir: string;
    lookbackDays: number;
    mergeSimilarity: number;
    staleDays: number;
    lowConfidence: number;
    conflictSimilarity: number;
    maxSuggestions: number;
    checkVersions: boolean;
    watchPackages: string[];
    versionTimeoutMs: number;
}
export interface Config {
    vaults: VaultConfig[];
    recall: RecallConfig;
    distill: DistillConfig;
    daily: DailyConfig;
    /** JSON file holding per-workspace vault overrides. `~` expands to the home directory. */
    workspaceRoutesPath: string;
}
export type PartialConfig = {
    vaults?: VaultConfig[];
    recall?: Partial<RecallConfig>;
    distill?: Partial<DistillConfig>;
    daily?: Partial<DailyConfig>;
};
export interface ResolvedConfig {
    vaults: VaultConfig[];
    recall: RecallConfig;
    distill: DistillConfig;
    daily: DailyConfig;
}
export declare const DEFAULT_VAULTS: VaultConfig[];
export declare const DEFAULT_RECALL: RecallConfig;
export declare const DEFAULT_DISTILL: DistillConfig;
export declare const DEFAULT_DAILY: DailyConfig;
export declare const DEFAULT_WORKSPACE_ROUTES_PATH = "~/.dsh/kb/workspace-vaults.json";
/** Schemastery schema consumed by the DSH loader. Cross-field checks run in {@link resolveConfig}. */
export declare const Config: Schema<Config>;
/** Expand a leading `~` and resolve against the current directory. */
export declare function expandPath(value: string): string;
/** Validate cross-field constraints and materialize every default once at plugin load. */
export declare function resolveConfig(input?: PartialConfig): ResolvedConfig;
