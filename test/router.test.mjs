import test from 'node:test'
import assert from 'node:assert/strict'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { Config, resolveConfig } from '../dist/config.js'
import { KbRouter } from '../dist/kb-router.js'

const root = path.resolve(tmpdir(), 'dsh-personal-kb-router-test')
const r = (...parts) => path.join(root, ...parts)

function vault(id, matches, isDefault = false) {
  return {
    id,
    path: r('vaults', id),
    match: matches.map(value => path.resolve(root, value)),
    default: isDefault,
  }
}

const vaults = [
  vault('base', ['work']),
  vault('alpha', ['work/alpha']),
  vault('deep', ['work/alpha/deep']),
  vault('beta', ['work/beta']),
  vault('general', [], true),
]

test('longest prefix wins and matching respects path boundaries', () => {
  const router = new KbRouter(vaults)
  assert.equal(router.resolve(r('work', 'x'))?.id, 'base')
  assert.equal(router.resolve(r('work', 'alpha'))?.id, 'alpha')
  assert.equal(router.resolve(r('work', 'alpha', 'children'))?.id, 'alpha')
  assert.equal(router.resolve(r('work', 'alpha', 'deep', 'pkg'))?.id, 'deep')
  // "alphabet" only shares a string prefix with "alpha"; it is not inside it.
  assert.equal(router.resolve(r('work', 'alphabet'))?.id, 'base')
  assert.equal(router.resolve(r('work', 'beta', 'x'))?.id, 'beta')
  assert.equal(router.resolve(r('elsewhere', 'project'))?.id, 'general')
  assert.equal(router.resolve(''), null)
  assert.equal(router.resolve(undefined), null)
})

test('no default vault returns null for an unmatched workspace', () => {
  const router = new KbRouter(vaults.filter(item => !item.default))
  assert.equal(router.resolve(r('other', 'place')), null)
  assert.equal(router.resolve(r('work', 'alpha'))?.id, 'alpha')
})

test('session route is pinned after first resolution', () => {
  let clock = 1000
  const router = new KbRouter(vaults, { now: () => clock })
  assert.equal(router.resolveForSession('s1', r('work', 'alpha', 'sub'))?.id, 'alpha')
  assert.equal(router.routeOf('s1')?.vaultId, 'alpha')
  // A later cwd in the same session must not silently switch vaults.
  assert.equal(router.resolveForSession('s1', r('work', 'beta', 'sub'))?.id, 'alpha')
  clock = 2000
  assert.equal(router.resolveForSession('s2', r('work', 'beta', 'sub'))?.id, 'beta')
  assert.equal(router.routeOf('s2')?.resolvedAt, 2000)
  router.forgetSession('s1')
  assert.equal(router.routeOf('s1'), undefined)
  assert.equal(router.resolveForSession('s1', r('work', 'beta'))?.id, 'beta')
  // An existing pin can be used when no cwd is available.
  assert.equal(router.resolveForSession('s1')?.id, 'beta')
})

test('Windows paths compare case-insensitively', { skip: process.platform !== 'win32' }, () => {
  const router = new KbRouter(vaults)
  const upper = r('WORK', 'ALPHA', 'SUB')
  assert.equal(router.resolve(upper)?.id, 'alpha')
})

test('config schema materializes defaults', () => {
  const parsed = Config({})
  assert.equal(parsed.vaults.length, 1)
  assert.equal(parsed.vaults[0].id, 'general')
  assert.equal(parsed.vaults[0].default, true)
  assert.equal(parsed.distill.mode, 'auto')
  assert.equal(parsed.daily.hour, 4)
  const resolved = resolveConfig(parsed)
  assert.equal(resolved.vaults[0].path, path.join(homedir(), '.dsh', 'kb', 'general'))
  assert.equal(resolved.daily.reportDir, path.join(homedir(), '.dsh', 'kb', 'daily'))
  assert.equal(resolved.recall.limit, 5)
  assert.equal(resolved.distill.dedupSimilarity, 0.82)
})

test('resolveConfig expands ~ and rejects conflicting or invalid vaults', () => {
  const resolved = resolveConfig({
    vaults: [
      { id: 'a', path: '~/kb/a', match: ['~/src/a'], default: true },
      { id: 'b', path: '~/kb/b', match: [], default: false },
    ],
  })
  assert.equal(resolved.vaults[0].path, path.join(homedir(), 'kb', 'a'))
  assert.equal(resolved.vaults[0].match[0], path.join(homedir(), 'src', 'a'))

  assert.throws(() => resolveConfig({
    vaults: [
      { id: 'a', path: r('x'), match: [], default: true },
      { id: 'b', path: r('y'), match: [], default: true },
    ],
  }), /at most one vault/)
  assert.throws(() => resolveConfig({
    vaults: [
      { id: 'a', path: r('x'), match: [], default: false },
      { id: 'a', path: r('y'), match: [], default: false },
    ],
  }), /duplicate vault id/)
  assert.throws(() => resolveConfig({
    vaults: [
      { id: 'a', path: r('same'), match: [], default: false },
      { id: 'b', path: r('same'), match: [], default: false },
    ],
  }), /share the same path/)
  assert.throws(() => resolveConfig({
    vaults: [{ id: 'bad id', path: r('x'), match: [], default: false }],
  }), /must match/)
  assert.throws(() => resolveConfig({
    vaults: [{ id: 'a', path: r('x'), match: [''], default: false }],
  }), /non-empty paths/)
  assert.throws(() => resolveConfig({
    vaults: [{ id: 'a', path: r('x'), match: [], default: false }],
    daily: { hour: 24 },
  }), /daily\.hour/)
  assert.throws(() => resolveConfig({
    vaults: [{ id: 'a', path: r('x'), match: [], default: false }],
    distill: { provider: 'only-provider', model: '' },
  }), /both be set or both be empty/)
  assert.doesNotThrow(() => resolveConfig({
    vaults: [{ id: 'a', path: r('x'), match: [], default: false }],
    distill: { provider: 'provider', model: 'model' },
  }))
})
