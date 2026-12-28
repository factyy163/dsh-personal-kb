import { homedir } from 'node:os'
import path from 'node:path'
import Schema from '@deepseek-ai/schemastery'

export type DistillMode = 'auto' | 'llm' | 'rule'

export interface VaultConfig {
  /** Stable identifier used in prompts, reports and the database. */
  id: string
  /** Directory holding the vault's SQLite database. `~` expands to the user's home. */
  path: string
  /** Workspace path prefixes routed to this vault. The longest matching prefix wins. */
  match: string[]
  /** Fallback vault when no prefix matches. At most one vault may be the default. */
  default: boolean
}

export interface RecallConfig {
  enabled: boolean
  limit: number
  minConfidence: number
  maxContentChars: number
  maxTotalChars: number
  maxQueryChars: number
}

export interface DistillConfig {
  mode: DistillMode
  /** Fixed extraction route. Leave both empty to use the archived session's last request route. */
  provider: string
  model: string
  maxTokens: number
  temperature: number
  /** Explicit reasoning effort for the extraction call; empty lets the plugin pick the model's lowest offered level. */
  reasoningEffort: string
  timeoutMs: number
  concurrency: number
  /** Candidates below this confidence enter the pending pool instead of active recall. */
  minConfidence: number
  maxItems: number
  maxTranscriptChars: number
  maxMessageChars: number
  /** Token-cosine threshold above which a new candidate reinforces an existing entry. */
  dedupSimilarity: number
  /** In auto mode, use rule extraction when no LLM route exists or the LLM call fails. */
  fallbackToRules: boolean
}

export interface DailyConfig {
  enabled: boolean
  hour: number
  minute: number
  runOnStartupIfDue: boolean
  reportDir: string
  lookbackDays: number
  mergeSimilarity: number
  staleDays: number
  lowConfidence: number
  conflictSimilarity: number
  maxSuggestions: number
  checkVersions: boolean
  watchPackages: string[]
  versionTimeoutMs: number
}

export interface Config {
  vaults: VaultConfig[]
  recall: RecallConfig
  distill: DistillConfig
  daily: DailyConfig
  /** JSON file holding per-workspace vault overrides. `~` expands to the home directory. */
  workspaceRoutesPath: string
}

export type PartialConfig = {
  vaults?: VaultConfig[]
  recall?: Partial<RecallConfig>
  distill?: Partial<DistillConfig>
  daily?: Partial<DailyConfig>
}

export interface ResolvedConfig {
  vaults: VaultConfig[]
  recall: RecallConfig
  distill: DistillConfig
  daily: DailyConfig
}

export const DEFAULT_VAULTS: VaultConfig[] = [
  { id: 'general', path: '~/.dsh/kb/general', match: [], default: true },
]

export const DEFAULT_RECALL: RecallConfig = {
  enabled: true,
  limit: 5,
  minConfidence: 0.5,
  maxContentChars: 200,
  maxTotalChars: 1600,
  maxQueryChars: 600,
}

export const DEFAULT_DISTILL: DistillConfig = {
  mode: 'auto',
  provider: '',
  model: '',
  maxTokens: 4096,
  temperature: 0.2,
  reasoningEffort: '',
  timeoutMs: 90_000,
  concurrency: 1,
  minConfidence: 0.65,
  maxItems: 8,
  maxTranscriptChars: 24_000,
  maxMessageChars: 3000,
  dedupSimilarity: 0.82,
  fallbackToRules: true,
}

export const DEFAULT_DAILY: DailyConfig = {
  enabled: true,
  hour: 4,
  minute: 0,
  runOnStartupIfDue: true,
  reportDir: '~/.dsh/kb/daily',
  lookbackDays: 7,
  mergeSimilarity: 0.7,
  staleDays: 30,
  lowConfidence: 0.5,
  conflictSimilarity: 0.45,
  maxSuggestions: 20,
  checkVersions: true,
  watchPackages: ['@deepseek-ai/dsh'],
  versionTimeoutMs: 10_000,
}

export const DEFAULT_WORKSPACE_ROUTES_PATH = '~/.dsh/kb/workspace-vaults.json'

const VaultSchema: Schema<VaultConfig> = Schema.object({
  id: Schema.string().pattern(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/).required(),
  path: Schema.string().min(1).required(),
  match: Schema.array(Schema.string().min(1)).default([]),
  default: Schema.boolean().default(false),
})

const RecallSchema: Schema<RecallConfig> = Schema.object({
  enabled: Schema.boolean().default(DEFAULT_RECALL.enabled),
  limit: Schema.number().step(1).min(1).max(20).default(DEFAULT_RECALL.limit),
  minConfidence: Schema.number().min(0).max(1).default(DEFAULT_RECALL.minConfidence),
  maxContentChars: Schema.number().step(1).min(40).max(1000).default(DEFAULT_RECALL.maxContentChars),
  maxTotalChars: Schema.number().step(1).min(200).max(8000).default(DEFAULT_RECALL.maxTotalChars),
  maxQueryChars: Schema.number().step(1).min(50).max(4000).default(DEFAULT_RECALL.maxQueryChars),
})

const DistillSchema: Schema<DistillConfig> = Schema.object({
  mode: Schema.union(['auto', 'llm', 'rule'] as const).default(DEFAULT_DISTILL.mode),
  provider: Schema.string().default(DEFAULT_DISTILL.provider),
  model: Schema.string().default(DEFAULT_DISTILL.model),
  maxTokens: Schema.number().step(1).min(128).max(16_000).default(DEFAULT_DISTILL.maxTokens),
  temperature: Schema.number().min(0).max(2).default(DEFAULT_DISTILL.temperature),
  reasoningEffort: Schema.string().max(64).default(DEFAULT_DISTILL.reasoningEffort),
  timeoutMs: Schema.number().step(1).min(1000).max(600_000).default(DEFAULT_DISTILL.timeoutMs),
  concurrency: Schema.number().step(1).min(1).max(4).default(DEFAULT_DISTILL.concurrency),
  minConfidence: Schema.number().min(0).max(1).default(DEFAULT_DISTILL.minConfidence),
  maxItems: Schema.number().step(1).min(1).max(50).default(DEFAULT_DISTILL.maxItems),
  maxTranscriptChars: Schema.number().step(1).min(1000).max(200_000).default(DEFAULT_DISTILL.maxTranscriptChars),
  maxMessageChars: Schema.number().step(1).min(200).max(20_000).default(DEFAULT_DISTILL.maxMessageChars),
  dedupSimilarity: Schema.number().min(0.3).max(0.99).default(DEFAULT_DISTILL.dedupSimilarity),
  fallbackToRules: Schema.boolean().default(DEFAULT_DISTILL.fallbackToRules),
})

const DailySchema: Schema<DailyConfig> = Schema.object({
  enabled: Schema.boolean().default(DEFAULT_DAILY.enabled),
  hour: Schema.number().step(1).min(0).max(23).default(DEFAULT_DAILY.hour),
  minute: Schema.number().step(1).min(0).max(59).default(DEFAULT_DAILY.minute),
  runOnStartupIfDue: Schema.boolean().default(DEFAULT_DAILY.runOnStartupIfDue),
  reportDir: Schema.string().min(1).default(DEFAULT_DAILY.reportDir),
  lookbackDays: Schema.number().step(1).min(1).max(365).default(DEFAULT_DAILY.lookbackDays),
  mergeSimilarity: Schema.number().min(0.1).max(0.99).default(DEFAULT_DAILY.mergeSimilarity),
  staleDays: Schema.number().step(1).min(1).max(3650).default(DEFAULT_DAILY.staleDays),
  lowConfidence: Schema.number().min(0).max(1).default(DEFAULT_DAILY.lowConfidence),
  conflictSimilarity: Schema.number().min(0.1).max(0.99).default(DEFAULT_DAILY.conflictSimilarity),
  maxSuggestions: Schema.number().step(1).min(1).max(200).default(DEFAULT_DAILY.maxSuggestions),
  checkVersions: Schema.boolean().default(DEFAULT_DAILY.checkVersions),
  watchPackages: Schema.array(Schema.string().min(1)).default([...DEFAULT_DAILY.watchPackages]),
  versionTimeoutMs: Schema.number().step(1).min(1000).max(60_000).default(DEFAULT_DAILY.versionTimeoutMs),
})

/** Schemastery schema consumed by the DSH loader. Cross-field checks run in {@link resolveConfig}. */
export const Config: Schema<Config> = Schema.object({
  vaults: Schema.array(VaultSchema).default(DEFAULT_VAULTS.map(vault => ({ ...vault, match: [...vault.match] }))),
  recall: RecallSchema.default({ ...DEFAULT_RECALL }),
  distill: DistillSchema.default({ ...DEFAULT_DISTILL }),
  daily: DailySchema.default({ ...DEFAULT_DAILY, watchPackages: [...DEFAULT_DAILY.watchPackages] }),
  workspaceRoutesPath: Schema.string().min(1).default(DEFAULT_WORKSPACE_ROUTES_PATH),
})

/** Expand a leading `~` and resolve against the current directory. */
export function expandPath(value: string): string {
  let expanded = value
  if (value === '~') expanded = homedir()
  else if (value.startsWith('~/') || value.startsWith('~\\')) expanded = path.join(homedir(), value.slice(2))
  return path.resolve(expanded)
}

function normalizeForCompare(value: string): string {
  const resolved = path.resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function requireInRange(name: string, value: number, min: number, max: number, integer = false): void {
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new Error(`dsh-personal-kb: ${name} must be ${integer ? 'an integer' : 'a number'} between ${min} and ${max}`)
  }
}

function requireBoolean(name: string, value: boolean): void {
  if (typeof value !== 'boolean') throw new Error(`dsh-personal-kb: ${name} must be a boolean`)
}

/** Validate cross-field constraints and materialize every default once at plugin load. */
export function resolveConfig(input: PartialConfig = {}): ResolvedConfig {
  const rawRecall = { ...DEFAULT_RECALL, ...(input.recall ?? {}) }
  const rawDistill = { ...DEFAULT_DISTILL, ...(input.distill ?? {}) }
  const rawDaily = { ...DEFAULT_DAILY, ...(input.daily ?? {}) }
  const rawVaults = Array.isArray(input.vaults) ? input.vaults : DEFAULT_VAULTS

  requireBoolean('recall.enabled', rawRecall.enabled)
  requireInRange('recall.limit', rawRecall.limit, 1, 20, true)
  requireInRange('recall.minConfidence', rawRecall.minConfidence, 0, 1)
  requireInRange('recall.maxContentChars', rawRecall.maxContentChars, 40, 1000, true)
  requireInRange('recall.maxTotalChars', rawRecall.maxTotalChars, 200, 8000, true)
  requireInRange('recall.maxQueryChars', rawRecall.maxQueryChars, 50, 4000, true)

  if (!['auto', 'llm', 'rule'].includes(rawDistill.mode)) {
    throw new Error('dsh-personal-kb: distill.mode must be auto, llm, or rule')
  }
  if ((rawDistill.provider.trim() === '') !== (rawDistill.model.trim() === '')) {
    throw new Error('dsh-personal-kb: distill.provider and distill.model must both be set or both be empty')
  }
  requireInRange('distill.maxTokens', rawDistill.maxTokens, 128, 16_000, true)
  requireInRange('distill.temperature', rawDistill.temperature, 0, 2)
  requireInRange('distill.timeoutMs', rawDistill.timeoutMs, 1000, 600_000, true)
  requireInRange('distill.concurrency', rawDistill.concurrency, 1, 4, true)
  requireInRange('distill.minConfidence', rawDistill.minConfidence, 0, 1)
  requireInRange('distill.maxItems', rawDistill.maxItems, 1, 50, true)
  requireInRange('distill.maxTranscriptChars', rawDistill.maxTranscriptChars, 1000, 200_000, true)
  requireInRange('distill.maxMessageChars', rawDistill.maxMessageChars, 200, 20_000, true)
  requireInRange('distill.dedupSimilarity', rawDistill.dedupSimilarity, 0.3, 0.99)
  requireBoolean('distill.fallbackToRules', rawDistill.fallbackToRules)

  requireBoolean('daily.enabled', rawDaily.enabled)
  requireInRange('daily.hour', rawDaily.hour, 0, 23, true)
  requireInRange('daily.minute', rawDaily.minute, 0, 59, true)
  requireBoolean('daily.runOnStartupIfDue', rawDaily.runOnStartupIfDue)
  requireInRange('daily.lookbackDays', rawDaily.lookbackDays, 1, 365, true)
  requireInRange('daily.mergeSimilarity', rawDaily.mergeSimilarity, 0.1, 0.99)
  requireInRange('daily.staleDays', rawDaily.staleDays, 1, 3650, true)
  requireInRange('daily.lowConfidence', rawDaily.lowConfidence, 0, 1)
  requireInRange('daily.conflictSimilarity', rawDaily.conflictSimilarity, 0.1, 0.99)
  requireInRange('daily.maxSuggestions', rawDaily.maxSuggestions, 1, 200, true)
  requireBoolean('daily.checkVersions', rawDaily.checkVersions)
  requireInRange('daily.versionTimeoutMs', rawDaily.versionTimeoutMs, 1000, 60_000, true)
  if (!Array.isArray(rawDaily.watchPackages)) throw new Error('dsh-personal-kb: daily.watchPackages must be an array')

  const seenIds = new Set<string>()
  const seenPaths = new Map<string, string>()
  let defaultCount = 0
  const vaults: VaultConfig[] = rawVaults.map((vault, index) => {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(vault.id)) {
      throw new Error(`dsh-personal-kb: vaults[${index}].id must match [A-Za-z0-9][A-Za-z0-9._-]{0,63}`)
    }
    if (seenIds.has(vault.id)) throw new Error(`dsh-personal-kb: duplicate vault id "${vault.id}"`)
    seenIds.add(vault.id)
    if (typeof vault.path !== 'string' || vault.path.trim() === '') {
      throw new Error(`dsh-personal-kb: vault "${vault.id}" has an empty path`)
    }
    const resolvedPath = expandPath(vault.path.trim())
    const pathKey = normalizeForCompare(resolvedPath)
    const owner = seenPaths.get(pathKey)
    if (owner !== undefined) {
      throw new Error(`dsh-personal-kb: vaults "${owner}" and "${vault.id}" share the same path`)
    }
    seenPaths.set(pathKey, vault.id)
    if (!Array.isArray(vault.match)) throw new Error(`dsh-personal-kb: vault "${vault.id}".match must be an array`)
    const match = vault.match.map((prefix) => {
      if (typeof prefix !== 'string' || prefix.trim() === '') {
        throw new Error(`dsh-personal-kb: vault "${vault.id}".match entries must be non-empty paths`)
      }
      return expandPath(prefix.trim())
    })
    requireBoolean(`vault "${vault.id}".default`, vault.default)
    if (vault.default) defaultCount += 1
    return { id: vault.id, path: resolvedPath, match, default: vault.default }
  })
  if (defaultCount > 1) throw new Error('dsh-personal-kb: at most one vault may set default: true')

  if (typeof rawDaily.reportDir !== 'string' || rawDaily.reportDir.trim() === '') {
    throw new Error('dsh-personal-kb: daily.reportDir must not be empty')
  }
  const reportDir = expandPath(rawDaily.reportDir.trim())
  const watchPackages = rawDaily.watchPackages.map(pkg => pkg.trim()).filter(Boolean)

  return {
    vaults,
    recall: rawRecall,
    distill: {
      ...rawDistill,
      provider: rawDistill.provider.trim(),
      model: rawDistill.model.trim(),
      reasoningEffort: rawDistill.reasoningEffort.trim(),
    },
    daily: {
      ...rawDaily,
      reportDir,
      watchPackages: [...new Set(watchPackages)],
    },
  }
}
