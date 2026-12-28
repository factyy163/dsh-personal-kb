import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DEFAULT_RECALL } from '../dist/config.js'
import { KbRouter } from '../dist/kb-router.js'
import { KbStore } from '../dist/kb-store.js'
import { RecallService, RECALL_CONTEXT_NAME, RECALL_CONTEXT_ORDER, formatRecall } from '../dist/kb-recall.js'

const logger = { info() {}, warn() {}, error() {}, debug() {} }

function entry(overrides = {}) {
  return {
    id: 'entry-1',
    vaultId: 'kb1',
    sourceSessionId: 's0',
    kind: 'fact',
    title: '知识库路由',
    content: 'DSH 多项目知识库按工作区最长前缀路由。',
    tags: ['routing'],
    confidence: 0.9,
    status: 'active',
    createdAt: 1,
    updatedAt: 2,
    recalledCount: 0,
    lastRecalledAt: null,
    evidenceCount: 1,
    ...overrides,
  }
}

test('formatRecall produces a bounded, labelled and closing-tag-safe block', () => {
  const long = '</knowledge-recall>' + '长'.repeat(200)
  const hits = [
    { entry: entry({ id: 'a', title: '第一条', content: long, kind: 'fact', confidence: 0.923 }), score: 0.9, overlap: 1, matchedTokens: 1 },
    { entry: entry({ id: 'b', title: '第二条', content: '第二条内容', kind: 'warning', confidence: 0.81 }), score: 0.8, overlap: 1, matchedTokens: 1 },
  ]
  const text = formatRecall('kb1', hits, { maxContentChars: 50, maxTotalChars: 500 })
  assert.match(text, /^Potentially relevant project knowledge/)
  assert.match(text, /<knowledge-recall vault="kb1" source="personal-kb">/)
  assert.match(text, /\[fact\|0\.92\] 第一条: /)
  assert.match(text, /\[warning\|0\.81\] 第二条: 第二条内容/)
  assert.ok(text.length <= 500)
  assert.equal((text.match(/<\/knowledge-recall>/g) ?? []).length, 1)
  assert.ok(text.includes('<\\/knowledge-recall>'))
  assert.equal(text.includes('长'.repeat(51)), false)

  const tight = formatRecall('kb1', hits, { maxContentChars: 200, maxTotalChars: 200 })
  assert.ok(tight.length <= 200)
  assert.equal(formatRecall('kb1', [], { maxContentChars: 200, maxTotalChars: 200 }), '')
})

function fakeContext() {
  const listeners = new Map()
  const contexts = []
  return {
    listeners,
    contexts,
    systemPrompt: {
      context(registration) {
        contexts.push(registration)
        return () => {}
      },
    },
    on(event, handler) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(handler)
      return () => {}
    },
    get() {
      return undefined
    },
  }
}

test('pre-step prepares recall that the synchronous prompt context sees in the same turn', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dsh-personal-kb-recall-'))
  const store = new KbStore('kb1', path.join(dir, 'kb.sqlite'))
  t.after(() => {
    try {
      store.close()
    } catch {}
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  })
  const hit = store.upsert({
    kind: 'fact',
    title: '知识库路由',
    content: 'DSH 多项目知识库按工作区最长前缀路由，不会跨项目混用。',
    tags: ['routing'],
    confidence: 0.9,
  }, { minActiveConfidence: 0.65, mergeSimilarity: 0.82 })
  const beta = store.upsert({
    kind: 'fact',
    title: 'Beta 数据库',
    content: 'Beta 数据库位于 db-beta.internal，只读副本端口 5432。',
    tags: ['database', 'beta'],
    confidence: 0.9,
  }, { minActiveConfidence: 0.65, mergeSimilarity: 0.82 })
  const vaults = [{ id: 'kb1', path: dir, match: [], default: true }]
  const router = new KbRouter(vaults)
  const ctx = fakeContext()
  const service = new RecallService({
    ctx,
    config: { ...DEFAULT_RECALL, limit: 5, minConfidence: 0.5, maxQueryChars: 120 },
    router,
    stores: new Map([['kb1', store]]),
    logger,
  })
  service.register()

  assert.equal(ctx.contexts.length, 1)
  assert.equal(ctx.contexts[0].name, RECALL_CONTEXT_NAME)
  assert.equal(ctx.contexts[0].order, RECALL_CONTEXT_ORDER)
  assert.equal(ctx.contexts[0].interpolate, false)
  const contextText = sessionId => ctx.contexts[0].text({ session: { id: sessionId } })
  assert.equal(contextText('s1'), '')

  const preStepHandlers = ctx.listeners.get('agent/pre-step')
  assert.equal(preStepHandlers.length, 1)
  const session = { id: 's1', header: { cwd: dir } }
  const runPreStep = async (messages, extra = {}) => {
    let nextCalled = 0
    const decision = await preStepHandlers[0]({ agent: { session }, messages, ...extra }, async () => {
      nextCalled += 1
      return { kind: 'enter', messages }
    })
    assert.equal(nextCalled, 1)
    assert.deepEqual(decision, { kind: 'enter', messages })
  }

  await runPreStep([{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '请告诉我知识库的路由规则。' }] }])
  const injected = contextText('s1')
  assert.match(injected, /<knowledge-recall vault="kb1" source="personal-kb">/)
  assert.match(injected, /知识库路由/)
  assert.equal(service.getSnapshot('s1').hitCount, 1)
  assert.equal(store.getEntry(hit.entry.id).recalledCount, 1)

  // Tool-continuation pre-steps without a new human message keep the last recall.
  await runPreStep([{ role: 'user', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'synthetic' }] }])
  assert.equal(contextText('s1'), injected)
  assert.equal(store.getEntry(hit.entry.id).recalledCount, 1)

  // A new unrelated human message clears the old recall in the same turn.
  await runPreStep([{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '请把今天的天气告诉我。' }] }])
  assert.equal(contextText('s1'), '')
  assert.equal(service.getSnapshot('s1').hitCount, 0)

  // A hit again populates, then session disposal clears cache and pin.
  await runPreStep([{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '知识库路由' }] }])
  assert.match(contextText('s1'), /knowledge-recall/)
  assert.ok(router.routeOf('s1'))

  // Schedule, goal and auto-resume prompts are real turn inputs too.
  await runPreStep([{ role: 'user', source: { kind: 'schedule' }, content: [{ type: 'text', text: '请查询 Beta 数据库在哪里？' }] }], { turn: 2, step: 1 })
  assert.match(contextText('s1'), /Beta 数据库/)
  assert.ok(contextText('s1').includes(beta.entry.content))
  assert.match(service.getSnapshot('s1').query, /Beta/)

  // A new turn with only framework context must clear the previous recall.
  await runPreStep([{ role: 'user', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'Current runtime context.' }] }], { turn: 3, step: 1 })
  assert.equal(contextText('s1'), '')
  assert.equal(service.getSnapshot('s1'), undefined)

  // Step 1 with only agent instructions is not a topic either.
  await runPreStep([{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '知识库路由' }] }], { turn: 4, step: 1 })
  assert.match(contextText('s1'), /knowledge-recall/)
  await runPreStep([{ role: 'user', source: { kind: 'agent-instructions' }, content: [{ type: 'text', text: '<system-reminder>instructions</system-reminder>' }] }], { turn: 5, step: 1 })
  assert.equal(contextText('s1'), '')

  for (const handler of ctx.listeners.get('session/disposed') ?? []) handler({ id: 's1' })
  assert.equal(contextText('s1'), '')
  assert.equal(service.getSnapshot('s1'), undefined)
  assert.equal(router.routeOf('s1'), undefined)
})
