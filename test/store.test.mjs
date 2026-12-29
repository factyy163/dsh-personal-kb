import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { KbStore, buildQueryTokens, cosineSimilarity, detectContentConflict, entryTokenCounts, tokenCounts } from '../dist/kb-store.js'

const UPSERT = { minActiveConfidence: 0.65, mergeSimilarity: 0.82 }

function testStore(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'dsh-personal-kb-store-'))
  let current
  t.after(() => {
    try {
      current?.close()
    } catch {
      // Best-effort close before cleanup.
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  })
  return {
    dir,
    file: path.join(dir, 'kb.sqlite'),
    open(vaultId = 'kb1') {
      current?.close()
      current = new KbStore(vaultId, path.join(dir, 'kb.sqlite'))
      return current
    },
  }
}

test('FTS5 recall works for Chinese and English with metadata filters', (t) => {
  const store = testStore(t).open()
  const a = store.upsert({
    kind: 'fact',
    title: '知识库路由',
    content: 'DSH 多项目知识库按工作区最长前缀路由，A 项目不会读到 B 项目的知识。',
    tags: ['routing', 'dsh'],
    confidence: 0.9,
  }, UPSERT)
  const b = store.upsert({
    kind: 'warning',
    title: 'session/disposed 不是归档信号',
    content: '在 DSH 0.3.0-rc.4 中 session/disposed 只表示会话离开 live store，不代表归档。',
    tags: ['dsh', 'archive'],
    confidence: 0.85,
  }, UPSERT)
  const c = store.upsert({
    kind: 'procedure',
    title: '安装 pnpm 依赖',
    content: '在项目根目录运行 pnpm install，然后运行 pnpm build。',
    tags: ['pnpm', 'setup'],
    confidence: 0.8,
  }, UPSERT)
  const d = store.upsert({
    kind: 'preference',
    title: '回答语言',
    content: '用户偏好使用中文回答，汇报前先运行测试。',
    tags: ['style'],
    confidence: 0.45,
  }, UPSERT)
  assert.equal(a.entry.status, 'active')
  assert.equal(b.entry.status, 'active')
  assert.equal(c.entry.status, 'active')
  assert.equal(d.entry.status, 'pending')

  const zh = store.search('知识库 路由', { limit: 5 })
  assert.equal(zh[0]?.entry.id, a.entry.id)
  assert.ok((zh[0]?.overlap ?? 0) >= 0.99)
  assert.ok((zh[0]?.score ?? 0) > 0.8)

  const en = store.search('session disposed archive', { limit: 5 })
  assert.equal(en[0]?.entry.id, b.entry.id)
  assert.ok(en.some(hit => hit.entry.id === a.entry.id) === false || en[0].entry.id === b.entry.id)

  const procedure = store.search('如何安装 pnpm 依赖？', { limit: 5 })
  assert.equal(procedure[0]?.entry.id, c.entry.id)

  // Natural-language Chinese queries are not exact phrases; bigram recall still ranks the topic first.
  const natural = store.search('我们怎么给新工作区配置知识库路由呢', { limit: 5 })
  assert.equal(natural[0]?.entry.id, a.entry.id)

  // Pending entries stay out of normal recall but are visible on request.
  assert.equal(store.search('用户偏好 中文', { limit: 5 }).length, 0)
  const pendingHits = store.search('用户偏好 中文', { limit: 5, includePending: true, minConfidence: 0 })
  assert.equal(pendingHits[0]?.entry.id, d.entry.id)

  // Kind and tag filters.
  const warningOnly = store.search('dsh', { limit: 10, kind: 'warning' })
  assert.deepEqual(warningOnly.map(hit => hit.entry.id), [b.entry.id])
  const tagged = store.search('dsh', { limit: 10, tags: ['dsh', 'archive'] })
  assert.deepEqual(tagged.map(hit => hit.entry.id), [b.entry.id])

  // Single-character Chinese falls back to LIKE because bigram indexes do not contain it.
  const single = store.search('库', { limit: 10 })
  assert.ok(single.some(hit => hit.entry.id === a.entry.id))

  // Recalled count is tracked only when requested, and long-term ranking inputs persist.
  const before = store.getEntry(a.entry.id).recalledCount
  store.search('知识库 路由', { limit: 1, track: true })
  store.search('知识库 路由', { limit: 1, track: false })
  assert.equal(store.getEntry(a.entry.id).recalledCount, before + 1)
  assert.ok(store.getEntry(a.entry.id).lastRecalledAt !== null)

  assert.equal(store.listEntries({ status: 'active' }).length, 3)
  assert.equal(store.listEntries({ status: 'pending' }).length, 1)
  assert.equal(store.getMeta().entryCount, 4)
})

test('near-duplicate candidates merge and reinforce; pending entries can be promoted', (t) => {
  const store = testStore(t).open()
  const first = store.upsert({
    kind: 'fact',
    title: '归档触发沉淀',
    content: 'DSH 归档会触发知识沉淀，并把条目写入当前项目对应的知识库。',
    tags: ['archive'],
    confidence: 0.8,
  }, UPSERT)
  assert.equal(first.action, 'inserted')
  const merged = store.upsert({
    kind: 'fact',
    title: '归档即沉淀',
    content: 'DSH 归档会触发知识沉淀，并把条目写入当前项目对应的知识库',
    tags: ['dsh', 'archive'],
    confidence: 0.86,
  }, UPSERT)
  assert.equal(merged.action, 'merged')
  assert.equal(merged.entry.id, first.entry.id)
  assert.equal(merged.entry.evidenceCount, 2)
  assert.ok(merged.entry.confidence > 0.86)
  assert.deepEqual(new Set(merged.entry.tags), new Set(['archive', 'dsh']))
  assert.equal(store.listEntries().length, 1)
  assert.equal(store.getMeta().entryCount, 1)

  // Same content but another kind is deliberately not merged.
  const otherKind = store.upsert({
    kind: 'warning',
    title: '归档注意',
    content: 'DSH 归档会触发知识沉淀，并把条目写入当前项目对应的知识库',
    tags: ['archive'],
    confidence: 0.78,
  }, UPSERT)
  assert.equal(otherKind.action, 'inserted')
  assert.equal(store.listEntries().length, 2)

  // A low-confidence item lands in the pending pool.
  const pending = store.upsert({
    kind: 'fact',
    title: '尚未确认的部署细节',
    content: '部署脚本也许需要设置 EXTRA_PROFILE 环境变量来启用测试配置。',
    tags: ['deploy'],
    confidence: 0.4,
  }, UPSERT)
  assert.equal(pending.action, 'inserted')
  assert.equal(pending.entry.status, 'pending')
  assert.equal(pending.pendingInsert, true)

  // Stronger evidence matching the pending item promotes it instead of duplicating.
  const promoted = store.upsert({
    kind: 'fact',
    title: '部署脚本环境变量',
    content: '部署脚本需要设置 EXTRA_PROFILE 环境变量来启用测试配置。',
    tags: ['deploy', 'env'],
    confidence: 0.88,
  }, UPSERT)
  assert.equal(promoted.action, 'promoted')
  assert.equal(promoted.entry.id, pending.entry.id)
  assert.equal(promoted.entry.status, 'active')
  assert.equal(promoted.entry.evidenceCount, 2)

  const similar = store.findSimilar({
    kind: 'fact',
    title: '部署脚本环境变量',
    content: '部署脚本需要设置 EXTRA_PROFILE 环境变量来启用测试配置。',
    tags: [],
  }, 0.8)
  assert.equal(similar?.entry.id, promoted.entry.id)
})

test('upsertMany applies a distillation batch atomically with counts', (t) => {
  const store = testStore(t).open()
  const result = store.upsertMany([
    { kind: 'preference', title: '中文回答', content: '用户偏好使用中文回答所有问题。', tags: ['style'], confidence: 0.8 },
    { kind: 'preference', title: '中文回答', content: '用户偏好使用中文回答所有问题', tags: ['language'], confidence: 0.82 },
    { kind: 'warning', title: 'Windows 编码', content: '在 Windows 上运行 Python 时必须设置 PYTHONUTF8=1，否则容易乱码。', tags: ['windows', 'python'], confidence: 0.75 },
    { kind: 'fact', title: '低置信度线索', content: '构建缓存可能位于临时目录下的特殊文件夹中。', tags: [], confidence: 0.3 },
  ], { minActiveConfidence: 0.65, mergeSimilarity: 0.8 })
  assert.equal(result.results.length, 4)
  assert.equal(result.stats.inserted, 3)
  assert.equal(result.stats.merged, 1)
  assert.equal(result.stats.pending, 1)
  assert.equal(store.listEntries().length, 3)
  assert.equal(store.getMeta().entryCount, 3)
})

test('search index is updated after a merge and survives reopening the database', (t) => {
  const helper = testStore(t)
  let store = helper.open()
  const first = store.upsert({
    kind: 'fact',
    title: '旧标题',
    content: 'FTS 索引应当随合并更新。',
    tags: ['fts'],
    confidence: 0.8,
  }, UPSERT)
  store.upsert({
    kind: 'fact',
    title: '更完整的标题',
    content: 'FTS 索引应当随合并更新。',
    tags: ['update'],
    confidence: 0.82,
  }, UPSERT)
  store.markDistilled(12345)
  store.close()

  store = helper.open()
  assert.equal(store.getEntry(first.entry.id)?.evidenceCount, 2)
  assert.equal(store.search('更新 标题', { limit: 5 })[0]?.entry.id, first.entry.id)
  assert.equal(store.search('update', { limit: 5 })[0]?.entry.id, first.entry.id)
  assert.equal(store.getMeta().lastDistillAt, 12345)
  assert.equal(store.getMeta().entryCount, 1)
})

test('vaults with Chinese names store, search and reopen correctly', (t) => {
  const helper = testStore(t)
  let store = helper.open('学习知识库')
  const entry = store.upsert({
    kind: 'fact',
    title: '中文名称知识库',
    content: '知识库名称可以使用中文，条目与召回也保持中文原名。',
    tags: ['中文'],
    confidence: 0.9,
  }, UPSERT)
  assert.equal(entry.entry.vaultId, '学习知识库')
  assert.equal(store.getMeta().vaultId, '学习知识库')
  assert.equal(store.search('中文名称 知识库', { limit: 5 })[0]?.entry.id, entry.entry.id)
  store.close()

  store = helper.open('学习知识库')
  assert.equal(store.getEntry(entry.entry.id)?.vaultId, '学习知识库')
  assert.equal(store.listEntries({ status: 'active' })[0]?.vaultId, '学习知识库')
  assert.equal(store.search('召回 中文', { limit: 5 })[0]?.entry.id, entry.entry.id)
})

test('schema v1 vaults drop the removed daily timestamp column on open', (t) => {
  const helper = testStore(t)
  const legacy = new DatabaseSync(helper.file)
  legacy.exec(`
    CREATE TABLE vault_meta (
      vault_id TEXT PRIMARY KEY,
      last_distill_at INTEGER,
      entry_count INTEGER NOT NULL DEFAULT 0,
      schema_version INTEGER NOT NULL DEFAULT 1,
      last_daily_at INTEGER
    );
    INSERT INTO vault_meta (vault_id, last_distill_at, entry_count, schema_version, last_daily_at)
    VALUES ('kb1', 12345, 0, 1, 23456);
    PRAGMA user_version = 1;
  `)
  legacy.close()

  const store = helper.open()
  assert.equal(store.getMeta().schemaVersion, 2)
  assert.equal(store.getMeta().lastDistillAt, 12345)
  assert.equal('lastDailyAt' in store.getMeta(), false)
  store.close()

  const probe = new DatabaseSync(helper.file)
  try {
    const columns = probe.prepare('PRAGMA table_info(vault_meta)').all().map(column => column.name)
    assert.equal(columns.includes('last_daily_at'), false)
    assert.equal(columns.includes('last_distill_at'), true)
    assert.equal(Number(probe.prepare('PRAGMA user_version').get().user_version), 2)
  } finally {
    probe.close()
  }
})

test('renaming a vault id adopts existing database rows under the new name', (t) => {
  const helper = testStore(t)
  let store = helper.open('旧名称')
  const entry = store.upsert({
    kind: 'fact',
    title: '重命名后的知识',
    content: '知识库改名后，原有条目仍然可以被检索到。',
    tags: ['rename'],
    confidence: 0.9,
  }, UPSERT)
  store.setSessionState('session-rename', 'archived', { itemCount: 1, finishedAt: 200 })
  const runId = store.beginDistillRun({ sessionId: 'session-rename', startedAt: 100 })
  store.finishDistillRun(runId, { finishedAt: 200, state: 'success', inserted: 1 })
  store.markDistilled(555)
  store.close()

  store = helper.open('中文知识库')
  assert.equal(store.adoptedVaultId, '旧名称')
  assert.equal(store.getMeta().vaultId, '中文知识库')
  assert.equal(store.getMeta().lastDistillAt, 555)
  assert.equal(store.getMeta().entryCount, 1)
  const entries = store.listEntries({ status: 'active' })
  assert.equal(entries.length, 1)
  assert.equal(entries[0]?.id, entry.entry.id)
  assert.equal(entries[0]?.vaultId, '中文知识库')
  assert.equal(store.search('重命名 知识', { limit: 5 })[0]?.entry.id, entry.entry.id)
  assert.equal(store.getSessionState('session-rename')?.vaultId, '中文知识库')
  assert.equal(store.listRecentDistillRuns(10)[0]?.vaultId, '中文知识库')
  assert.equal(store.listRecentDistillRuns(10)[0]?.sessionId, 'session-rename')
  store.close()

  store = helper.open('中文知识库')
  assert.equal(store.adoptedVaultId, undefined)
  assert.equal(store.listEntries({ status: 'active' })[0]?.id, entry.entry.id)
  assert.equal(store.getMeta().entryCount, 1)
})

test('vault id adoption leaves ambiguous multi-id databases untouched', (t) => {
  const helper = testStore(t)
  let store = helper.open('旧名称')
  store.upsert({
    kind: 'fact',
    title: '多标识旧库',
    content: '数据库里同时存在多个 vault_id 时不做自动接管。',
    confidence: 0.9,
  }, UPSERT)
  store.close()

  const legacy = new DatabaseSync(helper.file)
  legacy.exec(`
    UPDATE vault_meta SET vault_id = '旧标识-B' WHERE vault_id = '旧名称';
    UPDATE knowledge_fts SET vault_id = '旧标识-B';
  `)
  legacy.close()

  store = helper.open('新名称')
  assert.equal(store.adoptedVaultId, undefined)
  assert.equal(store.listEntries({ status: 'all' }).length, 0)
  assert.equal(store.getSessionState('none'), undefined)
})

test('session state and distill run records round-trip', (t) => {
  const store = testStore(t).open()
  store.setSessionState('s1', 'queued', { error: null, runId: null })
  store.setSessionState('s2', 'distilling', { startedAt: 100, lastSeq: 7 })
  assert.equal(store.getSessionState('s1')?.state, 'queued')
  assert.deepEqual(store.listPendingSessionStates().map(item => item.sessionId).sort(), ['s1', 's2'])
  store.setSessionState('s1', 'archived', { runId: 9, itemCount: 2, finishedAt: 200 })
  assert.equal(store.getSessionState('s1')?.state, 'archived')
  assert.equal(store.getSessionState('s1')?.itemCount, 2)
  assert.equal(store.getSessionState('s2')?.lastSeq, 7)
  assert.deepEqual(store.listPendingSessionStates().map(item => item.sessionId), ['s2'])

  const runId = store.beginDistillRun({ sessionId: 's1', startedAt: 300 })
  assert.ok(runId > 0)
  store.finishDistillRun(runId, { finishedAt: 400, state: 'success', inserted: 2, merged: 1, promoted: 0, pending: 1, mode: 'rule', route: null })
  const runs = store.listRecentDistillRuns()
  assert.equal(runs[0]?.id, runId)
  assert.equal(runs[0]?.state, 'success')
  assert.equal(runs[0]?.inserted, 2)
  assert.equal(runs[0]?.pending, 1)
  assert.equal(runs[0]?.sessionId, 's1')
})

test('token helpers produce useful Chinese bigrams and cosine similarity', () => {
  assert.deepEqual(buildQueryTokens('如何配置知识库路由？').tokens, ['配置', '置知', '知识', '识库', '库路', '路由'])
  assert.deepEqual(buildQueryTokens('The session disposed archive').tokens, ['session', 'disposed', 'archive'])
  assert.ok(cosineSimilarity(tokenCounts('知识库 路由'), tokenCounts('知识库 路由')) > 0.999)
  assert.ok(cosineSimilarity(tokenCounts('知识库 路由'), tokenCounts('完全无关内容')) < 0.1)
  const a = { title: 'A', content: '知识库路由', tags: [] }
  const b = { title: 'B', content: '知识库路由', tags: [] }
  assert.ok(cosineSimilarity(entryTokenCounts(a), entryTokenCounts(b)) > 0.5)
})

test('long Chinese queries keep their tail topic instead of stopping at 32 tokens', (t) => {
  const store = testStore(t).open()
  const target = store.upsert({
    kind: 'fact',
    title: '部署端口',
    content: '生产环境部署端口使用 9090，健康检查通过后才会接入流量。',
    tags: ['deploy'],
    confidence: 0.9,
  }, UPSERT)
  const longQuery = '请先确认当前分支和构建环境的状态，然后检查日志目录里最近的错误记录，再核对配置文件的版本号，最后告诉我生产端口是什么'
  const { tokens } = buildQueryTokens(longQuery)
  assert.ok(tokens.length > 32, `expected the full query to survive tokenization, got ${tokens.length}`)
  assert.ok(tokens.includes('端口'))
  const hits = store.search(longQuery, { limit: 5 })
  assert.equal(hits[0]?.entry.id, target.entry.id)
})

test('title-only matches contribute to query coverage and outrank body-only fillers', (t) => {
  const store = testStore(t).open()
  const warning = store.upsert({
    kind: 'warning',
    title: 'Deployment policy',
    content: 'Never deploy on a Friday afternoon.',
    confidence: 0.9,
  }, UPSERT)
  for (let i = 0; i < 12; i++) {
    store.upsert({
      kind: 'fact',
      title: `Unrelated note ${i}`,
      content: `This unrelated note ${i} briefly mentions policy in passing while discussing another topic.`,
      confidence: 0.8,
    }, UPSERT)
  }
  const hits = store.search('policy', { limit: 5 })
  assert.equal(hits[0]?.entry.id, warning.entry.id)
  assert.ok((hits[0]?.overlap ?? 0) > 0)
})

test('tag filters are applied inside SQL before the candidate limit', (t) => {
  const store = testStore(t).open()
  const inputs = []
  for (let i = 0; i < 60; i++) {
    inputs.push({
      kind: 'fact',
      title: `Filler ${i}`,
      content: `sharedkeyword sharedkeyword sharedkeyword sharedkeyword filler number ${i}`,
      tags: ['filler'],
      confidence: 0.9,
    })
  }
  inputs.push({
    kind: 'fact',
    title: 'Tagged target',
    content: 'sharedkeyword appears once in this longer target note with extra wording.',
    tags: ['special', 'target'],
    confidence: 0.66,
  })
  // Keep every filler separate; this test is about SQL tag filtering, not dedupe.
  store.upsertMany(inputs, { ...UPSERT, mergeSimilarity: 1.01 })
  const target = store.listEntries().find(entry => entry.title === 'Tagged target')
  assert.ok(target)
  const top50 = store.search('sharedkeyword', { limit: 50 })
  assert.equal(top50.some(hit => hit.entry.id === target.id), false,
    'target should be outside the top 50 candidates for the unfiltered query')
  const tagged = store.search('sharedkeyword', { limit: 5, tags: ['SPECIAL'] })
  assert.deepEqual(tagged.map(hit => hit.entry.id), [target.id])
  assert.equal(store.search('sharedkeyword', { limit: 5, tags: ['special', 'missing'] }).length, 0)
})

test('material fact updates are not silently merged into stale entries', (t) => {
  const store = testStore(t).open()
  const older = store.upsert({
    kind: 'fact',
    title: '服务端口',
    content: '生产环境服务端口使用 8080，部署后由健康检查确认状态。',
    tags: ['deploy'],
    confidence: 0.85,
  }, UPSERT)
  const newer = store.upsert({
    kind: 'fact',
    title: '服务端口',
    content: '生产环境服务端口使用 9090，部署后由健康检查确认状态。',
    tags: ['deploy'],
    confidence: 0.85,
  }, UPSERT)
  assert.equal(newer.action, 'inserted')
  assert.notEqual(newer.entry.id, older.entry.id)
  assert.equal(store.listEntries().length, 2)
  const oldAfter = store.getEntry(older.entry.id)
  assert.match(oldAfter.content, /8080/)
  assert.equal(oldAfter.evidenceCount, 1)
  assert.equal(oldAfter.confidence, 0.85)
  assert.match(newer.entry.content, /9090/)
  assert.equal(store.search('9090', { limit: 5 })[0]?.entry.id, newer.entry.id)
  assert.equal(store.search('8080', { limit: 5 })[0]?.entry.id, older.entry.id)
  assert.ok(detectContentConflict(oldAfter.content, newer.entry.content).includes('数值或版本不一致'))
  assert.deepEqual(detectContentConflict('相同内容。', '相同内容。'), [])
})

test('repeated evidence can promote a pending entry above the active threshold', (t) => {
  const store = testStore(t).open()
  const first = store.upsert({
    kind: 'fact',
    title: '缓存目录线索',
    content: '构建缓存也许位于临时目录下的专用缓存文件夹中。',
    tags: ['cache'],
    confidence: 0.64,
  }, UPSERT)
  assert.equal(first.action, 'inserted')
  assert.equal(first.entry.status, 'pending')
  const second = store.upsert({
    kind: 'fact',
    title: '缓存目录线索',
    content: '构建缓存也许位于临时目录下的专用缓存文件夹中。',
    tags: ['cache'],
    confidence: 0.64,
  }, UPSERT)
  assert.equal(second.action, 'promoted')
  assert.equal(second.entry.status, 'active')
  assert.ok(second.entry.confidence >= 0.65)
  assert.equal(store.listEntries({ status: 'pending' }).length, 0)
})

test('tracked search returns the incremented recall count in the same result', (t) => {
  const store = testStore(t).open()
  const item = store.upsert({
    kind: 'fact',
    title: '召回计数',
    content: '这条知识用于验证召回计数返回值。',
    confidence: 0.9,
  }, UPSERT)
  assert.equal(item.entry.recalledCount, 0)
  const first = store.search('召回计数', { limit: 1, track: true })
  assert.equal(first[0]?.entry.recalledCount, 1)
  assert.ok(first[0]?.entry.lastRecalledAt !== null)
  const second = store.search('召回计数', { limit: 1, track: true })
  assert.equal(second[0]?.entry.recalledCount, 2)
})
