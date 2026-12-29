import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  buildVaultExportJson,
  contractHomePath,
  countVaultEntries,
  ENTRY_KIND_LABELS,
  EXPORT_DIR_NAME,
  formatExportFileStamp,
  formatSummaryTimestamp,
  formatVaultSummary,
  SUMMARY_FILE_NAME,
  VaultSummaryError,
  VaultSummaryService,
} from '../dist/kb-summary.js'
import { KbEntryValidationError, KbStore } from '../dist/kb-store.js'

const UNAVAILABLE = { minActiveConfidence: 0.65, mergeSimilarity: 0.82 }

function entry(overrides = {}) {
  const now = overrides.updatedAt ?? overrides.createdAt ?? 1_700_000_000_000
  return {
    id: overrides.id ?? 'entry-1',
    vaultId: overrides.vaultId ?? 'general',
    sourceSessionId: null,
    kind: overrides.kind ?? 'fact',
    title: overrides.title ?? '标题',
    content: overrides.content ?? '内容',
    tags: overrides.tags ?? [],
    confidence: overrides.confidence ?? 0.9,
    status: overrides.status ?? 'active',
    createdAt: overrides.createdAt ?? now,
    updatedAt: now,
    recalledCount: overrides.recalledCount ?? 0,
    lastRecalledAt: null,
    evidenceCount: overrides.evidenceCount ?? 1,
  }
}

function createHarness(options = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'dsh-personal-kb-summary-'))
  const vaultDir = path.join(root, 'vault')
  const store = new KbStore('项目库', path.join(vaultDir, 'kb.sqlite'), {
    now: options.now,
    ...(options.storeOptions ?? {}),
  })
  const service = new VaultSummaryService({
    vaults: [{ id: '项目库', path: vaultDir, match: [], default: true }],
    stores: new Map([['项目库', store]]),
    now: options.now,
    logger: options.logger,
  })
  return {
    root,
    vaultDir,
    store,
    service,
    summaryPath: path.join(vaultDir, SUMMARY_FILE_NAME),
    close() {
      try {
        store.close()
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    },
  }
}

test('formatVaultSummary renders grouped active and pending entries with metadata', () => {
  const generatedAt = new Date(2026, 11, 29, 10, 30, 0).getTime()
  const entries = [
    entry({ id: 'f-low', kind: 'fact', title: '低置信事实', content: '事实正文 B', confidence: 0.8, updatedAt: generatedAt - 2000 }),
    entry({ id: 'f-high', kind: 'fact', title: '高置信事实', content: '事实正文 A', confidence: 0.95, tags: ['alpha', 'beta'], evidenceCount: 3, updatedAt: generatedAt - 1000 }),
    entry({ id: 'warn', kind: 'warning', title: '注意事项', content: '警示正文', confidence: 0.9 }),
    entry({ id: 'pending', kind: 'preference', title: '待审核偏好', content: '偏好正文', confidence: 0.4, status: 'pending' }),
  ]
  const summary = formatVaultSummary({
    vaultId: '项目库',
    entries,
    lastDistillAt: generatedAt - 60_000,
    generatedAt,
  })
  assert.ok(summary.startsWith('# 个人知识库：项目库\n'))
  assert.match(summary, /自动生成/)
  assert.match(summary, /请勿直接手工编辑/)
  assert.match(summary, /条目总数：4（活跃 3，待审 1）/)
  assert.match(summary, /分类统计：事实 2 · 偏好 1 · 流程 0 · 警示 1/)
  assert.ok(summary.includes(`自动生成时间：${formatSummaryTimestamp(generatedAt)}`))
  assert.ok(summary.includes('最近归档沉淀：'))
  assert.ok(summary.includes('## 活跃条目'))
  assert.ok(summary.includes('## 待审条目'))
  assert.ok(summary.includes(`### ${ENTRY_KIND_LABELS.fact}（fact）`))
  assert.ok(summary.includes('### 偏好（preference）'))
  assert.ok(summary.includes('### 警示（warning）'))
  assert.ok(summary.includes('#### 高置信事实'))
  assert.ok(summary.includes('- 置信度：0.95 · 证据：3 次'))
  assert.ok(summary.includes('- 标签：alpha、beta'))
  assert.ok(summary.includes('事实正文 A'))
  assert.ok(summary.includes('事实正文 B'))
  assert.ok(summary.includes('偏好正文'))
  // Facts sort before warnings; within facts confidence 0.95 precedes 0.8.
  assert.ok(summary.indexOf('#### 高置信事实') < summary.indexOf('#### 低置信事实'))
  assert.ok(summary.indexOf('#### 低置信事实') < summary.indexOf('#### 注意事项'))
  // Active entries stay out of the pending section.
  assert.ok(summary.indexOf('#### 待审核偏好') > summary.indexOf('## 待审条目'))
  assert.ok(summary.indexOf('#### 待审核偏好') > summary.indexOf('#### 注意事项'))
  assert.ok(summary.endsWith('\n'))
  assert.ok(!summary.includes('召回次数'))
  assert.ok(!summary.includes('· 召回'))
})

test('formatVaultSummary handles an empty vault and count helpers', () => {
  const summary = formatVaultSummary({ vaultId: '空库', entries: [], generatedAt: 1_700_000_000_000 })
  assert.ok(summary.includes('# 个人知识库：空库'))
  assert.match(summary, /条目总数：0（活跃 0，待审 0）/)
  assert.match(summary, /最近更新：无/)
  assert.match(summary, /最近归档沉淀：尚未沉淀/)
  assert.match(summary, /当前没有知识条目/)
  assert.ok(!summary.includes('## 待审条目'))
  const counts = countVaultEntries([
    entry({ id: 'a', status: 'active', kind: 'fact' }),
    entry({ id: 'b', status: 'pending', kind: 'fact' }),
    entry({ id: 'c', status: 'active', kind: 'warning' }),
  ])
  assert.equal(counts.total, 3)
  assert.equal(counts.active, 2)
  assert.equal(counts.pending, 1)
  assert.deepEqual(counts.byKind.fact, { active: 1, pending: 1, total: 2 })
  assert.deepEqual(counts.byKind.procedure, { active: 0, pending: 0, total: 0 })
})

test('formatting helpers provide local timestamps, file stamps and home-contracted paths', () => {
  const value = new Date(2026, 11, 29, 9, 5, 7, 42).getTime()
  assert.match(formatSummaryTimestamp(value), /^2026-12-29 09:05:07（UTC[+-]\d{2}:\d{2}）$/)
  assert.match(formatExportFileStamp(value), /^20261229-090507-042$/)
  assert.equal(contractHomePath(path.join(os.homedir(), '.dsh', 'kb', 'x')), '~/.dsh/kb/x')
  assert.equal(contractHomePath(path.join(path.parse(os.homedir()).root, 'outside', 'x')), path.join(path.parse(os.homedir()).root, 'outside', 'x'))
})

test('KbStore change hook fires for knowledge and metadata writes, not recall tracking', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'dsh-personal-kb-change-'))
  let changes = 0
  const store = new KbStore('general', path.join(root, 'kb.sqlite'), { onChange: () => { changes += 1 } })
  try {
    const inserted = store.upsert({ kind: 'fact', title: 'API', content: '服务监听 8080 端口', confidence: 0.9 }, UNAVAILABLE)
    assert.equal(changes, 1)
    store.search('API 8080', { track: true })
    assert.equal(changes, 1, 'recall counters must not trigger summary rewrites')
    store.markDistilled(123)
    assert.equal(changes, 2)
    store.upsertMany([{ kind: 'procedure', content: '批量蒸馏写入也应触发摘要刷新', confidence: 0.9 }], UNAVAILABLE)
    assert.equal(changes, 3)
    store.updateEntry(inserted.entry.id, { content: '服务监听 9090 端口' })
    assert.equal(changes, 4)
    store.updateEntry(inserted.entry.id, { content: '服务监听 9090 端口' })
    assert.equal(changes, 4, 'a no-op correction does not rewrite')
    store.deleteEntry(inserted.entry.id)
    assert.equal(changes, 5)
    assert.equal(store.deleteEntry(inserted.entry.id), undefined)
    assert.equal(changes, 5)
  } finally {
    store.close()
    rmSync(root, { recursive: true, force: true })
  }

  // A throwing observer must not fail a committed knowledge write.
  const root2 = mkdtempSync(path.join(os.tmpdir(), 'dsh-personal-kb-change-'))
  const store2 = new KbStore('general', path.join(root2, 'kb.sqlite'), {
    onChange: () => { throw new Error('observer failed') },
  })
  try {
    const result = store2.upsert({ kind: 'fact', content: '仍应写入成功', confidence: 0.9 }, UNAVAILABLE)
    assert.ok(store2.getEntry(result.entry.id))
  } finally {
    store2.close()
    rmSync(root2, { recursive: true, force: true })
  }
})

test('KbStore updateEntry validates corrections and refreshes FTS and counts atomically', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'dsh-personal-kb-update-'))
  const store = new KbStore('general', path.join(root, 'kb.sqlite'))
  try {
    const pending = store.upsert({ kind: 'fact', title: '旧标题', content: '旧内容 alpha', confidence: 0.4 }, UNAVAILABLE)
    assert.equal(pending.entry.status, 'pending')
    const corrected = store.updateEntry(pending.entry.id, {
      kind: 'procedure',
      title: '新标题',
      content: '新内容 omega',
      tags: ['#new', 'new', 'second'],
      confidence: 0.92,
      status: 'active',
    })
    assert.equal(corrected.kind, 'procedure')
    assert.equal(corrected.title, '新标题')
    assert.equal(corrected.content, '新内容 omega')
    assert.deepEqual(corrected.tags, ['new', 'second'])
    assert.equal(corrected.confidence, 0.92)
    assert.equal(corrected.status, 'active')
    assert.equal(corrected.createdAt, pending.entry.createdAt)
    assert.equal(corrected.evidenceCount, 1)
    assert.ok(corrected.updatedAt >= pending.entry.updatedAt)
    assert.equal(store.getEntry(pending.entry.id).status, 'active')
    assert.equal(store.getMeta().entryCount, 1)
    assert.ok(store.search('omega 新标题', { includePending: true }).some(hit => hit.entry.id === pending.entry.id))
    assert.equal(store.search('alpha', { includePending: true }).length, 0)

    // Validation failures leave the existing entry untouched.
    assert.throws(() => store.updateEntry(pending.entry.id, { content: '   ' }), KbEntryValidationError)
    assert.throws(() => store.updateEntry(pending.entry.id, { confidence: 1.5 }), KbEntryValidationError)
    assert.throws(() => store.updateEntry(pending.entry.id, { kind: 'unknown' }), KbEntryValidationError)
    assert.throws(() => store.updateEntry(pending.entry.id, { status: 'deleted' }), KbEntryValidationError)
    assert.throws(() => store.updateEntry(pending.entry.id, { tags: ['ok', 42] }), KbEntryValidationError)
    assert.throws(() => store.updateEntry(pending.entry.id, { title: '标'.repeat(161) }), KbEntryValidationError)
    assert.throws(() => store.updateEntry(pending.entry.id, { tags: ['x'.repeat(49)] }), KbEntryValidationError)
    assert.throws(
      () => store.updateEntry(pending.entry.id, { tags: Array.from({ length: 13 }, (_, index) => `tag-${index}`) }),
      KbEntryValidationError,
    )
    assert.equal(store.getEntry(pending.entry.id).content, '新内容 omega')
    assert.equal(store.getEntry(pending.entry.id).status, 'active')
    // Commas are legal inside a stored tag; corrections must not silently rewrite them.
    assert.deepEqual(store.updateEntry(pending.entry.id, { tags: ['release, npm'] }).tags, ['release, npm'])

    const removed = store.deleteEntry(pending.entry.id)
    assert.equal(removed.id, pending.entry.id)
    assert.equal(store.getEntry(pending.entry.id), undefined)
    assert.equal(store.search('omega', { includePending: true }).length, 0)
    assert.equal(store.getMeta().entryCount, 0)
  } finally {
    store.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('VaultSummaryService syncs summary.md at startup and returns all entries', (t) => {
  const h = createHarness({ now: () => new Date(2026, 11, 29, 10, 0, 0).getTime() })
  t.after(() => h.close())
  assert.equal(existsSync(h.summaryPath), false)
  h.service.syncAll()
  assert.equal(existsSync(h.summaryPath), true)
  assert.ok(readFileSync(h.summaryPath, 'utf8').includes('当前没有知识条目'))

  h.store.upsert({
    kind: 'fact',
    title: '摘要自动更新',
    content: '每次写入知识后 summary.md 自动刷新。',
    tags: ['summary'],
    confidence: 0.9,
  }, UNAVAILABLE)
  const snapshot = h.service.read('项目库')
  assert.equal(snapshot.vaultId, '项目库')
  assert.equal(snapshot.entries.length, 1)
  assert.equal(snapshot.counts.active, 1)
  assert.equal(snapshot.summaryDisplayPath, contractHomePath(h.summaryPath))
  assert.equal(readFileSync(h.summaryPath, 'utf8'), snapshot.summary)
  assert.ok(snapshot.summary.includes('#### 摘要自动更新'))
  assert.ok(snapshot.summary.includes('每次写入知识后 summary.md 自动刷新。'))
  assert.equal(snapshot.updatedAt, snapshot.entries[0].updatedAt)
  assert.equal(snapshot.lastDistillAt, null)
})

test('VaultSummaryService corrects and deletes entries through the viewer contract', (t) => {
  const h = createHarness()
  t.after(() => h.close())
  const inserted = h.store.upsert({
    kind: 'fact',
    title: '端口',
    content: '服务监听 8080。',
    tags: ['server'],
    confidence: 0.9,
  }, UNAVAILABLE)
  h.service.sync('项目库')
  assert.ok(readFileSync(h.summaryPath, 'utf8').includes('服务监听 8080。'))

  const updated = h.service.updateEntry('项目库', inserted.entry.id, {
    title: '端口（已修正）',
    content: '服务监听 9090。',
    tags: ['server', 'corrected'],
    confidence: 0.97,
    status: 'active',
  })
  assert.equal(updated.entries[0].title, '端口（已修正）')
  assert.equal(updated.entries[0].content, '服务监听 9090。')
  assert.deepEqual(updated.entries[0].tags, ['server', 'corrected'])
  const afterUpdate = readFileSync(h.summaryPath, 'utf8')
  assert.ok(afterUpdate.includes('服务监听 9090。'))
  assert.ok(afterUpdate.includes('端口（已修正）'))
  assert.ok(!afterUpdate.includes('服务监听 8080。'))

  assert.throws(
    () => h.service.updateEntry('项目库', inserted.entry.id, { content: '' }),
    error => error instanceof VaultSummaryError && error.code === 'invalid-entry',
  )
  assert.throws(
    () => h.service.updateEntry('项目库', inserted.entry.id, { unknown: true }),
    error => error instanceof VaultSummaryError && error.code === 'invalid-entry',
  )
  assert.throws(
    () => h.service.updateEntry('项目库', 'missing', { content: 'x' }),
    error => error instanceof VaultSummaryError && error.code === 'entry-not-found',
  )
  assert.throws(
    () => h.service.read('missing'),
    error => error instanceof VaultSummaryError && error.code === 'vault-not-found',
  )

  const deleted = h.service.deleteEntry('项目库', inserted.entry.id)
  assert.equal(deleted.entries.length, 0)
  assert.match(readFileSync(h.summaryPath, 'utf8'), /当前没有知识条目/)
  assert.equal(h.store.search('9090', { includePending: true }).length, 0)
  assert.throws(
    () => h.service.deleteEntry('项目库', inserted.entry.id),
    error => error instanceof VaultSummaryError && error.code === 'entry-not-found',
  )
})

test('VaultSummaryService exports Markdown and JSON into the vault exports folder', (t) => {
  let now = new Date(2026, 11, 29, 10, 30, 0, 123).getTime()
  const h = createHarness({ now: () => now })
  t.after(() => h.close())
  h.store.upsert({
    kind: 'procedure',
    title: '发布流程',
    content: '先运行 pnpm check，再发布 npm。',
    tags: ['release'],
    confidence: 0.9,
  }, UNAVAILABLE)
  h.store.markDistilled(now - 5000)

  const all = h.service.exportVault('项目库', 'all')
  assert.equal(all.vaultId, '项目库')
  assert.equal(all.files.length, 2)
  const md = all.files.find(file => file.format === 'md')
  const json = all.files.find(file => file.format === 'json')
  assert.ok(md)
  assert.ok(json)
  assert.equal(path.dirname(md.path), path.join(h.vaultDir, EXPORT_DIR_NAME))
  assert.match(md.filename, /^kb-项目库-20261229-103000-123\.md$/)
  assert.equal(md.displayPath, contractHomePath(md.path))
  assert.equal(readFileSync(md.path, 'utf8'), readFileSync(h.summaryPath, 'utf8'))
  assert.ok(md.bytes > 0)
  const parsed = JSON.parse(readFileSync(json.path, 'utf8'))
  assert.equal(parsed.format, 'dsh-personal-kb-export/v1')
  assert.equal(parsed.vaultId, '项目库')
  assert.equal(parsed.entries.length, 1)
  assert.equal(parsed.entries[0].title, '发布流程')
  assert.equal(parsed.counts.active, 1)
  assert.equal(typeof parsed.lastDistillAt, 'number')
  assert.equal(new Date(parsed.exportedAt).getTime(), now)
  assert.deepEqual(buildVaultExportJson(h.service.read('项目库'), now), parsed)

  // Exporting again in the same millisecond never overwrites the previous files.
  const again = h.service.exportVault('项目库', 'all')
  assert.notEqual(again.files[0].path, all.files[0].path)
  assert.ok(existsSync(again.files[0].path))
  assert.ok(existsSync(all.files[0].path))

  now += 1000
  const mdOnly = h.service.exportVault('项目库', 'md')
  assert.equal(mdOnly.files.length, 1)
  assert.equal(mdOnly.files[0].format, 'md')
  assert.equal(existsSync(mdOnly.files[0].path), true)
  const jsonOnly = h.service.exportVault('项目库', 'json')
  assert.equal(jsonOnly.files.length, 1)
  assert.equal(jsonOnly.files[0].format, 'json')
  assert.throws(
    () => h.service.exportVault('项目库', 'xml'),
    error => error instanceof VaultSummaryError && error.code === 'invalid-export-format',
  )
  assert.throws(
    () => h.service.exportVault('missing', 'md'),
    error => error instanceof VaultSummaryError && error.code === 'vault-not-found',
  )
})

test('VaultSummaryService rejects stale corrections with entry-conflict and keeps the current row', (t) => {
  let now = 10_000
  const h = createHarness({ now: () => now })
  t.after(() => h.close())
  const inserted = h.store.upsert({
    kind: 'fact',
    title: '并发校验',
    content: '初始版本',
    confidence: 0.9,
  }, UNAVAILABLE)
  h.service.sync('项目库')
  now = 20_000
  const first = h.service.updateEntry('项目库', inserted.entry.id, { content: '第二版本' }, inserted.entry.updatedAt)
  assert.equal(first.entries[0].content, '第二版本')
  assert.equal(first.entries[0].updatedAt, 20_000)
  now = 30_000
  assert.throws(
    () => h.service.updateEntry('项目库', inserted.entry.id, { content: '不应覆盖第三版本' }, 20_000 - 1),
    error => error instanceof VaultSummaryError && error.code === 'entry-conflict',
  )
  assert.throws(
    () => h.service.updateEntry('项目库', inserted.entry.id, { content: '不应覆盖第三版本' }, 20_001),
    error => error instanceof VaultSummaryError && error.code === 'entry-conflict',
  )
  assert.equal(h.store.getEntry(inserted.entry.id).content, '第二版本')
  assert.ok(readFileSync(h.summaryPath, 'utf8').includes('第二版本'))
  const fresh = h.service.updateEntry('项目库', inserted.entry.id, { content: '第三版本' }, 20_000)
  assert.equal(fresh.entries[0].content, '第三版本')
  assert.equal(fresh.entries[0].updatedAt, 30_000)
})

test('VaultSummaryService reports summary and export write failures with stable codes', (t) => {
  const h = createHarness()
  t.after(() => h.close())
  // Block summary.md with a non-empty directory so the atomic rename fails on all platforms.
  mkdirSync(path.join(h.summaryPath, 'blocker'), { recursive: true })
  const snapshot = h.service.read('项目库')
  assert.ok(snapshot.summaryWriteError !== null)
  assert.match(snapshot.summaryWriteError, /Could not write/)
  assert.equal(snapshot.entries.length, 0)
  const inserted = h.store.upsert({ kind: 'fact', content: '数据库仍可写入', confidence: 0.9 }, UNAVAILABLE)
  const updated = h.service.updateEntry('项目库', inserted.entry.id, { content: '修正已提交，摘要写入失败' })
  assert.equal(updated.entries[0].content, '修正已提交，摘要写入失败')
  assert.ok(updated.summaryWriteError !== null, 'the committed correction is returned with a summary warning')
  assert.equal(h.store.getEntry(inserted.entry.id).content, '修正已提交，摘要写入失败')
  const deleted = h.service.deleteEntry('项目库', inserted.entry.id)
  assert.equal(deleted.entries.length, 0)
  assert.ok(deleted.summaryWriteError !== null, 'the committed deletion is returned with a summary warning')
  assert.throws(
    () => h.service.exportVault('项目库', 'all'),
    error => error instanceof VaultSummaryError && error.code === 'summary-write-failed',
  )

  const blocked = createHarness()
  t.after(() => blocked.close())
  // Make <vault.path>/exports a regular file so creating the export directory fails.
  writeFileSync(path.join(blocked.vaultDir, EXPORT_DIR_NAME), 'not a directory', 'utf8')
  assert.throws(
    () => blocked.service.exportVault('项目库', 'all'),
    error => error instanceof VaultSummaryError && error.code === 'export-write-failed',
  )
})
