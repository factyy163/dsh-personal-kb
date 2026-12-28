import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { resolveConfig } from '../dist/config.js'
import { KbRouter } from '../dist/kb-router.js'
import { KbStore } from '../dist/kb-store.js'
import {
  DailyScheduler,
  DailyService,
  buildConflictSuggestions,
  buildMergeSuggestions,
  buildStaleSuggestions,
  compareSemver,
  detectInstalledVersion,
  lastDailyDeadline,
  localDateStamp,
  nextDailyTimestamp,
  parseSemver,
} from '../dist/kb-daily.js'

const logger = { info() {}, warn() {}, error() {}, debug() {} }
const DAY = 86_400_000

function makeEntry(overrides = {}) {
  return {
    id: overrides.id ?? 'entry-1',
    vaultId: 'kb1',
    sourceSessionId: 's0',
    kind: 'fact',
    title: 'title',
    content: 'content',
    tags: [],
    confidence: 0.8,
    status: 'active',
    createdAt: 1,
    updatedAt: 1,
    recalledCount: 0,
    lastRecalledAt: null,
    evidenceCount: 1,
    ...overrides,
  }
}

test('semver comparison handles stable and prerelease versions', () => {
  assert.equal(compareSemver('0.4.0-rc.1', '0.3.0-rc.4'), 1)
  assert.equal(compareSemver('0.3.0', '0.3.0-rc.4'), 1)
  assert.equal(compareSemver('0.3.0-rc.4', '0.3.0-rc.4'), 0)
  assert.equal(compareSemver('0.3.0-rc.2', '0.3.0-rc.4'), -1)
  assert.equal(compareSemver('1.0.0', '1.0.0+build.5'), 0)
  assert.equal(compareSemver('v1.2.3', '1.2.4'), -1)
  assert.equal(compareSemver('nope', '1.0.0'), null)
  assert.deepEqual(parseSemver('1.2.3-beta.2'), { numbers: [1, 2, 3], prerelease: ['beta', '2'] })
})

test('merge, stale and conflict heuristics produce bounded, deduplicated suggestions', () => {
  const now = new Date(2026, 11, 28, 10, 0, 0).getTime()
  const factA = makeEntry({
    id: 'fact-a',
    kind: 'fact',
    title: '部署脚本变量',
    content: '部署脚本需要设置 EXTRA_PROFILE 环境变量来启用测试配置。',
    updatedAt: now - DAY,
    confidence: 0.8,
  })
  const factB = makeEntry({
    id: 'fact-b',
    kind: 'fact',
    title: '部署脚本环境变量',
    content: '部署脚本需要设置 EXTRA_PROFILE 环境变量来启用测试配置',
    updatedAt: now - 2 * DAY,
    confidence: 0.9,
    evidenceCount: 2,
  })
  const warningSameContent = makeEntry({
    id: 'warn-same',
    kind: 'warning',
    title: 'warning about deploy',
    content: factA.content,
    updatedAt: now - DAY,
  })
  const unrelated = makeEntry({ id: 'unrelated', title: 'UI 主题', content: '暗色主题使用 CSS 变量。', updatedAt: now - DAY })
  const active = [factA, factB, warningSameContent, unrelated]
  const cfg = { lookbackDays: 7, mergeSimilarity: 0.7, maxSuggestions: 10 }
  const merges = buildMergeSuggestions('kb1', active, cfg, now)
  assert.equal(merges.length, 1)
  assert.equal(merges[0].keepId, 'fact-b')
  assert.equal(merges[0].mergeId, 'fact-a')
  assert.ok(merges[0].similarity >= 0.7)

  assert.equal(buildMergeSuggestions('kb1', active, { ...cfg, maxSuggestions: 1 }, now).length, 1)
  assert.equal(buildMergeSuggestions('kb1', [factA], cfg, now).length, 0)

  const stale = makeEntry({
    id: 'stale',
    title: '旧猜测',
    content: '这是一条很久没有被召回的低置信度条目。',
    confidence: 0.4,
    updatedAt: now - 40 * DAY,
  })
  const recalled = makeEntry({ ...stale, id: 'recalled', recalledCount: 2 })
  const highConfidence = makeEntry({ ...stale, id: 'high', confidence: 0.86 })
  const fresh = makeEntry({ ...stale, id: 'fresh', updatedAt: now - DAY })
  const staleOut = buildStaleSuggestions('kb1', [stale, recalled, highConfidence, fresh], { staleDays: 30, lowConfidence: 0.5, maxSuggestions: 10 }, now)
  assert.deepEqual(staleOut.map(item => item.id), ['stale'])

  const oldFact = makeEntry({
    id: 'old-fact',
    kind: 'fact',
    title: '部署脚本默认配置',
    content: '部署脚本从 v1.2.3 开始默认设置 EXTRA_PROFILE 环境变量，并支持自动加载测试配置。',
    updatedAt: now - 10 * DAY,
  })
  const newWarning = makeEntry({
    id: 'new-warning',
    kind: 'warning',
    title: '部署脚本升级注意',
    content: '部署脚本从 v1.2.3 升级到 v1.3.0 后不再默认设置 EXTRA_PROFILE 环境变量，请改用 EXTRA_PROFILE_V2。',
    updatedAt: now - DAY,
  })
  const conflicts = buildConflictSuggestions('kb1', [oldFact, newWarning], {
    lookbackDays: 7,
    conflictSimilarity: 0.4,
    maxSuggestions: 10,
  }, now)
  assert.equal(conflicts.length, 1)
  assert.equal(conflicts[0].factId, 'old-fact')
  assert.equal(conflicts[0].newerId, 'new-warning')
  assert.ok(conflicts[0].reasons.some(reason => reason.includes('数值') || reason.includes('版本')))
  assert.ok(conflicts[0].reasons.includes('否定/极性表述不同'))
  assert.equal(buildConflictSuggestions('kb1', [oldFact, newWarning], {
    lookbackDays: 7,
    conflictSimilarity: 0.4,
    maxSuggestions: 10,
  }, now, new Set(['new-warning|old-fact'])).length, 0)

  // A newer fact that materially changes an older fact is also a conflict, and
  // such a pair must never be suggested for merge.
  const portOld = makeEntry({
    id: 'port-old',
    kind: 'fact',
    title: '服务端口',
    content: '生产环境服务端口使用 8080，部署后由健康检查确认状态。',
    updatedAt: now - 10 * DAY,
  })
  const portNew = makeEntry({
    id: 'port-new',
    kind: 'fact',
    title: '服务端口',
    content: '生产环境服务端口使用 9090，部署后由健康检查确认状态。',
    updatedAt: now - DAY,
  })
  const factConflict = buildConflictSuggestions('kb1', [portOld, portNew], {
    lookbackDays: 7,
    conflictSimilarity: 0.4,
    maxSuggestions: 10,
  }, now)
  assert.equal(factConflict.length, 1)
  assert.equal(factConflict[0].factId, 'port-old')
  assert.equal(factConflict[0].newerId, 'port-new')
  assert.equal(factConflict[0].newerKind, 'fact')
  assert.ok(factConflict[0].reasons.includes('数值或版本不一致'))
  assert.equal(buildMergeSuggestions('kb1', [portOld, portNew], { lookbackDays: 7, mergeSimilarity: 0.5, maxSuggestions: 10 }, now).length, 0)
})

test('DailyService writes a combined Markdown report and checks npm versions without installing', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'dsh-personal-kb-daily-'))
  const vaultDir = path.join(root, 'vault')
  const reportDir = path.join(root, 'reports')
  const installDir = path.join(root, 'install', '@deepseek-ai', 'dsh')
  mkdirSync(installDir, { recursive: true })
  writeFileSync(path.join(installDir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.3.0-rc.4' }), 'utf8')
  const now = new Date(2026, 11, 28, 10, 0, 0).getTime()
  let clock = new Date(2026, 9, 1, 10, 0, 0).getTime()
  const store = new KbStore('kb1', path.join(vaultDir, 'kb.sqlite'), { now: () => clock })
  t.after(() => {
    try {
      store.close()
    } catch {}
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  })
  const noAutoMerge = { minActiveConfidence: 0.65, mergeSimilarity: 1.01 }
  // Old stale entry.
  store.upsert({
    kind: 'fact',
    title: '旧猜测',
    content: '这是一条很久没有被召回的低置信度条目。',
    confidence: 0.4,
    tags: ['legacy'],
  }, noAutoMerge)
  // Old fact that will conflict with a new warning.
  store.upsert({
    kind: 'fact',
    title: '部署脚本默认配置',
    content: '部署脚本从 v1.2.3 开始默认设置 EXTRA_PROFILE 环境变量，并支持自动加载测试配置。',
    confidence: 0.86,
    tags: ['deploy'],
  }, noAutoMerge)
  clock = now
  store.upsert({
    kind: 'fact',
    title: '部署脚本变量',
    content: '部署脚本需要设置 EXTRA_PROFILE 环境变量来启用测试配置。',
    confidence: 0.8,
    tags: ['deploy'],
  }, noAutoMerge)
  store.upsert({
    kind: 'fact',
    title: '部署脚本环境变量',
    content: '部署脚本需要设置 EXTRA_PROFILE 环境变量来启用测试配置',
    confidence: 0.9,
    tags: ['deploy', 'env'],
  }, noAutoMerge)
  store.upsert({
    kind: 'warning',
    title: '部署脚本升级注意',
    content: '部署脚本从 v1.2.3 升级到 v1.3.0 后不再默认设置 EXTRA_PROFILE 环境变量，请改用 EXTRA_PROFILE_V2。',
    confidence: 0.8,
    tags: ['deploy'],
  }, noAutoMerge)
  store.upsert({
    kind: 'fact',
    title: '**[待审](https://example.com)** 线索',
    content: '构建缓存可能位于临时目录下的特殊文件夹中，需要进一步验证。',
    confidence: 0.3,
    tags: ['cache'],
  }, noAutoMerge)

  const config = resolveConfig({
    vaults: [{ id: 'kb1', path: vaultDir, match: [], default: true }],
    daily: {
      enabled: true,
      hour: 4,
      minute: 0,
      runOnStartupIfDue: false,
      reportDir,
      lookbackDays: 7,
      mergeSimilarity: 0.7,
      staleDays: 30,
      lowConfidence: 0.5,
      conflictSimilarity: 0.4,
      maxSuggestions: 10,
      checkVersions: true,
      watchPackages: ['@deepseek-ai/dsh', 'not-installed-pkg'],
      versionTimeoutMs: 5000,
    },
  })
  const router = new KbRouter(config.vaults)
  const fetched = []
  const fetchImpl = async (url) => {
    fetched.push(url)
    const isDsh = url.includes('dsh')
    return {
      ok: true,
      status: 200,
      async json() {
        return { version: isDsh ? '0.4.0-rc.1' : '1.2.0' }
      },
    }
  }
  let serviceNow = now
  const service = new DailyService({
    config,
    router,
    stores: new Map([['kb1', store]]),
    logger,
    now: () => serviceNow,
    fetchImpl,
    versionContext: { profileDirs: [], dshInstallDir: installDir },
  })
  const report = await service.run()
  assert.equal(report.date, localDateStamp(now))
  assert.equal(report.path, path.join(reportDir, '2026-12-28.md'))
  assert.equal(existsSync(report.path), true)
  assert.equal(report.summary.mergeSuggestions, 1)
  assert.equal(report.summary.staleSuggestions, 1)
  assert.ok(report.summary.conflictSuggestions >= 1)
  assert.equal(report.summary.pendingEntries, 2)
  assert.equal(report.summary.checkedPackages, 2)
  assert.equal(report.summary.updatesAvailable, 1)
  assert.equal(fetched.length, 2)
  const md = readFileSync(report.path, 'utf8')
  assert.match(md, /# 个人知识库每日检查报告 · 2026-12-28/)
  assert.match(md, /## 知识库 `kb1`/)
  assert.match(md, /### 待整合（高相似条目）/)
  assert.match(md, /### 待降权 \/ 待审/)
  assert.match(md, /### 可能过时/)
  assert.match(md, /### 待审池/)
  assert.match(md, /@deepseek-ai\/dsh.*0\.3\.0-rc\.4.*0\.4\.0-rc\.1.*未自动安装/)
  assert.match(md, /not-installed-pkg.*未找到本地安装版本/)
  assert.match(md, /不会自动合并、降权、删除知识条目/)
  assert.equal(md.includes('没有自动') || md.includes('不会静默安装'), true)
  assert.equal(md.includes('](https://example.com)'), false)
  assert.ok(md.includes('\\*\\*\\[待审\\]\\(https://example.com\\)\\*\\*'))
  assert.equal(store.getMeta().lastDailyAt, now)
  assert.deepEqual(service.latestReport()?.path, report.path)
  const marker = JSON.parse(readFileSync(path.join(reportDir, '.last-run.json'), 'utf8'))
  assert.equal(marker.at, now)
  assert.equal(marker.path, report.path)

  // Latest read is served from disk without rerunning network checks.
  const callCount = fetched.length
  const latest = service.latestReport()
  assert.equal(latest.markdown, md)
  assert.equal(fetched.length, callCount)

  // Running the same check again overwrites the day's report with a fresh timestamp but no duplicate files.
  serviceNow = now + 60_000
  const again = await service.run()
  assert.equal(again.path, report.path)
  assert.equal(existsSync(report.path), true)
})

test('installed version detection reads DSH install and linked profile dependencies', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'dsh-personal-kb-versions-'))
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))
  const dshDir = path.join(root, 'install', '@deepseek-ai', 'dsh')
  mkdirSync(dshDir, { recursive: true })
  writeFileSync(path.join(dshDir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.3.0-rc.4' }))
  const profileDir = path.join(root, 'profile')
  const linkedDir = path.join(root, 'my-plugin')
  mkdirSync(profileDir, { recursive: true })
  mkdirSync(linkedDir, { recursive: true })
  writeFileSync(path.join(linkedDir, 'package.json'), JSON.stringify({ name: 'my-plugin', version: '2.5.0' }))
  writeFileSync(path.join(profileDir, 'package.json'), JSON.stringify({ dependencies: { 'my-plugin': 'link:../my-plugin' } }))
  const context = { profileDirs: [profileDir], dshInstallDir: path.join(root, 'install', '@deepseek-ai', 'dsh') }
  assert.equal(detectInstalledVersion('@deepseek-ai/dsh', context), '0.3.0-rc.4')
  assert.equal(detectInstalledVersion('my-plugin', context), '2.5.0')
  assert.equal(detectInstalledVersion('missing-pkg', context), null)
})

test('daily schedule helpers target local 04:00 and catch up when due', () => {
  const at3 = new Date(2026, 11, 28, 3, 0, 0).getTime()
  const at5 = new Date(2026, 11, 28, 5, 0, 0).getTime()
  assert.equal(nextDailyTimestamp(at3, 4, 0), new Date(2026, 11, 28, 4, 0, 0).getTime())
  assert.equal(nextDailyTimestamp(at5, 4, 0), new Date(2026, 11, 29, 4, 0, 0).getTime())
  assert.equal(lastDailyDeadline(at3, 4, 0), new Date(2026, 11, 27, 4, 0, 0).getTime())
  assert.equal(lastDailyDeadline(at5, 4, 0), new Date(2026, 11, 28, 4, 0, 0).getTime())
})

test('DailyScheduler uses ctx.std.timer.timeout, runs once and reschedules the next local target', async (t) => {
  const reportDir = mkdtempSync(path.join(tmpdir(), 'dsh-personal-kb-scheduler-'))
  t.after(() => rmSync(reportDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))
  const scheduled = []
  const ctx = {
    std: {
      timer: {
        timeout(callback, delay) {
          scheduled.push({ callback, delay })
          return () => {}
        },
      },
    },
  }
  let clock = new Date(2026, 11, 28, 3, 0, 0).getTime()
  let runs = 0
  const daily = {
    reportDir,
    async run() {
      runs += 1
      return { date: '2026-12-28', path: path.join(reportDir, '2026-12-28.md'), markdown: '#', generatedAt: clock, summary: {} }
    },
  }
  const scheduler = new DailyScheduler({
    ctx,
    daily,
    config: { ...resolveConfig({}).daily, enabled: true, hour: 4, minute: 0, runOnStartupIfDue: false, reportDir },
    logger,
    now: () => clock,
  })
  scheduler.start()
  assert.equal(scheduled.length, 1)
  assert.equal(scheduled[0].delay, 3_600_000)

  clock = new Date(2026, 11, 28, 4, 0, 1).getTime()
  scheduled[0].callback()
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(runs, 1)
  assert.equal(scheduled.length, 2)
  assert.equal(scheduled[1].delay, new Date(2026, 11, 29, 4, 0, 0).getTime() - clock)
  await scheduler.dispose()
  assert.equal(scheduled.length, 2)
})
