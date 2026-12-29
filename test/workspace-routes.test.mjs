import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { KbRouter } from '../dist/kb-router.js'
import {
  createWorkspaceVaultAdapter,
  WorkspaceVaultStore,
  workspaceExists,
  workspaceIdOfSession,
} from '../dist/kb-workspace-routes.js'

function tempDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dsh-personal-kb-workspaces-'))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 }))
  return dir
}

test('workspace vault assignments persist atomically, clear, and reject unknown vaults', (t) => {
  const dir = tempDir(t)
  const file = path.join(dir, 'workspace-vaults.json')
  const store = new WorkspaceVaultStore({ filePath: file, vaultIds: ['work', 'general'] })
  assert.deepEqual(store.list(), {})
  assert.equal(store.get('ws1'), undefined)
  assert.deepEqual(store.set('ws1', 'work'), { ws1: 'work' })
  assert.equal(store.get('ws1'), 'work')
  const onDisk = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(onDisk, { version: 1, workspaces: { ws1: 'work' } })

  const reopened = new WorkspaceVaultStore({ filePath: file, vaultIds: ['work', 'general'] })
  assert.equal(reopened.get('ws1'), 'work')
  assert.throws(() => reopened.set('ws1', 'missing'), /Unknown vault/)
  assert.equal(reopened.get('ws1'), 'work', 'a rejected vault must not mutate the assignment')
  assert.throws(() => reopened.set('  ', 'work'), /Workspace ID/)
  assert.deepEqual(reopened.set('ws1', null), {})
  assert.equal(reopened.get('ws1'), undefined)
  assert.deepEqual(new WorkspaceVaultStore({ filePath: file, vaultIds: ['work', 'general'] }).list(), {})
})

test('workspace vault assignments support Chinese vault names', (t) => {
  const dir = tempDir(t)
  const file = path.join(dir, 'workspace-vaults.json')
  const store = new WorkspaceVaultStore({ filePath: file, vaultIds: ['工作', 'general'] })
  assert.deepEqual(store.set('ws-zh', '工作'), { 'ws-zh': '工作' })
  assert.equal(store.get('ws-zh'), '工作')
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { version: 1, workspaces: { 'ws-zh': '工作' } })
  const reopened = new WorkspaceVaultStore({ filePath: file, vaultIds: ['工作', 'general'] })
  assert.equal(reopened.get('ws-zh'), '工作')
  assert.throws(() => reopened.set('ws-zh', '不存在'), /Unknown vault/)
})

test('workspace vault selections follow a renamed vault id', (t) => {
  const dir = tempDir(t)
  const file = path.join(dir, 'workspace-vaults.json')
  writeFileSync(file, JSON.stringify({ version: 1, workspaces: { 'ws-zh': '旧名称', 'ws-keep': 'general' } }), 'utf8')
  const store = new WorkspaceVaultStore({
    filePath: file,
    vaultIds: ['中文知识库', 'general'],
    renamedVaultIds: new Map([['旧名称', '中文知识库']]),
  })
  assert.equal(store.get('ws-zh'), '中文知识库')
  assert.equal(store.get('ws-keep'), 'general')
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {
    version: 1,
    workspaces: { 'ws-keep': 'general', 'ws-zh': '中文知识库' },
  })
})

test('workspace vault assignments hide dangling vault ids and survive a malformed-file read', (t) => {
  const dir = tempDir(t)
  const file = path.join(dir, 'workspace-vaults.json')
  writeFileSync(file, JSON.stringify({ version: 1, workspaces: { wsOld: 'deleted-vault', wsGood: 'general' } }), 'utf8')
  const logs = []
  const store = new WorkspaceVaultStore({
    filePath: file,
    vaultIds: ['work', 'general'],
    logger: { info() {}, error() {}, warn: message => logs.push(message) },
  })
  assert.equal(store.get('wsOld'), undefined)
  assert.deepEqual(store.list(), { wsGood: 'general' })

  writeFileSync(file, '{ not json', 'utf8')
  const malformed = new WorkspaceVaultStore({
    filePath: file,
    vaultIds: ['work', 'general'],
    logger: { info() {}, error() {}, warn: message => logs.push(message) },
  })
  assert.deepEqual(malformed.list(), {})
  assert.ok(logs.some(message => message.includes('malformed workspace routing file')))
})

test('workspace membership prefers durable sessionIds and falls back to headers', () => {
  const registry = {
    list() {
      return [
        { id: 'ws-a', getSessionHeaders: () => [{ id: 's-header' }] },
        { id: 'ws-b', sessionIds: ['s-member'] },
        { id: 'ws-c', sessionIds: ['s-other'] },
      ]
    },
  }
  assert.equal(workspaceIdOfSession(registry, 's-member'), 'ws-b')
  assert.equal(workspaceIdOfSession(registry, 's-header'), 'ws-a')
  assert.equal(workspaceIdOfSession(registry, 's-none'), undefined)
  assert.equal(workspaceIdOfSession(undefined, 's-member'), undefined)
  assert.equal(workspaceExists(registry, 'ws-c'), true)
  assert.equal(workspaceExists(registry, 'ws-missing'), false)
})

test('workspace routing adapter validates workspaces/vaults and reports changes', (t) => {
  const dir = tempDir(t)
  const file = path.join(dir, 'workspace-vaults.json')
  const registry = { list: () => [{ id: 'ws-a', sessionIds: [] }, { id: 'ws-b', sessionIds: ['s2'] }] }
  const store = new WorkspaceVaultStore({ filePath: file, vaultIds: ['work', 'general'] })
  const changed = []
  const adapter = createWorkspaceVaultAdapter({
    store,
    registry,
    vaults: () => [
      { id: 'work', path: 'C:/work-vault', default: false },
      { id: 'general', path: 'C:/general-vault', default: true },
    ],
    onChanged: workspaceId => changed.push(workspaceId),
  })
  assert.equal(adapter.hasWorkspace('ws-a'), true)
  assert.equal(adapter.hasWorkspace('ws-missing'), false)
  assert.deepEqual(adapter.read(), {
    vaults: [
      { id: 'work', path: 'C:/work-vault', default: false },
      { id: 'general', path: 'C:/general-vault', default: true },
    ],
    assignments: {},
  })
  const saved = adapter.save('ws-b', 'work')
  assert.deepEqual(saved.assignments, { 'ws-b': 'work' })
  assert.deepEqual(changed, ['ws-b'])
  assert.equal(store.get('ws-b'), 'work')
  assert.throws(() => adapter.save('ws-missing', 'work'), /Workspace not found/)
  assert.throws(() => adapter.save('ws-b', 'missing'), /Unknown vault/)
  assert.deepEqual(adapter.save('ws-b', null).assignments, {})
  assert.deepEqual(changed, ['ws-b', 'ws-b'])
})

test('KbRouter workspace selections win over path rules; an unselected workspace has no knowledge base', (t) => {
  const root = tempDir(t)
  const workDir = path.join(root, 'work', 'project')
  const otherDir = path.join(root, 'other')
  const vaults = [
    { id: 'work', path: path.join(root, 'vault-work'), match: [path.join(root, 'work')], default: false },
    { id: 'general', path: path.join(root, 'vault-general'), match: [], default: true },
  ]
  const sessionWorkspace = new Map([['s1', 'ws1'], ['s2', 'ws1'], ['s3', 'ws2'], ['s4', 'ws2']])
  let mapping = { ws1: 'work' }
  const router = new KbRouter(vaults, {
    workspaceOf: sessionId => sessionWorkspace.get(sessionId),
    getWorkspaceVault: workspaceId => mapping[workspaceId],
  })
  assert.equal(router.resolveForSession('s1', otherDir)?.id, 'work', 'workspace mapping overrides the default/path route')
  assert.equal(router.resolveForSession('s2')?.id, 'work', 'a workspace mapping applies even without cwd')
  assert.equal(router.hasWorkspace('s1'), true)
  assert.equal(router.hasWorkspace('not-in-a-workspace'), false)

  mapping = { ws1: 'general' }
  assert.equal(router.resolveForSession('s1', workDir)?.id, 'general', 'changed mapping overrides an existing pin')

  mapping = { ws1: 'work' }
  assert.equal(router.resolveForSession('s1', workDir)?.id, 'work')
  mapping = {}
  assert.equal(router.resolveForSession('s1', workDir), null, 'a workspace with no selection never falls back to path/default routing')
  assert.equal(router.routeOf('s1'), undefined, 'clearing the selection drops a stale pin even before invalidation')
  assert.equal(router.resolveForSession('s2'), null, 'a workspace without a selection resolves to null without cwd')

  mapping = { ws1: 'general' }
  assert.equal(router.resolveForSession('s1', workDir)?.id, 'general')
  mapping = {}
  router.invalidateWorkspace('ws1')
  assert.equal(router.resolveForSession('s1', workDir), null, 'invalidating a workspace whose selection was removed still yields no vault')
  assert.equal(router.resolveForSession('s2'), null)

  mapping = { ws2: 'deleted-vault' }
  assert.equal(router.resolveForSession('s3', otherDir), null, 'a dangling vault selection means no knowledge base for the workspace')
  assert.equal(router.resolveForSession('s4', workDir), null, 'a dangling selection does not fall back to a matching prefix')

  mapping = { ws2: 'work' }
  assert.equal(router.resolveForSession('s3')?.id, 'work')
  router.forgetSession('s3')
  assert.equal(router.routeOf('s3'), undefined)
  assert.equal(router.resolveForSession('s3', otherDir)?.id, 'work')

  // Sessions outside every workspace preserve the original path-only behavior.
  assert.equal(router.resolveForSession('ungrouped', workDir)?.id, 'work')
  assert.equal(router.resolveForSession('ungrouped-other', otherDir)?.id, 'general')

  // A router without workspace callbacks is entirely path/default driven.
  const plain = new KbRouter(vaults)
  assert.equal(plain.resolveForSession('s4', otherDir)?.id, 'general')
  assert.equal(plain.resolveForSession('s4', workDir)?.id, 'general', 'an existing pin still wins over a later cwd')
  plain.invalidateWorkspace('ws1')
  assert.equal(plain.resolveForSession('s4', workDir)?.id, 'general')
})

test('KbRouter routes sessions to vaults with Chinese names', (t) => {
  const root = tempDir(t)
  const workDir = path.join(root, 'work', '项目')
  const vaults = [
    { id: '项目知识库', path: path.join(root, 'vault-zh'), match: [path.join(root, 'work')], default: false },
    { id: '通用知识库', path: path.join(root, 'vault-general'), match: [], default: true },
  ]
  const mapping = { ws1: '项目知识库' }
  const router = new KbRouter(vaults, {
    workspaceOf: sessionId => (sessionId === 's1' ? 'ws1' : undefined),
    getWorkspaceVault: workspaceId => mapping[workspaceId],
  })
  assert.equal(router.resolveForSession('s1', workDir)?.id, '项目知识库')
  assert.equal(router.resolveForSession('s2', workDir)?.id, '项目知识库')
  assert.equal(router.resolveForSession('s3', path.join(root, 'other'))?.id, '通用知识库')
  assert.equal(router.getVault('通用知识库')?.id, '通用知识库')
})
