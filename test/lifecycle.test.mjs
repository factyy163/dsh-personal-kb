import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { resolveConfig } from '../dist/config.js'
import { KbDistiller } from '../dist/kb-distill.js'
import { KbLifecycle } from '../dist/kb-lifecycle.js'
import { KbRouter } from '../dist/kb-router.js'
import { KbStore } from '../dist/kb-store.js'

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms))

function createLogger() {
  const logs = []
  const push = level => (...args) => {
    logs.push({
      level,
      message: args.map(arg => (arg instanceof Error ? arg.stack ?? arg.message : String(arg))).join(' '),
    })
  }
  return { info: push('info'), warn: push('warn'), error: push('error'), debug: push('debug'), logs }
}

async function waitFor(predicate, { label = 'condition', timeout = 3000, interval = 10 } = {}) {
  const deadline = Date.now() + timeout
  for (;;) {
    const value = predicate()
    if (value) return value
    if (Date.now() >= deadline) throw new Error(`timed out after ${timeout}ms waiting for ${label}`)
    await delay(interval)
  }
}

function readPendingRoutingIds(h) {
  try {
    const parsed = JSON.parse(readFileSync(h.pendingArchivesPath, 'utf8'))
    return Array.isArray(parsed.sessions) ? parsed.sessions : null
  } catch {
    return null
  }
}

function makeHeader(id, cwd) {
  return { version: 4, id, createdAt: 1_700_000_000_000, cwd, isSeeded: false }
}

function makeSnapshot(sessionId, cwd, events) {
  return {
    session: makeHeader(sessionId, cwd),
    inheritedEventCount: 0,
    events,
  }
}

function userEvent(seq, text, time = 1_700_000_000_000 + seq) {
  return {
    seq,
    type: 'user/message',
    time,
    data: {
      id: `lifecycle-user-${seq}`,
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: 'user' },
    },
  }
}

function assistantEvent(seq, text, time = 1_700_000_000_000 + seq) {
  return {
    seq,
    type: 'assistant/message',
    time,
    data: {
      turn: 1,
      step: 1,
      message: {
        id: `lifecycle-assistant-${seq}`,
        role: 'assistant',
        content: [{ type: 'text', text }],
        source: { kind: 'model', provider: 'test-provider', model: 'test-model' },
      },
      stream: [],
    },
  }
}

/**
 * Two messages that the rule extractor turns into two active candidates:
 * - user preference (must call unarchiveSession on failure)
 * - assistant warning (PATH must include node)
 */
function successEvents() {
  return [
    userEvent(0, '注意：归档沉淀失败时必须调用 unarchiveSession 恢复会话显示，否则会话会一直隐藏。'),
    assistantEvent(1, 'pnpm build 失败通常是因为 PATH 中没有包含 node 目录，需要先把 node 目录加入 PATH。'),
  ]
}

function createRegistry({ archived = [], headers = [], onUnarchive, unarchiveGate } = {}) {
  const archivedSet = new Set(archived)
  const unarchiveCalls = []
  const registry = {
    archivedSet,
    headers,
    unarchiveCalls,
    get archivedSessionIds() {
      return [...archivedSet]
    },
    list() {
      return [{ getSessionHeaders: () => registry.headers }]
    },
    async unarchiveSession(sessionId) {
      if (!archivedSet.has(sessionId)) return
      // The real registry dispatches `workspace/session-unarchiving` before
      // removing the id from the archive set; mirror that ordering here.
      if (onUnarchive !== undefined) await onUnarchive(sessionId)
      // Tests can hold this gate to model the durable setState() still being in
      // flight after the unarchiving event was dispatched.
      if (unarchiveGate !== undefined) await unarchiveGate
      archivedSet.delete(sessionId)
      unarchiveCalls.push(sessionId)
    },
    archive(sessionId) {
      archivedSet.add(sessionId)
    },
  }
  return registry
}

/**
 * Builds a real KbStore in a temp directory and a real KbDistiller in rule mode
 * (or any requested mode), plus the minimal fake Cordis context that
 * KbLifecycle consumes. No network and no running DSH profile is touched.
 */
function createLifecycleHarness(options = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'dsh-personal-kb-lifecycle-'))
  const paths = {
    root,
    vaultDir: path.join(root, 'vault-general'),
    workspaceDir: path.join(root, 'workspace-general'),
    otherDir: path.join(root, 'workspace-other'),
  }
  mkdirSync(paths.vaultDir, { recursive: true })
  mkdirSync(paths.workspaceDir, { recursive: true })
  mkdirSync(paths.otherDir, { recursive: true })

  const vaults = options.vaults !== undefined
    ? options.vaults(paths)
    : [{ id: 'general', path: paths.vaultDir, match: [paths.workspaceDir], default: true }]

  const config = resolveConfig({
    vaults,
    distill: { mode: 'rule', ...(options.distill ?? {}) },
  })

  const logger = createLogger()
  const stores = new Map()
  for (const vault of config.vaults) {
    stores.set(vault.id, new KbStore(vault.id, path.join(vault.path, 'kb.sqlite')))
  }
  const primaryVault = config.vaults[0]
  const store = primaryVault === undefined ? undefined : stores.get(primaryVault.id)
  const router = new KbRouter(config.vaults, options.routerOptions ?? {})
  const distiller = new KbDistiller({ config: config.distill, getLlm: () => undefined, logger })

  const handlers = new Map()
  async function emit(event, payload) {
    for (const listener of [...(handlers.get(event) ?? [])]) await listener(payload)
  }

  const readState = {
    // Tests can replace this to simulate readSession failures or slow reads.
    impl: options.readSession ?? (async (sessionId) => makeSnapshot(sessionId, paths.workspaceDir, successEvents())),
    calls: [],
  }
  const registry = createRegistry({
    archived: options.archived ?? [],
    headers: options.headers ?? [],
    onUnarchive: async (sessionId) => { await emit('workspace/session-unarchiving', { sessionId }) },
    unarchiveGate: options.unarchiveGate,
  })

  const ctx = {
    logger,
    workspaceRegistry: registry,
    sessionQuery: {
      readSession(sessionId) {
        readState.calls.push(sessionId)
        return Promise.resolve().then(() => readState.impl(sessionId))
      },
    },
    get(name) {
      // No live session handle and no LLM service in these tests.
      return name === 'sessions' ? { get: () => undefined } : undefined
    },
    on(event, listener) {
      if (!handlers.has(event)) handlers.set(event, [])
      handlers.get(event).push(listener)
    },
  }

  const pendingArchivesPath = path.join(root, 'pending-archives.json')
  const deps = { ctx, config, router, stores, distiller, logger, pendingArchivesPath }
  const lifecycle = new KbLifecycle(deps)
  lifecycle.register()

  return {
    root,
    pendingArchivesPath,
    paths,
    config,
    logger,
    logs: logger.logs,
    handlers,
    registry,
    router,
    stores,
    store,
    primaryVault,
    ctx,
    deps,
    readState,
    lifecycle,
    emit,
    waitFor: (predicate, label, timeout) => waitFor(predicate, { ...(label === undefined ? {} : { label }), ...(timeout === undefined ? {} : { timeout }) }),
    async close() {
      try {
        await lifecycle.dispose()
      } catch {
        // Best-effort cleanup for the test harness.
      }
      for (const candidate of stores.values()) {
        try {
          candidate.close()
        } catch {
          // Best-effort cleanup for the test harness.
        }
      }
      rmSync(root, { recursive: true, force: true })
    },
  }
}

test('workspace/session-archived distills in rule mode and keeps the session archived', async (t) => {
  const sessionId = 'lifecycle-success'
  const events = successEvents()
  const h = createLifecycleHarness()
  t.after(() => h.close())

  h.registry.archive(sessionId)
  h.registry.headers.push(makeHeader(sessionId, h.paths.workspaceDir))

  await h.emit('workspace/session-archived', { sessionId })

  const state = await h.waitFor(() => {
    const current = h.store.getSessionState(sessionId)
    return current !== undefined && current.state === 'archived' && current.finishedAt !== null ? current : undefined
  }, 'session to finish as archived')

  assert.equal(state.vaultId, 'general')
  assert.equal(state.error, null)
  assert.equal(state.lastSeq, events.at(-1).seq)
  assert.equal(state.itemCount, 2)
  assert.ok(Number.isInteger(state.runId) && state.runId > 0)
  assert.ok(typeof state.startedAt === 'number' && typeof state.finishedAt === 'number')
  assert.ok(state.finishedAt >= state.startedAt)

  // A successful distillation keeps the session hidden.
  assert.equal(h.registry.archivedSet.has(sessionId), true)
  assert.equal(h.registry.archivedSessionIds.includes(sessionId), true)
  assert.deepEqual(h.registry.unarchiveCalls, [])

  const entries = h.store.listEntries({ status: 'active' })
  assert.equal(entries.length, 2)
  assert.ok(entries.every(entry => entry.sourceSessionId === sessionId))
  assert.ok(entries.some(entry => entry.kind === 'preference'))
  assert.ok(entries.some(entry => entry.kind === 'warning'))
  assert.equal(h.store.listEntries({ status: 'pending' }).length, 0)

  const runs = h.store.listRecentDistillRuns(10)
  assert.equal(runs.length, 1)
  assert.equal(runs[0].sessionId, sessionId)
  assert.equal(runs[0].vaultId, 'general')
  assert.equal(runs[0].state, 'success')
  assert.equal(runs[0].mode, 'rule')
  assert.equal(runs[0].route, null)
  assert.equal(runs[0].error, null)
  assert.equal(runs[0].inserted, 2)
  assert.equal(runs[0].merged, 0)
  assert.equal(runs[0].promoted, 0)
  assert.equal(runs[0].pending, 0)
  assert.equal(runs[0].inserted + runs[0].merged + runs[0].promoted, state.itemCount)
  assert.equal(runs[0].finishedAt, state.finishedAt)
  assert.equal(h.store.getMeta().lastDistillAt, state.finishedAt)
  assert.ok(h.logs.some(log => log.level === 'info' && log.message.includes(`distilled ${sessionId} -> vault general [rule]`)))
  assert.deepEqual(h.readState.calls, [sessionId])
})

test('a readSession failure restores the session visibility and records distill_failed', async (t) => {
  const sessionId = 'lifecycle-read-failure'
  const h = createLifecycleHarness()
  t.after(() => h.close())

  h.registry.archive(sessionId)
  h.registry.headers.push(makeHeader(sessionId, h.paths.workspaceDir))
  h.readState.impl = async () => {
    throw new Error('simulated readSession failure')
  }

  await h.emit('workspace/session-archived', { sessionId })

  const state = await h.waitFor(() => {
    const current = h.store.getSessionState(sessionId)
    return current !== undefined
      && current.state === 'distill_failed'
      && h.registry.unarchiveCalls.includes(sessionId)
      ? current
      : undefined
  }, 'failed distillation to unarchive the session')

  assert.equal(state.vaultId, 'general')
  assert.match(state.error ?? '', /simulated readSession failure/)
  assert.equal(state.lastSeq, null)
  assert.equal(state.itemCount, null)
  assert.ok(Number.isInteger(state.runId) && state.runId > 0)
  assert.ok(typeof state.startedAt === 'number' && typeof state.finishedAt === 'number')
  assert.ok(state.finishedAt >= state.startedAt)

  // Compensation: the session is visible again and was unarchived exactly once.
  assert.equal(h.registry.archivedSet.has(sessionId), false)
  assert.deepEqual(h.registry.unarchiveCalls, [sessionId])

  const runs = h.store.listRecentDistillRuns(10)
  assert.equal(runs.length, 1)
  assert.equal(runs[0].state, 'failed')
  assert.match(runs[0].error ?? '', /simulated readSession failure/)
  assert.equal(runs[0].mode, null)
  assert.equal(runs[0].route, null)
  assert.equal(runs[0].finishedAt, state.finishedAt)

  assert.equal(h.store.listEntries({ status: 'all' }).length, 0)
  assert.equal(h.store.getMeta().lastDistillAt, null)
  assert.ok(h.logs.some(log => log.level === 'warn' && log.message.includes(`distillation failed for archived session ${sessionId}`)))
  assert.ok(h.logs.some(log => log.level === 'info' && log.message.includes(`restored ${sessionId}`)))
})

test('llm mode without a route fails the distillation and compensates by unarchiving', async (t) => {
  const sessionId = 'lifecycle-llm-no-route'
  const h = createLifecycleHarness({ distill: { mode: 'llm' } })
  t.after(() => h.close())

  h.registry.archive(sessionId)
  h.registry.headers.push(makeHeader(sessionId, h.paths.workspaceDir))
  h.readState.impl = async id => makeSnapshot(id, h.paths.workspaceDir, successEvents())

  await h.emit('workspace/session-archived', { sessionId })

  const state = await h.waitFor(() => {
    const current = h.store.getSessionState(sessionId)
    return current !== undefined
      && current.state === 'distill_failed'
      && h.registry.unarchiveCalls.includes(sessionId)
      ? current
      : undefined
  }, 'llm-mode failure to unarchive the session')

  assert.match(state.error ?? '', /no LLM route is available for distillation/)
  assert.equal(state.vaultId, 'general')
  assert.equal(h.registry.archivedSet.has(sessionId), false)
  assert.deepEqual(h.registry.unarchiveCalls, [sessionId])
  assert.equal(h.store.listEntries({ status: 'all' }).length, 0)
  assert.equal(h.store.listRecentDistillRuns(10)[0]?.state, 'failed')
  assert.match(h.store.listRecentDistillRuns(10)[0]?.error ?? '', /no LLM route is available for distillation/)
})

test('resumePending completes a queued marker whose session is still archived', async (t) => {
  const sessionId = 'lifecycle-resume-pending'
  const events = successEvents()
  const h = createLifecycleHarness()
  t.after(() => h.close())

  h.registry.archive(sessionId)
  h.registry.headers.push(makeHeader(sessionId, h.paths.workspaceDir))
  h.store.setSessionState(sessionId, 'queued', {
    error: null,
    runId: null,
    itemCount: null,
    startedAt: null,
    finishedAt: null,
  })
  assert.equal(h.store.getSessionState(sessionId)?.state, 'queued')

  await h.lifecycle.resumePending()

  const state = await h.waitFor(() => {
    const current = h.store.getSessionState(sessionId)
    return current !== undefined && current.state === 'archived' && current.finishedAt !== null ? current : undefined
  }, 'resumePending to finish the queued session')

  assert.equal(state.error, null)
  assert.equal(state.lastSeq, events.at(-1).seq)
  assert.equal(state.itemCount, 2)
  assert.ok(Number.isInteger(state.runId) && state.runId > 0)
  assert.equal(h.registry.archivedSet.has(sessionId), true)
  assert.deepEqual(h.registry.unarchiveCalls, [])

  const entries = h.store.listEntries({ status: 'active' })
  assert.equal(entries.length, 2)
  assert.ok(entries.every(entry => entry.sourceSessionId === sessionId))
  assert.equal(h.store.listRecentDistillRuns(10)[0]?.state, 'success')
  assert.deepEqual(h.readState.calls, [sessionId])
})

test('resumePending closes queued markers whose session is no longer archived', async (t) => {
  const sessionId = 'lifecycle-stale-marker'
  const h = createLifecycleHarness()
  t.after(() => h.close())

  h.store.setSessionState(sessionId, 'queued', {
    error: null,
    runId: null,
    itemCount: null,
    startedAt: null,
    finishedAt: null,
  })
  assert.equal(h.registry.archivedSet.has(sessionId), false)

  await h.lifecycle.resumePending()

  const state = h.store.getSessionState(sessionId)
  assert.equal(state?.state, 'unarchived')
  assert.equal(state?.error, null)
  assert.equal(state?.runId, null)
  assert.equal(typeof state?.finishedAt, 'number')
  assert.deepEqual(h.readState.calls, [])
  assert.equal(h.store.listEntries({ status: 'all' }).length, 0)
  assert.equal(h.store.listRecentDistillRuns(10).length, 0)
})

test('workspace/session-unarchiving turns a queued marker into unarchived', async (t) => {
  const sessionId = 'lifecycle-unarchiving'
  const h = createLifecycleHarness()
  t.after(() => h.close())

  h.store.setSessionState(sessionId, 'queued', {
    error: null,
    runId: null,
    itemCount: null,
    startedAt: null,
    finishedAt: null,
  })

  await h.emit('workspace/session-unarchiving', { sessionId })

  const state = h.store.getSessionState(sessionId)
  assert.equal(state?.state, 'unarchived')
  assert.equal(state?.error, null)
  assert.equal(typeof state?.finishedAt, 'number')
  assert.deepEqual(h.readState.calls, [])
})

test('unarchiving while a distillation is running finishes as unarchived and keeps the entries', async (t) => {
  const sessionId = 'lifecycle-unarchive-running'
  const h = createLifecycleHarness()
  t.after(() => h.close())

  h.registry.archive(sessionId)
  h.registry.headers.push(makeHeader(sessionId, h.paths.workspaceDir))

  let releaseRead
  const blocked = new Promise((resolve) => {
    releaseRead = resolve
  })
  h.readState.impl = async id => (id === sessionId ? blocked : makeSnapshot(id, h.paths.workspaceDir, successEvents()))

  await h.emit('workspace/session-archived', { sessionId })
  await waitFor(() => h.store.getSessionState(sessionId)?.state === 'distilling', { label: 'distillation to start' })

  // The user brings the session back while it is still distilling.
  await h.registry.unarchiveSession(sessionId)
  assert.equal(h.store.getSessionState(sessionId)?.state, 'distilling')
  assert.equal(h.registry.archivedSet.has(sessionId), false)
  assert.deepEqual(h.registry.unarchiveCalls, [sessionId])

  releaseRead(makeSnapshot(sessionId, h.paths.workspaceDir, successEvents()))
  const state = await waitFor(() => {
    const current = h.store.getSessionState(sessionId)
    return current !== undefined && current.state === 'unarchived' && current.finishedAt !== null ? current : undefined
  }, { label: 'running distillation to finish as unarchived' })

  assert.equal(state.error, null)
  assert.equal(state.itemCount, 2)
  assert.equal(state.lastSeq, 1)
  assert.equal(h.store.listEntries({ status: 'active' }).length, 2)
  assert.equal(h.store.listRecentDistillRuns(10)[0]?.state, 'success')
  // The user's unarchive was already honoured; no second unarchive call is made.
  assert.deepEqual(h.registry.unarchiveCalls, [sessionId])
  await delay(40)
  // Unarchiving without archiving again must not schedule a rerun.
  assert.deepEqual(h.readState.calls, [sessionId])
  assert.equal(h.store.listRecentDistillRuns(10).length, 1)
  assert.equal(h.registry.archivedSet.has(sessionId), false)
})

test('re-archiving while a distillation is running reruns it with the new snapshot', async (t) => {
  const sessionId = 'lifecycle-rerun-after-rearchive'
  const oldEvents = successEvents()
  const newEvents = [
    ...oldEvents,
    userEvent(2, '注意：二次归档必须使用新快照，新增的 rerun 标记条目必须在知识库中可见。'),
  ]
  const h = createLifecycleHarness()
  t.after(() => h.close())

  h.registry.archive(sessionId)
  h.registry.headers.push(makeHeader(sessionId, h.paths.workspaceDir))

  let releaseRead
  const blocked = new Promise((resolve) => {
    releaseRead = resolve
  })
  let readCount = 0
  h.readState.impl = async (id) => {
    readCount += 1
    if (readCount === 1) return blocked
    return makeSnapshot(id, h.paths.workspaceDir, newEvents)
  }

  await h.emit('workspace/session-archived', { sessionId })
  await waitFor(
    () => h.store.getSessionState(sessionId)?.state === 'distilling' && h.readState.calls.length === 1,
    { label: 'the first distillation to block inside readSession' },
  )

  // The user restores the session and immediately archives it again while the
  // first run is still waiting on readSession.
  await h.registry.unarchiveSession(sessionId)
  assert.equal(h.store.getSessionState(sessionId)?.state, 'distilling')
  assert.equal(h.registry.archivedSet.has(sessionId), false)
  h.registry.archive(sessionId)
  await h.emit('workspace/session-archived', { sessionId })
  assert.equal(h.store.getSessionState(sessionId)?.state, 'distilling')
  assert.equal(h.readState.calls.length, 1, 'the still-running task is not started a second time yet')

  releaseRead(makeSnapshot(sessionId, h.paths.workspaceDir, oldEvents))
  const state = await waitFor(() => {
    const current = h.store.getSessionState(sessionId)
    return current !== undefined && current.state === 'archived' && current.lastSeq === 2 && current.finishedAt !== null
      ? current
      : undefined
  }, { label: 'the rerun to finish from the new snapshot' })
  await delay(40)

  assert.equal(state.error, null)
  assert.equal(state.lastSeq, 2, 'the final lastSeq must come from the new snapshot')
  assert.equal(state.itemCount, 3)
  assert.ok(Number.isInteger(state.runId) && state.runId > 0)
  assert.equal(h.registry.archivedSet.has(sessionId), true)
  assert.deepEqual(h.registry.unarchiveCalls, [sessionId])
  assert.equal(h.readState.calls.length, 2, 'the rerun reads the session a second time')
  assert.deepEqual(h.readState.calls, [sessionId, sessionId])

  const runs = h.store.listRecentDistillRuns(10)
  assert.equal(runs.length, 2)
  assert.ok(runs.every(run => run.state === 'success'))
  // First run: the 2 old candidates. Rerun: 2 old entries merged + 1 new entry.
  assert.equal(runs.filter(run => run.inserted === 2 && run.merged === 0).length, 1)
  assert.equal(runs.filter(run => run.inserted === 1 && run.merged === 2).length, 1)

  const entries = h.store.listEntries({ status: 'all' })
  assert.equal(entries.length, 3)
  assert.ok(entries.some(entry => entry.content.includes('二次归档必须使用新快照')))
  assert.ok(entries.some(entry => entry.content.includes('rerun')))
  const newEntry = entries.find(entry => entry.title.includes('二次归档'))
  assert.ok(newEntry)
  assert.equal(newEntry.evidenceCount, 1)
  assert.equal(newEntry.sourceSessionId, sessionId)
})

test('unarchiving a queued session before the archive write settles prevents the queued task from running', async (t) => {
  const runningId = 'lifecycle-race-running'
  const queuedId = 'lifecycle-race-queued'
  let releaseUnarchive
  const unarchiveGate = new Promise((resolve) => {
    releaseUnarchive = resolve
  })
  const h = createLifecycleHarness({ distill: { concurrency: 1 }, unarchiveGate })
  t.after(() => h.close())

  for (const id of [runningId, queuedId]) {
    h.registry.archive(id)
    h.registry.headers.push(makeHeader(id, h.paths.workspaceDir))
  }

  let releaseRead
  const blocked = new Promise((resolve) => {
    releaseRead = resolve
  })
  h.readState.impl = async id => (id === runningId ? blocked : makeSnapshot(id, h.paths.workspaceDir, successEvents()))

  await h.emit('workspace/session-archived', { sessionId: runningId })
  await h.emit('workspace/session-archived', { sessionId: queuedId })

  await waitFor(
    () => h.store.getSessionState(runningId)?.state === 'distilling' && h.readState.calls.includes(runningId),
    { label: 'the running task to block inside readSession' },
  )
  assert.equal(h.store.getSessionState(queuedId)?.state, 'queued')
  assert.equal(h.readState.calls.includes(queuedId), false)

  // Real workspaceRegistry.unarchiveSession() dispatches session-unarchiving and
  // only then awaits the durable setState() that removes the id from
  // archivedSessionIds. The gate keeps that write in flight.
  const unarchivePromise = h.registry.unarchiveSession(queuedId)
  await waitFor(() => h.store.getSessionState(queuedId)?.state === 'unarchived', {
    label: 'the unarchiving event to close the queued marker',
  })
  assert.equal(h.registry.archivedSet.has(queuedId), true, 'the archive write is still in flight')

  // Finish the running task inside the window. The pump must skip the queued
  // session instead of starting it against the still-stale archivedSessionIds.
  releaseRead(makeSnapshot(runningId, h.paths.workspaceDir, successEvents()))
  const runningState = await waitFor(() => {
    const current = h.store.getSessionState(runningId)
    return current !== undefined && current.state === 'archived' && current.finishedAt !== null ? current : undefined
  }, { label: 'the running distillation to finish while the unarchive write is still pending' })
  assert.equal(runningState.itemCount, 2)
  assert.equal(h.registry.archivedSet.has(queuedId), true, 'the unarchive write must still be pending at this point')
  assert.equal(h.readState.calls.includes(queuedId), false, 'the queued task must not start during the unarchive window')

  releaseUnarchive()
  await unarchivePromise
  await delay(60)

  const queuedState = h.store.getSessionState(queuedId)
  assert.equal(queuedState?.state, 'unarchived')
  assert.equal(queuedState?.error, null)
  assert.equal(typeof queuedState?.finishedAt, 'number')
  assert.equal(queuedState?.runId, null)
  assert.equal(h.registry.archivedSet.has(queuedId), false)
  assert.equal(h.readState.calls.includes(queuedId), false)
  assert.equal(h.store.listEntries({ status: 'all' }).filter(entry => entry.sourceSessionId === queuedId).length, 0)
  assert.equal(h.store.listEntries({ status: 'all' }).filter(entry => entry.sourceSessionId === runningId).length, 2)
  assert.equal(h.store.listRecentDistillRuns(10).filter(run => run.sessionId === queuedId).length, 0)
  assert.deepEqual(h.readState.calls, [runningId])
  assert.deepEqual(h.registry.unarchiveCalls, [queuedId])

  // The cancellation flag must not stick to the session: re-archiving it later
  // starts a fresh distillation normally.
  h.registry.archive(queuedId)
  await h.emit('workspace/session-archived', { sessionId: queuedId })
  const reArchived = await waitFor(() => {
    const current = h.store.getSessionState(queuedId)
    return current !== undefined && current.state === 'archived' && current.finishedAt !== null ? current : undefined
  }, { label: 're-archived session to distil after the cancelled queue item' })
  assert.equal(reArchived.error, null)
  assert.equal(reArchived.itemCount, 2)
  assert.equal(reArchived.lastSeq, 1)
  assert.equal(h.readState.calls.filter(id => id === queuedId).length, 1)
  assert.equal(h.store.listRecentDistillRuns(10).filter(run => run.sessionId === queuedId && run.state === 'success').length, 1)
  assert.equal(h.registry.archivedSet.has(queuedId), true)
})

test('re-archiving a still-queued session keeps its pending task and distils it exactly once', async (t) => {
  const runningId = 'lifecycle-queued-rerun-running'
  const queuedId = 'lifecycle-queued-rerun-queued'
  const queuedEvents = [userEvent(0, '注意：队列中的会话重新归档后只应沉淀一次，evidence 不应翻倍。')]
  const h = createLifecycleHarness({ distill: { concurrency: 1 } })
  t.after(() => h.close())

  for (const id of [runningId, queuedId]) {
    h.registry.archive(id)
    h.registry.headers.push(makeHeader(id, h.paths.workspaceDir))
  }

  let releaseRead
  const blocked = new Promise((resolve) => {
    releaseRead = resolve
  })
  h.readState.impl = async (id) => {
    if (id === runningId) return blocked
    return makeSnapshot(id, h.paths.workspaceDir, queuedEvents)
  }

  await h.emit('workspace/session-archived', { sessionId: runningId })
  await h.emit('workspace/session-archived', { sessionId: queuedId })
  await waitFor(
    () => h.store.getSessionState(runningId)?.state === 'distilling' && h.readState.calls.includes(runningId),
    { label: 'the running task to block inside readSession' },
  )
  assert.equal(h.store.getSessionState(queuedId)?.state, 'queued')
  assert.equal(h.readState.calls.includes(queuedId), false)

  // The second session is still waiting in the pending queue when it is
  // unarchived and immediately archived again.
  await h.registry.unarchiveSession(queuedId)
  assert.equal(h.store.getSessionState(queuedId)?.state, 'unarchived')
  h.registry.archive(queuedId)
  await h.emit('workspace/session-archived', { sessionId: queuedId })

  // The existing pending task is kept and its durable marker is restored to
  // queued; no extra rerun is requested.
  assert.equal(h.store.getSessionState(queuedId)?.state, 'queued')
  assert.equal(h.readState.calls.includes(queuedId), false)
  assert.deepEqual(h.registry.unarchiveCalls, [queuedId])

  releaseRead(makeSnapshot(runningId, h.paths.workspaceDir, successEvents()))
  const state = await waitFor(() => {
    const current = h.store.getSessionState(queuedId)
    return current !== undefined && current.state === 'archived' && current.finishedAt !== null ? current : undefined
  }, { label: 'the surviving pending task to finish once' })
  await delay(80)

  assert.equal(state.error, null)
  assert.equal(state.lastSeq, 0)
  assert.equal(state.itemCount, 1)
  assert.ok(Number.isInteger(state.runId) && state.runId > 0)
  assert.equal(h.registry.archivedSet.has(queuedId), true)
  assert.deepEqual(h.registry.unarchiveCalls, [queuedId])

  // Exactly one readSession call and one run for the re-archived queued session.
  assert.deepEqual(h.readState.calls.filter(id => id === queuedId), [queuedId])
  const queuedRuns = h.store.listRecentDistillRuns(20).filter(run => run.sessionId === queuedId)
  assert.equal(queuedRuns.length, 1)
  assert.equal(queuedRuns[0].state, 'success')
  assert.equal(queuedRuns[0].inserted, 1)
  assert.equal(queuedRuns[0].merged, 0)

  const queuedEntries = h.store.listEntries({ status: 'all' }).filter(entry => entry.sourceSessionId === queuedId)
  assert.equal(queuedEntries.length, 1)
  assert.ok(queuedEntries[0].content.includes('队列中的会话重新归档后只应沉淀一次'))
  assert.equal(queuedEntries[0].evidenceCount, 1, 'the re-archive must not distil the same snapshot twice')
})

test('re-archiving a queued session that is unloaded before it starts is resumed from its queued marker', async (t) => {
  const runningId = 'lifecycle-queued-unload-running'
  const queuedId = 'lifecycle-queued-unload-queued'
  const queuedEvents = [userEvent(0, '注意：队列中的会话重新归档后即使插件卸载，也必须在重载后完成沉淀。')]
  let second
  const h = createLifecycleHarness({ distill: { concurrency: 1 } })
  t.after(async () => {
    if (second !== undefined) await second.dispose()
    await h.close()
  })

  for (const id of [runningId, queuedId]) {
    h.registry.archive(id)
    h.registry.headers.push(makeHeader(id, h.paths.workspaceDir))
  }

  let releaseRead
  const blocked = new Promise((resolve) => {
    releaseRead = resolve
  })
  let firstReadOfRunning = true
  h.readState.impl = async (id) => {
    if (id === runningId && firstReadOfRunning) {
      firstReadOfRunning = false
      return blocked
    }
    return makeSnapshot(id, h.paths.workspaceDir, id === queuedId ? queuedEvents : successEvents())
  }

  await h.emit('workspace/session-archived', { sessionId: runningId })
  await h.emit('workspace/session-archived', { sessionId: queuedId })
  await waitFor(
    () => h.store.getSessionState(runningId)?.state === 'distilling' && h.readState.calls.includes(runningId),
    { label: 'the running task to block inside readSession' },
  )

  await h.registry.unarchiveSession(queuedId)
  h.registry.archive(queuedId)
  await h.emit('workspace/session-archived', { sessionId: queuedId })
  assert.equal(h.store.getSessionState(queuedId)?.state, 'queued', 're-archiving restores the queued marker')

  let disposed = false
  const disposal = h.lifecycle.dispose().then(() => {
    disposed = true
  })
  await delay(30)
  assert.equal(disposed, false)
  releaseRead(makeSnapshot(runningId, h.paths.workspaceDir, successEvents()))
  await waitFor(() => disposed, { label: 'lifecycle.dispose() to resolve' })
  await disposal

  // The pending task itself was dropped at unload, but its queued marker is
  // durable; the next load must pick the session up instead of losing the re-archive.
  assert.equal(h.store.getSessionState(queuedId)?.state, 'queued')
  assert.equal(h.registry.archivedSet.has(queuedId), true)
  assert.equal(h.readState.calls.filter(id => id === queuedId).length, 0)
  assert.equal(h.store.listRecentDistillRuns(20).filter(run => run.sessionId === queuedId).length, 0)

  second = new KbLifecycle(h.deps)
  await second.resumePending()
  const state = await waitFor(() => {
    const current = h.store.getSessionState(queuedId)
    return current !== undefined && current.state === 'archived' && current.finishedAt !== null ? current : undefined
  }, { label: 'the reloaded lifecycle to finish the queued session' })

  assert.equal(state.error, null)
  assert.equal(state.lastSeq, 0)
  assert.equal(state.itemCount, 1)
  assert.equal(h.registry.archivedSet.has(queuedId), true)
  assert.deepEqual(h.registry.unarchiveCalls, [queuedId])
  assert.deepEqual(h.readState.calls.filter(id => id === queuedId), [queuedId])
  const queuedRuns = h.store.listRecentDistillRuns(20).filter(run => run.sessionId === queuedId)
  assert.equal(queuedRuns.length, 1)
  assert.equal(queuedRuns[0].state, 'success')
  const queuedEntries = h.store.listEntries({ status: 'all' }).filter(entry => entry.sourceSessionId === queuedId)
  assert.equal(queuedEntries.length, 1)
  assert.equal(queuedEntries[0].evidenceCount, 1)
  assert.ok(queuedEntries[0].content.includes('即使插件卸载'))

  // The unload-aborted running session is resumed from its own queued marker too.
  await waitFor(() => {
    const current = h.store.getSessionState(runningId)
    return current !== undefined && current.state === 'archived' && current.finishedAt !== null
  }, { label: 'the unload-aborted running session to be resumed too' })
  assert.equal(h.store.listEntries({ status: 'active' }).filter(entry => entry.sourceSessionId === runningId).length, 2)
})

test('an archived session without a matching vault stays archived and untouched', async (t) => {
  const boundSession = 'lifecycle-unbound'
  const straySession = 'lifecycle-not-archived'
  const h = createLifecycleHarness({
    vaults: paths => [{ id: 'other', path: paths.vaultDir, match: [paths.otherDir], default: false }],
  })
  t.after(() => h.close())

  h.registry.archive(boundSession)
  h.registry.headers.push(makeHeader(boundSession, h.paths.workspaceDir))
  h.registry.headers.push(makeHeader(straySession, h.paths.workspaceDir))
  h.readState.impl = async id => makeSnapshot(id, h.paths.workspaceDir, successEvents())

  await h.emit('workspace/session-archived', { sessionId: boundSession })
  await h.emit('workspace/session-archived', { sessionId: straySession })
  await delay(80)

  // The background job reads the snapshot to learn cwd, but no vault matches it
  // and this vault is not the default: leave the session alone.
  assert.equal(h.registry.archivedSet.has(boundSession), true)
  assert.equal(h.registry.archivedSessionIds.includes(boundSession), true)
  assert.deepEqual(h.registry.unarchiveCalls, [])
  assert.equal(h.store.getSessionState(boundSession), undefined)
  assert.equal(h.store.getSessionState(straySession), undefined)
  assert.equal(h.store.listEntries({ status: 'all' }).length, 0)
  assert.equal(h.store.listRecentDistillRuns(10).length, 0)
  // Only the archived session is read; the stray event never admits a job.
  assert.deepEqual(h.readState.calls, [boundSession])
  assert.ok(h.logs.some(log => log.level === 'debug' && log.message.includes('no vault binding')))
})

test('a cold session (no live handle, no workspace headers) resolves the default vault from its snapshot cwd', async (t) => {
  const sessionId = 'lifecycle-cold-default'
  const events = successEvents()
  const h = createLifecycleHarness({
    // No prefix match: only the default vault can claim this cold session.
    vaults: paths => [{ id: 'general', path: paths.vaultDir, match: [], default: true }],
  })
  t.after(() => h.close())

  assert.deepEqual(h.registry.headers, [], 'no workspace headers are available')
  h.registry.archive(sessionId)
  h.readState.impl = async id => makeSnapshot(id, h.paths.workspaceDir, events)

  await h.emit('workspace/session-archived', { sessionId })

  const state = await h.waitFor(() => {
    const current = h.store.getSessionState(sessionId)
    return current !== undefined && current.state === 'archived' && current.finishedAt !== null ? current : undefined
  }, 'cold session to finish archived')

  assert.equal(state.vaultId, 'general')
  assert.equal(state.error, null)
  assert.equal(state.lastSeq, events.at(-1).seq)
  assert.equal(state.itemCount, 2)
  assert.ok(Number.isInteger(state.runId) && state.runId > 0)
  assert.equal(h.registry.archivedSet.has(sessionId), true)
  assert.deepEqual(h.registry.unarchiveCalls, [])
  // The snapshot read for lazy routing is reused for distillation.
  assert.deepEqual(h.readState.calls, [sessionId])
  assert.equal(h.store.listEntries({ status: 'active' }).length, 2)
  assert.equal(h.store.listRecentDistillRuns(10)[0]?.state, 'success')
  assert.equal(h.store.listRecentDistillRuns(10)[0]?.mode, 'rule')
  assert.deepEqual(readPendingRoutingIds(h), [], 'a resolved cold session clears pending-archives.json')
})

test('cold-session pending routing survives dispose and a fresh lifecycle resumes it', async (t) => {
  const sessionId = 'lifecycle-cold-pending-routing'
  const events = successEvents()
  const h = createLifecycleHarness({
    // No prefix match: routing waits for snapshot.session.cwd (default vault).
    vaults: paths => [{ id: 'general', path: paths.vaultDir, match: [], default: true }],
  })
  let second
  t.after(async () => {
    if (second !== undefined) await second.dispose()
    await h.close()
  })

  assert.deepEqual(h.registry.headers, [])
  h.registry.archive(sessionId)

  let releaseRead
  const blocked = new Promise((resolve) => {
    releaseRead = resolve
  })
  let firstRead = true
  h.readState.impl = async (id) => {
    if (firstRead) {
      firstRead = false
      return blocked
    }
    return makeSnapshot(id, h.paths.workspaceDir, events)
  }

  await h.emit('workspace/session-archived', { sessionId })
  await waitFor(() => h.readState.calls.length === 1, { label: 'the cold-session prefetch to start' })

  // Before dispose: the id is only in pending-archives.json, never a store queued marker.
  assert.deepEqual(readPendingRoutingIds(h), [sessionId])
  assert.equal(h.store.getSessionState(sessionId), undefined)
  assert.deepEqual(h.store.listPendingSessionStates(), [])

  let disposed = false
  const disposal = h.lifecycle.dispose().then(() => {
    disposed = true
  })
  await delay(40)
  assert.equal(disposed, false, 'dispose waits for the blocked cold-session read')

  releaseRead(makeSnapshot(sessionId, h.paths.workspaceDir, events))
  await waitFor(() => disposed, { label: 'lifecycle.dispose() to resolve' })
  await disposal

  // Unloading must preserve the deferred-routing marker for the next load.
  assert.deepEqual(readPendingRoutingIds(h), [sessionId])
  assert.equal(h.store.getSessionState(sessionId), undefined)
  assert.equal(h.registry.archivedSet.has(sessionId), true)
  assert.deepEqual(h.registry.unarchiveCalls, [])

  // A fresh lifecycle loads the file, routes from snapshot.session.cwd, distills, and clears it.
  second = new KbLifecycle(h.deps)
  await second.resumePending()
  const state = await waitFor(() => {
    const current = h.store.getSessionState(sessionId)
    return current !== undefined && current.state === 'archived' && current.finishedAt !== null ? current : undefined
  }, { label: 'the fresh lifecycle to finish the pending cold session' })

  assert.equal(state.vaultId, 'general')
  assert.equal(state.error, null)
  assert.equal(state.lastSeq, events.at(-1).seq)
  assert.equal(state.itemCount, 2)
  assert.ok(Number.isInteger(state.runId) && state.runId > 0)
  assert.equal(h.registry.archivedSet.has(sessionId), true)
  assert.deepEqual(h.registry.unarchiveCalls, [])
  assert.deepEqual(h.readState.calls, [sessionId, sessionId])
  assert.equal(h.store.listEntries({ status: 'active' }).length, 2)
  assert.equal(h.store.listRecentDistillRuns(10)[0]?.state, 'success')
  assert.deepEqual(readPendingRoutingIds(h), [])
})

test('a cold-session readSession failure unarchives the session without state or entries', async (t) => {
  const sessionId = 'lifecycle-cold-read-failure'
  const h = createLifecycleHarness({
    vaults: paths => [{ id: 'general', path: paths.vaultDir, match: [], default: true }],
  })
  t.after(() => h.close())

  h.registry.archive(sessionId)
  h.readState.impl = async () => {
    throw new Error('simulated cold readSession failure')
  }
  assert.deepEqual(h.registry.headers, [], 'no live handle and no workspace headers are available')

  await h.emit('workspace/session-archived', { sessionId })

  await waitFor(
    () => h.registry.unarchiveCalls.includes(sessionId)
      && h.logs.some(log => log.level === 'info' && log.message.includes(`restored ${sessionId} after cold-session read failure`)),
    { label: 'the cold-session read failure to be compensated by unarchiving' },
  )
  await delay(30)

  // Compensation happened; without a resolved vault there is no store to carry
  // a distill_failed marker or entries, and the session stays visible.
  assert.equal(h.registry.archivedSet.has(sessionId), false)
  assert.deepEqual(h.registry.unarchiveCalls, [sessionId])
  assert.deepEqual(h.readState.calls, [sessionId])
  assert.equal(h.store.getSessionState(sessionId), undefined)
  assert.equal(h.store.listEntries({ status: 'all' }).length, 0)
  assert.equal(h.store.listRecentDistillRuns(10).length, 0)
  assert.ok(h.logs.some(log => log.level === 'warn' && log.message.includes(`distillation failed before vault resolution for ${sessionId}`)))
  assert.equal(h.logs.filter(log => log.level === 'error').length, 0)
  assert.deepEqual(readPendingRoutingIds(h), [], 'a compensated cold failure clears pending-archives.json')
})

test('a cold-session read failure whose unarchive also throws is logged and contained', async (t) => {
  const sessionId = 'lifecycle-cold-read-failure-restore-fails'
  const h = createLifecycleHarness({
    vaults: paths => [{ id: 'general', path: paths.vaultDir, match: [], default: true }],
  })
  t.after(() => h.close())

  h.registry.archive(sessionId)
  h.readState.impl = async () => {
    throw new Error('simulated cold readSession failure')
  }
  const attempts = []
  h.registry.unarchiveSession = async (id) => {
    attempts.push(id)
    throw new Error('simulated unarchive failure')
  }

  await h.emit('workspace/session-archived', { sessionId })

  await waitFor(
    () => h.logs.some(log => log.level === 'error' && log.message.includes(`failed to unarchive ${sessionId} after cold-session read failure`)),
    { label: 'the failed compensation to be logged' },
  )
  await delay(30)

  // The failed restore leaves the session archived, but the error was contained
  // (no unhandled rejection) and no bookkeeping was invented without a vault.
  assert.equal(h.registry.archivedSet.has(sessionId), true)
  assert.deepEqual(attempts, [sessionId])
  assert.deepEqual(h.registry.unarchiveCalls, [])
  assert.equal(h.store.getSessionState(sessionId), undefined)
  assert.equal(h.store.listEntries({ status: 'all' }).length, 0)
  assert.ok(h.logs.some(log => log.level === 'warn' && log.message.includes('distillation failed before vault resolution')))
  // The restore failed, so the deferred routing marker is kept for resumePending() to retry.
  assert.deepEqual(readPendingRoutingIds(h), [sessionId])
})

test('unarchiving a successfully distilled session moves its state to unarchived and allows a later re-archive', async (t) => {
  const sessionId = 'lifecycle-unarchive-completed'
  const h = createLifecycleHarness()
  t.after(() => h.close())

  h.registry.archive(sessionId)
  h.registry.headers.push(makeHeader(sessionId, h.paths.workspaceDir))
  await h.emit('workspace/session-archived', { sessionId })
  const archivedState = await h.waitFor(() => {
    const current = h.store.getSessionState(sessionId)
    return current !== undefined && current.state === 'archived' && current.finishedAt !== null ? current : undefined
  }, 'the session to finish as archived')
  assert.equal(archivedState.itemCount, 2)

  // No job is in flight any more: the unarchiving event closes the completed state itself.
  await h.registry.unarchiveSession(sessionId)
  const state = h.store.getSessionState(sessionId)
  assert.equal(state?.state, 'unarchived')
  assert.equal(state?.error, null)
  assert.equal(typeof state?.finishedAt, 'number')
  assert.equal(state?.runId, archivedState.runId)
  assert.equal(state?.itemCount, archivedState.itemCount)
  assert.equal(h.registry.archivedSet.has(sessionId), false)
  assert.deepEqual(h.registry.unarchiveCalls, [sessionId])
  assert.equal(h.store.listEntries({ status: 'active' }).length, 2)
  assert.equal(h.store.listRecentDistillRuns(10).length, 1)
  assert.equal(h.logs.filter(log => log.level === 'error').length, 0)

  // Re-archiving the completed session must run a fresh distillation, i.e. no
  // stale cancellation flag or claimed state may suppress it.
  h.registry.archive(sessionId)
  await h.emit('workspace/session-archived', { sessionId })
  const reArchived = await h.waitFor(() => {
    const current = h.store.getSessionState(sessionId)
    return current !== undefined && current.state === 'archived' && current.finishedAt !== null ? current : undefined
  }, 'the re-archived session to distil again')
  assert.equal(reArchived.error, null)
  assert.equal(reArchived.itemCount, 2)
  assert.equal(h.store.listRecentDistillRuns(10).filter(run => run.state === 'success').length, 2)
  assert.equal(h.registry.archivedSet.has(sessionId), true)
  assert.deepEqual(h.registry.unarchiveCalls, [sessionId])
})

test('with no vaults configured, an archived session is ignored without reading its log', async (t) => {
  const sessionId = 'lifecycle-no-vaults'
  const h = createLifecycleHarness({ vaults: () => [] })
  t.after(() => h.close())

  h.registry.archive(sessionId)
  h.registry.headers.push(makeHeader(sessionId, h.paths.workspaceDir))
  h.readState.impl = async () => {
    throw new Error('readSession must not be called without any configured vault')
  }

  await h.emit('workspace/session-archived', { sessionId })
  await delay(60)

  assert.equal(h.store, undefined)
  assert.equal(h.registry.archivedSet.has(sessionId), true)
  assert.deepEqual(h.registry.unarchiveCalls, [])
  assert.deepEqual(h.readState.calls, [])
  assert.ok(h.logs.some(log => log.level === 'debug' && log.message.includes('no vault binding')))
})

test('dispose waits for the running task, aborts it back to queued, drops pending work, and a fresh lifecycle resumes it', async (t) => {
  const runningId = 'lifecycle-dispose-running'
  const pendingId = 'lifecycle-dispose-pending'
  const laterId = 'lifecycle-dispose-after-unload'
  let second
  const h = createLifecycleHarness({ distill: { concurrency: 1 } })
  t.after(async () => {
    if (second !== undefined) await second.dispose()
    await h.close()
  })

  for (const id of [runningId, pendingId]) {
    h.registry.archive(id)
    h.registry.headers.push(makeHeader(id, h.paths.workspaceDir))
  }

  let releaseRead
  const blocked = new Promise((resolve) => {
    releaseRead = resolve
  })
  h.readState.impl = async (sessionId) => {
    if (sessionId === runningId) return blocked
    return makeSnapshot(sessionId, h.paths.workspaceDir, successEvents())
  }

  await h.emit('workspace/session-archived', { sessionId: runningId })
  await h.emit('workspace/session-archived', { sessionId: pendingId })

  await waitFor(() => {
    const current = h.store.getSessionState(runningId)
    return current?.state === 'distilling' && h.readState.calls.includes(runningId)
  }, { label: 'the first task to block inside readSession' })

  assert.equal(h.store.getSessionState(pendingId)?.state, 'queued')
  assert.equal(h.readState.calls.includes(pendingId), false)
  assert.equal(h.store.listRecentDistillRuns(10).length, 1)

  let disposed = false
  const disposal = h.lifecycle.dispose().then(() => {
    disposed = true
  })
  await delay(60)
  assert.equal(disposed, false, 'dispose must wait for the running task to settle')
  assert.equal(h.store.getSessionState(runningId)?.state, 'distilling')

  // Let the blocked read finish; the task observes unloading and writes a queued marker.
  releaseRead(makeSnapshot(runningId, h.paths.workspaceDir, successEvents()))
  await waitFor(() => disposed, { label: 'lifecycle.dispose() to resolve' })
  await disposal

  const aborted = h.store.getSessionState(runningId)
  assert.equal(aborted?.state, 'queued')
  assert.equal(aborted?.error, null)
  assert.equal(aborted?.runId, null)
  assert.equal(aborted?.startedAt, null)
  assert.equal(aborted?.finishedAt, null)
  assert.equal(aborted?.lastSeq, null)
  const abortedRun = h.store.listRecentDistillRuns(10).find(run => run.sessionId === runningId)
  assert.equal(abortedRun?.state, 'aborted')
  assert.match(abortedRun?.error ?? '', /plugin unloading/)

  // The running task was not rolled back to visible; the pending task was dropped.
  assert.equal(h.registry.archivedSet.has(runningId), true)
  assert.deepEqual(h.registry.unarchiveCalls, [])
  assert.equal(h.store.getSessionState(pendingId)?.state, 'queued')
  assert.equal(h.readState.calls.includes(pendingId), false)
  assert.equal(h.store.listRecentDistillRuns(10).some(run => run.sessionId === pendingId), false)
  assert.equal(h.store.listEntries({ status: 'all' }).length, 0)

  // After unload, archive events are ignored until the plugin is loaded again.
  h.registry.archive(laterId)
  h.registry.headers.push(makeHeader(laterId, h.paths.workspaceDir))
  await h.emit('workspace/session-archived', { sessionId: laterId })
  await delay(60)
  assert.equal(h.store.getSessionState(laterId), undefined)
  assert.equal(h.readState.calls.includes(laterId), false)

  // Simulate the next plugin load: queued markers from dispose() are resumed and completed.
  second = new KbLifecycle(h.deps)
  h.readState.impl = async sessionId => makeSnapshot(sessionId, h.paths.workspaceDir, successEvents())
  await second.resumePending()
  await waitFor(() => [runningId, pendingId].every((id) => {
    const current = h.store.getSessionState(id)
    return current !== undefined && current.state === 'archived' && current.finishedAt !== null
  }), { label: 'the next lifecycle to finish both queued sessions' })

  for (const id of [runningId, pendingId]) {
    const state = h.store.getSessionState(id)
    assert.equal(state?.state, 'archived')
    assert.equal(state?.error, null)
    assert.equal(state?.itemCount, 2)
    assert.ok(Number.isInteger(state?.runId) && state.runId > 0)
    assert.ok(h.registry.archivedSet.has(id))
  }
  assert.ok(h.readState.calls.includes(pendingId))
  assert.equal(h.store.listRecentDistillRuns(10).filter(run => run.state === 'success').length, 2)
  assert.equal(h.store.listRecentDistillRuns(10).filter(run => run.state === 'aborted').length, 1)
})

test('a queued job closes without distilling when its workspace has no knowledge base', async (t) => {
  const sessionId = 'lifecycle-workspace-no-kb'
  const h = createLifecycleHarness({
    routerOptions: {
      workspaceOf: id => (id === sessionId ? 'ws-none' : undefined),
      getWorkspaceVault: () => undefined,
    },
  })
  t.after(() => h.close())

  h.registry.archive(sessionId)
  h.registry.headers.push(makeHeader(sessionId, h.paths.workspaceDir))
  h.store.setSessionState(sessionId, 'queued', {
    error: null,
    runId: null,
    startedAt: null,
    finishedAt: null,
  })

  await h.lifecycle.resumePending()
  const state = await h.waitFor(() => {
    const current = h.store.getSessionState(sessionId)
    return current !== undefined && current.state === 'unarchived' && current.finishedAt !== null ? current : undefined
  }, 'the queued job to close without distilling')

  assert.equal(state.runId, null)
  assert.deepEqual(h.readState.calls, [], 'the stale preferred vault must not trigger a log read or LLM fallback')
  assert.equal(h.store.listEntries({ status: 'all' }).length, 0)
  assert.equal(h.store.listRecentDistillRuns(10).length, 0)
  assert.equal(h.registry.archivedSet.has(sessionId), true)
  assert.deepEqual(h.registry.unarchiveCalls, [])
  assert.equal(readPendingRoutingIds(h), null)
  assert.ok(h.logs.some(log => log.level === 'debug' && log.message.includes('workspace with no knowledge base')))
})
