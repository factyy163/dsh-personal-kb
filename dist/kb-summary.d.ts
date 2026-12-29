import type { VaultConfig } from './config.js';
import type { KbLogger } from './kb-distill.js';
import { type EntryKind, type KbStore, type KnowledgeEntry } from './kb-store.js';
/** File written next to each vault's SQLite database. */
export declare const SUMMARY_FILE_NAME = "summary.md";
/** Directory holding explicit Markdown/JSON exports for a vault. */
export declare const EXPORT_DIR_NAME = "exports";
export declare const VAULT_EXPORT_FORMATS: readonly ["md", "json", "all"];
export type VaultExportFormat = (typeof VAULT_EXPORT_FORMATS)[number];
export type VaultExportFileFormat = Exclude<VaultExportFormat, 'all'>;
export declare const ENTRY_KIND_LABELS: Record<EntryKind, string>;
export type VaultSummaryErrorCode = 'vault-not-found' | 'entry-not-found' | 'entry-conflict' | 'invalid-entry' | 'invalid-export-format' | 'invalid-vault-payload' | 'summary-write-failed' | 'export-write-failed';
export declare class VaultSummaryError extends Error {
    readonly code: VaultSummaryErrorCode;
    constructor(code: VaultSummaryErrorCode, message: string);
}
export interface VaultKindCounts {
    active: number;
    pending: number;
    total: number;
}
export interface VaultSummaryCounts {
    total: number;
    active: number;
    pending: number;
    byKind: Record<EntryKind, VaultKindCounts>;
}
export interface VaultSnapshot {
    vaultId: string;
    summaryPath: string;
    summaryDisplayPath: string;
    summary: string;
    entries: KnowledgeEntry[];
    counts: VaultSummaryCounts;
    generatedAt: number;
    lastDistillAt: number | null;
    updatedAt: number | null;
    /** Set when the database snapshot is current but summary.md could not be written. */
    summaryWriteError: string | null;
}
export interface VaultExportFile {
    format: VaultExportFileFormat;
    path: string;
    displayPath: string;
    filename: string;
    bytes: number;
}
export interface VaultExportResult {
    vaultId: string;
    exportedAt: number;
    files: VaultExportFile[];
}
/** The operations exposed to the settings RPC, kept as an interface for tests. */
export interface VaultInspectorAdapter {
    read(vaultId: string): VaultSnapshot;
    updateEntry(vaultId: string, entryId: string, patch: unknown, expectedUpdatedAt?: number): VaultSnapshot;
    deleteEntry(vaultId: string, entryId: string): VaultSnapshot;
    exportVault(vaultId: string, format?: VaultExportFormat): VaultExportResult;
}
export interface VaultSummaryInput {
    vaultId: string;
    entries: readonly KnowledgeEntry[];
    lastDistillAt?: number | null;
    generatedAt?: number;
}
export interface VaultSummaryServiceDeps {
    vaults: readonly VaultConfig[];
    stores: ReadonlyMap<string, KbStore>;
    logger?: KbLogger;
    now?: () => number;
}
export declare function isRecord(value: unknown): value is Record<string, unknown>;
/** Turn an absolute path under the user's home back into the portable `~/...` form. */
export declare function contractHomePath(value: string): string;
/** Human-readable local timestamp used inside the generated Markdown. */
export declare function formatSummaryTimestamp(value: number): string;
/** Compact local timestamp used for export filenames. */
export declare function formatExportFileStamp(value: number): string;
export declare function countVaultEntries(entries: readonly KnowledgeEntry[]): VaultSummaryCounts;
/**
 * Build the deterministic Markdown digest of one vault. Every active and
 * pending entry is included; the file is derived from SQLite and never read
 * back as knowledge, so corrections always flow through the viewer/editor.
 */
export declare function formatVaultSummary(input: VaultSummaryInput): string;
export declare function buildVaultExportJson(snapshot: VaultSnapshot, exportedAt: number): Record<string, unknown>;
/**
 * Owns each vault's auto-generated summary.md plus explicit exports and the
 * in-place entry corrections used by the settings viewer.
 */
export declare class VaultSummaryService implements VaultInspectorAdapter {
    private readonly vaults;
    private readonly stores;
    private readonly logger;
    private readonly now;
    constructor(deps: VaultSummaryServiceDeps);
    private requireVault;
    private requireStore;
    summaryPath(vaultId: string): string;
    /**
     * Rebuild the Markdown summary from SQLite and atomically replace summary.md.
     * The summary is a derived artifact: a write failure is reported on the
     * snapshot instead of hiding the current database contents.
     */
    sync(vaultId: string): VaultSnapshot;
    /** Refresh every configured vault at startup; one failure must not block the others. */
    syncAll(): void;
    /** Ensure the file exists and reflects SQLite when writable, and return the DB snapshot. */
    read(vaultId: string): VaultSnapshot;
    updateEntry(vaultId: string, entryId: string, patch: unknown, expectedUpdatedAt?: number): VaultSnapshot;
    deleteEntry(vaultId: string, entryId: string): VaultSnapshot;
    exportVault(vaultId: string, format?: VaultExportFormat): VaultExportResult;
}
