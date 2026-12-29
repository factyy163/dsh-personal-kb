import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  SETTINGS_RPC_CHANNEL,
  SETTINGS_RPC_MODELS,
  SETTINGS_RPC_READ,
  SETTINGS_RPC_SAVE,
  SETTINGS_RPC_VAULT_ENTRY_DELETE,
  SETTINGS_RPC_VAULT_ENTRY_UPDATE,
  SETTINGS_RPC_VAULT_EXPORT,
  SETTINGS_RPC_VAULT_READ,
  SETTINGS_RPC_WORKSPACE_READ,
  SETTINGS_RPC_WORKSPACE_SAVE,
  createSettingsRpcHandler,
  editableConfig,
  installSettingsRpc,
  registerSettingsRpc,
  validateSettingsPayload,
} from '../dist/kb-settings.js'
import { resolveConfig } from '../dist/config.js'
import { VaultSummaryError } from '../dist/kb-summary.js'
import { createWorkspaceVaultAdapter, WorkspaceVaultStore } from '../dist/kb-workspace-routes.js'

const OWNER = { principal: { kind: 'owner' } }
const GUEST = { principal: { kind: 'guest' } }
const ENTRY = { options: { id: 'personal-kb', name: 'dsh-personal-kb' } }

function sampleConfig() {
  return resolveConfig({
    vaults: [
      { id: 'work', path: '~/.dsh/kb/work', match: ['~/projects/work'], default: false },
      { id: 'general', path: '~/.dsh/kb/general', match: [], default: true },
    ],
    recall: { limit: 5 },
    distill: { mode: 'auto' },
  })
}

function payload(config) {
  return { config: editableConfig(config) }
}

function fakeEditor() {
  const state = { calls: [], written: null }
  const editor = {
    async edit(entry, change) {
      state.calls.push(entry)
      const current = {
        vaults: sampleConfig().vaults,
        recall: sampleConfig().recall,
        distill: sampleConfig().distill,
        // Legacy profiles still carry a daily section; saving must drop it.
        daily: { enabled: false, hour: 10 },
        unrelated: { keep: true },
      }
      state.written = change(current, {})
    },
    entries() {
      return [ENTRY]
    },
  }
  return { editor, state }
}

function handlerFor(config = sampleConfig(), extra = {}) {
  const { editor, state } = fakeEditor()
  const logs = []
  const handler = createSettingsRpcHandler({
    getEntry: () => ENTRY,
    getEditor: () => editor,
    getConfig: () => config,
    logger: { info() {}, warn(message) { logs.push(message) }, error() {} },
    ...extra,
  })
  return { handler, editor, state, logs }
}

test('settings RPC read returns the editable effective config with home-relative paths', async () => {
  const { handler } = handlerFor()
  const result = await handler(SETTINGS_RPC_READ, null, new AbortController().signal, OWNER)
  assert.equal(result.ok, true)
  assert.equal(result.value.savable, true)
  assert.deepEqual(result.value.config.vaults[0].path, '~/.dsh/kb/work')
  assert.deepEqual(result.value.config.vaults[0].match, ['~/projects/work'])
  assert.equal('daily' in result.value.config, false)
  assert.equal(result.value.config.recall.limit, 5)
  assert.equal(result.value.config.distill.modelMode, 'follow')
  assert.equal(result.value.config.distill.provider, '')
  assert.equal(result.value.config.distill.model, '')
  assert.equal(typeof result.value.meta.home, 'string')
  assert.equal(typeof result.value.meta.cwd, 'string')
  assert.equal(typeof result.value.meta.caseInsensitivePaths, 'boolean')
})

test('settings RPC requires owner access and validates methods', async () => {
  const { handler, editor } = handlerFor()
  const guest = await handler(SETTINGS_RPC_READ, null, new AbortController().signal, GUEST)
  assert.equal(guest.ok, false)
  assert.equal(guest.error.code, 'personal-kb/forbidden')
  const missingPeer = await handler(SETTINGS_RPC_SAVE, payload(sampleConfig()), new AbortController().signal, {})
  assert.equal(missingPeer.ok, false)
  const unknown = await handler('drop-everything', null, new AbortController().signal, OWNER)
  assert.equal(unknown.ok, false)
  assert.equal(unknown.error.code, 'personal-kb/unknown-method')
  assert.equal((await editor.entries()).length, 1)
})

test('settings RPC save validates cross-field rules and writes only known config sections through configEditor', async () => {
  const { handler, state, editor } = handlerFor()
  const next = sampleConfig()
  next.recall.limit = 9
  next.distill.mode = 'rule'
  next.vaults[0].match = ['~/projects/work', '~/projects/other']
  const result = await handler(SETTINGS_RPC_SAVE, payload(next), new AbortController().signal, OWNER)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(state.calls.length, 1)
  assert.equal(state.calls[0], ENTRY)
  assert.equal(state.written.recall.limit, 9)
  assert.equal(state.written.distill.mode, 'rule')
  assert.deepEqual(state.written.vaults[0].match, ['~/projects/work', '~/projects/other'])
  assert.equal(state.written.unrelated.keep, true)
  assert.equal('daily' in state.written, false, 'the legacy daily section is dropped when saving')
  assert.equal(typeof editor.edit, 'function')
  assert.equal(result.value.saved, true)
  assert.equal(result.value.config.recall.limit, 9)
  assert.equal(result.value.config.vaults[0].path, '~/.dsh/kb/work')
})

test('settings RPC saves explicit follow/fixed model sources and preserves a remembered fixed model', async () => {
  const { handler, state } = handlerFor()
  const fixed = sampleConfig()
  fixed.distill.mode = 'llm'
  fixed.distill.modelMode = 'fixed'
  fixed.distill.provider = 'deepseek-official'
  fixed.distill.model = 'deepseek-chat'
  const fixedResult = await handler(SETTINGS_RPC_SAVE, payload(fixed), new AbortController().signal, OWNER)
  assert.equal(fixedResult.ok, true, JSON.stringify(fixedResult))
  assert.equal(state.written.distill.mode, 'llm')
  assert.equal(state.written.distill.modelMode, 'fixed')
  assert.equal(state.written.distill.provider, 'deepseek-official')
  assert.equal(state.written.distill.model, 'deepseek-chat')

  // Follow mode ignores the route but keeps it as the remembered fixed selection.
  const follow = sampleConfig()
  follow.distill.modelMode = 'follow'
  follow.distill.provider = 'deepseek-official'
  follow.distill.model = 'deepseek-chat'
  const followResult = await handler(SETTINGS_RPC_SAVE, payload(follow), new AbortController().signal, OWNER)
  assert.equal(followResult.ok, true, JSON.stringify(followResult))
  assert.equal(state.written.distill.modelMode, 'follow')
  assert.equal(state.written.distill.provider, 'deepseek-official')
  assert.equal(state.written.distill.model, 'deepseek-chat')
})

test('settings RPC save rejects invalid payloads before touching the editor', async () => {
  const { handler, state } = handlerFor()
  const duplicate = sampleConfig()
  duplicate.vaults[1].id = duplicate.vaults[0].id
  const duplicateResult = await handler(SETTINGS_RPC_SAVE, payload(duplicate), new AbortController().signal, OWNER)
  assert.equal(duplicateResult.ok, false)
  assert.match(duplicateResult.error.message, /duplicate vault id/i)
  const emptyPath = sampleConfig()
  emptyPath.vaults[0].path = '   '
  const emptyResult = await handler(SETTINGS_RPC_SAVE, payload(emptyPath), new AbortController().signal, OWNER)
  assert.equal(emptyResult.ok, false)
  assert.match(emptyResult.error.message, /empty path/i)
  const partialRoute = sampleConfig()
  partialRoute.distill.provider = 'only-provider'
  const partialResult = await handler(SETTINGS_RPC_SAVE, payload(partialRoute), new AbortController().signal, OWNER)
  assert.equal(partialResult.ok, false)
  assert.match(partialResult.error.message, /both be set or both be empty/i)
  const fixedWithoutRoute = sampleConfig()
  fixedWithoutRoute.distill.modelMode = 'fixed'
  const fixedResult = await handler(SETTINGS_RPC_SAVE, payload(fixedWithoutRoute), new AbortController().signal, OWNER)
  assert.equal(fixedResult.ok, false)
  assert.match(fixedResult.error.message, /requires distill\.provider and distill\.model/i)
  assert.equal(fixedResult.error.code, 'personal-kb/invalid-config')
  const badModelMode = sampleConfig()
  badModelMode.distill.modelMode = 'session'
  const badModeResult = await handler(SETTINGS_RPC_SAVE, payload(badModelMode), new AbortController().signal, OWNER)
  assert.equal(badModeResult.ok, false)
  assert.match(badModeResult.error.message, /must be follow or fixed/i)
  const badShape = await handler(SETTINGS_RPC_SAVE, { config: { vaults: [], recall: {}, distill: {} } }, new AbortController().signal, OWNER)
  assert.equal(badShape.ok, true, 'empty vault list and materialized defaults are valid')
  assert.equal(state.calls.length, 1, 'only the valid empty-vault payload reached the editor')
  const missing = await handler(SETTINGS_RPC_SAVE, {}, new AbortController().signal, OWNER)
  assert.equal(missing.ok, false)
  assert.match(missing.error.message, /payload/i)
})

test('settings RPC accepts Chinese vault names and ignores legacy daily payloads', async () => {
  const { handler, state } = handlerFor()
  const next = sampleConfig()
  next.vaults[0].id = '我的知识库'
  next.vaults[0].path = '~/.dsh/kb/我的知识库'
  next.vaults[0].match = ['~/项目/我的知识库']
  const result = await handler(SETTINGS_RPC_SAVE, payload(next), new AbortController().signal, OWNER)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(state.calls.length, 1)
  assert.equal(state.written.vaults[0].id, '我的知识库')
  assert.equal(state.written.vaults[0].path, '~/.dsh/kb/我的知识库')
  assert.deepEqual(state.written.vaults[0].match, ['~/项目/我的知识库'])
  assert.equal('daily' in state.written, false)
  assert.equal(result.value.config.vaults[0].id, '我的知识库')

  // A payload from an older Client that still contains daily is accepted too,
  // but the obsolete section is never written back.
  const legacy = sampleConfig()
  const legacyPayload = { config: { ...editableConfig(legacy), daily: { enabled: true, hour: 4 } } }
  const legacyResult = await handler(SETTINGS_RPC_SAVE, legacyPayload, new AbortController().signal, OWNER)
  assert.equal(legacyResult.ok, true, JSON.stringify(legacyResult))
  assert.equal('daily' in state.written, false)

  const invalid = sampleConfig()
  invalid.vaults[0].id = '我的 知识库'
  const invalidResult = await handler(SETTINGS_RPC_SAVE, payload(invalid), new AbortController().signal, OWNER)
  assert.equal(invalidResult.ok, false)
  assert.match(invalidResult.error.message, /must start with/)
  assert.equal(state.calls.length, 2, 'invalid Chinese vault names never reach the editor')
})

test('settings RPC reports config editor failures and unavailable profiles', async () => {
  const rejecting = fakeEditor()
  rejecting.editor.edit = async () => { throw new Error('a higher configuration layer overrides this entry') }
  const handler = createSettingsRpcHandler({
    getEntry: () => ENTRY,
    getEditor: () => rejecting.editor,
    getConfig: () => sampleConfig(),
  })
  const failed = await handler(SETTINGS_RPC_SAVE, payload(sampleConfig()), new AbortController().signal, OWNER)
  assert.equal(failed.ok, false)
  assert.match(failed.error.message, /higher configuration layer/)

  const readOnlyHandler = createSettingsRpcHandler({
    getEntry: () => ENTRY,
    getEditor: () => undefined,
    getConfig: () => sampleConfig(),
  })
  const read = await readOnlyHandler(SETTINGS_RPC_READ, null, new AbortController().signal, OWNER)
  assert.equal(read.ok, true)
  assert.equal(read.value.savable, false)
  const save = await readOnlyHandler(SETTINGS_RPC_SAVE, payload(sampleConfig()), new AbortController().signal, OWNER)
  assert.equal(save.ok, false)
  assert.equal(save.error.code, 'personal-kb/config-unavailable')
})

test('settings RPC models endpoint returns the live catalog and reports unavailable/failed states', async () => {
  const catalog = {
    groups: [
      { id: 'deepseek-account', name: 'DeepSeek Account', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] },
      {
        id: 'qwen-token-plan-cn',
        name: '阿里云百炼',
        models: [{ id: 'qwen4-max', name: 'Qwen4 Max', reasoning: { efforts: [{ id: 'high', name: 'High' }], defaultEffort: 'high' } }],
      },
    ],
    failures: [{ id: 'broken', name: 'Broken', message: 'listing failed' }],
    default: { provider: 'qwen-token-plan-cn', model: 'qwen4-max' },
  }
  const { handler } = handlerFor(sampleConfig(), { getModelCatalog: async () => catalog })
  const signal = new AbortController().signal
  const result = await handler(SETTINGS_RPC_MODELS, null, signal, OWNER)
  assert.equal(result.ok, true)
  assert.deepEqual(result.value, catalog)
  const guest = await handler(SETTINGS_RPC_MODELS, null, signal, GUEST)
  assert.equal(guest.ok, false)
  assert.equal(guest.error.code, 'personal-kb/forbidden')

  const { handler: noLoader } = handlerFor()
  const unavailable = await noLoader(SETTINGS_RPC_MODELS, null, signal, OWNER)
  assert.equal(unavailable.ok, false)
  assert.equal(unavailable.error.code, 'personal-kb/models-unavailable')

  const { handler: noServices } = handlerFor(sampleConfig(), { getModelCatalog: async () => undefined })
  const missing = await noServices(SETTINGS_RPC_MODELS, null, signal, OWNER)
  assert.equal(missing.ok, false)
  assert.equal(missing.error.code, 'personal-kb/models-unavailable')

  const failing = createSettingsRpcHandler({
    getEntry: () => ENTRY,
    getEditor: () => undefined,
    getConfig: () => sampleConfig(),
    getModelCatalog: async () => { throw new Error('catalog exploded') },
  })
  const failed = await failing(SETTINGS_RPC_MODELS, null, signal, OWNER)
  assert.equal(failed.ok, false)
  assert.equal(failed.error.code, 'personal-kb/models-failed')
  assert.match(failed.error.message, /catalog exploded/)
})

test('settings RPC registration uses an authenticated channel and installs through optional Context.inject', async () => {
  const registered = []
  const disposer = async () => {}
  const scope = {
    connection: {
      rpc: {
        handle(channel, handler) {
          registered.push({ channel, handler })
          return disposer
        },
      },
    },
  }
  const returned = registerSettingsRpc(scope, {
    getEntry: () => ENTRY,
    getEditor: () => undefined,
    getConfig: () => sampleConfig(),
  })
  assert.equal(returned, disposer)
  assert.equal(registered.length, 1)
  assert.equal(registered[0].channel, SETTINGS_RPC_CHANNEL)

  const injected = []
  const ctx = {
    fiber: { entry: ENTRY },
    inject(deps, callback) { injected.push(deps); callback(scope) },
    get(name) { return name === 'configEditor' ? undefined : undefined },
  }
  installSettingsRpc(ctx, () => sampleConfig())
  assert.deepEqual(injected, [['connection', 'webServer']])
  assert.equal(registered.length, 2)
  const result = await registered[1].handler(SETTINGS_RPC_READ, null, new AbortController().signal, OWNER)
  assert.equal(result.ok, true)
})

test('installSettingsRpc wires the models endpoint to the live model controller', async () => {
  const registered = []
  const scope = {
    connection: {
      rpc: {
        handle(channel, handler) {
          registered.push({ channel, handler })
          return async () => {}
        },
      },
    },
  }
  const ctx = {
    fiber: { entry: ENTRY },
    inject(deps, callback) { callback(scope) },
    get(name) {
      if (name === 'modelController') {
        return {
          async catalog() {
            return {
              groups: [{ id: 'provider', name: 'Provider', models: [{ id: 'model', name: 'Model' }] }],
              failures: [],
              default: { provider: 'provider', model: 'model' },
            }
          },
        }
      }
      return undefined
    },
  }
  installSettingsRpc(ctx, () => sampleConfig())
  assert.equal(registered.length, 1)
  const result = await registered[0].handler(SETTINGS_RPC_MODELS, null, new AbortController().signal, OWNER)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.deepEqual(result.value, {
    groups: [{ id: 'provider', name: 'Provider', models: [{ id: 'model', name: 'Model' }] }],
    failures: [],
    default: { provider: 'provider', model: 'model' },
  })
})

test('workspace routing RPC reads and persists assignments through the host adapter', async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dsh-personal-kb-workspace-rpc-'))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 }))
  const registry = { list: () => [{ id: 'ws-a', sessionIds: ['s1'] }, { id: 'ws-b', sessionIds: [] }] }
  const store = new WorkspaceVaultStore({
    filePath: path.join(dir, 'workspace-vaults.json'),
    vaultIds: ['work', 'general'],
  })
  const changed = []
  const adapter = createWorkspaceVaultAdapter({
    store,
    registry,
    vaults: () => [
      { id: 'work', path: 'C:/Users/test/.dsh/kb/work', default: false },
      { id: 'general', path: 'C:/Users/test/.dsh/kb/general', default: true },
    ],
    onChanged: workspaceId => changed.push(workspaceId),
  })
  const handler = createSettingsRpcHandler({
    getEntry: () => ENTRY,
    getEditor: () => undefined,
    getConfig: () => sampleConfig(),
    workspaceVaults: adapter,
  })
  const signal = new AbortController().signal
  const read = await handler(SETTINGS_RPC_WORKSPACE_READ, null, signal, OWNER)
  assert.equal(read.ok, true)
  assert.deepEqual(read.value.vaults.map(vault => vault.id), ['work', 'general'])
  assert.equal(read.value.vaults[1].default, true)
  assert.deepEqual(read.value.assignments, {})

  const save = await handler(SETTINGS_RPC_WORKSPACE_SAVE, { workspaceId: 'ws-a', vaultId: 'work' }, signal, OWNER)
  assert.equal(save.ok, true)
  assert.deepEqual(save.value.assignments, { 'ws-a': 'work' })
  assert.equal(store.get('ws-a'), 'work')
  assert.deepEqual(changed, ['ws-a'])

  const missingWorkspace = await handler(SETTINGS_RPC_WORKSPACE_SAVE, { workspaceId: 'ws-missing', vaultId: 'work' }, signal, OWNER)
  assert.equal(missingWorkspace.ok, false)
  assert.equal(missingWorkspace.error.code, 'personal-kb/workspace-not-found')
  const missingVault = await handler(SETTINGS_RPC_WORKSPACE_SAVE, { workspaceId: 'ws-a', vaultId: 'missing' }, signal, OWNER)
  assert.equal(missingVault.ok, false)
  assert.equal(missingVault.error.code, 'personal-kb/invalid-workspace-vault')
  assert.equal(store.get('ws-a'), 'work', 'rejected vault saves must not alter the assignment')
  const badPayload = await handler(SETTINGS_RPC_WORKSPACE_SAVE, { workspaceId: 'ws-a', vaultId: 3 }, signal, OWNER)
  assert.equal(badPayload.ok, false)
  assert.equal(badPayload.error.code, 'personal-kb/invalid-workspace-payload')
  const guestSave = await handler(SETTINGS_RPC_WORKSPACE_SAVE, { workspaceId: 'ws-a', vaultId: 'general' }, signal, GUEST)
  assert.equal(guestSave.ok, false)
  assert.equal(guestSave.error.code, 'personal-kb/forbidden')

  const clear = await handler(SETTINGS_RPC_WORKSPACE_SAVE, { workspaceId: 'ws-a', vaultId: null }, signal, OWNER)
  assert.equal(clear.ok, true)
  assert.deepEqual(clear.value.assignments, {})
  assert.deepEqual(changed, ['ws-a', 'ws-a'])

  const unavailable = createSettingsRpcHandler({
    getEntry: () => ENTRY,
    getEditor: () => undefined,
    getConfig: () => sampleConfig(),
  })
  const unavailableRead = await unavailable(SETTINGS_RPC_WORKSPACE_READ, null, signal, OWNER)
  assert.equal(unavailableRead.ok, false)
  assert.equal(unavailableRead.error.code, 'personal-kb/workspace-unavailable')
})

test('vault viewer RPC reads snapshots, corrects/deletes entries and exports through the inspector', async () => {
  const calls = []
  const snapshot = {
    vaultId: 'work',
    summaryPath: 'C:/Users/test/.dsh/kb/work/summary.md',
    summaryDisplayPath: '~/.dsh/kb/work/summary.md',
    summary: '# 个人知识库：work\n',
    entries: [{ id: 'entry-1', title: '修正前', content: '内容' }],
    counts: { total: 1, active: 1, pending: 0, byKind: {} },
    generatedAt: 1000,
    lastDistillAt: null,
    updatedAt: 1000,
  }
  const exportResult = {
    vaultId: 'work',
    exportedAt: 2000,
    files: [{ format: 'md', path: 'C:/Users/test/.dsh/kb/work/exports/kb-work.md', displayPath: '~/.dsh/kb/work/exports/kb-work.md', filename: 'kb-work.md', bytes: 10 }],
  }
  const inspector = {
    read(vaultId) { calls.push(['read', vaultId]); return snapshot },
    updateEntry(vaultId, entryId, patch, expectedUpdatedAt) {
      calls.push(['update', vaultId, entryId, patch, expectedUpdatedAt])
      return { ...snapshot, summary: '# updated\n', reason: 'updated' }
    },
    deleteEntry(vaultId, entryId) {
      calls.push(['delete', vaultId, entryId])
      return { ...snapshot, entries: [], summary: '# deleted\n' }
    },
    exportVault(vaultId, format) {
      calls.push(['export', vaultId, format])
      return exportResult
    },
  }
  const { handler } = handlerFor(sampleConfig(), { vaultInspector: inspector })
  const signal = new AbortController().signal
  const read = await handler(SETTINGS_RPC_VAULT_READ, { vaultId: ' work ' }, signal, OWNER)
  assert.equal(read.ok, true, JSON.stringify(read))
  assert.deepEqual(read.value, snapshot)
  assert.deepEqual(calls[0], ['read', 'work'])

  const update = await handler(SETTINGS_RPC_VAULT_ENTRY_UPDATE, {
    vaultId: 'work',
    entryId: 'entry-1',
    expectedUpdatedAt: 1000,
    patch: { title: '修正后', status: 'active' },
  }, signal, OWNER)
  assert.equal(update.ok, true, JSON.stringify(update))
  assert.equal(update.value.summary, '# updated\n')
  assert.deepEqual(calls[1], ['update', 'work', 'entry-1', { title: '修正后', status: 'active' }, 1000])

  const deleted = await handler(SETTINGS_RPC_VAULT_ENTRY_DELETE, { vaultId: 'work', entryId: 'entry-1' }, signal, OWNER)
  assert.equal(deleted.ok, true, JSON.stringify(deleted))
  assert.deepEqual(deleted.value.entries, [])
  assert.deepEqual(calls[2], ['delete', 'work', 'entry-1'])

  const exported = await handler(SETTINGS_RPC_VAULT_EXPORT, { vaultId: 'work' }, signal, OWNER)
  assert.equal(exported.ok, true, JSON.stringify(exported))
  assert.deepEqual(exported.value, exportResult)
  assert.deepEqual(calls[3], ['export', 'work', 'all'])
  const exportedMd = await handler(SETTINGS_RPC_VAULT_EXPORT, { vaultId: 'work', format: 'md' }, signal, OWNER)
  assert.equal(exportedMd.ok, true)
  assert.deepEqual(calls[4], ['export', 'work', 'md'])

  // Owner-only channel and strict payload validation.
  const guest = await handler(SETTINGS_RPC_VAULT_READ, { vaultId: 'work' }, signal, GUEST)
  assert.equal(guest.ok, false)
  assert.equal(guest.error.code, 'personal-kb/forbidden')
  for (const invalid of [null, {}, { vaultId: '' }, { vaultId: 3 }]) {
    const result = await handler(SETTINGS_RPC_VAULT_READ, invalid, signal, OWNER)
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'personal-kb/invalid-vault-payload')
  }
  const badUpdate = await handler(SETTINGS_RPC_VAULT_ENTRY_UPDATE, { vaultId: 'work', entryId: 'entry-1', patch: 'nope' }, signal, OWNER)
  assert.equal(badUpdate.ok, false)
  assert.equal(badUpdate.error.code, 'personal-kb/invalid-entry')
  const badExpected = await handler(SETTINGS_RPC_VAULT_ENTRY_UPDATE, {
    vaultId: 'work', entryId: 'entry-1', patch: { title: 'x' }, expectedUpdatedAt: 'yesterday',
  }, signal, OWNER)
  assert.equal(badExpected.ok, false)
  assert.equal(badExpected.error.code, 'personal-kb/invalid-entry')
  const badDelete = await handler(SETTINGS_RPC_VAULT_ENTRY_DELETE, { vaultId: 'work' }, signal, OWNER)
  assert.equal(badDelete.ok, false)
  assert.equal(badDelete.error.code, 'personal-kb/invalid-vault-payload')
  const badFormat = await handler(SETTINGS_RPC_VAULT_EXPORT, { vaultId: 'work', format: 'xml' }, signal, OWNER)
  assert.equal(badFormat.ok, false)
  assert.equal(badFormat.error.code, 'personal-kb/invalid-export-format')
  assert.equal(calls.length, 5, 'invalid payloads never reach the inspector')
})

test('vault viewer RPC maps inspector errors and unavailable profiles', async () => {
  const signal = new AbortController().signal
  const failingInspector = {
    read() { throw new VaultSummaryError('vault-not-found', 'Unknown vault: missing') },
    updateEntry(_vaultId, entryId) {
      if (entryId === 'stale') throw new VaultSummaryError('entry-conflict', 'Entry changed since it was loaded')
      throw new VaultSummaryError('invalid-entry', 'content must be a string')
    },
    deleteEntry() { throw new VaultSummaryError('entry-not-found', 'Knowledge entry not found: gone') },
    exportVault() { throw new VaultSummaryError('summary-write-failed', 'disk full') },
  }
  const { handler } = handlerFor(sampleConfig(), { vaultInspector: failingInspector })
  const read = await handler(SETTINGS_RPC_VAULT_READ, { vaultId: 'missing' }, signal, OWNER)
  assert.equal(read.ok, false)
  assert.equal(read.error.code, 'personal-kb/vault-not-found')
  const update = await handler(SETTINGS_RPC_VAULT_ENTRY_UPDATE, { vaultId: 'work', entryId: 'x', patch: {} }, signal, OWNER)
  assert.equal(update.ok, false)
  assert.equal(update.error.code, 'personal-kb/invalid-entry')
  const conflict = await handler(SETTINGS_RPC_VAULT_ENTRY_UPDATE, { vaultId: 'work', entryId: 'stale', patch: {}, expectedUpdatedAt: 1 }, signal, OWNER)
  assert.equal(conflict.ok, false)
  assert.equal(conflict.error.code, 'personal-kb/entry-conflict')
  const deleted = await handler(SETTINGS_RPC_VAULT_ENTRY_DELETE, { vaultId: 'work', entryId: 'gone' }, signal, OWNER)
  assert.equal(deleted.ok, false)
  assert.equal(deleted.error.code, 'personal-kb/entry-not-found')
  const exported = await handler(SETTINGS_RPC_VAULT_EXPORT, { vaultId: 'work', format: 'md' }, signal, OWNER)
  assert.equal(exported.ok, false)
  assert.equal(exported.error.code, 'personal-kb/summary-write-failed')
  assert.match(exported.error.message, /disk full/)

  const { handler: unavailable } = handlerFor()
  const readUnavailable = await unavailable(SETTINGS_RPC_VAULT_READ, { vaultId: 'work' }, signal, OWNER)
  assert.equal(readUnavailable.ok, false)
  assert.equal(readUnavailable.error.code, 'personal-kb/vault-unavailable')
})
