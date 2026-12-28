import type { Context } from '@deepseek-ai/cordis';
import type { DailyConfig, ResolvedConfig } from './config.js';
import type { KbRouter } from './kb-router.js';
import type { KbLogger } from './kb-distill.js';
import type { KbStore, KnowledgeEntry } from './kb-store.js';
export interface FetchResponseLike {
    ok: boolean;
    status: number;
    json(): Promise<unknown>;
}
export type FetchLike = (url: string, init?: {
    headers?: Record<string, string>;
    signal?: AbortSignal;
}) => Promise<FetchResponseLike>;
export interface VersionContext {
    profileDirs?: string[];
    dshInstallDir?: string | null;
}
export interface DailyDeps {
    config: ResolvedConfig;
    router: KbRouter;
    stores: ReadonlyMap<string, KbStore>;
    logger: KbLogger;
    now?: () => number;
    fetchImpl?: FetchLike;
    versionContext?: VersionContext;
}
export interface PackageUpdate {
    package: string;
    current: string | null;
    latest: string | null;
    status: 'update-available' | 'up-to-date' | 'unknown-current' | 'error';
    error?: string;
}
export interface MergeSuggestion {
    vaultId: string;
    aId: string;
    aTitle: string;
    aKind: string;
    aConfidence: number;
    bId: string;
    bTitle: string;
    bKind: string;
    bConfidence: number;
    similarity: number;
    keepId: string;
    mergeId: string;
}
export interface StaleSuggestion {
    vaultId: string;
    id: string;
    title: string;
    kind: string;
    status: string;
    confidence: number;
    updatedAt: number;
    daysSinceUpdate: number;
}
export interface ConflictSuggestion {
    vaultId: string;
    factId: string;
    factTitle: string;
    newerId: string;
    newerTitle: string;
    newerKind: string;
    similarity: number;
    reasons: string[];
}
export interface DailySummary {
    vaultCount: number;
    activeEntries: number;
    pendingEntries: number;
    mergeSuggestions: number;
    staleSuggestions: number;
    conflictSuggestions: number;
    checkedPackages: number;
    updatesAvailable: number;
    distillRunsSuccess: number;
    distillRunsFailed: number;
}
export interface DailyReport {
    date: string;
    path: string;
    markdown: string;
    generatedAt: number;
    summary: DailySummary;
}
export interface DailyRunOptions {
    signal?: AbortSignal;
}
type FetchImplementation = FetchLike;
export declare function localDateStamp(timestamp: number): string;
export declare function localDateTime(timestamp: number): string;
interface ParsedVersion {
    numbers: [number, number, number];
    prerelease: string[];
}
export declare function parseSemver(input: string): ParsedVersion | null;
/** SemVer precedence comparison (build metadata ignored). Returns null for invalid input. */
export declare function compareSemver(left: string, right: string): number | null;
/** Best-effort local version lookup for the running DSH and profile-installed packages. */
export declare function detectInstalledVersion(packageName: string, context: VersionContext): string | null;
export declare function checkPackageVersions(packages: readonly string[], context: VersionContext, fetchImpl: FetchImplementation, timeoutMs: number, signal?: AbortSignal): Promise<PackageUpdate[]>;
export declare function buildMergeSuggestions(vaultId: string, active: readonly KnowledgeEntry[], config: Pick<DailyConfig, 'lookbackDays' | 'mergeSimilarity' | 'maxSuggestions'>, now: number): MergeSuggestion[];
export declare function buildStaleSuggestions(vaultId: string, entries: readonly KnowledgeEntry[], config: Pick<DailyConfig, 'staleDays' | 'lowConfidence' | 'maxSuggestions'>, now: number): StaleSuggestion[];
export declare function buildConflictSuggestions(vaultId: string, active: readonly KnowledgeEntry[], config: Pick<DailyConfig, 'lookbackDays' | 'conflictSimilarity' | 'maxSuggestions'>, now: number, skipPairs?: ReadonlySet<string>): ConflictSuggestion[];
export declare class DailyService {
    private readonly config;
    private readonly stores;
    private readonly logger;
    private readonly now;
    private readonly fetchImpl;
    private readonly versionContext;
    private inFlight;
    readonly reportDir: string;
    constructor(deps: DailyDeps);
    /** Run one check across every configured vault and write the Markdown report. */
    run(options?: DailyRunOptions): Promise<DailyReport>;
    private execute;
    /** Most recent report already on disk, if one exists. */
    latestReport(): {
        date: string;
        path: string;
        markdown: string;
        generatedAt?: number;
    } | undefined;
}
export declare function nextDailyTimestamp(now: number, hour: number, minute: number): number;
export declare function lastDailyDeadline(now: number, hour: number, minute: number): number;
export interface SchedulerDeps {
    ctx: Context;
    daily: DailyService;
    config: DailyConfig;
    logger: KbLogger;
    now?: () => number;
}
/**
 * Local-time daily scheduler. Uses `ctx.std.timer.timeout` and recomputes the next
 * local target after each run, so a 04:00 check stays at 04:00 across DST
 * changes (a fixed interval would drift). Missing a run while DSH was closed is
 * caught up once shortly after startup when `runOnStartupIfDue` is true.
 */
export declare class DailyScheduler {
    private readonly ctx;
    private readonly daily;
    private readonly config;
    private readonly logger;
    private readonly now;
    private timerDispose;
    private disposed;
    private running;
    private controller;
    constructor(deps: SchedulerDeps);
    start(): void;
    private schedule;
    private tick;
    dispose(): Promise<void>;
}
export {};
