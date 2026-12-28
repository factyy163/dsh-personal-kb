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
 * Deterministic workspace-prefix router.
 *
 * The longest matching prefix wins, and a prefix only matches on a path boundary:
 * `/work/alpha` matches `/work/alpha` and `/work/alpha/sub`, never `/work/alphabet`.
 * A route is pinned to the session on first use and reused for every later recall,
 * tool call and archive distillation in that session.
 */
export class KbRouter {
  private readonly vaults: readonly VaultConfig[]
  private readonly byId: Map<string, VaultConfig>
  private readonly rules: PrefixRule[]
  private readonly defaultVault: VaultConfig | null
  private readonly sessionRoutes = new Map<string, SessionRoute>()
  private readonly now: () => number

  constructor(vaults: readonly VaultConfig[], options: { now?: () => number } = {}) {
    this.vaults = vaults.map(vault => ({
      ...vault,
      match: [...vault.match],
    }))
    this.byId = new Map(this.vaults.map(vault => [vault.id, vault]))
    this.now = options.now ?? Date.now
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
   * Resolve once, then pin the result to the session. A missing cwd can still use an
   * existing pin; a pinned route always wins over the current directory.
   */
  resolveForSession(sessionId: string, workspacePath?: string | null): VaultConfig | null {
    const pinned = this.sessionRoutes.get(sessionId)
    if (pinned !== undefined) {
      const vault = this.byId.get(pinned.vaultId)
      if (vault !== undefined) return vault
      this.sessionRoutes.delete(sessionId)
    }
    if (typeof workspacePath !== 'string' || workspacePath.trim() === '') return null
    const vault = this.resolve(workspacePath)
    if (vault !== null) {
      this.sessionRoutes.set(sessionId, {
        sessionId,
        vaultId: vault.id,
        cwd: path.resolve(workspacePath),
        resolvedAt: this.now(),
      })
    }
    return vault
  }

  routeOf(sessionId: string): SessionRoute | undefined {
    return this.sessionRoutes.get(sessionId)
  }

  forgetSession(sessionId: string): void {
    this.sessionRoutes.delete(sessionId)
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
