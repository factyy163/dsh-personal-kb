# Changelog

本项目遵循 [Semantic Versioning](https://semver.org/)。更完整的模块设计、API 核对与状态机说明见 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)。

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
