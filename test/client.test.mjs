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

function loadClient(connectionStub) {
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
  const state = { registered: [], effects: [], dictionaries: null, slot: null }
  const ctx = {
    connection: connectionStub ?? { rpc: { call: async () => ({ ok: true, value: {} }) } },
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
        return (key, params) => key
      },
    },
    slots: {
      inject(name, callback) {
        state.registered.push(name)
        state.slot = callback()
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

test('client bundle registers its locale dictionaries and bundle config slot', () => {
  const { exported, state } = loadClient()
  assert.deepEqual([...exported.inject], ['slots', 'locale', 'connection'])
  assert.deepEqual(state.registered, ['plugins.bundle.config'])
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
