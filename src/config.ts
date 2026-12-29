import { homedir } from 'node:os'
import path from 'node:path'
import Schema from '@deepseek-ai/schemastery'

export type DistillMode = 'auto' | 'llm' | 'rule'
export type DistillModelMode = 'follow' | 'fixed'

/** Vault names may use any Unicode letter/number (including Chinese), ".", "_" or "-". */
export const VAULT_ID_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N}._-]{0,63}$/u

export interface VaultConfig {
  /** Stable name/identifier used in prompts, tools and the database. Supports Chinese and other Unicode letters. */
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
  /**
   * Where the extraction model comes from:
   * - `follow`: the archived session's last request route (falling back to the DSH default model)
   * - `fixed`: `provider`/`model`, regardless of the archived session
   *
   * Optional on input so profiles written before this field existed keep working:
   * `resolveConfig()` infers `fixed` when a provider/model pair is present and `follow` otherwise.
   */
  modelMode?: DistillModelMode
  /** Fixed extraction route. Required in fixed mode; retained but ignored in follow mode. */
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

export interface Config {
  vaults: VaultConfig[]
  recall: RecallConfig
  distill: DistillConfig
  /** JSON file holding per-workspace vault overrides. `~` expands to the home directory. */
  workspaceRoutesPath: string
}

export type PartialConfig = {
  vaults?: VaultConfig[]
  recall?: Partial<RecallConfig>
  distill?: Partial<DistillConfig>
}

export interface ResolvedConfig {
  vaults: VaultConfig[]
  recall: RecallConfig
  distill: ResolvedDistillConfig
}

export interface ResolvedDistillConfig extends Omit<DistillConfig, 'modelMode'> {
  modelMode: DistillModelMode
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

export const DEFAULT_DISTILL: ResolvedDistillConfig = {
  mode: 'auto',
  modelMode: 'follow',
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

export const DEFAULT_WORKSPACE_ROUTES_PATH = '~/.dsh/kb/workspace-vaults.json'

const VaultSchema: Schema<VaultConfig> = Schema.object({
  id: Schema.string().pattern(VAULT_ID_PATTERN).required(),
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
  modelMode: Schema.union(['follow', 'fixed'] as const),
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

/** Schemastery schema consumed by the DSH loader. Cross-field checks run in {@link resolveConfig}. */
export const Config: Schema<Config> = Schema.object({
  vaults: Schema.array(VaultSchema).default(DEFAULT_VAULTS.map(vault => ({ ...vault, match: [...vault.match] }))),
  recall: RecallSchema.default({ ...DEFAULT_RECALL }),
  distill: DistillSchema.default({ ...DEFAULT_DISTILL }),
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
  // Treat an explicit null (an empty YAML value) like an omitted field so old
  // profiles and hand-written configs infer the mode instead of failing.
  const requestedModelMode = input.distill?.modelMode ?? undefined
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
  if (requestedModelMode !== undefined && requestedModelMode !== 'follow' && requestedModelMode !== 'fixed') {
    throw new Error('dsh-personal-kb: distill.modelMode must be follow or fixed')
  }
  const provider = rawDistill.provider.trim()
  const model = rawDistill.model.trim()
  if ((provider === '') !== (model === '')) {
    throw new Error('dsh-personal-kb: distill.provider and distill.model must both be set or both be empty')
  }
  // Profiles written before modelMode existed: a configured fixed route meant
  // "fixed", while an empty route meant "follow the archived session".
  const modelMode: DistillModelMode = requestedModelMode ?? (provider !== '' ? 'fixed' : 'follow')
  if (modelMode === 'fixed' && provider === '') {
    throw new Error('dsh-personal-kb: distill.modelMode "fixed" requires distill.provider and distill.model')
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

  const seenIds = new Set<string>()
  const seenPaths = new Map<string, string>()
  let defaultCount = 0
  const vaults: VaultConfig[] = rawVaults.map((vault, index) => {
    if (typeof vault.id !== 'string' || !VAULT_ID_PATTERN.test(vault.id)) {
      throw new Error(`dsh-personal-kb: vaults[${index}].id must start with a letter, digit or Chinese character and contain only letters, digits, Chinese characters, ".", "_" or "-" (max 64 characters)`)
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

  return {
    vaults,
    recall: rawRecall,
    distill: {
      ...rawDistill,
      modelMode,
      provider,
      model,
      reasoningEffort: rawDistill.reasoningEffort.trim(),
    },
  }
}
