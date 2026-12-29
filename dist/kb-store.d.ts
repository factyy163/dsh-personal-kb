export declare const ENTRY_KINDS: readonly ["fact", "preference", "procedure", "warning"];
export type EntryKind = (typeof ENTRY_KINDS)[number];
export declare const ENTRY_STATUSES: readonly ["active", "pending"];
export type EntryStatus = (typeof ENTRY_STATUSES)[number];
export interface KnowledgeEntry {
    id: string;
    vaultId: string;
    sourceSessionId: string | null;
    kind: EntryKind;
    title: string;
    content: string;
    tags: string[];
    confidence: number;
    status: EntryStatus;
    createdAt: number;
    updatedAt: number;
    recalledCount: number;
    lastRecalledAt: number | null;
    evidenceCount: number;
}
export interface KnowledgeInput {
    kind: EntryKind;
    title?: string;
    content: string;
    tags?: readonly string[];
    confidence?: number;
    sourceSessionId?: string | null;
}
/** User-facing corrections for an existing entry. Only provided fields change. */
export interface KnowledgeEntryPatch {
    kind?: EntryKind;
    title?: string;
    content?: string;
    tags?: readonly string[];
    confidence?: number;
    status?: EntryStatus;
}
/** A correction failed validation before any database write happened. */
export declare class KbEntryValidationError extends Error {
    constructor(message: string);
}
export interface SearchOptions {
    limit?: number;
    kind?: EntryKind;
    minConfidence?: number;
    includePending?: boolean;
    tags?: readonly string[];
    track?: boolean;
}
export interface SearchHit {
    entry: KnowledgeEntry;
    score: number;
    overlap: number;
    matchedTokens: number;
}
export interface UpsertOptions {
    /** Confidence below this threshold stores a new entry as pending rather than active. */
    minActiveConfidence: number;
    /** At or above this token-cosine similarity an existing same-kind entry is reinforced. */
    mergeSimilarity: number;
}
export type UpsertAction = 'inserted' | 'merged' | 'promoted';
export interface UpsertResult {
    entry: KnowledgeEntry;
    action: UpsertAction;
    /** True when a newly inserted entry landed in the pending pool. */
    pendingInsert: boolean;
}
export interface UpsertManyStats {
    inserted: number;
    merged: number;
    promoted: number;
    pending: number;
}
export interface VaultMeta {
    vaultId: string;
    lastDistillAt: number | null;
    entryCount: number;
    schemaVersion: number;
}
export type SessionStateValue = 'queued' | 'distilling' | 'archived' | 'distill_failed' | 'unarchived';
export interface SessionStateRecord {
    sessionId: string;
    vaultId: string;
    state: SessionStateValue;
    error: string | null;
    runId: number | null;
    lastSeq: number | null;
    itemCount: number | null;
    updatedAt: number;
    startedAt: number | null;
    finishedAt: number | null;
}
export type SessionStatePatch = Partial<Pick<SessionStateRecord, 'error' | 'runId' | 'lastSeq' | 'itemCount' | 'startedAt' | 'finishedAt'>>;
export interface DistillRunRecord {
    id: number;
    sessionId: string;
    vaultId: string;
    startedAt: number;
    finishedAt: number | null;
    state: string;
    mode: string | null;
    route: string | null;
    inserted: number;
    merged: number;
    promoted: number;
    pending: number;
    skipped: number;
    error: string | null;
}
export interface KbStoreOptions {
    now?: () => number;
    /**
     * Called after knowledge entries or vault metadata change. Recall counters
     * are intentionally not change notifications so summaries do not rewrite on
     * every search.
     */
    onChange?: () => void;
}
/**
 * Language-tolerant tokenization used for both FTS indexing and querying.
 * CJK runs become overlapping bigrams (so Chinese needs no dictionary or
 * extension); other scripts become lowercase word tokens.
 */
export declare function tokenizeText(text: string): string[];
export declare function tokenizeForIndex(text: string): string;
/**
 * Tokenize a natural-language query, dropping common question words where safe.
 * The default budget covers a full recall.maxQueryChars sentence: Chinese emits
 * roughly one bigram per character, so a 32-token cap would silently discard
 * the topic at the end of a moderate Chinese question.
 */
export declare function buildQueryTokens(query: string, maxTokens?: number): {
    tokens: string[];
    cleaned: string;
};
export declare function tokenCounts(text: string): Map<string, number>;
export declare function entryTokenCounts(entry: Pick<KnowledgeEntry, 'title' | 'content' | 'tags'>): Map<string, number>;
/** Full-text search coverage uses title + content + tags, matching the FTS columns. */
export declare function searchTokenCounts(entry: Pick<KnowledgeEntry, 'title' | 'content' | 'tags'>): Map<string, number>;
export declare function cosineSimilarity(left: ReadonlyMap<string, number>, right: ReadonlyMap<string, number>): number;
export declare function entrySimilarity(left: Pick<KnowledgeEntry, 'title' | 'content' | 'tags'>, right: Pick<KnowledgeEntry, 'title' | 'content' | 'tags'>): number;
/**
 * Material-update heuristic used by dedupe. A changed number/version, reversed
 * polarity, or an explicit change cue means the new item must not silently
 * reinforce the older claim.
 */
export declare function detectContentConflict(olderContent: string, newerContent: string): string[];
export interface NormalizedKnowledgeInput {
    kind: EntryKind;
    title: string;
    content: string;
    tags: string[];
    confidence: number;
    sourceSessionId: string | null;
}
export declare function normalizeKnowledgeInput(input: KnowledgeInput): NormalizedKnowledgeInput;
/**
 * One vault's durable knowledge store. All methods are synchronous (node:sqlite),
 * so the synchronous system-prompt context projection can read recall results
 * prepared during the async pre-step.
 */
export declare class KbStore {
    readonly vaultId: string;
    readonly filePath: string;
    private readonly db;
    private readonly now;
    private readonly onChange;
    private closed;
    private adoptedVaultIdValue;
    constructor(vaultId: string, filePath: string, options?: KbStoreOptions);
    private migrate;
    /**
     * A vault's data directory is its stable identity in practice: users may
     * rename the vault (including to a Chinese name) while keeping the same
     * `kb.sqlite`. When the database contains records under exactly one other
     * vault id, re-label those rows to the configured name so entries, search
     * index, session states and distill runs stay visible after the rename.
     * Ambiguous databases with several old ids are left untouched.
     */
    private adoptExistingVaultId;
    /** Previous vault id adopted from the database when the configured name changed. */
    get adoptedVaultId(): string | undefined;
    private assertOpen;
    /** Keep change observers (such as the summary writer) from breaking a committed write. */
    private notifyChanged;
    private transaction;
    close(): void;
    getEntry(id: string): KnowledgeEntry | undefined;
    listEntries(options?: {
        status?: EntryStatus | 'all';
        kind?: EntryKind;
        minConfidence?: number;
    }): KnowledgeEntry[];
    private refreshEntryCount;
    /**
     * Correct an existing entry in place. Used by the vault viewer/editor; the
     * FTS row and active/pending counts are refreshed in the same transaction.
     */
    updateEntry(id: string, patch: KnowledgeEntryPatch): KnowledgeEntry;
    /** Delete one entry and its FTS row. Returns the removed entry, or undefined when absent. */
    deleteEntry(id: string): KnowledgeEntry | undefined;
    private writeFts;
    /** FTS-backed candidate retrieval for one candidate vector. Used by both upsert and tests. */
    findSimilar(candidate: Pick<KnowledgeEntry, 'kind' | 'title' | 'content' | 'tags'> & {
        id?: string;
    }, threshold: number): {
        entry: KnowledgeEntry;
        similarity: number;
    } | null;
    private upsertInternal;
    /** Insert, reinforce a similar entry, or promote a matching pending entry. */
    upsert(input: KnowledgeInput, options: UpsertOptions): UpsertResult;
    /** Apply one distillation batch in a single transaction. */
    upsertMany(inputs: readonly KnowledgeInput[], options: UpsertOptions): {
        results: UpsertResult[];
        stats: UpsertManyStats;
    };
    private searchCandidates;
    /**
     * Search one vault. The query may be a keyword or a natural-language sentence;
     * CJK bigrams and lowercase words are ranked by BM25, query coverage,
     * confidence and accumulated recall count.
     */
    search(query: string, options?: SearchOptions): SearchHit[];
    markDistilled(at?: number): void;
    getMeta(): VaultMeta;
    getSessionState(sessionId: string): SessionStateRecord | undefined;
    listSessionStates(states?: readonly SessionStateValue[]): SessionStateRecord[];
    listPendingSessionStates(): SessionStateRecord[];
    setSessionState(sessionId: string, state: SessionStateValue, patch?: SessionStatePatch): void;
    beginDistillRun(input: {
        sessionId: string;
        startedAt?: number;
        mode?: string | null;
        route?: string | null;
    }): number;
    finishDistillRun(id: number, input: {
        finishedAt?: number;
        state: 'success' | 'failed' | 'aborted';
        inserted?: number;
        merged?: number;
        promoted?: number;
        pending?: number;
        skipped?: number;
        error?: string | null;
        mode?: string | null;
        route?: string | null;
    }): void;
    listRecentDistillRuns(limit?: number): DistillRunRecord[];
}
