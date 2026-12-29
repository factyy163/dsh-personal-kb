import { homedir } from 'node:os'
import path from 'node:path'
import { resolveConfig, type ResolvedConfig } from './config.js'
import type { KbLogger } from './kb-distill.js'
import { loadModelCatalog, type ModelCatalogView } from './kb-model-catalog.js'
import type { WorkspaceVaultAssignments, WorkspaceVaultRpcAdapter } from './kb-workspace-routes.js'

/** Authenticated Connection RPC channel used by the bundle's Client settings page. */
export const SETTINGS_RPC_CHANNEL = '/personal-kb'
export const SETTINGS_RPC_READ = 'read'
export const SETTINGS_RPC_SAVE = 'save'
export const SETTINGS_RPC_MODELS = 'models'
export const SETTINGS_RPC_WORKSPACE_READ = 'workspace-read'
export const SETTINGS_RPC_WORKSPACE_SAVE = 'workspace-save'

export interface SettingsRpcPeer {
  principal?: { kind?: string }
}

export type SettingsRpcResult =
  | { ok: true; value: unknown }
  | { ok: false; error: { code: string; message: string; details: Record<string, unknown> } }

/** The decoded endpoint signature of `HostConnectionRpc.handle`. */
export type SettingsRpcHandler = (
  endpoint: string,
  payload: unknown,
  signal: AbortSignal,
  peer: SettingsRpcPeer,
) => Promise<SettingsRpcResult>

export interface ConfigEditorLike {
  edit(
    entry: unknown,
    change: (current: Record<string, unknown>, inherited: Record<string, unknown>) => Record<string, unknown>,
  ): Promise<void>
  entries?(): Array<{ options?: { id?: string; name?: string } }>
}

export interface SettingsRpcDeps {
  getEntry: () => unknown
  getEditor: () => ConfigEditorLike | undefined
  /** Effective config of the running plugin instance. */
  getConfig: () => ResolvedConfig
  /** Live model catalog shared with the conversation model picker. */
  getModelCatalog?: () => Promise<ModelCatalogView | undefined>
  /** Durable per-workspace vault overrides for the workspace routing endpoints. */
  workspaceVaults?: WorkspaceVaultRpcAdapter
  packageName?: string
  logger?: KbLogger
}

export interface SettingsHostMeta {
  home: string
  cwd: string
  pathSeparator: string
  caseInsensitivePaths: boolean
}

export interface SettingsRpcScope {
  connection?: {
    rpc?: {
      handle(channel: string, handler: SettingsRpcHandler): () => Promise<void>
    }
  }
  get?: (name: string) => unknown
}

export interface SettingsRpcContextLike {
  fiber?: { entry?: unknown }
  inject?: (deps: string[], callback: (scope: SettingsRpcScope) => void) => unknown
  get?: (name: string) => unknown
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function failure(code: string, message: string): SettingsRpcResult {
  return { ok: false, error: { code, message, details: {} } }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function hostMeta(): SettingsHostMeta {
  return {
    home: homedir(),
    cwd: process.cwd(),
    pathSeparator: path.sep,
    caseInsensitivePaths: process.platform === 'win32',
  }
}

/** Turn an absolute path under the user's home back into the portable `~/...` form. */
function contractHomePath(value: string): string {
  if (!path.isAbsolute(value)) return value
  const home = homedir()
  const relative = path.relative(home, value)
  if (relative === '') return '~'
  if (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) {
    return `~/${relative.split(path.sep).join('/')}`
  }
  return value
}

/** The editable, home-contracted configuration returned to the Client page. */
export function editableConfig(config: ResolvedConfig): ResolvedConfig {
  return {
    vaults: config.vaults.map(vault => ({
      ...vault,
      path: contractHomePath(vault.path),
      match: vault.match.map(contractHomePath),
    })),
    recall: { ...config.recall },
    distill: { ...config.distill },
  }
}

/**
 * Validate a submitted Client configuration through the same cross-field checks
 * as plugin load, and return the normalized/portable config that will be written.
 */
export function validateSettingsPayload(payload: unknown): ResolvedConfig {
  if (!isRecord(payload) || !isRecord(payload.config)) {
    throw new Error('Settings payload must contain a config object')
  }
  const raw = payload.config
  if (!Array.isArray(raw.vaults) || raw.vaults.some(vault => !isRecord(vault))) {
    throw new Error('vaults must be an array of objects')
  }
  if (!isRecord(raw.recall) || !isRecord(raw.distill)) {
    throw new Error('recall and distill must be objects')
  }
  return editableConfig(resolveConfig({
    vaults: raw.vaults as never,
    recall: raw.recall as never,
    distill: raw.distill as never,
  }))
}

function resolveEditableEntry(deps: SettingsRpcDeps, editor: ConfigEditorLike | undefined): unknown {
  const own = deps.getEntry()
  if (own !== undefined) return own
  // `ctx.fiber.entry` is the documented path. The fallback only helps a host
  // that binds the config editor before the plugin fiber exposes its entry.
  try {
    const entries = editor?.entries?.()
    if (Array.isArray(entries)) {
      const matches = entries.filter(entry => entry.options?.name === (deps.packageName ?? 'dsh-personal-kb'))
      if (matches.length === 1) return matches[0]
    }
  } catch {
    // Nothing else to resolve; the caller reports the unavailable state.
  }
  return undefined
}

export function createSettingsRpcHandler(deps: SettingsRpcDeps): SettingsRpcHandler {
  return async (endpoint, payload, signal, peer) => {
    if (peer?.principal?.kind !== 'owner') {
      return failure('personal-kb/forbidden', 'Personal KB settings require owner access.')
    }
    try {
      signal.throwIfAborted()
      if (endpoint === SETTINGS_RPC_READ) {
        const editor = deps.getEditor()
        const entry = resolveEditableEntry(deps, editor)
        return {
          ok: true,
          value: {
            config: editableConfig(deps.getConfig()),
            savable: editor !== undefined && entry !== undefined,
            meta: hostMeta(),
          },
        }
      }
      if (endpoint === SETTINGS_RPC_SAVE) {
        const editor = deps.getEditor()
        const entry = resolveEditableEntry(deps, editor)
        if (editor === undefined || entry === undefined) {
          return failure('personal-kb/config-unavailable', 'Configuration cannot be saved in this profile (config editor is unavailable).')
        }
        const next = validateSettingsPayload(payload)
        await editor.edit(entry, current => {
          // Drop the legacy `daily` section when saving from a profile that
          // still carries it; the feature no longer exists.
          const { daily: _legacyDaily, ...rest } = current
          return {
            ...rest,
            vaults: next.vaults,
            recall: next.recall,
            distill: next.distill,
          }
        })
        return { ok: true, value: { saved: true, config: next, meta: hostMeta() } }
      }
      if (endpoint === SETTINGS_RPC_MODELS) {
        if (deps.getModelCatalog === undefined) {
          return failure('personal-kb/models-unavailable', 'Model catalog is unavailable in this profile.')
        }
        const catalog = await deps.getModelCatalog()
        signal.throwIfAborted()
        if (catalog === undefined) {
          return failure('personal-kb/models-unavailable', 'Model catalog is unavailable in this profile.')
        }
        return { ok: true, value: catalog }
      }
      if (endpoint === SETTINGS_RPC_WORKSPACE_READ) {
        const adapter = deps.workspaceVaults
        if (adapter === undefined) {
          return failure('personal-kb/workspace-unavailable', 'Workspace knowledge-base routing is unavailable in this profile.')
        }
        return { ok: true, value: adapter.read() }
      }
      if (endpoint === SETTINGS_RPC_WORKSPACE_SAVE) {
        const adapter = deps.workspaceVaults
        if (adapter === undefined) {
          return failure('personal-kb/workspace-unavailable', 'Workspace knowledge-base routing is unavailable in this profile.')
        }
        if (!isRecord(payload)) {
          return failure('personal-kb/invalid-workspace-payload', 'Workspace routing payload must be an object')
        }
        const workspaceId = payload.workspaceId
        if (typeof workspaceId !== 'string' || workspaceId.trim() === '') {
          return failure('personal-kb/invalid-workspace-payload', 'workspaceId must be a non-empty string')
        }
        const vaultId = payload.vaultId
        if (vaultId !== null && typeof vaultId !== 'string') {
          return failure('personal-kb/invalid-workspace-payload', 'vaultId must be a string or null')
        }
        const id = workspaceId.trim()
        if (!adapter.hasWorkspace(id)) {
          return failure('personal-kb/workspace-not-found', `Workspace not found: ${id}`)
        }
        if (vaultId !== null && vaultId.trim() === '') {
          return failure('personal-kb/invalid-workspace-vault', 'Vault ID must be a non-empty string or null')
        }
        try {
          const value: WorkspaceVaultAssignments = adapter.save(id, vaultId === null ? null : vaultId.trim())
          return { ok: true, value }
        } catch (error) {
          if (signal.aborted) throw error
          const message = errorMessage(error)
          deps.logger?.warn?.(`personal-kb: workspace routing save failed for ${id}: ${message}`)
          const code = message.includes('Unknown vault')
            ? 'personal-kb/invalid-workspace-vault'
            : 'personal-kb/workspace-save-failed'
          return failure(code, message)
        }
      }
      return failure('personal-kb/unknown-method', `Unknown settings method: ${String(endpoint)}`)
    } catch (error) {
      if (signal.aborted) throw error
      const message = errorMessage(error)
      deps.logger?.warn?.(`personal-kb: settings RPC ${String(endpoint)} failed: ${message}`)
      const code = endpoint === SETTINGS_RPC_WORKSPACE_READ || endpoint === SETTINGS_RPC_WORKSPACE_SAVE
        ? `personal-kb/${String(endpoint)}-failed`
        : endpoint === SETTINGS_RPC_MODELS
        ? 'personal-kb/models-failed'
        : endpoint === SETTINGS_RPC_SAVE
        ? (message.startsWith('personal-kb:') || message.includes('vaults') || message.includes('distill.') || message.includes('recall.') || message.includes('vault '))
          ? 'personal-kb/invalid-config'
          : 'personal-kb/save-failed'
        : 'personal-kb/read-failed'
      return failure(code, message)
    }
  }
}

/** Register the settings RPC channel on the calling scope's Connection service. */
export function registerSettingsRpc(scope: SettingsRpcScope, deps: SettingsRpcDeps): (() => Promise<void>) | undefined {
  const handle = scope.connection?.rpc?.handle
  if (typeof handle !== 'function') return undefined
  return scope.connection!.rpc!.handle(SETTINGS_RPC_CHANNEL, createSettingsRpcHandler(deps))
}

/**
 * Wire the settings RPC only when the Desktop/Web host exposes Connection and a
 * WebServer. Profiles without them (CLI, tests) keep running without a settings
 * page transport.
 */
export function installSettingsRpc(
  ctx: SettingsRpcContextLike,
  getConfig: () => ResolvedConfig,
  logger?: KbLogger,
  options: {
    workspaceVaults?: WorkspaceVaultRpcAdapter
    getModelCatalog?: () => Promise<ModelCatalogView | undefined>
  } = {},
): void {
  if (typeof ctx.inject !== 'function') return
  const getEditor = (scope?: SettingsRpcScope): ConfigEditorLike | undefined => {
    const candidate = (ctx.get?.('configEditor') ?? scope?.get?.('configEditor')) as ConfigEditorLike | undefined
    return candidate !== undefined && typeof candidate.edit === 'function' ? candidate : undefined
  }
  ctx.inject(['connection', 'webServer'], (scope) => {
    try {
      registerSettingsRpc(scope, {
        getEntry: () => ctx.fiber?.entry,
        getEditor: () => getEditor(scope),
        getConfig,
        getModelCatalog: options.getModelCatalog ?? (() => loadModelCatalog(ctx, logger)),
        workspaceVaults: options.workspaceVaults,
        logger,
      })
    } catch (error) {
      logger?.warn?.(`personal-kb: settings RPC registration failed: ${errorMessage(error)}`)
    }
  })
}
