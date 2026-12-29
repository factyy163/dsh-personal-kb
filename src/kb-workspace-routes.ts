import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { KbLogger } from './kb-distill.js'

const FILE_VERSION = 1

/** Browser-safe vault descriptor returned by the workspace routing RPC. */
export interface WorkspaceVaultView {
  id: string
  path: string
  default: boolean
}

/** Complete workspace routing snapshot consumed by the Settings page and menu. */
export interface WorkspaceVaultAssignments {
  vaults: WorkspaceVaultView[]
  assignments: Record<string, string>
}

/**
 * Host-side adapter for workspace -> vault assignments. Kept structural so the
 * settings RPC can be tested without a live DSH workspace registry.
 */
export interface WorkspaceVaultRpcAdapter {
  hasWorkspace(workspaceId: string): boolean
  read(): WorkspaceVaultAssignments
  save(workspaceId: string, vaultId: string | null): WorkspaceVaultAssignments
}

export interface WorkspaceRegistryLike {
  list(): Iterable<unknown>
}

function listWorkspaces(registry: WorkspaceRegistryLike): unknown[] {
  try {
    const list = registry.list()
    return list === null || list === undefined ? [] : [...list]
  } catch {
    return []
  }
}

/** Return the workspace that accounts this Session, using durable membership first. */
export function workspaceIdOfSession(registry: WorkspaceRegistryLike | undefined, sessionId: string): string | undefined {
  if (registry === undefined || typeof sessionId !== 'string' || sessionId === '') return undefined
  for (const raw of listWorkspaces(registry)) {
    if (raw === null || typeof raw !== 'object') continue
    const workspace = raw as {
      id?: unknown
      sessionIds?: unknown
      getSessionHeaders?: () => ReadonlyArray<{ id?: unknown }>
    }
    if (workspace.id === undefined) continue
    if (Array.isArray(workspace.sessionIds)) {
      for (const id of workspace.sessionIds) {
        if (id === sessionId) return String(workspace.id)
      }
    }
    try {
      const headers = typeof workspace.getSessionHeaders === 'function' ? workspace.getSessionHeaders() : []
      if (headers.some(header => header.id === sessionId)) return String(workspace.id)
    } catch {
      // A workspace without readable headers is simply not a membership match.
    }
  }
  return undefined
}

/** Whether a workspace id is still present in the live registry. */
export function workspaceExists(registry: WorkspaceRegistryLike | undefined, workspaceId: string): boolean {
  if (registry === undefined || typeof workspaceId !== 'string' || workspaceId === '') return false
  return listWorkspaces(registry).some(raw => {
    const workspace = raw as { id?: unknown } | null
    return workspace !== null && typeof workspace === 'object' && String(workspace.id ?? '') === workspaceId
  })
}

/**
 * Durable workspace -> vault selections.
 *
 * The mapping is intentionally independent from the per-vault SQLite databases:
 * a workspace may be switched before any vault has been resolved for its
 * sessions, and a workspace's selection survives vault reconfiguration as long
 * as the selected vault id still exists. A workspace without a stored selection
 * (including a dangling selection) has no knowledge base: workspace-bound
 * sessions do not fall back to path-prefix/default routing.
 */
export class WorkspaceVaultStore {
  private readonly filePath: string
  private readonly vaultIds: Set<string>
  private readonly logger?: KbLogger
  private readonly assignments = new Map<string, string>()

  constructor(options: {
    filePath: string
    vaultIds: readonly string[]
    logger?: KbLogger
    /** Old vault ids adopted by renamed vaults; their workspace selections follow the rename. */
    renamedVaultIds?: ReadonlyMap<string, string>
  }) {
    this.filePath = options.filePath
    this.vaultIds = new Set(options.vaultIds)
    this.logger = options.logger
    this.load()
    this.applyRenames(options.renamedVaultIds)
  }

  private applyRenames(renamedVaultIds: ReadonlyMap<string, string> | undefined): void {
    if (renamedVaultIds === undefined || renamedVaultIds.size === 0) return
    let changed = false
    for (const [workspaceId, vaultId] of this.assignments) {
      const next = renamedVaultIds.get(vaultId)
      if (next !== undefined && next !== vaultId && this.vaultIds.has(next)) {
        this.assignments.set(workspaceId, next)
        changed = true
      }
    }
    if (!changed) return
    try {
      this.persist()
    } catch (error) {
      this.logger?.warn?.(`personal-kb: could not persist renamed workspace vault selections: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private load(): void {
    let raw: string
    try {
      raw = readFileSync(this.filePath, 'utf8')
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code
      if (code !== 'ENOENT') {
        this.logger?.warn?.(`personal-kb: cannot read workspace routing file ${this.filePath}: ${error instanceof Error ? error.message : String(error)}`)
      }
      return
    }
    try {
      const parsed = JSON.parse(raw) as { version?: unknown; workspaces?: unknown }
      if (parsed === null || typeof parsed !== 'object' || parsed.workspaces === null || typeof parsed.workspaces !== 'object' || Array.isArray(parsed.workspaces)) {
        throw new Error('expected an object with a workspaces map')
      }
      if (parsed.version !== undefined && parsed.version !== FILE_VERSION) {
        this.logger?.warn?.(`personal-kb: workspace routing file has unsupported version ${String(parsed.version)}; ignoring it`)
        return
      }
      for (const [workspaceId, vaultId] of Object.entries(parsed.workspaces as Record<string, unknown>)) {
        if (typeof workspaceId === 'string' && workspaceId !== '' && typeof vaultId === 'string' && vaultId !== '') {
          this.assignments.set(workspaceId, vaultId)
        }
      }
    } catch (error) {
      this.logger?.warn?.(`personal-kb: ignoring malformed workspace routing file ${this.filePath}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private persist(): void {
    mkdirSync(path.dirname(this.filePath), { recursive: true })
    const temp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`
    const workspaces = Object.fromEntries([...this.assignments.entries()].sort(([a], [b]) => a.localeCompare(b)))
    try {
      writeFileSync(temp, `${JSON.stringify({ version: FILE_VERSION, workspaces }, null, 2)}\n`, 'utf8')
      renameSync(temp, this.filePath)
    } catch (error) {
      try {
        unlinkSync(temp)
      } catch {
        // Preserve the original persistence error.
      }
      throw error
    }
  }

  /** Selected vault for a workspace; undefined means no knowledge base. */
  get(workspaceId: string): string | undefined {
    const vaultId = this.assignments.get(workspaceId)
    return vaultId !== undefined && this.vaultIds.has(vaultId) ? vaultId : undefined
  }

  /** Effective assignments (only still-configured vault ids). */
  list(): Record<string, string> {
    const result: Record<string, string> = {}
    for (const [workspaceId, vaultId] of [...this.assignments.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      if (this.vaultIds.has(vaultId)) result[workspaceId] = vaultId
    }
    return result
  }

  /** Set or clear one workspace selection. Persists atomically and rolls back memory on failure. */
  set(workspaceId: string, vaultId: string | null): Record<string, string> {
    if (typeof workspaceId !== 'string' || workspaceId.trim() === '') throw new Error('Workspace ID must be a non-empty string')
    const id = workspaceId.trim()
    const previous = this.assignments.get(id)
    if (vaultId === null) {
      if (previous === undefined) return this.list()
      this.assignments.delete(id)
    } else {
      if (typeof vaultId !== 'string' || vaultId.trim() === '') throw new Error('Vault ID must be a non-empty string or null')
      const target = vaultId.trim()
      if (!this.vaultIds.has(target)) throw new Error(`Unknown vault: ${target}`)
      if (previous === target) return this.list()
      this.assignments.set(id, target)
    }
    try {
      this.persist()
    } catch (error) {
      if (previous === undefined) this.assignments.delete(id)
      else this.assignments.set(id, previous)
      throw error
    }
    return this.list()
  }
}

export interface WorkspaceVaultAdapterDeps {
  store: WorkspaceVaultStore
  registry: WorkspaceRegistryLike | undefined
  vaults: () => readonly { id: string; path: string; default: boolean }[]
  onChanged?: (workspaceId: string) => void
}

/** Combine the store and live registry for the settings RPC. */
export function createWorkspaceVaultAdapter(deps: WorkspaceVaultAdapterDeps): WorkspaceVaultRpcAdapter {
  const view = (): WorkspaceVaultAssignments => ({
    vaults: deps.vaults().map(vault => ({ id: vault.id, path: vault.path, default: vault.default })),
    assignments: deps.store.list(),
  })
  return {
    hasWorkspace: workspaceId => workspaceExists(deps.registry, workspaceId),
    read: view,
    save(workspaceId, vaultId) {
      const id = typeof workspaceId === 'string' ? workspaceId.trim() : ''
      if (id === '') throw new Error('Workspace ID must be a non-empty string')
      if (!workspaceExists(deps.registry, id)) throw new Error(`Workspace not found: ${id}`)
      deps.store.set(id, vaultId)
      deps.onChanged?.(id)
      return view()
    },
  }
}
