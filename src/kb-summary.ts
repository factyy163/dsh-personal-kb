import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import type { VaultConfig } from './config.js'
import type { KbLogger } from './kb-distill.js'
import {
  ENTRY_KINDS,
  KbEntryValidationError,
  type EntryKind,
  type EntryStatus,
  type KbStore,
  type KnowledgeEntry,
  type KnowledgeEntryPatch,
} from './kb-store.js'

/** File written next to each vault's SQLite database. */
export const SUMMARY_FILE_NAME = 'summary.md'
/** Directory holding explicit Markdown/JSON exports for a vault. */
export const EXPORT_DIR_NAME = 'exports'
export const VAULT_EXPORT_FORMATS = ['md', 'json', 'all'] as const
export type VaultExportFormat = (typeof VAULT_EXPORT_FORMATS)[number]
export type VaultExportFileFormat = Exclude<VaultExportFormat, 'all'>

export const ENTRY_KIND_LABELS: Record<EntryKind, string> = {
  fact: '事实',
  preference: '偏好',
  procedure: '流程',
  warning: '警示',
}

export type VaultSummaryErrorCode =
  | 'vault-not-found'
  | 'entry-not-found'
  | 'entry-conflict'
  | 'invalid-entry'
  | 'invalid-export-format'
  | 'invalid-vault-payload'
  | 'summary-write-failed'
  | 'export-write-failed'

export class VaultSummaryError extends Error {
  readonly code: VaultSummaryErrorCode

  constructor(code: VaultSummaryErrorCode, message: string) {
    super(message)
    this.name = 'VaultSummaryError'
    this.code = code
  }
}

export interface VaultKindCounts {
  active: number
  pending: number
  total: number
}

export interface VaultSummaryCounts {
  total: number
  active: number
  pending: number
  byKind: Record<EntryKind, VaultKindCounts>
}

export interface VaultSnapshot {
  vaultId: string
  summaryPath: string
  summaryDisplayPath: string
  summary: string
  entries: KnowledgeEntry[]
  counts: VaultSummaryCounts
  generatedAt: number
  lastDistillAt: number | null
  updatedAt: number | null
  /** Set when the database snapshot is current but summary.md could not be written. */
  summaryWriteError: string | null
}

export interface VaultExportFile {
  format: VaultExportFileFormat
  path: string
  displayPath: string
  filename: string
  bytes: number
}

export interface VaultExportResult {
  vaultId: string
  exportedAt: number
  files: VaultExportFile[]
}

/** The operations exposed to the settings RPC, kept as an interface for tests. */
export interface VaultInspectorAdapter {
  read(vaultId: string): VaultSnapshot
  updateEntry(vaultId: string, entryId: string, patch: unknown, expectedUpdatedAt?: number): VaultSnapshot
  deleteEntry(vaultId: string, entryId: string): VaultSnapshot
  exportVault(vaultId: string, format?: VaultExportFormat): VaultExportResult
}

export interface VaultSummaryInput {
  vaultId: string
  entries: readonly KnowledgeEntry[]
  lastDistillAt?: number | null
  generatedAt?: number
}

export interface VaultSummaryServiceDeps {
  vaults: readonly VaultConfig[]
  stores: ReadonlyMap<string, KbStore>
  logger?: KbLogger
  now?: () => number
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Turn an absolute path under the user's home back into the portable `~/...` form. */
export function contractHomePath(value: string): string {
  if (!path.isAbsolute(value)) return value
  const home = homedir()
  const relative = path.relative(home, value)
  if (relative === '') return '~'
  if (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) {
    return `~/${relative.split(path.sep).join('/')}`
  }
  return value
}

function pad(value: number, width = 2): string {
  return String(value).padStart(width, '0')
}

function utcOffset(date: Date): string {
  const offsetMinutes = -date.getTimezoneOffset()
  const sign = offsetMinutes >= 0 ? '+' : '-'
  const absolute = Math.abs(offsetMinutes)
  return `UTC${sign}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}`
}

/** Human-readable local timestamp used inside the generated Markdown. */
export function formatSummaryTimestamp(value: number): string {
  const date = new Date(value)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}（${utcOffset(date)}）`
}

/** Compact local timestamp used for export filenames. */
export function formatExportFileStamp(value: number): string {
  const date = new Date(value)
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-`
    + `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}-${pad(date.getMilliseconds(), 3)}`
}

export function countVaultEntries(entries: readonly KnowledgeEntry[]): VaultSummaryCounts {
  const byKind = Object.fromEntries(
    ENTRY_KINDS.map(kind => [kind, { active: 0, pending: 0, total: 0 }]),
  ) as Record<EntryKind, VaultKindCounts>
  let active = 0
  let pending = 0
  for (const entry of entries) {
    const bucket = byKind[entry.kind]
    if (bucket === undefined) continue
    bucket.total += 1
    if (entry.status === 'active') {
      active += 1
      bucket.active += 1
    } else if (entry.status === 'pending') {
      pending += 1
      bucket.pending += 1
    }
  }
  return { total: active + pending, active, pending, byKind }
}

function sortEntries(entries: readonly KnowledgeEntry[]): KnowledgeEntry[] {
  const kindOrder = new Map<EntryKind, number>(ENTRY_KINDS.map((kind, index) => [kind, index]))
  return [...entries].sort((left, right) =>
    (kindOrder.get(left.kind) ?? ENTRY_KINDS.length) - (kindOrder.get(right.kind) ?? ENTRY_KINDS.length)
    || right.confidence - left.confidence
    || right.updatedAt - left.updatedAt
    || left.id.localeCompare(right.id))
}

function formatEntryBlock(entry: KnowledgeEntry): string {
  const lines: string[] = []
  lines.push(`#### ${entry.title}`, '')
  const meta = [`置信度：${entry.confidence.toFixed(2)}`, `证据：${entry.evidenceCount} 次`]
  lines.push(`- ${meta.join(' · ')}`)
  if (entry.tags.length > 0) lines.push(`- 标签：${entry.tags.join('、')}`)
  lines.push(`- 更新时间：${formatSummaryTimestamp(entry.updatedAt)}`, '')
  lines.push(entry.content.trim().replace(/\r\n?/g, '\n'))
  return lines.join('\n')
}

function appendKindGroups(lines: string[], entries: readonly KnowledgeEntry[]): void {
  for (const kind of ENTRY_KINDS) {
    const group = entries.filter(entry => entry.kind === kind)
    if (group.length === 0) continue
    lines.push(`### ${ENTRY_KIND_LABELS[kind]}（${kind}）`, '')
    lines.push(sortEntries(group).map(formatEntryBlock).join('\n\n---\n\n'), '')
  }
}

/**
 * Build the deterministic Markdown digest of one vault. Every active and
 * pending entry is included; the file is derived from SQLite and never read
 * back as knowledge, so corrections always flow through the viewer/editor.
 */
export function formatVaultSummary(input: VaultSummaryInput): string {
  const generatedAt = input.generatedAt ?? Date.now()
  const entries = input.entries.filter(entry => entry.status === 'active' || entry.status === 'pending')
  const counts = countVaultEntries(entries)
  const active = sortEntries(entries.filter(entry => entry.status === 'active'))
  const pending = sortEntries(entries.filter(entry => entry.status === 'pending'))
  const lastUpdated = entries.reduce((latest, entry) => Math.max(latest, entry.updatedAt), 0)
  const lines: string[] = []
  lines.push(`# 个人知识库：${input.vaultId}`, '')
  lines.push('> 本摘要由 dsh-personal-kb 自动生成，并随知识库变更自动更新。请勿直接手工编辑本文件；如需修正，请打开 插件设置 → 知识库 → 查看 / 修正，修改条目后本文件会自动刷新。', '')
  lines.push('## 概览', '')
  lines.push(`- 自动生成时间：${formatSummaryTimestamp(generatedAt)}`)
  lines.push(`- 条目总数：${counts.total}（活跃 ${counts.active}，待审 ${counts.pending}）`)
  lines.push(`- 分类统计：${ENTRY_KINDS.map(kind => `${ENTRY_KIND_LABELS[kind]} ${counts.byKind[kind].total}`).join(' · ')}`)
  lines.push(`- 最近更新：${lastUpdated > 0 ? formatSummaryTimestamp(lastUpdated) : '无'}`)
  lines.push(`- 最近归档沉淀：${input.lastDistillAt != null ? formatSummaryTimestamp(input.lastDistillAt) : '尚未沉淀'}`, '')
  if (counts.total === 0) {
    lines.push('## 知识条目', '', '_当前没有知识条目。_', '')
  } else {
    lines.push('## 活跃条目', '')
    if (active.length === 0) lines.push('_当前没有活跃条目。_', '')
    else appendKindGroups(lines, active)
    if (pending.length > 0) {
      lines.push('## 待审条目', '')
      lines.push('> 待审条目不会参与自动召回；在设置页修正并改为“活跃”后才会参与召回。', '')
      appendKindGroups(lines, pending)
    }
  }
  return `${lines.join('\n').replace(/\n+$/, '')}\n`
}

export function buildVaultExportJson(snapshot: VaultSnapshot, exportedAt: number): Record<string, unknown> {
  return {
    format: 'dsh-personal-kb-export/v1',
    exportedAt: new Date(exportedAt).toISOString(),
    vaultId: snapshot.vaultId,
    counts: snapshot.counts,
    lastDistillAt: snapshot.lastDistillAt,
    entries: snapshot.entries,
  }
}

function writeTextAtomic(filePath: string, content: string): void {
  const directory = path.dirname(filePath)
  const tempPath = path.join(
    directory,
    `.${path.basename(filePath)}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`,
  )
  try {
    writeFileSync(tempPath, content, 'utf8')
    renameSync(tempPath, filePath)
  } catch (error) {
    try {
      rmSync(tempPath, { force: true })
    } catch {
      // Preserve the original write error.
    }
    throw error
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function safeFileStem(value: string): string {
  const stem = value.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^[.-]+/, '').slice(0, 64)
  return stem === '' ? 'vault' : stem
}

function exportBasePath(directory: string, vaultId: string, exportedAt: number): string {
  const base = path.join(directory, `kb-${safeFileStem(vaultId)}-${formatExportFileStamp(exportedAt)}`)
  for (let suffix = 1; suffix < 1000; suffix += 1) {
    const candidate = suffix === 1 ? base : `${base}-${suffix}`
    if (!existsSync(`${candidate}.md`) && !existsSync(`${candidate}.json`)) return candidate
  }
  return `${base}-${Date.now()}`
}

/**
 * Owns each vault's auto-generated summary.md plus explicit exports and the
 * in-place entry corrections used by the settings viewer.
 */
export class VaultSummaryService implements VaultInspectorAdapter {
  private readonly vaults = new Map<string, VaultConfig>()
  private readonly stores: ReadonlyMap<string, KbStore>
  private readonly logger: KbLogger | undefined
  private readonly now: () => number

  constructor(deps: VaultSummaryServiceDeps) {
    for (const vault of deps.vaults) this.vaults.set(vault.id, vault)
    this.stores = deps.stores
    this.logger = deps.logger
    this.now = deps.now ?? Date.now
  }

  private requireVault(vaultId: string): VaultConfig {
    const vault = this.vaults.get(vaultId)
    if (vault === undefined) throw new VaultSummaryError('vault-not-found', `Unknown vault: ${vaultId}`)
    return vault
  }

  private requireStore(vaultId: string): KbStore {
    this.requireVault(vaultId)
    const store = this.stores.get(vaultId)
    if (store === undefined) throw new VaultSummaryError('vault-not-found', `Unknown vault: ${vaultId}`)
    return store
  }

  summaryPath(vaultId: string): string {
    return path.join(this.requireVault(vaultId).path, SUMMARY_FILE_NAME)
  }

  /**
   * Rebuild the Markdown summary from SQLite and atomically replace summary.md.
   * The summary is a derived artifact: a write failure is reported on the
   * snapshot instead of hiding the current database contents.
   */
  sync(vaultId: string): VaultSnapshot {
    const vault = this.requireVault(vaultId)
    const store = this.requireStore(vaultId)
    const generatedAt = this.now()
    const entries = store.listEntries({ status: 'all' })
    const meta = store.getMeta()
    const summaryPath = path.join(vault.path, SUMMARY_FILE_NAME)
    const summary = formatVaultSummary({
      vaultId,
      entries,
      lastDistillAt: meta.lastDistillAt,
      generatedAt,
    })
    let summaryWriteError: string | null = null
    try {
      mkdirSync(path.dirname(summaryPath), { recursive: true })
      writeTextAtomic(summaryPath, summary)
    } catch (error) {
      summaryWriteError = `Could not write ${summaryPath}: ${errorMessage(error)}`
    }
    const updatedAt = entries.reduce((latest, entry) => Math.max(latest, entry.updatedAt), 0)
    return {
      vaultId,
      summaryPath,
      summaryDisplayPath: contractHomePath(summaryPath),
      summary,
      entries,
      counts: countVaultEntries(entries),
      generatedAt,
      lastDistillAt: meta.lastDistillAt,
      updatedAt: updatedAt > 0 ? updatedAt : null,
      summaryWriteError,
    }
  }

  /** Refresh every configured vault at startup; one failure must not block the others. */
  syncAll(): void {
    for (const vaultId of this.vaults.keys()) {
      try {
        const snapshot = this.sync(vaultId)
        if (snapshot.summaryWriteError !== null) {
          this.logger?.warn?.(`personal-kb: could not generate summary for vault ${vaultId}: ${snapshot.summaryWriteError}`)
        }
      } catch (error) {
        this.logger?.warn?.(`personal-kb: could not generate summary for vault ${vaultId}: ${errorMessage(error)}`)
      }
    }
  }

  /** Ensure the file exists and reflects SQLite when writable, and return the DB snapshot. */
  read(vaultId: string): VaultSnapshot {
    return this.sync(vaultId)
  }

  updateEntry(vaultId: string, entryId: string, patch: unknown, expectedUpdatedAt?: number): VaultSnapshot {
    const store = this.requireStore(vaultId)
    if (typeof entryId !== 'string' || entryId.trim() === '') {
      throw new VaultSummaryError('entry-not-found', 'Entry id must be a non-empty string')
    }
    if (!isRecord(patch)) {
      throw new VaultSummaryError('invalid-entry', 'Entry patch must be an object')
    }
    const allowed = new Set(['kind', 'title', 'content', 'tags', 'confidence', 'status'])
    for (const key of Object.keys(patch)) {
      if (!allowed.has(key)) throw new VaultSummaryError('invalid-entry', `Unsupported entry field: ${key}`)
    }
    const existing = store.getEntry(entryId.trim())
    if (existing === undefined) {
      throw new VaultSummaryError('entry-not-found', `Knowledge entry not found: ${entryId}`)
    }
    if (expectedUpdatedAt !== undefined) {
      if (typeof expectedUpdatedAt !== 'number' || !Number.isFinite(expectedUpdatedAt)) {
        throw new VaultSummaryError('invalid-entry', 'expectedUpdatedAt must be a finite number')
      }
      if (existing.updatedAt !== expectedUpdatedAt) {
        throw new VaultSummaryError('entry-conflict', 'Entry changed since it was loaded; refresh and reapply your edits.')
      }
    }
    const correction: KnowledgeEntryPatch = {}
    if (Object.hasOwn(patch, 'kind')) correction.kind = patch.kind as EntryKind
    if (Object.hasOwn(patch, 'title')) correction.title = patch.title as string
    if (Object.hasOwn(patch, 'content')) correction.content = patch.content as string
    if (Object.hasOwn(patch, 'tags')) correction.tags = patch.tags as string[]
    if (Object.hasOwn(patch, 'confidence')) correction.confidence = patch.confidence as number
    if (Object.hasOwn(patch, 'status')) correction.status = patch.status as EntryStatus
    try {
      store.updateEntry(existing.id, correction)
    } catch (error) {
      if (error instanceof KbEntryValidationError) {
        throw new VaultSummaryError('invalid-entry', error.message)
      }
      throw error
    }
    return this.sync(vaultId)
  }

  deleteEntry(vaultId: string, entryId: string): VaultSnapshot {
    const store = this.requireStore(vaultId)
    if (typeof entryId !== 'string' || entryId.trim() === '') {
      throw new VaultSummaryError('entry-not-found', 'Entry id must be a non-empty string')
    }
    const removed = store.deleteEntry(entryId.trim())
    if (removed === undefined) {
      throw new VaultSummaryError('entry-not-found', `Knowledge entry not found: ${entryId}`)
    }
    return this.sync(vaultId)
  }

  exportVault(vaultId: string, format: VaultExportFormat = 'all'): VaultExportResult {
    if (!VAULT_EXPORT_FORMATS.includes(format)) {
      throw new VaultSummaryError('invalid-export-format', 'Export format must be md, json or all')
    }
    const vault = this.requireVault(vaultId)
    const snapshot = this.sync(vaultId)
    if (snapshot.summaryWriteError !== null) {
      throw new VaultSummaryError('summary-write-failed', snapshot.summaryWriteError)
    }
    const exportedAt = this.now()
    const exportDirectory = path.join(vault.path, EXPORT_DIR_NAME)
    const formats: VaultExportFileFormat[] = format === 'all' ? ['md', 'json'] : [format]
    const jsonContent = formats.includes('json')
      ? `${JSON.stringify(buildVaultExportJson(snapshot, exportedAt), null, 2)}\n`
      : ''
    const files: VaultExportFile[] = []
    try {
      mkdirSync(exportDirectory, { recursive: true })
      const base = exportBasePath(exportDirectory, vaultId, exportedAt)
      for (const fileFormat of formats) {
        const content = fileFormat === 'md' ? snapshot.summary : jsonContent
        const filePath = `${base}.${fileFormat}`
        writeFileSync(filePath, content, 'utf8')
        files.push({
          format: fileFormat,
          path: filePath,
          displayPath: contractHomePath(filePath),
          filename: path.basename(filePath),
          bytes: Buffer.byteLength(content, 'utf8'),
        })
      }
    } catch (error) {
      throw new VaultSummaryError('export-write-failed', `Could not export vault ${vaultId}: ${errorMessage(error)}`)
    }
    return { vaultId, exportedAt, files }
  }
}
