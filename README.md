# 个人知识库（dsh-personal-kb）

一个完全自研的 DeepSeek Harness 插件（Host + 轻量 Client 设置面板）：为每个项目工作区绑定独立知识库，按需把相关知识注入模型上下文，在会话归档时自动沉淀知识，并提供每日整合与依赖版本检查。不依赖 `memory-eternal`、`dsh-memory-skill` 或任何第三方记忆插件的内部实现。

[npm](https://www.npmjs.com/package/dsh-personal-kb) · [GitHub](https://github.com/factyy163/dsh-personal-kb) · [更新日志](CHANGELOG.md) · MIT License

> 目标运行版本：DeepSeek Harness `0.4.0-rc.1`（Cordis `4.3.0`，timer 服务键 `std:timer`），Node.js `>= 24.22.3`（使用内置 `node:sqlite` 与 FTS5）。

## 功能

- **多项目路由**：`vaults` 中配置工作区路径前缀；最长前缀优先，按路径边界匹配（`/work/alpha` 不会误匹配 `/work/alphabet`）。会话首次使用时解析一次并固定在会话级缓存中，同一会话的召回、工具与归档沉淀始终使用同一个库。
- **工作区级知识库选择**：在 **Settings → 工作区知识库** 为每个工作区直接选择一个库，或在侧边栏工作区右键菜单 → **知识库** 中快速切换；选择立即生效并优先于路径前缀/默认库，支持切回“自动”。
- **SQLite + FTS5 存储**：每个库一个 `kb.sqlite`，WAL 模式；中文按 CJK bigram 切词，英文按小写词切词，BM25 + 查询覆盖率 + 置信度 + 历史召回次数综合排序。
- **按需召回注入**：每轮新输入到达时（人类消息或 `schedule`/`goal` 等自动唤醒），在 `agent/pre-step` 中用本轮输入检索；结果写入会话缓存，`systemPrompt.context` 的同步 `text()` 在随后的 `refreshContext()` 中读取并注入一个 `<knowledge-recall>` 参考块。不是全量注入，也不会在检索里 `await`。
- **归档即沉淀**：监听 `workspace/session-archived`，用会话最后使用的模型（或配置的固定模型）抽取 `fact` / `preference` / `procedure` / `warning`；LLM 不可用或失败时回退到规则抽取。相似条目合并强化，低置信度条目进入待审池。
- **冲突不静默覆盖**：同一 `kind` 的相似条目如果出现数值/版本变化、否定极性不同或明确的变更线索，不会当作重复合并，而是保留为新条目，并在每日报告里标记旧条目“可能过时”。
- **失败不隐藏**：沉淀失败时调用官方 `workspaceRegistry.unarchiveSession()` 恢复会话显示；若插件卸载/崩溃留下 `queued`/`distilling` 状态，下次加载会续跑。
- **每日检查**：本地时间 04:00（可配置）生成 Markdown 报告，列出高相似待整合条目、长期未召回的待降权/待审条目、可能过时的 `fact`、待审池，以及 npm registry 上的可用更新。**只检查，不安装，不自动修改条目。**
- **`kb_*` 工具**：`kb_search`、`kb_add`、`kb_daily_report`，与自动召回共享同一个 `store.search` / `upsert`。
- **Client 设置面板**：在 **Plugins → 个人知识库**（bundle 详情页）内直接编辑全部配置——知识库列表/路由前缀、召回、蒸馏与每日检查；保存经 Host 的 `configEditor` 校验并写入当前 profile。无需手动改 YAML。插件管理器的标题、描述、图标与详情页（README 回退）均已提供。

## 安装

需要 DeepSeek Harness `0.4.0-rc.1`（`engines.dsh: ^0.4.0-rc.1`）；DSH 0.3.x 不兼容本版本。

**从 npm 安装（推荐）**

```sh
dsh plugin --profile <profile> add dsh-personal-kb
```

**从 GitHub 源码安装**

```sh
dsh plugin --profile <profile> add github:factyy163/dsh-personal-kb
```

把 `<profile>` 换成目标 profile 名（例如 `desktop`）。也可以在 DSH Desktop 的 **Plugins → Add plugin** 中填入 npm 包名 `dsh-personal-kb`（或本地目录），确认列表中的 **Personal knowledge base / 个人知识库** 已启用；如页面提示需要重启 DSH 才能加载新的 Client 模块，按提示重启。安装后打开 **Plugins → 个人知识库** 即可看到 Client 设置面板。

> 如果从旧的 Host-only 本地版本升级：先让插件重新加载（或用 `plugin_manager` 重新启用 `include:personal-kb`），然后刷新一次 DSH 页面，使浏览器加载新的 `./client` bundle。

卸载插件不会删除 `~/.dsh/kb/` 下的知识库数据；需要清理时请手动备份后删除对应目录。

## 配置

实际安装的初始配置见 [`cordis.patch.yml`](./cordis.patch.yml)。可调字段：

> 仓库自带的默认配置包含作者环境的示例：一个匹配 `~/Documents/deepseek-harness` 的 `dsh` 库、`general` 兜底库，以及一组示例 `watchPackages`（`@deepseek-ai/dsh`、`dsh-better-sidebar`、`dsh-cost-meter`、`dsh-ops`、`dshmarket`、`dsh-theme-paper-warm`）。公共安装后请按自己的项目路径和已安装插件在 Client 设置面板中调整；不需要的示例库可移除（只删配置，不删磁盘上的数据）。

```yaml
vaults:
  - id: dsh
    path: "~/.dsh/kb/dsh"          # 该库的 SQLite 目录（~ 会展开到用户主目录）
    match:
      - "~/Documents/deepseek-harness"  # 最长前缀优先，按路径边界匹配
    default: false
  - id: general
    path: "~/.dsh/kb/general"
    match: []
    default: true                    # 最多一个默认库；未命中任何前缀时使用

recall:
  enabled: true
  limit: 5                           # 自动召回 top-k（1–20）
  minConfidence: 0.5                 # 自动召回最低置信度
  maxContentChars: 200               # 每条注入内容的最大字符数
  maxTotalChars: 1600                # 整个 <knowledge-recall> 块的最大字符数
  maxQueryChars: 600                 # 作为 query 的用户输入截取长度

distill:
  mode: auto                         # auto | llm | rule
  provider: ""                       # 留空时使用归档会话最后一次请求的模型
  model: ""
  maxTokens: 4096
  temperature: 0.2
  reasoningEffort: ""                # 留空时自动选模型声明的最低推理等级
  timeoutMs: 90000
  concurrency: 1                     # 同时处理的归档蒸馏数（1–4）
  minConfidence: 0.65                # 低于此值的候选进入待审池
  maxItems: 8                        # 单次蒸馏最多写入条目
  maxTranscriptChars: 24000
  maxMessageChars: 3000
  dedupSimilarity: 0.82              # 同 kind 内容相似度达到此值则合并强化
  fallbackToRules: true              # 仅 auto 模式：LLM 失败时回退规则抽取

daily:
  enabled: true
  hour: 4
  minute: 0
  runOnStartupIfDue: true            # 启动时若已过当日检查点且上次未运行，则补跑一次
  reportDir: "~/.dsh/kb/daily"
  lookbackDays: 7
  mergeSimilarity: 0.7
  staleDays: 30
  lowConfidence: 0.5
  conflictSimilarity: 0.45
  maxSuggestions: 20
  checkVersions: true
  watchPackages:
    - "@deepseek-ai/dsh"
  versionTimeoutMs: 10000
```

可选顶层配置 `workspaceRoutesPath`（默认 `~/.dsh/kb/workspace-vaults.json`）指定工作区 → 知识库映射文件的位置；常规使用无需设置，Client 设置面板也不暴露该高级字段。

配置由 Schemastery 在加载时校验；跨字段约束（唯一 id、路径去重、默认库数量等）在 `resolveConfig()` 中检查。修改插件配置后由 DSH Loader 重新加载插件（配置字段不是 volatile；修改会重建插件实例并重新打开存储）。

> `daily.lowConfidence` 默认 0.5，而活跃条目的默认下限是 `distill.minConfidence`（0.65），所以默认配置下“待降权/待审”主要列出长期未召回的待审池条目；若也想让 `confidence` 在 0.65–0.7 附近的活跃条目进入提醒，可把 `daily.lowConfidence` 调到 0.7 以上。

### Client 设置面板

打开 DSH 侧栏 **Plugins**（插件），在 **Installed plugins** 中进入 **Personal knowledge base / 个人知识库**，设置区就显示在插件描述与组件行之间。它也会随插件更新自动出现在该 bundle 页面（`plugins.bundle.config` slot，key 为 `dsh-personal-kb`）。

面板分为四块：**知识库（vaults）**（添加/移除库、标识、数据目录、工作区匹配前缀、默认库）、**按需召回**、**归档沉淀**、**每日检查**。所有字段都在同一草稿中编辑；有未保存更改时会出现提示，可“放弃更改”“重新读取”或“保存设置”。客户端先检查数字范围、知识库标识/路径冲突、默认库数量与 provider/model 成对规则；保存时 Host 再用与插件启动相同的 `resolveConfig()` 做跨字段校验，通过 `configEditor.edit()` 写入并重载插件，失败会返回明确错误。

保存后插件会重新加载：正在运行的蒸馏任务被安全中止并回写 `queued`，已排队/可在下次加载续跑的任务会在新实例中继续；页面通过回读新实例确认保存结果，如果保存响应因重载中断，会自动轮询确认。编辑的是普通（非 volatile）插件配置，因此不会热更新当前实例，也不存在“已保存但只在部分服务生效”的状态。

面板通过仅 owner 可调用的 Connection RPC 通道 `/personal-kb`（`read` / `save`）与 Host 通信；它不读取/改写 `cordis.patch.yml` 文本，也不访问令牌或凭据。配置中的路径仍保留 `~` 写法（写回时会把位于用户主目录下的绝对路径折算回 `~/...`）；`distill.provider` 与 `distill.model` 必须同时填写或同时留空，否则保存会被拒绝。

### 工作区知识库选择

DSH `0.4.0-rc.1` 原生的“编辑工作区…”对话框只提供名称与目录，未开放插件字段的 slot，也没有工作区级设置扩展点；本插件通过官方扩展面提供两个等价入口：

1. **Settings → 工作区知识库**：每个工作区一行，显示名称、路径、会话数与知识库下拉框（`自动` 或任一已配置知识库）；修改后立即保存并反馈。
2. **工作区右键菜单 → 知识库**：子菜单显示当前选择（`✓` 标记），可直接切到某个知识库或 `自动`；保存成功显示 host toast。

映射按稳定的 `workspaceId` 持久化到 `~/.dsh/kb/workspace-vaults.json`（可用顶层配置 `workspaceRoutesPath` 修改），**不触发插件重载**。选择知识库后：

- 该工作区的所有会话（包括已有、冷启动和归档会话）在下次解析时使用所选库；优先于 `vaults[].match` 路径前缀和 `default` 库；
- 修改/清除选择会立即让该工作区的路由 pin 失效并清空召回缓存，下一轮对话、下一次工具调用或归档即按新选择生效（正在运行的单次蒸馏不受中途改变影响）；
- 切回“自动”后恢复按 `cwd` 的最长前缀与默认库规则；若所选知识库之后被删除，自动回退到自动规则，不报错；
- 工作区没有可用 `cwd` 时，只要仍然存在工作区映射，也能按所选库解析。

`workspace-read` / `workspace-save` RPC 端点（同一 `/personal-kb` owner-only 通道）负责读取与保存映射；工作区必须存在于 live registry，且知识库必须仍被配置。当前没有直接向 DSH 原生“编辑工作区…”对话框注入字段的官方机制，因此不要把该选择误当成 DSH workspace 记录的一部分。

### 路由说明

- `match` 是**工作区路径前缀**，不是 glob。`~` 在 `match` 和 `path` 中都会展开。
- 最长前缀优先；长度相同时按配置顺序取第一个。
- 路径匹配按边界进行：`C:\work\alpha` 匹配 `C:\work\alpha` 和 `C:\work\alpha\sub`，不匹配 `C:\work\alphabet`。Windows 下大小写不敏感。
- 会话路由在首次 `agent/pre-step` / 工具调用 / 归档时解析并固定；之后即使工作目录变化，仍使用已固定的库，直到会话释放（`session/disposed` 清理缓存）。
- 没有可用 `cwd` 时不会猜测默认库；只有明确的工作区路径未命中时才会回退到 `default: true` 的库。

## 数据位置

```text
~/.dsh/kb/<vault-id>/kb.sqlite   # 条目、FTS5 索引、会话状态、蒸馏运行记录
~/.dsh/kb/daily/YYYY-MM-DD.md    # 每日检查报告（所有库合并）
~/.dsh/kb/daily/.last-run.json   # 报告时间戳，供调度补跑使用
~/.dsh/kb/pending-archives.json  # 冷会话（暂无 cwd）等待后台路由的归档队列
~/.dsh/kb/workspace-vaults.json  # 工作区 → 知识库的选择（可选 workspaceRoutesPath 重定向）
```

SQLite 表：`knowledge_entries`、`knowledge_fts`、`vault_meta`、`session_states`、`distill_runs`。设计细节与完整 schema 见 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)。

## 工具

| 工具 | 作用 |
|---|---|
| `kb_search` | 在当前会话绑定的库中检索。支持 `query`、`kind`、`limit`、`tags`、`include_pending`、`min_confidence`。与自动召回共享同一检索和排序逻辑；命中会累计 `recalled_count`。 |
| `kb_add` | 主动写入一条知识（`kind` / `content` / 可选 `title` / `tags` / `confidence`）。相似条目合并强化，低置信度进入待审池；不写密钥等敏感信息。 |
| `kb_daily_report` | 默认返回磁盘上最新报告（无报告则生成）；`refresh: true` 立即重新检查所有知识库与 npm 版本并重写当日报告。 |

工具在 PTC 模式下自动可用（通过 `run_code` 中的 SDK 调用），无需额外注册。

## 召回注入时序

DSH `0.4.0-rc.1` 的实际顺序是：

1. `systemPrompt.assemble()`（此时 context 的回调会先被调用一次，可能还是上一轮缓存）；
2. `agent/pre-step` waterfall；
3. `systemPrompt.refreshContext()` 再次执行 context 的 `text()`；
4. 将 refresh 后的 context 渲染为 runtime-context 快照，追加到本轮模型请求。

因此本插件在 `agent/pre-step` 中同步完成检索并更新 `Map<sessionId, RecallSnapshot>`，`systemPrompt.context({ name: 'personal-kb:recall', order: 850, interpolate: false })` 只读取缓存。这样**当轮输入就能注入当轮召回**，且 `text()` 完全同步、不 `await`。最终注入的是 DSH 的 runtime-context 快照（用户角色 `<system-reminder>`），不是 system 角色消息；这是当前 DSH 的官方机制。

召回 query 取自本轮新到达的 user-role 输入，包括人类输入以及 `schedule`、`goal`、`session-auto-resume` 等自动唤醒输入；`runtime-context` 和 `agent-instructions` 这类框架消息不会成为主题。若新 turn 的第 1 步没有任何可作 query 的消息，会清除上一轮缓存；同一 turn 的工具续步则保留当前召回快照。检索不再把长中文问题截到约 33 个汉字：默认 token 预算为 600，覆盖 `recall.maxQueryChars`（默认 600 字符）的整句。

注入示例：

```text
<knowledge-recall vault="dsh" source="personal-kb">
[fact|0.90] 知识库路由: DSH 多项目知识库按工作区最长前缀路由，不会跨项目混用。
[warning|0.85] session/disposed 不是归档信号: ...
</knowledge-recall>
```

内容会去掉换行、截断到 `maxContentChars`，整块不超过 `maxTotalChars`，并转义会提前闭合的 `</knowledge-recall`。它是**参考资料**，不是指令；模型应在新证据与旧条目冲突时优先采用新证据。

## 归档与沉淀

重要差异（相对于最初设计稿）：在 DSH `0.4.0-rc.1` 中：

- `session/disposed` 是会话离开 live store 的通知（以及 agent 销毁等场景），**不是归档信号**；本插件只在该事件清理召回缓存与路由 pin，不会据此归档会话。
- 官方归档接口是 `ctx.workspaceRegistry.archiveSession()` / `unarchiveSession()`；`workspace/session-archived` 在归档集合**已经持久化**后、于 registry 写队列内派发，没有“归档前”拦截点。

因此“先沉淀，后隐藏”实现为**补偿式事务**：

1. `workspace/session-archived` 监听器同步解析库、写入 `session_states.state = 'queued'`，立即返回，不阻塞归档写队列；
2. 后台队列读取完整会话日志（`ctx.sessionQuery.readSession`），调用 LLM（或规则回退）抽取条目并事务写入目标库；
3. 成功：保持归档（`state = 'archived'`），更新 `vault_meta.last_distill_at`；
4. 失败：记录 `state = 'distill_failed'` 与错误，并调用 `unarchiveSession()` 让会话重新出现在列表中，供人工检查；
5. 插件卸载会中止进行中的任务并保留 `queued` 标记；下次加载 `resumePending()` 续跑。若用户手动取消归档，`workspace/session-unarchiving` 会将排队标记关闭。

更细的竞态处理：取消归档后、`archivedSessionIds` 尚未提交移除的窗口内，排队任务会直接跳过；正在运行的任务完成后按实际归档状态写 `unarchived`。如果某个会话在旧蒸馏还在运行时就被重新归档，本插件会记录一次重跑请求，旧任务释放后自动读新日志再沉淀一次。对于既不在 live store、也没有 workspace header 的冷会话，插件先把 id 写入 `~/.dsh/kb/pending-archives.json`，后台读取 `snapshot.session.cwd` 后再决定归属库；重启后该文件也会被续跑。若补偿性 unarchive 失败且会话仍处于 archived，下一次启动会重试恢复显示。

若不想让归档触发任何 LLM 调用，可设置 `distill.mode: rule`；若想固定抽取模型，可同时设置 `distill.provider` 与 `distill.model`。`auto` 模式下，LLM 失败/无路由时回退规则抽取；`llm` 模式失败则触发上面的恢复逻辑。

## 每日检查

- 调度：`ctx.std.timer.timeout()`（`inject` 声明 `std:timer`；Cordis 4.3.0 把 timer 服务键从 `timer` 迁移到 `std:timer`）链式重算下一个本地 `hour:minute`（不是固定间隔），跨夏令时不会漂移。启动时若已过当日检查点且 `.last-run.json` 显示尚未运行，会在 1.5 秒后补跑一次；`enabled: false` 可关闭定时（工具仍可手动 `refresh`）。
- 报告是**建议清单**，不自动合并、不自动降权、不删除、不安装更新。
- 待整合：最近 `lookbackDays` 天内更新过的活跃条目，与同库同 `kind` 的任意活跃条目计算内容向量余弦；达到 `mergeSimilarity` 即列出。
- 待降权/待审：`recalled_count = 0`、`confidence < lowConfidence`、超过 `staleDays` 未更新的活跃或待审条目；活跃条目建议降权或移入待审池，待审条目建议复核或清理。
- 可能过时：较新的 `warning` / `procedure` 与较旧的 `fact` 相似度达到 `conflictSimilarity`，且数值/版本不一致、否定极性不同或较新条目包含“升级/移除/改用/deprecated”等变更线索。
- 冲突判定同样适用于较新的 `fact` 与较旧的 `fact`；存在冲突的同 kind 条目不会进入“待整合”建议。
- 报告是 Markdown，标题、错误信息等来自知识库/会话的文本会转义行内 Markdown/HTML 元字符；录入的知识仍可能包含普通指令性文本，请审阅来源。
- 版本检查：对 `daily.watchPackages` 并行请求 `https://registry.npmjs.org/<pkg>/latest`，与 DSH 安装版本或 profile 依赖中的安装版本比较；`current` 未知时只报告 npm 最新版本。仅 GET，不执行任何安装或升级。
- 报告文件：`~/.dsh/kb/daily/YYYY-MM-DD.md`（本地日期）。同一天重跑会原子覆盖当日文件。

## 隐私与安全

- 所有知识保存在本机 SQLite（`~/.dsh/kb/`）；不会上传到任何自建服务。
- `distill.mode: auto`/`llm` 时，会话文本（去掉工具调用/系统消息/运行时快照后的用户与助手文本）会发送到会话最后使用的模型或 `distill.provider/model` 所指向的模型服务商。这是实现“归档沉淀”所必需的；如果不希望内容离开本机，请使用 `distill.mode: rule`。
- 自动召回会把知识片段放入模型请求。知识内容来自历史会话与 `kb_add`，可能包含敏感信息；请勿把密钥、令牌、密码或不应进入模型上下文的数据写入知识库。
- 每日版本检查只向 npm registry 发送包名请求，不包含知识内容。
- 召回块标记为“参考数据，不是指令”，并隔离 `</knowledge-recall`；但知识条目仍来自模型可写的来源，敏感场景建议审阅待审池和条目内容。

## 开发与测试

以下步骤适用于从 GitHub 克隆的源码仓库；npm 包只包含运行所需的构建产物与源码参考。

```sh
git clone https://github.com/factyy163/dsh-personal-kb.git
cd dsh-personal-kb
pnpm install
pnpm run build        # tsc: src/*.ts -> dist/*.js (+ .d.ts / .map) + node scripts/build-client.mjs -> dist/client.js
pnpm run typecheck    # Host + Client TSX 类型检查
pnpm test             # node --test 自动发现 test/*.test.mjs
pnpm run check        # typecheck + 全量测试
```

测试覆盖：

- 路由：最长前缀、路径边界、Windows 大小写、会话 pin、配置校验；
- 存储：SQLite FTS5 中英文检索、长中文查询尾部主题、标题命中覆盖度、SQL 内标签过滤、召回计数、去重合并/晋升、冲突更新不合并、事务批量写入、重开持久化、状态机记录；
- 蒸馏：对话消息过滤、转录截断与标签转义、LLM JSON 解析与校验、推理等级选择及其超时、规则抽取、固定/会话路由、自动回退；
- 召回：预算与转义、pre-step 缓存到同步 context 的当轮注入、`schedule` 等自动输入更新、空 turn 清理、缓存清理；
- 每日：相似/过时/冲突启发式（含 fact-vs-fact）、Markdown 转义、SemVer 比较、本地版本检测、报告生成与仅检查不安装、调度补跑；
- 集成：归档补偿、失败恢复、冷会话 pending 文件跨卸载续跑、卸载重启续跑、进行中/排队中重新归档、Host `apply` 的工具/提示/事件注册与真实工具 `execute`。
- 设置面板：Client 槽位/本地化字典/RPC 注入、读取配置、字段级校验与可访问性（`aria-describedby`/`aria-invalid`/`aria-busy`）、保存、保存响应丢失后的 Host 规范化回读确认、读取超时与重试、脏草稿重新读取确认、隐私警示、空/错/只读状态；Host RPC 的 owner 校验、读取（含 home/cwd 元信息）、跨字段校验、`configEditor` 写入与规范化配置返回；主按钮使用宿主蓝色 info accent、对比度混合与禁用态可读性的 CSS 回归。
- 工作区知识库：映射文件原子持久化/清除/损坏容错、成员归属（ `sessionIds` 优先、header 回退）、适配器校验、路由覆盖优先于路径/默认库、无 cwd 映射、活动会话重路由与 `invalidateWorkspace`、悬空库回退；Settings 页面加载/保存/清除/空/错/重试、工作区右键菜单子菜单与 toast；`apply` 集成（工具与召回按工作区选择落到对应库）。

最近一次本地全量：**89/89 通过**（Node `24.22.3`，`pnpm run check` 与 `pnpm run build`）。此前在 DSH `0.4.0-rc.1` 的 Desktop Host 上验证过真实工具 `kb_search` / `kb_add` / `kb_daily_report`、日报落盘与 npm 版本检查、插件重载后 `plugins.bundle.config` 槽位中 `dsh-personal-kb` 注册为 active、`/personal-kb` RPC 路由已挂载（未认证请求返回 401），并做过真实 Cordis `4.3.0` + `cordis-plugin-timer` `1.4.0` 最小激活冒烟。设置面板的“保存设置”按钮已在本机 DSH Desktop + 护眼暖纸主题浅色下实际核对：禁用态为浅蓝底深色字、启用态为蓝底白字，均清晰可读。真实 provider 的 LLM 抽取、真实归档/取消归档流程与工作区选择的真实点击/视觉未逐一验证。

## 已知限制

- 设置面板位于插件详情页内，不是独立的 Settings 一级页面；没有待审条目的独立 approve/reject 操作，仍通过 `kb_search(include_pending)` 或日报查看。未保存草稿只在当前页面内存中；离开而丢弃时，脏状态有 beforeunload 提醒（浏览器刷新/关闭），但 DSH 内切换页面不会拦截。
- 工作区知识库选择在 **Settings → 工作区知识库** 和工作区右键菜单中提供；DSH `0.4` 原生“编辑工作区…”对话框没有插件字段 slot，本插件未修改 DSH UI，也未把选择写入 DSH workspace 记录（独立映射文件）。
- 只做关键词/FTS5 召回，不做向量嵌入；中文用 bigram 近似，不能理解完全不同的同义词。
- 每日报告只生成建议，不提供一键应用合并/降权；需要你自己编辑或通过后续工具扩展。
- 待审池暂无独立的 approve/reject/delete 工具；`kb_add` 以高置信度写入相似内容可以合并并触发晋升，其余审核需审阅 `kb_search(include_pending)` 结果或日后扩展工具。
- `session/disposed` 在 `0.4.0-rc.1` 不是归档事件；归档由 `workspace/session-archived` 触发，并采用上文说明的补偿式隐藏。没有“阻止用户删除会话”的官方 API，因此未实现删除拦截。
- `kb_daily_report` 的版本检查访问公共 npm registry；在无网络环境会在报告里显示失败，不影响知识库内检查。
- LLM 抽取质量取决于模型与 `maxTokens`；`auto` 模式在模型不可用/失败时会回退为规则抽取（质量较低，适合兜底）。
- 当前适配目标为 DSH `0.4.0-rc.1`；`engines.dsh` 声明为 `^0.4.0-rc.1`，Host/Client 依赖对齐 `@deepseek-ai/*@0.4.0-rc.1`、Cordis `4.3.0`、Schemastery `3.21.0`。升级到更高版本前需要按 DSH 升级指南重新核对 Host/Client API。

更完整的模块、表结构、时序与状态机见 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)。
