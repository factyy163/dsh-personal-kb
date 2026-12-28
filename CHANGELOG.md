# Changelog

本项目遵循 [Semantic Versioning](https://semver.org/)。更完整的模块设计、API 核对与状态机说明见 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)。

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

