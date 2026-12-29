import path from 'node:path'
import type { VaultConfig } from './config.js'

export interface SessionRoute {
  sessionId: string
  vaultId: string
  cwd: string
  resolvedAt: number
}

function normalized(value: string): string {
  const resolved = path.resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function trimmed(value: string): string {
  if (value === path.sep) return value
  if (process.platform === 'win32' && /^[a-z]:\\$/i.test(value)) return value
  if (value.length > 1 && (value.endsWith(path.sep) || value.endsWith('/') || value.endsWith('\\'))) {
    return value.replace(/[\\/]+$/, '') || value
  }
  return value
}

function containsPath(candidate: string, prefix: string): boolean {
  const child = trimmed(candidate)
  const parent = trimmed(prefix)
  if (child === parent) return true
  if (parent.endsWith(path.sep) || parent === '/') return child.startsWith(parent)
  return child.startsWith(parent + path.sep)
}

interface PrefixRule {
  vault: VaultConfig
  prefix: string
  length: number
}

/**
 * Deterministic workspace router.
 *
 * The longest matching prefix wins, and a prefix only matches on a path boundary:
 * `/work/alpha` matches `/work/alpha` and `/work/alpha/sub`, never `/work/alphabet`.
 * A workspace-bound Session uses only its workspace selection (from
 * `workspaceRoutesPath`): a missing or dangling selection means the workspace
 * has no knowledge base, and it never falls back to prefix rules or the default
 * vault. Sessions that do not belong to any workspace still route by prefix or
 * the default vault. A route is pinned to the session on first use and reused
 * for every later recall, tool call and archive distillation in that session.
 */
export class KbRouter {
  private readonly vaults: readonly VaultConfig[]
  private readonly byId: Map<string, VaultConfig>
  private readonly rules: PrefixRule[]
  private readonly defaultVault: VaultConfig | null
  private readonly sessionRoutes = new Map<string, SessionRoute>()
  private readonly routeWorkspaces = new Map<string, string>()
  private readonly workspaceOf?: (sessionId: string) => string | undefined
  private readonly getWorkspaceVault?: (workspaceId: string) => string | undefined
  private readonly now: () => number

  constructor(vaults: readonly VaultConfig[], options: {
    now?: () => number
    /** Durable workspace membership for a Session, when the Host can supply it. */
    workspaceOf?: (sessionId: string) => string | undefined
    /** Selected vault id for a workspace; undefined means "no knowledge base". */
    getWorkspaceVault?: (workspaceId: string) => string | undefined
  } = {}) {
    this.vaults = vaults.map(vault => ({
      ...vault,
      match: [...vault.match],
    }))
    this.byId = new Map(this.vaults.map(vault => [vault.id, vault]))
    this.now = options.now ?? Date.now
    this.workspaceOf = options.workspaceOf
    this.getWorkspaceVault = options.getWorkspaceVault
    this.rules = []
    for (const vault of this.vaults) {
      for (const rawPrefix of vault.match) {
        const prefix = trimmed(normalized(rawPrefix))
        this.rules.push({ vault, prefix, length: prefix.length })
      }
    }
    this.defaultVault = this.vaults.find(vault => vault.default) ?? null
  }

  /** Resolve a plain workspace path. Pure: does not touch the per-session pin cache. */
  resolve(workspacePath: string | undefined | null): VaultConfig | null {
    if (typeof workspacePath !== 'string' || workspacePath.trim() === '') return null
    const candidate = trimmed(normalized(workspacePath))
    let best: PrefixRule | null = null
    for (const rule of this.rules) {
      if (containsPath(candidate, rule.prefix) && (best === null || rule.length > best.length)) {
        best = rule
      }
    }
    return best?.vault ?? this.defaultVault
  }

  /**
   * Resolve a Session. Workspace-bound Sessions use only their workspace
   * selection (and can resolve without a cwd); an unselected or dangling
   * workspace has no vault and never falls back to prefix/default routing.
   * Sessions outside any workspace use an existing pin, then the cwd
   * prefix/default route.
   */
  resolveForSession(sessionId: string, workspacePath?: string | null): VaultConfig | null {
    const workspaceId = this.workspaceOf?.(sessionId)
    if (workspaceId !== undefined) {
      const mappedVaultId = this.getWorkspaceVault?.(workspaceId)
      const mappedVault = mappedVaultId === undefined ? undefined : this.byId.get(mappedVaultId)
      if (mappedVault === undefined) {
        // "No knowledge base" is a deliberate workspace state. Drop any pin
        // left from an earlier selection so the whole workspace stays unbound.
        this.forgetSession(sessionId)
        return null
      }
      this.pinSession(sessionId, mappedVault, workspaceId, workspacePath)
      return mappedVault
    }
    const pinned = this.sessionRoutes.get(sessionId)
    if (pinned !== undefined) {
      const vault = this.byId.get(pinned.vaultId)
      if (vault !== undefined) {
        if (workspaceId !== undefined) this.routeWorkspaces.set(sessionId, workspaceId)
        return vault
      }
      this.sessionRoutes.delete(sessionId)
      this.routeWorkspaces.delete(sessionId)
    }
    if (typeof workspacePath !== 'string' || workspacePath.trim() === '') return null
    const vault = this.resolve(workspacePath)
    if (vault !== null) {
      this.pinSession(sessionId, vault, workspaceId, workspacePath)
    }
    return vault
  }

  private pinSession(sessionId: string, vault: VaultConfig, workspaceId: string | undefined, workspacePath?: string | null): void {
    const existing = this.sessionRoutes.get(sessionId)
    const cwd = typeof workspacePath === 'string' && workspacePath.trim() !== ''
      ? path.resolve(workspacePath)
      : (existing?.cwd ?? '')
    this.sessionRoutes.set(sessionId, {
      sessionId,
      vaultId: vault.id,
      cwd,
      resolvedAt: this.now(),
    })
    if (workspaceId !== undefined) this.routeWorkspaces.set(sessionId, workspaceId)
  }

  routeOf(sessionId: string): SessionRoute | undefined {
    return this.sessionRoutes.get(sessionId)
  }

  /** Whether the Session belongs to a workspace, whose selection owns its route. */
  hasWorkspace(sessionId: string): boolean {
    return this.workspaceOf?.(sessionId) !== undefined
  }

  forgetSession(sessionId: string): void {
    this.sessionRoutes.delete(sessionId)
    this.routeWorkspaces.delete(sessionId)
  }

  /**
   * Drop pins belonging to a workspace after its vault selection changes, so
   * existing Sessions resolve again from the new mapping (or no knowledge base).
   */
  invalidateWorkspace(workspaceId: string): void {
    for (const [sessionId, pinnedWorkspace] of this.routeWorkspaces) {
      if (pinnedWorkspace === workspaceId) {
        this.sessionRoutes.delete(sessionId)
        this.routeWorkspaces.delete(sessionId)
      }
    }
  }

  getVault(vaultId: string): VaultConfig | undefined {
    return this.byId.get(vaultId)
  }

  getVaults(): readonly VaultConfig[] {
    return this.vaults
  }

  getDefaultVault(): VaultConfig | null {
    return this.defaultVault
  }

  /** Exposed for diagnostics and tests. */
  getRuleCount(): number {
    return this.rules.length
  }
}
