# Changelog

本项目遵循 [Semantic Versioning](https://semver.org/)。更完整的模块设计、API 核对与状态机说明见 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)。

## 0.4.0 — 2026-12-29

### 破坏性变更

- **工作区知识库默认改为“无知识库”**：`Settings → 工作区知识库` 与工作区右键菜单不再提供“自动（按路径前缀 + 默认库）”，改为“无知识库”。工作区没有显式选择（包括新增工作区、映射被清除、所选知识库被删除或悬空）时，该工作区的会话**不自动召回、不在归档时沉淀**，`kb_search` / `kb_add` 会明确提示未绑定知识库；不再回退到路径前缀或默认库。此前停留在“自动”的存量工作区升级后显示为“无知识库”，需要时请重新选择一个知识库。
- **兼容边界**：未归属任何工作区的会话仍按 `vaults[].match` 路径前缀与 `default` 库路由；配置格式、`workspace-vaults.json`（`version: 1`）以及 `/personal-kb` 的 `workspace-read` / `workspace-save` 契约不变（`vaultId: null` 仍表示清除工作区选择，现在语义为无知识库）。

### 改进

- **路由**：`KbRouter.resolveForSession` 对归属于工作区的会话只使用显式选择；无选择、悬空或已删除时清除该会话旧 pin 并返回 `null`，不会复用旧 pin 或 cwd 路径规则。新增 `hasWorkspace(sessionId)` 供工具、召回与归档区分“工作区明确无库”和“未归属工作区的冷会话”。
- **归档跳过**：`KbLifecycle` 在工作区无知识库时直接跳过归档后续处理：不读取会话日志、不调用 LLM、不写 pending-routing、不改动归档状态，也不做失败补偿；若切换前已有排队/运行中的旧任务，`resolveVaultSync` 不会复用 preferred vault，排队标记会关闭为 `unarchived`，`rerunRequested` 也不会在无库工作区上重跑。
- **工具提示**：`kb_search` / `kb_add` 在无库工作区提示“当前工作区未绑定任何知识库；请在 设置 → 工作区知识库 中为该工作区选择一个知识库”，未归属工作区时提示配置路径前缀或默认库。
- **Client**：工作区设置页与右键菜单选项改为“无知识库”，新工作区默认选中；保存清除调用 `workspace-save { vaultId: null }`，反馈改为“不绑定知识库”；新增说明文案解释新工作区默认无库、路径前缀/默认库仅用于未归属工作区的会话；知识库 `match` / `default` 字段提示同步限定适用范围。
- **文档**：README、架构文档与中英文插件描述同步更新工作区选择、路由、归档与测试覆盖说明。

### 验证

- Host + Client 类型检查通过；**143/143** 项自动化测试通过（`pnpm run check`）；`pnpm run build` 重建 `dist/`。
- 新增/调整测试覆盖：工作区无选择/悬空选择不回退路径或默认库并清除 stale pin、未归属工作区会话继续按路径路由、无库工作区 `kb_add`/`kb_search` 与自动召回均不绑定、无库工作区归档不读日志/不入 pending/不改归档状态、工作区切换为无库后旧排队任务关闭且不蒸馏；Client 设置页下拉与右键菜单显示“无知识库”并保存 `null`，中英文文案键一致。
- 本机 DSH `0.4.0-rc.1` Desktop Host 下通过 `plugin_manager` 将 `include:personal-kb` 从 enabled false 切回 true（`application: applied`）；`cordis_inspect` 确认 Host Config 条目仍为 schema、`settings.section` 中 `personal-kb-workspaces` occupant `active=true`。未在真实窗口点击设置页或执行真实归档。

## 0.3.0 — 2026-12-29

### 新增

- **每库自动摘要 `summary.md`**：在插件启动时为每个知识库生成 `<vault.path>/summary.md`，并在 `kb_add`、归档蒸馏、`last_distill_at` 更新以及查看面板的修正/删除后立即重写。摘要为确定性 Markdown：概览（生成时间、活跃/待审/总数、分类统计、最近更新、最近归档沉淀）、按 `事实/偏好/流程/警示` 分组的活跃条目，以及独立的待审条目区；条目包含标题、置信度、证据次数、标签、更新时间与正文，按置信度/更新时间稳定排序。写入采用同目录临时文件 + 原子 rename；摘要只由 SQLite 派生、不回读为知识源，直接编辑文件会在下次刷新时被覆盖。摘要写入失败不会回滚已提交的条目写入或阻止读取：快照携带 `summaryWriteError`，面板显示非阻断警告、导出返回 `summary-write-failed`。
- **每库“查看 / 修正”面板**：每张知识库卡片底部新增“查看 / 修正”和“导出”，并显示自动摘要路径。面板内 “Markdown 摘要”页展示当前 `summary.md`；“条目 / 修正”页支持按标题/内容/标签搜索，按活跃/待审状态与类型筛选，逐条修正类型、状态、标题、内容、标签、置信度，或经二次确认后删除；待审条目可直接改为活跃。客户端即时校验标题/正文/置信度/标签，Host 再次严格校验并更新条目、FTS、`entry_count` 与 `updated_at`；标题超 160、标签超 12 个或单个超 48 字符会拒绝而不是截断。保存携带 `expectedUpdatedAt`：后台合并或其它修正导致版本变化时返回 `entry-conflict`，保留草稿并提示取消/刷新后重试，不静默覆盖。未改动的标签字段按原数组回传，避免含逗号/换行的合法旧标签被误拆分。编辑/动作期间锁定筛选、刷新、关闭、切换知识库及配置页的重新读取/保存等替代入口；补充条目专属 `aria-label`、表单/确认焦点与标签页方向键支持。删除会立即从召回与摘要移除且不可恢复。有未保存配置草稿时卡片操作禁用并提示先保存。
- **每库导出 Markdown / JSON**：卡片“导出”将当前库写入 `<vault.path>/exports/kb-<名称>-<YYYYMMDD-HHmmss-SSS>.md` 与同名 `.json`；查看面板可单独导出其中一种格式。同一毫秒重复导出自动追加 `-2` 等后缀，不覆盖已有文件；成功后在界面显示 `~/...` 路径，失败返回 `export-write-failed`。JSON 格式 `dsh-personal-kb-export/v1`，包含 `exportedAt`、`vaultId`、`counts`、`lastDistillAt` 与完整条目。
- **`vault-*` owner-only RPC**：`/personal-kb` 新增 `vault-read`、`vault-entry-update`、`vault-entry-delete`、`vault-export`；严格校验 payload、`expectedUpdatedAt` 与 format，并把未知库/条目、并发冲突、无效条目字段、payload 错误、摘要/导出写入失败分别映射为稳定错误码。`vault-read`/修正/删除在仅摘要写入失败时仍返回快照与 `summaryWriteError`；端点只接受知识库名称，操作已保存配置中的库，不接收任意路径。
- **`KbStore` 修正/删除与变更通知**：新增 `KbStoreOptions.onChange`、`updateEntry(id, patch)`、`deleteEntry(id)`、`KnowledgeEntryPatch` 与 `KbEntryValidationError`。知识/元数据写入后触发通知，召回计数更新不触发；观察者异常不破坏已提交写入。SQLite schema 保持 v2，无迁移。
- **测试与文档**：新增 `test/summary.test.mjs`（10 项），扩充 `test/settings-rpc.test.mjs`（+2）、`test/plugin.test.mjs`（+1）、`test/client.test.mjs`（+8）；全量由 120 项增至 **141 项**。更新 README、`docs/ARCHITECTURE.md` 与中英文插件描述。

### 验证

- Host + Client 类型检查通过；**141/141** 项自动化测试通过（`pnpm run check`）；`pnpm run build` 重建 `dist/`（新增 `dist/kb-summary.*`，更新 `dist/kb-store.*`、`dist/kb-settings.*`、`dist/client.js`）。
- 本机 DSH `0.4.0-rc.1` Desktop 下重载 `include:personal-kb` 并刷新页面实测：`self_default` / `pilot` 的查看面板、摘要预览、条目搜索/状态/类型筛选、编辑保存、删除二次确认与删除、Markdown/JSON 导出均正常；在 `pilot` 中用临时条目验证“修正 → `summary.md` 立即更新 → 删除 → 摘要恢复 8 条”，随后临时条目已删除且数据库恢复原状；导出文件与 `summary.md` 内容核对一致（Markdown 逐字节相同，JSON 条目数与结构正确）。
- 未在真实 provider 上重新验证蒸馏；摘要写入失败、并发冲突、标签边界与导出期间锁定等分支由自动化测试覆盖，未在真实窗口逐一复现。

## 0.2.2 — 2026-12-29

### 改进

- **推理等级改为模型目录可选下拉（Client-only）**：设置页归档沉淀区不再显示 `reasoningEffort` 文本框，改为与对话模型选择器一致的推理等级下拉（`data-pkb-field="distill.reasoningEffort"` / `data-pkb-effort-select`），跟随对话与固定模型两种来源下都显示。首项为“自动（模型最低等级）”（value 为空，保持 Host“留空选模型声明最低等级”的语义）；其余选项来自 `models` 目录已有的 `reasoning.efforts` 元数据：固定模式且所选模型在目录中时只列该模型声明的等级（按目录顺序、显示 `name`）；跟随对话、所选模型不在目录、或目录仍在加载/加载失败时，汇总目录中所有模型声明的等级（按 `off`/`minimal`/`low`/`medium`/`high`/`xhigh`/`max` 排序，未知 id 按首次出现顺序追加并去重）；目录没有任何推理等级元数据时只提供“自动”。
- 已保存但不在当前选项中的非空等级会保留选中并标注“不可用”，不静默改写；用户可改回“自动”或选择其他等级，保存其他字段时该值保持不变。用户主动更换固定模型（含切到固定模式时自动选中默认模型）时，若新模型在目录中但不支持当前等级（或未声明任何等级），会把 `reasoningEffort` 清空为 `""`，支持则保留；目录晚加载、刷新或“重新读取”本身不会改写已保存配置。Client 会 trim 已保存值，旧值超过 64 字符时提示“推理等级最多 64 个字符”并阻止保存。
- **Host 行为不变**：`reasoningEffort` 为空时仍由 Host 通过 `llm.resolveModelInfo` 选择模型声明的最低等级；显式值原样传给 `llm.stream`；配置 schema 仍限制最长 64 字符。`models` RPC 自 0.2.0 起已返回 `reasoning.efforts` 元数据，本次仅由 Client 使用，未改动 `src/`。
- 新增 7 项 Client 推理等级测试（fake 模型目录 + React test renderer），`test/client.test.mjs` 由 23 项增至 30 项。

### 验证

- Host + Client 类型检查通过；**120/120** 项自动化测试通过（`pnpm run check`）；`pnpm run build` 重建 `dist/`（`dist/client.js` 已包含推理等级下拉）。
- 自动化测试覆盖：固定模型自身等级与目录顺序、follow 汇总目录等级与未知 id、自动项与保存空值、已保存不支持/未知旧值保留并标注不可用（刷新/重读/保存其他字段均不改写）、用户更换固定模型或切到固定模式自动选默认模型时的等级清理与保留、目录无 `reasoning` 元数据或目录失败时仅“自动”且已保存值保留、旧超长值校验阻止保存、中英文文案键一致；测试使用 fake `models` 目录与 React test renderer，针对实际 `dist/client.js`。
- 在本机 DSH `0.4.0-rc.1` Desktop Host 下通过 `plugin_manager` 重新加载 `include:personal-kb`（enabled false→true，application applied），并用 `cordis_inspect` 核对 Host Config 条目仍为 schema/加载、`Slots.listSubTree` 中 `plugins.bundle.config` 槽位的 `dsh-personal-kb` occupant `active=true`；本轮 Host `src/` 未改，实时 schema 无新字段。未在真实窗口点击设置页，未调用真实 `modelController`/`models` RPC，也未做真实 provider 抽取或真实归档/取消归档验证。

## 0.2.1 — 2026-12-29

### 修复

- **重命名已有知识库不再丢失可见数据**：`vaults[].id` 改成中文或其它新名称、但数据目录保持不变时，`KbStore` 打开数据库会把旧 `vault_id` 下的条目、FTS 索引、`vault_meta`、会话状态和蒸馏运行记录自动归到新名称下（若数据库里同时存在多个旧标识则不自动接管，避免误合并）；`WorkspaceVaultStore` 会同步把指向旧标识的工作区选择改为新名称。Client 设置页的“知识库名称”提示已说明“数据目录不变即可保留已有知识”。
- 新增改名接管、多旧标识保护、工作区选择跟随与 `apply` 集成测试；全量 **113/113** 项测试通过。

## 0.2.0 — 2026-12-29

### 移除

- **去掉每日检查**：删除 `kb-daily.ts`、本地定时调度、Markdown 报告与 npm 版本检查、`kb_daily_report` 工具、配置项 `daily`，以及 Client 设置面板中的“每日检查”卡片；插件不再注入 `std:timer`，也不再依赖 `@deepseek-ai/cordis-plugin-timer`。旧 profile 中残留的 `daily` 字段会被加载器忽略，并在设置页下一次保存时自动从配置中移除；`~/.dsh/kb/daily/` 下的历史报告不会自动删除。
- **数据库 schema v2**：`vault_meta` 去掉已无用的 `last_daily_at` 列；打开 v1 旧库时自动 `DROP COLUMN` 并升级 `schema_version` / `user_version` 到 2，条目与 `last_distill_at` 保持不变。
- 冷会话归档路由文件仍位于知识库目录（默认 `~/.dsh/kb/pending-archives.json`），改为以 `workspaceRoutesPath` 所在目录为准，不再依赖已移除的 `daily.reportDir`。

### 新增与改进

- **知识库名称支持中文**：`vaults[].id` 现在允许中文等 Unicode 字母/数字开头，可包含中文、字母、数字、`.`、`_`、`-`，最长 64 个字符（如 `我的知识库`、`学习笔记-2026`）。该名称会原样用于配置、工作区知识库选择、`<knowledge-recall>`、`kb_search`/`kb_add` 输出与 SQLite 存储。
- Client 设置页将字段说明为“知识库名称 / Vault name”，更新了校验提示与占位符；Host `resolveConfig`、设置 RPC、工作区路由与 Client 侧校验共享同一规则。
- 新增中文库名与旧 `daily` 配置兼容、schema 迁移的自动化测试。
- **归档沉淀模型来源可选（`distill.modelMode`）**：新增 `modelMode: 'follow' | 'fixed'`，默认 `follow`。`follow` 反向扫描归档会话快照，使用最后一条带完整 provider/model 的 `request/header`；会话没有任何请求记录时回退 DSH 默认模型（`agentDefaultModel.currentSelection()`）。`fixed` 只使用 `distill.provider` + `distill.model`，与归档会话最后使用的模型无关，缺少任一字段在 `resolveConfig` 阶段报错。旧配置缺少 `modelMode` 时按 provider/model 是否已填写推断：都已填写按 `fixed` 兼容，否则按 `follow`；`follow` 模式下 `provider`/`model` 可保留为“记住的固定选择”但不生效；只填其中一个仍报错。推理等级行为不变（`reasoningEffort` 为空时自动选模型声明的最低等级）。
- **Client 设置页模型来源与模型目录选择器**：归档沉淀区不再手填 provider/model 文本，改为“模型来源”单选（跟随对话 / 固定模型）；固定模型使用与对话模型选择器同源的模型目录下拉（Host 优先调用 `modelController.catalog()`，回退 `llm.listProviders`/`listModels`/`resolveModelInfo`），按服务商分组显示模型名称，`deepseek-account` 优先并本地化为“DeepSeek 账号 / DeepSeek Account”；已保存但不在目录中的固定模型显示为不可用；目录加载失败有错误提示与重试且不阻塞配置读写，目录为空或部分服务商失败有提示；隐私提示随 `follow`/`fixed` 动态显示，`rule` 模式不显示。
- **新增 `models` RPC 端点与 `kb-model-catalog.ts`**：同一 `/personal-kb` owner-only 通道新增 `models`，返回 `{ groups, failures, default }`（`ModelCatalogView`）；`read`/`save` 行为不变，`read` 返回的配置包含 `modelMode`。新增 `src/kb-model-catalog.ts` 负责模型目录规范化与 `modelController` → `llm` 回退。
- 新增 `test/model-catalog.test.mjs`，并扩充模型来源、旧配置兼容、模型目录、`models` RPC 与设置页模型选择器相关测试。

### 验证

- Host + Client 类型检查通过；**109/109** 项自动化测试通过（`pnpm run check`）；`pnpm run build` 重建 `dist/`（无 `kb-daily.*` 残留，新增 `kb-model-catalog.*`）。
- 在本机 DSH `0.4.0-rc.1` Desktop Host 下验证：含旧 `daily` 配置的 profile 可正常加载；重载后实时配置 schema 已无 `daily` 且接受中文/Unicode 知识库名称；工具列表已无 `kb_daily_report`；profile 中残留的 `daily` 配置段已清理。Client 设置页的中文名称显示/校验/保存由基于实际 `dist/client.js` 的自动化测试覆盖。
- 本轮“归档沉淀模型来源”更新：在本机 DSH `0.4.0-rc.1` Desktop Host 下重载插件并用 `cordis_inspect` 核对实时 Config schema：`distill.modelMode` 已出现（枚举 `follow`/`fixed`，默认 `follow`），插件仍为 active。模型来源路由、DSH 默认模型回退、模型目录、`models` RPC 与设置页模型选择器由自动化测试覆盖（fake `modelController`/`llm`/`agentDefaultModel` 与 React test renderer）；未在真实窗口点击设置页，未调用真实 `modelController`/`models` RPC，也未做真实 provider 抽取或真实归档/取消归档验证。

## 0.1.3 — 2026-12-28

### 修复

- 修复设置页主按钮（“保存设置”等）文字不可见/对比度不足的问题：
  - `.pkb-root button { color: inherit }` 的选择器优先级高于 `.pkb-primary`，主按钮文字被错误继承为正文墨色（浅色下未能用上 `--dsw-alias-label-primary-foreground`）。现基础控件重置只保留 `font: inherit`，组件类自己声明颜色；同时恢复“移除”等链接与危险操作原本的文字颜色。
  - 主按钮改用宿主蓝色操作 accent `--dsw-alias-button-info-fill`（浅色 `rgb(65,118,230)`，深色 `rgb(122,170,255)`），并仿照宿主合并按钮以 `color-mix` 向 `--dsw-alias-label-primary` 混合（常态 92%、悬停 85%），让 13px 标签在浅色/深色主题下都达到 4.5:1；文字使用 `--dsw-alias-label-primary-foreground`（浅色白、深色墨色）。`--dsw-alias-button-primary-fill` 是品牌墨色 token，不用于保存按钮。
  - 禁用态不再对整个按钮套用 `opacity: 0.45`（蓝底和文字一起被洗成灰底灰字，对比度约 2.7:1）；改为保持 `opacity: 1`，使用 30% accent 与页面底色的混合填充搭配 `--dsw-alias-label-primary` 正文色，既明确表示暂不可保存，又保持文字清晰可读。

## 0.1.2 — 2026-12-28

### 新增与改进

- **工作区级知识库选择**：在 **Settings → 工作区知识库** 为每个工作区选择知识库，或在侧边栏工作区的右键菜单 → **知识库** 子菜单中快速切换；支持“自动（按路径前缀 + 默认库）”。`DSH 0.4` 原生“编辑工作区…”对话框没有插件字段扩展点，因此这两处是官方扩展面下的工作区设置入口。
- 选择按 `workspaceId` 持久化到 `~/.dsh/kb/workspace-vaults.json`，**立即生效、无需重载插件**，并优先于路径前缀和默认库；修改后当前活动会话的固定路由与召回缓存会失效，下一轮对话/工具调用/归档使用新知识库。知识库被移除时自动回退到路径规则。
- 新增可选顶层配置 `workspaceRoutesPath`（默认 `~/.dsh/kb/workspace-vaults.json`），用于自定义映射文件位置。
- 尝试修正设置页主按钮的黑色外观：改用 DSH `button-primary` 填充/悬停/前景 token（该 token 在浅色主题下为品牌墨色，未解决观感问题；0.1.3 改为蓝色 info/action token）。

### 验证

- 89 项自动化测试全部通过（新增工作区存储/路由、RPC、Client 设置页与右键菜单、apply 集成测试）。
- 修改映射后通过 RPC 立即应用；工作区无 cwd 或选择知识库已删除时有明确回退策略。

## 0.1.1 — 2026-12-28

首次公开发布（npm + GitHub）：面向 DeepSeek Harness `0.4.0-rc.1`（Cordis `4.3.0`、Schemastery `3.21.0`、Node.js `>=24.22.3`）。

### 主要功能

- **多项目知识库路由**：最长工作区路径前缀匹配、路径边界保护、默认库、会话级路由固定。
- **SQLite + FTS5 持久化**：每库独立 `kb.sqlite`；中文 bigram / 英文词切分，BM25 + 查询覆盖率 + 置信度 + 召回次数排序；长中文查询尾部主题参与检索；标签过滤在 SQL 内下推。
- **归档沉淀**：监听 `workspace/session-archived`，支持 LLM 结构化抽取（可选固定模型/推理等级）与本地规则回退；相似条目合并强化、低置信度进入待审池；冲突更新不静默覆盖，由日报标记“可能过时”。
- **失败补偿与恢复**：蒸馏失败调用官方 `unarchiveSession()`；`queued`/`distilling` 状态、冷会话路由文件跨重启续跑；处理取消归档、重新归档、运行中/排队中竞态。
- **按需召回注入**：`agent/pre-step` 检索缓存 + `systemPrompt.context` 当轮注入 `<knowledge-recall>`；覆盖 `schedule`/`goal` 等自动输入，空 turn 清理旧缓存。
- **`kb_*` 工具**：`kb_search`、`kb_add`、`kb_daily_report`。
- **每日检查**：本地 04:00 调度；待整合、待降权/待审、可能过时、待审池建议；只读 npm 版本检查，不安装、不自动修改条目；报告 Markdown 转义。
- **Client 设置面板**：在 Plugins → 个人知识库页内编辑 vaults、召回、蒸馏与每日检查；owner-only Connection RPC + `configEditor` 保存，跨字段校验，Host 重载后回读确认。

### 验证

- 78 项自动化测试全部通过（Node 24.22.3；`pnpm run check`）。
- 独立代码审查与 UX 评审后修复了冲突更新合并、长查询截断、标签过滤截断、冷会话恢复、重新归档竞态、设置面板读取超时/保存状态/规范化回读/丢弃确认等问题。
- 真实 LLM 抽取与真实会话归档/取消归档未在用户会话上做破坏性验证；详见 README 的“已知限制”。

### 要求

- DSH `^0.4.0-rc.1`；Node.js `>=24.22.3`。
- `distill.mode: auto` / `llm` 会把会话文本发送给模型服务商；不希望外发请使用 `distill.mode: rule`。
