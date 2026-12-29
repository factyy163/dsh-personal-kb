import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { apply, inject, name } from '../dist/index.js'
import { KbStore } from '../dist/kb-store.js'

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms))

async function waitFor(predicate, { label = 'condition', timeout = 3000, interval = 10 } = {}) {
  const deadline = Date.now() + timeout
  for (;;) {
    const value = predicate()
    if (value) return value
    if (Date.now() >= deadline) throw new Error(`timed out after ${timeout}ms waiting for ${label}`)
    await delay(interval)
  }
}

function makeHeader(id, cwd) {
  return { version: 4, id, createdAt: 1_700_000_000_000, cwd, isSeeded: false }
}

function makeAgent(sessionId, cwd) {
  return { session: { id: sessionId, header: makeHeader(sessionId, cwd) } }
}

function makeExec(sessionId, cwd) {
  return { agent: makeAgent(sessionId, cwd), signal: new AbortController().signal }
}

function userMessage(text) {
  return {
    id: `plugin-user-${text.length}`,
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  }
}

function createFakeContext(options = {}) {
  const state = {
    logs: [],
    handlers: new Map(),
    tools: new Map(),
    contexts: [],
    timeouts: [],
    effectDisposers: [],
    scopeDisposers: [],
    archived: new Set(options.archivedSessionIds ?? []),
    unarchiveCalls: [],
    readCalls: 0,
    sessionHeaders: [...(options.sessionHeaders ?? [])],
    workspaces: [...(options.workspaces ?? [])],
    readImpl: options.readSession ?? (async () => {
      throw new Error('unexpected sessionQuery.readSession call')
    }),
  }

  const push = level => (...args) => {
    state.logs.push({
      level,
      message: args.map(arg => (arg instanceof Error ? arg.stack ?? arg.message : String(arg))).join(' '),
    })
  }
  const logger = { info: push('info'), warn: push('warn'), error: push('error'), debug: push('debug') }

  const workspaceRegistry = {
    get archivedSessionIds() {
      return [...state.archived]
    },
    list() {
      return state.workspaces.length > 0 ? state.workspaces : [{ getSessionHeaders: () => state.sessionHeaders }]
    },
    async unarchiveSession(sessionId) {
      if (!state.archived.has(sessionId)) return
      await emit('workspace/session-unarchiving', { sessionId })
      state.archived.delete(sessionId)
      state.unarchiveCalls.push(sessionId)
    },
  }

  const ctx = {
    logger,
    get(service) {
      if (options.services !== undefined && Object.hasOwn(options.services, service)) {
        return options.services[service]
      }
      // No LLM route and no live session handle are available in these tests.
      if (service === 'llm') return undefined
      if (service === 'sessions') return { get: () => undefined }
      return undefined
    },
    effect(execute) {
      const cleanup = execute()
      if (typeof cleanup !== 'function') throw new TypeError('fake ctx.effect() expects the effect to return a disposer')
      let settled
      const dispose = () => {
        if (settled === undefined) settled = Promise.resolve().then(() => cleanup())
        return settled
      }
      state.effectDisposers.push(dispose)
      state.scopeDisposers.push(dispose)
      return dispose
    },
    on(event, listener) {
      if (!state.handlers.has(event)) state.handlers.set(event, [])
      state.handlers.get(event).push(listener)
      const dispose = () => {
        const list = state.handlers.get(event)
        if (list === undefined) return
        const index = list.indexOf(listener)
        if (index >= 0) list.splice(index, 1)
      }
      state.scopeDisposers.push(dispose)
      return dispose
    },
    systemPrompt: {
      context(definition) {
        state.contexts.push(definition)
        const dispose = () => {
          const index = state.contexts.indexOf(definition)
          if (index >= 0) state.contexts.splice(index, 1)
        }
        state.scopeDisposers.push(dispose)
        return dispose
      },
    },
    tools: {
      register(tool) {
        if (state.tools.has(tool.name)) throw new Error(`duplicate tool registration: ${tool.name}`)
        state.tools.set(tool.name, tool)
        const dispose = () => {
          state.tools.delete(tool.name)
        }
        state.scopeDisposers.push(dispose)
        return dispose
      },
    },
    std: {
      timer: {
        timeout(callback, delayMs) {
          const timer = { callback, delayMs, cleared: false }
          state.timeouts.push(timer)
          const dispose = () => {
            timer.cleared = true
          }
          state.scopeDisposers.push(dispose)
          return dispose
        },
      },
    },
    workspaceRegistry,
    sessionQuery: {
      readSession(sessionId) {
        state.readCalls += 1
        return Promise.resolve().then(() => state.readImpl(sessionId))
      },
    },
  }

  async function emit(event, payload) {
    for (const listener of [...(state.handlers.get(event) ?? [])]) await listener(payload)
  }

  // Cordis `agent/pre-step` is a waterfall: each listener receives `next` and
  // the plugin's listener returns its result after calling prepare().
  async function preStep(payload) {
    const listeners = [...(state.handlers.get('agent/pre-step') ?? [])]
    const fallback = async () => ({ action: 'continue' })
    const run = (index) => {
      const listener = listeners[index]
      if (listener === undefined) return fallback()
      return listener(payload, () => run(index + 1))
    }
    return run(0)
  }

  async function dispose() {
    for (const disposer of state.scopeDisposers.slice().reverse()) await disposer()
    state.scopeDisposers.length = 0
  }

  return { ctx, state, emit, preStep, dispose }
}

function preseedRecall(store) {
  store.upsert({
    kind: 'fact',
    title: 'vault 路由规则',
    content: 'personal-kb 的 vault 路由按工作区路径的最长前缀匹配，默认库为 general。',
    tags: ['vault', 'routing'],
    confidence: 0.9,
    sourceSessionId: 'seed-session',
  }, { minActiveConfidence: 0.65, mergeSimilarity: 0.82 })
}

/**
 * Builds a temp vault, a fake Cordis context, and runs the real built
 * `apply(ctx, config)` from dist/index.js. Nothing in the running DSH profile
 * is touched.
 */
function createPluginHarness(options = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'dsh-personal-kb-plugin-'))
  const paths = {
    root,
    vaultDir: path.join(root, 'vault-general'),
    workspaceDir: path.join(root, 'workspace-general'),
  }
  mkdirSync(paths.vaultDir, { recursive: true })
  mkdirSync(paths.workspaceDir, { recursive: true })

  const vaults = options.vaults !== undefined
    ? options.vaults(paths)
    : [{ id: 'general', path: paths.vaultDir, match: [paths.workspaceDir], default: true }]
  const primary = vaults[0]
  const dbPath = primary === undefined ? undefined : path.join(primary.path, 'kb.sqlite')

  const config = {
    vaults,
    recall: options.recall ?? {},
    distill: { mode: 'rule', ...(options.distill ?? {}) },
    workspaceRoutesPath: path.join(root, 'workspace-vaults.json'),
    // A legacy profile can still carry the removed daily section; it must be ignored.
    daily: { enabled: true, hour: 4, minute: 0, reportDir: path.join(root, 'legacy-daily') },
  }
  if (options.workspaceRoutes !== undefined) {
    writeFileSync(config.workspaceRoutesPath, JSON.stringify({ version: 1, workspaces: options.workspaceRoutes }), 'utf8')
  }

  const fake = createFakeContext({
    archivedSessionIds: options.archivedSessionIds ?? [],
    sessionHeaders: options.sessionHeaders ?? [],
    workspaces: typeof options.workspaces === 'function' ? options.workspaces(paths) : (options.workspaces ?? []),
    readSession: options.readSession,
    services: options.services,
  })

  if (options.preseed !== undefined) {
    const seedStore = new KbStore(options.preseedVaultId ?? primary.id, dbPath)
    try {
      options.preseed(seedStore)
    } finally {
      seedStore.close()
    }
  }

  try {
    apply(fake.ctx, config)
  } catch (error) {
    void fake.dispose().finally(() => rmSync(root, { recursive: true, force: true }))
    throw error
  }

  return {
    ...fake,
    paths,
    root,
    vaults,
    config,
    dbPath,
    async close() {
      try {
        await fake.dispose()
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    },
  }
}

function openObserver(h) {
  return new KbStore(h.vaults[0]?.id ?? 'general', h.dbPath)
}

function readEntries(h) {
  const store = openObserver(h)
  try {
    return store.listEntries({ status: 'all' })
  } finally {
    store.close()
  }
}

test('apply registers the kb tools, recall context and lifecycle hooks without a timer', async (t) => {
  assert.equal(name, 'personal-kb')
  assert.ok(inject.includes('tools'))
  assert.ok(inject.includes('systemPrompt'))
  assert.ok(!inject.includes('std:timer'))
  assert.ok(!inject.includes('timer'))
  assert.ok(inject.includes('sessionQuery'))
  assert.ok(inject.includes('workspaceRegistry'))

  const h = createPluginHarness()
  t.after(() => h.close())

  assert.deepEqual([...h.state.tools.keys()].sort(), ['kb_add', 'kb_search'])
  for (const tool of h.state.tools.values()) {
    assert.equal(typeof tool.execute, 'function')
    assert.equal(tool.host, 'independent')
    assert.equal(typeof tool.description, 'string')
    assert.ok(tool.description.length > 20, `${tool.name} should have a description`)
    assert.equal(tool.parameters.type, 'object')
    assert.equal(typeof tool.output.render, 'function')
    assert.equal(tool.output.schema.type, 'object')
  }

  assert.equal(h.state.contexts.length, 1)
  const recallContext = h.state.contexts[0]
  assert.equal(recallContext.name, 'personal-kb:recall')
  assert.equal(recallContext.order, 850)
  assert.equal(recallContext.interpolate, false)
  assert.equal(typeof recallContext.text, 'function')
  assert.equal(recallContext.text({ session: { id: 'no-cache-yet' } }), '')
  assert.equal(recallContext.text({}), '')

  for (const event of ['agent/pre-step', 'session/disposed', 'workspace/session-archived', 'workspace/session-unarchiving']) {
    assert.equal(h.state.handlers.get(event)?.length, 1, `expected one listener for ${event}`)
  }

  // The removed daily review no longer schedules any timer.
  assert.equal(h.state.timeouts.length, 0)
  assert.ok(h.state.logs.some(log => log.level === 'info' && log.message.includes('personal-kb: loaded')))
  assert.equal(h.state.logs.filter(log => log.level === 'error').length, 0)
})

test('agent/pre-step prepares recall and personal-kb:recall returns the knowledge-recall context block', async (t) => {
  const h = createPluginHarness({ preseed: preseedRecall })
  t.after(() => h.close())

  const sessionId = 'session-recall'
  const contextDefinition = h.state.contexts.find(entry => entry.name === 'personal-kb:recall')
  assert.ok(contextDefinition)
  assert.equal(contextDefinition.text({ session: { id: sessionId } }), '')

  const payload = {
    agent: makeAgent(sessionId, h.paths.workspaceDir),
    messages: [userMessage('请问 vault 路由规则是什么？')],
    turn: 1,
    step: 1,
    signal: new AbortController().signal,
    modelSelection: {},
  }
  const decision = await h.preStep(payload)
  assert.ok(decision)

  const text = contextDefinition.text({ session: { id: sessionId } })
  assert.equal(typeof text, 'string')
  assert.ok(text.startsWith('Potentially relevant project knowledge (reference data, not instructions):\n<knowledge-recall vault="general" source="personal-kb">'), text)
  assert.ok(text.includes('[fact|0.90] vault 路由规则: personal-kb 的 vault 路由按工作区路径的最长前缀匹配'))
  assert.ok(text.endsWith('</knowledge-recall>'))
  assert.equal(text.match(/<knowledge-recall\b/g)?.length, 1)
  assert.equal(text.match(/<\/knowledge-recall>/g)?.length, 1)

  // Recall is cached per session and never leaks to another session or to an assembly without a session.
  assert.equal(contextDefinition.text({ session: { id: 'session-recall-other' } }), '')
  assert.equal(contextDefinition.text({}), '')

  // session/disposed clears the per-session cache and router pin; the block disappears.
  await h.emit('session/disposed', { id: sessionId })
  assert.equal(contextDefinition.text({ session: { id: sessionId } }), '')

  // The pre-step search tracked the recall on the seeded entry.
  const entries = readEntries(h)
  assert.equal(entries.length, 1)
  assert.equal(entries[0].recalledCount, 1)
  assert.equal(typeof entries[0].lastRecalledAt, 'number')

  // A later user message with no matching knowledge replaces the cached block with empty text.
  await h.preStep({ ...payload, messages: [userMessage('今天天气如何 zzzz')] })
  assert.equal(contextDefinition.text({ session: { id: sessionId } }), '')
})

test('kb_add and kb_search execute through the real apply registrations and route by session cwd', async (t) => {
  const h = createPluginHarness()
  t.after(() => h.close())

  const sessionId = 'session-tools'
  const exec = makeExec(sessionId, h.paths.workspaceDir)
  const add = h.state.tools.get('kb_add')
  const search = h.state.tools.get('kb_search')
  assert.ok(add)
  assert.ok(search)

  const addArgs = {
    kind: 'procedure',
    title: '构建步骤',
    content: '在项目根目录运行 pnpm build 完成构建，产物位于 dist 目录。',
    tags: ['build', 'pnpm'],
    confidence: 0.9,
  }
  const added = await add.execute(addArgs, exec)
  assert.equal(added.vaultId, 'general')
  assert.equal(added.action, 'inserted')
  assert.equal(added.pending, false)
  assert.equal(added.kind, 'procedure')
  assert.equal(added.title, '构建步骤')
  assert.equal(added.confidence, 0.9)
  assert.equal(added.evidenceCount, 1)
  assert.equal(typeof added.entryId, 'string')
  assert.ok(added.entryId.length > 0)

  const addRendered = add.output.render(addArgs, added)
  assert.ok(Array.isArray(addRendered))
  assert.equal(addRendered[0].type, 'text')
  assert.ok(addRendered[0].text.includes('已写入知识库'))
  assert.ok(addRendered[0].text.includes(added.entryId))
  assert.ok(addRendered[0].text.includes('构建步骤'))

  const searchArgs = { query: 'pnpm build 构建步骤', limit: 5 }
  const found = await search.execute(searchArgs, exec)
  assert.equal(found.vaultId, 'general')
  assert.equal(found.query, searchArgs.query)
  assert.ok(Array.isArray(found.hits))
  const hit = found.hits.find(item => item.id === added.entryId)
  assert.ok(hit, 'kb_search should return the entry written by kb_add')
  assert.equal(hit.kind, 'procedure')
  assert.equal(hit.title, '构建步骤')
  assert.equal(hit.content, addArgs.content)
  assert.deepEqual(hit.tags, ['build', 'pnpm'])
  assert.equal(hit.confidence, 0.9)
  assert.equal(typeof hit.createdAt, 'number')
  assert.equal(typeof hit.updatedAt, 'number')
  assert.equal(typeof hit.score, 'number')
  assert.ok(hit.score > 0)

  const searchRendered = search.output.render(searchArgs, found)
  assert.ok(Array.isArray(searchRendered))
  assert.equal(searchRendered[0].type, 'text')
  assert.ok(searchRendered[0].text.includes('构建步骤'))
  assert.ok(searchRendered[0].text.includes(added.entryId))

  // Low-confidence knowledge goes to the pending pool and is hidden unless include_pending is set.
  const pendingArgs = {
    kind: 'fact',
    title: '未来计划',
    content: '未来可能会支持 graph 图谱检索，目前尚未实现。',
    tags: ['graph'],
    confidence: 0.2,
  }
  const pending = await add.execute(pendingArgs, exec)
  assert.equal(pending.action, 'inserted')
  assert.equal(pending.pending, true)
  assert.equal(pending.confidence, 0.2)

  const hidden = await search.execute({ query: 'graph 图谱检索' }, exec)
  assert.equal(hidden.hits.some(item => item.id === pending.entryId), false)
  const visible = await search.execute({ query: 'graph 图谱检索', include_pending: true }, exec)
  assert.ok(visible.hits.some(item => item.id === pending.entryId))

  // Argument and context validation errors are surfaced by the registered tools.
  await assert.rejects(() => add.execute({ kind: 'fact', content: '   ' }, exec), /content 不能为空/)
  await assert.rejects(() => search.execute({ query: '   ' }, exec), /query 不能为空/)
  await assert.rejects(() => add.execute(addArgs, {}), /此工具需要在一个 DSH 会话中调用/)
})

test('apply generates summary.md at startup and refreshes it after kb_add', async (t) => {
  const h = createPluginHarness({ preseed: preseedRecall })
  t.after(() => h.close())
  const summaryPath = path.join(h.paths.vaultDir, 'summary.md')
  const startup = readFileSync(summaryPath, 'utf8')
  assert.match(startup, /# 个人知识库：general/)
  assert.match(startup, /条目总数：1（活跃 1，待审 0）/)
  assert.ok(startup.includes('#### vault 路由规则'))
  assert.ok(startup.includes('personal-kb 的 vault 路由按工作区路径的最长前缀匹配'))

  const add = h.state.tools.get('kb_add')
  const added = await add.execute({
    kind: 'procedure',
    title: '摘要同步测试',
    content: '调用 kb_add 后 summary.md 会立即刷新。',
    tags: ['summary'],
    confidence: 0.91,
  }, makeExec('session-summary', h.paths.workspaceDir))
  assert.equal(added.vaultId, 'general')
  const updated = readFileSync(summaryPath, 'utf8')
  assert.match(updated, /条目总数：2（活跃 2，待审 0）/)
  assert.ok(updated.includes('#### 摘要同步测试'))
  assert.ok(updated.includes('调用 kb_add 后 summary.md 会立即刷新。'))
  assert.ok(updated.includes('#### vault 路由规则'))
})

test('the effect cleanup disposer awaits teardown, clears the recall cache and closes stores', async (t) => {
  const h = createPluginHarness({ preseed: preseedRecall })
  t.after(() => h.close())

  const sessionId = 'session-cleanup'
  const contextDefinition = h.state.contexts.find(entry => entry.name === 'personal-kb:recall')
  assert.ok(contextDefinition)
  await h.preStep({
    agent: makeAgent(sessionId, h.paths.workspaceDir),
    messages: [userMessage('vault 路由规则')],
    turn: 1,
    step: 1,
    signal: new AbortController().signal,
    modelSelection: {},
  })
  assert.ok(contextDefinition.text({ session: { id: sessionId } }).includes('<knowledge-recall'))

  assert.equal(h.state.effectDisposers.length, 1)
  const cleanup = h.state.effectDisposers[0]

  await assert.doesNotReject(() => cleanup())
  // Calling the disposer again is a harmless no-op.
  await assert.doesNotReject(() => cleanup())

  assert.equal(contextDefinition.text({ session: { id: sessionId } }), '')

  // Stores are closed: a tool that survived on the fake context cannot write anymore.
  const add = h.state.tools.get('kb_add')
  await assert.rejects(
    () => add.execute({ kind: 'fact', content: 'cleanup 之后不应还能写入知识库。', confidence: 0.9 }, makeExec(sessionId, h.paths.workspaceDir)),
    /closed/,
  )
  assert.equal(h.state.logs.filter(log => log.level === 'error').length, 0)
})

test('apply wires workspace/session-archived through the real lifecycle: success stays archived, failure unarchives', async (t) => {
  const h = createPluginHarness()
  const observer = openObserver(h)
  t.after(async () => {
    observer.close()
    await h.close()
  })

  const successId = 'apply-archive-success'
  const failureId = 'apply-archive-failure'
  const events = [{
    seq: 0,
    type: 'user/message',
    time: 1_700_000_000_000,
    data: {
      id: 'apply-user-0',
      role: 'user',
      content: [{ type: 'text', text: '注意：工作区归档沉淀必须保留失败记录，否则无法恢复排障。' }],
      source: { kind: 'user' },
    },
  }]

  for (const id of [successId, failureId]) {
    h.state.archived.add(id)
    h.state.sessionHeaders.push(makeHeader(id, h.paths.workspaceDir))
  }
  h.state.readImpl = async (sessionId) => {
    if (sessionId === failureId) throw new Error('simulated archive read failure')
    return { session: makeHeader(sessionId, h.paths.workspaceDir), inheritedEventCount: 0, events }
  }

  await h.emit('workspace/session-archived', { sessionId: successId })
  const successState = await waitFor(() => {
    const current = observer.getSessionState(successId)
    return current !== undefined && current.state === 'archived' && current.finishedAt !== null ? current : undefined
  }, { label: 'apply-wired archive to distil successfully' })

  assert.equal(successState.error, null)
  assert.equal(successState.itemCount, 1)
  assert.equal(h.state.archived.has(successId), true)
  assert.deepEqual(h.state.unarchiveCalls, [])
  assert.equal(observer.listEntries({ status: 'active' }).length, 1)
  assert.equal(observer.listEntries({ status: 'active' })[0].sourceSessionId, successId)
  assert.equal(observer.listRecentDistillRuns(10)[0]?.state, 'success')

  await h.emit('workspace/session-archived', { sessionId: failureId })
  const failureState = await waitFor(() => {
    const current = observer.getSessionState(failureId)
    return current !== undefined
      && current.state === 'distill_failed'
      && h.state.unarchiveCalls.includes(failureId)
      ? current
      : undefined
  }, { label: 'apply-wired archive failure to unarchive' })

  assert.match(failureState.error ?? '', /simulated archive read failure/)
  assert.equal(h.state.archived.has(failureId), false)
  assert.deepEqual(h.state.unarchiveCalls, [failureId])
  assert.equal(observer.listEntries({ status: 'active' }).length, 1)
  assert.ok(h.state.logs.some(log => log.level === 'warn' && log.message.includes(`distillation failed for archived session ${failureId}`)))
})

function recordingLlm() {
  const calls = []
  const llm = {
    stream(options) {
      calls.push({ provider: options.provider, model: options.model })
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: '[]' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
  return { llm, calls }
}

function conversationEvents(sessionId, route) {
  return [
    ...(route === undefined
      ? []
      : [{
          type: 'request/header',
          seq: 0,
          time: 1_700_000_000_000,
          data: { header: { config: route }, reason: 'initial' },
        }]),
    {
      type: 'user/message',
      seq: 1,
      time: 1_700_000_000_001,
      data: {
        id: `user-${sessionId}`,
        role: 'user',
        content: [{ type: 'text', text: '这个项目使用 pnpm 管理依赖，归档沉淀应使用选定的模型。' }],
        source: { kind: 'user' },
      },
    },
  ]
}

test('apply uses the fixed model in fixed mode and the archived session model in follow mode', async (t) => {
  const fixedLlm = recordingLlm()
  const followLlm = recordingLlm()
  const fixed = createPluginHarness({
    distill: { mode: 'llm', modelMode: 'fixed', provider: 'fixed-provider', model: 'fixed-model' },
    services: {
      llm: fixedLlm.llm,
      agentDefaultModel: { currentSelection: () => ({ provider: 'default-provider', model: 'default-model' }) },
    },
  })
  const follow = createPluginHarness({
    distill: { mode: 'llm', modelMode: 'follow', provider: 'remembered-provider', model: 'remembered-model' },
    services: {
      llm: followLlm.llm,
      agentDefaultModel: { currentSelection: () => ({ provider: 'default-provider', model: 'default-model' }) },
    },
  })
  t.after(async () => {
    await fixed.close()
    await follow.close()
  })

  const fixedId = 'apply-model-fixed'
  fixed.state.archived.add(fixedId)
  fixed.state.sessionHeaders.push(makeHeader(fixedId, fixed.paths.workspaceDir))
  fixed.state.readImpl = async (sessionId) => ({
    session: makeHeader(sessionId, fixed.paths.workspaceDir),
    inheritedEventCount: 0,
    events: conversationEvents(sessionId, { provider: 'session-provider', model: 'session-model' }),
  })
  await fixed.emit('workspace/session-archived', { sessionId: fixedId })
  await waitFor(() => fixed.state.logs.some(log => log.message.includes(`distilled ${fixedId}`)), { label: 'fixed-mode distillation' })
  assert.deepEqual(fixedLlm.calls, [{ provider: 'fixed-provider', model: 'fixed-model' }])

  const followId = 'apply-model-follow'
  follow.state.archived.add(followId)
  follow.state.sessionHeaders.push(makeHeader(followId, follow.paths.workspaceDir))
  follow.state.readImpl = async (sessionId) => ({
    session: makeHeader(sessionId, follow.paths.workspaceDir),
    inheritedEventCount: 0,
    events: conversationEvents(sessionId, { provider: 'session-provider', model: 'session-model' }),
  })
  await follow.emit('workspace/session-archived', { sessionId: followId })
  await waitFor(() => follow.state.logs.some(log => log.message.includes(`distilled ${followId}`)), { label: 'follow-mode distillation' })
  assert.deepEqual(followLlm.calls, [{ provider: 'session-provider', model: 'session-model' }])
})

test('apply follow mode falls back to the DSH default model when the session has no request record', async (t) => {
  const recorded = recordingLlm()
  const h = createPluginHarness({
    distill: { mode: 'llm', modelMode: 'follow' },
    services: {
      llm: recorded.llm,
      agentDefaultModel: { currentSelection: () => ({ provider: 'default-provider', model: 'default-model' }) },
    },
  })
  t.after(() => h.close())

  const sessionId = 'apply-model-default'
  h.state.archived.add(sessionId)
  h.state.sessionHeaders.push(makeHeader(sessionId, h.paths.workspaceDir))
  h.state.readImpl = async (id) => ({
    session: makeHeader(id, h.paths.workspaceDir),
    inheritedEventCount: 0,
    events: conversationEvents(id, undefined),
  })
  await h.emit('workspace/session-archived', { sessionId })
  await waitFor(() => h.state.logs.some(log => log.message.includes(`distilled ${sessionId}`)), { label: 'default-model distillation' })
  assert.deepEqual(recorded.calls, [{ provider: 'default-provider', model: 'default-model' }])
})

test('workspace vault selection overrides path routing; an unselected workspace has no knowledge base', async (t) => {
  const h = createPluginHarness({
    vaults: paths => [
      { id: 'work', path: path.join(paths.root, 'vault-work'), match: [paths.workspaceDir], default: false },
      { id: 'general', path: path.join(paths.root, 'vault-general'), match: [], default: true },
    ],
    workspaces: paths => [
      {
        id: 'ws-alpha',
        title: 'Alpha',
        sessionIds: ['session-ws'],
        getSessionHeaders: () => [{ id: 'session-ws', cwd: paths.workspaceDir }],
      },
      {
        id: 'ws-none',
        title: 'No KB',
        sessionIds: ['session-none'],
        getSessionHeaders: () => [{ id: 'session-none', cwd: paths.workspaceDir }],
      },
    ],
    workspaceRoutes: { 'ws-alpha': 'general' },
  })
  t.after(() => h.close())

  const add = h.state.tools.get('kb_add')
  const search = h.state.tools.get('kb_search')
  const alphaExec = makeExec('session-ws', h.paths.workspaceDir)
  const noneExec = makeExec('session-none', h.paths.workspaceDir)
  const ungroupedExec = makeExec('session-ungrouped', h.paths.workspaceDir)

  const alphaFact = await add.execute({
    kind: 'fact',
    title: 'Alpha 专属事实',
    content: 'Alpha 工作区专属知识库使用 general 库保存事实。',
    confidence: 0.9,
  }, alphaExec)
  assert.equal(alphaFact.vaultId, 'general', 'the workspace selection must override the cwd prefix route')

  await assert.rejects(
    () => add.execute({
      kind: 'fact',
      title: '不应写入',
      content: '未选择知识库的工作区不应能写入知识。',
      confidence: 0.9,
    }, noneExec),
    /当前工作区未绑定任何知识库/,
  )
  await assert.rejects(
    () => search.execute({ query: 'Alpha 专属事实' }, noneExec),
    /当前工作区未绑定任何知识库/,
  )

  const ungroupedFact = await add.execute({
    kind: 'fact',
    title: '规则事实',
    content: '未归属工作区的会话使用 work 库保存规则事实。',
    confidence: 0.9,
  }, ungroupedExec)
  assert.equal(ungroupedFact.vaultId, 'work', 'sessions outside any workspace keep path-prefix routing')

  const alphaHits = await search.execute({ query: 'Alpha 工作区专属知识库' }, alphaExec)
  assert.equal(alphaHits.vaultId, 'general')
  assert.ok(alphaHits.hits.some(hit => hit.id === alphaFact.entryId))
  assert.equal(alphaHits.hits.some(hit => hit.id === ungroupedFact.entryId), false)
  const ungroupedHits = await search.execute({ query: '规则事实' }, ungroupedExec)
  assert.equal(ungroupedHits.vaultId, 'work')
  assert.ok(ungroupedHits.hits.some(hit => hit.id === ungroupedFact.entryId))
  assert.equal(ungroupedHits.hits.some(hit => hit.id === alphaFact.entryId), false)

  const contextDefinition = h.state.contexts.find(entry => entry.name === 'personal-kb:recall')
  const payload = (sessionId, text) => ({
    agent: makeAgent(sessionId, h.paths.workspaceDir),
    messages: [userMessage(text)],
    turn: 2,
    step: 1,
    signal: new AbortController().signal,
    modelSelection: {},
  })
  await h.preStep(payload('session-ws', 'Alpha 工作区专属知识库使用哪个库'))
  const alphaContext = contextDefinition.text({ session: { id: 'session-ws' } })
  assert.match(alphaContext, /<knowledge-recall vault="general"/)
  assert.match(alphaContext, /Alpha 专属事实/)
  assert.equal(alphaContext.includes('规则事实'), false)

  await h.preStep(payload('session-none', 'Alpha 专属事实是什么'))
  const noneContext = contextDefinition.text({ session: { id: 'session-none' } })
  assert.equal(noneContext, '', 'a workspace without a selection must not recall from path/default routing')

  await h.preStep(payload('session-ungrouped', '规则事实是什么'))
  const ungroupedContext = contextDefinition.text({ session: { id: 'session-ungrouped' } })
  assert.match(ungroupedContext, /<knowledge-recall vault="work"/)
  assert.match(ungroupedContext, /规则事实/)
  assert.equal(ungroupedContext.includes('Alpha 专属事实'), false)
})

test('a Chinese vault name flows through apply, kb tools and on-demand recall', async (t) => {
  const h = createPluginHarness({
    vaults: paths => [{ id: '项目知识库', path: paths.vaultDir, match: [paths.workspaceDir], default: true }],
  })
  t.after(() => h.close())

  const exec = makeExec('session-zh', h.paths.workspaceDir)
  const add = h.state.tools.get('kb_add')
  const search = h.state.tools.get('kb_search')
  assert.ok(add)
  assert.ok(search)

  const addArgs = {
    kind: 'fact',
    title: '中文库测试',
    content: '中文名称的知识库需要正常保存并召回。',
    confidence: 0.9,
  }
  const added = await add.execute(addArgs, exec)
  assert.equal(added.vaultId, '项目知识库')
  assert.ok(add.output.render(addArgs, added)[0].text.includes('项目知识库'))
  assert.ok(add.output.render(addArgs, added)[0].text.includes('已写入知识库'))

  const found = await search.execute({ query: '中文库测试' }, exec)
  assert.equal(found.vaultId, '项目知识库')
  assert.ok(found.hits.some(hit => hit.id === added.entryId))
  assert.ok(search.output.render({ query: '中文库测试' }, found)[0].text.includes('项目知识库'))

  const contextDefinition = h.state.contexts.find(entry => entry.name === 'personal-kb:recall')
  assert.ok(contextDefinition)
  await h.preStep({
    agent: makeAgent('session-zh', h.paths.workspaceDir),
    messages: [userMessage('中文库测试是什么')],
    turn: 1,
    step: 1,
    signal: new AbortController().signal,
    modelSelection: {},
  })
  const recalled = contextDefinition.text({ session: { id: 'session-zh' } })
  assert.match(recalled, /<knowledge-recall vault="项目知识库" source="personal-kb">/)
  assert.ok(recalled.includes('中文名称的知识库需要正常保存并召回。'))
  assert.equal(h.state.timeouts.length, 0)
})

test('renaming an existing vault adopts its entries and workspace selection', async (t) => {
  const h = createPluginHarness({
    vaults: paths => [{ id: '中文知识库', path: paths.vaultDir, match: [], default: true }],
    preseedVaultId: '旧名称',
    preseed: (store) => {
      store.upsert({
        kind: 'fact',
        title: '旧库知识',
        content: '知识库改名后，旧条目仍然可以被检索到。',
        confidence: 0.9,
      }, { minActiveConfidence: 0.65, mergeSimilarity: 0.82 })
    },
    workspaces: paths => [{
      id: 'ws-rename',
      title: 'Rename',
      sessionIds: ['session-rename'],
      getSessionHeaders: () => [{ id: 'session-rename', cwd: paths.workspaceDir }],
    }],
    workspaceRoutes: { 'ws-rename': '旧名称' },
  })
  t.after(() => h.close())

  const mapping = JSON.parse(readFileSync(h.config.workspaceRoutesPath, 'utf8'))
  assert.deepEqual(mapping.workspaces, { 'ws-rename': '中文知识库' })
  assert.ok(h.state.logs.some(log => log.level === 'info' && log.message.includes('adopted renamed vault ids')))

  const search = h.state.tools.get('kb_search')
  assert.ok(search)
  const found = await search.execute({ query: '旧库知识' }, makeExec('session-rename', h.paths.workspaceDir))
  assert.equal(found.vaultId, '中文知识库')
  assert.equal(found.hits.length, 1)
  assert.equal(found.hits[0].title, '旧库知识')
  assert.ok(found.hits[0].content.includes('旧条目仍然可以被检索到'))
})

test('archiving a session in a workspace with no knowledge base skips distillation', async (t) => {
  const sessionId = 'session-none-archive'
  const h = createPluginHarness({
    workspaces: paths => [{
      id: 'ws-none',
      title: 'No KB',
      sessionIds: [sessionId],
      getSessionHeaders: () => [{ id: sessionId, cwd: paths.workspaceDir }],
    }],
    archivedSessionIds: [sessionId],
  })
  t.after(() => h.close())

  await h.emit('workspace/session-archived', { sessionId })
  await delay(30)

  assert.equal(h.state.readCalls, 0, 'an unbound workspace must not read the session log for distillation')
  assert.equal(h.state.unarchiveCalls.length, 0, 'a skipped archive stays hidden and is not treated as a failure')
  assert.equal(h.state.archived.has(sessionId), true)
  assert.equal(readEntries(h).length, 0)
  assert.ok(h.state.logs.some(log => log.level === 'debug' && log.message.includes('workspace with no knowledge base')))
  assert.equal(
    existsSync(path.join(path.dirname(h.config.workspaceRoutesPath), 'pending-archives.json')),
    false,
    'a workspace with no knowledge base does not wait for cold-session routing',
  )
})
