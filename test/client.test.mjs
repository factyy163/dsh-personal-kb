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
  }))
}

function sampleVaultSnapshot(overrides = {}) {
  const entries = overrides.entries ?? [
    {
      id: 'entry-1',
      kind: 'fact',
      title: '第一事实',
      content: '这是第一事实的内容。',
      tags: ['alpha'],
      confidence: 0.9,
      status: 'active',
      createdAt: 1000,
      updatedAt: 2000,
      recalledCount: 2,
      evidenceCount: 1,
    },
    {
      id: 'entry-2',
      kind: 'warning',
      title: '待审警示',
      content: '这是待审警示的内容。',
      tags: ['beta', 'gamma'],
      confidence: 0.4,
      status: 'pending',
      createdAt: 1500,
      updatedAt: 2500,
      recalledCount: 0,
      evidenceCount: 1,
    },
  ]
  const active = entries.filter(entry => entry.status === 'active').length
  const pending = entries.filter(entry => entry.status === 'pending').length
  return {
    vaultId: 'work',
    summaryPath: 'C:/Users/test/.dsh/kb/work/summary.md',
    summaryDisplayPath: '~/.dsh/kb/work/summary.md',
    summary: '# 个人知识库：work\n\n## 活跃条目\n\n#### 第一事实\n\n这是第一事实的内容。\n\n## 待审条目\n\n#### 待审警示\n\n这是待审警示的内容。\n',
    entries,
    counts: { total: entries.length, active, pending },
    generatedAt: 1767000000000,
    lastDistillAt: null,
    updatedAt: 2500,
    ...overrides,
  }
}

function sampleVaultExport(overrides = {}) {
  return {
    vaultId: 'work',
    exportedAt: 1767000000000,
    files: [
      {
        format: 'md',
        path: 'C:/Users/test/.dsh/kb/work/exports/kb-work-1.md',
        displayPath: '~/.dsh/kb/work/exports/kb-work-1.md',
        filename: 'kb-work-1.md',
        bytes: 100,
      },
      {
        format: 'json',
        path: 'C:/Users/test/.dsh/kb/work/exports/kb-work-1.json',
        displayPath: '~/.dsh/kb/work/exports/kb-work-1.json',
        filename: 'kb-work-1.json',
        bytes: 200,
      },
    ],
    ...overrides,
  }
}

async function clickControl(node, waitMs = 10) {
  await TestRenderer.act(async () => {
    node.props.onClick()
    await new Promise(resolve => setTimeout(resolve, waitMs))
  })
}

async function changeControl(node, value, waitMs = 0) {
  await TestRenderer.act(async () => {
    node.props.onChange({ target: { value } })
    if (waitMs > 0) await new Promise(resolve => setTimeout(resolve, waitMs))
  })
}

/** Objects created inside the vm client realm have different prototypes; compare their JSON form. */
function plain(value) {
  return JSON.parse(JSON.stringify(value))
}

const MODEL_CATALOG = {
  groups: [
    {
      id: 'deepseek-official',
      name: 'DeepSeek API',
      models: [
        {
          id: 'deepseek-chat',
          name: 'DeepSeek Chat',
          reasoning: {
            efforts: [
              { id: 'off', name: 'Off' },
              { id: 'low', name: 'Low' },
              { id: 'medium', name: 'Medium' },
              { id: 'high', name: 'High' },
            ],
            defaultEffort: 'medium',
          },
        },
        {
          id: 'deepseek-reasoner',
          name: 'DeepSeek Reasoner',
          reasoning: {
            efforts: [
              { id: 'low', name: 'Low' },
              { id: 'high', name: 'High' },
              { id: 'xhigh', name: 'Extra High' },
            ],
          },
        },
      ],
    },
    {
      id: 'deepseek-account',
      name: 'DeepSeek Account',
      models: [
        {
          id: 'deepseek-v4',
          name: 'DeepSeek V4',
          reasoning: {
            efforts: [
              { id: 'off', name: 'Off' },
              { id: 'high', name: 'High' },
              { id: 'max', name: 'Max' },
            ],
          },
        },
      ],
    },
    {
      id: 'openai',
      name: 'OpenAI',
      models: [
        {
          id: 'gpt-4o',
          name: 'GPT-4o',
          reasoning: {
            efforts: [
              { id: 'minimal', name: 'Minimal' },
              { id: 'high', name: 'High' },
              { id: 'turbo', name: 'Turbo' },
            ],
          },
        },
      ],
    },
  ],
  failures: [],
  default: { provider: 'deepseek-official', model: 'deepseek-chat' },
}

function sampleCatalog(overrides = {}) {
  return { ...JSON.parse(JSON.stringify(MODEL_CATALOG)), ...overrides }
}

function configWithDistill(overrides = {}) {
  const config = sampleConfig()
  return { ...config, distill: { ...config.distill, ...overrides } }
}

/** A profile written before `distill.modelMode` existed. */
function legacyConfig(overrides = {}) {
  const config = configWithDistill(overrides)
  delete config.distill.modelMode
  return config
}

function modelChoiceValue(provider, model) {
  return JSON.stringify([provider, model])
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

function modelSelect(renderer) {
  return renderer.root.findAll(node => node.type === 'select' && node.props['data-pkb-model-select'] !== undefined)[0]
}

function modelModeRadio(renderer, mode) {
  return renderer.root.findByProps({ 'data-pkb-model-mode': mode })
}

function modelOptgroups(renderer) {
  const select = modelSelect(renderer)
  assert.ok(select, 'expected a fixed-model select')
  return select.findAllByType('optgroup')
}

function effortSelect(renderer) {
  return renderer.root.findAll(node => node.type === 'select' && node.props['data-pkb-effort-select'] !== undefined)[0]
}

function effortOptions(renderer) {
  const select = effortSelect(renderer)
  assert.ok(select, 'expected a reasoning-effort select')
  return select.findAllByType('option')
}

function effortOptionTexts(renderer) {
  return effortOptions(renderer).map(option => textContent(option))
}

async function chooseEffort(renderer, value) {
  await TestRenderer.act(async () => {
    effortSelect(renderer).props.onChange({ target: { value } })
  })
}

async function chooseModel(renderer, provider, model) {
  const option = renderer.root.findByProps({ 'data-pkb-model-option': `${provider}/${model}` })
  await TestRenderer.act(async () => {
    modelSelect(renderer).props.onChange({ target: { value: option.props.value } })
  })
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

test('client locale keeps English and Chinese model-source copy in sync', () => {
  const { state } = loadClient()
  const { en, zh } = state.dictionaries.dicts
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort())
  assert.equal(en['distill.modelMode'], 'Model source')
  assert.equal(zh['distill.modelMode'], '模型来源')
  assert.equal(en['distill.modelMode.follow'], 'Follow conversation')
  assert.equal(zh['distill.modelMode.follow'], '跟随对话')
  assert.match(en['distill.modelMode.follow.hint'], /DSH default model when there is no request record/)
  assert.equal(zh['distill.modelMode.follow.hint'], '使用归档会话最后请求的模型；无请求记录时用 DSH 默认模型。')
  assert.equal(en['distill.modelMode.fixed'], 'Fixed model')
  assert.equal(zh['distill.modelMode.fixed'], '固定模型')
  assert.match(en['distill.modelMode.fixed.hint'], /regardless of the archived session/)
  assert.equal(zh['distill.modelMode.fixed.hint'], '始终使用所选模型，与归档会话无关。')
  assert.equal(en['error.modelRequired'], 'Fixed mode requires a model to be selected.')
  assert.equal(zh['error.modelRequired'], '固定模式需要选择一个模型。')
  assert.equal(en['models.account'], 'DeepSeek Account')
  assert.equal(zh['models.account'], 'DeepSeek 账号')
  assert.equal(en['models.unavailable'], 'Unavailable')
  assert.equal(zh['models.unavailable'], '不可用')
  assert.equal(en['distill.reasoningEffort'], 'Reasoning effort')
  assert.equal(zh['distill.reasoningEffort'], '推理等级')
  assert.equal(en['distill.reasoningEffort.auto'], 'Auto (lowest level)')
  assert.equal(zh['distill.reasoningEffort.auto'], '自动（模型最低等级）')
  assert.match(en['distill.reasoningEffort.hint'], /lowest level the model advertises/)
  assert.match(en['distill.reasoningEffort.hint'], /marked unavailable/)
  assert.match(zh['distill.reasoningEffort.hint'], /模型声明的最低等级/)
  assert.match(zh['distill.reasoningEffort.hint'], /标注不可用/)
  assert.match(en['distill.privacyWarningFollow'], /DSH default model/)
  assert.match(zh['distill.privacyWarningFollow'], /归档会话最后请求的模型/)
  assert.match(en['distill.privacyWarningFixed'], /fixed model provider selected below/)
  assert.match(zh['distill.privacyWarningFixed'], /下方固定的模型服务商/)
  assert.equal(en['distill.provider'], undefined)
  assert.equal(zh['distill.provider'], undefined)
  assert.equal(en['distill.privacyWarning'], undefined)
  assert.equal(zh['distill.privacyWarning'], undefined)
  assert.equal(en['vault.view'], 'View / edit')
  assert.equal(zh['vault.view'], '查看 / 修正')
  assert.equal(en['vault.export'], 'Export')
  assert.equal(zh['vault.export'], '导出')
  assert.equal(en['viewer.tabSummary'], 'Markdown summary')
  assert.equal(zh['viewer.tabSummary'], 'Markdown 摘要')
  assert.equal(en['viewer.tabEntries'], 'Entries / correction')
  assert.equal(zh['viewer.tabEntries'], '条目 / 修正')
  assert.equal(en['workspace.none'], 'No knowledge base')
  assert.equal(zh['workspace.none'], '无知识库')
  assert.equal(en['workspace.menuNone'], 'No knowledge base')
  assert.equal(zh['workspace.menuNone'], '无知识库')
  assert.match(en['workspace.noneNote'], /New workspaces start with No knowledge base/)
  assert.match(zh['workspace.noneNote'], /新工作区默认使用“无知识库”/)
  assert.equal(en['workspace.savedNone'], 'Saved: {workspace} is set to No knowledge base')
  assert.equal(zh['workspace.savedNone'], '已保存：{workspace} 不绑定知识库')
  assert.equal(en['workspace.autoNote'], undefined)
  assert.equal(zh['workspace.autoNote'], undefined)
  assert.match(zh['viewer.summaryHint'], /summary\.md 会自动更新/)
  assert.match(zh['viewer.deleteWarning'], /无法恢复/)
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
  const call = async (endpoint, payload, signal) => {
    calls.push({ endpoint, payload, hasSignal: signal instanceof AbortSignal })
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    if (endpoint === 'read') return { ok: true, value: { config, savable: true } }
    if (endpoint === 'save') {
      assert.equal(payload.config.recall.limit, 9)
      assert.equal(payload.config.distill.provider, '')
      assert.equal(payload.config.distill.model, '')
      assert.equal(payload.config.distill.modelMode, 'follow')
      return { ok: true, value: { saved: true } }
    }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const { renderer, t } = await mountPanel(call)
  const modelsCall = calls.find(entry => entry.endpoint === 'models')
  assert.ok(modelsCall, 'the panel loads the shared model catalog')
  assert.equal(modelsCall.payload, null)
  assert.equal(modelsCall.hasSignal, true)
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
  // A legacy profile with only one half of the fixed route still reports the pair error.
  const config = configWithDistill({ modelMode: 'follow', provider: 'provider-only', model: '' })
  const call = async endpoint => {
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    return { ok: true, value: { config, savable: true } }
  }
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
  })
  const messages = textContent(renderer.root.findByProps({ 'data-pkb-error': 'validation' }))
  assert.match(messages, /数据目录不能为空/)
  assert.match(messages, /必须同时填写/)
  assert.equal(byAction(renderer, 'save')[0].props.disabled, true)
  assert.equal(renderer.root.findAllByProps({ 'data-pkb-field': 'distill.provider' }).length, 0, 'provider is no longer a text field')
  assert.equal(modelSelect(renderer), undefined, 'follow mode does not show the fixed-model selector')
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('settings panel accepts Chinese vault names and rejects invalid characters', async () => {
  const config = sampleConfig()
  const calls = []
  const call = async (endpoint, payload) => {
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    if (endpoint === 'read') return { ok: true, value: { config, savable: true } }
    if (endpoint === 'save') {
      calls.push(payload)
      return { ok: true, value: { saved: true, config: payload.config } }
    }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const { renderer } = await mountPanel(call)

  await TestRenderer.act(async () => {
    fieldInput(renderer, 'vault.0.id').props.onChange({ target: { value: '我的 知识库' } })
  })
  assert.equal(byAction(renderer, 'save')[0].props.disabled, true)
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-error': 'validation' })), /名称需以中文、字母或数字开头/)

  await TestRenderer.act(async () => {
    fieldInput(renderer, 'vault.0.id').props.onChange({ target: { value: '-我的知识库' } })
  })
  assert.equal(byAction(renderer, 'save')[0].props.disabled, true)

  await TestRenderer.act(async () => {
    fieldInput(renderer, 'vault.0.id').props.onChange({ target: { value: '我的知识库-2026' } })
  })
  assert.equal(renderer.root.findAllByProps({ 'data-pkb-error': 'validation' }).length, 0)
  assert.equal(byAction(renderer, 'save')[0].props.disabled, false)
  await TestRenderer.act(async () => {
    byAction(renderer, 'save')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].config.vaults[0].id, '我的知识库-2026')
  assert.equal(calls[0].config.vaults[0].path, '~/.dsh/kb/work')
  assert.equal(calls[0].config.distill.modelMode, 'follow')
  assert.match(visibleStatus(renderer), /已保存/)
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('settings panel recovers when a save response is lost during plugin reload', async () => {
  let current = sampleConfig()
  let reads = 0
  const call = async (endpoint, payload) => {
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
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
    fieldInput(renderer, 'recall.maxQueryChars').props.onChange({ target: { value: '700' } })
  })
  await TestRenderer.act(async () => {
    byAction(renderer, 'save')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 900))
  })
  assert.ok(reads >= 2, `expected a read-back after the lost save response, got ${reads}`)
  assert.equal(current.recall.maxQueryChars, 700)
  assert.equal(current.distill.modelMode, 'follow')
  assert.match(renderer.root.findAllByType('span').map(node => node.children.join('')).join(' '), /已保存/)
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('settings panel confirms a lost save response after Host normalization', async () => {
  const meta = { home: 'C:/Users/test', cwd: 'C:/Users/test/work', pathSeparator: '/', caseInsensitivePaths: false }
  // A legacy profile with untrimmed reasoning effort: normalizeConfig trims it
  // for the select, and the read-back compares the trimmed values.
  let current = configWithDistill({ reasoningEffort: ' high ' })
  let reads = 0
  const call = async (endpoint, payload) => {
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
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
      }
      throw new Error('connection closed while plugin reloaded')
    }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const { renderer } = await mountPanel(call)
  assert.equal(effortSelect(renderer).props.value, 'high')
  await TestRenderer.act(async () => {
    fieldInput(renderer, 'vault.0.path').props.onChange({ target: { value: '~/.dsh/kb/work ' } })
  })
  await TestRenderer.act(async () => {
    byAction(renderer, 'save')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 900))
  })
  assert.ok(reads >= 2, `expected a read-back after the lost save response, got ${reads}`)
  assert.match(visibleStatus(renderer), /已保存/)
  assert.equal(fieldInput(renderer, 'vault.0.path').props.value, '~/.dsh/kb/work')
  assert.equal(effortSelect(renderer).props.value, 'high')
  assert.equal(current.distill.reasoningEffort, 'high')
  assert.equal(current.distill.modelMode, 'follow')
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('settings panel turns a read timeout into an error with retry', async () => {
  let reads = 0
  const call = (endpoint, payload, signal) => {
    if (endpoint === 'models') return Promise.resolve({ ok: true, value: sampleCatalog() })
    reads += 1
    if (reads === 1) {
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
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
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
  const call = async endpoint => {
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    return { ok: true, value: { config: sampleConfig(), savable: true } }
  }
  const { renderer } = await mountPanel(call)
  const limit = fieldInput(renderer, 'recall.limit')
  const describedBy = limit.props['aria-describedby']
  assert.ok(describedBy)
  assert.ok(renderer.root.findByProps({ id: describedBy }), 'the hint id must resolve to the visible hint')
  let privacy = renderer.root.findByProps({ 'data-pkb-privacy': 'distill' })
  assert.equal(privacy.props['data-pkb-privacy-source'], 'follow', 'auto mode follows the conversation by default')
  assert.match(textContent(privacy), /归档会话最后请求的模型/)
  const followRadio = modelModeRadio(renderer, 'follow')
  assert.equal(followRadio.props.checked, true)
  assert.equal(modelModeRadio(renderer, 'fixed').props.checked, false)
  const radioHint = renderer.root.findByProps({ id: followRadio.props['aria-describedby'] })
  assert.match(textContent(radioHint), /无请求记录时用 DSH 默认模型/)

  const remove = byAction(renderer, 'remove-vault')[0]
  assert.match(remove.props['aria-label'], /知识库 #1/)

  const select = renderer.root.findByProps({ 'data-pkb-field': 'distill.mode' }).findByType('select')
  await TestRenderer.act(async () => { select.props.onChange({ target: { value: 'rule' } }) })
  assert.equal(renderer.root.findAllByProps({ 'data-pkb-privacy': 'distill' }).length, 0)
  await TestRenderer.act(async () => { renderer.root.findByProps({ 'data-pkb-field': 'distill.mode' }).findByType('select').props.onChange({ target: { value: 'auto' } }) })
  privacy = renderer.root.findByProps({ 'data-pkb-privacy': 'distill' })
  assert.equal(privacy.props['data-pkb-privacy-source'], 'follow')

  const statuses = renderer.root.findAll(node => node.type === 'span' && typeof node.props.className === 'string' && node.props.className.includes('pkb-status'))
  assert.ok(statuses.length >= 2)
  assert.equal(statuses.filter(node => node.props['aria-hidden'] !== true && node.props['aria-hidden'] !== 'true').length, 1, 'only the header status is a live region')
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('settings panel shows read errors and retries', async () => {
  let reads = 0
  const call = async endpoint => {
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    reads += 1
    if (reads === 1) return { ok: false, error: { code: 'personal-kb/read-failed', message: 'Host is still starting' } }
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

test('settings panel switches the model source, groups the shared catalog and saves the fixed route', async () => {
  let current = sampleConfig()
  const calls = []
  const call = async (endpoint, payload) => {
    calls.push({ endpoint, payload })
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    if (endpoint === 'read') return { ok: true, value: { config: current, savable: true } }
    if (endpoint === 'save') {
      current = payload.config
      return { ok: true, value: { saved: true, config: payload.config } }
    }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const { renderer } = await mountPanel(call)
  assert.equal(renderer.root.findAllByProps({ 'data-pkb-field': 'distill.provider' }).length, 0, 'provider text input is removed')
  assert.equal(renderer.root.findAllByProps({ 'data-pkb-field': 'distill.model' }).length, 0, 'follow mode hides the fixed-model selector')
  assert.equal(calls.filter(entry => entry.endpoint === 'models').length, 1, 'the panel loads the model catalog once on mount')

  const source = renderer.root.findByProps({ 'data-pkb-field': 'distill.modelMode' })
  assert.match(textContent(source), /模型来源/)
  assert.match(textContent(source), /跟随对话/)
  assert.match(textContent(source), /使用归档会话最后请求的模型；无请求记录时用 DSH 默认模型。/)
  assert.match(textContent(source), /固定模型/)
  assert.match(textContent(source), /始终使用所选模型，与归档会话无关。/)
  assert.equal(modelModeRadio(renderer, 'follow').props.checked, true)
  assert.equal(modelModeRadio(renderer, 'fixed').props.checked, false)
  assert.equal(renderer.root.findByProps({ 'data-pkb-privacy': 'distill' }).props['data-pkb-privacy-source'], 'follow')

  await TestRenderer.act(async () => {
    modelModeRadio(renderer, 'fixed').props.onChange({ target: { value: 'fixed' } })
  })
  assert.equal(modelModeRadio(renderer, 'fixed').props.checked, true)
  assert.equal(modelModeRadio(renderer, 'follow').props.checked, false)
  const privacy = renderer.root.findByProps({ 'data-pkb-privacy': 'distill' })
  assert.equal(privacy.props['data-pkb-privacy-source'], 'fixed')
  assert.match(textContent(privacy), /下方固定的模型服务商/)
  assert.match(textContent(privacy), /不含工具调用与系统消息/)
  assert.equal(byAction(renderer, 'refresh-models').length, 1)
  assert.equal(byAction(renderer, 'retry-models').length, 0)

  // The catalog default wins over the first provider group when switching to fixed.
  assert.equal(modelSelect(renderer).props.value, modelChoiceValue('deepseek-official', 'deepseek-chat'))
  assert.equal(modelSelect(renderer).props.disabled, false)
  assert.equal(renderer.root.findAllByProps({ 'data-pkb-field': 'distill.model' }).length, 1)
  assert.deepEqual(
    modelOptgroups(renderer).map(group => [group.props['data-pkb-model-group'], group.props.label]),
    [
      ['deepseek-account', 'DeepSeek 账号'],
      ['deepseek-official', 'DeepSeek API'],
      ['openai', 'OpenAI'],
    ],
  )
  const optionTexts = group => group.findAllByType('option').map(option => textContent(option))
  assert.deepEqual(
    modelOptgroups(renderer).map(optionTexts),
    [['DeepSeek V4'], ['DeepSeek Chat', 'DeepSeek Reasoner'], ['GPT-4o']],
  )

  const gptOption = modelOptgroups(renderer)[2].findAllByType('option')[0]
  await TestRenderer.act(async () => {
    modelSelect(renderer).props.onChange({ target: { value: gptOption.props.value } })
  })
  assert.equal(modelSelect(renderer).props.value, modelChoiceValue('openai', 'gpt-4o'))
  assert.equal(byAction(renderer, 'save')[0].props.disabled, false)

  await TestRenderer.act(async () => {
    byAction(renderer, 'save')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  let saves = calls.filter(entry => entry.endpoint === 'save')
  assert.equal(saves.length, 1)
  assert.equal(saves[0].payload.config.distill.modelMode, 'fixed')
  assert.equal(saves[0].payload.config.distill.provider, 'openai')
  assert.equal(saves[0].payload.config.distill.model, 'gpt-4o')
  assert.match(visibleStatus(renderer), /已保存/)

  // Following the conversation keeps the remembered fixed route but stops using it.
  await TestRenderer.act(async () => {
    modelModeRadio(renderer, 'follow').props.onChange({ target: { value: 'follow' } })
  })
  assert.equal(renderer.root.findAllByProps({ 'data-pkb-field': 'distill.model' }).length, 0)
  assert.equal(renderer.root.findByProps({ 'data-pkb-privacy': 'distill' }).props['data-pkb-privacy-source'], 'follow')
  assert.equal(byAction(renderer, 'save')[0].props.disabled, false)
  await TestRenderer.act(async () => {
    byAction(renderer, 'save')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  saves = calls.filter(entry => entry.endpoint === 'save')
  assert.equal(saves.length, 2)
  assert.equal(saves[1].payload.config.distill.modelMode, 'follow')
  assert.equal(saves[1].payload.config.distill.provider, 'openai')
  assert.equal(saves[1].payload.config.distill.model, 'gpt-4o')
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('settings panel infers modelMode for legacy configuration', async () => {
  let current = legacyConfig({ provider: 'deepseek-official', model: 'deepseek-reasoner' })
  const calls = []
  const call = async (endpoint, payload) => {
    calls.push({ endpoint, payload })
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    if (endpoint === 'read') return { ok: true, value: { config: current, savable: true } }
    if (endpoint === 'save') {
      current = payload.config
      return { ok: true, value: { saved: true, config: payload.config } }
    }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const { renderer } = await mountPanel(call)
  assert.equal(modelModeRadio(renderer, 'fixed').props.checked, true, 'a legacy provider/model pair means fixed')
  assert.equal(modelModeRadio(renderer, 'follow').props.checked, false)
  assert.equal(modelSelect(renderer).props.value, modelChoiceValue('deepseek-official', 'deepseek-reasoner'))
  assert.equal(renderer.root.findByProps({ 'data-pkb-privacy': 'distill' }).props['data-pkb-privacy-source'], 'fixed')
  assert.equal(renderer.root.findAllByProps({ 'data-pkb-error': 'validation' }).length, 0)

  // Editing another field persists the inferred mode together with the old route.
  await TestRenderer.act(async () => {
    fieldInput(renderer, 'recall.limit').props.onChange({ target: { value: '7' } })
  })
  await TestRenderer.act(async () => {
    byAction(renderer, 'save')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  const saved = calls.find(entry => entry.endpoint === 'save')
  assert.equal(saved.payload.config.distill.modelMode, 'fixed')
  assert.equal(saved.payload.config.distill.provider, 'deepseek-official')
  assert.equal(saved.payload.config.distill.model, 'deepseek-reasoner')
  await TestRenderer.act(async () => { renderer.unmount() })

  // A legacy profile without a route follows the archived conversation.
  const legacyFollow = legacyConfig()
  const followCall = async endpoint => {
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    return { ok: true, value: { config: legacyFollow, savable: true } }
  }
  const second = await mountPanel(followCall)
  assert.equal(modelModeRadio(second.renderer, 'follow').props.checked, true)
  assert.equal(modelModeRadio(second.renderer, 'fixed').props.checked, false)
  assert.equal(modelSelect(second.renderer), undefined)
  assert.equal(second.renderer.root.findByProps({ 'data-pkb-privacy': 'distill' }).props['data-pkb-privacy-source'], 'follow')
  await TestRenderer.act(async () => { second.renderer.unmount() })
})

test('settings panel keeps a remembered fixed route when following the conversation', async () => {
  const config = configWithDistill({ modelMode: 'follow', provider: 'openai', model: 'gpt-4o' })
  const call = async endpoint => {
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    return { ok: true, value: { config, savable: true } }
  }
  const { renderer } = await mountPanel(call)
  assert.equal(modelModeRadio(renderer, 'follow').props.checked, true)
  assert.equal(modelSelect(renderer), undefined)
  await TestRenderer.act(async () => {
    modelModeRadio(renderer, 'fixed').props.onChange({ target: { value: 'fixed' } })
  })
  assert.equal(modelSelect(renderer).props.value, modelChoiceValue('openai', 'gpt-4o'), 'the remembered route wins over the catalog default')
  assert.equal(renderer.root.findAllByProps({ 'data-pkb-error': 'validation' }).length, 0)
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('settings panel marks a saved fixed model missing from the catalog as unavailable', async () => {
  const config = configWithDistill({ modelMode: 'fixed', provider: 'deepseek-account', model: 'deepseek-legacy' })
  const calls = []
  const call = async (endpoint, payload) => {
    calls.push({ endpoint, payload })
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    if (endpoint === 'read') return { ok: true, value: { config, savable: true } }
    if (endpoint === 'save') return { ok: true, value: { saved: true, config: payload.config } }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const { renderer } = await mountPanel(call)
  const select = modelSelect(renderer)
  assert.ok(select)
  assert.equal(select.props.value, modelChoiceValue('deepseek-account', 'deepseek-legacy'))
  assert.equal(select.props.disabled, false, 'other catalog models stay selectable')
  assert.deepEqual(effortOptionTexts(renderer), [
    '自动（模型最低等级）', 'Off', 'Minimal', 'Low', 'Medium', 'High', 'Extra High', 'Max', 'Turbo',
  ], 'a fixed model missing from the catalog falls back to the catalog-wide effort union')
  const groups = modelOptgroups(renderer)
  assert.deepEqual(groups.map(group => group.props['data-pkb-model-group']), ['saved', 'deepseek-account', 'deepseek-official', 'openai'])
  assert.equal(groups[0].props.label, '已保存的选择')
  const unavailable = groups[0].findAllByType('option')
  assert.equal(unavailable.length, 1)
  assert.equal(textContent(unavailable[0]), 'DeepSeek 账号 / deepseek-legacy (不可用)')
  assert.equal(unavailable[0].props['data-pkb-model-unavailable'], 'true')
  assert.equal(unavailable[0].props['data-pkb-model-option'], 'deepseek-account/deepseek-legacy')
  assert.equal(renderer.root.findAllByProps({ 'data-pkb-error': 'validation' }).length, 0, 'an unavailable saved model still passes client validation')

  // The catalog does not block saving unrelated settings, and the saved route is kept.
  await TestRenderer.act(async () => {
    fieldInput(renderer, 'recall.limit').props.onChange({ target: { value: '6' } })
  })
  assert.equal(byAction(renderer, 'save')[0].props.disabled, false)
  await TestRenderer.act(async () => {
    byAction(renderer, 'save')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  const saved = calls.find(entry => entry.endpoint === 'save')
  assert.equal(saved.payload.config.distill.modelMode, 'fixed')
  assert.equal(saved.payload.config.distill.provider, 'deepseek-account')
  assert.equal(saved.payload.config.distill.model, 'deepseek-legacy')
  await TestRenderer.act(async () => { renderer.unmount() })

  // A provider that is absent from the catalog falls back to its raw id in the label.
  const unknown = configWithDistill({ modelMode: 'fixed', provider: 'removed-provider', model: 'old-model' })
  const unknownCall = async endpoint => {
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    return { ok: true, value: { config: unknown, savable: true } }
  }
  const second = await mountPanel(unknownCall)
  const unknownOption = modelOptgroups(second.renderer)[0].findAllByType('option')[0]
  assert.equal(textContent(unknownOption), 'removed-provider / old-model (不可用)')
  await TestRenderer.act(async () => { second.renderer.unmount() })
})

test('settings panel reports model catalog failures without blocking configuration save and recovers on retry', async () => {
  let modelsFail = true
  let modelCalls = 0
  const call = async (endpoint, payload) => {
    if (endpoint === 'models') {
      modelCalls += 1
      if (modelsFail) return { ok: false, error: { code: 'personal-kb/models-failed', message: 'model catalog is offline' } }
      return { ok: true, value: sampleCatalog() }
    }
    if (endpoint === 'read') return { ok: true, value: { config: sampleConfig(), savable: true } }
    if (endpoint === 'save') return { ok: true, value: { saved: true, config: payload.config } }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const { renderer } = await mountPanel(call)

  // A failed catalog does not block receiving or saving configuration.
  await TestRenderer.act(async () => {
    fieldInput(renderer, 'recall.limit').props.onChange({ target: { value: '8' } })
  })
  assert.equal(byAction(renderer, 'save')[0].props.disabled, false)
  await TestRenderer.act(async () => {
    byAction(renderer, 'save')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  assert.match(visibleStatus(renderer), /已保存/)

  // Fixed mode surfaces the catalog error, retry button and missing-model validation.
  await TestRenderer.act(async () => {
    modelModeRadio(renderer, 'fixed').props.onChange({ target: { value: 'fixed' } })
  })
  const banner = renderer.root.findByProps({ 'data-pkb-models-error': 'load' })
  assert.match(textContent(banner), /无法加载模型目录/)
  assert.match(textContent(banner), /model catalog is offline/)
  assert.equal(byAction(renderer, 'retry-models').length, 1)
  assert.equal(byAction(renderer, 'refresh-models').length, 1)
  assert.equal(modelSelect(renderer).props.disabled, true)
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-error': 'validation' })), /固定模式需要选择一个模型。/)
  assert.equal(byAction(renderer, 'save')[0].props.disabled, true)

  modelsFail = false
  await TestRenderer.act(async () => {
    byAction(renderer, 'retry-models')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  assert.equal(modelCalls, 2)
  assert.equal(renderer.root.findAllByProps({ 'data-pkb-models-error': 'load' }).length, 0)
  assert.equal(modelSelect(renderer).props.value, modelChoiceValue('deepseek-official', 'deepseek-chat'), 'the late catalog selects its default')
  assert.equal(renderer.root.findAllByProps({ 'data-pkb-error': 'validation' }).length, 0)
  assert.equal(byAction(renderer, 'save')[0].props.disabled, false)
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('settings panel handles model catalog loading, empty and partial-failure states', async () => {
  // Loading: the catalog request stays pending while configuration is already usable.
  let resolveModels
  const pendingModels = new Promise(resolve => { resolveModels = resolve })
  const loadingCall = async endpoint => {
    if (endpoint === 'models') return pendingModels
    return { ok: true, value: { config: sampleConfig(), savable: true } }
  }
  const loading = await mountPanel(loadingCall)
  assert.ok(fieldInput(loading.renderer, 'recall.limit'), 'configuration renders while the catalog is still loading')
  await TestRenderer.act(async () => {
    modelModeRadio(loading.renderer, 'fixed').props.onChange({ target: { value: 'fixed' } })
  })
  assert.equal(loading.renderer.root.findAllByProps({ 'data-pkb-models-state': 'loading' }).length, 1)
  assert.match(textContent(loading.renderer.root.findByProps({ 'data-pkb-models-state': 'loading' })), /正在加载模型/)
  assert.equal(modelSelect(loading.renderer).props.disabled, true)
  assert.equal(byAction(loading.renderer, 'refresh-models')[0].props.disabled, true)
  assert.match(textContent(loading.renderer.root.findByProps({ 'data-pkb-error': 'validation' })), /固定模式需要选择一个模型。/)
  await TestRenderer.act(async () => {
    resolveModels({ ok: true, value: sampleCatalog({ default: null }) })
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  assert.equal(loading.renderer.root.findAllByProps({ 'data-pkb-models-state': 'loading' }).length, 0)
  // Without a catalog default, the first model in provider order is selected.
  assert.equal(modelSelect(loading.renderer).props.value, modelChoiceValue('deepseek-account', 'deepseek-v4'))
  assert.equal(loading.renderer.root.findAllByProps({ 'data-pkb-error': 'validation' }).length, 0)
  await TestRenderer.act(async () => { loading.renderer.unmount() })

  // Empty catalog: a clear notice and the missing-model validation.
  const emptyCall = async endpoint => {
    if (endpoint === 'models') return { ok: true, value: { groups: [], failures: [], default: null } }
    return { ok: true, value: { config: sampleConfig(), savable: true } }
  }
  const empty = await mountPanel(emptyCall)
  await TestRenderer.act(async () => {
    modelModeRadio(empty.renderer, 'fixed').props.onChange({ target: { value: 'fixed' } })
  })
  assert.equal(empty.renderer.root.findAllByProps({ 'data-pkb-models-state': 'empty' }).length, 1)
  assert.match(textContent(empty.renderer.root.findByProps({ 'data-pkb-models-state': 'empty' })), /没有可用的模型/)
  assert.match(textContent(empty.renderer.root.findByProps({ 'data-pkb-error': 'validation' })), /固定模式需要选择一个模型。/)
  assert.equal(byAction(empty.renderer, 'save')[0].props.disabled, true)
  await TestRenderer.act(async () => { empty.renderer.unmount() })

  // Partial failure: the warning names failed providers; refresh replaces the catalog.
  let catalogMode = 'partial'
  let modelCalls = 0
  const refreshCall = async endpoint => {
    if (endpoint === 'models') {
      modelCalls += 1
      if (catalogMode === 'partial') {
        return {
          ok: true,
          value: sampleCatalog({
            groups: [{ id: 'deepseek-official', name: 'DeepSeek API', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] }],
            failures: [{ id: 'openai', name: 'OpenAI', message: 'missing API key' }],
          }),
        }
      }
      return { ok: true, value: sampleCatalog() }
    }
    return { ok: true, value: { config: sampleConfig(), savable: true } }
  }
  const partial = await mountPanel(refreshCall)
  await TestRenderer.act(async () => {
    modelModeRadio(partial.renderer, 'fixed').props.onChange({ target: { value: 'fixed' } })
  })
  const notice = partial.renderer.root.findByProps({ 'data-pkb-notice': 'models-partial' })
  assert.match(textContent(notice), /部分模型服务商加载失败/)
  assert.match(textContent(notice), /OpenAI/)
  assert.match(textContent(notice), /missing API key/)
  assert.equal(modelSelect(partial.renderer).props.value, modelChoiceValue('deepseek-official', 'deepseek-chat'))
  catalogMode = 'full'
  await TestRenderer.act(async () => {
    byAction(partial.renderer, 'refresh-models')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  assert.equal(modelCalls, 2)
  assert.equal(partial.renderer.root.findAllByProps({ 'data-pkb-notice': 'models-partial' }).length, 0)
  assert.deepEqual(
    modelOptgroups(partial.renderer).map(group => group.props.label),
    ['DeepSeek 账号', 'DeepSeek API', 'OpenAI'],
  )
  await TestRenderer.act(async () => { partial.renderer.unmount() })
})

test('settings panel lists reasoning efforts for the selected fixed model and the catalog union in follow mode', async () => {
  const config = sampleConfig()
  const call = async endpoint => {
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    return { ok: true, value: { config, savable: true } }
  }
  const { renderer } = await mountPanel(call)
  const field = renderer.root.findByProps({ 'data-pkb-field': 'distill.reasoningEffort' })
  assert.match(textContent(field), /推理等级/)
  assert.equal(field.findAllByType('input').length, 0, 'reasoning effort is no longer a text input')
  const select = effortSelect(renderer)
  assert.ok(select)
  assert.equal(select.props.value, '')
  assert.ok(renderer.root.findByProps({ id: select.props['aria-describedby'] }), 'the effort hint resolves')
  assert.deepEqual(effortOptionTexts(renderer), [
    '自动（模型最低等级）', 'Off', 'Minimal', 'Low', 'Medium', 'High', 'Extra High', 'Max', 'Turbo',
  ])
  assert.equal(effortOptions(renderer)[0].props.value, '')
  assert.equal(effortOptions(renderer)[0].props['data-pkb-effort-option'], 'auto')

  // Fixed mode lists only the selected model's efforts, in catalog declaration order.
  await TestRenderer.act(async () => {
    modelModeRadio(renderer, 'fixed').props.onChange({ target: { value: 'fixed' } })
  })
  assert.equal(modelSelect(renderer).props.value, modelChoiceValue('deepseek-official', 'deepseek-chat'))
  assert.deepEqual(effortOptionTexts(renderer), ['自动（模型最低等级）', 'Off', 'Low', 'Medium', 'High'])

  await chooseModel(renderer, 'deepseek-official', 'deepseek-reasoner')
  assert.deepEqual(effortOptionTexts(renderer), ['自动（模型最低等级）', 'Low', 'High', 'Extra High'])

  await chooseModel(renderer, 'openai', 'gpt-4o')
  assert.deepEqual(effortOptionTexts(renderer), ['自动（模型最低等级）', 'Minimal', 'High', 'Turbo'])

  await chooseModel(renderer, 'deepseek-account', 'deepseek-v4')
  assert.deepEqual(effortOptionTexts(renderer), ['自动（模型最低等级）', 'Off', 'High', 'Max'])

  // Follow mode shows the deduplicated union in canonical order, unknown ids last.
  await TestRenderer.act(async () => {
    modelModeRadio(renderer, 'follow').props.onChange({ target: { value: 'follow' } })
  })
  assert.deepEqual(effortOptionTexts(renderer), [
    '自动（模型最低等级）', 'Off', 'Minimal', 'Low', 'Medium', 'High', 'Extra High', 'Max', 'Turbo',
  ])
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('settings panel saves the chosen reasoning effort and auto as an empty value', async () => {
  let current = sampleConfig()
  const payloads = []
  const call = async (endpoint, payload) => {
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    if (endpoint === 'read') return { ok: true, value: { config: current, savable: true } }
    if (endpoint === 'save') {
      payloads.push(payload)
      current = payload.config
      return { ok: true, value: { saved: true, config: payload.config } }
    }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const { renderer } = await mountPanel(call)
  assert.equal(effortSelect(renderer).props.value, '')
  await chooseEffort(renderer, 'high')
  assert.equal(effortSelect(renderer).props.value, 'high')
  assert.equal(byAction(renderer, 'save')[0].props.disabled, false)
  await TestRenderer.act(async () => {
    byAction(renderer, 'save')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  assert.equal(payloads.length, 1)
  assert.equal(payloads[0].config.distill.reasoningEffort, 'high')
  assert.match(visibleStatus(renderer), /已保存/)

  await chooseEffort(renderer, '')
  assert.equal(effortSelect(renderer).props.value, '')
  assert.equal(byAction(renderer, 'save')[0].props.disabled, false)
  await TestRenderer.act(async () => {
    byAction(renderer, 'save')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  assert.equal(payloads.length, 2)
  assert.equal(payloads[1].config.distill.reasoningEffort, '')
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('settings panel keeps an unsupported saved reasoning effort as unavailable until the user changes it', async () => {
  let current = configWithDistill({ modelMode: 'fixed', provider: 'deepseek-official', model: 'deepseek-reasoner', reasoningEffort: 'off' })
  const calls = []
  const call = async (endpoint, payload) => {
    calls.push({ endpoint, payload })
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    if (endpoint === 'read') return { ok: true, value: { config: current, savable: true } }
    if (endpoint === 'save') {
      current = payload.config
      return { ok: true, value: { saved: true, config: payload.config } }
    }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const { renderer } = await mountPanel(call)
  assert.equal(modelSelect(renderer).props.value, modelChoiceValue('deepseek-official', 'deepseek-reasoner'))
  assert.equal(effortSelect(renderer).props.value, 'off')
  assert.deepEqual(effortOptionTexts(renderer), ['自动（模型最低等级）', 'off (不可用)', 'Low', 'High', 'Extra High'])
  const unavailable = effortOptions(renderer).find(option => option.props['data-pkb-effort-unavailable'] === 'true')
  assert.ok(unavailable)
  assert.equal(unavailable.props.value, 'off')
  assert.equal(unavailable.props['data-pkb-effort-option'], 'saved')
  assert.equal(byAction(renderer, 'save')[0].props.disabled, true, 'the saved effort was not silently rewritten')

  // Catalog refresh and a plain re-read keep the saved effort and model.
  await TestRenderer.act(async () => {
    byAction(renderer, 'refresh-models')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  await TestRenderer.act(async () => {
    byAction(renderer, 'reload')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  assert.equal(effortSelect(renderer).props.value, 'off')
  assert.equal(modelSelect(renderer).props.value, modelChoiceValue('deepseek-official', 'deepseek-reasoner'))
  assert.equal(renderer.root.findAllByProps({ 'data-pkb-effort-unavailable': 'true' }).length, 1)

  // Saving another setting preserves the unsupported value.
  await TestRenderer.act(async () => {
    fieldInput(renderer, 'recall.limit').props.onChange({ target: { value: '7' } })
  })
  await TestRenderer.act(async () => {
    byAction(renderer, 'save')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  const saved = calls.find(entry => entry.endpoint === 'save')
  assert.equal(saved.payload.config.distill.reasoningEffort, 'off')
  assert.equal(saved.payload.config.distill.modelMode, 'fixed')
  assert.equal(saved.payload.config.distill.provider, 'deepseek-official')
  assert.equal(saved.payload.config.distill.model, 'deepseek-reasoner')

  // The user can still switch back to auto.
  await chooseEffort(renderer, '')
  assert.equal(effortSelect(renderer).props.value, '')
  assert.equal(renderer.root.findAllByProps({ 'data-pkb-effort-unavailable': 'true' }).length, 0)
  assert.deepEqual(effortOptionTexts(renderer), ['自动（模型最低等级）', 'Low', 'High', 'Extra High'])
  await TestRenderer.act(async () => {
    byAction(renderer, 'save')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  assert.equal(current.distill.reasoningEffort, '')
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('settings panel keeps an unknown legacy reasoning effort and lets the user choose a valid level', async () => {
  const config = configWithDistill({ reasoningEffort: 'ultra' })
  const call = async endpoint => {
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    return { ok: true, value: { config, savable: true } }
  }
  const { renderer } = await mountPanel(call)
  assert.equal(effortSelect(renderer).props.value, 'ultra')
  assert.deepEqual(effortOptionTexts(renderer), [
    '自动（模型最低等级）', 'ultra (不可用)', 'Off', 'Minimal', 'Low', 'Medium', 'High', 'Extra High', 'Max', 'Turbo',
  ])
  await chooseEffort(renderer, 'high')
  assert.equal(effortSelect(renderer).props.value, 'high')
  assert.equal(renderer.root.findAllByProps({ 'data-pkb-effort-unavailable': 'true' }).length, 0)
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('settings panel reconciles the reasoning effort when the user changes models', async () => {
  // Direct model change: a compatible effort is kept.
  const keptConfig = configWithDistill({ modelMode: 'fixed', provider: 'deepseek-official', model: 'deepseek-chat', reasoningEffort: 'high' })
  const keptCall = async endpoint => {
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    return { ok: true, value: { config: keptConfig, savable: true } }
  }
  const kept = await mountPanel(keptCall)
  assert.equal(effortSelect(kept.renderer).props.value, 'high')
  await chooseModel(kept.renderer, 'deepseek-official', 'deepseek-reasoner')
  assert.equal(effortSelect(kept.renderer).props.value, 'high', 'the new model supports high')
  assert.deepEqual(effortOptionTexts(kept.renderer), ['自动（模型最低等级）', 'Low', 'High', 'Extra High'])
  await TestRenderer.act(async () => { kept.renderer.unmount() })

  // Direct model change: an unsupported effort is cleared and the save carries "".
  const clearedConfig = configWithDistill({ modelMode: 'fixed', provider: 'deepseek-official', model: 'deepseek-chat', reasoningEffort: 'off' })
  const clearedPayloads = []
  const clearedCall = async (endpoint, payload) => {
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    if (endpoint === 'read') return { ok: true, value: { config: clearedConfig, savable: true } }
    if (endpoint === 'save') {
      clearedPayloads.push(payload)
      return { ok: true, value: { saved: true, config: payload.config } }
    }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const cleared = await mountPanel(clearedCall)
  assert.equal(effortSelect(cleared.renderer).props.value, 'off')
  await chooseModel(cleared.renderer, 'deepseek-official', 'deepseek-reasoner')
  assert.equal(effortSelect(cleared.renderer).props.value, '', 'deepseek-reasoner does not declare off')
  assert.equal(byAction(cleared.renderer, 'save')[0].props.disabled, false)
  await TestRenderer.act(async () => {
    byAction(cleared.renderer, 'save')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  assert.equal(clearedPayloads[0].config.distill.reasoningEffort, '')
  assert.equal(clearedPayloads[0].config.distill.model, 'deepseek-reasoner')
  await TestRenderer.act(async () => { cleared.renderer.unmount() })

  // Switching to a catalog model with no declared efforts also clears the effort.
  const plainCatalog = sampleCatalog()
  plainCatalog.groups.find(group => group.id === 'openai').models.push({ id: 'plain-model', name: 'Plain Model' })
  const plainConfig = configWithDistill({ modelMode: 'fixed', provider: 'deepseek-official', model: 'deepseek-chat', reasoningEffort: 'high' })
  const plainCall = async endpoint => {
    if (endpoint === 'models') return { ok: true, value: plainCatalog }
    return { ok: true, value: { config: plainConfig, savable: true } }
  }
  const plain = await mountPanel(plainCall)
  await chooseModel(plain.renderer, 'openai', 'plain-model')
  assert.equal(effortSelect(plain.renderer).props.value, '')
  assert.deepEqual(effortOptionTexts(plain.renderer), ['自动（模型最低等级）'])
  await TestRenderer.act(async () => { plain.renderer.unmount() })

  // Switching to fixed auto-selects the default model and reconciles against it.
  const autoConfig = configWithDistill({ modelMode: 'follow', reasoningEffort: 'minimal' })
  const autoCall = async endpoint => {
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    return { ok: true, value: { config: autoConfig, savable: true } }
  }
  const auto = await mountPanel(autoCall)
  assert.equal(effortSelect(auto.renderer).props.value, 'minimal')
  await TestRenderer.act(async () => {
    modelModeRadio(auto.renderer, 'fixed').props.onChange({ target: { value: 'fixed' } })
  })
  assert.equal(modelSelect(auto.renderer).props.value, modelChoiceValue('deepseek-official', 'deepseek-chat'))
  assert.equal(effortSelect(auto.renderer).props.value, '', 'deepseek-chat does not declare minimal')
  await TestRenderer.act(async () => { auto.renderer.unmount() })

  const autoKeepConfig = configWithDistill({ modelMode: 'follow', reasoningEffort: 'high' })
  const autoKeepCall = async endpoint => {
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    return { ok: true, value: { config: autoKeepConfig, savable: true } }
  }
  const autoKeep = await mountPanel(autoKeepCall)
  await TestRenderer.act(async () => {
    modelModeRadio(autoKeep.renderer, 'fixed').props.onChange({ target: { value: 'fixed' } })
  })
  assert.equal(effortSelect(autoKeep.renderer).props.value, 'high', 'the catalog default supports high')
  assert.equal(modelSelect(autoKeep.renderer).props.value, modelChoiceValue('deepseek-official', 'deepseek-chat'))
  await TestRenderer.act(async () => { autoKeep.renderer.unmount() })

  // A late catalog load reconciles only the model auto-picked by an explicit switch to fixed.
  const lateSwitchConfig = configWithDistill({ modelMode: 'follow', reasoningEffort: 'minimal' })
  let resolveLate
  const latePending = new Promise(resolve => { resolveLate = resolve })
  const lateSwitchCall = async endpoint => {
    if (endpoint === 'models') return latePending
    return { ok: true, value: { config: lateSwitchConfig, savable: true } }
  }
  const lateSwitch = await mountPanel(lateSwitchCall)
  await TestRenderer.act(async () => {
    modelModeRadio(lateSwitch.renderer, 'fixed').props.onChange({ target: { value: 'fixed' } })
  })
  assert.equal(effortSelect(lateSwitch.renderer).props.value, 'minimal', 'the pending switch does not clear the effort yet')
  await TestRenderer.act(async () => {
    resolveLate({ ok: true, value: sampleCatalog() })
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  assert.equal(modelSelect(lateSwitch.renderer).props.value, modelChoiceValue('deepseek-official', 'deepseek-chat'))
  assert.equal(effortSelect(lateSwitch.renderer).props.value, '', 'the auto-selected model does not declare minimal')
  await TestRenderer.act(async () => { lateSwitch.renderer.unmount() })

  // A late catalog load alone never rewrites a saved effort.
  const lateKeepConfig = configWithDistill({ modelMode: 'follow', reasoningEffort: 'ultra' })
  let resolveKeep
  const keepPending = new Promise(resolve => { resolveKeep = resolve })
  const lateKeepCall = async endpoint => {
    if (endpoint === 'models') return keepPending
    return { ok: true, value: { config: lateKeepConfig, savable: true } }
  }
  const lateKeep = await mountPanel(lateKeepCall)
  await TestRenderer.act(async () => {
    resolveKeep({ ok: true, value: sampleCatalog() })
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  assert.equal(effortSelect(lateKeep.renderer).props.value, 'ultra', 'a late catalog load keeps the saved effort')
  assert.equal(lateKeep.renderer.root.findAllByProps({ 'data-pkb-effort-unavailable': 'true' }).length, 1)
  await TestRenderer.act(async () => { lateKeep.renderer.unmount() })
})

test('settings panel falls back to the auto effort when the catalog has no reasoning metadata', async () => {
  // Catalog without reasoning metadata: only the auto option, and saving still works.
  const plainCatalog = sampleCatalog({
    groups: [{ id: 'deepseek-official', name: 'DeepSeek API', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] }],
    default: { provider: 'deepseek-official', model: 'deepseek-chat' },
  })
  let current = sampleConfig()
  const payloads = []
  const call = async (endpoint, payload) => {
    if (endpoint === 'models') return { ok: true, value: plainCatalog }
    if (endpoint === 'read') return { ok: true, value: { config: current, savable: true } }
    if (endpoint === 'save') {
      payloads.push(payload)
      current = payload.config
      return { ok: true, value: { saved: true, config: payload.config } }
    }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const { renderer } = await mountPanel(call)
  assert.deepEqual(effortOptionTexts(renderer), ['自动（模型最低等级）'])
  await TestRenderer.act(async () => {
    modelModeRadio(renderer, 'fixed').props.onChange({ target: { value: 'fixed' } })
  })
  assert.deepEqual(effortOptionTexts(renderer), ['自动（模型最低等级）'])
  await TestRenderer.act(async () => {
    fieldInput(renderer, 'recall.limit').props.onChange({ target: { value: '6' } })
  })
  assert.equal(byAction(renderer, 'save')[0].props.disabled, false)
  await TestRenderer.act(async () => {
    byAction(renderer, 'save')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  assert.equal(payloads[0].config.distill.reasoningEffort, '')
  assert.equal(payloads[0].config.distill.modelMode, 'fixed')
  await TestRenderer.act(async () => { renderer.unmount() })

  // A failed catalog also leaves only auto available; the saved effort stays untouched.
  const failConfig = configWithDistill({ reasoningEffort: 'high' })
  const failCall = async endpoint => {
    if (endpoint === 'models') return { ok: false, error: { message: 'catalog unavailable' } }
    return { ok: true, value: { config: failConfig, savable: true } }
  }
  const failed = await mountPanel(failCall)
  assert.equal(effortSelect(failed.renderer).props.value, 'high')
  assert.deepEqual(effortOptionTexts(failed.renderer), ['自动（模型最低等级）', 'high (不可用)'])
  await TestRenderer.act(async () => { failed.renderer.unmount() })

  // Malformed reasoning metadata is normalized: dedupe, id fallback, optional description.
  const malformedCatalog = {
    groups: [{
      id: 'deepseek-official',
      name: 'DeepSeek API',
      models: [{
        id: 'deepseek-chat',
        name: 'DeepSeek Chat',
        reasoning: {
          efforts: [
            { id: 'high', name: 'High', description: 'Deep thinking' },
            { id: 'high', name: 'Duplicate High' },
            { id: 'low' },
            null,
            { id: '', name: 'No id' },
            { id: 'medium', name: 'Medium' },
          ],
          defaultEffort: 'high',
        },
      }],
    }],
    failures: [],
    default: { provider: 'deepseek-official', model: 'deepseek-chat' },
  }
  const malformedConfig = configWithDistill({ modelMode: 'fixed', provider: 'deepseek-official', model: 'deepseek-chat' })
  const malformedCall = async endpoint => {
    if (endpoint === 'models') return { ok: true, value: malformedCatalog }
    return { ok: true, value: { config: malformedConfig, savable: true } }
  }
  const malformed = await mountPanel(malformedCall)
  assert.deepEqual(effortOptionTexts(malformed.renderer), ['自动（模型最低等级）', 'High', 'low', 'Medium'])
  const highOption = effortOptions(malformed.renderer).find(option => option.props.value === 'high')
  assert.equal(highOption.props.title, 'Deep thinking')
  const lowOption = effortOptions(malformed.renderer).find(option => option.props.value === 'low')
  assert.equal(lowOption.props.title, undefined)
  assert.match(SOURCE, /defaultEffort/, 'the normalized model keeps the optional default effort')
  await TestRenderer.act(async () => { malformed.renderer.unmount() })
})

test('settings panel validates a legacy overlong reasoning effort', async () => {
  const config = configWithDistill({ reasoningEffort: 'x'.repeat(70) })
  const call = async endpoint => {
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    return { ok: true, value: { config, savable: true } }
  }
  const { renderer } = await mountPanel(call)
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-error': 'validation' })), /推理等级最多 64 个字符/)
  assert.equal(effortSelect(renderer).props.value, 'x'.repeat(70))
  await TestRenderer.act(async () => {
    fieldInput(renderer, 'recall.limit').props.onChange({ target: { value: '6' } })
  })
  assert.equal(byAction(renderer, 'save')[0].props.disabled, true)
  const inline = renderer.root.findByProps({ 'data-pkb-field': 'distill.reasoningEffort' })
    .findAll(node => typeof node.props.className === 'string' && node.props.className === 'pkb-field-error')
  assert.match(textContent(inline[0]), /推理等级最多 64 个字符/)
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('vault cards show summary paths and view/export controls; export writes files and dirty settings block actions', async () => {
  const config = sampleConfig()
  const calls = []
  const call = async (endpoint, payload) => {
    calls.push({ endpoint, payload })
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    if (endpoint === 'read') return { ok: true, value: { config, savable: true } }
    if (endpoint === 'vault-export') {
      if (payload.vaultId === 'general') return { ok: false, error: { message: 'disk full' } }
      return { ok: true, value: sampleVaultExport() }
    }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const { renderer } = await mountPanel(call)
  const viewButtons = byAction(renderer, 'view-vault')
  const exportButtons = byAction(renderer, 'export-vault')
  assert.equal(viewButtons.length, 2)
  assert.equal(exportButtons.length, 2)
  assert.equal(textContent(viewButtons[0]), '查看 / 修正')
  assert.equal(textContent(exportButtons[0]), '导出')
  assert.equal(viewButtons[0].props['aria-expanded'], false)
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-summary-hint': 0 })), /~\/\.dsh\/kb\/work\/summary\.md/)
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-summary-hint': 1 })), /~\/\.dsh\/kb\/general\/summary\.md/)
  assert.equal(calls.some(entry => entry.endpoint === 'vault-read'), false, 'loading settings must not read any vault')

  await clickControl(exportButtons[0])
  assert.deepEqual(plain(calls.filter(entry => entry.endpoint === 'vault-export')[0].payload), { vaultId: 'work', format: 'all' })
  const notice = renderer.root.findByProps({ 'data-pkb-vault-notice': 0 })
  assert.equal(notice.props.role, 'status')
  assert.match(textContent(notice), /已导出到：~/)
  assert.match(textContent(notice), /kb-work-1\.md/)
  assert.match(textContent(notice), /kb-work-1\.json/)

  await clickControl(byAction(renderer, 'export-vault')[1])
  const failure = renderer.root.findByProps({ 'data-pkb-vault-notice': 1 })
  assert.equal(failure.props.role, 'alert')
  assert.match(textContent(failure), /导出失败：disk full/)

  await changeControl(fieldInput(renderer, 'recall.limit'), '7')
  for (const button of byAction(renderer, 'view-vault')) assert.equal(button.props.disabled, true)
  for (const button of byAction(renderer, 'export-vault')) assert.equal(button.props.disabled, true)
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-summary-hint': 0 })), /保存设置后可查看、修正或导出/)
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('vault viewer shows the generated summary and filterable entries, exports targeted formats and closes', async () => {
  const config = sampleConfig()
  const calls = []
  const call = async (endpoint, payload) => {
    calls.push({ endpoint, payload })
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    if (endpoint === 'read') return { ok: true, value: { config, savable: true } }
    if (endpoint === 'vault-read') return { ok: true, value: sampleVaultSnapshot() }
    if (endpoint === 'vault-export') return { ok: true, value: sampleVaultExport() }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const { renderer } = await mountPanel(call)
  await clickControl(byAction(renderer, 'view-vault')[0])
  assert.deepEqual(plain(calls.filter(entry => entry.endpoint === 'vault-read').map(entry => entry.payload)), [{ vaultId: 'work' }])
  const viewer = renderer.root.findByProps({ 'data-pkb-viewer': 'work' })
  assert.equal(viewer.props['data-pkb-viewer-phase'], 'ready')
  assert.equal(byAction(renderer, 'view-vault')[0].props['aria-expanded'], true)
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-viewer-counts': '' })), /活跃 1 · 待审 1 · 共 2 条/)
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-summary-content': '' })), /# 个人知识库：work/)
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-summary-content': '' })), /第一事实/)
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-summary-path': '' })), /~\/\.dsh\/kb\/work\/summary\.md/)

  await clickControl(byAction(renderer, 'export-viewer-md')[0])
  assert.deepEqual(plain(calls.filter(entry => entry.endpoint === 'vault-export').at(-1).payload), { vaultId: 'work', format: 'md' })
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-viewer-message': 'success' })), /已导出到/)
  await clickControl(byAction(renderer, 'export-viewer-json')[0])
  assert.deepEqual(plain(calls.filter(entry => entry.endpoint === 'vault-export').at(-1).payload), { vaultId: 'work', format: 'json' })

  await clickControl(byAction(renderer, 'viewer-tab-entries')[0])
  assert.deepEqual(
    renderer.root.findAll(node => node.props['data-pkb-entry-id'] !== undefined).map(node => node.props['data-pkb-entry-id']),
    ['entry-1', 'entry-2'],
  )
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-entry-id': 'entry-1' })), /置信度 0\.90/)
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-entry-id': 'entry-2' })), /召回 0 次/)
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-entry-count': '' })), /显示 2 \/ 2 条/)

  await changeControl(renderer.root.findByProps({ 'data-pkb-entry-search': '' }), '警示')
  assert.deepEqual(
    renderer.root.findAll(node => node.props['data-pkb-entry-id'] !== undefined).map(node => node.props['data-pkb-entry-id']),
    ['entry-2'],
  )
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-entry-count': '' })), /显示 1 \/ 2 条/)
  await changeControl(renderer.root.findByProps({ 'data-pkb-entry-search': '' }), '')
  await changeControl(renderer.root.findByProps({ 'data-pkb-entry-filter-status': '' }), 'pending')
  assert.deepEqual(
    renderer.root.findAll(node => node.props['data-pkb-entry-id'] !== undefined).map(node => node.props['data-pkb-entry-id']),
    ['entry-2'],
  )
  await changeControl(renderer.root.findByProps({ 'data-pkb-entry-filter-kind': '' }), 'fact')
  assert.equal(renderer.root.findAll(node => node.props['data-pkb-entry-id'] !== undefined).length, 0)
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-entry-count': '' })), /显示 0 \/ 2 条/)
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-viewer-panel': 'entries' })), /没有符合筛选条件的条目/)

  await clickControl(byAction(renderer, 'close-viewer')[0])
  assert.equal(renderer.root.findAll(node => node.props['data-pkb-viewer'] !== undefined).length, 0)
  assert.equal(byAction(renderer, 'view-vault')[0].props['aria-expanded'], false)
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('vault viewer validates and saves entry corrections, then shows the refreshed summary and counts', async () => {
  const config = sampleConfig()
  const calls = []
  let snapshot = sampleVaultSnapshot()
  const call = async (endpoint, payload) => {
    calls.push({ endpoint, payload })
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    if (endpoint === 'read') return { ok: true, value: { config, savable: true } }
    if (endpoint === 'vault-read') return { ok: true, value: snapshot }
    if (endpoint === 'vault-entry-update') {
      const entries = [
        { ...snapshot.entries[0], ...payload.patch, updatedAt: 3000 },
        snapshot.entries[1],
      ]
      snapshot = sampleVaultSnapshot({
        entries,
        summary: '# 个人知识库：work\n\n## 活跃条目\n\n#### 已修正事实\n\n修正后的内容。\n',
      })
      return { ok: true, value: snapshot }
    }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const { renderer } = await mountPanel(call)
  await clickControl(byAction(renderer, 'view-vault')[0])
  await clickControl(byAction(renderer, 'viewer-tab-entries')[0])
  const card = renderer.root.findByProps({ 'data-pkb-entry-id': 'entry-1' })
  await clickControl(card.findByProps({ 'data-pkb-action': 'edit-entry' }))
  const editor = () => renderer.root.findByProps({ 'data-pkb-entry-editor': 'entry-1' })
  assert.ok(editor())
  assert.equal(byAction(renderer, 'edit-entry').length, 1, 'only one entry can be edited at a time')
  assert.equal(renderer.root.findByProps({ 'data-pkb-entry-search': '' }).props.disabled, true)
  assert.equal(byAction(renderer, 'refresh-viewer')[0].props.disabled, true)
  assert.equal(byAction(renderer, 'close-viewer')[0].props.disabled, true, 'closing cannot silently drop the draft')
  assert.equal(byAction(renderer, 'view-vault')[0].props.disabled, true, 'another vault cannot replace the open editor')
  assert.equal(byAction(renderer, 'edit-entry')[0].props.disabled, true, 'a second entry cannot replace the open draft')
  assert.equal(byAction(renderer, 'delete-entry')[0].props.disabled, true)
  assert.equal(byAction(renderer, 'reload')[0].props.disabled, true, 'config reload waits for the open edit')
  assert.equal(fieldInput(renderer, 'recall.limit').props.disabled, true, 'vault/config fields cannot drop the open edit')

  const field = name => editor().findByProps({ 'data-pkb-entry-input': name })
  await changeControl(field('content'), '   ')
  assert.match(textContent(editor().findByProps({ 'data-pkb-entry-field': 'content' })), /内容不能为空/)
  assert.equal(editor().findByProps({ 'data-pkb-action': 'save-entry' }).props.disabled, true)
  await changeControl(field('content'), '修正后的内容。')
  await changeControl(field('title'), '标'.repeat(161))
  assert.match(textContent(editor().findByProps({ 'data-pkb-entry-field': 'title' })), /标题最多 160 个字符/)
  assert.equal(editor().findByProps({ 'data-pkb-action': 'save-entry' }).props.disabled, true)
  await changeControl(field('title'), '已修正事实')
  await changeControl(field('confidence'), '2')
  assert.match(textContent(editor().findByProps({ 'data-pkb-entry-field': 'confidence' })), /置信度必须是/)
  await changeControl(field('confidence'), '0.97')
  await changeControl(field('tags'), Array.from({ length: 13 }, (_, index) => `t${index}`).join(','))
  assert.match(textContent(editor().findByProps({ 'data-pkb-entry-field': 'tags' })), /标签最多 12 个/)
  assert.equal(editor().findByProps({ 'data-pkb-action': 'save-entry' }).props.disabled, true)
  await changeControl(field('tags'), 'x'.repeat(49))
  assert.match(textContent(editor().findByProps({ 'data-pkb-entry-field': 'tags' })), /每个标签最多 48 个字符/)
  assert.equal(editor().findByProps({ 'data-pkb-action': 'save-entry' }).props.disabled, true)
  await changeControl(field('tags'), '#fixed, quality, fixed')
  await changeControl(field('status'), 'pending')
  await changeControl(field('kind'), 'procedure')
  assert.equal(calls.some(entry => entry.endpoint === 'vault-entry-update'), false, 'invalid drafts never reach the Host')
  assert.equal(editor().findByProps({ 'data-pkb-action': 'save-entry' }).props.disabled, false)

  await clickControl(editor().findByProps({ 'data-pkb-action': 'save-entry' }))
  assert.deepEqual(plain(calls.find(entry => entry.endpoint === 'vault-entry-update').payload), {
    vaultId: 'work',
    entryId: 'entry-1',
    expectedUpdatedAt: 2000,
    patch: {
      kind: 'procedure',
      status: 'pending',
      title: '已修正事实',
      content: '修正后的内容。',
      tags: ['fixed', 'quality'],
      confidence: 0.97,
    },
  })
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-viewer-message': 'success' })), /已保存，摘要已更新/)
  assert.equal(renderer.root.findAll(node => node.props['data-pkb-entry-editor'] !== undefined).length, 0)
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-viewer-counts': '' })), /活跃 0 · 待审 2 · 共 2 条/)
  assert.equal(byAction(renderer, 'close-viewer')[0].props.disabled, false)
  assert.equal(byAction(renderer, 'view-vault')[0].props.disabled, false)
  assert.equal(fieldInput(renderer, 'recall.limit').props.disabled, false)
  await clickControl(byAction(renderer, 'viewer-tab-summary')[0])
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-summary-content': '' })), /修正后的内容/)
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('vault viewer requires confirmation before deleting an entry and refreshes the summary', async () => {
  const config = sampleConfig()
  const calls = []
  let snapshot = sampleVaultSnapshot()
  const call = async (endpoint, payload) => {
    calls.push({ endpoint, payload })
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    if (endpoint === 'read') return { ok: true, value: { config, savable: true } }
    if (endpoint === 'vault-read') return { ok: true, value: snapshot }
    if (endpoint === 'vault-entry-delete') {
      const entries = snapshot.entries.filter(entry => entry.id !== payload.entryId)
      snapshot = sampleVaultSnapshot({
        entries,
        summary: '# 个人知识库：work\n\n#### 第一事实\n\n这是第一事实的内容。\n',
      })
      return { ok: true, value: snapshot }
    }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const { renderer } = await mountPanel(call)
  await clickControl(byAction(renderer, 'view-vault')[0])
  await clickControl(byAction(renderer, 'viewer-tab-entries')[0])
  await clickControl(renderer.root.findByProps({ 'data-pkb-entry-id': 'entry-2' }).findByProps({ 'data-pkb-action': 'delete-entry' }))
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-entry-id': 'entry-2' })), /删除“待审警示”？/)
  assert.equal(calls.some(entry => entry.endpoint === 'vault-entry-delete'), false)
  await clickControl(renderer.root.findByProps({ 'data-pkb-entry-id': 'entry-2' }).findByProps({ 'data-pkb-action': 'cancel-delete-entry' }))
  assert.equal(renderer.root.findAll(node => node.props['data-pkb-action'] === 'confirm-delete-entry').length, 0)

  await clickControl(renderer.root.findByProps({ 'data-pkb-entry-id': 'entry-2' }).findByProps({ 'data-pkb-action': 'delete-entry' }))
  await clickControl(renderer.root.findByProps({ 'data-pkb-entry-id': 'entry-2' }).findByProps({ 'data-pkb-action': 'confirm-delete-entry' }))
  assert.deepEqual(plain(calls.find(entry => entry.endpoint === 'vault-entry-delete').payload), { vaultId: 'work', entryId: 'entry-2' })
  assert.deepEqual(
    renderer.root.findAll(node => node.props['data-pkb-entry-id'] !== undefined).map(node => node.props['data-pkb-entry-id']),
    ['entry-1'],
  )
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-viewer-message': 'success' })), /已删除，摘要已更新/)
  await clickControl(byAction(renderer, 'viewer-tab-summary')[0])
  const summary = textContent(renderer.root.findByProps({ 'data-pkb-summary-content': '' }))
  assert.match(summary, /第一事实/)
  assert.doesNotMatch(summary, /待审警示/)
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('vault viewer recovers from load errors, retries and keeps failed corrections editable', async () => {
  const config = sampleConfig()
  let readAttempts = 0
  const call = async (endpoint, payload) => {
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    if (endpoint === 'read') return { ok: true, value: { config, savable: true } }
    if (endpoint === 'vault-read') {
      readAttempts += 1
      if (readAttempts === 1) return { ok: false, error: { message: 'Unknown vault: work' } }
      return { ok: true, value: sampleVaultSnapshot({ summaryWriteError: 'Could not write C:/kb/summary.md: EACCES' }) }
    }
    if (endpoint === 'vault-entry-update') return { ok: false, error: { message: 'disk full' } }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const { renderer } = await mountPanel(call)
  await clickControl(byAction(renderer, 'view-vault')[0])
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-error': 'vault-viewer' })), /无法读取知识库：Unknown vault: work/)
  assert.equal(renderer.root.findByProps({ 'data-pkb-viewer': 'work' }).props['data-pkb-viewer-phase'], 'error')
  await clickControl(byAction(renderer, 'retry-viewer')[0])
  assert.equal(readAttempts, 2)
  assert.equal(renderer.root.findByProps({ 'data-pkb-viewer': 'work' }).props['data-pkb-viewer-phase'], 'ready')
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-summary-content': '' })), /第一事实/)
  assert.match(
    textContent(renderer.root.findByProps({ 'data-pkb-viewer-summary-warning': '' })),
    /知识库可用，但 summary\.md 未能刷新：Could not write/,
  )

  await clickControl(byAction(renderer, 'viewer-tab-entries')[0])
  await clickControl(renderer.root.findByProps({ 'data-pkb-entry-id': 'entry-1' }).findByProps({ 'data-pkb-action': 'edit-entry' }))
  const editor = () => renderer.root.findByProps({ 'data-pkb-entry-editor': 'entry-1' })
  await changeControl(editor().findByProps({ 'data-pkb-entry-input': 'content' }), '保存会失败的新内容')
  await clickControl(editor().findByProps({ 'data-pkb-action': 'save-entry' }))
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-viewer-message': 'error' })), /操作失败：disk full/)
  assert.ok(editor(), 'the draft stays open for retry after a Host error')
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('vault viewer preserves untouched comma tags and validates per-tag length', async () => {
  const config = sampleConfig()
  const calls = []
  const base = sampleVaultSnapshot()
  let snapshot = sampleVaultSnapshot({ entries: [{ ...base.entries[0], tags: ['release, npm'] }, base.entries[1]] })
  const call = async (endpoint, payload) => {
    calls.push({ endpoint, payload })
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    if (endpoint === 'read') return { ok: true, value: { config, savable: true } }
    if (endpoint === 'vault-read') return { ok: true, value: snapshot }
    if (endpoint === 'vault-entry-update') {
      const entries = snapshot.entries.map(entry => entry.id === payload.entryId
        ? { ...entry, ...payload.patch, updatedAt: 3000 }
        : entry)
      snapshot = sampleVaultSnapshot({ entries, summary: '# 个人知识库：work\n\n#### 已保存\n\n只改正文。\n' })
      return { ok: true, value: snapshot }
    }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const { renderer } = await mountPanel(call)
  await clickControl(byAction(renderer, 'view-vault')[0])
  await clickControl(byAction(renderer, 'viewer-tab-entries')[0])
  await clickControl(renderer.root.findByProps({ 'data-pkb-entry-id': 'entry-1' }).findByProps({ 'data-pkb-action': 'edit-entry' }))
  const editor = () => renderer.root.findByProps({ 'data-pkb-entry-editor': 'entry-1' })
  const field = name => editor().findByProps({ 'data-pkb-entry-input': name })
  assert.equal(field('tags').props.value, 'release, npm')

  await changeControl(field('tags'), 'x'.repeat(49))
  assert.match(textContent(editor().findByProps({ 'data-pkb-entry-field': 'tags' })), /每个标签最多 48 个字符/)
  assert.equal(editor().findByProps({ 'data-pkb-action': 'save-entry' }).props.disabled, true)
  await changeControl(field('tags'), 'release, npm')
  await changeControl(field('content'), '只改正文。')
  await clickControl(editor().findByProps({ 'data-pkb-action': 'save-entry' }))
  const payload = plain(calls.find(entry => entry.endpoint === 'vault-entry-update').payload)
  assert.equal(payload.expectedUpdatedAt, 2000)
  assert.deepEqual(payload.patch.tags, ['release, npm'], 'untouched stored tags are not re-split')
  assert.equal(payload.patch.content, '只改正文。')
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('vault viewer surfaces stale-edit conflicts and keeps the draft open', async () => {
  const config = sampleConfig()
  const calls = []
  const call = async (endpoint, payload) => {
    calls.push({ endpoint, payload })
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    if (endpoint === 'read') return { ok: true, value: { config, savable: true } }
    if (endpoint === 'vault-read') return { ok: true, value: sampleVaultSnapshot() }
    if (endpoint === 'vault-entry-update') {
      return { ok: false, error: { code: 'personal-kb/entry-conflict', message: 'Entry changed since it was loaded; refresh and reapply your edits.' } }
    }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const { renderer } = await mountPanel(call)
  await clickControl(byAction(renderer, 'view-vault')[0])
  await clickControl(byAction(renderer, 'viewer-tab-entries')[0])
  await clickControl(renderer.root.findByProps({ 'data-pkb-entry-id': 'entry-1' }).findByProps({ 'data-pkb-action': 'edit-entry' }))
  const editor = () => renderer.root.findByProps({ 'data-pkb-entry-editor': 'entry-1' })
  await changeControl(editor().findByProps({ 'data-pkb-entry-input': 'content' }), '本地修改')
  await clickControl(editor().findByProps({ 'data-pkb-action': 'save-entry' }))
  assert.equal(plain(calls.find(entry => entry.endpoint === 'vault-entry-update').payload).expectedUpdatedAt, 2000)
  assert.match(
    textContent(renderer.root.findByProps({ 'data-pkb-viewer-message': 'error' })),
    /该条目在此期间已被修改。请取消修正、刷新列表后重新修改/,
  )
  assert.ok(editor(), 'the draft remains open after a conflict so the user can copy their changes')
  assert.equal(editor().findByProps({ 'data-pkb-action': 'save-entry' }).props.disabled, false)
  await clickControl(editor().findByProps({ 'data-pkb-action': 'cancel-edit-entry' }))
  assert.equal(renderer.root.findAll(node => node.props['data-pkb-entry-editor'] !== undefined).length, 0)
  assert.equal(byAction(renderer, 'close-viewer')[0].props.disabled, false)
  await TestRenderer.act(async () => { renderer.unmount() })
})

test('vault viewer locks alternate close/config controls while an export action is in flight', async () => {
  const config = sampleConfig()
  let resolveExport
  const pendingExport = new Promise(resolve => { resolveExport = resolve })
  const call = async endpoint => {
    if (endpoint === 'models') return { ok: true, value: sampleCatalog() }
    if (endpoint === 'read') return { ok: true, value: { config, savable: true } }
    if (endpoint === 'vault-read') return { ok: true, value: sampleVaultSnapshot() }
    if (endpoint === 'vault-export') return pendingExport
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const { renderer } = await mountPanel(call)
  await clickControl(byAction(renderer, 'view-vault')[0])
  await TestRenderer.act(async () => {
    byAction(renderer, 'export-viewer-md')[0].props.onClick()
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  assert.equal(byAction(renderer, 'close-viewer')[0].props.disabled, true)
  assert.equal(byAction(renderer, 'view-vault')[0].props.disabled, true)
  assert.equal(byAction(renderer, 'reload')[0].props.disabled, true)
  assert.equal(byAction(renderer, 'export-vault')[0].props.disabled, true)
  assert.equal(fieldInput(renderer, 'recall.limit').props.disabled, true)
  await TestRenderer.act(async () => {
    resolveExport({ ok: true, value: sampleVaultExport() })
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  assert.equal(byAction(renderer, 'close-viewer')[0].props.disabled, false)
  assert.equal(byAction(renderer, 'view-vault')[0].props.disabled, false)
  assert.equal(byAction(renderer, 'reload')[0].props.disabled, false)
  assert.equal(byAction(renderer, 'export-vault')[0].props.disabled, false)
  assert.equal(fieldInput(renderer, 'recall.limit').props.disabled, false)
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-viewer-message': 'success' })), /已导出到/)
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
  assert.deepEqual(
    select.findAllByType('option').map(option => textContent(option)),
    ['无知识库', 'work', 'general (默认库)'],
  )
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
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-workspace-row': 'ws-a' })), /Alpha 不绑定知识库/)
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

test('workspace knowledge-base section displays and saves Chinese vault names', async () => {
  const vaults = [
    { id: '我的知识库', path: 'C:/Users/test/.dsh/kb/zh', default: true },
    { id: 'general', path: 'C:/Users/test/.dsh/kb/general', default: false },
  ]
  const calls = []
  let assignments = {}
  const call = async (endpoint, payload) => {
    calls.push({ endpoint, payload })
    if (endpoint === 'workspace-read') return { ok: true, value: { vaults, assignments } }
    if (endpoint === 'workspace-save') {
      assignments = payload.vaultId === null ? {} : { [payload.workspaceId]: payload.vaultId }
      return { ok: true, value: { vaults, assignments } }
    }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const { renderer } = await mountWorkspaceSection(call)
  const select = renderer.root.findByProps({ 'data-pkb-workspace-select': 'ws-a' })
  assert.deepEqual(
    select.findAllByType('option').map(option => textContent(option)),
    ['无知识库', '我的知识库 (默认库)', 'general'],
  )
  await TestRenderer.act(async () => {
    select.props.onChange({ target: { value: '我的知识库' } })
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  assert.deepEqual({ ...calls.find(entry => entry.endpoint === 'workspace-save').payload }, {
    workspaceId: 'ws-a',
    vaultId: '我的知识库',
  })
  assert.match(textContent(renderer.root.findByProps({ 'data-pkb-workspace-row': 'ws-a' })), /已保存：Alpha → 我的知识库/)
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
  assert.deepEqual([...parent.children.map(child => child.id)], ['none', 'vault:work', 'vault:general'])
  assert.equal(parent.children.find(child => child.id === 'vault:work').label, '✓ work')
  assert.equal(parent.children.find(child => child.id === 'vault:general').label, 'general (默认库)')

  await parent.children.find(child => child.id === 'vault:general').run()
  const save = calls.find(entry => entry.endpoint === 'workspace-save')
  assert.deepEqual({ ...save.payload }, { workspaceId: 'ws-a', vaultId: 'general' })
  assert.deepEqual(state.notices.map(notice => ({ text: notice.text, success: notice.success })), [{ text: '已保存：Alpha → general', success: true }])
  assert.equal(assignments['ws-a'], 'general')

  const refreshed = await state.contextMenu.resolve(target.value, new AbortController().signal)
  assert.equal(refreshed[0].label, '知识库（当前：general）')
  await refreshed[0].children.find(child => child.id === 'none').run()
  assert.deepEqual({ ...calls.filter(entry => entry.endpoint === 'workspace-save')[1].payload }, { workspaceId: 'ws-a', vaultId: null })
  assert.deepEqual({ text: state.notices[1].text, success: state.notices[1].success }, { text: '已保存：Alpha 不绑定知识库', success: true })
  const unbound = await state.contextMenu.resolve(target.value, new AbortController().signal)
  assert.equal(unbound[0].label, '知识库（当前：无知识库）')
  assert.equal(unbound[0].children.find(child => child.id === 'none').label, '✓ 无知识库')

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
