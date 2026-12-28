import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SETTINGS_RPC_CHANNEL,
  SETTINGS_RPC_READ,
  SETTINGS_RPC_SAVE,
  createSettingsRpcHandler,
  editableConfig,
  installSettingsRpc,
  registerSettingsRpc,
  validateSettingsPayload,
} from '../dist/kb-settings.js'
import { resolveConfig } from '../dist/config.js'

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
    daily: { hour: 4, watchPackages: ['@deepseek-ai/dsh'] },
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
        daily: sampleConfig().daily,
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
  assert.equal(result.value.config.daily.reportDir, '~/.dsh/kb/daily')
  assert.equal(result.value.config.recall.limit, 5)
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
  next.daily.enabled = false
  next.vaults[0].match = ['~/projects/work', '~/projects/other']
  const result = await handler(SETTINGS_RPC_SAVE, payload(next), new AbortController().signal, OWNER)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(state.calls.length, 1)
  assert.equal(state.calls[0], ENTRY)
  assert.equal(state.written.recall.limit, 9)
  assert.equal(state.written.distill.mode, 'rule')
  assert.equal(state.written.daily.enabled, false)
  assert.deepEqual(state.written.vaults[0].match, ['~/projects/work', '~/projects/other'])
  assert.equal(state.written.unrelated.keep, true)
  assert.equal(typeof editor.edit, 'function')
  assert.equal(state.written.daily.reportDir, '~/.dsh/kb/daily')
  assert.equal(result.value.saved, true)
  assert.equal(result.value.config.recall.limit, 9)
  assert.equal(result.value.config.vaults[0].path, '~/.dsh/kb/work')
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
  const badShape = await handler(SETTINGS_RPC_SAVE, { config: { vaults: [], recall: {}, distill: {}, daily: {} } }, new AbortController().signal, OWNER)
  assert.equal(badShape.ok, true, 'empty vault list and materialized defaults are valid')
  assert.equal(state.calls.length, 1, 'only the valid empty-vault payload reached the editor')
  const missing = await handler(SETTINGS_RPC_SAVE, {}, new AbortController().signal, OWNER)
  assert.equal(missing.ok, false)
  assert.match(missing.error.message, /payload/i)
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
