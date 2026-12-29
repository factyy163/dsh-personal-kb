import { homedir } from 'node:os'
import path from 'node:path'
import { resolveConfig, type ResolvedConfig } from './config.js'
import type { KbLogger } from './kb-distill.js'
import { loadModelCatalog, type ModelCatalogView } from './kb-model-catalog.js'
import {
  contractHomePath,
  isRecord,
  VaultSummaryError,
  type VaultExportFormat,
  type VaultInspectorAdapter,
} from './kb-summary.js'
import type { WorkspaceVaultAssignments, WorkspaceVaultRpcAdapter } from './kb-workspace-routes.js'

/** Authenticated Connection RPC channel used by the bundle's Client settings page. */
export const SETTINGS_RPC_CHANNEL = '/personal-kb'
export const SETTINGS_RPC_READ = 'read'
export const SETTINGS_RPC_SAVE = 'save'
export const SETTINGS_RPC_MODELS = 'models'
export const SETTINGS_RPC_WORKSPACE_READ = 'workspace-read'
export const SETTINGS_RPC_WORKSPACE_SAVE = 'workspace-save'
export const SETTINGS_RPC_VAULT_READ = 'vault-read'
export const SETTINGS_RPC_VAULT_ENTRY_UPDATE = 'vault-entry-update'
export const SETTINGS_RPC_VAULT_ENTRY_DELETE = 'vault-entry-delete'
export const SETTINGS_RPC_VAULT_EXPORT = 'vault-export'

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
  /** Durable per-workspace vault selections for the workspace routing endpoints. */
  workspaceVaults?: WorkspaceVaultRpcAdapter
  /** Vault summaries, entry corrections and exports for the viewer endpoints. */
  vaultInspector?: VaultInspectorAdapter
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

function requireVaultPayload(payload: unknown): Record<string, unknown> {
  if (!isRecord(payload)) {
    throw new VaultSummaryError('invalid-vault-payload', 'Vault payload must be an object')
  }
  return payload
}

function requireVaultString(payload: Record<string, unknown>, field: string): string {
  const value = payload[field]
  if (typeof value !== 'string' || value.trim() === '') {
    throw new VaultSummaryError('invalid-vault-payload', `${field} must be a non-empty string`)
  }
  return value.trim()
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
      if (endpoint === SETTINGS_RPC_VAULT_READ
        || endpoint === SETTINGS_RPC_VAULT_ENTRY_UPDATE
        || endpoint === SETTINGS_RPC_VAULT_ENTRY_DELETE
        || endpoint === SETTINGS_RPC_VAULT_EXPORT) {
        const inspector = deps.vaultInspector
        if (inspector === undefined) {
          return failure('personal-kb/vault-unavailable', 'Knowledge base viewing and export are unavailable in this profile.')
        }
        const body = requireVaultPayload(payload)
        const vaultId = requireVaultString(body, 'vaultId')
        if (endpoint === SETTINGS_RPC_VAULT_READ) {
          return { ok: true, value: inspector.read(vaultId) }
        }
        if (endpoint === SETTINGS_RPC_VAULT_ENTRY_UPDATE) {
          const entryId = requireVaultString(body, 'entryId')
          if (!isRecord(body.patch)) {
            throw new VaultSummaryError('invalid-entry', 'Entry patch must be an object')
          }
          const expectedUpdatedAt = body.expectedUpdatedAt
          if (expectedUpdatedAt !== undefined
            && (typeof expectedUpdatedAt !== 'number' || !Number.isFinite(expectedUpdatedAt))) {
            throw new VaultSummaryError('invalid-entry', 'expectedUpdatedAt must be a finite number')
          }
          return {
            ok: true,
            value: inspector.updateEntry(vaultId, entryId, body.patch, expectedUpdatedAt as number | undefined),
          }
        }
        if (endpoint === SETTINGS_RPC_VAULT_ENTRY_DELETE) {
          const entryId = requireVaultString(body, 'entryId')
          return { ok: true, value: inspector.deleteEntry(vaultId, entryId) }
        }
        const rawFormat = body.format === undefined ? 'all' : body.format
        if (rawFormat !== 'md' && rawFormat !== 'json' && rawFormat !== 'all') {
          throw new VaultSummaryError('invalid-export-format', 'Export format must be md, json or all')
        }
        return { ok: true, value: inspector.exportVault(vaultId, rawFormat as VaultExportFormat) }
      }
      return failure('personal-kb/unknown-method', `Unknown settings method: ${String(endpoint)}`)
    } catch (error) {
      if (signal.aborted) throw error
      const message = errorMessage(error)
      deps.logger?.warn?.(`personal-kb: settings RPC ${String(endpoint)} failed: ${message}`)
      if (error instanceof VaultSummaryError) {
        return failure(`personal-kb/${error.code}`, message)
      }
      const code = endpoint === SETTINGS_RPC_WORKSPACE_READ || endpoint === SETTINGS_RPC_WORKSPACE_SAVE
        ? `personal-kb/${String(endpoint)}-failed`
        : endpoint === SETTINGS_RPC_MODELS
        ? 'personal-kb/models-failed'
        : endpoint === SETTINGS_RPC_VAULT_READ
        ? 'personal-kb/vault-read-failed'
        : endpoint === SETTINGS_RPC_VAULT_ENTRY_UPDATE
        ? 'personal-kb/entry-update-failed'
        : endpoint === SETTINGS_RPC_VAULT_ENTRY_DELETE
        ? 'personal-kb/entry-delete-failed'
        : endpoint === SETTINGS_RPC_VAULT_EXPORT
        ? 'personal-kb/vault-export-failed'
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
    vaultInspector?: VaultInspectorAdapter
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
        vaultInspector: options.vaultInspector,
        logger,
      })
    } catch (error) {
      logger?.warn?.(`personal-kb: settings RPC registration failed: ${errorMessage(error)}`)
    }
  })
}
