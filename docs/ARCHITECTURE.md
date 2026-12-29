# dsh-personal-kb 架构与实现说明

本文档记录实际实现（不是最初设计稿的逐字复刻），面向维护者和需要审计数据流的使用者。运行目标为 DeepSeek Harness `0.4.0-rc.1` / Cordis `4.3.0`。0.2.0 起已移除每日检查及定时器依赖。

## 1. 设计目标与对原方案的修正

原方案的五模块 + 数据层划分保留：

| 原方案模块 | 实现文件 | 说明 |
|---|---|---|
| `kb-router.ts` | `src/kb-router.ts` | 工作区覆盖 + 最长前缀路由 + 会话级 pin |
| `kb-workspace-routes.ts` | `src/kb-workspace-routes.ts` | 工作区 → 知识库映射文件、成员归属、RPC 适配器 |
| `kb-store.ts` | `src/kb-store.ts` | `node:sqlite` + FTS5 + 事务、搜索、合并、状态表、条目修正/删除与 `onChange` 变更通知 |
| `kb-summary.ts` | `src/kb-summary.ts` | 每库 `summary.md` 自动生成与原子写入、查看快照、条目修正/删除校验、Markdown/JSON 导出与目录安全路径 |
| `kb-distill.ts` | `src/kb-distill.ts` | LLM 结构化抽取、规则回退、JSON 校验、去重应用、`follow`/`fixed` 模型来源解析 |
| `kb-recall.ts` | `src/kb-recall.ts` | pre-step 检索缓存 + 同步 context 注入 |
| `kb-lifecycle.ts` | `src/kb-lifecycle.ts` | 归档 → 沉淀 → 保持隐藏/失败恢复的状态机 |
| `tools.ts` | `src/tools.ts` | `kb_search` / `kb_add` |
| `config.ts` | `src/config.ts` | Schemastery 配置 schema + 跨字段解析（含 `distill.modelMode` 推断与校验） |
| `kb-model-catalog.ts` | `src/kb-model-catalog.ts` | 设置页模型目录投影：`modelController.catalog()` 优先、`llm` 回退、默认选择（保留 `reasoning.efforts` 元数据，供 `models` RPC 与推理等级下拉） |
| `kb-settings.ts` | `src/kb-settings.ts` | Client 设置面板、工作区选择与知识库查看/导出的 owner-only Connection RPC（`read`/`save`/`models`/`workspace-*`/`vault-*`）、跨字段校验、configEditor 写入 |
| `index.ts` | `src/index.ts` | Host 入口、依赖注入、lifecycle 注册 |
| `client/index.tsx` | `dist/client.js`（经 `scripts/build-client.mjs`） | Client 设置面板（含模型来源/模型目录/推理等级选择器、知识库查看/修正/导出面板）、工作区知识库设置页与工作区右键菜单 |

对最初设计中 API 假设的修正（均以运行中源码/类型核对为准）：

1. **`session/disposed` 不是归档事件。** `dsh-session-store` 在会话离开 store 时派发它；`dsh-api-session-controller` 用它发 `api-session/removed`。归档不会因为用户点击归档而必然产生该事件，反而可能在切换/销毁时产生。本插件只用它清理缓存与路由 pin，归档触发改为 `workspace/session-archived`。
2. **归档接口。** `storageDomain` 不用来直接写 `archivedSessionIds`；当前 `workspaceRegistry.archiveSession()` / `unarchiveSession()` 是官方公开接口。`archiveSession` 在持久化归档集合之后才在写队列内派发 `workspace/session-archived`。因此“先沉淀后隐藏”通过失败补偿（失败即 `unarchiveSession`）和持久化 `queued` 标记实现，详见 §5。
3. **注入时机。** `systemPrompt.assemble()` 在 `agent/pre-step` 之前执行；只有 `refreshContext()` 在 pre-step 之后再次调用已注册 `systemPrompt.context()` 的 `text()`。本插件在 pre-step 写缓存，context 回调只读缓存；这样当轮输入得到当轮召回。`systemPrompt.context` 的结果由 agent loop 作为 **runtime-context 用户角色快照** 写入会话，而不是 system 角色消息；这符合 0.4.0-rc.1 官方契约。
4. **不依赖定时器。** 0.2.0 移除了每日检查（`src/kb-daily.ts`、`DailyScheduler`、`kb_daily_report` 工具与 `daily` 配置段），`inject` 不再声明 `std:timer`，也不再依赖 `@deepseek-ai/cordis-plugin-timer`。旧配置中残留的 `daily` 字段会被加载器忽略；Client 保存设置时会把该字段从 profile 配置中删除。
5. **LLM 调用与模型来源。** 用 `ctx.get('llm')`（可选服务）调用 `llm.stream(GenerateOptions)`。0.2.0 引入显式 `distill.modelMode`：`follow`（默认）从会话快照读取最后一次 `request/header` 的 provider/model，会话没有任何请求记录时回退 DSH 默认模型（`ctx.get('agentDefaultModel').currentSelection()`）；`fixed` 只使用 `distill.provider`/`distill.model`。旧配置缺少 `modelMode` 时按 provider/model 是否都已填写推断为 `fixed`/`follow`（两者都非空才视为 `fixed`，否则 `follow`），保持兼容。不注入 `llm`，这样没有 LLM 的 profile 仍可加载（rule/auto 回退）。
6. **读取会话。** 不直接解析 JSONL 文件，而是调用 `ctx.sessionQuery.readSession(sessionId)`；它统一处理 live/persisted 优先级、zstd 解压和回放校验，返回 `SessionLogSnapshot`。所需包为 DSH 0.4.0-rc.1 自带。
7. **设置页模型目录。** 与对话模型选择器同源：优先 `ctx.get('modelController').catalog()`；该服务缺失、返回形状不符或调用失败时回退到可选 `llm` 服务的 `listProviders()`/`listModels()`/`resolveModelInfo()`；默认选择同样读取 `agentDefaultModel.currentSelection()`。两者都不可用时 `models` RPC 返回 `personal-kb/models-unavailable`。模型目录读取独立于配置读写，失败不会阻塞设置页。

## 2. 模块关系与数据流

```text
                 ┌──────────────────────────────┐
                 │  index.ts (apply / inject)   │
                 └───────┬───────┬──────┬───────┘
                         │       │      │
              ┌──────────▼─┐ ┌───▼──┐ ┌─▼────────┐
              │ KbRouter   │ │Config│ │ tools.ts │
              └─────┬──────┘ └──────┘ └────┬─────┘
                 │ route               │ kb_search / kb_add
      ┌─────────────▼──────────┐          │
      │  Map<vaultId, KbStore> │◄─────────┘
      └───┬───────────┬────────┘
          │           │
  ┌───────▼──────┐ ┌──▼───────────────┐
  │ kb-recall.ts │ │ kb-lifecycle.ts  │
  │ pre-step →   │ │ archive event →  │
  │ cache → ctx  │ │ queue → distill  │
  └──────────────┘ └──┬───────────────┘
                      │
                 ┌────▼─────────────┐
                 │ kb-distill.ts    │
                 │ LLM / rule →     │
                 │ candidates → store│
                 └──────────────────┘
```

运行时只有内存中的 `Map<vaultId, KbStore>` 与每个会话的召回缓存；知识条目的权威持久状态在 SQLite 中，`summary.md` 与 `exports/` 是派生的本地文件。`VaultSummaryService` 持有同一组 `KbStore` 引用并负责摘要、查看/修正与导出；`KbStore` 的知识/元数据写操作通过 `onChange` 回调触发摘要刷新。设置页的模型目录由 `kb-settings.ts` 通过 `kb-model-catalog.ts` 读取（`modelController.catalog()` 优先、`llm` 回退），只用于填充固定模型下拉，不参与蒸馏或召回数据流。

## 3. 路由（`KbRouter`）

- 配置解析阶段（`resolveConfig`）把 `~` 展开、`path.resolve`，校验知识库名称（`[\p{L}\p{N}][\p{L}\p{N}._-]{0,63}`：支持中文等 Unicode 字母/数字，`.`、`_`、`-`，最多 64 个字符）、路径唯一、默认库至多一个、区间与布尔字段。
- 构造时把每个 `match` 前缀归一化（Windows 小写、去尾部多余分隔符），保存 `(vault, prefix, length)`。
- `resolve(cwd)`：对每个前缀执行 `containsPath(candidate, prefix)`，即 `candidate === prefix` 或在边界 `prefix + sep` 内；取 `prefix.length` 最长者；未命中返回 `defaultVault`；`cwd` 为空/空白直接返回 `null`，不猜默认库。
- **工作区选择优先**：`resolveForSession(sessionId, cwd)` 先由 `workspaceOf(sessionId)` 找到工作区，再由 `getWorkspaceVault(workspaceId)` 取该工作区的选择；若指向的 vault 仍存在，则写入/更新 pin（同时记录 `routeWorkspaces`）并直接返回，即使 `cwd` 缺失也生效。工作区选择的优先级高于路径前缀、默认库和已有 pin。
- **工作区无知识库**：工作区存在但 `getWorkspaceVault` 返回 `undefined`（未选择或映射悬空/已删除）时，清除该会话的旧 pin 并返回 `null`，不回退到路径前缀、默认库或旧 pin。`hasWorkspace(sessionId)` 供工具、召回与归档区分“工作区明确无库”和“未归属工作区的冷会话”。
- 会话 pin：未归属任何工作区的会话先查 `sessionRoutes`，有 pin 且对应 vault 仍存在则直接返回；否则按 `cwd` 解析并写入 `{sessionId, vaultId, cwd, resolvedAt}`。工作区选择变化时 `invalidateWorkspace(workspaceId)` 清除该工作区的 pin，使下一次解析按新选择或无知识库重新路由；解析发现工作区无选择时也会清除 stale pin。这保证同一会话后续检索/工具/归档不会读到另一个项目的库，同时允许用户切换工作区知识库后及时生效。
- `session/disposed` 或显式 `forgetSession` 删除 pin；归档回调优先复用 pin，找不到再查 live `ctx.sessions` 或 `workspaceRegistry.getSessionHeaders()` 的 `cwd` 解析。

### 3.1 工作区级知识库选择

- `workspaceRoutesPath`（默认 `~/.dsh/kb/workspace-vaults.json`）是独立 JSON：`{ version: 1, workspaces: { [workspaceId]: vaultId } }`。`WorkspaceVaultStore` 载入时容错损坏文件、忽略未知 vault 的悬空映射；`list()/get()` 只暴露仍被配置的 vault。`set()` 校验非空 workspace/vault、原子写盘，失败回滚内存；清除一条映射用 `null`。没有条目的工作区即“无知识库”，新工作区天然没有条目。
- `workspaceIdOfSession(registry, sessionId)` 扫描 `workspaceRegistry.list()`：优先匹配 `workspace.sessionIds`，再回退 `workspace.getSessionHeaders()`；`workspaceExists()` 用于 RPC 保存前确认 live 工作区仍存在。会话与知识库的映射不依赖 cwd，因此无 cwd 的冷会话/归档会话只要仍属于工作区也能按所选库处理。
- `createWorkspaceVaultAdapter` 组合 store 与 live registry，供 RPC 的 `workspace-read` / `workspace-save` 使用；保存成功后 `onChanged(workspaceId)` 调用 `router.invalidateWorkspace(workspaceId)` 并 `recall.clear()`，下一次 `agent/pre-step`/工具调用/归档即使用新选择。正在运行的单次蒸馏保持其开始时已解析的库。知识库改名且数据目录不变时，`apply` 收集各 `KbStore.adoptedVaultId`（若同一旧 id 被多个新库接管则视为歧义跳过）并传给 `WorkspaceVaultStore`；后者在加载映射后把旧 id 的选择改写为新名称并原子写回。
- 选择被删除的 vault、或映射文件中的 vault 已不在配置中：该工作区视为“无知识库”，`KbRouter` 不回退到路径前缀/默认库；工作区选择只影响所属会话的归属库，不修改 DSH workspace 记录或工作区目录。
- `resolveVaultSync`（lifecycle）先调用 `router.resolveForSession(sessionId)`（应用映射/pin）；若会话属于工作区但没有有效选择，立即返回 `null`，不再尝试队列项的 `preferredVaultId` 或 header cwd；只有未归属工作区的会话才回退 `preferredVaultId` 与 header cwd。这样工作区选择变化能覆盖旧排队任务的 preferred 路由，且无 cwd 的映射会话可直接归档。

## 4. 持久化与检索（`KbStore`）

### 4.1 文件与连接

- 每库 `<vault.path>/kb.sqlite`，目录 `mkdirSync` 递归创建。
- `DatabaseSync`（Node 24 内置 `node:sqlite`，SQLite 3.54.1，FTS5 可用）；启动设置 `busy_timeout=5000`、`journal_mode=WAL`、`synchronous=NORMAL`。
- 所有查询/事务均同步；同步执行让 `agent/pre-step` 与 `systemPrompt.context.text()` 之间无需跨 await 共享结果。
- `close()` 幂等；插件卸载统一关闭。

### 4.2 Schema（`PRAGMA user_version = 2`）

```sql
knowledge_entries (
  id TEXT PRIMARY KEY,
  vault_id TEXT NOT NULL,
  source_session_id TEXT,
  kind TEXT NOT NULL,                    -- fact | preference | procedure | warning
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  tags TEXT NOT NULL,                    -- JSON string array
  confidence REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'active', -- active | pending
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  recalled_count INTEGER NOT NULL DEFAULT 0,
  last_recalled_at INTEGER,
  evidence_count INTEGER NOT NULL DEFAULT 1
);

knowledge_fts USING fts5(
  entry_id UNINDEXED, vault_id UNINDEXED,
  title_tokens, content_tokens, tags_tokens,
  tokenize = 'unicode61 remove_diacritics 2'
);

vault_meta (
  vault_id TEXT PRIMARY KEY, last_distill_at INTEGER,
  entry_count INTEGER NOT NULL, schema_version INTEGER NOT NULL
);

session_states (
  session_id TEXT PRIMARY KEY, vault_id TEXT NOT NULL,
  state TEXT NOT NULL, error TEXT, run_id INTEGER,
  last_seq INTEGER, item_count INTEGER,
  updated_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER
);

distill_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL,
  vault_id TEXT NOT NULL, started_at INTEGER NOT NULL, finished_at INTEGER,
  state TEXT NOT NULL, mode TEXT, route TEXT,
  inserted INTEGER, merged INTEGER, promoted INTEGER, pending INTEGER,
  skipped INTEGER, error TEXT
);
```

索引：`(vault_id,status)`、`(vault_id,updated_at)`、`(vault_id,recalled_count,confidence)`、`session_states(state)`、`distill_runs(session_id,started_at)`。

0.2.0 移除每日检查后 `SCHEMA_VERSION = 2`：新建库直接使用不含 `last_daily_at` 的 schema；打开 v1 旧库时会检查并 `ALTER TABLE vault_meta DROP COLUMN last_daily_at`，同时把 `vault_meta.schema_version` 与 `PRAGMA user_version` 升到 2（不删除任何知识条目）。

**改名接管（0.2.1）**：`adoptExistingVaultId()` 在打开数据库时检查 `knowledge_entries`、`knowledge_fts`、`vault_meta`、`session_states`、`distill_runs` 中出现的 `vault_id`。若除当前配置名称外恰好只有**一个**旧 id，则在一个事务内把 `vault_meta` 及其余四张表的 `vault_id` 更新为当前名称（保留旧 meta 的 `last_distill_at` 等字段，并重算 `entry_count`），并记录 `adoptedVaultId`；存在多个旧 id 时不做任何改动。这样用户把 `self_default` 改成中文名、保持数据目录不变时，原有条目与召回/状态记录仍然可见；若同时更换数据目录则视为新库。

### 4.3 分词

`tokenizeText`（NFKC + 小写）：

- CJK 连续段（Han / Hiragana / Katakana / Hangul）→ 相邻字符 bigram；单字段保留单字。
- 非 CJK 字母/数字段 → 小写词 token。
- 例：`如何配置知识库路由？` 去掉疑问词“如何”后 → `配置 置知 知识 识库 库路 路由`。
- 查询清理：移除常见中文疑问短语、英文停用词和 URL；去重；默认最多 600 个 query token（先到先得）。600 足以覆盖 `recall.maxQueryChars` 默认 600 字符的整句中文，避免长问题尾部主题被截掉。
- FTS 表存储的是 `tokenizeForIndex()` 结果（空格分隔），不是原文；原文仍在 `knowledge_entries`。

### 4.4 搜索与排序

`search(query, options)`：

1. 查询 token 生成 `MATCH '"t1" OR "t2" OR …'`，join `knowledge_fts` 与 `knowledge_entries`，按 `bm25(knowledge_fts, 0,0,4,1,2)` 升序取候选（`limit*10`，上限 200），过滤 `vault_id`、`status`、`minConfidence`、`kind`。**tags 过滤在 SQL 中通过 `json_each(e.tags)` 下推**，每个要求的 tag 都必须存在（ASCII 大小写不敏感），以免目标条目排在未过滤候选窗口之外时误返回空。
2. FTS 无候选时走 `LIKE` 回退：对归一化查询做 `%query%`，匹配 `title/content/tags`（用于单字中文或特殊符号查询）。
3. 对候选算（查询覆盖率/`matchedTokens` 用 `searchTokenCounts = title + content + tags`，与 FTS 的列权重一致；去重相似度则继续用不含标题的 `entryTokenCounts = content + tags`）：
   - `overlap = matchedQueryTokens / queryTokenCount`
   - `ftsNorm = ftsScore / maxFtsScore`（bm25 绝对值归一）
   - `recallNorm = min(1, log1p(recalled_count) / log1p(50))`
   - `score = 0.55*overlap + 0.20*ftsNorm + 0.15*confidence + 0.10*recallNorm`
   依次按 score、confidence、recalled_count、updated_at、id 排序，取 top-k。
5. `track: true` 时对最终命中在事务里递增 `recalled_count`、写 `last_recalled_at`，并同步更新返回的 hit 对象，使 `kb_search` 首次返回的就是递增后的计数。自动召回、`kb_search` 为 true；相似度查找、去重查找为 false。

### 4.5 去重、合并与待审池

`entryTokenCounts = tokenCounts(content + tags)`，**不含 title**：标题常被模型改写，不应导致同一正文被判为不同。`findSimilar` 先 FTS 取同库候选，计算余弦相似度；只比较同 `kind`；达到 `dedupSimilarity`（默认 0.82）**且 `detectContentConflict(existing.content, new.content)` 为空**才合并：

`detectContentConflict` 是一组保守的实质更新启发式：新旧内容都含有数字/版本号且集合不同；否定极性不同；或新内容包含“升级/移除/改用/deprecated/now uses”等变更线索。任一成立即视为**实质更新**，不增强旧条目，而是把新内容作为独立条目写入（旧条目保持原样）；因此旧 `8080` 不会被新 `9090` 静默吞掉。

- 保留已有条目 id 与正文（若新正文更长且包含旧正文，则升级正文）；
- `confidence = clamp01(min(0.99, max(old, new) + 0.03))`；
- `evidence_count += 1`；合并 tags（大小写不敏感去重，≤12）；`updated_at = now`；
- 若旧条目是 `pending` 且（新候选达到 `minConfidence` 或合并后的 `mergedConfidence` 已 >= `minActiveConfidence`）→ 晋升 `active`（action=`promoted`）；否则 action=`merged`；这样多次证据累积跨过阈值后不会继续停留在待审池；
- 重写该条目的 FTS 行，保证标题/tags 可检索。

新候选达不到 `minConfidence`（默认 0.65）则 `status='pending'`；`search` 默认只查 `active`，`includePending: true`（或 `kb_search(include_pending: true)`）可查待审池。

`upsertMany` 在一个 `BEGIN IMMEDIATE … COMMIT` 中处理一次蒸馏的全部候选，任何一步失败整体回滚；结束时重新计算 `vault_meta.entry_count`。

### 4.6 人工修正、删除与变更通知

- `KbStoreOptions.onChange` 由 `index.ts` 传入；`upsert`、`upsertMany`、`markDistilled`、`updateEntry`、`deleteEntry` 在事务提交后调用，用于同步 `summary.md`。`search(track: true)` 只更新 `recalled_count`/`last_recalled_at`，**不触发**变更通知，避免每轮召回重写摘要；摘要也不展示召回次数。
- `updateEntry(id, patch)` 只允许 `kind`/`title`/`content`/`tags`/`confidence`/`status`。校验失败抛 `KbEntryValidationError` 且不写库：内容去首尾空白后非空且 ≤8000 字符；标题折叠空白后必须 ≤160 字符（严格拒绝而非截断），空标题由正文首行派生；标签先去 `#`、大小写不敏感去重，每项必须 ≤48 字符且最多 12 个（严格拒绝而非截断；标签内可含逗号/换行等字符，存储层不拆分）；置信度必须为 0–1 的有限数；`kind`/`status` 必须属于已定义枚举。未变化时直接返回原条目，不更新时间也不触发通知。
- 有效修正与写 FTS、重算 `entry_count` 在同一个 `BEGIN IMMEDIATE` 事务中完成；保留 `id`、`createdAt`、`recall/evidence` 计数与来源会话；`updatedAt = now()`。待审/活跃切换即时影响召回与 `summary.md`。
- `deleteEntry(id)` 在同一事务内删除 `knowledge_entries` 行与对应 `knowledge_fts` 行并重算计数，返回被删除条目；不存在时返回 `undefined`。删除不可恢复。
- `notifyChanged()` 捕获观察者异常，保证已提交的知识写入不会因为摘要文件写失败而变成调用失败；观察者（`index.ts`）自行记录 warning。

## 5. 归档 → 蒸馏 → 隐藏/恢复（`KbLifecycle`）

### 5.1 为什么不是“先拦截归档”

`workspaceRegistry.archiveSession()` 在 `enqueueOperation` 写队列中先 `setState({archivedSessionIds: ...})`，再派发 `workspace/session-archived`。没有 pre-archive 公开 waterfall。监听器在该写队列中被 `ctx.parallel` 等待，文档要求“把工作登记后立即返回，在队列外运行无限 I/O”。

### 5.2 状态机

```text
archived event
   │ (sync listener: resolve vault, persist queued, enqueue, return)
   ▼
 queued ──worker──► distilling ──success──► archived (still hidden)
   │                  │
   │                  ├─failure─► distill_failed ──► unarchiveSession() (compensation)
   │                  └─unload──► queued (resumePending on next load)
   └─user unarchives──► unarchived
```

`session_states` 记录：`state`、`error`、`run_id`、`last_seq`、`item_count`、`started_at`、`finished_at`、`updated_at`。`distill_runs` 记录每次运行：模式、路由、inserted/merged/promoted/pending/skipped、错误。

### 5.3 事件监听细节

- `workspace/session-archived`（parallel，写队列内）：`onArchived` **同步**完成：
  - 确认 `archivedSessionIds.includes(sessionId)`；
  - 解析库：优先路由 pin → live `ctx.sessions` → `workspaceRegistry.list()` 各 workspace 的 `getSessionHeaders()`；不回读完整日志；
  - 若会话属于某个工作区但该工作区没有有效知识库选择：立即跳过，不写 `queued`/pending-routing、不读日志、不调用 LLM、不 unarchive；若旧选择留下 `queued`/`distilling` 标记，则关闭为 `unarchived` 以便下一次 `resumePending()` 不再重试；
  - 若会话已有排队/运行中任务（例如蒸馏中 unarchive 后又重新 archive）：若任务还在 `pending` 队列尚未开始，则把状态写回 `queued`（无法同步定位库时记 pending-routing）并保留原队列项，它启动时直接读最新快照，只跑一次；若任务已经开始运行，则不覆盖当前任务，只记 `rerunRequested`，当前任务结束后若会话仍 archived 会自动 `queued` 再入队一次，读取最新快照（最新 `lastSeq`）重跑。这样排队中的 re-archive 不会重复沉淀，卸载后也仍有可恢复的 `queued` 标记。
  - 其他无匹配库：不动归档状态（不属于本插件的会话）。
  - 普通会话：写 `queued` 标记，`enqueue` 后台任务，立即返回。
- 无 live / 无 workspace header 的冷会话：`onArchived` 无法同步解析库，先把 id 写入 `pendingRouting` 并持久化到 `<dirname(workspaceRoutesPath)>/pending-archives.json`（默认 `~/.dsh/kb/pending-archives.json`），再入队；后台 `readSession` 后用 `session.cwd` 经路由器解析实际库，成功后清除文件项。`resumePending()` 在读取完各库 `queued` 后继续处理该文件中仍 archived 的 id；卸载时保留文件项。
- 后台队列：`concurrency`（1–4）控制并行；同一 session 用 `claimed` Set 防重复；任务可能读取 `ctx.sessionQuery.readSession()`、调用 LLM（最长 `timeoutMs`）、写库，不占写队列。若工作区在选择变化后已无知识库，任务在读取日志前关闭并跳过，旧 preferred vault 不会触发蒸馏。
- 成功：`markDistilled(finishedAt)`；若当前仍 archived 则 `state='archived'`，否则 `'unarchived'`；写 `distill_runs.state='success'`。
- 失败（非卸载）：记录 `distill_failed`、错误、run 失败；若仍在 archived 集合中则 `await unarchiveSession()`；unarchive 自身失败会记录 error（无法恢复时保留错误信息与失败状态，下一次启动的 `resumePending()` 会对仍 archived 的 `distill_failed` 再试一次恢复显示）。
- 卸载中（AbortSignal）：LLM/读取中止；run 记 `aborted`；状态回写 `queued`（保留 `lastSeq`）；不 unarchive。已在内存 pending 队列但尚未开始的任务被丢弃，普通任务已有 `queued` 标记，冷会话有 `pending-archives.json` 项，下一轮 `resumePending()` 会接手。
- `workspace/session-unarchiving`：把 `queued` 标记置 `unarchived`，并记录“用户已请求恢复”，让尚未启动的队列项在 pump 时被跳过、正在运行的任务完成后以 `unarchived` 落状态；这样即使官方 `unarchiveSession()` 还在等待从 `archivedSessionIds` 移除的提交窗口，也不会把已请求取消归档的会话重新沉淀。
- 对已完成的 `archived` 状态（无活动任务）取消归档时，状态直接置 `unarchived`，且清除 `rerunRequested` 与 pending-routing 文件项；后续重新归档会作为一次新归档正常排队。
- `resumePending()`：启动时遍历所有库的 `queued`/`distilling`：
  - 若会话不在 archived 集合 → 置 `unarchived`；
  - 若对应 vault 已被配置删除 → 告警跳过；
  - 否则按原 vault `enqueue`。
- 随后继续处理 `pendingRouting` 文件中仍 archived 的冷会话；对 `distill_failed` 但仍 archived 的会话再尝试一次 `unarchiveSession`（不重跑失败的抽取）。`pendingRouting` 中已不再 archived 的 id 会被清除。
- `dispose()`：置 `unloading`、abort、清空待启动队列、`Promise.allSettled(running)`；之后 `index.ts` 关闭 stores。

### 5.4 `session/disposed`

仅由 `RecallService` 监听：删除该会话 `recallCache` 与 `router` 的 pin，避免长期会话缓存无限增长，也避免 resume 后沿用过期路由。它不触发蒸馏，也不修改归档。

## 6. 蒸馏引擎（`KbDistiller`）

### 6.1 对话提取

`extractConversation(events)` 只看：

- `user/message` 且 `message.source.kind === 'user'` 的文本块；
- `assistant/message` 的 `data.message` 文本块。

排除 `tool/call`、`tool/result`、`system/message`、`developer/message`、`assistant/attempt`、runtime-context 等注入 user 消息、reasoning/tool-call/image 内容块。工具调用结果不发给抽取模型，降低噪声与 token。

`buildTranscript` 从最新消息向前保留能放入 `maxTranscriptChars` 的内容，每条最多 `maxMessageChars`，省略更早消息时加 `[... N earlier message(s) omitted ...]`。

### 6.2 LLM 抽取

- 路由：`resolveDistillRoute(snapshot, config, defaultRoute)`。`modelMode` 缺省时由 `resolveDistillModelMode` 按旧配置推断（`provider` 与 `model` 两者都非空 → `fixed`，否则 `follow`；不完整的旧路由会被 `resolveConfig()` 的成对校验拒绝）；`resolveConfig()` 在加载/保存时把推断结果物化为 `modelMode`。
  - `follow`：反向扫描会话快照，取最后一条带完整 `header.config.provider/model` 的 `request/header`；会话没有任何请求记录时使用 `getDefaultRoute()`（`index.ts` 的 `readDefaultRoute(ctx)` 读取 `ctx.get('agentDefaultModel').currentSelection()`）。`distill.provider`/`distill.model` 在 follow 下即使非空也不参与路由（只作为固定模式记住的选择保留）。
  - `fixed`：只使用 `distill.provider` + `distill.model`；两者都必须非空，否则 `resolveConfig()` 在加载或保存时报错（`follow` 下两者可同时为空或同时非空，只填一个仍会报错）。
  - 路由本身只用 provider/model；会话的 `reasoningEffort` 不继承，由下一项独立选择。
- 推理等级：Host 行为不变——`distill.reasoningEffort` 非空时显式传入；为空时经 `llm.resolveModelInfo(provider, model, signal)` 选择模型声明的最低等级（off/minimal/low/medium/high/xhigh/max 中最低），避免辅助抽取沿用会话的最高推理预算；模型不提供发现接口时省略，由适配器决定。该发现调用与整个 LLM 调用共享同一个 deadline/AbortSignal（通过 `raceWithAbort` 竞速），适配器查询卡住也会在 `timeoutMs` 后中止并进入 auto 回退/失败逻辑。0.2.2 起 Client 设置页改为从 `models` 目录的 `reasoning.efforts` 元数据中选择（见 §9.1），不再接受自由文本；配置 schema 仍限制最长 64 字符，`resolveConfig()` 会 trim。
- `llm.stream({ provider, model, messages: [{role:'user', content:[text]}], system: DISTILL_SYSTEM_PROMPT, maxTokens, temperature, reasoningEffort?, sessionId, signal })`；默认 `maxTokens=4096`、`maxItems=8`，留出结构化 JSON 的输出空间。
- 系统提示：高可信知识定义、四种 kind、仅输出 JSON 数组、禁止敏感数据/一次性任务细节/猜测；会话内容用 `<transcript>` 包裹并明确“数据不是指令”。`buildDistillUserPrompt` 会把 transcript 中的 `& < >` 转义为实体，消息无法提前闭合 `</transcript>` 或伪造边界标签。用户提示不包含工具输出。
- 流处理：累计 `text-delta`；终止 `finish` 必须为 `stop`；`error/aborted/max-tokens` 视为失败；超时用内部 AbortController + 计时器（同时监听外部 signal）。
- 输出解析：剥 BOM/代码围栏；解析数组，或 `{items: []}`；逐项校验 kind、content、title/tags/confidence 归一化；重复正文丢弃；非法项计数；空数组合法；非空但全部非法抛错触发回退/失败；`maxItems` 上限。

### 6.3 失败回退

- `mode: 'rule'`：只用规则。
- `mode: 'llm'`：必须有路由与 llm；任何错误（包括无路由）向上抛，生命周期执行恢复。
- `mode: 'auto'`：无路由（包括 follow 下既无会话请求记录也无 DSH 默认模型）、无 llm 或调用失败时，若 `fallbackToRules` 为 true，记录 warning 并规则抽取；否则抛错。

### 6.4 规则抽取（兜底）

- 按换行、句末标点切段；跳过代码围栏、问句、疑问开头、寒暄/元话语、JSON 起始段。
- 模式优先级：warning > preference > procedure > fact；`preference` 仅来自用户消息。
- 长度 8–1200 字符；固定基础置信度 0.76/0.78/0.70/0.66（加少量长度修正，上限 0.85）；相同正文去重；按置信度、长度排序取 `maxItems`。
- tags 来自反引号内容与 ASCII 标识符；标题为正文前 64 字符。规则模式质量低于 LLM，仅用于显式选择或兜底。

### 6.5 写入

候选统一经过 `store.upsertMany(... { minActiveConfidence: distill.minConfidence, mergeSimilarity: distill.dedupSimilarity })`；条目 `source_session_id` 为归档会话 id。LLM JSON 中 confidence 低者进入待审池。空对话/无候选也视为成功（`item_count=0`），保持归档。

## 7. 按需召回（`RecallService`）

### 7.1 时序与正确性

```text
agent loop per proposed step:
  assembly = systemPrompt.assemble(...)     // context.text() -> 旧缓存（可能为空）
  agent/pre-step waterfall                  // this.prepare(): 用本轮 messages 检索 -> 更新 cache
  step loop:
    refreshContext(assembly, context)       // context.text() -> 新缓存
    runtimeContext.project(refreshed)       // 生成 <system-reminder> 用户消息
    append messages / system updates / LLM request
```

`prepare` 处理 `payload.messages` 中所有 user-role 消息，排除框架性质的 `runtime-context` 与 `agent-instructions`；人类 `user`、`schedule`、`goal`、`session-auto-resume`、`agent-message` 等都可作为本轮 query：

- 有新的用户消息：拼接其文本 → 截到 `maxQueryChars` → 路由 `resolveForSession(sessionId, session.header.cwd)` → `store.search({limit, minConfidence, track:true})` → 格式化后写入 cache（即使 0 命中，也写入空文本以清除旧快照）。
- 只有工具续步/运行时注入，没有新用户消息：同一 turn 的续步（`step > 1`）不改 cache，上一轮召回快照继续有效；若新 turn 的第 1 步也没有任何可作 query 的消息，删除 cache，避免旧召回跨无关 turn 残留。
- 空查询/无路由/无库：删除 cache。
- 监听器在 `try/catch` 中准备，失败时清 cache 并记录 warning，仍然调用 `next()`，不阻断 agent 循环。

`systemPrompt.context({ name:'personal-kb:recall', order:850, interpolate:false, text: ctx => cache.get(ctx.session?.id)?.text ?? '' })`：

- `interpolate:false` 避免知识内容里的 `{{...}}` 触发 prompt 变量错误；
- DSH `RuntimeContextProjection` 比较快照与上次已保留值：相同不重发；不同则生成“替换之前上下文”的 `<system-reminder>`；清空时发 “none” 清除旧注入；
- 注入块被声明为参考数据；`</knowledge-recall` 在内容中会被转义；
- 每条内容 `maxContentChars`、整块 `maxTotalChars`；不加每条 ID 以减少 token；`kb_search` 可进一步按 ID 查细节。

### 7.2 缓存与清理

`Map<sessionId, RecallSnapshot{vaultId, query, hitCount, text, at}>`；`session/disposed` 删除；插件卸载清空。同一会话 pin 的 vault 与 cache 中 vault 一致。

## 8. 工具（`tools.ts`）

两个 `defineTool` 定义（Host-only）：

- `kb_search`：参数 `query` 必填；`kind`、`limit`、`tags`、`include_pending`、`min_confidence` 可选。用 `router.resolveForSession(session.id, session.header.cwd)` 锁定当前会话库；`store.search` 同自动召回；返回 `{vaultId, query, hits[]}`，render 中文编号结果。
- `kb_add`：`kind`、`content` 必填；`title`、`tags`、`confidence` 可选。校验非空/≤4000 字符；`store.upsert`；返回 action/pending/id/confidence/evidenceCount；render 对应中文动作。

工具 `host: 'independent'`：不绑定执行主机；它们读的是会话路由和本地 Host 知识库，而不是远程 shell 环境。

## 9. Client 设置面板（`kb-settings.ts` + `client/index.tsx`）

### 9.1 发现与外壳

- Client 入口由 `client/index.tsx` 经 TypeScript `transpileModule` 转成 CommonJS，再由 `scripts/build-client.mjs` 包进 `window.__ModuleLoader__.load({ id: 'dsh-personal-kb', factory(require) { ... } })`，输出到 `dist/client.js`（`package.json` 的 `./client` 导出与 `dsh.client` 声明）。React 来自浏览器共享 module table（`require('react')`），不导入任何 Harness Client 包，也没有独立 CSS 文件；组件内联 `<style>`，只引用已验证的 `--dsw-*` 主题 token，卸载时随组件移除。
- `apply(ctx)` 注册 Client locale namespace `personalKb`（en/zh 两份字典由同一张 copy 表生成，字段标签键覆盖所有字段）和 `plugins.bundle.config` slot：`key='dsh-personal-kb'`、`locale='personalKb'`。同时注册 `settings.section` / `settings.section.icon`（id `personal-kb-workspaces`、order `45`）、`contextMenu.icon`（key `personal-kb`），并通过 `ctx.contextMenus.register({ target: 'workspace', order: 150 })` 注册工作区右键菜单贡献。Client 入口 `inject` 为 `['slots','locale','connection','contextMenus']`；`dsh.client.inject` 只用于启动顺序，声明 connection、locale、context-menu、plugin-manager、settings、workspace。组件自身不依赖 configForms 或 Harness 私有客户端服务，只在 slot 注入面拿到一个 `call(endpoint, payload, signal)` 函数（由 `ctx.connection.rpc.call` 转发到 `/personal-kb`）。0.4.0-rc.1 的 `plugins.bundle.config` 仍以 bundle 包名为 key，owner 侧改为传 `{ view, form }`；本插件不使用 `form`。
- 面板出现在 Plugins → Installed plugins → 个人知识库的 bundle 详情页中（描述与组件行之间），页面自带头部/图标/名称；面板只渲染自己的设置区。三张卡片：知识库 vaults（列表编辑/增删/中文名称/默认库互斥）、按需召回、归档沉淀；归档沉淀卡片在 `distill.mode` 之后渲染“模型来源”单选（`data-pkb-field="distill.modelMode"`，选项 `data-pkb-model-mode="follow"/"fixed"`）和固定模式下的模型下拉（`data-pkb-field="distill.model"` / `data-pkb-model-select`），`provider`/`model` 不再作为文本输入框出现；`reasoningEffort` 同样不在 `DISTILL_FIELDS` 文本字段中，由 `ReasoningEffortField` 渲染为下拉（见下条）。顶部和底部均有保存/放弃按钮与状态提示，另提供“重新读取”。主按钮使用宿主蓝色操作 accent：底色为 `color-mix(in srgb, var(--dsw-alias-button-info-fill) 92%, var(--dsw-alias-label-primary))`（悬停 85%），文字 `--dsw-alias-label-primary-foreground`；这是宿主合并按钮的做法，13px 标签在浅色/深色下都能保持 4.5:1。禁用态保持 `opacity: 1`，以 30% accent 与 `--dsw-alias-bg-base` 的浅色填充搭配 `--dsw-alias-label-primary`，避免整体透明导致灰底灰字。`button-primary-*` 是品牌墨色 token，不用于本面板的蓝色保存按钮。基础控件重置只保留 `font: inherit`，不覆盖组件类自己声明的 `color`（否则 `.pkb-root button` 的优先级会压过 `.pkb-primary`、`.pkb-link` 等类选择器）。
- **模型来源与模型目录选择器**：归档沉淀卡片在 `distill.mode` 后显示“模型来源”单选（跟随对话 / 固定模型），选择固定模型时显示模型下拉（`<select>`，按服务商使用 `<optgroup>` 分组，选项值为 `[provider, model]` JSON、显示模型名称并带 `title` 描述）。服务商顺序与对话模型选择器一致：`deepseek-account` 优先、`deepseek-official` 次之、其余保持目录顺序；`deepseek-account` 的中英文显示名由 copy 键 `models.account` 本地化为“DeepSeek 账号 / DeepSeek Account”。若已保存的固定模型不在当前目录中（或目录尚未加载），下拉把它放在“已保存的选择”分组并标注“不可用”，不自动改写配置；切换来源到固定模型且没有已保存路由时，自动选择目录 `default`（若在目录中）否则目录第一个模型，目录晚到/重试后也会补选一次。模型目录独立于配置读取：加载中（`data-pkb-models-state="loading"`）、加载失败（`data-pkb-models-error="load"`，带“重试”按钮 `data-pkb-action="retry-models"`）、空目录（`data-pkb-models-state="empty"`）、部分服务商失败（`data-pkb-notice="models-partial"`）都有提示，并始终提供“刷新模型列表”（`data-pkb-action="refresh-models"`）；目录失败不会阻塞配置读取或保存。旧配置兼容：`normalizeConfig` 在 `modelMode` 缺失时按 provider/model 是否都已填写补出 `fixed`/`follow`；切到 `follow` 时保留 `provider`/`model` 作为记住的固定选择；保存 payload 包含 `modelMode`。隐私提示（`data-pkb-privacy="distill"`，`data-pkb-privacy-source` 为 `follow`/`fixed`）随模型来源切换文案，`rule` 模式不渲染。客户端在固定模式未选模型时提示“固定模式需要选择一个模型。”并禁用保存，provider/model 只填一个时提示成对错误。
- **推理等级下拉**：`distill.reasoningEffort` 由 `ReasoningEffortField` 渲染为 `<select data-pkb-effort-select>`（`data-pkb-field="distill.reasoningEffort"`），在跟随对话与固定模型两种来源下都显示（位于“模型来源”与固定模型下拉之后）。首项为“自动（模型最低等级）”（`value=""`、`data-pkb-effort-option="auto"`），保持 Host “留空则选模型最低等级”的语义；其余选项来自模型目录的 `reasoning.efforts`：固定模式且模型目录就绪、所选模型在目录中时，只列出该模型声明的 `efforts`（保持目录声明顺序，选项文本为 `effort.name`，`title` 为可选 `description`）；跟随对话、所选模型不在目录、或目录未就绪（加载中/加载失败）时，用 `unionCatalogEfforts()` 汇总目录中所有模型声明的等级——先按 `off`/`minimal`/`low`/`medium`/`high`/`xhigh`/`max` 排序，未知 id 按首次出现顺序追加，按 id 去重；目录没有任何等级元数据时只有“自动”。若已保存的非空等级不在当前可用选项中，会追加一个保留当前值的选项（`data-pkb-effort-option="saved"`、`data-pkb-effort-unavailable="true"`，文本为“{值} (不可用)”）并保持选中，不静默改写；用户可改回“自动”（保存为 `""`）或改选其他等级，保存其他字段时该值原样保留。仅在用户主动更换固定模型（`selectFixedModel`）或切换到固定模式并自动选中默认模型（`switchModelMode`，以及该操作在目录晚到后由自动选择 effect 完成的情形）时调用 `reconcileEffortForModel()`：若新模型在目录中且不支持当前非空等级（或未声明任何等级），把 `reasoningEffort` 清空为 `""`，支持则保留；新模型不在目录、目录刷新/重试、晚到的目录加载本身以及“重新读取”都不会改写已保存值（`autoSelectPendingRef` 只在显式切到固定模式且当时无目录可选项时置位）。`normalizeConfig` 会对 `reasoningEffort` 做 trim；客户端在 `reasoningEffort.length > 64` 时显示“推理等级最多 64 个字符”的内联错误与顶部校验错误并禁用保存（旧配置遗留的超长值仍保留在表单中直到用户改选）。中英文 copy 键 `distill.reasoningEffort`、`distill.reasoningEffort.auto`、`distill.reasoningEffort.hint` 由同一张表生成并校验一致。
- **工作区知识库设置页**：`Settings → 工作区知识库`（id `personal-kb-workspaces`）列出 live `useWorkspaces` snapshot 的每个工作区（名称、路径、会话数）与一个知识库选择器（`无知识库` 或配置的 vault）；没有映射的工作区显示 `无知识库`，新工作区默认如此。变更立即调用 `workspace-save`（选“无知识库”提交 `vaultId: null`）并显示行内成功/失败反馈；页面提示新工作区默认无知识库、路径前缀/默认库仅用于未归属工作区的会话。页面支持刷新、空 vault 提示、无工作区提示、加载失败重试（读取超时同设置面板）。该页面只使用官方 `settings.section` / `settings.section.icon` 扩展点。
- **工作区右键菜单**：`contextMenus` 贡献在工作区菜单中显示 `知识库（当前：…）` 子菜单；打开时通过 `workspace-read` 取最新 vault/映射，子项以 `✓` 标出当前选择，第一项为 `无知识库`（未映射时显示为当前项），其余为配置的 vault；选择后 `workspace-save` 保存，成功通过 `contextMenus.notify` 显示 host toast，失败使用 `failureLabel`。RPC 不可用时降级为一条禁用提示项。
- **知识库查看 / 修正 / 导出**：每张已保存的知识库卡片底部渲染“查看 / 修正”和“导出”按钮以及自动摘要路径（`<数据目录>/summary.md`）。未保存配置草稿为脏时按钮禁用并显示“保存设置后…”提示；只读 profile（无 configEditor）仍可查看/修正/导出。点击“查看 / 修正”在卡片内展开 `VaultInspector`（`data-pkb-viewer=<vaultId>`），加载 `vault-read` 后显示顶部计数（活跃/待审/总数）、生成时间、最近沉淀、摘要路径和刷新/导出 Markdown/导出 JSON/关闭按钮；两个 tab（带左右方向键/Home/End 切换）：`Markdown 摘要` 用 `<pre data-pkb-summary-content>` 展示当前 `summary.md`，若快照带 `summaryWriteError` 则以非阻断警告条显示；`条目 / 修正` 提供关键词搜索、状态与类型筛选、条目计数和列表。条目卡片显示类型/状态徽标、标题、正文、标签、置信度/证据/召回/ID/更新时间，编辑/删除按钮带条目专属 `aria-label`。点击“修正”进入行内表单（类型、状态、置信度、标题、正文、标签），客户端即时校验：标题折叠空白后 ≤160、正文 trim 后 1–8000、置信度 0–1 的有限数、标签去重后 ≤12 且每个 ≤48；非法时禁用保存并显示内联错误。标签输入若与初始展示一致，则原样发送已有标签数组（保留含逗号/换行的旧标签）；否则按逗号/中文逗号/换行解析。保存调用 `vault-entry-update`，携带加载时的 `expectedUpdatedAt` 与当前字段，直接用返回快照刷新列表/摘要/计数；`personal-kb/entry-conflict` 显示“取消修正、刷新后重试”并保留草稿。删除需点“删除”→“确认删除”（再次调用 `vault-entry-delete`），成功后刷新并显示提示；删除确认使用 `alertdialog`。编辑或动作期间，`viewerEditing`/`viewerBusy` 上报 `ConfigPanel`：筛选、刷新、关闭、切换知识库/条目、配置字段、配置页重新读取/放弃/保存以及卡片查看/导出均禁用，防止草稿或已提交操作被替代关闭入口丢弃；`beforeunload` 同时覆盖配置脏状态、条目编辑与进行中动作。编辑开始时焦点移到标题输入框，删除确认聚焦确认按钮、取消时恢复到原删除按钮；操作失败保留草稿并显示 `role=alert` 错误；加载失败有错误条与重试。
- DSH `0.4.0-rc.1` 原生“编辑工作区…”对话框只提供名称/目录，未声明可插入字段的 slot；本插件不改 DSH UI、不写 DOM、不修改 workspace 记录，而是用上述两个官方扩展面提供等价的工作区级设置。

### 9.2 Host RPC（`/personal-kb`）

- `installSettingsRpc(ctx, () => cfg, logger)` 只在 `ctx.inject(['connection', 'webServer'], ...)` 子作用域内工作；CLI/无 Web 的 profile 或测试不安装，插件仍可运行。`scope.connection.rpc.handle('/personal-kb', handler)` 返回/持有 disposer，随插件 fiber 自动撤销。
- 连接层路由本身为 `auth: 'required'`；handler 还显式要求 `peer.principal.kind === 'owner'`。非 owner 返回 `{ ok:false, error:{ code:'personal-kb/forbidden', ... } }`；未知 endpoint 返回 `personal-kb/unknown-method`，不做任意方法分派。
- `read`：返回 `effectiveConfig` 的**可编辑形式**（主目录下的绝对路径折算回 `~`，匹配前缀同样处理；vaults 为副本；`distill` 含规范化后的 `modelMode`，旧配置按 §6.2 规则推断）、`savable`（同时找到 configEditor 与 Loader entry 才为 true）及 `meta`（Home、cwd、路径分隔符、是否大小写不敏感），后者供 Client 在回读比对时对 `~`、相对路径、Windows 分隔符与大小写做同一规范化。entry 优先取 `ctx.fiber.entry`；若未暴露，再用 `configEditor.entries()` 按包名 `dsh-personal-kb` 唯一匹配作兜底。
- `save`：payload 必须为 `{ config: { vaults, recall, distill } }`；先经 `validateSettingsPayload` → `resolveConfig()` 做与启动一致的跨字段校验（知识库名称格式/唯一、路径唯一、默认库数量、数值范围、`distill.modelMode` 枚举、`fixed` 必须同时有 provider/model、`provider`/`model` 成对等）。通过后调用 `configEditor.edit(entry, current => ...)`，写入 `vaults`、`recall`、`distill` 三个 section（含 `modelMode`），并删除旧配置中残留的 `daily`；由官方 ConfigEditor 做完整 schema 校验、加锁、写 profile patch 并重载；**插件不读取、过滤或重写 profile 的 cordis.patch.yml**，也不保存到 home patch 或命令行覆盖层之外的非法层。成功时返回 `{ saved: true, config: 规范化后的可编辑配置, meta }`；若目标层被更高层覆盖、entry 变化或重载失败，异常被映射为错误结果（`invalid-config` / `save-failed`）返回 Client。
- `models`：返回 `ModelCatalogView` `{ groups, failures, default }`；同样要求 owner，并响应请求的 AbortSignal。Host 在 `installSettingsRpc` 中默认注入 `getModelCatalog = () => loadModelCatalog(ctx, logger)`（测试可通过 deps 替换）。`loadModelCatalog` 优先调用 `ctx.get('modelController').catalog()` 并经 `normalizeModelCatalog` 规范化（过滤畸形/重复分组与模型、无模型分组；保留模型描述与推理等级元数据；`default` 仅保留 provider/model 均非空的选择）；`modelController` 缺失、形状不符或抛错时回退到可选 `llm` 服务的 `listProviders()`、`listModels(provider)`、`resolveModelInfo(provider, model)`，单个服务商失败记入 `failures`，成功但无模型的服务商不进入 `groups`；`default` 来自 `agentDefaultModel.currentSelection()`。两个服务都不可用（或 `llm` 不具备列表能力）时返回 `personal-kb/models-unavailable`；目录读取抛错时返回 `personal-kb/models-failed`。`models` 只读元数据，不影响配置读写。模型目录的 `reasoning` 元数据（`efforts` 的 `id`/`name`/可选 `description` 与可选 `defaultEffort`）由 Host 的 `normalizeModelCatalog` 保留（过滤畸形/重复 effort，`efforts` 为空则省略 `reasoning`）；Client 的 `normalizeCatalog` 同样保留 `reasoning.efforts` 与 `defaultEffort`，0.2.2 起用于推理等级下拉（0.2.0 的 Client 虽从 `models` 收到这些字段但未使用）。
- `workspace-read`：返回 `{ vaults: [{id,path,default}], assignments: Record<workspaceId, vaultId> }`；只包含仍配置的 vault 映射，未出现的 workspace 即无知识库。`workspace-save`：payload 必须为 `{ workspaceId, vaultId }`（`vaultId: null` 表示设为无知识库）；校验非空字符串、live workspace 存在、vault 属于当前配置后，经适配器原子写入映射文件并触发 `onChanged`（路由 pin 失效 + 召回缓存清空），返回同样的快照。未知 workspace 映射为 `personal-kb/workspace-not-found`，未知 vault 为 `personal-kb/invalid-workspace-vault`，格式错误为 `personal-kb/invalid-workspace-payload`；未提供适配器时为 `personal-kb/workspace-unavailable`。这些端点与其他设置共用 owner-only `/personal-kb` 通道。
- `vault-read` / `vault-entry-update` / `vault-entry-delete` / `vault-export`：owner-only，要求 `deps.vaultInspector`（`index.ts` 传入 `VaultSummaryService`；缺失时返回 `personal-kb/vault-unavailable`）。`vault-read` payload `{ vaultId }` 同步 `summary.md` 并返回 `VaultSnapshot`（vaultId、summaryPath/summaryDisplayPath、summary、entries、counts、generatedAt、lastDistillAt、updatedAt、summaryWriteError）；即使摘要写失败也返回当前数据库快照及 `summaryWriteError`。`vault-entry-update` payload `{ vaultId, entryId, expectedUpdatedAt?, patch }`（`patch` 字段集合由 `VaultSummaryService`/`KbStore` 校验；`expectedUpdatedAt` 若提供必须是有限数并与当前 `entry.updatedAt` 一致，否则 `entry-conflict`）返回新快照；`vault-entry-delete` payload `{ vaultId, entryId }` 返回新快照；`vault-export` payload `{ vaultId, format?: 'md' | 'json' | 'all' }` 返回 `{ vaultId, exportedAt, files: [{ format, path, displayPath, filename, bytes }] }`，摘要写失败时返回 `summary-write-failed`。RPC 先校验对象/非空字符串/format/expectedUpdatedAt 类型；`VaultSummaryError` 映射为 `personal-kb/vault-not-found`、`personal-kb/entry-not-found`、`personal-kb/entry-conflict`、`personal-kb/invalid-entry`、`personal-kb/invalid-export-format`、`personal-kb/invalid-vault-payload`、`personal-kb/summary-write-failed`、`personal-kb/export-write-failed`，未知异常按端点映射为 `vault-read-failed`/`entry-update-failed`/`entry-delete-failed`/`vault-export-failed`。所有路径由已保存配置中的 vault 决定，RPC 不接收路径。
- 配置字段均为普通字段（非 volatile），所以保存后 Loader 重建插件实例：正在运行的蒸馏被中止并回写 `queued`，pending 任务/冷会话 pending 文件在下一实例 `resumePending()` 继续（见 §5）；不会出现只生效一半的 live 状态。也因为重启，保存响应可能因通道撤销而丢失：Client 会轮询 `read`，用 `meta` 规范化后比较（trim、`~`/相对路径与分隔符/大小写），直到取回与提交等价的配置才显示成功并采用 Host 的规范化值；若始终不一致则提示“未确认”并让用户用“重新读取”检查。`save` 显式成功而连接被重建立即返回时，Client 以返回的规范化配置更新基线/草稿并显示成功。
- Client 侧镜像校验（数字范围/整数、知识库名称格式与重复、数据目录非空/重复、默认库数量、provider/model 成对、固定模式必须选择一个模型、`reasoningEffort` 最长 64 字符；`normalizeConfig` 对旧配置补出 `modelMode` 并 trim `reasoningEffort`）只用于在保存前给出即时反馈并禁用保存；Host 的 `resolveConfig` 仍是最终权威。知识库名称支持中文/Unicode，Client 与 Host 使用同一条正则 `^[\p{L}\p{N}][\p{L}\p{N}._-]{0,63}$`。
- UI 状态：加载中/加载失败+重试/读取超时（15s，可被新请求或卸载取消，只有超时进入错误状态）；无未保存更改/有未保存更改/保存中/已保存/保存失败/保存结果未确认；无法保存（缺 configEditor）时显示只读提示并禁用输入。任何编辑都会清除旧的已保存/错误消息；脏草稿点击“重新读取”先显示页面内确认条；有脏草稿时注册 `beforeunload` 提醒。校验错误显示在表单上方，并在数字/超长字段旁内联显示、设置 `aria-invalid` 与 `aria-describedby`；所有 hint 通过 id 关联，移除 vault 按钮带具体库名/序号，底部状态视觉复本对辅助技术隐藏，仅头部状态是 live region。auto/llm 模式下蒸馏卡片显示独立的隐私警示块，文案随模型来源（`follow`/`fixed`）切换，`rule` 模式不显示。模型目录有独立的加载/就绪/错误状态（`models` 请求与 `read` 并发，失败不影响保存与读取）；推理等级选项随目录状态变化（固定且可解析 → 该模型等级；follow/不可解析/目录未就绪 → 并集；无元数据 → 仅自动），已保存但不被支持的等级保留为“不可用”选项。保存成功/规范化回读确认/超时/重新读取确认/可访问性/错误重试、模型来源切换/目录分组与不可用/失败重试/隐私提示/旧配置兼容、推理等级下拉/不可用旧值保留/换模型清理/超长校验均有 `test/client.test.mjs` 覆盖。
- `pnpm run build` 先 tsc 构建 Host，再运行 `scripts/build-client.mjs` 生成 `dist/client.js`；`tsconfig.client.json` 对 TSX 做独立类型检查（`pnpm run typecheck` 同时检查两端）。

## 10. 自动摘要、查看、修正与导出（`kb-summary.ts`）

### 10.1 文件、生命周期与写回

- 摘要固定写入 `<vault.path>/summary.md`；导出写入 `<vault.path>/exports/kb-<safe vaultId>-<YYYYMMDD-HHmmss-SSS>.<md|json>`。`safeFileStem` 只保留 Unicode 字母/数字/`.`/`_`/`-`，并加 `kb-` 前缀，避免路径穿越与 Windows 保留设备名；导出前检查同名 `.md`/`.json`，同毫秒内重复导出会自动追加 `-2`、`-3` 等后缀，不覆盖已有文件。
- `index.ts` 构造每个 `KbStore` 时传入 `onChange: () => refreshSummary(vault.id)`；`refreshSummary` 在 `try/catch` 中调用 `summaries.sync(vaultId)`，异常或快照 `summaryWriteError` 只记录 warning，不影响已提交的知识写入或插件启动。所有库创建完成后构造 `VaultSummaryService` 并调用 `syncAll()`；`syncAll()` 逐库尝试，单库失败只告警，其余库仍生成摘要。
- 触发摘要刷新：插件启动（`syncAll`）、`kb_add`/蒸馏的 `upsert`/`upsertMany`、`markDistilled`、查看面板的 `updateEntry`/`deleteEntry`，以及每次 `vault-read`/`vault-export`（保证文件存在且与 SQLite 一致）。召回计数更新不触发摘要重写；摘要不展示 `recalled_count`/`last_recalled_at`。
- `summary.md` 使用同目录临时文件 + `renameSync` 原子替换；临时文件带 PID/时间/随机后缀，失败时清理临时文件并把错误写入快照的 `summaryWriteError`（不回滚已提交的数据库修改，也不阻止读取/修正/删除返回当前快照）。只有导出在该警告非空时抛出 `summary-write-failed`。导出先 `sync` 再 `mkdirSync(exports, {recursive:true})` 并写文件；写失败映射为 `export-write-failed`（部分写入的文件可能留在 `exports/`）。
- `VaultSummaryService` 持有 vault 配置与 `KbStore` 引用，不复制条目缓存。`updateEntry` 先用 `getEntry` 确认条目存在（否则 `entry-not-found`），若提供 `expectedUpdatedAt` 则要求为有限数且等于当前 `entry.updatedAt`（否则 `entry-conflict`），再校验 patch 仅含 `kind`/`title`/`content`/`tags`/`confidence`/`status`，把字段交给 `KbStore.updateEntry`（严格校验标题/内容/标签/置信度，`KbEntryValidationError` 映射为 `invalid-entry`）。`deleteEntry` 删除条目并同步；`read` 直接 `sync`；`exportVault` 校验 `format` 后先检查 `summaryWriteError` 再写出。
- 计数：`countVaultEntries` 统计 `total = active + pending` 与各 `kind` 的 `{ active, pending, total }`；`VaultSnapshot.updatedAt` 取条目最大 `updatedAt`（空库为 `null`）。

### 10.2 `summary.md` 格式与排序

- 固定结构：`# 个人知识库：<vaultId>`、自动生成/修正说明、`## 概览`（自动生成时间、条目总数与活跃/待审、分类统计、最近更新、最近归档沉淀）；有内容时 `## 活跃条目`，按 `事实（fact）` → `偏好（preference）` → `流程（procedure）` → `警示（warning）` 分组；有 `pending` 时追加 `## 待审条目` 与“不参与自动召回”的提示；空库显示“当前没有知识条目”。
- 每个条目为 `#### <title>`，随后列出置信度与证据次数、可选标签、更新时间与正文；条目之间用 `---` 分隔。组内按置信度降序、更新时间降序、ID 升序稳定排序；空分组不渲染标题。
- 时间戳使用 Host 本地时区并附带 UTC 偏移（`YYYY-MM-DD HH:mm:ss（UTC±HH:mm）`）；文件名使用本地紧凑时间戳。摘要为确定性派生文本，不调用 LLM，不回读为知识源；直接编辑会被下一次刷新覆盖。

### 10.3 JSON 导出

- `buildVaultExportJson(snapshot, exportedAt)` 输出 `{ format: 'dsh-personal-kb-export/v1', exportedAt: ISO 字符串, vaultId, counts, lastDistillAt, entries }`；`entries` 为 `KnowledgeEntry` 完整字段（含 `id`、`vaultId`、`sourceSessionId`、`kind`、`title`、`content`、`tags`、`confidence`、`status`、`createdAt`、`updatedAt`、`recalledCount`、`lastRecalledAt`、`evidenceCount`）。Markdown 导出与 `summary.md` 完全相同，JSON 使用 2 空格缩进并以换行结尾。

### 10.4 Client 查看器与导出入口

- `client/index.tsx` 在每张知识库卡片内渲染 `VaultInspector`（详见 §9.1）。`VaultInspector` 使用 `vault-read` 的 AbortController（15s 超时）、`normalizeVaultSnapshot` 过滤畸形条目并重算计数（含 `summaryWriteError`）、`sortViewerEntries` 将活跃排在待审前并按更新时间/置信度排序；筛选完全在客户端进行。`vault-entry-update`/`vault-entry-delete` 成功后直接采用返回快照，不再额外读取；`entry-conflict` 单独提示并保留草稿，其它保存/删除/导出错误在面板内显示，编辑草稿保留以便重试；加载失败显示错误条与重试。保存表单只对标签字段做“原数组未改动则原样发送，否则解析分隔符”的处理，避免误拆分历史标签；`expectedUpdatedAt` 取自加载时条目快照。
- 卡片“导出”调用 `vault-export {format:'all'}`，面板按钮使用 `md`/`json`；返回的 `displayPath` 以 `~/...` 显示在行内状态文本中。导出与查看都只提交 `vaultId`，不能指定磁盘路径；卡片摘要提示由当前（未保存）的 `path` 派生，仅在无脏草稿时显示实际自动摘要路径，脏草稿时改为保存提示并禁用按钮。

### 10.5 与既有存储/召回的关系

- 不改变 SQLite schema（仍为 v2）与召回排序；新增的 `updateEntry`/`deleteEntry` 复用现有 `knowledge_entries`/`knowledge_fts`/`vault_meta` 表，写 FTS 与计数的方式与 upsert 一致。人工修正后的条目在下一次检索立即参与排序；当前会话已缓存的召回快照仅维持到下一轮 pre-step 刷新。
- 摘要与导出是额外的本地明文文件；卸载插件不会删除它们（与 `kb.sqlite` 相同），删除后启动/查看会重新生成摘要。插件不读取这些文件作为状态来源。

## 11. 清理与错误处理

- `ctx.effect` 的 disposer（`index.ts`）：`await lifecycle.dispose()` → `recall.clear()` → 依次 `store.close()`。
- 所有 `ctx.on` / `tools.register` / `systemPrompt.context` 注册都属于插件 context，由 Cordis 卸载自动撤销。
- 单个会话的抽取/读取/写入失败不影响其他会话；后台任务 catch 记录，不产生未处理 rejection。
- 配置非法、SQLite 打开失败等在 `apply` 阶段抛出，插件加载失败并在日志中可见；不会带病启动。

## 12. 验证与限制

- 测试命令：`pnpm test`（`node --test` 自动发现 `test/*.test.mjs`）；`pnpm run build` 为 `tsc -p tsconfig.json && node scripts/build-client.mjs`；`pnpm run typecheck` 同时检查 Host 与 Client TSX。
- 已在本地完成 SQLite/FTS5、规则与 LLM（mock stream）、pre-step→context、生命周期、Host apply 集成、中文/Unicode 知识库名称、schema v1→v2 迁移、归档沉淀模型来源（`follow`/`fixed`/旧配置推断/DSH 默认模型回退）、模型目录/`models` RPC、推理等级下拉、工作区默认无知识库与归档跳过，以及自动摘要/查看/修正/导出（`summary.md` 生命周期、`KbStore` 变更通知、`vault-*` RPC 与 Client 查看面板）测试。
- `dsh-personal-kb@0.1.2` 适配 DSH `0.4.0-rc.1` 时曾把 timer 服务键从 `timer` 迁移到 `std:timer`；0.2.0 移除每日检查后已不再注入或依赖 timer。其余 0.4.0 破坏面经逐项核对未触及本插件——未使用被移除的 `Workspace.path` / `Workspace.status()`，未监听 `workspace/session-stop`（改为 `{ sessionIds }`），`ctx.on`/`ctx.once` 未用布尔第三参数，未使用 `remote.*` / `connection.authentication` / `uiSession.*` 关联服务键（`:` 迁移），未调用 `ctx.agentLoop.create()`，未做 `@deepseek-ai/dsh-llm` 模块扩充声明。Host 侧 `workspaceRegistry.list()` / `sessionIds` / `getSessionHeaders()` / `archivedSessionIds` / `unarchiveSession()`、`workspace/session-archived` 与 `workspace/session-unarchiving`、`sessionQuery.readSession()`、`sessions` 服务、`agent/pre-step`、`session/disposed`、`systemPrompt.context()`、`tools.register()`、`configEditor.edit()`、`connection.rpc.handle()` 及 `agent-loop` 的 assemble → pre-step → refreshContext 顺序均对照 0.4.0-rc.1 官方类型/源码核对；Client 侧 `plugins.bundle.config`（仍以包名为 key）、`settings.section` / `settings.section.icon`、`contextMenus`（workspace target）、`contextMenu.icon`、slot `inject` 面、`locale.register/bind`、`connection.rpc.call` 与 `__ModuleLoader__.load` 同样保持兼容。0.2.0 新增的模型目录与默认模型读取通过可选的 `ctx.get('modelController')`、`ctx.get('llm')`、`ctx.get('agentDefaultModel')` 访问，不加入 `inject` 必需服务；服务缺失时按降级/不可用处理，不影响插件加载。
- 在 `0.4.0-rc.1` 依赖集下（Node `24.22.3`，Cordis `4.3.0`，Schemastery `3.21.0`，无 `cordis-plugin-timer`）运行 `pnpm run check`（Host+Client typecheck 与全部测试）与 `pnpm run build`：全量 **143 项测试通过**，`dist/` 已按最终源码重建（包含更新后的 `dist/client.js`、`dist/kb-router.*`、`dist/kb-lifecycle.*`、`dist/kb-workspace-routes.*`、`dist/tools.*` 等）。
- 0.3.0 摘要/查看/导出验证：`test/summary.test.mjs` 10 项覆盖摘要格式/排序/空库、时间与路径辅助、`KbStore` 变更通知（知识/元数据触发、召回计数不触发、回调异常不破坏写入）、修正校验/FTS/计数与删除、严格标题/标签校验与含逗号标签保留、并发 `expectedUpdatedAt` 冲突、`summary.md` 启动生成与内容、查看接口修正/删除、导出 md+json/防覆盖/失败码，以及摘要写入失败时返回快照警告、导出报错；`test/settings-rpc.test.mjs` 新增 2 项覆盖 `vault-*` 端点及 expectedUpdatedAt/冲突映射；`test/plugin.test.mjs` 新增 1 项验证 `apply` 启动生成摘要与 `kb_add` 后刷新；`test/client.test.mjs` 新增 8 项覆盖卡片按钮/导出/脏配置禁用、查看面板加载/筛选/定向导出/关闭、条目表单校验与保存、删除二次确认、加载错误重试与保存失败保留草稿、摘要写失败警告、未改标签保留与单个标签长度校验、并发冲突保留草稿、导出期间锁定替代关闭入口。本机 DSH `0.4.0-rc.1` Desktop 下通过 `plugin_manager` 重载 `include:personal-kb`、刷新页面后实测：`self_default` 与 `pilot` 的查看面板正常加载摘要与条目，条目搜索/状态/类型筛选、修正并保存、删除二次确认与删除、Markdown/JSON 导出均正常；在 `pilot` 中用临时条目验证“修正 → `summary.md` 立即更新 → 删除 → 摘要恢复 8 条”，随后临时条目已删除且数据库恢复原状；导出文件写入 `~/.dsh/kb/<vault>/exports/`。未在真实 provider 上重新验证蒸馏，未在真实窗口验证磁盘/网络故障分支或并发冲突 UI（由自动化测试覆盖）。
- 0.4.0 无知识库默认验证：`test/workspace-routes.test.mjs` 覆盖无选择/悬空选择不回退路径或默认库、清除 stale pin、未归属工作区会话继续按路径路由；`test/plugin.test.mjs` 覆盖无库工作区下 `kb_add`/`kb_search` 被拒绝、自动召回为空、归档直接跳过且不读日志/不写 pending、不改归档状态；`test/lifecycle.test.mjs` 覆盖旧 `queued` 标记在切换为无库后关闭且不蒸馏、不复用 preferred vault；`test/client.test.mjs` 针对实际 `dist/client.js` 覆盖设置页下拉与右键菜单的“无知识库”选项、保存 `null`、toast 与中英文文案键。本机 DSH `0.4.0-rc.1` Desktop Host 下已通过 `plugin_manager` 将 `include:personal-kb` 从 enabled false 切回 true（`application: applied`），`cordis_inspect` 确认 Host Config 条目仍为 schema、`settings.section` 中 `personal-kb-workspaces` occupant `active=true`；未在真实窗口点击设置页或执行真实归档。
- 0.2.2 推理等级下拉验证：本轮为 Client-only 变更（仅 `client/index.tsx`、`test/client.test.mjs`、`dist/client.js`；Host `src/` 未改），`test/client.test.mjs` 新增 7 项，覆盖：固定模型自身 `reasoning.efforts` 及目录声明顺序、follow 模式目录并集与规范排序/未知 id、自动项与保存空值、已保存不支持/未知旧值保留并选中并标注不可用（目录刷新/重新读取/保存其他字段均不改写）、用户主动更换固定模型或切到固定模式自动选默认模型时的清理与保留、目录无 `reasoning` 元数据或目录失败时仅“自动”且已保存值保留、旧超长值校验并阻止保存、中英文文案键一致；测试使用 fake `models` 目录与 React test renderer，针对实际 `dist/client.js`。Host 的 `reasoningEffort` 语义（空值经 `llm.resolveModelInfo` 选最低等级、显式值原样传给 `llm.stream`、schema 最长 64 字符）未变，由原有 Host 测试覆盖。本机 DSH `0.4.0-rc.1` Desktop Host 下已通过 `plugin_manager` 重载 `include:personal-kb`（enabled false→true，application applied），并用 `cordis_inspect` 核对 Host Config 条目仍为 schema/加载、`Slots.listSubTree` 中 `plugins.bundle.config` 槽位的 `dsh-personal-kb` occupant `active=true`；本轮 Host 实时 schema 无新字段。未在真实窗口点击设置页、未调用真实 `modelController`/`models` RPC，也未做真实 provider 抽取或真实归档/取消归档验证。
- 0.2.0 变更验证：旧 `daily` 配置可被加载器忽略（插件正常加载，测试断言不创建任何定时器）；`resolveConfig`、Client 设置页与 RPC 接受中文知识库名称并拒绝空格、斜杠、前导符号、超长等非法名称；中文名称可用于 SQLite/FTS5 存储、工作区映射、`<knowledge-recall>`、`kb_search`/`kb_add` 输出与设置页显示；v1 数据库首次打开时自动迁移到 v2 并保留 `last_distill_at` 与知识条目。
- 0.2.1 改名接管：把旧 id 的库用新中文名称、相同数据目录重新打开时，旧条目/FTS/会话状态/蒸馏记录归到新 id，`last_distill_at` 与 `entry_count` 保留；再次以新名称打开不会重复接管；存在多个旧 id 时保持原样；`WorkspaceVaultStore` 把旧 id 的工作区选择改写为新名称并持久化；`apply` 集成下 `kb_search` 可检索改名前的条目。`dist/client.js` 的“知识库名称”提示同步说明数据目录不变即可保留已有知识。
- 0.2.0 模型来源更新验证：`distill.modelMode` 在 schema 中保留，缺省时按 provider/model 推断（两者都非空 → `fixed`，否则 → `follow`），`fixed` 缺路由与非法枚举被 `resolveConfig`/RPC 拒绝；`follow` 下保留的 provider/model 不参与路由；`follow` 依次使用会话最后 `request/header` 与 `agentDefaultModel.currentSelection()` 回退，`fixed` 忽略会话路由；`apply` 集成与推理等级逻辑；`normalizeModelCatalog`/`loadModelCatalog` 的 `modelController.catalog()` 优先、`llm` 回退、部分服务商失败与服务缺失；`models` RPC 的 owner 校验、正常/不可用/`models-failed` 与 `installSettingsRpc` 接线；Client 模型来源切换、目录分组与显示名、不可用模型、旧配置推断、目录失败重试不阻塞保存、空/部分失败提示、隐私提示与固定模式校验。以上均由自动化测试与 fake `modelController`/`llm`/`agentDefaultModel`（Client 使用 React test renderer）验证。
- 此前在运行中的 Desktop Host（`0.3.0-rc.4` / `0.4.0-rc.1`）验证过：bundle 安装/重载、配置 schema 投影、`kb_search`/`kb_add` 真实工具调用；Client 重载后实时 `Slots.listSubTree` 显示 `plugins.bundle.config` slot 中 `dsh-personal-kb` occupant `active=true`；未认证探测 `/personal-kb/read` 返回 401（与缺失路由 405 区分），证明 RPC 通道已挂载且要求认证。0.2.0 在本机 DSH `0.4.0-rc.1` Desktop Host 下验证：含旧 `daily` 段的 profile 可正常加载；重载插件后实时 Config schema 已无 `daily` 且 id 模式为 `^[\p{L}\p{N}][\p{L}\p{N}._-]{0,63}$`；实时工具列表只保留 `kb_search`/`kb_add`；profile 中残留的 `daily` 配置段已清理；client slot 中 `dsh-personal-kb` occupant 仍为 `active=true`。本轮模型来源更新也在本机 Desktop Host 下重载插件并用 `cordis_inspect` 核对实时 Config schema：`distill.modelMode` 已出现（枚举 `follow`/`fixed`，默认 `follow`），插件仍为 active；未在真实窗口点击设置页、未调用真实 `modelController`/`models` RPC，也未做真实 provider 抽取或真实归档/取消归档验证。
- 自动化测试覆盖：`test/workspace-routes.test.mjs` 8 项、`test/settings-rpc.test.mjs` 13 项（含 workspace-read/save、vault-read/entry-update/entry-delete/export 的 owner/payload/错误映射与不可用）、`test/client.test.mjs` 38 项（含工作区设置页、右键菜单、主题可读性、模型来源/目录与推理等级下拉，以及知识库卡片查看/导出/脏配置禁用、查看面板摘要/筛选/定向导出、条目校验保存、删除二次确认、加载失败重试与保存失败保留草稿、摘要警告、标签保留/长度、并发冲突与导出期间锁定）、`test/summary.test.mjs` 10 项、`test/store.test.mjs` 16 项、`test/router.test.mjs` 8 项、`test/plugin.test.mjs` 12 项、`test/lifecycle.test.mjs` 20 项、`test/distill.test.mjs` 12 项、`test/recall.test.mjs` 2 项、`test/model-catalog.test.mjs` 4 项；全量 **143 项通过**。
- 0.3.0 已在真实 DSH Desktop 窗口验证设置页新交互；仍未逐项验证：真实鼠标点击保存配置、真实 `modelController` 模型目录与 `models` RPC、真实 provider 的 LLM 流式抽取（实际调用涉及真实 token 与数据外发）、真实归档/取消归档（生命周期用真实事件契约与 fake registry 验证）、图标视觉，以及导出/摘要的磁盘写失败与超时 UI（由自动化测试覆盖）。
- 不做向量嵌入、不做跨库检索、不提供专门的待审 approve/reject 工具（可在查看/修正面板逐条改为活跃或删除）、不删除会话。
