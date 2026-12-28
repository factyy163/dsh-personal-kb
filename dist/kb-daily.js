import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { truncateCharacters } from './kb-distill.js';
import { DAY_MS, cosineSimilarity, detectContentConflict, entryTokenCounts } from './kb-store.js';
function pad2(value) {
    return String(value).padStart(2, '0');
}
export function localDateStamp(timestamp) {
    const date = new Date(timestamp);
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}
export function localDateTime(timestamp) {
    const date = new Date(timestamp);
    return `${localDateStamp(timestamp)} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}
export function parseSemver(input) {
    const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(input.trim());
    if (match === null)
        return null;
    return {
        numbers: [Number(match[1]), Number(match[2]), Number(match[3])],
        prerelease: match[4] === undefined || match[4] === '' ? [] : match[4].split('.'),
    };
}
/** SemVer precedence comparison (build metadata ignored). Returns null for invalid input. */
export function compareSemver(left, right) {
    const a = parseSemver(left);
    const b = parseSemver(right);
    if (a === null || b === null)
        return null;
    for (let i = 0; i < 3; i++) {
        if (a.numbers[i] !== b.numbers[i])
            return a.numbers[i] > b.numbers[i] ? 1 : -1;
    }
    if (a.prerelease.length === 0 && b.prerelease.length === 0)
        return 0;
    if (a.prerelease.length === 0)
        return 1;
    if (b.prerelease.length === 0)
        return -1;
    const length = Math.max(a.prerelease.length, b.prerelease.length);
    for (let i = 0; i < length; i++) {
        const x = a.prerelease[i];
        const y = b.prerelease[i];
        if (x === undefined)
            return -1;
        if (y === undefined)
            return 1;
        if (x === y)
            continue;
        const xNumeric = /^\d+$/.test(x);
        const yNumeric = /^\d+$/.test(y);
        if (xNumeric && yNumeric)
            return Number(x) > Number(y) ? 1 : -1;
        if (xNumeric)
            return -1;
        if (yNumeric)
            return 1;
        return x > y ? 1 : -1;
    }
    return 0;
}
function defaultVersionContext() {
    const env = process.env;
    const home = env.DSH_HOME && env.DSH_HOME !== '' ? env.DSH_HOME : path.join(homedir(), '.dsh');
    const profileDirs = [];
    if (env.DSH_PROFILE_DIR)
        profileDirs.push(env.DSH_PROFILE_DIR);
    if (env.DSH_PROFILE)
        profileDirs.push(path.join(home, 'profiles', env.DSH_PROFILE));
    // Desktop's Host process does not necessarily inherit CLI environment
    // variables such as DSH_PROFILE_DIR/DSH_INSTALL_DIR. Discover the profile and
    // installation from the filesystem so a scheduled report in the UI still
    // compares against installed versions.
    const profilesRoot = path.join(home, 'profiles');
    const discovered = [];
    try {
        for (const entry of readdirSync(profilesRoot, { withFileTypes: true })) {
            if (!entry.isDirectory())
                continue;
            const candidate = path.join(profilesRoot, entry.name);
            if (existsSync(path.join(candidate, 'package.json')))
                discovered.push(candidate);
        }
    }
    catch {
        // No profiles directory (for example a bare CLI launch): keep env-derived paths.
    }
    // Prefer the profile that owns this plugin, even when several profiles exist.
    discovered.sort((left, right) => {
        const score = (dir) => (existsSync(path.join(dir, 'node_modules', 'dsh-personal-kb')) ? 0 : 1);
        return score(left) - score(right) || left.localeCompare(right);
    });
    profileDirs.push(...discovered);
    const installCandidates = [];
    if (env.DSH_INSTALL_DIR)
        installCandidates.push(env.DSH_INSTALL_DIR);
    const resources = process.resourcesPath;
    if (typeof resources === 'string' && resources !== '') {
        installCandidates.push(path.join(resources, 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh'));
        installCandidates.push(path.join(resources, 'app', 'dsh', 'node_modules', '@deepseek-ai', 'dsh'));
    }
    const executableDir = path.dirname(process.execPath);
    installCandidates.push(path.join(executableDir, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh'));
    installCandidates.push(path.join(executableDir, 'resources', 'app', 'dsh', 'node_modules', '@deepseek-ai', 'dsh'));
    const dshInstallDir = installCandidates.find(candidate => readPackageVersion(candidate) !== null) ?? null;
    return {
        profileDirs: [...new Set(profileDirs)],
        dshInstallDir,
    };
}
function readPackageVersion(directory) {
    try {
        const manifest = JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8'));
        return typeof manifest.version === 'string' && manifest.version !== '' ? manifest.version : null;
    }
    catch {
        return null;
    }
}
/** Best-effort local version lookup for the running DSH and profile-installed packages. */
export function detectInstalledVersion(packageName, context) {
    if (context.dshInstallDir) {
        if (packageName === '@deepseek-ai/dsh') {
            const version = readPackageVersion(context.dshInstallDir);
            if (version !== null)
                return version;
        }
        else if (packageName.startsWith('@deepseek-ai/')) {
            const folder = packageName.slice('@deepseek-ai/'.length);
            if (!folder.includes('/')) {
                const version = readPackageVersion(path.resolve(context.dshInstallDir, '..', folder));
                if (version !== null)
                    return version;
            }
        }
    }
    for (const profileDir of context.profileDirs ?? []) {
        try {
            const manifest = JSON.parse(readFileSync(path.join(profileDir, 'package.json'), 'utf8'));
            const spec = manifest.dependencies?.[packageName] ?? manifest.devDependencies?.[packageName];
            if (typeof spec === 'string' && (spec.startsWith('link:') || spec.startsWith('file:'))) {
                const target = path.resolve(profileDir, spec.slice(5));
                const version = readPackageVersion(target);
                if (version !== null)
                    return version;
            }
        }
        catch {
            // Try node_modules below.
        }
        const version = readPackageVersion(path.join(profileDir, 'node_modules', ...packageName.split('/')));
        if (version !== null)
            return version;
    }
    return null;
}
async function fetchLatestVersion(packageName, fetchImpl, timeoutMs, outerSignal) {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = outerSignal === undefined ? timeoutSignal : AbortSignal.any([outerSignal, timeoutSignal]);
    const url = `https://registry.npmjs.org/${encodeURIComponent(packageName)}/latest`;
    const response = await fetchImpl(url, {
        headers: { accept: 'application/json', 'user-agent': 'dsh-personal-kb/0.1.1' },
        signal,
    });
    if (!response.ok)
        throw new Error(`registry returned HTTP ${response.status}`);
    const data = await response.json();
    if (typeof data.version !== 'string' || data.version.trim() === '')
        throw new Error('registry response had no version');
    return data.version;
}
export async function checkPackageVersions(packages, context, fetchImpl, timeoutMs, signal) {
    const unique = [...new Set(packages)];
    return Promise.all(unique.map(async (packageName) => {
        const current = detectInstalledVersion(packageName, context);
        try {
            if (signal?.aborted)
                throw signal.reason ?? new Error('aborted');
            const latest = await fetchLatestVersion(packageName, fetchImpl, timeoutMs, signal);
            if (signal?.aborted)
                throw signal.reason ?? new Error('aborted');
            if (current === null)
                return { package: packageName, current, latest, status: 'unknown-current' };
            const comparison = compareSemver(latest, current);
            if (comparison === null) {
                return { package: packageName, current, latest, status: 'error', error: `无法比较版本 "${current}" 与 "${latest}"` };
            }
            return {
                package: packageName,
                current,
                latest,
                status: comparison > 0 ? 'update-available' : 'up-to-date',
            };
        }
        catch (error) {
            const message = error instanceof Error
                ? (error.name === 'TimeoutError' || error.name === 'AbortError') && !(signal?.aborted === true)
                    ? '请求超时'
                    : error.message
                : String(error);
            return { package: packageName, current, latest: null, status: 'error', error: message };
        }
    }));
}
function pairKey(a, b) {
    return a < b ? `${a}|${b}` : `${b}|${a}`;
}
function keepPreference(a, b) {
    return (a.confidence - b.confidence)
        || (a.evidenceCount - b.evidenceCount)
        || (a.recalledCount - b.recalledCount)
        || (a.updatedAt - b.updatedAt)
        || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
}
export function buildMergeSuggestions(vaultId, active, config, now) {
    const cutoff = now - config.lookbackDays * DAY_MS;
    const recent = active.filter(entry => entry.updatedAt >= cutoff);
    if (recent.length === 0)
        return [];
    const counts = new Map(active.map(entry => [entry.id, entryTokenCounts(entry)]));
    const seen = new Set();
    const suggestions = [];
    for (const a of recent) {
        const aCounts = counts.get(a.id);
        for (const b of active) {
            if (a.id === b.id)
                continue;
            if (a.kind !== b.kind)
                continue;
            const key = pairKey(a.id, b.id);
            if (seen.has(key))
                continue;
            seen.add(key);
            const bCounts = counts.get(b.id);
            const similarity = cosineSimilarity(aCounts, bCounts);
            if (similarity < config.mergeSimilarity)
                continue;
            if (detectContentConflict(a.content, b.content).length > 0
                || detectContentConflict(b.content, a.content).length > 0)
                continue;
            const keep = keepPreference(a, b) >= 0 ? a : b;
            const merge = keep.id === a.id ? b : a;
            suggestions.push({
                vaultId,
                aId: a.id,
                aTitle: a.title,
                aKind: a.kind,
                aConfidence: a.confidence,
                bId: b.id,
                bTitle: b.title,
                bKind: b.kind,
                bConfidence: b.confidence,
                similarity: Math.round(similarity * 1000) / 1000,
                keepId: keep.id,
                mergeId: merge.id,
            });
        }
    }
    return suggestions
        .sort((x, y) => y.similarity - x.similarity || pairKey(x.aId, x.bId).localeCompare(pairKey(y.aId, y.bId)))
        .slice(0, config.maxSuggestions);
}
export function buildStaleSuggestions(vaultId, entries, config, now) {
    const cutoff = now - config.staleDays * DAY_MS;
    return entries
        .filter(entry => entry.recalledCount === 0 && entry.confidence < config.lowConfidence && entry.updatedAt < cutoff)
        .map(entry => ({
        vaultId,
        id: entry.id,
        title: entry.title,
        kind: entry.kind,
        status: entry.status,
        confidence: entry.confidence,
        updatedAt: entry.updatedAt,
        daysSinceUpdate: Math.floor((now - entry.updatedAt) / DAY_MS),
    }))
        .sort((a, b) => a.confidence - b.confidence || a.updatedAt - b.updatedAt)
        .slice(0, config.maxSuggestions);
}
export function buildConflictSuggestions(vaultId, active, config, now, skipPairs = new Set()) {
    const cutoff = now - config.lookbackDays * DAY_MS;
    // A newer fact may itself supersede an older fact; warnings and procedures
    // remain the other main sources of correction.
    const newer = active.filter(entry => (entry.kind === 'fact' || entry.kind === 'warning' || entry.kind === 'procedure')
        && entry.updatedAt >= cutoff);
    const facts = active.filter(entry => entry.kind === 'fact');
    if (newer.length === 0 || facts.length === 0)
        return [];
    const counts = new Map(active.map(entry => [entry.id, entryTokenCounts(entry)]));
    const seen = new Set();
    const suggestions = [];
    for (const w of newer) {
        const wCounts = counts.get(w.id);
        for (const fact of facts) {
            if (fact.id === w.id || fact.updatedAt > w.updatedAt)
                continue;
            const pair = pairKey(fact.id, w.id);
            if (seen.has(pair) || skipPairs.has(pair))
                continue;
            seen.add(pair);
            const similarity = cosineSimilarity(wCounts, counts.get(fact.id));
            if (similarity < config.conflictSimilarity)
                continue;
            const reasons = detectContentConflict(fact.content, w.content);
            if (reasons.length === 0)
                continue;
            suggestions.push({
                vaultId,
                factId: fact.id,
                factTitle: fact.title,
                newerId: w.id,
                newerTitle: w.title,
                newerKind: w.kind,
                similarity: Math.round(similarity * 1000) / 1000,
                reasons,
            });
        }
    }
    return suggestions
        .sort((a, b) => b.similarity - a.similarity || pairKey(a.factId, a.newerId).localeCompare(pairKey(b.factId, b.newerId)))
        .slice(0, config.maxSuggestions);
}
function escapeMarkdown(value) {
    return value.replace(/[\\`*_[\]()<>#|!~]/g, character => `\\${character}`);
}
/** Plain report text: collapse whitespace and neutralize inline Markdown/HTML. */
function mdText(value, max = 100) {
    const compact = value.replace(/\s+/g, ' ').trim();
    return escapeMarkdown(truncateCharacters(compact, max));
}
/** Backtick code span content: backslashes stay literal, so only backticks are neutralized. */
function mdCode(value, max = 100) {
    return truncateCharacters(value.replace(/\s+/g, ' ').trim().replace(/`/g, "'"), max);
}
function shortId(id) {
    return id.length <= 12 ? id : id.slice(0, 8);
}
function renderVaultSection(vaultId, vaultPath, store, config, now) {
    const activeEntries = store.listEntries({ status: 'active' });
    const pendingEntries = store.listEntries({ status: 'pending' });
    const cutoff = now - config.lookbackDays * DAY_MS;
    const recentCount = activeEntries.filter(entry => entry.updatedAt >= cutoff).length;
    const merge = buildMergeSuggestions(vaultId, activeEntries, config, now);
    const stale = buildStaleSuggestions(vaultId, [...activeEntries, ...pendingEntries], config, now);
    const skipPairs = new Set(merge.map(item => pairKey(item.aId, item.bId)));
    const conflict = buildConflictSuggestions(vaultId, activeEntries, config, now, skipPairs);
    const lines = [];
    lines.push(`## 知识库 \`${mdCode(vaultId, 64)}\``);
    lines.push('');
    lines.push(`- 路径：\`${mdCode(vaultPath, 200)}\``);
    lines.push(`- 活跃条目：${activeEntries.length}；待审条目：${pendingEntries.length}；近 ${config.lookbackDays} 天更新：${recentCount}`);
    lines.push('');
    lines.push('### 待整合（高相似条目）');
    lines.push('');
    if (merge.length === 0)
        lines.push('- 无');
    for (const item of merge) {
        lines.push(`- 相似度 ${item.similarity.toFixed(2)}：\`${shortId(item.aId)}\` **${mdText(item.aTitle)}**`
            + `（${item.aKind}, ${item.aConfidence.toFixed(2)}）↔ \`${shortId(item.bId)}\` **${mdText(item.bTitle)}**`
            + `（${item.bKind}, ${item.bConfidence.toFixed(2)}）— 建议核对后合并，优先保留 \`${shortId(item.keepId)}\`。`);
    }
    lines.push('');
    lines.push('### 待降权 / 待审');
    lines.push('');
    if (stale.length === 0)
        lines.push('- 无');
    for (const item of stale) {
        const advice = item.status === 'active'
            ? '建议降权或移入待审池。'
            : '已在待审池中停留较久，建议复核、补充证据或清理。';
        lines.push(`- \`${shortId(item.id)}\` **${mdText(item.title)}**（${item.kind}, 置信度 ${item.confidence.toFixed(2)}）`
            + `— 从未被召回，已 ${item.daysSinceUpdate} 天未更新；${advice}`);
    }
    lines.push('');
    lines.push('### 可能过时');
    lines.push('');
    if (conflict.length === 0)
        lines.push('- 无');
    for (const item of conflict) {
        lines.push(`- fact \`${shortId(item.factId)}\` **${mdText(item.factTitle)}** 可能与较新的 `
            + `${item.newerKind} \`${shortId(item.newerId)}\` **${mdText(item.newerTitle)}** 冲突`
            + `（相似度 ${item.similarity.toFixed(2)}；${item.reasons.join('、')}）— 建议核对并更新旧 fact。`);
    }
    lines.push('');
    lines.push('### 待审池');
    lines.push('');
    if (pendingEntries.length === 0)
        lines.push('- 无');
    for (const entry of pendingEntries.slice(0, config.maxSuggestions)) {
        lines.push(`- \`${shortId(entry.id)}\` **${mdText(entry.title)}**（${entry.kind}, 置信度 ${entry.confidence.toFixed(2)}）— 尚未进入自动召回。`);
    }
    if (pendingEntries.length > config.maxSuggestions) {
        lines.push(`- …另有 ${pendingEntries.length - config.maxSuggestions} 条待审条目未列出。`);
    }
    lines.push('');
    return {
        markdown: lines.join('\n'),
        active: activeEntries.length,
        pending: pendingEntries.length,
        merge: merge.length,
        stale: stale.length,
        conflict: conflict.length,
    };
}
function renderVersionSection(updates, enabled) {
    const lines = ['## 插件与依赖更新', ''];
    if (!enabled) {
        lines.push('- 已关闭版本检查（`daily.checkVersions: false`）。');
        return lines.join('\n');
    }
    if (updates.length === 0) {
        lines.push('- 未配置 `daily.watchPackages`，没有需要检查的包。');
        return lines.join('\n');
    }
    for (const update of updates) {
        if (update.status === 'error') {
            lines.push(`- \`${mdCode(update.package)}\`：检查失败（${mdText(update.error ?? '未知错误', 180)}）`);
        }
        else if (update.status === 'unknown-current') {
            lines.push(`- \`${update.package}\`：npm 最新 ${update.latest}；未找到本地安装版本`);
        }
        else if (update.status === 'update-available') {
            lines.push(`- \`${update.package}\`：已安装 ${update.current} → npm 最新 ${update.latest}（有可用更新，未自动安装）`);
        }
        else {
            lines.push(`- \`${update.package}\`：已安装 ${update.current}，已是最新（${update.latest}）`);
        }
    }
    lines.push('', '> 版本检查只读 npm registry；本插件不会静默安装或升级任何包，是否升级由你决定。');
    return lines.join('\n');
}
function renderArchiveSection(stores, now) {
    const since = now - 7 * DAY_MS;
    const runs = [...stores.values()].flatMap(store => store.listRecentDistillRuns(100)).filter(run => run.startedAt >= since);
    const failures = runs.filter(run => run.state === 'failed');
    const success = runs.filter(run => run.state === 'success').length;
    const lines = ['## 归档沉淀动态（近 7 天）', ''];
    lines.push(`- 成功：${success} 次；失败：${failures.length} 次。`);
    for (const failure of failures.slice(0, 10)) {
        lines.push(`- \`${shortId(failure.sessionId)}\` → \`${mdCode(failure.vaultId)}\`：失败（${mdText(failure.error ?? '未知错误', 180)}）；失败时会话已尝试恢复显示。`);
    }
    return { markdown: lines.join('\n'), success, failed: failures.length };
}
function atomicWrite(filePath, content) {
    const temp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    try {
        writeFileSync(temp, content, 'utf8');
        renameSync(temp, filePath);
    }
    catch (error) {
        try {
            unlinkSync(temp);
        }
        catch {
            // Keep the original error.
        }
        throw error;
    }
}
function readJsonFile(filePath) {
    try {
        return JSON.parse(readFileSync(filePath, 'utf8'));
    }
    catch {
        return undefined;
    }
}
export class DailyService {
    config;
    stores;
    logger;
    now;
    fetchImpl;
    versionContext;
    inFlight;
    reportDir;
    constructor(deps) {
        this.config = deps.config;
        this.stores = deps.stores;
        this.logger = deps.logger;
        this.now = deps.now ?? Date.now;
        this.fetchImpl = deps.fetchImpl ?? globalThis.fetch;
        this.versionContext = deps.versionContext ?? defaultVersionContext();
        this.reportDir = deps.config.daily.reportDir;
    }
    /** Run one check across every configured vault and write the Markdown report. */
    run(options = {}) {
        if (this.inFlight !== undefined)
            return this.inFlight;
        const task = this.execute(options).finally(() => {
            this.inFlight = undefined;
        });
        this.inFlight = task;
        return task;
    }
    async execute(options) {
        const signal = options.signal;
        if (signal?.aborted)
            throw signal.reason ?? new Error('daily check aborted');
        const now = this.now();
        const date = localDateStamp(now);
        const daily = this.config.daily;
        const generatedAtText = localDateTime(now);
        const sectionBlocks = [];
        let totalActive = 0;
        let totalPending = 0;
        let totalMerge = 0;
        let totalStale = 0;
        let totalConflict = 0;
        const errors = [];
        for (const vault of this.config.vaults) {
            if (signal?.aborted)
                throw signal.reason ?? new Error('daily check aborted');
            const store = this.stores.get(vault.id);
            if (store === undefined)
                continue;
            try {
                const section = renderVaultSection(vault.id, vault.path, store, daily, now);
                totalActive += section.active;
                totalPending += section.pending;
                totalMerge += section.merge;
                totalStale += section.stale;
                totalConflict += section.conflict;
                sectionBlocks.push(section.markdown);
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                errors.push(`vault ${vault.id}: ${message}`);
                this.logger.warn(`personal-kb: daily vault check failed for ${vault.id}: ${message}`);
                sectionBlocks.push(`## 知识库 \`${mdCode(vault.id, 64)}\`\n\n- 检查失败：${mdText(message, 240)}\n`);
            }
        }
        let updates = [];
        if (daily.checkVersions && daily.watchPackages.length > 0) {
            updates = await checkPackageVersions(daily.watchPackages, this.versionContext, this.fetchImpl, daily.versionTimeoutMs, signal);
            for (const update of updates) {
                if (update.status === 'error')
                    errors.push(`${update.package}: ${update.error ?? 'version check failed'}`);
            }
        }
        if (signal?.aborted)
            throw signal.reason ?? new Error('daily check aborted');
        const updatesAvailable = updates.filter(update => update.status === 'update-available').length;
        const archive = renderArchiveSection(this.stores, now);
        const versionSection = renderVersionSection(updates, daily.checkVersions);
        const overview = [
            `# 个人知识库每日检查报告 · ${date}`,
            '',
            `生成时间：${generatedAtText}`,
            '',
            '> 本报告只提供建议：不会自动合并、降权、删除知识条目，也不会静默安装任何更新。是否采纳由你决定。',
            '',
            '## 今日概览',
            '',
            `- 知识库：${this.config.vaults.length} 个；活跃条目 ${totalActive} 条；待审条 ${totalPending} 条`,
            `- 待整合建议 ${totalMerge} 条；待降权/待审建议 ${totalStale} 条；可能过时 ${totalConflict} 条`,
            `- 检查 ${updates.length} 个包，${updatesAvailable} 个有可用更新`,
            `- 近 7 天归档沉淀：成功 ${archive.success} 次；失败 ${archive.failed} 次`,
            ...(errors.length > 0 ? [`- 本次检查记录到 ${errors.length} 个错误，详见各节。`] : []),
            '',
        ].join('\n');
        const markdown = `${overview}\n${sectionBlocks.join('\n')}\n${versionSection}\n\n${archive.markdown}\n`;
        mkdirSync(daily.reportDir, { recursive: true });
        const filePath = path.join(daily.reportDir, `${date}.md`);
        atomicWrite(filePath, markdown);
        atomicWrite(path.join(daily.reportDir, '.last-run.json'), JSON.stringify({
            at: now,
            date,
            path: filePath,
            generatedAt: now,
        }, null, 2));
        for (const store of this.stores.values()) {
            try {
                store.markDaily(now);
            }
            catch (error) {
                this.logger.warn(`personal-kb: could not store daily timestamp: ${error instanceof Error ? error.message : String(error)}`);
            }
        }
        this.logger.info(`personal-kb: daily report ${filePath} written (merge=${totalMerge}, stale=${totalStale}, conflict=${totalConflict}, updates=${updatesAvailable})`);
        return {
            date,
            path: filePath,
            markdown,
            generatedAt: now,
            summary: {
                vaultCount: this.config.vaults.length,
                activeEntries: totalActive,
                pendingEntries: totalPending,
                mergeSuggestions: totalMerge,
                staleSuggestions: totalStale,
                conflictSuggestions: totalConflict,
                checkedPackages: updates.length,
                updatesAvailable,
                distillRunsSuccess: archive.success,
                distillRunsFailed: archive.failed,
            },
        };
    }
    /** Most recent report already on disk, if one exists. */
    latestReport() {
        const marker = readJsonFile(path.join(this.reportDir, '.last-run.json'));
        if (marker !== undefined && typeof marker.path === 'string' && existsSync(marker.path)) {
            try {
                const markdown = readFileSync(marker.path, 'utf8');
                const date = typeof marker.date === 'string' ? marker.date : path.basename(marker.path, '.md');
                return {
                    date,
                    path: marker.path,
                    markdown,
                    ...(typeof marker.generatedAt === 'number' ? { generatedAt: marker.generatedAt } : {}),
                };
            }
            catch {
                // Fall through to directory scanning.
            }
        }
        try {
            const files = readdirSync(this.reportDir)
                .filter(name => /^\d{4}-\d{2}-\d{2}\.md$/.test(name))
                .sort()
                .reverse();
            const first = files[0];
            if (first === undefined)
                return undefined;
            const filePath = path.join(this.reportDir, first);
            return { date: first.slice(0, -3), path: filePath, markdown: readFileSync(filePath, 'utf8') };
        }
        catch {
            return undefined;
        }
    }
}
export function nextDailyTimestamp(now, hour, minute) {
    const next = new Date(now);
    next.setHours(hour, minute, 0, 0);
    if (next.getTime() <= now)
        next.setDate(next.getDate() + 1);
    return next.getTime();
}
export function lastDailyDeadline(now, hour, minute) {
    const previous = new Date(now);
    previous.setHours(hour, minute, 0, 0);
    if (previous.getTime() > now)
        previous.setDate(previous.getDate() - 1);
    return previous.getTime();
}
/**
 * Local-time daily scheduler. Uses `ctx.std.timer.timeout` and recomputes the next
 * local target after each run, so a 04:00 check stays at 04:00 across DST
 * changes (a fixed interval would drift). Missing a run while DSH was closed is
 * caught up once shortly after startup when `runOnStartupIfDue` is true.
 */
export class DailyScheduler {
    ctx;
    daily;
    config;
    logger;
    now;
    timerDispose;
    disposed = false;
    running;
    controller;
    constructor(deps) {
        this.ctx = deps.ctx;
        this.daily = deps.daily;
        this.config = deps.config;
        this.logger = deps.logger;
        this.now = deps.now ?? Date.now;
    }
    start() {
        if (this.disposed || !this.config.enabled)
            return;
        const now = this.now();
        const marker = readJsonFile(path.join(this.daily.reportDir, '.last-run.json'));
        const lastRun = typeof marker?.at === 'number' ? marker.at : 0;
        const due = lastDailyDeadline(now, this.config.hour, this.config.minute);
        if (this.config.runOnStartupIfDue && lastRun < due) {
            this.schedule(1500);
        }
        else {
            const next = nextDailyTimestamp(now, this.config.hour, this.config.minute);
            this.schedule(Math.max(1000, next - now));
        }
    }
    schedule(delayMs) {
        if (this.disposed)
            return;
        this.timerDispose?.();
        this.timerDispose = this.ctx.std.timer.timeout(() => {
            this.timerDispose = undefined;
            void this.tick();
        }, Math.max(0, Math.floor(delayMs)));
    }
    async tick() {
        if (this.disposed)
            return;
        if (this.running !== undefined) {
            this.schedule(5000);
            return;
        }
        const controller = new AbortController();
        this.controller = controller;
        const running = this.daily.run({ signal: controller.signal })
            .catch((error) => {
            this.logger.warn(`personal-kb: scheduled daily check failed: ${error instanceof Error ? error.message : String(error)}`);
        })
            .finally(() => {
            this.running = undefined;
            this.controller = undefined;
            if (!this.disposed) {
                const now = this.now();
                const next = nextDailyTimestamp(now, this.config.hour, this.config.minute);
                this.schedule(Math.max(1000, next - now));
            }
        });
        this.running = running;
        await running;
    }
    async dispose() {
        if (this.disposed)
            return;
        this.disposed = true;
        this.timerDispose?.();
        this.timerDispose = undefined;
        this.controller?.abort(new Error('personal-kb plugin unloading'));
        await Promise.allSettled(this.running === undefined ? [] : [this.running]);
    }
}
//# sourceMappingURL=kb-daily.js.map