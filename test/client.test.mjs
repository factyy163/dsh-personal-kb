import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { resolveConfig } from '../dist/config.js'
import { editableConfig } from '../dist/kb-settings.js'

const require = createRequire(import.meta.url)
const React = require('react')
const TestRenderer = require('react-test-renderer')
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const SOURCE = fs.readFileSync(new URL('../dist/client.js', import.meta.url), 'utf8')
const ENTRY = { options: { id: 'personal-kb', name: 'dsh-personal-kb' } }

function sampleConfig() {
  return editableConfig(resolveConfig({
    vaults: [
      { id: 'work', path: '~/.dsh/kb/work', match: ['~/projects/work'], default: false },
      { id: 'general', path: '~/.dsh/kb/general', match: [], default: true },
    ],
    recall: { limit: 5 },
    distill: { mode: 'auto' },
    daily: { hour: 4, watchPackages: ['@deepseek-ai/dsh', 'dsh-better-sidebar'] },
  }))
}

function loadClient(connectionStub, options = {}) {
  let registration
  const sandbox = {
    window: { __ModuleLoader__: { load(value) { registration = value } } },
    console,
    setTimeout,
    clearTimeout,
    AbortController,
  }
  vm.runInNewContext(SOURCE, sandbox)
  assert.equal(registration.id, 'dsh-personal-kb')
  const exported = registration.factory(name => {
    if (name === 'react') return React
    throw new Error(`unexpected client require: ${name}`)
  })
  const state = { registered: [], effects: [], dictionaries: null, slot: null, slots: [], contextMenu: null, notices: [] }
  const ctx = {
    connection: connectionStub ?? { rpc: { call: async () => ({ ok: true, value: {} }) } },
    contextMenus: options.contextMenus ?? {
      register(contribution) { state.contextMenu = contribution; return () => {} },
      notify(text, success) { state.notices.push({ text, success }) },
    },
    effect(fn) {
      state.effects.push(fn())
      return () => {}
    },
    locale: {
      register(ns, dicts) {
        state.dictionaries = { ns, dicts }
        return () => {}
      },
      bind(ns) {
        return (key, params) => {
          const dicts = state.dictionaries?.dicts
          let text = dicts?.zh?.[key] ?? dicts?.en?.[key] ?? key
          if (params) {
            for (const [name, value] of Object.entries(params)) text = text.replaceAll(`{${name}}`, String(value))
          }
          return text
        }
      },
    },
    slots: {
      inject(name, callback) {
        state.registered.push(name)
        const registered = callback()
        state.slots.push({ name, registration: registered })
        if (name === 'plugins.bundle.config') state.slot = registered
        return () => {}
      },
      register(options, Component) {
        return { options, Component }
      },
    },
  }
  exported.apply(ctx)
  return { exported, state }
}

function translator(dicts) {
  return (key, params) => {
    let text = dicts.zh?.[key] ?? dicts.en?.[key] ?? key
    if (params) {
      for (const [name, value] of Object.entries(params)) text = text.replaceAll(`{${name}}`, String(value))
    }
    return text
  }
}

async function mountPanel(call, extraProps = {}) {
  const { state } = loadClient()
  const { options, Component } = state.slot
  assert.equal(options.name, 'plugins.bundle.config')
  assert.equal(options.key, 'dsh-personal-kb')
  const t = translator(state.dictionaries.dicts)
  let renderer
  await TestRenderer.act(async () => {
    renderer = TestRenderer.create(React.createElement(Component, { t, call, ...extraProps }))
  })
  await TestRenderer.act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0))
  })
  return { renderer, t, state }
}

function byAction(renderer, action) {
  return renderer.root.findAll(node => node.props['data-pkb-action'] === action)
}

function fieldInput(renderer, dataField) {
  const wrapper = renderer.root.findByProps({ 'data-pkb-field': dataField })
  return wrapper.findByType('input')
}

function fieldTextarea(renderer, dataField) {
  const wrapper = renderer.root.findByProps({ 'data-pkb-field': dataField })
  return wrapper.findByType('textarea')
}

function textContent(node) {
  if (typeof node === 'string') return node
  if (typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textContent).join('')
  if (node && Array.isArray(node.children)) return node.children.map(textContent).join('')
  return ''
}

function visibleStatus(renderer) {
  const spans = renderer.root.findAll(node => node.type === 'span' && typeof node.props.className === 'string'
    && node.props.className.includes('pkb-status') && node.props['aria-hidden'] !== true && node.props['aria-hidden'] !== 'true')
  return spans.length > 0 ? textContent(spans[0]) : ''
}

test('client bundle registers its locale dictionaries, bundle config slot and workspace entry points', () => {
  const { exported, state } = loadClient()
  assert.deepEqual([...exported.inject], ['slots', 'locale', 'connection', 'contextMenus'])
  assert.deepEqual(state.registered, ['plugins.bundle.config', 'contextMenu.icon', 'settings.section.icon', 'settings.section'])
  assert.equal(state.slot.options.name, 'plugins.bundle.config')
  assert.equal(state.slot.options.key, 'dsh-personal-kb')
  assert.equal(state.slot.options.locale, 'personalKb')
  assert.equal(state.dictionaries.ns, 'personalKb')
  for (const locale of ['en', 'zh']) {
    assert.equal(typeof state.dictionaries.dicts[locale].title, 'string')
    assert.ok(state.dictionaries.dicts[locale].title.length > 0)
  }
  assert.deepEqual(Object.keys(state.dictionaries.dicts.en).sort(), Object.keys(state.dictionaries.dicts.zh).sort())
  assert.equal(typeof state.slot.options.inject().call, 'function')
  const section = state.slots.find(entry => entry.name === 'settings.section')?.registration
  assert.equal(section?.options.id, 'personal-kb-workspaces')
  assert.equal(section?.options.locale, 'personalKb')
  assert.equal(section?.options.label(), '工作区知识库')
  assert.equal(typeof section?.options.inject().call, 'function')
  const sectionIcon = state.slots.find(entry => entry.name === 'settings.section.icon')?.registration
  assert.equal(sectionIcon?.options.id, 'personal-kb-workspaces')
  assert.equal(state.contextMenu?.target, 'workspace')
  assert.equal(state.contextMenu?.id, 'personal-kb.workspace-vault')
  assert.ok(state.effects.length >= 2)
})

test('client slot injection calls the Host settings RPC channel', async () => {
  const calls = []
  const { state } = loadClient({
    rpc: {
      async call(channel, endpoint, payload, signal) {
        calls.push({ channel, endpoint, payload, hasSignal: signal instanceof AbortSignal })
        return { ok: true, value: { config: sampleConfig(), savable: true } }
      },
    },
  })
  const face = state.slot.options.inject()
  const result = await face.call('read', null, new AbortController().signal)
  assert.equal(result.ok, true)
  assert.deepEqual(calls.map(call => [call.channel, call.endpoint, call.hasSignal]), [['/personal-kb', 'read', true]])
})

test('settings panel loads config, validates, saves changes and reports success', async () => {
  const config = sampleConfig()
  const calls = []
  const call = async (endpoint, payload) => {
    calls.push({ endpoint, payload })
    if (endpoint === 'read') return { ok: true, value: { config, savable: true } }
    if (endpoint === 'save') {
      assert.equal(payload.config.recall.limit, 9)
      assert.equal(payload.config.distill.provider, '')
      return { ok: true, value: { saved: true } }
    }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const { renderer, t } = await mountPanel(call)
  assert.equal(renderer.root.findByProps({ 'data-plugin-root': 'dsh-personal-kb-settings' }).type, 'div')
  const saveButton = byAction(renderer, 'save')[0]
  assert.equal(saveButton.props.disabled, true)
  assert.ok(byAction(renderer, 'discard')[0].props.disabled)

  await TestRenderer.act(async () => {
    fieldInput(renderer, 'recall.limit').props.onChange({ target: { value: '9' } })
  })
  assert.equal(byAction(renderer, 'save')[0].props.disabled, false)
  assert.match(renderer.root.findAllByType('span').map(node => node.children.join('')).join(' '), /未保存/)

  await TestRenderer.act(async () => {
    byAction(renderer, 'save')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  const saveCalls = calls.filter(entry => entry.endpoint === 'save')
  assert.equal(saveCalls.length, 1)
  assert.equal(saveCalls[0].payload.config.recall.limit, 9)
  assert.equal(saveCalls[0].payload.config.vaults[0].path, '~/.dsh/kb/work')
  assert.match(renderer.root.findAllByType('span').map(node => node.children.join('')).join(' '), /已保存/)
  assert.equal(byAction(renderer, 'save')[0].props.disabled, true)

  // M2: editing after a successful save must replace the success message with
  // the unsaved state, never leave a stale "saved" claim visible.
  await TestRenderer.act(async () => {
    fieldInput(renderer, 'recall.limit').props.onChange({ target: { value: '10' } })
  })
  assert.match(visibleStatus(renderer), /未保存/)
  assert.equal(visibleStatus(renderer).includes('已保存'), false)
  assert.equal(byAction(renderer, 'save')[0].props.disabled, false)
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('settings panel blocks saving invalid values and shows validation messages', async () => {
  const config = sampleConfig()
  const call = async endpoint => ({ ok: true, value: { config, savable: true } })
  const { renderer } = await mountPanel(call)
  await TestRenderer.act(async () => {
    fieldInput(renderer, 'recall.limit').props.onChange({ target: { value: '99' } })
  })
  assert.equal(byAction(renderer, 'save')[0].props.disabled, true)
  const alerts = renderer.root.findByProps({ 'data-pkb-error': 'validation' })
  assert.match(textContent(alerts), /每轮最多注入条数/)
  const invalidLimit = fieldInput(renderer, 'recall.limit')
  assert.equal(invalidLimit.props['aria-invalid'], true)
  assert.ok(invalidLimit.props['aria-describedby'])
  const inlineError = renderer.root.findByProps({ 'data-pkb-field': 'recall.limit' }).findAll(node => typeof node.props.className === 'string' && node.props.className === 'pkb-field-error')
  assert.match(textContent(inlineError[0]), /每轮最多注入条数/)

  // Empty path and provider-without-model are caught before calling the Host.
  await TestRenderer.act(async () => {
    fieldInput(renderer, 'recall.limit').props.onChange({ target: { value: '5' } })
    renderer.root.findByProps({ 'data-pkb-field': 'vault.0.path' }).findByType('input').props.onChange({ target: { value: '   ' } })
    renderer.root.findByProps({ 'data-pkb-field': 'distill.provider' }).findByType('input').props.onChange({ target: { value: 'provider-only' } })
  })
  const messages = textContent(renderer.root.findByProps({ 'data-pkb-error': 'validation' }))
  assert.match(messages, /数据目录不能为空/)
  assert.match(messages, /必须同时填写/)
  assert.equal(byAction(renderer, 'save')[0].props.disabled, true)
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('settings panel recovers when a save response is lost during plugin reload', async () => {
  let current = sampleConfig()
  let reads = 0
  const call = async (endpoint, payload) => {
    if (endpoint === 'read') {
      reads += 1
      return { ok: true, value: { config: current, savable: true } }
    }
    if (endpoint === 'save') {
      current = payload.config
      throw new Error('connection closed while plugin reloaded')
    }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const { renderer } = await mountPanel(call)
  await TestRenderer.act(async () => {
    fieldTextarea(renderer, 'daily.watchPackages').props.onChange({ target: { value: '@deepseek-ai/dsh\ndsh-better-sidebar\ndsh-timeline' } })
  })
  await TestRenderer.act(async () => {
    byAction(renderer, 'save')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 900))
  })
  assert.ok(reads >= 2, `expected a read-back after the lost save response, got ${reads}`)
  assert.deepEqual([...current.daily.watchPackages], ['@deepseek-ai/dsh', 'dsh-better-sidebar', 'dsh-timeline'])
  assert.match(renderer.root.findAllByType('span').map(node => node.children.join('')).join(' '), /已保存/)
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('settings panel confirms a lost save response after Host normalization', async () => {
  const meta = { home: 'C:/Users/test', cwd: 'C:/Users/test/work', pathSeparator: '/', caseInsensitivePaths: false }
  let current = sampleConfig()
  let reads = 0
  const call = async (endpoint, payload) => {
    if (endpoint === 'read') {
      reads += 1
      return { ok: true, value: { config: current, savable: true, meta } }
    }
    if (endpoint === 'save') {
      current = {
        ...payload.config,
        vaults: payload.config.vaults.map(vault => ({ ...vault, path: vault.path.trim() })),
        distill: {
          ...payload.config.distill,
          provider: payload.config.distill.provider.trim(),
          model: payload.config.distill.model.trim(),
          reasoningEffort: payload.config.distill.reasoningEffort.trim(),
        },
        daily: {
          ...payload.config.daily,
          reportDir: payload.config.daily.reportDir.trim(),
          watchPackages: [...new Set(payload.config.daily.watchPackages.map(item => item.trim()).filter(Boolean))],
        },
      }
      throw new Error('connection closed while plugin reloaded')
    }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const { renderer } = await mountPanel(call)
  await TestRenderer.act(async () => {
    fieldInput(renderer, 'vault.0.path').props.onChange({ target: { value: '~/.dsh/kb/work ' } })
    fieldTextarea(renderer, 'daily.watchPackages').props.onChange({ target: { value: '@deepseek-ai/dsh\n@deepseek-ai/dsh\ndsh-better-sidebar' } })
  })
  await TestRenderer.act(async () => {
    byAction(renderer, 'save')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 900))
  })
  assert.ok(reads >= 2, `expected a read-back after the lost save response, got ${reads}`)
  assert.match(visibleStatus(renderer), /已保存/)
  assert.equal(fieldInput(renderer, 'vault.0.path').props.value, '~/.dsh/kb/work')
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('settings panel turns a read timeout into an error with retry', async () => {
  let attempts = 0
  const call = (endpoint, payload, signal) => {
    attempts += 1
    if (attempts === 1) {
      return new Promise((_, reject) => {
        const fail = () => reject(new Error('aborted'))
        if (signal.aborted) fail()
        else signal.addEventListener('abort', fail, { once: true })
      })
    }
    return Promise.resolve({ ok: true, value: { config: sampleConfig(), savable: true } })
  }
  const { renderer } = await mountPanel(call, { readTimeoutMs: 30 })
  await TestRenderer.act(async () => { await new Promise(resolve => setTimeout(resolve, 80)) })
  const banner = renderer.root.findByProps({ 'data-pkb-error': 'load' })
  assert.match(textContent(banner), /读取配置超时/)
  assert.equal(byAction(renderer, 'retry').length, 1)
  await TestRenderer.act(async () => {
    byAction(renderer, 'retry')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 20))
  })
  assert.equal(renderer.root.findAllByProps({ 'data-pkb-error': 'load' }).length, 0)
  assert.equal(byAction(renderer, 'save')[0].props.disabled, true)
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('settings panel asks before a dirty reload discards edits', async () => {
  let reads = 0
  const call = async endpoint => {
    reads += 1
    return { ok: true, value: { config: sampleConfig(), savable: true } }
  }
  const { renderer } = await mountPanel(call)
  assert.equal(reads, 1)
  await TestRenderer.act(async () => {
    fieldInput(renderer, 'recall.limit').props.onChange({ target: { value: '7' } })
  })
  await TestRenderer.act(async () => { byAction(renderer, 'reload')[0].props.onClick() })
  assert.equal(reads, 1, 'dirty reload must wait for confirmation')
  assert.ok(renderer.root.findByProps({ 'data-pkb-confirm': 'reload' }))
  await TestRenderer.act(async () => { byAction(renderer, 'cancel-reload')[0].props.onClick() })
  assert.equal(renderer.root.findAllByProps({ 'data-pkb-confirm': 'reload' }).length, 0)
  assert.equal(reads, 1)
  await TestRenderer.act(async () => { byAction(renderer, 'reload')[0].props.onClick() })
  await TestRenderer.act(async () => {
    byAction(renderer, 'confirm-reload')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 20))
  })
  assert.equal(reads, 2)
  assert.equal(fieldInput(renderer, 'recall.limit').props.value, 5)
  assert.equal(renderer.root.findAllByProps({ 'data-pkb-confirm': 'reload' }).length, 0)
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('settings panel exposes hint associations, privacy warning and labelled vault actions', async () => {
  const call = async () => ({ ok: true, value: { config: sampleConfig(), savable: true } })
  const { renderer } = await mountPanel(call)
  const limit = fieldInput(renderer, 'recall.limit')
  const describedBy = limit.props['aria-describedby']
  assert.ok(describedBy)
  assert.ok(renderer.root.findByProps({ id: describedBy }), 'the hint id must resolve to the visible hint')
  assert.ok(renderer.root.findByProps({ 'data-pkb-privacy': 'distill' }), 'auto mode shows the privacy warning')

  const remove = byAction(renderer, 'remove-vault')[0]
  assert.match(remove.props['aria-label'], /知识库 #1/)

  const select = renderer.root.findByProps({ 'data-pkb-field': 'distill.mode' }).findByType('select')
  await TestRenderer.act(async () => { select.props.onChange({ target: { value: 'rule' } }) })
  assert.equal(renderer.root.findAllByProps({ 'data-pkb-privacy': 'distill' }).length, 0)

  const statuses = renderer.root.findAll(node => node.type === 'span' && typeof node.props.className === 'string' && node.props.className.includes('pkb-status'))
  assert.ok(statuses.length >= 2)
  assert.equal(statuses.filter(node => node.props['aria-hidden'] !== true && node.props['aria-hidden'] !== 'true').length, 1, 'only the header status is a live region')
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('settings panel shows read errors and retries', async () => {
  let attempts = 0
  const call = async endpoint => {
    attempts += 1
    if (attempts === 1) return { ok: false, error: { code: 'personal-kb/read-failed', message: 'Host is still starting' } }
    return { ok: true, value: { config: sampleConfig(), savable: true } }
  }
  const { renderer } = await mountPanel(call)
  assert.ok(renderer.root.findByProps({ 'data-pkb-error': 'load' }))
  await TestRenderer.act(async () => {
    byAction(renderer, 'retry')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  assert.equal(renderer.root.findAllByProps({ 'data-pkb-error': 'load' }).length, 0)
  assert.equal(byAction(renderer, 'save')[0].props.disabled, true)
  await TestRenderer.act(async () => { renderer.unmount() })
})

const WORKSPACE_ROWS = [
  { workspaceId: 'ws-a', title: 'Alpha', path: 'C:/work/alpha', sessionIds: ['s1', 's2'], defaultEnvironmentId: 'env-a', createdAt: '', updatedAt: '' },
  { workspaceId: 'ws-b', title: 'Beta', path: 'C:/work/beta', sessionIds: [], defaultEnvironmentId: 'env-b', createdAt: '', updatedAt: '' },
]
const WORKSPACE_VAULTS = [
  { id: 'work', path: 'C:/Users/test/.dsh/kb/work', default: false },
  { id: 'general', path: 'C:/Users/test/.dsh/kb/general', default: true },
]

async function mountWorkspaceSection(call, workspaces = WORKSPACE_ROWS) {
  const { state } = loadClient()
  const registration = state.slots.find(entry => entry.name === 'settings.section').registration
  const t = translator(state.dictionaries.dicts)
  const useWorkspaces = selector => selector({ items: workspaces })
  let renderer
  await TestRenderer.act(async () => {
    renderer = TestRenderer.create(React.createElement(registration.Component, { t, call, useWorkspaces }))
  })
  await TestRenderer.act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
  return { renderer, t, state }
}

test('workspace knowledge-base section lists workspaces and saves or clears a selection', async () => {
  const calls = []
  let assignments = {}
  const call = async (endpoint, payload) => {
    calls.push({ endpoint, payload })
    if (endpoint === 'workspace-read') return { ok: true, value: { vaults: WORKSPACE_VAULTS, assignments } }
    if (endpoint === 'workspace-save') {
      if (payload.vaultId === null) {
        assignments = Object.fromEntries(Object.entries(assignments).filter(([id]) => id !== payload.workspaceId))
      } else {
        assignments = { ...assignments, [payload.workspaceId]: payload.vaultId }
      }
      return { ok: true, value: { vaults: WORKSPACE_VAULTS, assignments } }
    }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const { renderer } = await mountWorkspaceSection(call)
  assert.equal(renderer.root.findAllByProps({ 'data-pkb-workspace-row': 'ws-a' }).length, 1)
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-workspace-row': 'ws-a' })), /Alpha/)
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-workspace-row': 'ws-a' })), /2 个会话/)
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-workspace-row': 'ws-b' })), /0 个会话/)
  let select = renderer.root.findByProps({ 'data-pkb-workspace-select': 'ws-a' })
  assert.equal(select.props.value, '')
  assert.equal(select.findAllByType('option').length, 3)
  assert.equal(select.props['aria-label'], 'Alpha 使用的知识库')

  await TestRenderer.act(async () => {
    select.props.onChange({ target: { value: 'work' } })
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  const save = calls.find(entry => entry.endpoint === 'workspace-save')
  assert.deepEqual({ ...save.payload }, { workspaceId: 'ws-a', vaultId: 'work' })
  select = renderer.root.findByProps({ 'data-pkb-workspace-select': 'ws-a' })
  assert.equal(select.props.value, 'work')
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-workspace-row': 'ws-a' })), /已保存：Alpha → work/)

  await TestRenderer.act(async () => {
    select.props.onChange({ target: { value: '' } })
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  const clears = calls.filter(entry => entry.endpoint === 'workspace-save')
  assert.equal(clears.length, 2)
  assert.deepEqual({ ...clears[1].payload }, { workspaceId: 'ws-a', vaultId: null })
  assert.equal(renderer.root.findByProps({ 'data-pkb-workspace-select': 'ws-a' }).props.value, '')
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-workspace-row': 'ws-a' })), /Alpha 使用自动路由/)
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('workspace knowledge-base section handles empty vaults, save failure and load retry', async () => {
  let mode = 'empty'
  const call = async (endpoint, payload) => {
    if (endpoint === 'workspace-read') {
      if (mode === 'error') return { ok: false, error: { message: 'Host is still starting' } }
      return { ok: true, value: { vaults: mode === 'empty' ? [] : WORKSPACE_VAULTS, assignments: {} } }
    }
    if (endpoint === 'workspace-save') {
      if (payload.vaultId === 'work') return { ok: false, error: { message: 'disk is read-only' } }
      return { ok: true, value: { vaults: WORKSPACE_VAULTS, assignments: { [payload.workspaceId]: payload.vaultId } } }
    }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const { renderer } = await mountWorkspaceSection(call)
  assert.ok(renderer.root.findByProps({ 'data-pkb-notice': 'no-vaults' }))
  assert.equal(renderer.root.findByProps({ 'data-pkb-workspace-select': 'ws-a' }).props.disabled, true)

  mode = 'error'
  await TestRenderer.act(async () => {
    byAction(renderer, 'refresh-workspaces')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  assert.ok(renderer.root.findByProps({ 'data-pkb-error': 'workspace-load' }))
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-error': 'workspace-load' })), /Host is still starting/)

  mode = 'ready'
  await TestRenderer.act(async () => {
    byAction(renderer, 'retry-workspaces')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  assert.equal(renderer.root.findAllByProps({ 'data-pkb-error': 'workspace-load' }).length, 0)
  await TestRenderer.act(async () => {
    renderer.root.findByProps({ 'data-pkb-workspace-select': 'ws-a' }).props.onChange({ target: { value: 'work' } })
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-workspace-row': 'ws-a' })), /保存失败：disk is read-only/)
  assert.equal(renderer.root.findByProps({ 'data-pkb-workspace-select': 'ws-a' }).props.value, '')
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('workspace context menu shows the current vault and saves a selection with a toast', async () => {
  const calls = []
  let assignments = { 'ws-a': 'work' }
  const connection = {
    rpc: {
      async call(channel, endpoint, payload) {
        calls.push({ channel, endpoint, payload })
        if (endpoint === 'workspace-read') return { ok: true, value: { vaults: WORKSPACE_VAULTS, assignments } }
        if (endpoint === 'workspace-save') {
          if (payload.vaultId === null) {
            assignments = Object.fromEntries(Object.entries(assignments).filter(([id]) => id !== payload.workspaceId))
          } else {
            assignments = { ...assignments, [payload.workspaceId]: payload.vaultId }
          }
          return { ok: true, value: { vaults: WORKSPACE_VAULTS, assignments } }
        }
        throw new Error(`unexpected endpoint ${endpoint}`)
      },
    },
  }
  const { state } = loadClient(connection)
  const target = { kind: 'workspace', value: { workspaceId: 'ws-a', path: 'C:/work/alpha', displayTitle: 'Alpha' } }
  const actions = await state.contextMenu.resolve(target.value, new AbortController().signal)
  assert.equal(actions.length, 1)
  const parent = actions[0]
  assert.equal(parent.label, '知识库（当前：work）')
  assert.equal(parent.icon.key, 'personal-kb')
  assert.deepEqual([...parent.children.map(child => child.id)], ['auto', 'vault:work', 'vault:general'])
  assert.equal(parent.children.find(child => child.id === 'vault:work').label, '✓ work')
  assert.equal(parent.children.find(child => child.id === 'vault:general').label, 'general (默认库)')

  await parent.children.find(child => child.id === 'vault:general').run()
  const save = calls.find(entry => entry.endpoint === 'workspace-save')
  assert.deepEqual({ ...save.payload }, { workspaceId: 'ws-a', vaultId: 'general' })
  assert.deepEqual(state.notices.map(notice => ({ text: notice.text, success: notice.success })), [{ text: '已保存：Alpha → general', success: true }])
  assert.equal(assignments['ws-a'], 'general')

  const refreshed = await state.contextMenu.resolve(target.value, new AbortController().signal)
  assert.equal(refreshed[0].label, '知识库（当前：general）')
  await refreshed[0].children.find(child => child.id === 'auto').run()
  assert.deepEqual({ ...calls.filter(entry => entry.endpoint === 'workspace-save')[1].payload }, { workspaceId: 'ws-a', vaultId: null })
  assert.deepEqual({ text: state.notices[1].text, success: state.notices[1].success }, { text: '已保存：Alpha 使用自动路由', success: true })

  // A read failure degrades to one disabled row, not a crashed menu.
  const failing = loadClient({ rpc: { call: async () => ({ ok: false, error: { message: 'offline' } }) } })
  const degraded = await failing.state.contextMenu.resolve(target.value, new AbortController().signal)
  assert.deepEqual([degraded[0].label, degraded[0].disabled], ['知识库暂时不可用', true])
})

test('primary settings actions keep readable contrast in enabled and disabled states', () => {
  // The base control reset must not outrank component colors: `.pkb-root button`
  // (0,1,1) used to force `color: inherit` onto `.pkb-primary` (0,1,0), making the
  // blue button inherit dark ink instead of the foreground token.
  assert.doesNotMatch(SOURCE, /\.pkb-root button[^{]*\{[^}]*color:\s*inherit/)
  // Host-style blue fill mixed toward the label ink for 4.5:1 at 13px in both themes.
  assert.match(SOURCE, /\.pkb-primary\s*\{[^}]*background:\s*color-mix\(in srgb,\s*var\(--dsw-alias-button-info-fill\) 92%,\s*var\(--dsw-alias-label-primary\)\)/)
  assert.match(SOURCE, /\.pkb-primary\s*\{[^}]*color:\s*var\(--dsw-alias-label-primary-foreground\)/)
  assert.match(SOURCE, /\.pkb-primary:hover:not\(:disabled\)\s*\{[^}]*background:\s*color-mix\(in srgb,\s*var\(--dsw-alias-button-info-fill\) 85%,\s*var\(--dsw-alias-label-primary\)\)/)
  // Disabled: keep the label fully opaque on a pale accent fill rather than fading
  // the whole button to gray (the previous 0.45 opacity produced ~2.7:1 contrast).
  assert.match(SOURCE, /\.pkb-primary:disabled\s*\{[^}]*background:\s*color-mix\(in srgb,\s*var\(--dsw-alias-button-info-fill\) 30%,\s*var\(--dsw-alias-bg-base\)\)/)
  assert.match(SOURCE, /\.pkb-primary:disabled\s*\{[^}]*color:\s*var\(--dsw-alias-label-primary\)/)
  assert.match(SOURCE, /\.pkb-primary:disabled\s*\{[^}]*opacity:\s*1/)
  assert.doesNotMatch(SOURCE, /\.pkb-primary\s*\{[^}]*background:\s*var\(--dsw-alias-button-primary-fill\)/)
  // Equal-specificity rules rely on source order: primary overrides the shared
  // button rules, and its disabled rule overrides `.pkb-btn:disabled`.
  assert.ok(SOURCE.indexOf('.pkb-primary {') > SOURCE.indexOf('.pkb-btn {'))
  assert.ok(SOURCE.indexOf('.pkb-primary:disabled') > SOURCE.indexOf('.pkb-btn:disabled'))
})
