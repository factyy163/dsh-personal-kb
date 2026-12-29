# 个人知识库（dsh-personal-kb）

一个完全自研的 DeepSeek Harness 插件（Host + 轻量 Client 设置面板）：为每个项目工作区绑定独立知识库（名称支持中文等 Unicode 字母），按需把相关知识注入模型上下文，在会话归档时自动沉淀知识。不依赖 `memory-eternal`、`dsh-memory-skill` 或任何第三方记忆插件的内部实现。

[npm](https://www.npmjs.com/package/dsh-personal-kb) · [GitHub](https://github.com/factyy163/dsh-personal-kb) · [更新日志](CHANGELOG.md) · MIT License

> 目标运行版本：DeepSeek Harness `0.4.0-rc.1`（Cordis `4.3.0`），Node.js `>= 24.22.3`（使用内置 `node:sqlite` 与 FTS5）。0.2.0 起不再包含每日检查与定时器调度。

## 功能

- **多项目路由**：`vaults` 中配置工作区路径前缀；最长前缀优先，按路径边界匹配（`/work/alpha` 不会误匹配 `/work/alphabet`）。会话首次使用时解析一次并固定在会话级缓存中，同一会话的召回、工具与归档沉淀始终使用同一个库。
- **中文知识库名称**：`vaults[].id`（设置页显示为“知识库名称”）支持中文、字母、数字、`.`、`_`、`-`，以中文/字母/数字开头、最多 64 个字符；名称会原样用于配置、工作区选择、`<knowledge-recall>`、`kb_*` 工具输出与 SQLite 存储。**重命名已有知识库**时只要数据目录不变，插件打开数据库会自动把旧 `vault_id` 的条目、FTS 索引、会话状态与蒸馏记录归到新名称下，工作区选择也会跟随迁移；若同时更换数据目录，则视为一个全新的库。
- **工作区级知识库选择**：在 **Settings → 工作区知识库** 为每个工作区直接选择一个库，或在侧边栏工作区右键菜单 → **知识库** 中快速切换；选择立即生效并优先于路径前缀/默认库，支持切回“自动”。
- **SQLite + FTS5 存储**：每个库一个 `kb.sqlite`，WAL 模式；中文按 CJK bigram 切词，英文按小写词切词，BM25 + 查询覆盖率 + 置信度 + 历史召回次数综合排序。
- **按需召回注入**：每轮新输入到达时（人类消息或 `schedule`/`goal` 等自动唤醒），在 `agent/pre-step` 中用本轮输入检索；结果写入会话缓存，`systemPrompt.context` 的同步 `text()` 在随后的 `refreshContext()` 中读取并注入一个 `<knowledge-recall>` 参考块。不是全量注入，也不会在检索里 `await`。
- **归档即沉淀**：监听 `workspace/session-archived`，按“模型来源”（`distill.modelMode`）抽取 `fact` / `preference` / `procedure` / `warning`：默认 `follow` 跟随归档会话最后一次请求的模型（会话没有任何请求记录时回退 DSH 默认模型），也可设为 `fixed` 固定模型；LLM 不可用或失败时回退到规则抽取。相似条目合并强化，低置信度条目进入待审池。
- **冲突不静默覆盖**：同一 `kind` 的相似条目如果出现数值/版本变化、否定极性不同或明确的变更线索，不会当作重复合并，而是保留为新条目，避免静默覆盖旧结论。
- **失败不隐藏**：沉淀失败时调用官方 `workspaceRegistry.unarchiveSession()` 恢复会话显示；若插件卸载/崩溃留下 `queued`/`distilling` 状态，下次加载会续跑。
- **`kb_*` 工具**：`kb_search`、`kb_add`，与自动召回共享同一个 `store.search` / `upsert`。
- **Client 设置面板**：在 **Plugins → 个人知识库**（bundle 详情页）内直接编辑全部配置——知识库列表/中文名称/路由前缀、召回与蒸馏；归档沉淀区用“模型来源”单选（跟随对话 / 固定模型）选择抽取模型，固定模型从与对话模型选择器同源的模型目录下拉中挑选，不再手填 provider/model 文本；推理等级也改为模型目录驱动的下拉（自动 / 目录声明的等级），不再手填文本。保存经 Host 的 `configEditor` 校验并写入当前 profile。无需手动改 YAML。插件管理器的标题、描述、图标与详情页（README 回退）均已提供。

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

> 仓库自带的默认配置包含作者环境的示例：一个匹配 `~/Documents/deepseek-harness` 的 `dsh` 库和 `general` 兜底库。公共安装后请按自己的项目路径在 Client 设置面板中调整；不需要的示例库可移除（只删配置，不删磁盘上的数据）。`id` 可以改成中文名称，例如 `项目知识库`。

```yaml
vaults:
  - id: dsh                          # 知识库名称，支持中文，如 项目知识库；以中文/字母/数字开头，最多 64 个字符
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
  modelMode: follow                  # follow：跟随归档会话最后请求的模型（无请求记录时用 DSH 默认模型）| fixed：只用下面的 provider/model
  provider: ""                       # 固定模式必填；follow 模式下可保留为“记住的固定选择”但不生效
  model: ""                          # 与 provider 必须同时填写或同时留空；旧配置缺少 modelMode 时按两者推断
  maxTokens: 4096
  temperature: 0.2
  reasoningEffort: ""                # 留空=自动选模型声明的最低等级；设置页从模型目录声明的等级中选择（最长 64 字符）
  timeoutMs: 90000
  concurrency: 1                     # 同时处理的归档蒸馏数（1–4）
  minConfidence: 0.65                # 低于此值的候选进入待审池
  maxItems: 8                        # 单次蒸馏最多写入条目
  maxTranscriptChars: 24000
  maxMessageChars: 3000
  dedupSimilarity: 0.82              # 同 kind 内容相似度达到此值则合并强化
  fallbackToRules: true              # 仅 auto 模式：LLM 失败时回退规则抽取
```

可选顶层配置 `workspaceRoutesPath`（默认 `~/.dsh/kb/workspace-vaults.json`）指定工作区 → 知识库映射文件的位置；常规使用无需设置，Client 设置面板也不暴露该高级字段。

配置由 Schemastery 在加载时校验；跨字段约束（唯一名称、路径去重、默认库数量等）在 `resolveConfig()` 中检查。`distill.modelMode` 的枚举与路由约束同样在 `resolveConfig()` 中检查：`fixed` 模式必须同时提供 `provider` 与 `model`；`follow` 模式下两者可同时为空，也可保留已记住的固定选择（不参与路由）；只填其中一个始终报错。旧配置缺少 `modelMode` 时，若 `provider`/`model` 都已填写按 `fixed` 兼容（保持 0.1.x 的固定模型行为），否则按 `follow`。`distill.reasoningEffort` 是长度不超过 64 字符的字符串：留空表示由 Host 自动选择模型声明的最低推理等级，非空值原样传给 `llm.stream`；设置页会从模型目录声明的等级中选择，并对其做 trim。修改插件配置后由 DSH Loader 重新加载插件（配置字段不是 volatile；修改会重建插件实例并重新打开存储）。

> **从 0.1.x 升级**：每日检查已移除，`daily` 配置段与 `kb_daily_report` 工具不再存在。旧 profile 中残留的 `daily` 字段会被加载器忽略（不会阻止插件启动），并在 Client 设置页下一次保存时自动从配置中删除；`~/.dsh/kb/daily/` 下的历史报告不会被自动删除，可按需手动清理。旧 `kb.sqlite` 在首次打开时会自动把 schema 从 v1 迁移到 v2（删除已无用的 `last_daily_at` 列）。

### Client 设置面板

打开 DSH 侧栏 **Plugins**（插件），在 **Installed plugins** 中进入 **Personal knowledge base / 个人知识库**，设置区就显示在插件描述与组件行之间。它也会随插件更新自动出现在该 bundle 页面（`plugins.bundle.config` slot，key 为 `dsh-personal-kb`）。

面板分为三块：**知识库（vaults）**（添加/移除库、名称、数据目录、工作区匹配前缀、默认库）、**按需召回**、**归档沉淀**。知识库名称支持中文、字母、数字、`.`、`_`、`-`（最多 64 个字符）。所有字段都在同一草稿中编辑；有未保存更改时会出现提示，可“放弃更改”“重新读取”或“保存设置”。客户端先检查数字范围、知识库名称/路径冲突、默认库数量、固定模式是否已选模型、provider/model 成对规则与推理等级长度（≤64）；保存时 Host 再用与插件启动相同的 `resolveConfig()` 做跨字段校验，通过 `configEditor.edit()` 写入并重载插件，失败会返回明确错误。

**归档沉淀的模型来源**：`distill.mode` 之后是“模型来源”单选——**跟随对话**（使用归档会话最后请求的模型；无请求记录时用 DSH 默认模型）或**固定模型**（始终使用所选模型，与归档会话无关）。选择固定模型时显示模型下拉，它来自与对话模型选择器同源的模型目录（Host 优先调用 `modelController.catalog()`；该服务不可用、形状不符或失败时回退到 `llm.listProviders` / `listModels` / `resolveModelInfo`），按服务商分组并显示模型名称，`deepseek-account` 排在最前且在中英文界面分别显示为“DeepSeek 账号 / DeepSeek Account”。切换模型来源不会丢失已保存的固定路由：跟随对话时仍把 `provider`/`model` 作为“记住的固定选择”保留在配置里但不生效；切到固定模型时若已有路由就继续使用，否则自动选中目录默认模型（不在目录中时取第一个模型）。若已保存的固定模型不在当前目录中（例如服务商被移除或目录暂不可用），下拉会在“已保存的选择”分组中保留并标注“不可用”；固定模式未选模型、或 provider/model 只填一个时会阻止保存并给出提示。模型目录加载中、为空、部分服务商失败都会显示提示；加载失败时提供“重试”按钮，也可随时“刷新模型列表”。模型目录的加载独立于配置读写，失败不会阻塞读取或保存现有配置。隐私提示随模型来源动态显示：跟随对话说明会话文本会发送给归档会话最后请求的模型（无请求记录时为 DSH 默认模型），固定模型说明会发送给所选固定模型服务商；`distill.mode: rule` 时不显示隐私提示。

**归档沉淀的推理等级**：`distill.reasoningEffort` 不再使用文本框，而是与对话模型选择器一致的推理等级下拉（`data-pkb-field="distill.reasoningEffort"` / `data-pkb-effort-select`），跟随对话与固定模型两种来源下都显示。首项为**自动（模型最低等级）**（value 为空，保持“留空由 Host 选模型声明的最低等级”的语义）。其余选项来自 `models` 返回的模型目录中 `reasoning.efforts` 元数据：固定模型且所选模型在目录中时，只列出该模型声明的等级（按目录顺序，显示 `name`）；跟随对话、所选模型不在目录、或模型目录仍在加载/加载失败时，汇总目录中所有模型声明的等级（按 `off`/`minimal`/`low`/`medium`/`high`/`xhigh`/`max` 排序，未知 id 按首次出现顺序追加，按 id 去重）；目录中没有任何推理等级元数据时只提供“自动”。若已保存的非空等级不在当前选项中，下拉会保留该值并标注“不可用”，不会静默改写；用户可改回“自动”或选择其他等级，保存其他字段时该值保持不变。用户主动更换固定模型（含切到固定模式时自动选中默认模型）时，若新模型在目录中但不支持当前等级（或未声明任何等级），会把 `reasoningEffort` 清空为 `""`，支持则保留；目录晚加载、刷新或“重新读取”本身不会改写已保存的等级。旧配置中超长（>64 字符）的等级会保留在表单中并提示“推理等级最多 64 个字符”，在改选为有效选项或“自动”前无法保存。Host 侧行为不变：空值由 Host 通过 `llm.resolveModelInfo` 选择模型声明的最低等级，显式值原样传入 `llm.stream`，配置 schema 仍限制最长 64 字符。

保存后插件会重新加载：正在运行的蒸馏任务被安全中止并回写 `queued`，已排队/可在下次加载续跑的任务会在新实例中继续；页面通过回读新实例确认保存结果，如果保存响应因重载中断，会自动轮询确认。编辑的是普通（非 volatile）插件配置，因此不会热更新当前实例，也不存在“已保存但只在部分服务生效”的状态。

面板通过仅 owner 可调用的 Connection RPC 通道 `/personal-kb`（`read` / `save` / `models`）与 Host 通信；`models` 返回与对话模型选择器同源的模型目录 `{ groups, failures, default }`（Host 既没有 `modelController` 也没有可用的 `llm` 列表能力时返回 `personal-kb/models-unavailable`），其中每个模型可带 `reasoning.efforts` 元数据，用于填充固定模型下拉与推理等级下拉，不参与配置读写；`read` 返回的配置包含规范化后的 `distill.modelMode` 与 `distill.reasoningEffort`。通道不读取/改写 `cordis.patch.yml` 文本，也不访问令牌或凭据。配置中的路径仍保留 `~` 写法（写回时会把位于用户主目录下的绝对路径折算回 `~/...`）；`distill.provider` 与 `distill.model` 必须同时填写或同时留空（`fixed` 模式还必须两者都非空；`follow` 模式允许保留已记住的固定选择），否则保存会被拒绝。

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
~/.dsh/kb/pending-archives.json  # 冷会话（暂无 cwd）等待后台路由的归档队列（默认位于 workspaceRoutesPath 同目录）
~/.dsh/kb/workspace-vaults.json  # 工作区 → 知识库的选择（可选 workspaceRoutesPath 重定向）
```

SQLite 表：`knowledge_entries`、`knowledge_fts`、`vault_meta`、`session_states`、`distill_runs`。设计细节与完整 schema 见 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)。

## 工具

| 工具 | 作用 |
|---|---|
| `kb_search` | 在当前会话绑定的库中检索。支持 `query`、`kind`、`limit`、`tags`、`include_pending`、`min_confidence`。与自动召回共享同一检索和排序逻辑；命中会累计 `recalled_count`。 |
| `kb_add` | 主动写入一条知识（`kind` / `content` / 可选 `title` / `tags` / `confidence`）。相似条目合并强化，低置信度进入待审池；不写密钥等敏感信息。 |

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

更细的竞态处理：取消归档后、`archivedSessionIds` 尚未提交移除的窗口内，排队任务会直接跳过；正在运行的任务完成后按实际归档状态写 `unarchived`。如果某个会话在旧蒸馏还在运行时就被重新归档，本插件会记录一次重跑请求，旧任务释放后自动读新日志再沉淀一次。对于既不在 live store、也没有 workspace header 的冷会话，插件先把 id 写入 `pending-archives.json`（默认 `~/.dsh/kb/pending-archives.json`，与 `workspaceRoutesPath` 同目录），后台读取 `snapshot.session.cwd` 后再决定归属库；重启后该文件也会被续跑。若补偿性 unarchive 失败且会话仍处于 archived，下一次启动会重试恢复显示。

若不想让归档触发任何 LLM 调用，可设置 `distill.mode: rule`。抽取模型由 `distill.modelMode` 决定：

- `follow`（默认；旧配置中 provider/model 都为空时也按此处理）：反向扫描该会话快照，使用最后一条带完整 provider/model 的 `request/header`；会话没有任何请求记录时回退到 DSH 默认模型（`ctx.get('agentDefaultModel').currentSelection()`）。`distill.provider`/`distill.model` 可以保留为记住的固定选择，但在 follow 模式下不参与路由。
- `fixed`：只使用 `distill.provider` + `distill.model`，与归档会话最后使用的模型无关；两者都必须填写，否则插件加载或保存校验会报错。在 Client 设置页中通过模型目录下拉选择。

推理等级方面，Host 行为不变：`distill.reasoningEffort` 为空时自动选择模型声明的最低等级，显式值原样传给 `llm.stream`；Client 设置页改为从模型目录声明的等级中选择（见上文“归档沉淀的推理等级”），旧配置中不在当前选项里的等级会保留并标注“不可用”。旧配置缺少 `modelMode` 且 `provider`/`model` 都已填写时按 `fixed` 兼容（否则按 `follow`；只填其一会被成对校验拒绝）。`auto` 模式下，LLM 失败或仍无可用路由（含 follow 下既无请求记录也无 DSH 默认模型）时回退规则抽取；`llm` 模式失败（包括无路由）则触发上面的恢复逻辑。

## 隐私与安全

- 所有知识保存在本机 SQLite（`~/.dsh/kb/`）；不会上传到任何自建服务。
- `distill.mode: auto`/`llm` 时，会话文本（去掉工具调用/系统消息/运行时快照后的用户与助手文本）会发送到抽取模型所在的服务商：`follow` 模式发送给归档会话最后请求的模型（无请求记录时为 DSH 默认模型），`fixed` 模式发送给 `distill.provider/model` 指定的固定模型服务商。这是实现“归档沉淀”所必需的；如果不希望内容离开本机，请使用 `distill.mode: rule`。
- 自动召回会把知识片段放入模型请求。知识内容来自历史会话与 `kb_add`，可能包含敏感信息；请勿把密钥、令牌、密码或不应进入模型上下文的数据写入知识库。
- 插件本身不直接发起网络请求；只有 `distill.mode` 为 `auto`/`llm` 时，会话文本会按上文发送给抽取模型所属的服务商（跟随对话或固定模型）。已移除的每日版本检查不再请求 npm registry。
- 设置页的 `models` RPC 只读取 DSH 的模型目录元数据（服务商/模型名称、描述、推理等级与默认选择），不读取知识库条目或会话内容；设置页本身也不访问令牌或凭据。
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

- 路由与配置：最长前缀、路径边界、Windows 大小写、会话 pin、配置校验（含 `modelMode` 在 schema 中保留、`resolveConfig` 对旧配置推断及 `fixed` 缺路由报错）；
- 存储：SQLite FTS5 中英文检索、长中文查询尾部主题、标题命中覆盖度、SQL 内标签过滤、召回计数、去重合并/晋升、冲突更新不合并、事务批量写入、重开持久化、状态机记录；改名时自动接管旧 `vault_id` 的数据（含多旧标识保护）；
- 蒸馏：对话消息过滤、转录截断与标签转义、LLM JSON 解析与校验、推理等级选择及其超时、规则抽取、`follow`/`fixed` 模型来源、旧配置推断、会话无请求记录时回退 DSH 默认模型、自动回退；
- 模型目录：`normalizeModelCatalog` 过滤畸形分组/模型/失败项并保留推理元数据与默认选择；`loadModelCatalog` 优先 `modelController.catalog()`（不触碰 `llm`）、形状不符或调用失败时回退 `llm.listProviders`/`listModels`/`resolveModelInfo`、部分服务商失败上报到 `failures`、两个服务都缺失时返回不可用；
- 召回：预算与转义、pre-step 缓存到同步 context 的当轮注入、`schedule` 等自动输入更新、空 turn 清理、缓存清理；
- 中文/Unicode 知识库名称：配置 schema 与 `resolveConfig()` 校验、路由与工作区映射、SQLite/FTS5 读写、Client 设置页与工作区页面显示/保存；已有库改名后的数据库接管与工作区选择跟随；
- 集成：归档补偿、失败恢复、冷会话 pending 文件跨卸载续跑、卸载重启续跑、进行中/排队中重新归档、Host `apply` 的工具/提示/事件注册与真实工具 `execute`；`apply` 在 fixed 模式使用固定模型、follow 模式使用归档会话最后请求的模型，并在会话无请求记录时回退 DSH 默认模型。
- 设置面板：Client 槽位/本地化字典/RPC 注入、读取配置、字段级校验与可访问性（`aria-describedby`/`aria-invalid`/`aria-busy`）、保存、保存响应丢失后的 Host 规范化回读确认、读取超时与重试、脏草稿重新读取确认、隐私警示、空/错/只读状态；“模型来源”单选与固定模型下拉（按服务商分组、显示模型名称、`deepseek-account` 置顶并本地化）、旧配置 `modelMode` 推断、跟随对话时保留“记住的固定路由”、已保存但不在目录中的模型标注不可用、目录加载失败/重试不阻塞配置保存、目录加载中/空/部分服务商失败提示、随模型来源切换的隐私提示、固定模式缺模型校验；推理等级下拉（“自动”项、固定模型自身等级与目录顺序、follow/缺失模型/目录不可用时汇总目录等级与排序、无元数据仅自动）、已保存不支持/未知旧值保留并标注“不可用”且不被刷新/重读/保存其他字段改写、用户更换模型或切到固定模式自动选默认模型时的等级清理与保留、旧超长值校验阻止保存、中英文文案键一致；Host RPC 的 owner 校验、读取（含 home/cwd 元信息）、跨字段校验（含 `modelMode`/`fixed` 路由规则）、`configEditor` 写入与规范化配置返回、`models` 端点的正常/不可用/失败与 `installSettingsRpc` 接线；主按钮使用宿主蓝色 info accent、对比度混合与禁用态可读性的 CSS 回归。
- 工作区知识库：映射文件原子持久化/清除/损坏容错、成员归属（ `sessionIds` 优先、header 回退）、适配器校验、路由覆盖优先于路径/默认库、无 cwd 映射、活动会话重路由与 `invalidateWorkspace`、悬空库回退；Settings 页面加载/保存/清除/空/错/重试、工作区右键菜单子菜单与 toast；`apply` 集成（工具与召回按工作区选择落到对应库）。

最近一次本地全量：**120/120 通过**（Node `24.22.3`，`pnpm run check` 与 `pnpm run build`）。0.2.2 的“推理等级改为模型目录可选下拉”为 Client-only 变更（仅 `client/index.tsx`、`test/client.test.mjs`、`dist/client.js`；Host `src/` 未改），新增 7 项 Client 测试覆盖：固定模型自身等级与目录声明顺序、follow 汇总目录等级与未知 id、自动项与保存空值、已保存不支持/未知旧值保留并标注“不可用”（刷新/重读/保存其他字段均不改写）、用户更换固定模型或切到固定模式自动选默认模型时的等级清理与保留、目录无 `reasoning` 元数据/目录失败时仅自动且已保存值保留、旧超长值校验阻止保存、中英文文案键一致（fake 模型目录 + React test renderer，针对实际 `dist/client.js`）。本机 DSH `0.4.0-rc.1` Desktop Host 下已通过 `plugin_manager` 重载 `include:personal-kb`（enabled false→true，application applied），并用 `cordis_inspect` 核对 Host Config 条目仍为 schema/加载、`Slots.listSubTree` 中 `plugins.bundle.config` 槽位的 `dsh-personal-kb` occupant `active=true`；本轮 Host `src/` 未改，实时 schema 无新字段。未在真实窗口点击设置页，未调用真实 `modelController`/`models` RPC，也未做真实 provider 抽取或真实归档/取消归档验证。0.2.1 补充了已有知识库改名（含中文名）时的数据接管与工作区选择跟随，并由存储、工作区映射和 `apply` 集成测试覆盖。0.2.0 的“归档沉淀模型来源”更新中，模型来源、模型目录与设置页选择器由自动化测试覆盖：路由与 `apply` 集成使用 fake `llm`/`agentDefaultModel`，模型目录测试使用 fake `modelController`/`llm`，设置页使用 React test renderer 针对实际 `dist/client.js` 验证。本机 DSH `0.4.0-rc.1` Desktop Host 下已重载插件并用 `cordis_inspect` 核对实时 Config schema：`distill.modelMode` 已出现（枚举 `follow`/`fixed`，默认 `follow`），插件仍为 active；未在真实窗口点击设置页，未调用真实 `modelController`/`models` RPC，也未做真实 provider 抽取或真实归档/取消归档验证。0.2.0 前期在 DSH `0.4.0-rc.1` Desktop Host 下验证了：含旧 `daily` 配置的 profile 可正常加载；重载后实时配置 schema 已无 `daily`、接受中文/Unicode 知识库名称，工具列表只保留 `kb_search`/`kb_add`；本机 profile 中残留的 `daily` 配置段已清理。Client 设置页对中文名称的显示、校验与保存由基于实际 `dist/client.js` 的自动化测试覆盖（未在本机真实窗口做鼠标点击验证）。此前版本验证过插件重载后 `plugins.bundle.config` 槽位中 `dsh-personal-kb` 注册为 active、`/personal-kb` RPC 路由已挂载（未认证请求返回 401）。设置面板的“保存设置”按钮已在本机 DSH Desktop + 护眼暖纸主题浅色下实际核对：禁用态为浅蓝底深色字、启用态为蓝底白字，均清晰可读。真实 provider 的 LLM 抽取、真实归档/取消归档流程未逐一验证。

## 已知限制

- 设置面板位于插件详情页内，不是独立的 Settings 一级页面；没有待审条目的独立 approve/reject 操作，仍通过 `kb_search(include_pending)` 查看。未保存草稿只在当前页面内存中；离开而丢弃时，脏状态有 beforeunload 提醒（浏览器刷新/关闭），但 DSH 内切换页面不会拦截。
- 工作区知识库选择在 **Settings → 工作区知识库** 和工作区右键菜单中提供；DSH `0.4` 原生“编辑工作区…”对话框没有插件字段 slot，本插件未修改 DSH UI，也未把选择写入 DSH workspace 记录（独立映射文件）。
- 只做关键词/FTS5 召回，不做向量嵌入；中文用 bigram 近似，不能理解完全不同的同义词。
- 归档沉淀的 `follow` 依赖会话日志中至少有一条带完整 provider/model 的 `request/header`；若归档会话完全没有模型请求记录（或所有请求都缺少完整路由），则回退到 DSH 默认模型。如果 DSH 也没有提供默认选择（`agentDefaultModel` 服务缺失或未选择），`auto` 模式会回退规则抽取，`llm` 模式会进入失败恢复；`follow` 模式下配置里保留的 `provider`/`model` 不会被使用。需要完全不依赖会话与默认模型时请选择固定模型。
- 模型目录来自 Host 的 `modelController.catalog()`，不可用或形状不符时回退 `llm` 的服务商/模型列表；两者都不可用时 `models` RPC 返回 `personal-kb/models-unavailable`，设置页显示加载失败并可重试，此时仍可读取/保存配置，只是无法通过下拉新建固定模型选择。已保存但不在目录中的固定模型会显示为“不可用”并保留原值（不会自动改写配置）。目录为空或部分服务商加载失败时会有提示；目录内容取决于当前 profile 已配置的服务商与 DSH 的模型目录。
- 推理等级下拉的选项来自模型目录声明：`follow` 模式汇总目录中所有模型的等级，并不保证归档会话实际使用的模型支持所选等级；若实际模型不支持，蒸馏可能失败，并按 `auto`（回退规则抽取）或 `llm`（触发失败恢复）策略处理。需要精确控制推理等级时建议使用固定模型。模型未声明 `reasoning` 元数据时下拉只能选“自动”（Host 会省略 `reasoningEffort`，由适配器决定默认行为）。
- 固定模型不在目录中（或目录加载失败）时，推理等级选项展示的是目录中所有模型等级的并集，并不代表该模型真实支持；已保存但不在选项中的等级会保留并标注“不可用”，不会自动改写，实际是否被模型接受由适配器决定。旧配置中超长（>64 字符）的推理等级不会自动截断，会保留在表单中并阻止保存，需改选为有效选项或“自动”。
- 待审池暂无独立的 approve/reject/delete 工具；`kb_add` 以高置信度写入相似内容可以合并并触发晋升，其余审核需审阅 `kb_search(include_pending)` 结果或日后扩展工具。
- `session/disposed` 在 `0.4.0-rc.1` 不是归档事件；归档由 `workspace/session-archived` 触发，并采用上文说明的补偿式隐藏。没有“阻止用户删除会话”的官方 API，因此未实现删除拦截。
- LLM 抽取质量取决于模型与 `maxTokens`；`auto` 模式在模型不可用/失败时会回退为规则抽取（质量较低，适合兜底）。
- 当前适配目标为 DSH `0.4.0-rc.1`；`engines.dsh` 声明为 `^0.4.0-rc.1`，Host/Client 依赖对齐 `@deepseek-ai/*@0.4.0-rc.1`、Cordis `4.3.0`、Schemastery `3.21.0`。升级到更高版本前需要按 DSH 升级指南重新核对 Host/Client API。

更完整的模块、表结构、时序与状态机见 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)。
