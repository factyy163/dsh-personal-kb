import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const ENTRY_KINDS = ['fact', 'preference', 'procedure', 'warning'] as const
export type EntryKind = (typeof ENTRY_KINDS)[number]

export const ENTRY_STATUSES = ['active', 'pending'] as const
export type EntryStatus = (typeof ENTRY_STATUSES)[number]

const SCHEMA_VERSION = 2

export interface KnowledgeEntry {
  id: string
  vaultId: string
  sourceSessionId: string | null
  kind: EntryKind
  title: string
  content: string
  tags: string[]
  confidence: number
  status: EntryStatus
  createdAt: number
  updatedAt: number
  recalledCount: number
  lastRecalledAt: number | null
  evidenceCount: number
}

export interface KnowledgeInput {
  kind: EntryKind
  title?: string
  content: string
  tags?: readonly string[]
  confidence?: number
  sourceSessionId?: string | null
}

/** User-facing corrections for an existing entry. Only provided fields change. */
export interface KnowledgeEntryPatch {
  kind?: EntryKind
  title?: string
  content?: string
  tags?: readonly string[]
  confidence?: number
  status?: EntryStatus
}

/** A correction failed validation before any database write happened. */
export class KbEntryValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'KbEntryValidationError'
  }
}

export interface SearchOptions {
  limit?: number
  kind?: EntryKind
  minConfidence?: number
  includePending?: boolean
  tags?: readonly string[]
  track?: boolean
}

export interface SearchHit {
  entry: KnowledgeEntry
  score: number
  overlap: number
  matchedTokens: number
}

export interface UpsertOptions {
  /** Confidence below this threshold stores a new entry as pending rather than active. */
  minActiveConfidence: number
  /** At or above this token-cosine similarity an existing same-kind entry is reinforced. */
  mergeSimilarity: number
}

export type UpsertAction = 'inserted' | 'merged' | 'promoted'

export interface UpsertResult {
  entry: KnowledgeEntry
  action: UpsertAction
  /** True when a newly inserted entry landed in the pending pool. */
  pendingInsert: boolean
}

export interface UpsertManyStats {
  inserted: number
  merged: number
  promoted: number
  pending: number
}

export interface VaultMeta {
  vaultId: string
  lastDistillAt: number | null
  entryCount: number
  schemaVersion: number
}

export type SessionStateValue = 'queued' | 'distilling' | 'archived' | 'distill_failed' | 'unarchived'

export interface SessionStateRecord {
  sessionId: string
  vaultId: string
  state: SessionStateValue
  error: string | null
  runId: number | null
  lastSeq: number | null
  itemCount: number | null
  updatedAt: number
  startedAt: number | null
  finishedAt: number | null
}

export type SessionStatePatch = Partial<Pick<SessionStateRecord,
  'error' | 'runId' | 'lastSeq' | 'itemCount' | 'startedAt' | 'finishedAt'>>

export interface DistillRunRecord {
  id: number
  sessionId: string
  vaultId: string
  startedAt: number
  finishedAt: number | null
  state: string
  mode: string | null
  route: string | null
  inserted: number
  merged: number
  promoted: number
  pending: number
  skipped: number
  error: string | null
}

export interface KbStoreOptions {
  now?: () => number
  /**
   * Called after knowledge entries or vault metadata change. Recall counters
   * are intentionally not change notifications so summaries do not rewrite on
   * every search.
   */
  onChange?: () => void
}

interface EntryRow {
  id: string
  vault_id: string
  source_session_id: string | null
  kind: string
  title: string
  content: string
  tags: string
  confidence: number
  status: string
  created_at: number
  updated_at: number
  recalled_count: number
  last_recalled_at: number | null
  evidence_count: number
}

interface SessionStateRow {
  session_id: string
  vault_id: string
  state: string
  error: string | null
  run_id: number | null
  last_seq: number | null
  item_count: number | null
  updated_at: number
  started_at: number | null
  finished_at: number | null
}

interface DistillRunRow {
  id: number
  session_id: string
  vault_id: string
  started_at: number
  finished_at: number | null
  state: string
  mode: string | null
  route: string | null
  inserted: number
  merged: number
  promoted: number
  pending: number
  skipped: number
  error: string | null
}

const CJK_STOP_PHRASES = /(?:如何|怎么|怎样|什么|哪些|哪个|是否|可以|请问|一下|这个|那个|我们|你们|他们|需要|关于|对于|有没有|为什么|在哪里|帮我|请教|麻烦)\s*/g
const EN_STOP_WORDS = /\b(?:the|a|an|and|or|but|how|what|which|who|where|when|why|is|are|was|were|be|been|being|to|of|in|on|at|for|from|by|with|about|as|it|this|that|these|those|i|me|my|we|our|you|your|do|does|did|can|could|should|would|will|please|tell|show|find|give|explain|help)\b/gi
const URL_PATTERN = /https?:\/\/\S+/gi
const CJK_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const WORD_CHAR = /[\p{L}\p{N}\p{M}]/u

function isCjkCharacter(character: string): boolean {
  return CJK_CHAR.test(character)
}

function isWordCharacter(character: string): boolean {
  return !isCjkCharacter(character) && WORD_CHAR.test(character)
}

/**
 * Language-tolerant tokenization used for both FTS indexing and querying.
 * CJK runs become overlapping bigrams (so Chinese needs no dictionary or
 * extension); other scripts become lowercase word tokens.
 */
export function tokenizeText(text: string): string[] {
  if (!text) return []
  const input = Array.from(text.normalize('NFKC').toLowerCase())
  const output: string[] = []
  let mode: 'cjk' | 'word' | null = null
  let buffer = ''

  const flush = (): void => {
    if (buffer === '' || mode === null) return
    if (mode === 'cjk') {
      const chars = Array.from(buffer)
      if (chars.length === 1) output.push(chars[0] as string)
      else {
        for (let i = 0; i < chars.length - 1; i++) {
          output.push((chars[i] as string) + (chars[i + 1] as string))
        }
      }
    } else {
      output.push(buffer)
    }
    buffer = ''
    mode = null
  }

  for (const character of input) {
    const nextMode = isCjkCharacter(character) ? 'cjk' : isWordCharacter(character) ? 'word' : null
    if (nextMode === null) {
      flush()
      continue
    }
    if (mode !== nextMode) flush()
    mode = nextMode
    buffer += character
  }
  flush()
  return output
}

export function tokenizeForIndex(text: string): string {
  return tokenizeText(text).join(' ')
}

/**
 * Tokenize a natural-language query, dropping common question words where safe.
 * The default budget covers a full recall.maxQueryChars sentence: Chinese emits
 * roughly one bigram per character, so a 32-token cap would silently discard
 * the topic at the end of a moderate Chinese question.
 */
export function buildQueryTokens(query: string, maxTokens = 600): { tokens: string[]; cleaned: string } {
  const bounded = query.slice(0, 4000)
  const cleaned = bounded
    .replace(URL_PATTERN, ' ')
    .replace(CJK_STOP_PHRASES, ' ')
    .replace(EN_STOP_WORDS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const seen = new Set<string>()
  const tokens: string[] = []
  for (const token of tokenizeText(cleaned)) {
    if (seen.has(token)) continue
    seen.add(token)
    tokens.push(token)
    if (tokens.length >= maxTokens) break
  }
  return { tokens, cleaned }
}

export function tokenCounts(text: string): Map<string, number> {
  const counts = new Map<string, number>()
  for (const token of tokenizeText(text)) counts.set(token, (counts.get(token) ?? 0) + 1)
  return counts
}

export function entryTokenCounts(entry: Pick<KnowledgeEntry, 'title' | 'content' | 'tags'>): Map<string, number> {
  // Similarity follows the durable claim itself (plus tags). Titles are
  // summaries that models frequently reword; including them would prevent an
  // otherwise identical body from being recognized as a duplicate.
  return tokenCounts(`${entry.content} ${entry.tags.join(' ')}`)
}

/** Full-text search coverage uses title + content + tags, matching the FTS columns. */
export function searchTokenCounts(entry: Pick<KnowledgeEntry, 'title' | 'content' | 'tags'>): Map<string, number> {
  return tokenCounts(`${entry.title} ${entry.content} ${entry.tags.join(' ')}`)
}

export function cosineSimilarity(left: ReadonlyMap<string, number>, right: ReadonlyMap<string, number>): number {
  if (left.size === 0 || right.size === 0) return 0
  let dot = 0
  let leftNorm = 0
  let rightNorm = 0
  for (const value of left.values()) leftNorm += value * value
  for (const value of right.values()) rightNorm += value * value
  const [small, large] = left.size <= right.size ? [left, right] : [right, left]
  for (const [token, value] of small) {
    const other = large.get(token)
    if (other !== undefined) dot += value * other
  }
  if (dot === 0) return 0
  return dot / Math.sqrt(leftNorm * rightNorm)
}

export function entrySimilarity(
  left: Pick<KnowledgeEntry, 'title' | 'content' | 'tags'>,
  right: Pick<KnowledgeEntry, 'title' | 'content' | 'tags'>,
): number {
  return cosineSimilarity(entryTokenCounts(left), entryTokenCounts(right))
}

const CONFLICT_NUMBER_PATTERN = /(?:\b\d+\.)+\d+(?:[-+][0-9A-Za-z.-]+)?|\b\d+(?:\.\d+)?\b/g
const CONFLICT_NEGATION_PATTERN = /(?:不(?:支持|兼容|能|可以|允许|存在|再|要|推荐|使用)|没有|禁止|无法|避免|弃用|移除|deprecated|no longer|not supported|unsupported|cannot|can't|doesn'?t|isn'?t|never|avoid)/i
const CONFLICT_CHANGE_CUE_PATTERN = /(?:已(?:经)?(?:升级|更改|修改|移除|废弃|替换|改)|改为|改用|不再|弃用|替代|升级到|更新为|replaced|removed|deprecated|no longer|instead|upgraded|migrated|changed|now (?:uses|supports|requires))/i

function conflictNumbers(text: string): Set<string> {
  const tokens = new Set<string>()
  for (const match of text.matchAll(CONFLICT_NUMBER_PATTERN)) tokens.add((match[0] as string).toLowerCase())
  return tokens
}

function sameConflictSet(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left.size !== right.size) return false
  for (const value of left) if (!right.has(value)) return false
  return true
}

/**
 * Material-update heuristic used by dedupe. A changed number/version, reversed
 * polarity, or an explicit change cue means the new item must not silently
 * reinforce the older claim.
 */
export function detectContentConflict(olderContent: string, newerContent: string): string[] {
  const reasons: string[] = []
  const olderNumbers = conflictNumbers(olderContent)
  const newerNumbers = conflictNumbers(newerContent)
  if (olderNumbers.size > 0 && newerNumbers.size > 0 && !sameConflictSet(olderNumbers, newerNumbers)) {
    reasons.push('数值或版本不一致')
  }
  if (CONFLICT_NEGATION_PATTERN.test(olderContent) !== CONFLICT_NEGATION_PATTERN.test(newerContent)) {
    reasons.push('否定/极性表述不同')
  }
  if (CONFLICT_CHANGE_CUE_PATTERN.test(newerContent)) reasons.push('较新条目含变更线索')
  return reasons
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.7
  return Math.min(1, Math.max(0, value))
}

function trimText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizeTags(tags: readonly string[] | undefined): string[] {
  if (!Array.isArray(tags)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of tags) {
    if (typeof raw !== 'string') continue
    const tag = raw.trim().replace(/^#+/, '').slice(0, 48)
    if (tag === '') continue
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(tag)
    if (result.length >= 12) break
  }
  return result
}

function deriveTitle(content: string): string {
  const firstLine = content.split(/\r?\n/, 1)[0]?.replace(/\s+/g, ' ').trim() ?? ''
  const candidate = firstLine === '' ? content.replace(/\s+/g, ' ').trim() : firstLine
  return candidate.length <= 80 ? candidate : `${candidate.slice(0, 79)}…`
}

export interface NormalizedKnowledgeInput {
  kind: EntryKind
  title: string
  content: string
  tags: string[]
  confidence: number
  sourceSessionId: string | null
}

export function normalizeKnowledgeInput(input: KnowledgeInput): NormalizedKnowledgeInput {
  if (!ENTRY_KINDS.includes(input.kind)) throw new Error(`dsh-personal-kb: unknown knowledge kind "${String(input.kind)}"`)
  const content = trimText(input.content)
  if (content === '') throw new Error('dsh-personal-kb: knowledge content must not be empty')
  if (content.length > 8000) throw new Error('dsh-personal-kb: knowledge content exceeds 8000 characters')
  const title = trimText(input.title).replace(/\s+/g, ' ').slice(0, 160) || deriveTitle(content)
  const confidence = clamp01(input.confidence ?? 0.7)
  const sourceSessionId = typeof input.sourceSessionId === 'string' && input.sourceSessionId !== ''
    ? input.sourceSessionId
    : null
  return {
    kind: input.kind,
    title,
    content,
    tags: normalizeTags(input.tags),
    confidence,
    sourceSessionId,
  }
}

function parseTags(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw)
    return Array.isArray(value) ? value.filter((tag): tag is string => typeof tag === 'string') : []
  } catch {
    return []
  }
}

function entryFromRow(row: EntryRow): KnowledgeEntry {
  return {
    id: row.id,
    vaultId: row.vault_id,
    sourceSessionId: row.source_session_id,
    kind: row.kind as EntryKind,
    title: row.title,
    content: row.content,
    tags: parseTags(row.tags),
    confidence: Number(row.confidence),
    status: row.status as EntryStatus,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    recalledCount: Number(row.recalled_count),
    lastRecalledAt: row.last_recalled_at === null ? null : Number(row.last_recalled_at),
    evidenceCount: Number(row.evidence_count),
  }
}

function sessionStateFromRow(row: SessionStateRow): SessionStateRecord {
  return {
    sessionId: row.session_id,
    vaultId: row.vault_id,
    state: row.state as SessionStateValue,
    error: row.error,
    runId: row.run_id === null ? null : Number(row.run_id),
    lastSeq: row.last_seq === null ? null : Number(row.last_seq),
    itemCount: row.item_count === null ? null : Number(row.item_count),
    updatedAt: Number(row.updated_at),
    startedAt: row.started_at === null ? null : Number(row.started_at),
    finishedAt: row.finished_at === null ? null : Number(row.finished_at),
  }
}

function distillRunFromRow(row: DistillRunRow): DistillRunRecord {
  return {
    id: Number(row.id),
    sessionId: row.session_id,
    vaultId: row.vault_id,
    startedAt: Number(row.started_at),
    finishedAt: row.finished_at === null ? null : Number(row.finished_at),
    state: row.state,
    mode: row.mode,
    route: row.route,
    inserted: Number(row.inserted),
    merged: Number(row.merged),
    promoted: Number(row.promoted),
    pending: Number(row.pending),
    skipped: Number(row.skipped),
    error: row.error,
  }
}

/**
 * One vault's durable knowledge store. All methods are synchronous (node:sqlite),
 * so the synchronous system-prompt context projection can read recall results
 * prepared during the async pre-step.
 */
export class KbStore {
  readonly vaultId: string
  readonly filePath: string
  private readonly db: DatabaseSync
  private readonly now: () => number
  private readonly onChange: (() => void) | undefined
  private closed = false
  private adoptedVaultIdValue: string | undefined

  constructor(vaultId: string, filePath: string, options: KbStoreOptions = {}) {
    this.vaultId = vaultId
    this.filePath = path.resolve(filePath)
    this.now = options.now ?? Date.now
    this.onChange = options.onChange
    mkdirSync(path.dirname(this.filePath), { recursive: true })
    this.db = new DatabaseSync(this.filePath)
    try {
      this.db.exec('PRAGMA busy_timeout = 5000')
      this.db.exec('PRAGMA journal_mode = WAL')
      this.db.exec('PRAGMA synchronous = NORMAL')
      this.migrate()
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  private migrate(): void {
    const row = this.db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined
    const version = Number(row?.user_version ?? 0)
    if (version > SCHEMA_VERSION) {
      throw new Error(`dsh-personal-kb: vault "${this.vaultId}" uses newer schema ${version}; this plugin supports ${SCHEMA_VERSION}`)
    }
    if (version === 0) {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS knowledge_entries (
          id TEXT PRIMARY KEY,
          vault_id TEXT NOT NULL,
          source_session_id TEXT,
          kind TEXT NOT NULL,
          title TEXT NOT NULL DEFAULT '',
          content TEXT NOT NULL,
          tags TEXT NOT NULL DEFAULT '[]',
          confidence REAL NOT NULL DEFAULT 0.7,
          status TEXT NOT NULL DEFAULT 'active',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          recalled_count INTEGER NOT NULL DEFAULT 0,
          last_recalled_at INTEGER,
          evidence_count INTEGER NOT NULL DEFAULT 1
        );
        CREATE INDEX IF NOT EXISTS idx_kb_entries_status ON knowledge_entries (vault_id, status);
        CREATE INDEX IF NOT EXISTS idx_kb_entries_updated ON knowledge_entries (vault_id, updated_at);
        CREATE INDEX IF NOT EXISTS idx_kb_entries_stale ON knowledge_entries (vault_id, recalled_count, confidence);
        CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_fts USING fts5(
          entry_id UNINDEXED,
          vault_id UNINDEXED,
          title_tokens,
          content_tokens,
          tags_tokens,
          tokenize = 'unicode61 remove_diacritics 2'
        );
        CREATE TABLE IF NOT EXISTS vault_meta (
          vault_id TEXT PRIMARY KEY,
          last_distill_at INTEGER,
          entry_count INTEGER NOT NULL DEFAULT 0,
          schema_version INTEGER NOT NULL DEFAULT 2
        );
        CREATE TABLE IF NOT EXISTS session_states (
          session_id TEXT PRIMARY KEY,
          vault_id TEXT NOT NULL,
          state TEXT NOT NULL,
          error TEXT,
          run_id INTEGER,
          last_seq INTEGER,
          item_count INTEGER,
          updated_at INTEGER NOT NULL,
          started_at INTEGER,
          finished_at INTEGER
        );
        CREATE TABLE IF NOT EXISTS distill_runs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          session_id TEXT NOT NULL,
          vault_id TEXT NOT NULL,
          started_at INTEGER NOT NULL,
          finished_at INTEGER,
          state TEXT NOT NULL,
          mode TEXT,
          route TEXT,
          inserted INTEGER NOT NULL DEFAULT 0,
          merged INTEGER NOT NULL DEFAULT 0,
          promoted INTEGER NOT NULL DEFAULT 0,
          pending INTEGER NOT NULL DEFAULT 0,
          skipped INTEGER NOT NULL DEFAULT 0,
          error TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_kb_states_state ON session_states (state);
        CREATE INDEX IF NOT EXISTS idx_kb_runs_session ON distill_runs (session_id, started_at);
        PRAGMA user_version = 2;
      `)
    } else if (version === 1) {
      // Schema v1 kept a last_daily_at column for the removed daily review
      // feature. Drop it so upgraded vaults match freshly created ones.
      const columns = this.db.prepare('PRAGMA table_info(vault_meta)').all() as Array<{ name?: unknown }>
      if (columns.some(column => column.name === 'last_daily_at')) {
        this.db.exec('ALTER TABLE vault_meta DROP COLUMN last_daily_at')
      }
      this.db.prepare('UPDATE vault_meta SET schema_version = ?').run(SCHEMA_VERSION)
      this.db.exec('PRAGMA user_version = 2')
    }
    this.adoptExistingVaultId()
    this.db.prepare(`
      INSERT INTO vault_meta (vault_id, entry_count, schema_version)
      VALUES (?, 0, ?)
      ON CONFLICT(vault_id) DO NOTHING
    `).run(this.vaultId, SCHEMA_VERSION)
  }

  /**
   * A vault's data directory is its stable identity in practice: users may
   * rename the vault (including to a Chinese name) while keeping the same
   * `kb.sqlite`. When the database contains records under exactly one other
   * vault id, re-label those rows to the configured name so entries, search
   * index, session states and distill runs stay visible after the rename.
   * Ambiguous databases with several old ids are left untouched.
   */
  private adoptExistingVaultId(): void {
    const tables = ['knowledge_entries', 'knowledge_fts', 'vault_meta', 'session_states', 'distill_runs'] as const
    const existingTables = tables.filter((table) => {
      const row = this.db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) as { ok?: unknown } | undefined
      return row !== undefined
    })
    if (!existingTables.includes('vault_meta')) return
    const otherIds = new Set<string>()
    for (const table of existingTables) {
      const rows = this.db.prepare(`SELECT DISTINCT vault_id AS id FROM ${table}`).all() as Array<{ id?: unknown }>
      for (const row of rows) {
        if (typeof row.id === 'string' && row.id !== '' && row.id !== this.vaultId) otherIds.add(row.id)
      }
    }
    if (otherIds.size !== 1) return
    const previousId = [...otherIds][0] as string
    this.transaction(() => {
      // A previous failed/partial rename could have created an empty meta row
      // for the new name; keep the old row (which carries timestamps/counts).
      this.db.prepare('DELETE FROM vault_meta WHERE vault_id = ?').run(this.vaultId)
      this.db.prepare('UPDATE vault_meta SET vault_id = ? WHERE vault_id = ?').run(this.vaultId, previousId)
      for (const table of ['knowledge_entries', 'knowledge_fts', 'distill_runs'] as const) {
        if (!existingTables.includes(table)) continue
        this.db.prepare(`UPDATE ${table} SET vault_id = ? WHERE vault_id = ?`).run(this.vaultId, previousId)
      }
      if (existingTables.includes('session_states')) {
        this.db.prepare('UPDATE OR REPLACE session_states SET vault_id = ? WHERE vault_id = ?').run(this.vaultId, previousId)
      }
      if (existingTables.includes('knowledge_entries')) {
        const count = this.db.prepare(`
          SELECT COUNT(*) AS count FROM knowledge_entries
          WHERE vault_id = ? AND status IN ('active', 'pending')
        `).get(this.vaultId) as { count?: number } | undefined
        this.db.prepare('UPDATE vault_meta SET entry_count = ? WHERE vault_id = ?')
          .run(Number(count?.count ?? 0), this.vaultId)
      }
    })
    this.adoptedVaultIdValue = previousId
  }

  /** Previous vault id adopted from the database when the configured name changed. */
  get adoptedVaultId(): string | undefined {
    return this.adoptedVaultIdValue
  }

  private assertOpen(): void {
    if (this.closed) throw new Error(`dsh-personal-kb: store "${this.filePath}" is closed`)
  }

  /** Keep change observers (such as the summary writer) from breaking a committed write. */
  private notifyChanged(): void {
    try {
      this.onChange?.()
    } catch {
      // The caller's write already committed; observers report their own failures.
    }
  }

  private transaction<T>(fn: () => T): T {
    this.assertOpen()
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      try {
        this.db.exec('ROLLBACK')
      } catch {
        // Preserve the original failure.
      }
      throw error
    }
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.db.close()
  }

  // -------------------------------------------------------------------------
  // Knowledge entries
  // -------------------------------------------------------------------------

  getEntry(id: string): KnowledgeEntry | undefined {
    this.assertOpen()
    const row = this.db.prepare('SELECT * FROM knowledge_entries WHERE id = ? AND vault_id = ?').get(id, this.vaultId) as EntryRow | undefined
    return row === undefined ? undefined : entryFromRow(row)
  }

  listEntries(options: { status?: EntryStatus | 'all'; kind?: EntryKind; minConfidence?: number } = {}): KnowledgeEntry[] {
    this.assertOpen()
    const clauses = ['vault_id = ?']
    const params: Array<string | number> = [this.vaultId]
    if (options.status !== undefined && options.status !== 'all') {
      clauses.push('status = ?')
      params.push(options.status)
    }
    if (options.kind !== undefined) {
      clauses.push('kind = ?')
      params.push(options.kind)
    }
    if (options.minConfidence !== undefined) {
      clauses.push('confidence >= ?')
      params.push(options.minConfidence)
    }
    const rows = this.db.prepare(`
      SELECT * FROM knowledge_entries
      WHERE ${clauses.join(' AND ')}
      ORDER BY updated_at DESC, confidence DESC, recalled_count DESC, id ASC
    `).all(...params) as unknown as EntryRow[]
    return rows.map(entryFromRow)
  }

  private refreshEntryCount(): void {
    const row = this.db.prepare(`
      SELECT COUNT(*) AS count FROM knowledge_entries
      WHERE vault_id = ? AND status IN ('active', 'pending')
    `).get(this.vaultId) as { count?: number } | undefined
    this.db.prepare('UPDATE vault_meta SET entry_count = ? WHERE vault_id = ?')
      .run(Number(row?.count ?? 0), this.vaultId)
  }

  /**
   * Correct an existing entry in place. Used by the vault viewer/editor; the
   * FTS row and active/pending counts are refreshed in the same transaction.
   */
  updateEntry(id: string, patch: KnowledgeEntryPatch): KnowledgeEntry {
    this.assertOpen()
    const existing = this.getEntry(id)
    if (existing === undefined) throw new Error(`dsh-personal-kb: knowledge entry not found: ${id}`)
    if (patch.kind !== undefined && !ENTRY_KINDS.includes(patch.kind)) {
      throw new KbEntryValidationError(`unknown knowledge kind "${String(patch.kind)}"`)
    }
    if (patch.status !== undefined && !ENTRY_STATUSES.includes(patch.status)) {
      throw new KbEntryValidationError(`unknown knowledge status "${String(patch.status)}"`)
    }
    let content = existing.content
    if (patch.content !== undefined) {
      if (typeof patch.content !== 'string') throw new KbEntryValidationError('content must be a string')
      content = trimText(patch.content)
      if (content === '') throw new KbEntryValidationError('knowledge content must not be empty')
      if (content.length > 8000) throw new KbEntryValidationError('knowledge content exceeds 8000 characters')
    }
    let title = existing.title
    if (patch.title !== undefined) {
      if (typeof patch.title !== 'string') throw new KbEntryValidationError('title must be a string')
      const normalizedTitle = trimText(patch.title).replace(/\s+/g, ' ')
      if (normalizedTitle.length > 160) throw new KbEntryValidationError('title must be at most 160 characters')
      title = normalizedTitle || deriveTitle(content)
    }
    let tags = existing.tags
    if (patch.tags !== undefined) {
      if (!Array.isArray(patch.tags) || patch.tags.some(tag => typeof tag !== 'string')) {
        throw new KbEntryValidationError('tags must be an array of strings')
      }
      const seen = new Set<string>()
      const cleaned: string[] = []
      for (const raw of patch.tags) {
        const tag = raw.trim().replace(/^#+/, '')
        if (tag === '') continue
        if (tag.length > 48) throw new KbEntryValidationError('each tag must be at most 48 characters')
        const key = tag.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        cleaned.push(tag)
        if (cleaned.length > 12) throw new KbEntryValidationError('at most 12 tags are allowed')
      }
      tags = cleaned
    }
    let confidence = existing.confidence
    if (patch.confidence !== undefined) {
      if (typeof patch.confidence !== 'number' || !Number.isFinite(patch.confidence)
        || patch.confidence < 0 || patch.confidence > 1) {
        throw new KbEntryValidationError('confidence must be a number between 0 and 1')
      }
      confidence = patch.confidence
    }
    const kind = patch.kind ?? existing.kind
    const status = patch.status ?? existing.status
    const unchanged = kind === existing.kind
      && status === existing.status
      && title === existing.title
      && content === existing.content
      && confidence === existing.confidence
      && JSON.stringify(tags) === JSON.stringify(existing.tags)
    if (unchanged) return existing
    const updated: KnowledgeEntry = {
      ...existing,
      kind,
      title,
      content,
      tags,
      confidence,
      status,
      updatedAt: this.now(),
    }
    this.transaction(() => {
      this.db.prepare(`
        UPDATE knowledge_entries SET
          kind = ?, title = ?, content = ?, tags = ?, confidence = ?, status = ?, updated_at = ?
        WHERE id = ? AND vault_id = ?
      `).run(
        updated.kind,
        updated.title,
        updated.content,
        JSON.stringify(updated.tags),
        updated.confidence,
        updated.status,
        updated.updatedAt,
        updated.id,
        this.vaultId,
      )
      this.writeFts(updated)
      this.refreshEntryCount()
    })
    this.notifyChanged()
    return updated
  }

  /** Delete one entry and its FTS row. Returns the removed entry, or undefined when absent. */
  deleteEntry(id: string): KnowledgeEntry | undefined {
    this.assertOpen()
    const existing = this.getEntry(id)
    if (existing === undefined) return undefined
    this.transaction(() => {
      this.db.prepare('DELETE FROM knowledge_fts WHERE entry_id = ? AND vault_id = ?').run(id, this.vaultId)
      this.db.prepare('DELETE FROM knowledge_entries WHERE id = ? AND vault_id = ?').run(id, this.vaultId)
      this.refreshEntryCount()
    })
    this.notifyChanged()
    return existing
  }

  private writeFts(entry: Pick<KnowledgeEntry, 'id' | 'vaultId' | 'title' | 'content' | 'tags'>): void {
    this.db.prepare('DELETE FROM knowledge_fts WHERE entry_id = ?').run(entry.id)
    this.db.prepare(`
      INSERT INTO knowledge_fts (entry_id, vault_id, title_tokens, content_tokens, tags_tokens)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      entry.id,
      entry.vaultId,
      tokenizeForIndex(entry.title),
      tokenizeForIndex(entry.content),
      tokenizeForIndex(entry.tags.join(' ')),
    )
  }

  /** FTS-backed candidate retrieval for one candidate vector. Used by both upsert and tests. */
  findSimilar(
    candidate: Pick<KnowledgeEntry, 'kind' | 'title' | 'content' | 'tags'> & { id?: string },
    threshold: number,
  ): { entry: KnowledgeEntry; similarity: number } | null {
    this.assertOpen()
    const hits = this.search(`${candidate.title} ${candidate.content} ${candidate.tags.join(' ')}`, {
      limit: 20,
      includePending: true,
      minConfidence: 0,
      track: false,
    })
    const candidateCounts = entryTokenCounts(candidate)
    let best: { entry: KnowledgeEntry; similarity: number } | null = null
    for (const hit of hits) {
      if (hit.entry.id === candidate.id) continue
      if (hit.entry.kind !== candidate.kind) continue
      const similarity = cosineSimilarity(candidateCounts, entryTokenCounts(hit.entry))
      if (similarity >= threshold && (best === null || similarity > best.similarity)) {
        best = { entry: hit.entry, similarity }
      }
    }
    return best
  }

  private upsertInternal(input: KnowledgeInput, options: UpsertOptions): UpsertResult {
    const now = this.now()
    const normalized = normalizeKnowledgeInput(input)
    const incomingStatus: EntryStatus = normalized.confidence < options.minActiveConfidence ? 'pending' : 'active'
    const similar = options.mergeSimilarity > 0
      ? this.findSimilar({
          kind: normalized.kind,
          title: normalized.title,
          content: normalized.content,
          tags: normalized.tags,
        }, options.mergeSimilarity)
      : null

    const mergeConflict = similar === null ? [] : detectContentConflict(similar.entry.content, normalized.content)
    if (similar !== null && mergeConflict.length === 0) {
      const existing = similar.entry
      const mergedConfidence = clamp01(Math.min(0.99, Math.max(existing.confidence, normalized.confidence) + 0.03))
      // Repeated evidence can lift a pending item over the active threshold
      // even when no single incoming candidate reached it.
      const promoted = existing.status === 'pending'
        && (incomingStatus === 'active' || mergedConfidence >= options.minActiveConfidence)
      const mergedTags = normalizeTags([...existing.tags, ...normalized.tags])
      const mergedTitle = existing.title.length >= normalized.title.length ? existing.title : normalized.title
      const mergedContent = normalized.content.length > existing.content.length * 1.2
        && normalized.content.toLowerCase().includes(existing.content.toLowerCase())
        ? normalized.content
        : existing.content
      const updated: KnowledgeEntry = {
        ...existing,
        title: mergedTitle,
        content: mergedContent,
        tags: mergedTags,
        confidence: mergedConfidence,
        status: promoted ? 'active' : existing.status,
        sourceSessionId: existing.sourceSessionId ?? normalized.sourceSessionId,
        updatedAt: now,
        evidenceCount: existing.evidenceCount + 1,
      }
      this.db.prepare(`
        UPDATE knowledge_entries SET
          title = ?, content = ?, tags = ?, confidence = ?, status = ?,
          source_session_id = ?, updated_at = ?, evidence_count = ?
        WHERE id = ? AND vault_id = ?
      `).run(
        updated.title,
        updated.content,
        JSON.stringify(updated.tags),
        updated.confidence,
        updated.status,
        updated.sourceSessionId,
        updated.updatedAt,
        updated.evidenceCount,
        updated.id,
        this.vaultId,
      )
      this.writeFts(updated)
      return { entry: updated, action: promoted ? 'promoted' : 'merged', pendingInsert: false }
    }

    const entry: KnowledgeEntry = {
      id: randomUUID(),
      vaultId: this.vaultId,
      sourceSessionId: normalized.sourceSessionId,
      kind: normalized.kind,
      title: normalized.title,
      content: normalized.content,
      tags: normalized.tags,
      confidence: normalized.confidence,
      status: incomingStatus,
      createdAt: now,
      updatedAt: now,
      recalledCount: 0,
      lastRecalledAt: null,
      evidenceCount: 1,
    }
    this.db.prepare(`
      INSERT INTO knowledge_entries (
        id, vault_id, source_session_id, kind, title, content, tags, confidence, status,
        created_at, updated_at, recalled_count, last_recalled_at, evidence_count
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 1)
    `).run(
      entry.id,
      entry.vaultId,
      entry.sourceSessionId,
      entry.kind,
      entry.title,
      entry.content,
      JSON.stringify(entry.tags),
      entry.confidence,
      entry.status,
      entry.createdAt,
      entry.updatedAt,
    )
    this.writeFts(entry)
    return { entry, action: 'inserted', pendingInsert: incomingStatus === 'pending' }
  }

  /** Insert, reinforce a similar entry, or promote a matching pending entry. */
  upsert(input: KnowledgeInput, options: UpsertOptions): UpsertResult {
    const result = this.transaction(() => {
      const result = this.upsertInternal(input, options)
      this.refreshEntryCount()
      return result
    })
    this.notifyChanged()
    return result
  }

  /** Apply one distillation batch in a single transaction. */
  upsertMany(inputs: readonly KnowledgeInput[], options: UpsertOptions): { results: UpsertResult[]; stats: UpsertManyStats } {
    const outcome = this.transaction(() => {
      const results: UpsertResult[] = []
      const stats: UpsertManyStats = { inserted: 0, merged: 0, promoted: 0, pending: 0 }
      for (const input of inputs) {
        const result = this.upsertInternal(input, options)
        results.push(result)
        if (result.action === 'inserted') stats.inserted += 1
        else if (result.action === 'merged') stats.merged += 1
        else stats.promoted += 1
        if (result.pendingInsert) stats.pending += 1
      }
      this.refreshEntryCount()
      return { results, stats }
    })
    this.notifyChanged()
    return outcome
  }

  // -------------------------------------------------------------------------
  // Recall search
  // -------------------------------------------------------------------------

  private searchCandidates(
    cleanedQuery: string,
    queryTokens: readonly string[],
    options: SearchOptions,
    candidateLimit: number,
    wantedTags: readonly string[],
  ): Array<EntryRow & { fts_rank: number }> {
    const includePending = options.includePending === true
    const minConfidence = options.minConfidence ?? 0
    const statusSql = includePending ? "e.status IN ('active', 'pending')" : "e.status = 'active'"
    const kindSql = options.kind !== undefined ? ' AND e.kind = ?' : ''
    const kindParams: string[] = options.kind !== undefined ? [options.kind] : []
    // Filter tags in SQL so they do not get lost when the unfiltered FTS top-K
    // is truncated. All requested tags must be present (case-insensitive ASCII).
    const tagSql = wantedTags.length === 0
      ? ''
      : ` AND ${wantedTags.map(() => "EXISTS (SELECT 1 FROM json_each(e.tags) AS jt WHERE lower(jt.value) = ?)").join(' AND ')}`
    const tagParams = [...wantedTags]

    if (queryTokens.length > 0) {
      const match = queryTokens.map(token => `"${token.replace(/"/g, '""')}"`).join(' OR ')
      const rows = this.db.prepare(`
        SELECT e.*, bm25(knowledge_fts, 0.0, 0.0, 4.0, 1.0, 2.0) AS fts_rank
        FROM knowledge_fts
        JOIN knowledge_entries e ON e.id = knowledge_fts.entry_id
        WHERE knowledge_fts MATCH ?
          AND e.vault_id = ?
          AND ${statusSql}
          AND e.confidence >= ?${kindSql}${tagSql}
        ORDER BY fts_rank ASC
        LIMIT ?
      `).all(match, this.vaultId, minConfidence, ...kindParams, ...tagParams, candidateLimit) as unknown as Array<EntryRow & { fts_rank: number }>
      if (rows.length > 0) return rows
    }

    const raw = cleanedQuery.trim()
    if (raw === '') return []
    const pattern = `%${raw.toLowerCase().replace(/!/g, '!!').replace(/%/g, '!%').replace(/_/g, '!_')}%`
    const rows = this.db.prepare(`
      SELECT e.*, 0.0 AS fts_rank
      FROM knowledge_entries e
      WHERE e.vault_id = ?
        AND ${statusSql}
        AND e.confidence >= ?${kindSql}${tagSql}
        AND (
          lower(e.title) LIKE ? ESCAPE '!'
          OR lower(e.content) LIKE ? ESCAPE '!'
          OR lower(e.tags) LIKE ? ESCAPE '!'
        )
      ORDER BY e.confidence DESC, e.recalled_count DESC, e.updated_at DESC
      LIMIT ?
    `).all(this.vaultId, minConfidence, ...kindParams, ...tagParams, pattern, pattern, pattern, candidateLimit) as unknown as Array<EntryRow & { fts_rank: number }>
    return rows
  }

  /**
   * Search one vault. The query may be a keyword or a natural-language sentence;
   * CJK bigrams and lowercase words are ranked by BM25, query coverage,
   * confidence and accumulated recall count.
   */
  search(query: string, options: SearchOptions = {}): SearchHit[] {
    this.assertOpen()
    if (typeof query !== 'string' || query.trim() === '') return []
    const limit = Math.max(1, Math.min(50, Math.floor(options.limit ?? 5)))
    const candidateLimit = Math.min(200, Math.max(40, limit * 10))
    const { tokens, cleaned } = buildQueryTokens(query)
    const rawQuery = query.trim().slice(0, 4000)
    const wantedTags = [...new Set((options.tags ?? []).map(tag => tag.trim().toLowerCase()).filter(Boolean))]
    const rows = this.searchCandidates(cleaned !== '' ? cleaned : rawQuery, tokens, options, candidateLimit, wantedTags)
    if (rows.length === 0) return []
    const maxFts = Math.max(0, ...rows.map(row => Math.max(0, -Number(row.fts_rank ?? 0))))
    const ranked = rows.map((row) => {
      const entry = entryFromRow(row)
      const counts = searchTokenCounts(entry)
      let matchedTokens = 0
      for (const token of tokens) if (counts.has(token)) matchedTokens += 1
      const overlap = tokens.length === 0 ? 0 : matchedTokens / tokens.length
      const ftsScore = Math.max(0, -Number(row.fts_rank ?? 0))
      const ftsNorm = maxFts > 0 ? ftsScore / maxFts : 0
      const recallNorm = Math.min(1, Math.log1p(entry.recalledCount) / Math.log1p(50))
      const score = 0.55 * overlap + 0.20 * ftsNorm + 0.15 * entry.confidence + 0.10 * recallNorm
      return { entry, score, overlap, matchedTokens }
    }).sort((a, b) =>
      b.score - a.score
      || b.entry.confidence - a.entry.confidence
      || b.entry.recalledCount - a.entry.recalledCount
      || b.entry.updatedAt - a.entry.updatedAt
      || a.entry.id.localeCompare(b.entry.id))
    const hits = ranked.slice(0, limit).map(hit => ({ ...hit, score: Math.round(hit.score * 1000) / 1000 }))

    if (options.track === true && hits.length > 0) {
      const now = this.now()
      this.transaction(() => {
        const update = this.db.prepare(`
          UPDATE knowledge_entries
          SET recalled_count = recalled_count + 1, last_recalled_at = ?
          WHERE id = ? AND vault_id = ?
        `)
        for (const hit of hits) update.run(now, hit.entry.id, this.vaultId)
      })
      // The returned value reflects the hit that was just counted, so a caller
      // never sees recalledCount=0 for a search that incremented it to 1.
      for (const hit of hits) {
        hit.entry.recalledCount += 1
        hit.entry.lastRecalledAt = now
      }
    }
    return hits
  }

  // -------------------------------------------------------------------------
  // Vault metadata and review queries
  // -------------------------------------------------------------------------

  markDistilled(at: number = this.now()): void {
    this.assertOpen()
    this.db.prepare('UPDATE vault_meta SET last_distill_at = ? WHERE vault_id = ?').run(at, this.vaultId)
    this.notifyChanged()
  }

  getMeta(): VaultMeta {
    this.assertOpen()
    const row = this.db.prepare('SELECT * FROM vault_meta WHERE vault_id = ?').get(this.vaultId) as {
      vault_id?: string
      last_distill_at?: number | null
      entry_count?: number
      schema_version?: number
    } | undefined
    return {
      vaultId: this.vaultId,
      lastDistillAt: row?.last_distill_at ?? null,
      entryCount: Number(row?.entry_count ?? 0),
      schemaVersion: Number(row?.schema_version ?? SCHEMA_VERSION),
    }
  }

  // -------------------------------------------------------------------------
  // Archive -> distill state machine records
  // -------------------------------------------------------------------------

  getSessionState(sessionId: string): SessionStateRecord | undefined {
    this.assertOpen()
    const row = this.db.prepare('SELECT * FROM session_states WHERE session_id = ?').get(sessionId) as SessionStateRow | undefined
    return row === undefined ? undefined : sessionStateFromRow(row)
  }

  listSessionStates(states?: readonly SessionStateValue[]): SessionStateRecord[] {
    this.assertOpen()
    let rows: SessionStateRow[]
    if (states !== undefined && states.length > 0) {
      const placeholders = states.map(() => '?').join(', ')
      rows = this.db.prepare(`SELECT * FROM session_states WHERE state IN (${placeholders}) ORDER BY updated_at ASC`)
        .all(...states) as unknown as SessionStateRow[]
    } else {
      rows = this.db.prepare('SELECT * FROM session_states ORDER BY updated_at DESC').all() as unknown as SessionStateRow[]
    }
    return rows.map(sessionStateFromRow)
  }

  listPendingSessionStates(): SessionStateRecord[] {
    return this.listSessionStates(['queued', 'distilling'])
  }

  setSessionState(sessionId: string, state: SessionStateValue, patch: SessionStatePatch = {}): void {
    this.assertOpen()
    const now = this.now()
    const existing = this.getSessionState(sessionId)
    const record: SessionStateRecord = {
      sessionId,
      vaultId: this.vaultId,
      state,
      error: patch.error !== undefined ? patch.error : existing?.error ?? null,
      runId: patch.runId !== undefined ? patch.runId : existing?.runId ?? null,
      lastSeq: patch.lastSeq !== undefined ? patch.lastSeq : existing?.lastSeq ?? null,
      itemCount: patch.itemCount !== undefined ? patch.itemCount : existing?.itemCount ?? null,
      updatedAt: now,
      startedAt: patch.startedAt !== undefined ? patch.startedAt : existing?.startedAt ?? null,
      finishedAt: patch.finishedAt !== undefined ? patch.finishedAt : existing?.finishedAt ?? null,
    }
    this.db.prepare(`
      INSERT INTO session_states (
        session_id, vault_id, state, error, run_id, last_seq, item_count, updated_at, started_at, finished_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET
        vault_id = excluded.vault_id,
        state = excluded.state,
        error = excluded.error,
        run_id = excluded.run_id,
        last_seq = excluded.last_seq,
        item_count = excluded.item_count,
        updated_at = excluded.updated_at,
        started_at = excluded.started_at,
        finished_at = excluded.finished_at
    `).run(
      record.sessionId,
      record.vaultId,
      record.state,
      record.error,
      record.runId,
      record.lastSeq,
      record.itemCount,
      record.updatedAt,
      record.startedAt,
      record.finishedAt,
    )
  }

  beginDistillRun(input: { sessionId: string; startedAt?: number; mode?: string | null; route?: string | null }): number {
    this.assertOpen()
    const result = this.db.prepare(`
      INSERT INTO distill_runs (session_id, vault_id, started_at, state, mode, route)
      VALUES (?, ?, ?, 'running', ?, ?)
    `).run(input.sessionId, this.vaultId, input.startedAt ?? this.now(), input.mode ?? null, input.route ?? null)
    return Number(result.lastInsertRowid)
  }

  finishDistillRun(id: number, input: {
    finishedAt?: number
    state: 'success' | 'failed' | 'aborted'
    inserted?: number
    merged?: number
    promoted?: number
    pending?: number
    skipped?: number
    error?: string | null
    mode?: string | null
    route?: string | null
  }): void {
    this.assertOpen()
    const existing = this.db.prepare('SELECT * FROM distill_runs WHERE id = ? AND vault_id = ?').get(id, this.vaultId) as DistillRunRow | undefined
    if (existing === undefined) return
    this.db.prepare(`
      UPDATE distill_runs SET
        finished_at = ?, state = ?, inserted = ?, merged = ?, promoted = ?, pending = ?, skipped = ?,
        error = ?, mode = ?, route = ?
      WHERE id = ? AND vault_id = ?
    `).run(
      input.finishedAt ?? this.now(),
      input.state,
      input.inserted ?? existing.inserted,
      input.merged ?? existing.merged,
      input.promoted ?? existing.promoted,
      input.pending ?? existing.pending,
      input.skipped ?? existing.skipped,
      input.error === undefined ? existing.error : input.error,
      input.mode === undefined ? existing.mode : input.mode,
      input.route === undefined ? existing.route : input.route,
      id,
      this.vaultId,
    )
  }

  listRecentDistillRuns(limit = 20): DistillRunRecord[] {
    this.assertOpen()
    const rows = this.db.prepare(`
      SELECT * FROM distill_runs WHERE vault_id = ? ORDER BY started_at DESC, id DESC LIMIT ?
    `).all(this.vaultId, Math.max(1, Math.min(200, limit))) as unknown as DistillRunRow[]
    return rows.map(distillRunFromRow)
  }
}
