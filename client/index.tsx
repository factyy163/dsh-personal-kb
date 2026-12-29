import * as React from 'react'

/** Browser settings page for dsh-personal-kb, rendered on the bundle's Plugins page. */

const NS = 'personalKb'
const CHANNEL = '/personal-kb'
const PACKAGE_NAME = 'dsh-personal-kb'
const VAULT_ID_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N}._-]{0,63}$/u

/** Flat copy table: [key, English, Chinese] keeps both dictionaries in sync. */
const COPY: ReadonlyArray<readonly [string, string, string]> = [
  ['title', 'Plugin settings', '插件设置'],
  ['subtitle', 'Configure vault routing, recall and archive distillation. Saving writes this profile\'s plugin config and reloads the plugin.', '配置知识库路由、按需召回与归档沉淀。保存会写入当前 profile 的插件配置并重新加载插件。'],
  ['reloadNotice', 'A reload safely aborts running distillation jobs; queued jobs resume after the plugin loads again.', '重新加载会安全中止正在运行的蒸馏任务；已排队的任务会在插件重新加载后继续。'],
  ['action.save', 'Save settings', '保存设置'],
  ['action.saving', 'Saving…', '保存中…'],
  ['action.discard', 'Discard changes', '放弃更改'],
  ['action.addVault', 'Add vault', '添加知识库'],
  ['action.remove', 'Remove', '移除'],
  ['action.retry', 'Retry', '重试'],
  ['action.reload', 'Read again', '重新读取'],
  ['action.reloadHint', 'Read the current configuration from the Host and discard unsaved edits.', '从 Host 重新读取当前配置，并放弃未保存的更改。'],
  ['confirm.reloadTitle', 'Discard unsaved changes?', '放弃未保存的更改？'],
  ['confirm.reloadText', 'Reading from the Host replaces the current draft with the saved configuration.', '重新读取会用已保存的配置替换当前草稿。'],
  ['confirm.reloadConfirm', 'Discard and read again', '放弃并重新读取'],
  ['confirm.cancel', 'Cancel', '取消'],
  ['state.loading', 'Loading configuration…', '正在读取配置…'],
  ['state.saving', 'Saving…', '保存中…'],
  ['state.loadTimeout', 'Reading configuration timed out. The Host may still be starting; try again.', '读取配置超时（Host 可能仍在启动），请重试。'],
  ['state.loadFailed', 'Could not read configuration: {message}', '无法读取配置：{message}'],
  ['state.clean', 'No unsaved changes', '没有未保存的更改'],
  ['state.dirty', 'Unsaved changes', '有未保存的更改'],
  ['state.saved', 'Saved. The plugin has been reloaded.', '已保存，插件已重新加载。'],
  ['state.saveFailed', 'Could not save: {message}', '保存失败：{message}'],
  ['state.saveUnconfirmed', 'The save could not be confirmed because the plugin was reloading. Check the current configuration with “Read again”.', '保存请求未能确认（插件可能正在重新加载）。请点击“重新读取”检查当前配置。'],
  ['state.unavailable', 'Saving is unavailable in this profile (configuration editor is missing).', '当前环境无法保存配置（未找到配置编辑器）。'],
  ['state.invalid', 'Fix these issues before saving:', '请修正以下问题：'],
  ['error.unknown', 'Unknown error', '未知错误'],
  ['error.range', '{label} must be between {min} and {max}.', '{label}必须在 {min} 到 {max} 之间。'],
  ['error.integer', '{label} must be a whole number between {min} and {max}.', '{label}必须是 {min} 到 {max} 之间的整数。'],
  ['error.maxLength', '{label} must be at most {max} characters.', '{label}最多 {max} 个字符。'],
  ['error.vaultId', 'Vault {index}: name must start with a Chinese character, letter or digit and contain only Chinese characters, letters, digits, “.”, “_” or “-” (max 64 characters).', '知识库 #{index}：名称需以中文、字母或数字开头，仅含中文、字母、数字、.、_、-，最多 64 个字符。'],
  ['error.vaultIdDuplicate', 'Duplicate vault name: {id}.', '知识库名称重复：{id}。'],
  ['error.vaultPath', 'Vault {index}: data directory must not be empty.', '知识库 #{index}：数据目录不能为空。'],
  ['error.vaultPathDuplicate', 'Two vaults use the same data directory: {path}.', '两个知识库使用了相同的数据目录：{path}。'],
  ['error.vaultDefaults', 'At most one vault can be the default.', '最多只能将一个知识库设为默认库。'],
  ['error.providerModel', 'Provider and model must both be set or both be left empty.', '模型服务商与模型 ID 必须同时填写，或同时留空。'],
  ['error.modelRequired', 'Fixed mode requires a model to be selected.', '固定模式需要选择一个模型。'],
  ['vault.title', 'Vaults', '知识库'],
  ['vault.hint', 'Each vault has its own SQLite database. Workspaces choose their vault under Workspace knowledge bases; path prefixes and a default vault apply only to sessions not assigned to any workspace. Removing a vault only removes this configuration — its kb.sqlite and existing knowledge stay on disk.', '每个知识库拥有独立的 SQLite 数据库。工作区在“工作区知识库”中选择自己的库；路径前缀与默认库仅用于未归属任何工作区的会话。移除知识库只会删除配置项，磁盘上的 kb.sqlite 与已有知识会保留。'],
  ['vault.empty', 'No vaults are configured. Recall and archive distillation stay idle until you add one and select it for a workspace.', '尚未配置知识库。添加一个并在“工作区知识库”中为工作区选择后，才会启用自动召回与归档沉淀。'],
  ['vault.unnamed', 'Vault {index}', '知识库 #{index}'],
  ['vault.id', 'Vault name', '知识库名称'],
  ['vault.id.hint', 'Shown as the knowledge-base name. Starts with a Chinese character, letter or digit; may contain Chinese characters, letters, digits, “.”, “_” or “-”, max 64 characters. Renaming an existing vault keeps its knowledge as long as the data directory stays the same.', '显示为知识库名称。需以中文、字母或数字开头，可含中文、字母、数字、.、_、-，最多 64 个字符。重命名已有知识库时只要数据目录不变，已有知识会自动归到新名称下。'],
  ['vault.path', 'Data directory', '数据目录'],
  ['vault.path.hint', 'Holds kb.sqlite; supports ~ for your home directory.', '存放 kb.sqlite；支持用 ~ 表示用户主目录。'],
  ['vault.match', 'Workspace prefixes', '匹配的工作区前缀'],
  ['vault.match.hint', 'One prefix per line, supports ~. The longest match wins. Used only for sessions not assigned to any workspace.', '每行一个路径前缀，支持 ~；最长匹配优先。仅用于未归属任何工作区的会话。'],
  ['vault.default', 'Default vault', '默认库'],
  ['vault.default.hint', 'Fallback for ungrouped sessions with a cwd but no prefix match; sessions without a usable cwd never fall back. At most one vault can be default.', '未归属工作区、有工作区路径但无前缀匹配时使用；没有可用 cwd 的会话不会回退到默认库。最多只能有一个默认库。'],
  ['vault.removeLabel', 'Remove vault {index} ({name})', '移除知识库 #{index}（{name}）'],
  ['recall.title', 'On-demand recall', '按需召回'],
  ['recall.hint', 'Retrieves knowledge for each new turn and injects a <knowledge-recall> reference block.', '每轮新输入到达时检索知识并注入 <knowledge-recall> 参考块。'],
  ['recall.enabled', 'Enable automatic recall', '启用自动召回'],
  ['recall.enabled.hint', 'Turning this off stops automatic injection; kb_search remains available.', '关闭后停止自动注入；kb_search 仍可手动使用。'],
  ['recall.limit', 'Entries per turn (1–20)', '每轮最多注入条数（1–20）'],
  ['recall.limit.hint', 'How many knowledge entries may be injected for one turn.', '一轮最多向模型注入多少条知识。'],
  ['recall.minConfidence', 'Minimum confidence (0–1)', '最低置信度（0–1）'],
  ['recall.minConfidence.hint', 'Entries below this confidence are not recalled; pending entries never auto-recall.', '低于此置信度的条目不参与自动召回；待审条目不会自动召回。'],
  ['recall.maxContentChars', 'Max characters per entry (40–1000)', '单条最大字符数（40–1000）'],
  ['recall.maxTotalChars', 'Max characters per block (200–8000)', '召回块总字符上限（200–8000）'],
  ['recall.maxQueryChars', 'Max query characters (50–4000)', '查询最大字符数（50–4000）'],
  ['recall.maxQueryChars.hint', 'Only the newest part of a long input is used as the recall query.', '长输入只取最近的部分作为召回查询。'],
  ['distill.title', 'Archive distillation', '归档沉淀'],
  ['distill.hint', 'Extracts reusable knowledge after a session is archived. auto/llm sends conversation text (without tools or system messages) to the model provider; choose rule to keep it local.', '会话归档后抽取可复用知识。auto/llm 会把去除工具和系统消息后的会话文本发送给模型服务商；不希望外发请选择 rule。'],
  ['distill.mode', 'Mode', '蒸馏模式'],
  ['distill.mode.auto', 'auto (LLM, then rules)', 'auto（LLM，失败回退规则）'],
  ['distill.mode.llm', 'llm only', '仅 LLM'],
  ['distill.mode.rule', 'rule only (local)', '仅规则（本地）'],
  ['distill.mode.hint', 'auto tries the LLM first and falls back to local rules; rule never sends conversation text to a model.', 'auto 先尝试 LLM，失败时回退本地规则；rule 不会把会话文本发送给模型。'],
  ['distill.modelMode', 'Model source', '模型来源'],
  ['distill.modelMode.follow', 'Follow conversation', '跟随对话'],
  ['distill.modelMode.follow.hint', 'Uses the model of the archived session\'s last request; uses the DSH default model when there is no request record.', '使用归档会话最后请求的模型；无请求记录时用 DSH 默认模型。'],
  ['distill.modelMode.fixed', 'Fixed model', '固定模型'],
  ['distill.modelMode.fixed.hint', 'Always uses the selected model, regardless of the archived session.', '始终使用所选模型，与归档会话无关。'],
  ['distill.privacyWarningFollow', 'Conversation text (without tool calls or system messages) will be sent to the model used by the archived session\'s last request; when there is no request record, the DSH default model is used. Choose rule to keep distillation on this machine.', '会话文本（不含工具调用与系统消息）会发送给归档会话最后请求的模型；无请求记录时使用 DSH 默认模型。选择 rule 可让蒸馏完全留在本机。'],
  ['distill.privacyWarningFixed', 'Conversation text (without tool calls or system messages) will be sent to the fixed model provider selected below. Choose rule to keep distillation on this machine.', '会话文本（不含工具调用与系统消息）会发送给下方固定的模型服务商。选择 rule 可让蒸馏完全留在本机。'],
  ['distill.model', 'Model', '模型'],
  ['distill.model.hint', 'Saved with the plugin as the fixed provider route. The list comes from the same model catalog as the conversation model selector.', '作为固定服务商路由随插件保存。模型列表来自与对话模型选择器同源的模型目录。'],
  ['distill.reasoningEffort', 'Reasoning effort', '推理等级'],
  ['distill.reasoningEffort.auto', 'Auto (lowest level)', '自动（模型最低等级）'],
  ['distill.reasoningEffort.hint', 'Auto uses the lowest level the model advertises. Options come from the model catalog: the selected model\'s levels in fixed mode, or all catalog models\' levels when following the conversation. A saved level the current model does not support stays selected and is marked unavailable.', '自动会使用模型声明的最低等级。选项来自模型目录：固定模式为所选模型的等级，跟随对话时为目录中所有模型的等级。当前模型不支持已保存的等级时会保留选中并标注不可用。'],
  ['distill.maxTokens', 'Max output tokens (128–16000)', '最大输出 token（128–16000）'],
  ['distill.temperature', 'Temperature (0–2)', '温度（0–2）'],
  ['distill.timeoutMs', 'Call timeout, ms (1000–600000)', '调用超时，毫秒（1000–600000）'],
  ['distill.concurrency', 'Concurrent jobs (1–4)', '并发蒸馏数（1–4）'],
  ['distill.minConfidence', 'Active threshold (0–1)', '进入活跃库的置信度阈值（0–1）'],
  ['distill.minConfidence.hint', 'Candidates below this go to the pending pool; repeated evidence can promote them.', '低于此值的候选进入待审池；后续证据累积可自动提升。'],
  ['distill.maxItems', 'Max items per run (1–50)', '单次最多条目（1–50）'],
  ['distill.maxTranscriptChars', 'Max transcript characters (1000–200000)', '转录最大字符数（1000–200000）'],
  ['distill.maxMessageChars', 'Max characters per message (200–20000)', '单条消息最大字符数（200–20000）'],
  ['distill.dedupSimilarity', 'Merge similarity (0.3–0.99)', '合并相似度阈值（0.3–0.99）'],
  ['distill.fallbackToRules', 'Fall back to local rules', 'LLM 失败时回退本地规则'],
  ['distill.fallbackToRules.hint', 'Only auto mode uses this. When the LLM is unavailable or fails, rule extraction runs instead.', '仅 auto 模式使用；LLM 不可用或失败时改用规则抽取。'],
  ['models.loading', 'Loading models…', '正在加载模型…'],
  ['models.refresh', 'Refresh models', '刷新模型列表'],
  ['models.loadFailed', 'Could not load the model catalog: {message}', '无法加载模型目录：{message}'],
  ['models.empty', 'No models are available. Configure a model provider in the model settings first.', '没有可用的模型。请先在模型设置中配置模型服务商。'],
  ['models.partialFailed', 'Some model providers could not be loaded:', '部分模型服务商加载失败：'],
  ['models.account', 'DeepSeek Account', 'DeepSeek 账号'],
  ['models.unavailable', 'Unavailable', '不可用'],
  ['models.savedGroup', 'Saved selection', '已保存的选择'],
  ['models.placeholder', 'Select a model', '请选择模型'],
  ['settings.workspaceHint', 'Per-workspace vault: right-click a workspace → Knowledge base, or open Settings → Workspace knowledge bases.', '工作区专属知识库：右键工作区 → 知识库，或在 Settings → 工作区知识库 中设置。'],
  ['workspace.nav', 'Workspace knowledge bases', '工作区知识库'],
  ['workspace.title', 'Workspace knowledge bases', '工作区知识库'],
  ['workspace.subtitle', 'Choose a vault for each workspace, or No knowledge base. Workspace sessions use only this choice; ungrouped sessions still follow the path-prefix rules and default vault from plugin settings. The selection applies to every session in that workspace, including existing and archived sessions, and takes effect from the next turn, tool call, or archive without reloading the plugin.', '为每个工作区选择知识库，或选择“无知识库”。工作区内的会话只使用这里的选择；未归属任何工作区的会话仍按插件设置中的路径前缀与默认库路由。选择对该工作区的全部会话生效（含已有会话与归档会话），从下一轮对话、下一次工具调用或归档起生效，无需重载插件。'],
  ['workspace.noneNote', 'New workspaces start with No knowledge base: until you choose a vault, their sessions do not auto-recall, do not distill on archive, and kb_* tools report that no vault is bound. Path prefixes and the default vault apply only to sessions not grouped into any workspace.', '新工作区默认使用“无知识库”：在选择知识库之前，其会话不会自动召回、不会在归档时沉淀，kb_* 工具也会提示未绑定。路径前缀与默认库仅用于未归属任何工作区的会话。'],
  ['workspace.none', 'No knowledge base', '无知识库'],
  ['workspace.noneShort', 'No knowledge base', '无知识库'],
  ['workspace.fieldLabel', 'Knowledge base', '知识库'],
  ['workspace.selectLabel', 'Knowledge base for {workspace}', '{workspace} 使用的知识库'],
  ['workspace.sessions', '{count} sessions', '{count} 个会话'],
  ['workspace.loading', 'Loading workspace routing…', '正在读取工作区知识库设置…'],
  ['workspace.loadFailed', 'Could not read workspace routing: {message}', '无法读取工作区知识库设置：{message}'],
  ['workspace.saveFailed', 'Could not save: {message}', '保存失败：{message}'],
  ['workspace.saveFailedShort', 'Could not save workspace knowledge base', '无法保存工作区知识库设置'],
  ['workspace.saved', 'Saved: {workspace} → {vault}', '已保存：{workspace} → {vault}'],
  ['workspace.savedNone', 'Saved: {workspace} is set to No knowledge base', '已保存：{workspace} 不绑定知识库'],
  ['workspace.saving', 'Saving…', '保存中…'],
  ['workspace.refresh', 'Refresh', '刷新'],
  ['workspace.retry', 'Retry', '重试'],
  ['workspace.noWorkspaces', 'No workspaces yet. Create a workspace in the sidebar first.', '还没有工作区。请先在侧边栏创建工作区。'],
  ['workspace.noVaults', 'No vaults are configured. Add a vault in Plugins → Personal knowledge base first.', '尚未配置知识库。请先在 Plugins → 个人知识库 中添加知识库。'],
  ['workspace.menu', 'Knowledge base', '知识库'],
  ['workspace.menuLabel', 'Knowledge base ({current})', '知识库（当前：{current}）'],
  ['workspace.menuNone', 'No knowledge base', '无知识库'],
  ['workspace.menuReadFailed', 'Knowledge bases are unavailable', '知识库暂时不可用'],
  ['vault.view', 'View / edit', '查看 / 修正'],
  ['vault.export', 'Export', '导出'],
  ['vault.viewHint', 'Open the generated Markdown summary and correct entries.', '打开自动生成的 Markdown 摘要并修正条目。'],
  ['vault.exportHint', 'Write Markdown and JSON copies to the exports folder inside this vault.', '将 Markdown 与 JSON 副本写入该知识库目录下的 exports 文件夹。'],
  ['vault.summaryHint', 'Auto-generated summary: {path}', '自动生成摘要：{path}'],
  ['vault.saveFirstHint', 'Save settings to view, edit or export this knowledge base.', '保存设置后可查看、修正或导出该知识库。'],
  ['vault.exporting', 'Exporting…', '导出中…'],
  ['vault.exportSuccess', 'Exported to: {paths}', '已导出到：{paths}'],
  ['vault.exportFailed', 'Export failed: {message}', '导出失败：{message}'],
  ['viewer.title', 'Knowledge base: {vault}', '知识库：{vault}'],
  ['viewer.loading', 'Loading knowledge base…', '正在读取知识库…'],
  ['viewer.loadTimeout', 'Loading the knowledge base timed out. Try again.', '读取知识库超时，请重试。'],
  ['viewer.loadFailed', 'Could not load the knowledge base: {message}', '无法读取知识库：{message}'],
  ['viewer.close', 'Close', '关闭'],
  ['viewer.refresh', 'Refresh', '刷新'],
  ['viewer.exportMd', 'Export Markdown', '导出 Markdown'],
  ['viewer.exportJson', 'Export JSON', '导出 JSON'],
  ['viewer.tabSummary', 'Markdown summary', 'Markdown 摘要'],
  ['viewer.tabEntries', 'Entries / correction', '条目 / 修正'],
  ['viewer.tabsLabel', 'Knowledge base views', '知识库视图'],
  ['viewer.summaryPath', 'Auto-generated file: {path}', '自动生成文件：{path}'],
  ['viewer.summaryHint', 'This summary is rebuilt from the entries below after every change. Correct entries under “Entries / correction”; summary.md updates automatically.', '摘要根据下方条目自动生成，并在每次变更后刷新。请在“条目 / 修正”中修改条目，summary.md 会自动更新。'],
  ['viewer.summaryLabel', 'Markdown summary content', 'Markdown 摘要内容'],
  ['viewer.generatedAt', 'Generated {time}', '生成于 {time}'],
  ['viewer.lastDistill', 'Last distillation {time}', '最近沉淀 {time}'],
  ['viewer.lastDistillNever', 'Last distillation: never', '最近沉淀：尚未进行'],
  ['viewer.counts', '{active} active · {pending} pending · {total} total', '活跃 {active} · 待审 {pending} · 共 {total} 条'],
  ['viewer.updatedAt', 'Updated {time}', '更新于 {time}'],
  ['viewer.searchPlaceholder', 'Filter by title, content or tag', '按标题、内容或标签筛选'],
  ['viewer.searchLabel', 'Filter entries', '筛选条目'],
  ['viewer.filterStatus', 'Status', '状态'],
  ['viewer.filterKind', 'Kind', '类型'],
  ['viewer.filterAll', 'All', '全部'],
  ['viewer.statusActive', 'Active', '活跃'],
  ['viewer.statusPending', 'Pending', '待审'],
  ['viewer.kind.fact', 'Fact', '事实'],
  ['viewer.kind.preference', 'Preference', '偏好'],
  ['viewer.kind.procedure', 'Procedure', '流程'],
  ['viewer.kind.warning', 'Warning', '警示'],
  ['viewer.showing', 'Showing {shown} of {total}', '显示 {shown} / {total} 条'],
  ['viewer.entriesEmpty', 'No entries yet. Add knowledge with kb_add or archive a session.', '还没有知识条目。可通过 kb_add 添加知识，或归档会话自动沉淀。'],
  ['viewer.entriesNoMatch', 'No entries match the current filters.', '没有符合筛选条件的条目。'],
  ['viewer.entriesLabel', 'Knowledge entries', '知识条目'],
  ['viewer.edit', 'Edit', '修正'],
  ['viewer.delete', 'Delete', '删除'],
  ['viewer.editEntryLabel', 'Edit entry: {title}', '修正条目：{title}'],
  ['viewer.deleteEntryLabel', 'Delete entry: {title}', '删除条目：{title}'],
  ['viewer.deleteConfirm', 'Confirm delete', '确认删除'],
  ['viewer.deleteWarning', 'Delete “{title}”? It will be removed from recall immediately and cannot be restored.', '删除“{title}”？该条目将立即从召回中移除，且无法恢复。'],
  ['viewer.cancel', 'Cancel', '取消'],
  ['viewer.save', 'Save correction', '保存修正'],
  ['viewer.saving', 'Saving…', '保存中…'],
  ['viewer.deleting', 'Deleting…', '删除中…'],
  ['viewer.refreshing', 'Refreshing…', '刷新中…'],
  ['viewer.exporting', 'Exporting…', '导出中…'],
  ['viewer.saved', 'Saved. The summary has been updated.', '已保存，摘要已更新。'],
  ['viewer.savedWithSummaryWarning', 'Saved, but summary.md could not be refreshed.', '已保存，但 summary.md 未能刷新。'],
  ['viewer.deleted', 'Deleted. The summary has been updated.', '已删除，摘要已更新。'],
  ['viewer.deletedWithSummaryWarning', 'Deleted, but summary.md could not be refreshed.', '已删除，但 summary.md 未能刷新。'],
  ['viewer.summaryWriteFailed', 'The knowledge base is available, but summary.md could not be refreshed: {message}', '知识库可用，但 summary.md 未能刷新：{message}'],
  ['viewer.conflict', 'This entry changed in the meantime. Cancel editing, refresh the list, and apply your correction again.', '该条目在此期间已被修改。请取消修正、刷新列表后重新修改。'],
  ['viewer.actionFailed', 'Action failed: {message}', '操作失败：{message}'],
  ['viewer.exportSuccess', 'Exported to: {paths}', '已导出到：{paths}'],
  ['viewer.kindField', 'Kind', '类型'],
  ['viewer.statusField', 'Status', '状态'],
  ['viewer.confidenceField', 'Confidence (0–1)', '置信度（0–1）'],
  ['viewer.titleField', 'Title', '标题'],
  ['viewer.titleHint', 'Leave blank to derive it from the content.', '留空时自动从内容生成。'],
  ['viewer.contentField', 'Content', '内容'],
  ['viewer.tagsField', 'Tags (comma-separated, max 12)', '标签（逗号分隔，最多 12 个）'],
  ['viewer.entryMeta', 'Confidence {confidence} · evidence {evidence} · recalled {recalled}× · ID {id}', '置信度 {confidence} · 证据 {evidence} · 召回 {recalled} 次 · ID {id}'],
  ['viewer.entryEditorLabel', 'Edit entry', '修正条目'],
  ['viewer.errorTitle', 'Title must be at most 160 characters.', '标题最多 160 个字符。'],
  ['viewer.errorContent', 'Content cannot be empty and must be at most 8000 characters.', '内容不能为空，且最多 8000 个字符。'],
  ['viewer.errorConfidence', 'Confidence must be a number between 0 and 1.', '置信度必须是 0 到 1 之间的数字。'],
  ['viewer.errorTags', 'Use at most 12 tags.', '标签最多 12 个。'],
  ['viewer.errorTagLength', 'Each tag must be at most 48 characters.', '每个标签最多 48 个字符。'],
]

const EN: Record<string, string> = Object.fromEntries(COPY.map(([key, en]) => [key, en]))
const ZH: Record<string, string> = Object.fromEntries(COPY.map(([key, , zh]) => [key, zh]))

type FieldKind = 'boolean' | 'number' | 'text' | 'select' | 'lines'
interface FieldDef {
  key: string
  kind: FieldKind
  min?: number
  max?: number
  step?: number
  options?: string[]
  wide?: boolean
  maxLength?: number
  placeholder?: string
}

const RECALL_FIELDS: FieldDef[] = [
  { key: 'enabled', kind: 'boolean' },
  { key: 'limit', kind: 'number', min: 1, max: 20, step: 1 },
  { key: 'minConfidence', kind: 'number', min: 0, max: 1, step: 0.01 },
  { key: 'maxContentChars', kind: 'number', min: 40, max: 1000, step: 1 },
  { key: 'maxTotalChars', kind: 'number', min: 200, max: 8000, step: 1 },
  { key: 'maxQueryChars', kind: 'number', min: 50, max: 4000, step: 1 },
]

const DISTILL_FIELDS: FieldDef[] = [
  { key: 'mode', kind: 'select', options: ['auto', 'llm', 'rule'] },
  { key: 'maxTokens', kind: 'number', min: 128, max: 16000, step: 1 },
  { key: 'temperature', kind: 'number', min: 0, max: 2, step: 0.05 },
  { key: 'timeoutMs', kind: 'number', min: 1000, max: 600000, step: 1 },
  { key: 'concurrency', kind: 'number', min: 1, max: 4, step: 1 },
  { key: 'minConfidence', kind: 'number', min: 0, max: 1, step: 0.01 },
  { key: 'maxItems', kind: 'number', min: 1, max: 50, step: 1 },
  { key: 'maxTranscriptChars', kind: 'number', min: 1000, max: 200000, step: 1 },
  { key: 'maxMessageChars', kind: 'number', min: 200, max: 20000, step: 1 },
  { key: 'dedupSimilarity', kind: 'number', min: 0.3, max: 0.99, step: 0.01 },
  { key: 'fallbackToRules', kind: 'boolean' },
]

const SECTION_FIELDS: Record<string, FieldDef[]> = {
  recall: RECALL_FIELDS,
  distill: DISTILL_FIELDS,
}

const CSS = `
.pkb-root { color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 1.5; display: flex; flex-direction: column; gap: 16px; max-width: 960px; }
.pkb-root * { box-sizing: border-box; }
.pkb-root button, .pkb-root input, .pkb-root select, .pkb-root textarea { font: inherit; }
.pkb-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px; }
.pkb-head-copy { min-width: 0; max-width: 600px; }
.pkb-title { margin: 0; font-size: 15px; line-height: 1.4; font-weight: 600; }
.pkb-sub { margin: 5px 0 0; font-size: 12px; line-height: 1.6; color: var(--dsw-alias-label-secondary); }
.pkb-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; }
.pkb-status { min-width: 0; max-width: 320px; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.pkb-status.is-error { color: var(--dsw-alias-state-error-primary); }
.pkb-status.is-success { color: var(--dsw-alias-state-success-primary); }
.pkb-status.is-dirty { color: var(--dsw-alias-state-warn-primary); }
.pkb-btn { appearance: none; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); min-height: 32px; padding: 5px 13px; font-size: 13px; line-height: 1.5; cursor: pointer; white-space: nowrap; transition: background-color 120ms ease, border-color 120ms ease, opacity 120ms ease; }
.pkb-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.pkb-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.pkb-btn:focus-visible, .pkb-link:focus-visible, .pkb-switch:focus-visible, .pkb-input:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-link)); outline-offset: 2px; }
/* 13px labels keep 4.5:1 on the blue fill: mix in the label ink as the host's merge action does. */
.pkb-primary { background: color-mix(in srgb, var(--dsw-alias-button-info-fill) 92%, var(--dsw-alias-label-primary)); color: var(--dsw-alias-label-primary-foreground); border-color: transparent; }
.pkb-primary:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-button-info-fill) 85%, var(--dsw-alias-label-primary)); opacity: 1; }
/* Fade only the fill when disabled; the label keeps full contrast instead of turning gray-on-gray. */
.pkb-primary:disabled { background: color-mix(in srgb, var(--dsw-alias-button-info-fill) 30%, var(--dsw-alias-bg-base)); color: var(--dsw-alias-label-primary); opacity: 1; }
.pkb-link { appearance: none; border: 0; background: none; padding: 4px 0; min-height: 28px; display: inline-flex; align-items: center; color: var(--dsw-alias-link); cursor: pointer; font-size: 12px; line-height: 1.5; }
.pkb-link:hover:not(:disabled) { text-decoration: underline; }
.pkb-link:disabled { opacity: 0.45; cursor: not-allowed; }
.pkb-danger { color: var(--dsw-alias-state-error-primary); }
.pkb-card { border: 0.5px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-1); padding: 14px 16px; display: flex; flex-direction: column; gap: 12px; }
.pkb-card-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.pkb-card h4 { margin: 0; font-size: 14px; line-height: 1.4; font-weight: 600; }
.pkb-hint { margin: 0; font-size: 12px; line-height: 1.6; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.pkb-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px 16px; align-items: start; }
.pkb-wide { grid-column: 1 / -1; }
.pkb-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.pkb-label { font-size: 13px; line-height: 1.5; font-weight: 500; color: var(--dsw-alias-label-primary); }
.pkb-input { width: 100%; min-height: 32px; padding: 5px 9px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 1.5; }
.pkb-input::placeholder { color: var(--dsw-alias-label-tertiary); }
.pkb-input:disabled { opacity: 0.6; cursor: not-allowed; }
textarea.pkb-input { resize: vertical; min-height: 68px; line-height: 1.6; }
.pkb-switch-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 32px; }
.pkb-switch-field { padding-top: 1px; }
.pkb-switch { position: relative; flex: none; width: 36px; height: 20px; padding: 0; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); cursor: pointer; transition: background-color 120ms ease, border-color 120ms ease; }
.pkb-switch.is-on { background: var(--dsw-alias-brand-primary); border-color: transparent; }
.pkb-switch:disabled { opacity: 0.45; cursor: not-allowed; }
.pkb-switch-thumb { position: absolute; top: 1px; left: 1px; width: 16px; height: 16px; border-radius: 50%; background: var(--dsw-alias-bg-base); transition: transform 120ms ease; }
.pkb-switch.is-on .pkb-switch-thumb { transform: translateX(16px); }
.pkb-vault { border: 0.5px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-base); padding: 12px; display: flex; flex-direction: column; gap: 10px; }
.pkb-vault-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.pkb-vault-title { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; }
.pkb-vault-index { font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-secondary); }
.pkb-badge { font-size: 11px; line-height: 1.5; padding: 1px 7px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-secondary); }
.pkb-empty { margin: 0; padding: 10px; border: 1px dashed var(--dsw-alias-border-l2); border-radius: 8px; color: var(--dsw-alias-label-secondary); font-size: 12px; text-align: center; }
.pkb-field-error { margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-state-error-primary); overflow-wrap: anywhere; }
.pkb-radio-group { display: flex; flex-direction: column; gap: 8px; }
.pkb-radio { display: flex; align-items: flex-start; gap: 8px; cursor: pointer; }
.pkb-radio input { flex: none; margin: 3px 0 0; accent-color: var(--dsw-alias-brand-primary); cursor: pointer; }
.pkb-radio input:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-link)); outline-offset: 2px; }
.pkb-radio input:disabled { cursor: not-allowed; }
.pkb-radio-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.pkb-radio-label { font-size: 13px; line-height: 1.5; font-weight: 500; color: var(--dsw-alias-label-primary); }
.pkb-radio-hint { font-size: 12px; line-height: 1.55; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.pkb-model-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.pkb-btn-small { min-height: 28px; padding: 3px 10px; font-size: 12px; }
.pkb-model-status { margin: 0; }
.pkb-privacy { border-inline-start: 3px solid var(--dsw-alias-state-warn-primary); border-radius: 6px; padding: 8px 10px; background: var(--dsw-alias-bg-layer-2); font-size: 12px; line-height: 1.6; color: var(--dsw-alias-label-primary); }
.pkb-confirm-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.pkb-banner { border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; padding: 10px 12px; background: var(--dsw-alias-bg-layer-1); display: flex; flex-direction: column; gap: 6px; }
.pkb-banner.is-error { border-color: var(--dsw-alias-state-error-primary); }
.pkb-banner.is-notice { border-color: var(--dsw-alias-state-warn-primary); }
.pkb-banner p { margin: 0; font-size: 12px; line-height: 1.6; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.pkb-banner.is-error p { color: var(--dsw-alias-state-error-primary); }
.pkb-banner ul { margin: 0; padding-inline-start: 18px; display: flex; flex-direction: column; gap: 3px; font-size: 12px; line-height: 1.6; color: var(--dsw-alias-state-error-primary); overflow-wrap: anywhere; }
.pkb-banner.is-notice ul { color: var(--dsw-alias-label-secondary); }
.pkb-footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding-top: 2px; }
.pkb-footer-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.pkb-loading { margin: 0; padding: 18px 0; font-size: 13px; color: var(--dsw-alias-label-secondary); }
.pkb-workspace-list { display: flex; flex-direction: column; border: 0.5px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-base); overflow: hidden; }
.pkb-workspace-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(190px, 300px); gap: 12px 20px; align-items: center; padding: 12px 14px; border-top: 0.5px solid var(--dsw-alias-border-l1); }
.pkb-workspace-row:first-child { border-top: 0; }
.pkb-workspace-info { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.pkb-workspace-name { font-size: 13px; font-weight: 500; line-height: 1.5; overflow-wrap: anywhere; }
.pkb-workspace-path { font-size: 12px; line-height: 1.55; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.pkb-workspace-meta { font-size: 11px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); }
.pkb-workspace-control { min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.pkb-workspace-control .pkb-label { font-size: 12px; }
.pkb-row-status { font-size: 11px; line-height: 1.5; overflow-wrap: anywhere; color: var(--dsw-alias-label-secondary); }
.pkb-row-status.is-success { color: var(--dsw-alias-state-success-primary); }
.pkb-row-status.is-error { color: var(--dsw-alias-state-error-primary); }
.pkb-row-status.is-info { color: var(--dsw-alias-label-secondary); }
.pkb-vault-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding-top: 10px; border-top: 0.5px solid var(--dsw-alias-border-l1); }
.pkb-vault-tools-hint { margin: 0; flex: 1 1 240px; min-width: 0; font-size: 11.5px; line-height: 1.55; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.pkb-vault-notice { margin: 0; font-size: 12px; line-height: 1.55; overflow-wrap: anywhere; color: var(--dsw-alias-label-secondary); }
.pkb-vault-notice.is-success { color: var(--dsw-alias-state-success-primary); }
.pkb-vault-notice.is-error { color: var(--dsw-alias-state-error-primary); }
.pkb-viewer { border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-1); padding: 12px; display: flex; flex-direction: column; gap: 10px; }
.pkb-viewer-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 8px 12px; }
.pkb-viewer-title-wrap { min-width: 0; display: flex; flex-direction: column; gap: 2px; flex: 1 1 220px; }
.pkb-viewer-title { margin: 0; font-size: 13px; font-weight: 600; line-height: 1.5; overflow-wrap: anywhere; }
.pkb-viewer-meta { margin: 0; font-size: 11.5px; line-height: 1.55; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.pkb-viewer-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.pkb-tabs { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 2px; padding: 2px; border: 0.5px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-base); align-self: flex-start; max-width: 100%; }
.pkb-tab { appearance: none; border: 0; background: transparent; color: var(--dsw-alias-label-secondary); border-radius: calc(var(--dsw-radius-md) - 1px); min-height: 28px; padding: 3px 10px; font-size: 12px; line-height: 1.5; cursor: pointer; white-space: nowrap; }
.pkb-tab:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.pkb-tab.is-active { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); font-weight: 600; }
.pkb-tab:disabled { opacity: 0.45; cursor: not-allowed; }
.pkb-tab:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-link)); outline-offset: 2px; }
.pkb-viewer-path { margin: 0; font-size: 12px; line-height: 1.55; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.pkb-viewer-path code, .pkb-vault-tools-hint code { font-family: ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace; font-size: 11.5px; color: var(--dsw-alias-label-primary); }
.pkb-viewer-panel { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.pkb-summary-pre { margin: 0; padding: 10px 12px; max-height: 440px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; border: 0.5px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-family: ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace; font-size: 12px; line-height: 1.6; tab-size: 2; }
.pkb-viewer-banner { margin: 0; padding: 7px 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 6px; background: var(--dsw-alias-bg-base); font-size: 12px; line-height: 1.55; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.pkb-viewer-banner.is-success { color: var(--dsw-alias-state-success-primary); }
.pkb-viewer-banner.is-error { color: var(--dsw-alias-state-error-primary); border-color: var(--dsw-alias-state-error-primary); }
.pkb-viewer-banner.is-warning { color: var(--dsw-alias-state-warn-primary); border-color: var(--dsw-alias-state-warn-primary); }
.pkb-viewer-banner p { margin: 0; }
.pkb-viewer-banner .pkb-confirm-actions { margin-top: 8px; }
.pkb-viewer-toolbar { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px 10px; }
.pkb-viewer-toolbar .pkb-field { flex: 1 1 190px; }
.pkb-viewer-toolbar .pkb-field.pkb-filter-narrow { flex: 0 1 140px; }
.pkb-entry-summary { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 10px; }
.pkb-entry-summary p { margin: 0; font-size: 11.5px; line-height: 1.5; color: var(--dsw-alias-label-secondary); }
.pkb-entry-list { display: flex; flex-direction: column; gap: 10px; max-height: 560px; overflow: auto; padding-right: 2px; }
.pkb-entry { border: 0.5px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-base); padding: 10px 12px; display: flex; flex-direction: column; gap: 7px; }
.pkb-entry.is-editing { border-color: var(--dsw-alias-border-l4); }
.pkb-entry-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 8px; }
.pkb-entry-title-wrap { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; }
.pkb-entry-title { font-size: 13px; font-weight: 600; line-height: 1.5; overflow-wrap: anywhere; }
.pkb-entry-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.pkb-entry-content { margin: 0; font-size: 12.5px; line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--dsw-alias-label-primary); }
.pkb-entry-meta { margin: 0; font-size: 11px; line-height: 1.5; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.pkb-entry-tags { display: flex; flex-wrap: wrap; gap: 4px; }
.pkb-tag { font-size: 11px; line-height: 1.5; padding: 0 6px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); border: 0.5px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.pkb-badge.is-pending { color: var(--dsw-alias-state-warn-primary); border-color: var(--dsw-alias-state-warn-primary); }
.pkb-badge.is-active { color: var(--dsw-alias-state-success-primary); }
.pkb-entry-form { display: flex; flex-direction: column; gap: 10px; padding-top: 2px; }
.pkb-entry-footer { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.pkb-entry-confirm { border: 1px solid var(--dsw-alias-state-error-primary); border-radius: 8px; padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; background: var(--dsw-alias-bg-layer-1); }
.pkb-entry-confirm p { margin: 0; font-size: 12px; line-height: 1.55; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
.pkb-viewer-empty { margin: 0; padding: 18px 10px; text-align: center; font-size: 12px; line-height: 1.6; color: var(--dsw-alias-label-secondary); border: 1px dashed var(--dsw-alias-border-l2); border-radius: 8px; }
@media (max-width: 560px) {
  .pkb-card { padding: 12px; }
  .pkb-actions { width: 100%; justify-content: flex-start; }
  .pkb-status { max-width: 100%; flex-basis: 100%; }
  .pkb-workspace-row { grid-template-columns: 1fr; align-items: stretch; }
  .pkb-viewer { padding: 10px; }
  .pkb-entry-list { max-height: none; overflow: visible; }
  .pkb-summary-pre { max-height: 320px; }
  .pkb-viewer-actions { width: 100%; }
}
@media (pointer: coarse) {
  .pkb-input, .pkb-btn { font-size: 16px; }
  .pkb-btn { min-height: 40px; }
  .pkb-link { min-height: 32px; }
}
@media (prefers-reduced-motion: reduce) {
  .pkb-root *, .pkb-root *::before, .pkb-root *::after { transition: none !important; }
}
`

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function parseLines(text: string): string[] {
  return text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
}

function trimString(value: any): string {
  return typeof value === 'string' ? value.trim() : ''
}

type DistillModelMode = 'follow' | 'fixed'

interface ModelCatalogEffort {
  id: string
  name: string
  description?: string
}

interface ModelCatalogReasoning {
  efforts: ModelCatalogEffort[]
  defaultEffort?: string
}

interface ModelCatalogModel {
  id: string
  name: string
  description?: string
  reasoning?: ModelCatalogReasoning
}

interface ModelCatalogGroup {
  id: string
  name: string
  models: ModelCatalogModel[]
}

interface ModelCatalogFailure {
  id: string
  name: string
  message: string
}

interface ModelChoice {
  provider: string
  model: string
}

interface ModelsState {
  status: 'loading' | 'ready' | 'error'
  error: string
  groups: ModelCatalogGroup[]
  failures: ModelCatalogFailure[]
  defaultRoute: ModelChoice | null
}

function initialModelsState(): ModelsState {
  return { status: 'loading', error: '', groups: [], failures: [], defaultRoute: null }
}

/** Normalize a model's advertised reasoning efforts, keeping declaration order and first occurrences. */
function normalizeReasoning(raw: any): ModelCatalogReasoning | undefined {
  if (raw === null || typeof raw !== 'object') return undefined
  const efforts: ModelCatalogEffort[] = []
  const seen = new Set<string>()
  if (Array.isArray(raw.efforts)) {
    for (const candidate of raw.efforts) {
      if (candidate === null || typeof candidate !== 'object') continue
      const id = trimString(candidate.id)
      if (id === '' || seen.has(id)) continue
      seen.add(id)
      const name = trimString(candidate.name)
      const description = trimString(candidate.description)
      efforts.push({ id, name: name === '' ? id : name, ...(description === '' ? {} : { description }) })
    }
  }
  if (efforts.length === 0) return undefined
  const defaultEffort = trimString(raw.defaultEffort)
  return { efforts, ...(defaultEffort === '' ? {} : { defaultEffort }) }
}

/** Normalize the Host model catalog view (`{ groups, failures, default }`) for the picker. */
function normalizeCatalog(raw: any): { groups: ModelCatalogGroup[]; failures: ModelCatalogFailure[]; defaultRoute: ModelChoice | null } {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const groups: ModelCatalogGroup[] = []
  const seenGroups = new Set<string>()
  if (Array.isArray(source.groups)) {
    for (const entry of source.groups) {
      if (entry === null || typeof entry !== 'object') continue
      const id = trimString(entry.id)
      if (id === '' || seenGroups.has(id)) continue
      seenGroups.add(id)
      const models: ModelCatalogModel[] = []
      const seenModels = new Set<string>()
      if (Array.isArray(entry.models)) {
        for (const candidate of entry.models) {
          if (candidate === null || typeof candidate !== 'object') continue
          const modelId = trimString(candidate.id)
          if (modelId === '' || seenModels.has(modelId)) continue
          seenModels.add(modelId)
          const name = trimString(candidate.name)
          const description = trimString(candidate.description)
          const reasoning = normalizeReasoning(candidate.reasoning)
          models.push({
            id: modelId,
            name: name === '' ? modelId : name,
            ...(description === '' ? {} : { description }),
            ...(reasoning === undefined ? {} : { reasoning }),
          })
        }
      }
      if (models.length === 0) continue
      const name = trimString(entry.name)
      groups.push({ id, name: name === '' ? id : name, models })
    }
  }
  const failures: ModelCatalogFailure[] = []
  if (Array.isArray(source.failures)) {
    for (const entry of source.failures) {
      if (entry === null || typeof entry !== 'object') continue
      const id = trimString(entry.id)
      if (id === '') continue
      const name = trimString(entry.name)
      failures.push({ id, name: name === '' ? id : name, message: typeof entry.message === 'string' ? entry.message : '' })
    }
  }
  let defaultRoute: ModelChoice | null = null
  if (source.default !== null && typeof source.default === 'object') {
    const provider = trimString(source.default.provider)
    const model = trimString(source.default.model)
    if (provider !== '' && model !== '') defaultRoute = { provider, model }
  }
  return { groups, failures, defaultRoute }
}

function providerPriority(id: string): number {
  if (id === 'deepseek-account') return 0
  if (id === 'deepseek-official') return 1
  return 2
}

/** Match the conversation model picker: account first, API key second, then catalog order. */
function orderModelGroups(groups: ModelCatalogGroup[]): ModelCatalogGroup[] {
  return groups
    .map((group, index) => ({ group, index }))
    .sort((a, b) => providerPriority(a.group.id) - providerPriority(b.group.id) || a.index - b.index)
    .map(entry => entry.group)
}

function modelGroupDisplayName(group: ModelCatalogGroup, t: (key: string) => string): string {
  return group.id === 'deepseek-account' ? t('models.account') : group.name
}

function modelProviderDisplayName(
  provider: string,
  groups: ModelCatalogGroup[],
  failures: ModelCatalogFailure[],
  t: (key: string) => string,
): string {
  if (provider === 'deepseek-account') return t('models.account')
  const group = groups.find(entry => entry.id === provider)
  if (group !== undefined) return group.name
  const failure = failures.find(entry => entry.id === provider)
  if (failure !== undefined) return failure.name
  return provider
}

function encodeModelChoice(provider: string, model: string): string {
  return JSON.stringify([provider, model])
}

function decodeModelChoice(value: any): ModelChoice | null {
  if (typeof value !== 'string' || value === '') return null
  try {
    const parsed = JSON.parse(value)
    if (Array.isArray(parsed) && parsed.length === 2 && typeof parsed[0] === 'string' && typeof parsed[1] === 'string') {
      return { provider: parsed[0], model: parsed[1] }
    }
  } catch {
    // Unknown option values are ignored.
  }
  return null
}

/** The first fixed selection when none is saved: catalog default when present, otherwise the first model. */
function pickDefaultModel(groups: ModelCatalogGroup[], defaultRoute: ModelChoice | null): ModelChoice | null {
  const ordered = orderModelGroups(groups)
  if (defaultRoute !== null) {
    const group = ordered.find(entry => entry.id === defaultRoute.provider)
    if (group !== undefined && group.models.some(model => model.id === defaultRoute.model)) {
      return { provider: defaultRoute.provider, model: defaultRoute.model }
    }
  }
  for (const group of ordered) {
    const first = group.models[0]
    if (first !== undefined) return { provider: group.id, model: first.id }
  }
  return null
}

/** Canonical reasoning-effort order used when merging every catalog model's levels. */
const EFFORT_ORDER = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

function findCatalogModel(groups: ModelCatalogGroup[], provider: string, model: string): ModelCatalogModel | null {
  for (const group of groups) {
    if (group.id !== provider) continue
    const found = group.models.find(entry => entry.id === model)
    if (found !== undefined) return found
  }
  return null
}

/**
 * Union of every catalog model's efforts, used in follow mode and whenever the
 * fixed selection is not resolvable from the catalog: canonical ids first,
 * then unknown ids in first-seen order. Ids are de-duplicated.
 */
function unionCatalogEfforts(groups: ModelCatalogGroup[]): ModelCatalogEffort[] {
  const byId = new Map<string, ModelCatalogEffort>()
  for (const group of groups) {
    for (const model of group.models) {
      for (const effort of model.reasoning?.efforts ?? []) {
        if (!byId.has(effort.id)) byId.set(effort.id, effort)
      }
    }
  }
  const ordered: ModelCatalogEffort[] = []
  for (const id of EFFORT_ORDER) {
    const effort = byId.get(id)
    if (effort !== undefined) ordered.push(effort)
  }
  for (const effort of byId.values()) {
    if (!EFFORT_ORDER.includes(effort.id)) ordered.push(effort)
  }
  return ordered
}

function modelSupportsEffort(model: ModelCatalogModel, effort: string): boolean {
  if (effort === '') return true
  return (model.reasoning?.efforts ?? []).some(entry => entry.id === effort)
}

/**
 * Clear a saved reasoning effort that the actively chosen model does not
 * support. Only user-driven model changes call this: late catalog loads,
 * refreshes and re-reads never rewrite a saved effort on their own.
 */
function reconcileEffortForModel(
  distill: Record<string, any>,
  provider: string,
  model: string,
  groups: ModelCatalogGroup[],
): Record<string, any> {
  const effort = trimString(distill.reasoningEffort)
  if (effort === '') return distill
  const selected = findCatalogModel(groups, provider, model)
  if (selected === null) return distill
  if (modelSupportsEffort(selected, effort)) return distill
  return { ...distill, reasoningEffort: '' }
}

interface DraftConfig {
  vaults: Array<{ id: string; path: string; match: string[]; default: boolean }>
  recall: Record<string, any>
  distill: Record<string, any>
}

function normalizeConfig(raw: any): DraftConfig {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const vaults = Array.isArray(source.vaults)
    ? source.vaults.map((vault: any) => ({
      id: typeof vault?.id === 'string' ? vault.id : '',
      path: typeof vault?.path === 'string' ? vault.path : '',
      match: Array.isArray(vault?.match) ? vault.match.map((item: unknown) => String(item)) : [],
      default: vault?.default === true,
    }))
    : []
  const recall = { ...(source.recall && typeof source.recall === 'object' ? source.recall : {}) }
  const distill = { ...(source.distill && typeof source.distill === 'object' ? source.distill : {}) }
  if (distill.modelMode !== 'follow' && distill.modelMode !== 'fixed') {
    // Profiles written before modelMode existed: a complete fixed route meant
    // "fixed"; everything else follows the archived session.
    const provider = trimString(distill.provider)
    const model = trimString(distill.model)
    distill.modelMode = provider !== '' && model !== '' ? 'fixed' : 'follow'
  }
  if (typeof distill.reasoningEffort === 'string') distill.reasoningEffort = distill.reasoningEffort.trim()
  return { vaults, recall, distill }
}

function sectionNumberError(section: string, field: FieldDef, value: any, t: (key: string, params?: Record<string, unknown>) => string): string | null {
  const label = t(`${section}.${field.key}`)
  const min = field.min ?? 0
  const max = field.max ?? 0
  const integer = field.step === 1
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    return t(integer ? 'error.integer' : 'error.range', { label, min, max })
  }
  return null
}

function cleanErrorMessage(message: any): string {
  return String(message ?? '').replace(/^dsh-personal-kb:\s*/, '')
}

function normalizePathForCompare(value: any, meta: any): string {
  let p = typeof value === 'string' ? value.trim() : ''
  if (p === '') return ''
  const home = typeof meta?.home === 'string' ? meta.home.replace(/[\\/]+$/, '') : ''
  const cwd = typeof meta?.cwd === 'string' ? meta.cwd.replace(/[\\/]+$/, '') : ''
  if (home !== '' && (p === '~' || p.startsWith('~/') || p.startsWith('~\\'))) {
    p = home + (p === '~' ? '' : '/' + p.slice(2))
  } else if (cwd !== '' && !p.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(p) && !p.startsWith('\\\\')) {
    p = cwd + '/' + p
  }
  let s = p.replace(/\\/g, '/')
  let prefix = ''
  if (/^[A-Za-z]:\//.test(s)) {
    prefix = s.slice(0, 2)
    s = s.slice(2)
  }
  const absolute = s.startsWith('/')
  const out: string[] = []
  for (const part of s.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (out.length > 0) out.pop()
      continue
    }
    out.push(part)
  }
  let result = `${prefix}${absolute ? '/' : ''}${out.join('/')}`
  if (result === '') result = absolute ? '/' : ''
  if (prefix !== '' && result === prefix) result = `${prefix}/`
  if (meta?.caseInsensitivePaths === true) result = result.toLowerCase()
  return result
}

function comparableKey(config: DraftConfig, meta: any): string {
  const pathKey = (value: any) => normalizePathForCompare(value, meta)
  const comparable = {
    vaults: (config.vaults ?? []).map(vault => ({
      id: vault.id,
      path: pathKey(vault.path),
      match: (vault.match ?? []).map(pathKey),
      default: vault.default === true,
    })),
    recall: { ...config.recall },
    distill: {
      ...config.distill,
      provider: trimString(config.distill?.provider),
      model: trimString(config.distill?.model),
      reasoningEffort: trimString(config.distill?.reasoningEffort),
    },
  }
  return JSON.stringify(comparable)
}

function validateDraftNumbers(draft: DraftConfig, t: (key: string, params?: Record<string, unknown>) => string): string[] {
  const problems: string[] = []
  for (const section of ['recall', 'distill']) {
    for (const field of SECTION_FIELDS[section]) {
      if (field.kind !== 'number') continue
      const problem = sectionNumberError(section, field, draft[section]?.[field.key], t)
      if (problem !== null) problems.push(problem)
    }
  }
  return problems
}

function validateDraft(draft: DraftConfig, t: (key: string, params?: Record<string, unknown>) => string): string[] {
  const problems: string[] = validateDraftNumbers(draft, t)
  for (const section of ['recall', 'distill']) {
    for (const field of SECTION_FIELDS[section]) {
      if (field.kind !== 'text' || field.maxLength === undefined) continue
      const value = draft[section]?.[field.key]
      const label = t(`${section}.${field.key}`)
      if (typeof value === 'string' && value.length > field.maxLength) {
        problems.push(t('error.maxLength', { label, max: field.maxLength }))
      }
    }
  }
  const seenIds = new Set<string>()
  const seenPaths = new Map<string, string>()
  let defaults = 0
  draft.vaults.forEach((vault, index) => {
    const id = typeof vault.id === 'string' ? vault.id : ''
    if (!VAULT_ID_PATTERN.test(id)) {
      problems.push(t('error.vaultId', { index: index + 1 }))
    } else if (seenIds.has(id)) {
      problems.push(t('error.vaultIdDuplicate', { id }))
    } else {
      seenIds.add(id)
    }
    const vaultPath = typeof vault.path === 'string' ? vault.path.trim() : ''
    if (vaultPath === '') {
      problems.push(t('error.vaultPath', { index: index + 1 }))
    } else {
      const key = vaultPath.replace(/[\\/]+$/, '').toLowerCase()
      if (seenPaths.has(key)) {
        problems.push(t('error.vaultPathDuplicate', { path: vaultPath }))
      } else {
        seenPaths.set(key, id)
      }
    }
    if (vault.default === true) defaults += 1
  })
  if (defaults > 1) problems.push(t('error.vaultDefaults'))
  const provider = trimString(draft.distill.provider)
  const model = trimString(draft.distill.model)
  const modelMode: DistillModelMode = draft.distill.modelMode === 'fixed' ? 'fixed' : 'follow'
  if (modelMode === 'fixed' && provider === '' && model === '') problems.push(t('error.modelRequired'))
  if ((provider === '') !== (model === '')) problems.push(t('error.providerModel'))
  const reasoningEffort = trimString(draft.distill.reasoningEffort)
  if (reasoningEffort.length > 64) problems.push(t('error.maxLength', { label: t('distill.reasoningEffort'), max: 64 }))
  return problems
}

const ENTRY_KINDS = ['fact', 'preference', 'procedure', 'warning'] as const
type EntryKind = (typeof ENTRY_KINDS)[number]
type EntryStatus = 'active' | 'pending'

const ENTRY_KIND_COPY: Record<EntryKind, string> = {
  fact: 'viewer.kind.fact',
  preference: 'viewer.kind.preference',
  procedure: 'viewer.kind.procedure',
  warning: 'viewer.kind.warning',
}

interface VaultEntry {
  id: string
  kind: EntryKind
  title: string
  content: string
  tags: string[]
  confidence: number
  status: EntryStatus
  createdAt: number
  updatedAt: number
  recalledCount: number
  evidenceCount: number
}

interface VaultSnapshot {
  vaultId: string
  summaryPath: string
  summaryDisplayPath: string
  summary: string
  entries: VaultEntry[]
  counts: { total: number; active: number; pending: number }
  generatedAt: number
  lastDistillAt: number | null
  updatedAt: number | null
  summaryWriteError: string | null
}

interface VaultExportFile {
  format: 'md' | 'json'
  path: string
  displayPath: string
  filename: string
  bytes: number
}

interface EntryDraft {
  kind: EntryKind
  status: EntryStatus
  title: string
  content: string
  tags: string
  confidence: string
  updatedAt: number
  originalTags: string[]
}

function formatLocalTime(value: any): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return '—'
  const date = new Date(value)
  const pad = (part: number) => String(part).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function displayVaultChildPath(vaultPath: any, child: string): string {
  const base = trimString(vaultPath)
  return base === '' ? child : `${base.replace(/[\\/]+$/, '')}/${child}`
}

function normalizeVaultEntry(raw: any): VaultEntry | null {
  if (raw === null || typeof raw !== 'object') return null
  const id = trimString(raw.id)
  if (id === '') return null
  const kind = ENTRY_KINDS.includes(raw.kind) ? raw.kind as EntryKind : 'fact'
  const status: EntryStatus = raw.status === 'pending' ? 'pending' : 'active'
  const createdAt = typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : 0
  const updatedAt = typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : createdAt
  const confidence = typeof raw.confidence === 'number' && Number.isFinite(raw.confidence) ? raw.confidence : 0
  return {
    id,
    kind,
    title: typeof raw.title === 'string' ? raw.title : '',
    content: typeof raw.content === 'string' ? raw.content : '',
    tags: Array.isArray(raw.tags) ? raw.tags.filter((tag: unknown): tag is string => typeof tag === 'string') : [],
    confidence,
    status,
    createdAt,
    updatedAt,
    recalledCount: typeof raw.recalledCount === 'number' && Number.isFinite(raw.recalledCount) ? raw.recalledCount : 0,
    evidenceCount: typeof raw.evidenceCount === 'number' && Number.isFinite(raw.evidenceCount) ? raw.evidenceCount : 1,
  }
}

function normalizeVaultSnapshot(raw: any): VaultSnapshot {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const entries: VaultEntry[] = []
  if (Array.isArray(source.entries)) {
    for (const candidate of source.entries) {
      const entry = normalizeVaultEntry(candidate)
      if (entry !== null) entries.push(entry)
    }
  }
  const active = entries.filter(entry => entry.status === 'active').length
  const pending = entries.filter(entry => entry.status === 'pending').length
  const newest = entries.reduce((latest, entry) => Math.max(latest, entry.updatedAt), 0)
  const summaryPath = typeof source.summaryPath === 'string' ? source.summaryPath : ''
  const summaryDisplayPath = typeof source.summaryDisplayPath === 'string' && source.summaryDisplayPath !== ''
    ? source.summaryDisplayPath
    : summaryPath
  return {
    vaultId: trimString(source.vaultId),
    summaryPath,
    summaryDisplayPath,
    summary: typeof source.summary === 'string' ? source.summary : '',
    entries,
    counts: { total: active + pending, active, pending },
    generatedAt: typeof source.generatedAt === 'number' && Number.isFinite(source.generatedAt) ? source.generatedAt : 0,
    lastDistillAt: typeof source.lastDistillAt === 'number' && Number.isFinite(source.lastDistillAt) ? source.lastDistillAt : null,
    updatedAt: typeof source.updatedAt === 'number' && Number.isFinite(source.updatedAt)
      ? source.updatedAt
      : (newest > 0 ? newest : null),
    summaryWriteError: typeof source.summaryWriteError === 'string' && source.summaryWriteError !== ''
      ? source.summaryWriteError
      : null,
  }
}

function normalizeVaultExportFiles(raw: any): VaultExportFile[] {
  if (!Array.isArray(raw)) return []
  const files: VaultExportFile[] = []
  for (const item of raw) {
    if (item === null || typeof item !== 'object') continue
    const format = item.format === 'json' ? 'json' : item.format === 'md' ? 'md' : null
    if (format === null) continue
    const pathValue = typeof item.path === 'string' ? item.path : ''
    const filename = typeof item.filename === 'string' ? item.filename : ''
    const displayPath = typeof item.displayPath === 'string' && item.displayPath !== ''
      ? item.displayPath
      : (pathValue !== '' ? pathValue : filename)
    if (displayPath === '') continue
    files.push({
      format,
      path: pathValue,
      displayPath,
      filename,
      bytes: typeof item.bytes === 'number' && Number.isFinite(item.bytes) ? item.bytes : 0,
    })
  }
  return files
}

function formatExportPaths(files: VaultExportFile[]): string {
  return files.map(file => file.displayPath).join(' · ')
}

function parseEntryTags(text: any): string[] {
  if (typeof text !== 'string') return []
  const seen = new Set<string>()
  const tags: string[] = []
  for (const raw of text.split(/[,，\n]/)) {
    const tag = raw.trim().replace(/^#+/, '')
    if (tag === '') continue
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    tags.push(tag)
  }
  return tags
}

function entryDraftFromEntry(entry: VaultEntry): EntryDraft {
  return {
    kind: entry.kind,
    status: entry.status,
    title: entry.title,
    content: entry.content,
    tags: entry.tags.join(', '),
    confidence: String(entry.confidence),
    updatedAt: entry.updatedAt,
    originalTags: [...entry.tags],
  }
}

function resolveDraftTags(draft: EntryDraft): string[] {
  const original = Array.isArray(draft.originalTags) ? draft.originalTags : []
  // Preserve stored tags that the user did not touch, including unusual tags
  // with commas or newlines that the simple comma-separated field cannot express.
  if (typeof draft.tags === 'string' && draft.tags === original.join(', ')) return [...original]
  return parseEntryTags(draft.tags)
}

function validateEntryDraft(draft: EntryDraft, t: (key: string, params?: Record<string, unknown>) => string): Record<string, string> {
  const errors: Record<string, string> = {}
  const title = typeof draft.title === 'string' ? draft.title.trim().replace(/\s+/g, ' ') : ''
  if (title.length > 160) errors.title = t('viewer.errorTitle')
  const content = typeof draft.content === 'string' ? draft.content.trim() : ''
  if (content === '' || content.length > 8000) errors.content = t('viewer.errorContent')
  const rawConfidence = typeof draft.confidence === 'string' ? draft.confidence.trim() : ''
  const confidence = Number(rawConfidence)
  if (rawConfidence === '' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    errors.confidence = t('viewer.errorConfidence')
  }
  const tags = resolveDraftTags(draft)
  if (tags.length > 12) errors.tags = t('viewer.errorTags')
  else if (tags.some(tag => tag.length > 48)) errors.tags = t('viewer.errorTagLength')
  return errors
}

function sortViewerEntries(entries: VaultEntry[]): VaultEntry[] {
  return [...entries].sort((left, right) =>
    (left.status === right.status ? 0 : left.status === 'active' ? -1 : 1)
    || right.updatedAt - left.updatedAt
    || right.confidence - left.confidence
    || left.id.localeCompare(right.id))
}

async function exportVaultFiles(
  call: any,
  vaultId: string,
  format: 'md' | 'json' | 'all',
  signal?: AbortSignal,
): Promise<{ ok: true; files: VaultExportFile[] } | { ok: false; error: string }> {
  try {
    if (typeof call !== 'function') return { ok: false, error: '' }
    const result = await call('vault-export', { vaultId, format }, signal)
    if (!result || result.ok !== true) {
      return { ok: false, error: cleanErrorMessage(result?.error?.message) }
    }
    const files = normalizeVaultExportFiles(result.value?.files)
    if (files.length === 0) return { ok: false, error: '' }
    return { ok: true, files }
  } catch (error) {
    return { ok: false, error: cleanErrorMessage(error instanceof Error ? error.message : String(error)) }
  }
}

function Switch(props: any) {
  const { checked, onChange, label, disabled, describedBy } = props
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked === true}
      aria-label={label}
      aria-describedby={describedBy}
      className={`pkb-switch${checked === true ? ' is-on' : ''}`}
      disabled={disabled}
      data-pkb-toggle={checked === true ? 'on' : 'off'}
      onClick={() => onChange(!(checked === true))}
    >
      <span className="pkb-switch-thumb" aria-hidden="true" />
    </button>
  )
}

function LinesInput(props: any) {
  const { id, value, onChange, disabled, placeholder, describedBy, invalid } = props
  const [text, setText] = React.useState<string>(Array.isArray(value) ? value.join('\n') : '')
  const valueKey = JSON.stringify(Array.isArray(value) ? value : [])
  React.useEffect(() => {
    const parsed = parseLines(text)
    if (JSON.stringify(parsed) !== valueKey) setText(Array.isArray(value) ? value.join('\n') : '')
    // `text` is intentionally not a dependency: typing must preserve newlines
    // while the normalized array travels to the parent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valueKey])
  return (
    <textarea
      id={id}
      className="pkb-input"
      rows={3}
      spellCheck={false}
      value={text}
      disabled={disabled}
      placeholder={placeholder}
      aria-describedby={describedBy}
      aria-invalid={invalid === true ? true : undefined}
      onChange={(event: any) => {
        const next = event.target.value
        setText(next)
        onChange(parseLines(next))
      }}
    />
  )
}

function NumberField(props: any) {
  const { label, hint, value, onChange, disabled, field, dataField, error } = props
  const id = React.useId()
  const shown = typeof value === 'number' && Number.isFinite(value) ? value : ''
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined
  return (
    <div className={`pkb-field${field.wide ? ' pkb-wide' : ''}`} data-pkb-field={dataField}>
      <label className="pkb-label" htmlFor={id}>{label}</label>
      <input
        id={id}
        className="pkb-input"
        type="number"
        inputMode="decimal"
        min={field.min}
        max={field.max}
        step={field.step ?? 1}
        value={shown}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        onChange={(event: any) => {
          const raw = event.target.value
          onChange(raw === '' ? Number.NaN : Number(raw))
        }}
      />
      {hint ? <p id={hintId} className="pkb-hint">{hint}</p> : null}
      {error ? <p id={errorId} className="pkb-field-error">{error}</p> : null}
    </div>
  )
}

function TextField(props: any) {
  const { label, hint, value, onChange, disabled, wide, dataField, placeholder, error, maxLength } = props
  const id = React.useId()
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined
  return (
    <div className={`pkb-field${wide ? ' pkb-wide' : ''}`} data-pkb-field={dataField}>
      <label className="pkb-label" htmlFor={id}>{label}</label>
      <input
        id={id}
        className="pkb-input"
        type="text"
        value={typeof value === 'string' ? value : ''}
        disabled={disabled}
        placeholder={placeholder}
        spellCheck={false}
        maxLength={maxLength}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        onChange={(event: any) => onChange(event.target.value)}
      />
      {hint ? <p id={hintId} className="pkb-hint">{hint}</p> : null}
      {error ? <p id={errorId} className="pkb-field-error">{error}</p> : null}
    </div>
  )
}

function SelectField(props: any) {
  const { label, hint, value, options, onChange, disabled, dataField, section, fieldKey, t } = props
  const id = React.useId()
  const hintId = `${id}-hint`
  return (
    <div className="pkb-field" data-pkb-field={dataField}>
      <label className="pkb-label" htmlFor={id}>{label}</label>
      <select
        id={id}
        className="pkb-input"
        value={typeof value === 'string' ? value : ''}
        disabled={disabled}
        aria-describedby={hint ? hintId : undefined}
        onChange={(event: any) => onChange(event.target.value)}
      >
        {(options ?? []).map((option: string) => (
          <option key={option} value={option}>{t(`${section}.${fieldKey}.${option}`)}</option>
        ))}
      </select>
      {hint ? <p id={hintId} className="pkb-hint">{hint}</p> : null}
    </div>
  )
}

function BooleanField(props: any) {
  const { label, hint, value, onChange, disabled, dataField, wide } = props
  const id = React.useId()
  const hintId = `${id}-hint`
  return (
    <div className={`pkb-field pkb-switch-field${wide ? ' pkb-wide' : ''}`} data-pkb-field={dataField}>
      <div className="pkb-switch-head">
        <span className="pkb-label">{label}</span>
        <Switch checked={value === true} onChange={onChange} label={label} disabled={disabled} describedBy={hint ? hintId : undefined} />
      </div>
      {hint ? <p id={hintId} className="pkb-hint">{hint}</p> : null}
    </div>
  )
}

function LinesField(props: any) {
  const { label, hint, value, onChange, disabled, wide, dataField, placeholder } = props
  const id = React.useId()
  const hintId = `${id}-hint`
  return (
    <div className={`pkb-field${wide ? ' pkb-wide' : ''}`} data-pkb-field={dataField}>
      <label className="pkb-label" htmlFor={id}>{label}</label>
      <LinesInput id={id} value={Array.isArray(value) ? value : []} onChange={onChange} disabled={disabled} placeholder={placeholder} describedBy={hint ? hintId : undefined} />
      {hint ? <p id={hintId} className="pkb-hint">{hint}</p> : null}
    </div>
  )
}

/** Explicit model source for archive distillation: follow the archived session or a fixed route. */
function ModelSourceField(props: any) {
  const { label, value, onChange, disabled, t } = props
  const id = React.useId()
  const labelId = `${id}-label`
  const modes: DistillModelMode[] = ['follow', 'fixed']
  return (
    <div className="pkb-field pkb-wide" data-pkb-field="distill.modelMode" role="radiogroup" aria-labelledby={labelId}>
      <span className="pkb-label" id={labelId}>{label}</span>
      <div className="pkb-radio-group">
        {modes.map(mode => (
          <label className="pkb-radio" key={mode}>
            <input
              type="radio"
              name={`${id}-mode`}
              value={mode}
              checked={value === mode}
              disabled={disabled}
              data-pkb-model-mode={mode}
              aria-describedby={`${id}-${mode}-hint`}
              onChange={() => onChange(mode)}
            />
            <span className="pkb-radio-text">
              <span className="pkb-radio-label">{t(`distill.modelMode.${mode}`)}</span>
              <span className="pkb-radio-hint" id={`${id}-${mode}-hint`}>{t(`distill.modelMode.${mode}.hint`)}</span>
            </span>
          </label>
        ))}
      </div>
    </div>
  )
}

/** Fixed-mode model picker fed by the same model catalog as the conversation model selector. */
function ModelSelectField(props: any) {
  const { value, models, error, disabled, t, onChange, onRefresh, onRetry } = props
  const id = React.useId()
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const orderedGroups = orderModelGroups(models.groups)
  const provider = trimString(value?.provider)
  const model = trimString(value?.model)
  const currentComplete = provider !== '' && model !== ''
  const inCatalog = currentComplete && orderedGroups.some(group => group.id === provider && group.models.some(entry => entry.id === model))
  const unavailable = currentComplete && !inCatalog
  const hasOptions = orderedGroups.some(group => group.models.length > 0)
  const selectedValue = currentComplete ? encodeModelChoice(provider, model) : ''
  const loading = models.status === 'loading'
  const loadFailed = models.status === 'error'
  const empty = models.status === 'ready' && !hasOptions
  const partialFailures = Array.isArray(models.failures) && models.failures.length > 0
  const hint = t('distill.model.hint')
  const describedBy = [hintId, error ? errorId : null].filter(Boolean).join(' ') || undefined
  const unavailableLabel = `${modelProviderDisplayName(provider, orderedGroups, models.failures ?? [], t)} / ${model} (${t('models.unavailable')})`
  return (
    <div className="pkb-field pkb-wide" data-pkb-field="distill.model">
      <div className="pkb-model-head">
        <label className="pkb-label" htmlFor={id}>{t('distill.model')}</label>
        <button
          type="button"
          className="pkb-btn pkb-btn-small"
          data-pkb-action="refresh-models"
          disabled={disabled || loading}
          onClick={onRefresh}
        >
          {t('models.refresh')}
        </button>
      </div>
      <select
        id={id}
        className="pkb-input"
        data-pkb-model-select=""
        value={selectedValue}
        disabled={disabled || !hasOptions}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        onChange={(event: any) => {
          const choice = decodeModelChoice(event.target.value)
          if (choice !== null) onChange(choice.provider, choice.model)
        }}
      >
        {selectedValue === '' ? <option value="">{t('models.placeholder')}</option> : null}
        {unavailable ? (
          <optgroup label={t('models.savedGroup')} data-pkb-model-group="saved">
            <option value={encodeModelChoice(provider, model)} data-pkb-model-option={`${provider}/${model}`} data-pkb-model-unavailable="true">
              {unavailableLabel}
            </option>
          </optgroup>
        ) : null}
        {orderedGroups.map(group => (
          <optgroup key={group.id} label={modelGroupDisplayName(group, t)} data-pkb-model-group={group.id}>
            {group.models.map(entry => (
              <option key={entry.id} value={encodeModelChoice(group.id, entry.id)} data-pkb-model-option={`${group.id}/${entry.id}`} title={entry.description}>
                {entry.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <p id={hintId} className="pkb-hint">{hint}</p>
      {error ? <p id={errorId} className="pkb-field-error">{error}</p> : null}
      {loading ? (
        <p className="pkb-hint pkb-model-status" role="status" data-pkb-models-state="loading">{t('models.loading')}</p>
      ) : null}
      {loadFailed ? (
        <div className="pkb-banner is-error" role="alert" data-pkb-models-error="load">
          <p>{t('models.loadFailed', { message: models.error || t('error.unknown') })}</p>
          <div>
            <button
              type="button"
              className="pkb-btn pkb-btn-small"
              data-pkb-action="retry-models"
              disabled={disabled || loading}
              onClick={onRetry}
            >
              {t('action.retry')}
            </button>
          </div>
        </div>
      ) : null}
      {empty ? <p className="pkb-empty" data-pkb-models-state="empty">{t('models.empty')}</p> : null}
      {partialFailures ? (
        <div className="pkb-banner is-notice" role="status" data-pkb-notice="models-partial">
          <p>{t('models.partialFailed')}</p>
          <ul>
            {models.failures.map((failure: ModelCatalogFailure, index: number) => (
              <li key={`${failure.id}-${index}`}>{failure.name}{failure.message !== '' ? `: ${failure.message}` : ''}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

/**
 * Reasoning-effort picker shared by follow and fixed modes. Options mirror the
 * conversation model picker: the selected fixed model's declared efforts, or
 * the union of every catalog model's efforts. A saved effort outside the
 * options stays selected and is marked unavailable instead of being dropped.
 */
function ReasoningEffortField(props: any) {
  const { label, hint, value, efforts, error, disabled, t, onChange } = props
  const id = React.useId()
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const current = trimString(value)
  const available: ModelCatalogEffort[] = Array.isArray(efforts) ? efforts : []
  const unavailable = current !== '' && !available.some(effort => effort.id === current)
  const describedBy = [hintId, error ? errorId : null].filter(Boolean).join(' ') || undefined
  return (
    <div className="pkb-field pkb-wide" data-pkb-field="distill.reasoningEffort">
      <label className="pkb-label" htmlFor={id}>{label}</label>
      <select
        id={id}
        className="pkb-input"
        data-pkb-effort-select=""
        value={current}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        onChange={(event: any) => onChange(trimString(event.target.value))}
      >
        <option value="" data-pkb-effort-option="auto">{t('distill.reasoningEffort.auto')}</option>
        {unavailable ? (
          <option value={current} data-pkb-effort-option="saved" data-pkb-effort-unavailable="true">
            {`${current} (${t('models.unavailable')})`}
          </option>
        ) : null}
        {available.map(effort => (
          <option key={effort.id} value={effort.id} data-pkb-effort-option={effort.id} title={effort.description}>
            {effort.name}
          </option>
        ))}
      </select>
      {hint ? <p id={hintId} className="pkb-hint">{hint}</p> : null}
      {error ? <p id={errorId} className="pkb-field-error">{error}</p> : null}
    </div>
  )
}

function fieldCopy(section: string, field: FieldDef, t: (key: string) => string): { label: string; hint: string } {
  const label = t(`${section}.${field.key}`)
  const hintKey = `${section}.${field.key}.hint`
  const rawHint = t(hintKey)
  return { label, hint: rawHint === hintKey ? '' : rawHint }
}

function renderField(
  section: string,
  field: FieldDef,
  value: any,
  t: (key: string, params?: Record<string, unknown>) => string,
  onChange: (key: string, value: any) => void,
  disabled: boolean,
) {
  const { label, hint } = fieldCopy(section, field, t)
  const dataField = `${section}.${field.key}`
  let error: string | null = null
  if (field.kind === 'number') {
    error = sectionNumberError(section, field, value, t)
  } else if (field.kind === 'text' && field.maxLength !== undefined && typeof value === 'string' && value.length > field.maxLength) {
    error = t('error.maxLength', { label, max: field.maxLength })
  }
  if (field.kind === 'boolean') {
    return (
      <BooleanField key={field.key} label={label} hint={hint} value={value} disabled={disabled} dataField={dataField}
        wide={field.wide} onChange={(next: boolean) => onChange(field.key, next)} />
    )
  }
  if (field.kind === 'number') {
    return (
      <NumberField key={field.key} label={label} hint={hint} value={value} disabled={disabled} field={field}
        dataField={dataField} error={error} onChange={(next: number) => onChange(field.key, next)} />
    )
  }
  if (field.kind === 'select') {
    return (
      <SelectField key={field.key} label={label} hint={hint} value={value} disabled={disabled} options={field.options}
        dataField={dataField} section={section} fieldKey={field.key} t={t} onChange={(next: string) => onChange(field.key, next)} />
    )
  }
  if (field.kind === 'lines') {
    return (
      <LinesField key={field.key} label={label} hint={hint} value={value} disabled={disabled} wide={field.wide}
        dataField={dataField} placeholder={field.placeholder} onChange={(next: string[]) => onChange(field.key, next)} />
    )
  }
  return (
    <TextField key={field.key} label={label} hint={hint} value={value} disabled={disabled} wide={field.wide}
      dataField={dataField} placeholder={field.placeholder} maxLength={field.maxLength} error={error}
      onChange={(next: string) => onChange(field.key, next)} />
  )
}

export function ConfigPanel(props: any) {
  const t = props.t as (key: string, params?: Record<string, unknown>) => string
  const callRef = React.useRef<any>(props.call)
  callRef.current = props.call
  const tRef = React.useRef(t)
  tRef.current = t
  const mountedRef = React.useRef(true)
  const abortRef = React.useRef<AbortController | null>(null)
  const modelsAbortRef = React.useRef<AbortController | null>(null)
  const autoSelectPendingRef = React.useRef(false)
  const readTimeoutRef = React.useRef<number>(typeof props.readTimeoutMs === 'number' ? props.readTimeoutMs : 15000)
  readTimeoutRef.current = typeof props.readTimeoutMs === 'number' ? props.readTimeoutMs : 15000
  const [phase, setPhase] = React.useState<'loading' | 'ready' | 'error'>('loading')
  const [loadError, setLoadError] = React.useState('')
  const [savable, setSavable] = React.useState(false)
  const [hostMeta, setHostMeta] = React.useState<any>(null)
  const [confirmReload, setConfirmReload] = React.useState(false)
  const [baseline, setBaseline] = React.useState<DraftConfig | null>(null)
  const [draft, setDraft] = React.useState<DraftConfig | null>(null)
  const [saving, setSaving] = React.useState(false)
  const [message, setMessage] = React.useState<{ kind: 'info' | 'success' | 'error'; text: string } | null>(null)
  const [models, setModels] = React.useState<ModelsState>(initialModelsState)
  const [viewerVaultId, setViewerVaultId] = React.useState<string | null>(null)
  const [viewerEditing, setViewerEditing] = React.useState(false)
  const [viewerBusy, setViewerBusy] = React.useState(false)
  const [exportingVaultId, setExportingVaultId] = React.useState<string | null>(null)
  const [vaultNotices, setVaultNotices] = React.useState<Record<string, { kind: 'info' | 'success' | 'error'; text: string }>>({})
  const exportAbortRef = React.useRef<AbortController | null>(null)
  const uid = React.useId()

  const reload = React.useCallback(async () => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    autoSelectPendingRef.current = false
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, readTimeoutRef.current)
    setConfirmReload(false)
    setViewerVaultId(null)
    setViewerEditing(false)
    setViewerBusy(false)
    setVaultNotices({})
    setPhase('loading')
    setLoadError('')
    setMessage(null)
    try {
      const call = callRef.current
      if (typeof call !== 'function') throw new Error(tRef.current('state.unavailable'))
      const result = await call('read', null, controller.signal)
      if (!mountedRef.current || controller !== abortRef.current) return
      if (timedOut || controller.signal.aborted) {
        setLoadError(tRef.current('state.loadTimeout'))
        setPhase('error')
        return
      }
      if (!result || result.ok !== true) {
        setLoadError(cleanErrorMessage(result?.error?.message) || tRef.current('error.unknown'))
        setPhase('error')
        return
      }
      const config = normalizeConfig(result.value?.config)
      setBaseline(clone(config))
      setDraft(clone(config))
      setSavable(result.value?.savable !== false)
      setHostMeta(result.value?.meta ?? null)
      setPhase('ready')
    } catch (error) {
      if (!mountedRef.current || controller !== abortRef.current) return
      setLoadError(timedOut
        ? tRef.current('state.loadTimeout')
        : cleanErrorMessage(error instanceof Error ? error.message : String(error)))
      setPhase('error')
    } finally {
      clearTimeout(timer)
    }
  }, [])

  /**
   * Load the shared model catalog. This request is independent from reading
   * and saving the configuration: a failed or slow catalog never blocks them.
   */
  const loadModels = React.useCallback(async () => {
    modelsAbortRef.current?.abort()
    const controller = new AbortController()
    modelsAbortRef.current = controller
    setModels(previous => ({ ...previous, status: 'loading', error: '', failures: [] }))
    try {
      const call = callRef.current
      if (typeof call !== 'function') throw new Error(tRef.current('state.unavailable'))
      const result = await call('models', null, controller.signal)
      if (!mountedRef.current || controller !== modelsAbortRef.current) return
      if (!result || result.ok !== true) {
        setModels(previous => ({
          ...previous,
          status: 'error',
          error: cleanErrorMessage(result?.error?.message) || tRef.current('error.unknown'),
          failures: [],
        }))
        return
      }
      const catalog = normalizeCatalog(result.value)
      setModels({ status: 'ready', error: '', groups: catalog.groups, failures: catalog.failures, defaultRoute: catalog.defaultRoute })
    } catch (error) {
      if (!mountedRef.current || controller !== modelsAbortRef.current) return
      setModels(previous => ({
        ...previous,
        status: 'error',
        error: cleanErrorMessage(error instanceof Error ? error.message : String(error)) || tRef.current('error.unknown'),
        failures: [],
      }))
    }
  }, [])

  React.useEffect(() => {
    mountedRef.current = true
    void reload()
    void loadModels()
    return () => {
      mountedRef.current = false
      abortRef.current?.abort()
      modelsAbortRef.current?.abort()
      exportAbortRef.current?.abort()
    }
  }, [reload, loadModels])

  const problems = draft !== null ? validateDraft(draft, t) : []
  const dirty = draft !== null && baseline !== null && JSON.stringify(draft) !== JSON.stringify(baseline)
  const viewerLocked = viewerEditing || viewerBusy
  const disabled = saving || !savable || phase !== 'ready' || viewerLocked
  const canSave = phase === 'ready' && draft !== null && savable && !saving && !viewerLocked && dirty && problems.length === 0
  const distillModelMode: DistillModelMode = draft?.distill?.modelMode === 'fixed' ? 'fixed' : 'follow'
  const distillProvider = trimString(draft?.distill?.provider)
  const distillModel = trimString(draft?.distill?.model)
  let distillModelError: string | null = null
  if (draft !== null && distillModelMode === 'fixed') {
    if (distillProvider === '' && distillModel === '') distillModelError = t('error.modelRequired')
    else if ((distillProvider === '') !== (distillModel === '')) distillModelError = t('error.providerModel')
  }
  const reasoningEffort = trimString(draft?.distill?.reasoningEffort)
  // Fixed mode lists the selected model's declared efforts; follow mode, a
  // missing selection and an unusable catalog fall back to the union.
  const selectedReasoningModel = distillModelMode === 'fixed' && models.status === 'ready'
    ? findCatalogModel(models.groups, distillProvider, distillModel)
    : null
  const reasoningEfforts: ModelCatalogEffort[] = selectedReasoningModel !== null
    ? (selectedReasoningModel.reasoning?.efforts ?? [])
    : unionCatalogEfforts(models.groups)
  const reasoningEffortError = reasoningEffort.length > 64
    ? t('error.maxLength', { label: t('distill.reasoningEffort'), max: 64 })
    : null

  React.useEffect(() => {
    if ((!dirty && !viewerLocked) || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined
    const warn = (event: any) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, viewerLocked])

  // A fixed route without a saved selection picks the catalog default (when
  // present) or the first catalog model, including after a late/retried load.
  React.useEffect(() => {
    if (draft === null || distillModelMode !== 'fixed') return
    if (distillProvider !== '' || distillModel !== '') return
    const picked = pickDefaultModel(models.groups, models.defaultRoute)
    if (picked === null) return
    // Only the delayed half of an explicit switch to fixed may reconcile the
    // effort; catalog loads, refreshes and re-reads never rewrite it.
    const reconcile = autoSelectPendingRef.current
    autoSelectPendingRef.current = false
    setDraft(previous => {
      if (previous === null) return previous
      if (previous.distill.modelMode !== 'fixed') return previous
      if (trimString(previous.distill.provider) !== '' || trimString(previous.distill.model) !== '') return previous
      const nextDistill = { ...previous.distill, provider: picked.provider, model: picked.model }
      return {
        ...previous,
        distill: reconcile ? reconcileEffortForModel(nextDistill, picked.provider, picked.model, models.groups) : nextDistill,
      }
    })
  }, [draft, distillModelMode, distillProvider, distillModel, models])

  const updateField = (section: string, key: string, value: any) => {
    setDraft(previous => previous === null ? previous : ({ ...previous, [section]: { ...previous[section], [key]: value } }))
    setMessage(null)
  }

  const switchModelMode = (next: DistillModelMode) => {
    const existingProvider = trimString(draft?.distill?.provider)
    const existingModel = trimString(draft?.distill?.model)
    const needsPick = next === 'fixed' && existingProvider === '' && existingModel === ''
    const picked = needsPick ? pickDefaultModel(models.groups, models.defaultRoute) : null
    // When the catalog cannot pick a model yet, the auto-selection effect
    // finishes this user action once the catalog becomes available.
    autoSelectPendingRef.current = needsPick && picked === null
    setDraft(previous => {
      if (previous === null) return previous
      const provider = trimString(previous.distill.provider)
      const model = trimString(previous.distill.model)
      if (next === 'fixed' && provider === '' && model === '' && picked !== null) {
        const nextDistill = { ...previous.distill, modelMode: 'fixed', provider: picked.provider, model: picked.model }
        return { ...previous, distill: reconcileEffortForModel(nextDistill, picked.provider, picked.model, models.groups) }
      }
      return { ...previous, distill: { ...previous.distill, modelMode: next } }
    })
    setMessage(null)
  }

  const selectFixedModel = (provider: string, model: string) => {
    autoSelectPendingRef.current = false
    setDraft(previous => {
      if (previous === null) return previous
      const nextDistill = { ...previous.distill, modelMode: 'fixed', provider, model }
      return { ...previous, distill: reconcileEffortForModel(nextDistill, provider, model, models.groups) }
    })
    setMessage(null)
  }

  const selectReasoningEffort = (effort: string) => {
    setDraft(previous => previous === null ? previous : ({
      ...previous,
      distill: { ...previous.distill, reasoningEffort: effort },
    }))
    setMessage(null)
  }

  const updateVault = (index: number, patch: Record<string, any>) => {
    setDraft(previous => {
      if (previous === null) return previous
      return { ...previous, vaults: previous.vaults.map((vault, position) => position === index ? { ...vault, ...patch } : vault) }
    })
    setMessage(null)
  }

  const setDefaultVault = (index: number, next: boolean) => {
    setDraft(previous => {
      if (previous === null) return previous
      return {
        ...previous,
        vaults: previous.vaults.map((vault, position) => {
          if (position === index) return { ...vault, default: next }
          return next ? { ...vault, default: false } : vault
        }),
      }
    })
    setMessage(null)
  }

  const removeVault = (index: number) => {
    setDraft(previous => previous === null ? previous : { ...previous, vaults: previous.vaults.filter((_, position) => position !== index) })
    setMessage(null)
  }

  const addVault = () => {
    setDraft(previous => {
      if (previous === null) return previous
      const ids = new Set(previous.vaults.map(vault => vault.id))
      let n = 1
      while (ids.has(`vault${n}`)) n += 1
      const id = `vault${n}`
      const hasDefault = previous.vaults.some(vault => vault.default === true)
      return {
        ...previous,
        vaults: [...previous.vaults, { id, path: `~/.dsh/kb/${id}`, match: [], default: !hasDefault }],
      }
    })
    setMessage(null)
  }

  const toggleViewer = (vaultId: string) => {
    if (viewerLocked) return
    setViewerVaultId(previous => previous === vaultId ? null : vaultId)
  }

  const exportVault = async (vaultId: string) => {
    if (dirty || saving || phase !== 'ready' || exportingVaultId !== null || viewerLocked) return
    const tt = tRef.current
    const controller = new AbortController()
    exportAbortRef.current?.abort()
    exportAbortRef.current = controller
    setExportingVaultId(vaultId)
    setVaultNotices(previous => {
      if (!(vaultId in previous)) return previous
      const next = { ...previous }
      delete next[vaultId]
      return next
    })
    const outcome = await exportVaultFiles(callRef.current, vaultId, 'all', controller.signal)
    if (!mountedRef.current || controller.signal.aborted) return
    if (exportAbortRef.current === controller) exportAbortRef.current = null
    if (outcome.ok === true) {
      setVaultNotices(previous => ({
        ...previous,
        [vaultId]: { kind: 'success', text: tt('vault.exportSuccess', { paths: formatExportPaths(outcome.files) }) },
      }))
    } else {
      const failureText = tt('vault.exportFailed', { message: ('error' in outcome ? outcome.error : '') || tt('error.unknown') })
      setVaultNotices(previous => ({
        ...previous,
        [vaultId]: { kind: 'error', text: failureText },
      }))
    }
    setExportingVaultId(null)
  }

  const discard = () => {
    if (baseline === null || saving) return
    autoSelectPendingRef.current = false
    setDraft(clone(baseline))
    setConfirmReload(false)
    setViewerVaultId(null)
    setViewerEditing(false)
    setViewerBusy(false)
    setVaultNotices({})
    setMessage(null)
  }

  const submit = async () => {
    if (saving || draft === null || !savable || phase !== 'ready') return
    if (validateDraft(draft, tRef.current).length > 0) return
    const desired = clone(draft)
    const tt = tRef.current
    setSaving(true)
    setMessage({ kind: 'info', text: tt('state.saving') })
    const controller = new AbortController()
    abortRef.current = controller
    const timer = setTimeout(() => controller.abort(), 60000)
    let accepted = false
    let acceptedConfig: any = null
    let acceptedMeta: any = null
    let explicitFailure: string | null = null
    try {
      const call = callRef.current
      if (typeof call !== 'function') throw new Error(tt('state.unavailable'))
      const result = await call('save', { config: desired }, controller.signal)
      if (!mountedRef.current) return
      if (!result || result.ok !== true) explicitFailure = cleanErrorMessage(result?.error?.message) || tt('error.unknown')
      else {
        accepted = true
        acceptedConfig = result.value?.config
        acceptedMeta = result.value?.meta ?? null
      }
    } catch {
      // The config edit restarts this plugin, so the response may be lost;
      // fall through to reading the Host configuration back.
    } finally {
      clearTimeout(timer)
    }
    if (!mountedRef.current) return
    if (explicitFailure !== null) {
      setMessage({ kind: 'error', text: tt('state.saveFailed', { message: explicitFailure }) })
      setSaving(false)
      return
    }
    if (accepted) {
      const canonical = normalizeConfig(acceptedConfig ?? desired)
      autoSelectPendingRef.current = false
      setBaseline(clone(canonical))
      setDraft(clone(canonical))
      setViewerVaultId(null)
      setViewerEditing(false)
      setViewerBusy(false)
      setVaultNotices({})
      if (acceptedMeta !== null) setHostMeta(acceptedMeta)
      setConfirmReload(false)
      setMessage({ kind: 'success', text: tt('state.saved') })
      setSaving(false)
      return
    }
    // The save call was interrupted (typically by the plugin reload). Poll the
    // new instance until it serves the configuration we submitted.
    for (let attempt = 0; attempt < 10 && mountedRef.current; attempt += 1) {
      await delay(350 + attempt * 80)
      if (!mountedRef.current) return
      const poll = new AbortController()
      const pollTimer = setTimeout(() => poll.abort(), 3000)
      try {
        const result = await callRef.current('read', null, poll.signal)
        if (result && result.ok === true) {
          const actual = normalizeConfig(result.value?.config)
          const meta = result.value?.meta ?? hostMeta
          if (meta !== null && meta !== undefined) setHostMeta(meta)
          if (comparableKey(actual, meta) === comparableKey(desired, meta)) {
            autoSelectPendingRef.current = false
            setBaseline(clone(actual))
            setDraft(clone(actual))
            setViewerVaultId(null)
            setViewerEditing(false)
            setViewerBusy(false)
            setVaultNotices({})
            setSavable(result.value?.savable !== false)
            setConfirmReload(false)
            setMessage({ kind: 'success', text: tt('state.saved') })
            setSaving(false)
            return
          }
        }
      } catch {
        // Connection may still be reconnecting; try again.
      } finally {
        clearTimeout(pollTimer)
      }
    }
    if (!mountedRef.current) return
    setMessage({ kind: 'error', text: tt('state.saveUnconfirmed') })
    setSaving(false)
  }

  let statusText = ''
  let statusKind = 'info'
  if (saving || message?.kind === 'info') {
    statusText = t('state.saving')
  } else if (message) {
    statusText = message.text
    statusKind = message.kind
  } else if (phase === 'ready') {
    if (dirty) {
      statusText = t('state.dirty')
      statusKind = 'dirty'
    } else {
      statusText = t('state.clean')
    }
  }

  const headerActions = (
    <div className="pkb-actions">
      {statusText ? (
        statusKind === 'error' ? (
          <span className="pkb-status is-error" role="alert">{statusText}</span>
        ) : (
          <span className={`pkb-status${statusKind === 'success' ? ' is-success' : statusKind === 'dirty' ? ' is-dirty' : ''}`} role="status" aria-live="polite">
            {statusText}
          </span>
        )
      ) : null}
      {phase === 'ready' ? (
        <button type="button" className="pkb-btn" data-pkb-action="reload" title={t('action.reloadHint')} disabled={saving || phase !== 'ready' || viewerLocked}
          onClick={() => { if (dirty) setConfirmReload(true); else void reload() }}>
          {t('action.reload')}
        </button>
      ) : null}
      <button type="button" className="pkb-btn" data-pkb-action="discard" disabled={!dirty || saving || phase !== 'ready' || viewerLocked} onClick={discard}>
        {t('action.discard')}
      </button>
      <button type="button" className="pkb-btn pkb-primary" data-pkb-action="save" disabled={!canSave} onClick={() => { void submit() }}>
        {saving ? t('action.saving') : t('action.save')}
      </button>
    </div>
  )

  const footerActions = (
    <div className="pkb-footer">
      <span className={`pkb-status${statusKind === 'error' ? ' is-error' : statusKind === 'success' ? ' is-success' : statusKind === 'dirty' ? ' is-dirty' : ''}`} aria-hidden="true">
        {statusText}
      </span>
      <div className="pkb-footer-actions">
        <button type="button" className="pkb-btn" data-pkb-action="discard-footer" disabled={!dirty || saving || phase !== 'ready' || viewerLocked} onClick={discard}>
          {t('action.discard')}
        </button>
        <button type="button" className="pkb-btn pkb-primary" data-pkb-action="save-footer" disabled={!canSave} onClick={() => { void submit() }}>
          {saving ? t('action.saving') : t('action.save')}
        </button>
      </div>
    </div>
  )

  return (
    <div className="pkb-root" data-plugin-root="dsh-personal-kb-settings" aria-busy={saving}>
      <style>{CSS}</style>
      <div className="pkb-head">
        <div className="pkb-head-copy">
          <h3 className="pkb-title">{t('title')}</h3>
          <p className="pkb-sub">{t('subtitle')}</p>
          <p className="pkb-sub">{t('reloadNotice')}</p>
        </div>
        {headerActions}
      </div>

      {confirmReload ? (
        <div className="pkb-banner is-notice" role="alert" data-pkb-confirm="reload">
          <p><strong>{t('confirm.reloadTitle')}</strong></p>
          <p>{t('confirm.reloadText')}</p>
          <div className="pkb-confirm-actions">
            <button type="button" className="pkb-btn" data-pkb-action="cancel-reload" onClick={() => setConfirmReload(false)}>{t('confirm.cancel')}</button>
            <button type="button" className="pkb-btn" data-pkb-action="confirm-reload" onClick={() => { setConfirmReload(false); void reload() }}>{t('confirm.reloadConfirm')}</button>
          </div>
        </div>
      ) : null}

      {phase === 'loading' ? <p className="pkb-loading" role="status">{t('state.loading')}</p> : null}

      {phase === 'error' ? (
        <div className="pkb-banner is-error" role="alert" data-pkb-error="load">
          <p>{t('state.loadFailed', { message: loadError })}</p>
          <div>
            <button type="button" className="pkb-btn" data-pkb-action="retry" onClick={() => { void reload() }}>{t('action.retry')}</button>
          </div>
        </div>
      ) : null}

      {phase === 'ready' && draft !== null ? (
        <>
          {!savable ? (
            <div className="pkb-banner is-notice" role="status"><p>{t('state.unavailable')}</p></div>
          ) : null}

          {problems.length > 0 ? (
            <div className="pkb-banner is-error" role="status" aria-live="polite" data-pkb-error="validation">
              <p><strong>{t('state.invalid')}</strong></p>
              <ul>{problems.map((problem, index) => <li key={index}>{problem}</li>)}</ul>
            </div>
          ) : null}

          <section className="pkb-card" aria-labelledby={`${uid}-vaults`} data-pkb-section="vaults">
            <div className="pkb-card-head">
              <h4 id={`${uid}-vaults`}>{t('vault.title')}</h4>
              <button type="button" className="pkb-btn" data-pkb-action="add-vault" disabled={disabled} onClick={addVault}>{t('action.addVault')}</button>
            </div>
            <p className="pkb-hint">{t('vault.hint')}</p>
            <p className="pkb-hint" data-pkb-workspace-hint="">{t('settings.workspaceHint')}</p>
            {draft.vaults.length === 0 ? <p className="pkb-empty">{t('vault.empty')}</p> : null}
            {draft.vaults.map((vault, index) => {
              const viewerOpen = viewerVaultId === vault.id
              const notice = vaultNotices[vault.id]
              const vaultActionsDisabled = saving || phase !== 'ready' || dirty
              const exporting = exportingVaultId === vault.id
              const viewerId = `${uid}-vault-viewer-${index}`
              return (
                <div className="pkb-vault" key={index} data-pkb-vault={index}>
                  <div className="pkb-vault-head">
                    <div className="pkb-vault-title">
                      <span className="pkb-vault-index">{t('vault.unnamed', { index: index + 1 })}</span>
                      {vault.default === true ? <span className="pkb-badge">{t('vault.default')}</span> : null}
                    </div>
                    <button type="button" className="pkb-link pkb-danger" data-pkb-action="remove-vault" disabled={disabled}
                      aria-label={t('vault.removeLabel', { index: index + 1, name: vault.id || t('vault.unnamed', { index: index + 1 }) })}
                      onClick={() => removeVault(index)}>{t('action.remove')}</button>
                  </div>
                  <div className="pkb-grid">
                    <TextField label={t('vault.id')} hint={t('vault.id.hint')} value={vault.id} disabled={disabled}
                      dataField={`vault.${index}.id`} placeholder="my-project / 我的知识库" onChange={(value: string) => updateVault(index, { id: value })} />
                    <TextField label={t('vault.path')} hint={t('vault.path.hint')} value={vault.path} disabled={disabled}
                      dataField={`vault.${index}.path`} placeholder="~/.dsh/kb/my-project" onChange={(value: string) => updateVault(index, { path: value })} />
                    <BooleanField label={t('vault.default')} hint={t('vault.default.hint')} value={vault.default} disabled={disabled}
                      dataField={`vault.${index}.default`} onChange={(next: boolean) => setDefaultVault(index, next)} />
                    <div className="pkb-wide">
                      <LinesField label={t('vault.match')} hint={t('vault.match.hint')} value={vault.match} disabled={disabled}
                        dataField={`vault.${index}.match`} placeholder="~/Documents/my-project" onChange={(next: string[]) => updateVault(index, { match: next })} />
                    </div>
                  </div>
                  <div className="pkb-vault-tools">
                    <button type="button" className="pkb-btn pkb-btn-small" data-pkb-action="view-vault" data-pkb-vault-id={vault.id}
                      aria-expanded={viewerOpen} aria-controls={viewerOpen ? viewerId : undefined} title={t('vault.viewHint')}
                      disabled={vaultActionsDisabled || viewerLocked} onClick={() => toggleViewer(vault.id)}>
                      {t('vault.view')}
                    </button>
                    <button type="button" className="pkb-btn pkb-btn-small" data-pkb-action="export-vault" data-pkb-vault-id={vault.id}
                      title={t('vault.exportHint')} disabled={vaultActionsDisabled || exportingVaultId !== null || viewerLocked}
                      onClick={() => { void exportVault(vault.id) }}>
                      {exporting ? t('vault.exporting') : t('vault.export')}
                    </button>
                    <p className="pkb-vault-tools-hint" data-pkb-summary-hint={index}>
                      {dirty
                        ? t('vault.saveFirstHint')
                        : t('vault.summaryHint', { path: displayVaultChildPath(vault.path, 'summary.md') })}
                    </p>
                  </div>
                  {notice ? (
                    <p className={`pkb-vault-notice is-${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'} data-pkb-vault-notice={index}>
                      {notice.text}
                    </p>
                  ) : null}
                  {viewerOpen ? (
                    <VaultInspector key={vault.id} id={viewerId} vaultId={vault.id} call={callRef.current} t={t}
                      onEditingChange={setViewerEditing} onBusyChange={setViewerBusy}
                      onClose={() => { setViewerEditing(false); setViewerBusy(false); setViewerVaultId(null) }} />
                  ) : null}
                </div>
              )
            })}
          </section>

          {(['recall', 'distill'] as const).map(section => (
            <section className="pkb-card" key={section} aria-labelledby={`${uid}-${section}`} data-pkb-section={section}>
              <div className="pkb-card-head"><h4 id={`${uid}-${section}`}>{t(`${section}.title`)}</h4></div>
              <p className="pkb-hint">{t(`${section}.hint`)}</p>
              {section === 'distill' && draft.distill.mode !== 'rule' ? (
                <div className="pkb-privacy" role="note" data-pkb-privacy="distill" data-pkb-privacy-source={distillModelMode}>
                  {t(distillModelMode === 'fixed' ? 'distill.privacyWarningFixed' : 'distill.privacyWarningFollow')}
                </div>
              ) : null}
              <div className="pkb-grid">
                {SECTION_FIELDS[section].map(field => (
                  <React.Fragment key={field.key}>
                    {renderField(section, field, draft[section]?.[field.key], t, (key, value) => updateField(section, key, value), disabled)}
                    {section === 'distill' && field.key === 'mode' ? (
                      <>
                        <ModelSourceField
                          label={t('distill.modelMode')}
                          value={distillModelMode}
                          disabled={disabled}
                          t={t}
                          onChange={switchModelMode}
                        />
                        {distillModelMode === 'fixed' ? (
                          <ModelSelectField
                            value={{ provider: distillProvider, model: distillModel }}
                            models={models}
                            error={distillModelError}
                            disabled={disabled}
                            t={t}
                            onChange={selectFixedModel}
                            onRefresh={() => { void loadModels() }}
                            onRetry={() => { void loadModels() }}
                          />
                        ) : null}
                        <ReasoningEffortField
                          label={t('distill.reasoningEffort')}
                          hint={t('distill.reasoningEffort.hint')}
                          value={reasoningEffort}
                          efforts={reasoningEfforts}
                          error={reasoningEffortError}
                          disabled={disabled}
                          t={t}
                          onChange={selectReasoningEffort}
                        />
                      </>
                    ) : null}
                  </React.Fragment>
                ))}
              </div>
            </section>
          ))}

          {footerActions}
        </>
      ) : null}
    </div>
  )
}

/**
 * Inline viewer for one saved vault: generated Markdown summary on the first
 * tab, searchable entries with correction/delete controls on the second. Every
 * mutation returns a fresh Host snapshot so the summary and counts stay in sync.
 */
function VaultInspector(props: any) {
  const { vaultId, onClose, id } = props
  const callRef = React.useRef<any>(props.call)
  callRef.current = props.call
  const t = props.t as (key: string, params?: Record<string, unknown>) => string
  const tRef = React.useRef(t)
  tRef.current = t
  const mountedRef = React.useRef(true)
  const loadAbortRef = React.useRef<AbortController | null>(null)
  const actionAbortRef = React.useRef<AbortController | null>(null)
  const onEditingChangeRef = React.useRef<any>(props.onEditingChange)
  onEditingChangeRef.current = props.onEditingChange
  const onBusyChangeRef = React.useRef<any>(props.onBusyChange)
  onBusyChangeRef.current = props.onBusyChange
  const titleInputRef = React.useRef<HTMLInputElement | null>(null)
  const confirmDeleteRef = React.useRef<HTMLButtonElement | null>(null)
  const editButtonRefs = React.useRef<Record<string, HTMLButtonElement | null>>({})
  const deleteButtonRefs = React.useRef<Record<string, HTMLButtonElement | null>>({})
  const editReturnFocusRef = React.useRef<string | null>(null)
  const deleteReturnFocusRef = React.useRef<string | null>(null)
  const summaryTabRef = React.useRef<HTMLButtonElement | null>(null)
  const entriesTabRef = React.useRef<HTMLButtonElement | null>(null)
  const [phase, setPhase] = React.useState<'loading' | 'ready' | 'error'>('loading')
  const [loadError, setLoadError] = React.useState('')
  const [snapshot, setSnapshot] = React.useState<VaultSnapshot | null>(null)
  const [tab, setTab] = React.useState<'summary' | 'entries'>('summary')
  const [query, setQuery] = React.useState('')
  const [statusFilter, setStatusFilter] = React.useState<'all' | EntryStatus>('all')
  const [kindFilter, setKindFilter] = React.useState<'all' | EntryKind>('all')
  const [busy, setBusy] = React.useState<'refreshing' | 'exporting' | 'saving' | 'deleting' | null>(null)
  const [message, setMessage] = React.useState<{ kind: 'info' | 'success' | 'error'; text: string } | null>(null)
  const [editingId, setEditingId] = React.useState<string | null>(null)
  const [editDraft, setEditDraft] = React.useState<EntryDraft | null>(null)
  const [deleteConfirmId, setDeleteConfirmId] = React.useState<string | null>(null)
  const uid = React.useId()

  const load = React.useCallback(async (mode: 'initial' | 'refresh') => {
    loadAbortRef.current?.abort()
    const controller = new AbortController()
    loadAbortRef.current = controller
    if (mode === 'initial') {
      setPhase('loading')
      setLoadError('')
      setMessage(null)
    } else {
      setBusy('refreshing')
      setMessage({ kind: 'info', text: tRef.current('viewer.refreshing') })
    }
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, 15000)
    try {
      const call = callRef.current
      if (typeof call !== 'function') throw new Error(tRef.current('error.unknown'))
      const result = await call('vault-read', { vaultId }, controller.signal)
      if (!mountedRef.current || controller !== loadAbortRef.current) return
      if (timedOut || controller.signal.aborted) throw new Error(tRef.current('viewer.loadTimeout'))
      if (!result || result.ok !== true) {
        throw new Error(cleanErrorMessage(result?.error?.message) || tRef.current('error.unknown'))
      }
      setSnapshot(normalizeVaultSnapshot(result.value))
      setPhase('ready')
      setEditingId(null)
      setEditDraft(null)
      setDeleteConfirmId(null)
      if (mode === 'refresh') setMessage(null)
    } catch (error) {
      if (!mountedRef.current || controller !== loadAbortRef.current) return
      if (controller.signal.aborted && !timedOut) return
      const text = timedOut
        ? tRef.current('viewer.loadTimeout')
        : cleanErrorMessage(error instanceof Error ? error.message : String(error)) || tRef.current('error.unknown')
      if (mode === 'refresh') {
        setMessage({ kind: 'error', text: tRef.current('viewer.actionFailed', { message: text }) })
      } else {
        setLoadError(text)
        setPhase('error')
      }
    } finally {
      clearTimeout(timer)
      if (mountedRef.current && controller === loadAbortRef.current) {
        setBusy(current => current === 'refreshing' ? null : current)
      }
    }
  }, [vaultId])

  React.useEffect(() => {
    mountedRef.current = true
    void load('initial')
    return () => {
      mountedRef.current = false
      loadAbortRef.current?.abort()
      actionAbortRef.current?.abort()
    }
  }, [load])

  React.useEffect(() => {
    onEditingChangeRef.current?.(editingId !== null)
    return () => {
      if (editingId !== null) onEditingChangeRef.current?.(false)
    }
  }, [editingId])

  React.useEffect(() => {
    onBusyChangeRef.current?.(busy !== null)
    return () => {
      if (busy !== null) onBusyChangeRef.current?.(false)
    }
  }, [busy])

  React.useEffect(() => {
    if (editingId !== null) {
      titleInputRef.current?.focus?.()
      return
    }
    const target = editReturnFocusRef.current
    editReturnFocusRef.current = null
    if (target !== null) editButtonRefs.current[target]?.focus?.()
  }, [editingId])

  React.useEffect(() => {
    if (deleteConfirmId !== null) {
      confirmDeleteRef.current?.focus?.()
      return
    }
    const target = deleteReturnFocusRef.current
    deleteReturnFocusRef.current = null
    if (target !== null) deleteButtonRefs.current[target]?.focus?.()
  }, [deleteConfirmId])

  const refresh = () => {
    if (busy !== null || editingId !== null) return
    void load('refresh')
  }

  const startEdit = (entry: VaultEntry) => {
    if (busy !== null) return
    setEditingId(entry.id)
    setEditDraft(entryDraftFromEntry(entry))
    setDeleteConfirmId(null)
    setMessage(null)
  }

  const cancelEdit = () => {
    if (busy !== null) return
    editReturnFocusRef.current = editingId
    setEditingId(null)
    setEditDraft(null)
    setMessage(null)
  }

  const updateEdit = (field: keyof EntryDraft, value: string) => {
    setEditDraft(previous => previous === null ? previous : ({ ...previous, [field]: value } as EntryDraft))
  }

  const saveEdit = async (entryId: string) => {
    if (busy !== null || editDraft === null || editingId !== entryId) return
    const tt = tRef.current
    if (Object.keys(validateEntryDraft(editDraft, tt)).length > 0) return
    actionAbortRef.current?.abort()
    const controller = new AbortController()
    actionAbortRef.current = controller
    setBusy('saving')
    setMessage({ kind: 'info', text: tt('viewer.saving') })
    try {
      const call = callRef.current
      if (typeof call !== 'function') throw new Error(tt('error.unknown'))
      const result = await call('vault-entry-update', {
        vaultId,
        entryId,
        expectedUpdatedAt: editDraft.updatedAt,
        patch: {
          kind: editDraft.kind,
          status: editDraft.status,
          title: editDraft.title,
          content: editDraft.content,
          tags: resolveDraftTags(editDraft),
          confidence: Number(editDraft.confidence),
        },
      }, controller.signal)
      if (!mountedRef.current || controller.signal.aborted) return
      if (!result || result.ok !== true) {
        if (result?.error?.code === 'personal-kb/entry-conflict') {
          setMessage({ kind: 'error', text: tt('viewer.conflict') })
          return
        }
        throw new Error(cleanErrorMessage(result?.error?.message) || tt('error.unknown'))
      }
      const next = normalizeVaultSnapshot(result.value)
      setSnapshot(next)
      setEditingId(null)
      setEditDraft(null)
      setDeleteConfirmId(null)
      setMessage(next.summaryWriteError !== null
        ? { kind: 'info', text: tt('viewer.savedWithSummaryWarning') }
        : { kind: 'success', text: tt('viewer.saved') })
    } catch (error) {
      if (!mountedRef.current || controller.signal.aborted) return
      setMessage({
        kind: 'error',
        text: tt('viewer.actionFailed', {
          message: cleanErrorMessage(error instanceof Error ? error.message : String(error)) || tt('error.unknown'),
        }),
      })
    } finally {
      if (mountedRef.current) setBusy(current => current === 'saving' ? null : current)
    }
  }

  const deleteEntry = async (entryId: string) => {
    if (busy !== null) return
    const tt = tRef.current
    actionAbortRef.current?.abort()
    const controller = new AbortController()
    actionAbortRef.current = controller
    setBusy('deleting')
    setMessage({ kind: 'info', text: tt('viewer.deleting') })
    try {
      const call = callRef.current
      if (typeof call !== 'function') throw new Error(tt('error.unknown'))
      const result = await call('vault-entry-delete', { vaultId, entryId }, controller.signal)
      if (!mountedRef.current || controller.signal.aborted) return
      if (!result || result.ok !== true) {
        throw new Error(cleanErrorMessage(result?.error?.message) || tt('error.unknown'))
      }
      const next = normalizeVaultSnapshot(result.value)
      setSnapshot(next)
      setEditingId(null)
      setEditDraft(null)
      setDeleteConfirmId(null)
      setMessage(next.summaryWriteError !== null
        ? { kind: 'info', text: tt('viewer.deletedWithSummaryWarning') }
        : { kind: 'success', text: tt('viewer.deleted') })
    } catch (error) {
      if (!mountedRef.current || controller.signal.aborted) return
      setMessage({
        kind: 'error',
        text: tt('viewer.actionFailed', {
          message: cleanErrorMessage(error instanceof Error ? error.message : String(error)) || tt('error.unknown'),
        }),
      })
    } finally {
      if (mountedRef.current) setBusy(current => current === 'deleting' ? null : current)
    }
  }

  const exportSummary = async (format: 'md' | 'json') => {
    if (busy !== null || editingId !== null) return
    const tt = tRef.current
    actionAbortRef.current?.abort()
    const controller = new AbortController()
    actionAbortRef.current = controller
    setBusy('exporting')
    setMessage({ kind: 'info', text: tt('viewer.exporting') })
    const outcome = await exportVaultFiles(callRef.current, vaultId, format, controller.signal)
    if (!mountedRef.current || controller.signal.aborted) return
    if (outcome.ok === true) {
      setMessage({ kind: 'success', text: tt('viewer.exportSuccess', { paths: formatExportPaths(outcome.files) }) })
    } else {
      const failureText = tt('viewer.actionFailed', { message: ('error' in outcome ? outcome.error : '') || tt('error.unknown') })
      setMessage({ kind: 'error', text: failureText })
    }
    setBusy(current => current === 'exporting' ? null : current)
  }

  const allEntries = snapshot?.entries ?? []
  const sortedEntries = sortViewerEntries(allEntries)
  const normalizedQuery = query.trim().toLowerCase()
  const filteredEntries = sortedEntries.filter(entry => {
    if (statusFilter !== 'all' && entry.status !== statusFilter) return false
    if (kindFilter !== 'all' && entry.kind !== kindFilter) return false
    if (normalizedQuery === '') return true
    return entry.title.toLowerCase().includes(normalizedQuery)
      || entry.content.toLowerCase().includes(normalizedQuery)
      || entry.tags.some(tag => tag.toLowerCase().includes(normalizedQuery))
  })
  const editErrors = editingId !== null && editDraft !== null ? validateEntryDraft(editDraft, t) : {}
  const hasEditErrors = Object.keys(editErrors).length > 0
  const filtersDisabled = editingId !== null || busy !== null
  const selectTab = (next: 'summary' | 'entries') => {
    setTab(next)
    const target = next === 'summary' ? summaryTabRef.current : entriesTabRef.current
    target?.focus?.()
  }
  const onTabKeyDown = (event: any, current: 'summary' | 'entries') => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') return
    event.preventDefault()
    let next: 'summary' | 'entries' = current === 'summary' ? 'entries' : 'summary'
    if (event.key === 'Home') next = 'summary'
    if (event.key === 'End') next = 'entries'
    selectTab(next)
  }

  return (
    <div id={id} className="pkb-viewer" data-pkb-viewer={vaultId} data-pkb-viewer-phase={phase}>
      <div className="pkb-viewer-head">
        <div className="pkb-viewer-title-wrap">
          <h5 className="pkb-viewer-title">{t('viewer.title', { vault: vaultId })}</h5>
          {snapshot !== null ? (
            <>
              <p className="pkb-viewer-meta" data-pkb-viewer-counts="">
                {t('viewer.counts', { active: snapshot.counts.active, pending: snapshot.counts.pending, total: snapshot.counts.total })}
                {' · '}
                {t('viewer.generatedAt', { time: formatLocalTime(snapshot.generatedAt) })}
              </p>
              <p className="pkb-viewer-meta">
                {snapshot.lastDistillAt
                  ? t('viewer.lastDistill', { time: formatLocalTime(snapshot.lastDistillAt) })
                  : t('viewer.lastDistillNever')}
              </p>
            </>
          ) : null}
        </div>
        <div className="pkb-viewer-actions">
          <button type="button" className="pkb-btn pkb-btn-small" data-pkb-action="refresh-viewer"
            disabled={phase !== 'ready' || busy !== null || editingId !== null} onClick={refresh}>
            {busy === 'refreshing' ? t('viewer.refreshing') : t('viewer.refresh')}
          </button>
          <button type="button" className="pkb-btn pkb-btn-small" data-pkb-action="export-viewer-md"
            disabled={phase !== 'ready' || busy !== null || editingId !== null} onClick={() => { void exportSummary('md') }}>
            {t('viewer.exportMd')}
          </button>
          <button type="button" className="pkb-btn pkb-btn-small" data-pkb-action="export-viewer-json"
            disabled={phase !== 'ready' || busy !== null || editingId !== null} onClick={() => { void exportSummary('json') }}>
            {t('viewer.exportJson')}
          </button>
          <button type="button" className="pkb-btn pkb-btn-small" data-pkb-action="close-viewer"
            disabled={busy !== null || editingId !== null} onClick={onClose}>
            {t('viewer.close')}
          </button>
        </div>
      </div>

      {phase === 'loading' ? <p className="pkb-loading" role="status" data-pkb-viewer-loading="">{t('viewer.loading')}</p> : null}

      {phase === 'error' ? (
        <div className="pkb-banner is-error" role="alert" data-pkb-error="vault-viewer">
          <p>{t('viewer.loadFailed', { message: loadError || t('error.unknown') })}</p>
          <div>
            <button type="button" className="pkb-btn pkb-btn-small" data-pkb-action="retry-viewer" onClick={() => { void load('initial') }}>
              {t('action.retry')}
            </button>
          </div>
        </div>
      ) : null}

      {phase === 'ready' && snapshot !== null ? (
        <>
          {snapshot.summaryWriteError !== null ? (
            <div className="pkb-viewer-banner is-warning" role="status" data-pkb-viewer-summary-warning="">
              {t('viewer.summaryWriteFailed', { message: snapshot.summaryWriteError })}
            </div>
          ) : null}
          {message !== null ? (
            <div className={`pkb-viewer-banner is-${message.kind}`} role={message.kind === 'error' ? 'alert' : 'status'}
              aria-live={message.kind === 'error' ? undefined : 'polite'} data-pkb-viewer-message={message.kind}>
              {message.text}
            </div>
          ) : null}
          <div className="pkb-tabs" role="tablist" aria-label={t('viewer.tabsLabel')}>
            <button type="button" role="tab" ref={summaryTabRef} tabIndex={tab === 'summary' ? 0 : -1}
              id={`${uid}-tab-summary`} aria-selected={tab === 'summary'}
              aria-controls={`${uid}-panel-summary`} className={`pkb-tab${tab === 'summary' ? ' is-active' : ''}`}
              data-pkb-action="viewer-tab-summary" data-pkb-viewer-tab="summary"
              onKeyDown={(event: any) => onTabKeyDown(event, 'summary')} onClick={() => selectTab('summary')}>
              {t('viewer.tabSummary')}
            </button>
            <button type="button" role="tab" ref={entriesTabRef} tabIndex={tab === 'entries' ? 0 : -1}
              id={`${uid}-tab-entries`} aria-selected={tab === 'entries'}
              aria-controls={`${uid}-panel-entries`} className={`pkb-tab${tab === 'entries' ? ' is-active' : ''}`}
              data-pkb-action="viewer-tab-entries" data-pkb-viewer-tab="entries"
              onKeyDown={(event: any) => onTabKeyDown(event, 'entries')} onClick={() => selectTab('entries')}>
              {t('viewer.tabEntries')}
            </button>
          </div>

          {tab === 'summary' ? (
            <div className="pkb-viewer-panel" role="tabpanel" id={`${uid}-panel-summary`}
              aria-labelledby={`${uid}-tab-summary`} data-pkb-viewer-panel="summary">
              <p className="pkb-viewer-path" data-pkb-summary-path="">
                {t('viewer.summaryPath', { path: snapshot.summaryDisplayPath })}
              </p>
              <p className="pkb-hint">{t('viewer.summaryHint')}</p>
              <pre className="pkb-summary-pre" data-pkb-summary-content="" aria-label={t('viewer.summaryLabel')}>
                {snapshot.summary}
              </pre>
            </div>
          ) : (
            <div className="pkb-viewer-panel" role="tabpanel" id={`${uid}-panel-entries`}
              aria-labelledby={`${uid}-tab-entries`} data-pkb-viewer-panel="entries">
              <div className="pkb-viewer-toolbar">
                <div className="pkb-field">
                  <label className="pkb-label" htmlFor={`${uid}-entry-search`}>{t('viewer.searchLabel')}</label>
                  <input id={`${uid}-entry-search`} className="pkb-input" type="search" value={query}
                    placeholder={t('viewer.searchPlaceholder')} disabled={filtersDisabled} data-pkb-entry-search=""
                    onChange={(event: any) => setQuery(event.target.value)} />
                </div>
                <div className="pkb-field pkb-filter-narrow">
                  <label className="pkb-label" htmlFor={`${uid}-entry-status`}>{t('viewer.filterStatus')}</label>
                  <select id={`${uid}-entry-status`} className="pkb-input" value={statusFilter} disabled={filtersDisabled}
                    data-pkb-entry-filter-status="" onChange={(event: any) => setStatusFilter(event.target.value)}>
                    <option value="all">{t('viewer.filterAll')}</option>
                    <option value="active">{t('viewer.statusActive')}</option>
                    <option value="pending">{t('viewer.statusPending')}</option>
                  </select>
                </div>
                <div className="pkb-field pkb-filter-narrow">
                  <label className="pkb-label" htmlFor={`${uid}-entry-kind`}>{t('viewer.filterKind')}</label>
                  <select id={`${uid}-entry-kind`} className="pkb-input" value={kindFilter} disabled={filtersDisabled}
                    data-pkb-entry-filter-kind="" onChange={(event: any) => setKindFilter(event.target.value)}>
                    <option value="all">{t('viewer.filterAll')}</option>
                    {ENTRY_KINDS.map(kind => <option key={kind} value={kind}>{t(ENTRY_KIND_COPY[kind])}</option>)}
                  </select>
                </div>
              </div>
              <div className="pkb-entry-summary">
                <p data-pkb-entry-count="">{t('viewer.showing', { shown: filteredEntries.length, total: allEntries.length })}</p>
              </div>
              {allEntries.length === 0 ? (
                <p className="pkb-viewer-empty">{t('viewer.entriesEmpty')}</p>
              ) : filteredEntries.length === 0 ? (
                <p className="pkb-viewer-empty">{t('viewer.entriesNoMatch')}</p>
              ) : (
                <div className="pkb-entry-list" role="list" aria-label={t('viewer.entriesLabel')}>
                  {filteredEntries.map(entry => {
                    const editing = editingId === entry.id && editDraft !== null
                    const confirmingDelete = deleteConfirmId === entry.id
                    return (
                      <div className={`pkb-entry${editing ? ' is-editing' : ''}`} role="listitem" key={entry.id}
                        data-pkb-entry-id={entry.id} data-pkb-entry-status={entry.status} data-pkb-entry-kind={entry.kind}>
                        <div className="pkb-entry-head">
                          <div className="pkb-entry-title-wrap">
                            <span className="pkb-badge">{t(ENTRY_KIND_COPY[entry.kind])}</span>
                            <span className={`pkb-badge ${entry.status === 'pending' ? 'is-pending' : 'is-active'}`}>
                              {t(entry.status === 'pending' ? 'viewer.statusPending' : 'viewer.statusActive')}
                            </span>
                            {!editing ? <span className="pkb-entry-title">{entry.title || '—'}</span> : null}
                          </div>
                          {!editing ? (
                            <div className="pkb-entry-actions">
                              <button type="button" className="pkb-btn pkb-btn-small" data-pkb-action="edit-entry"
                                ref={(node: any) => { editButtonRefs.current[entry.id] = node }}
                                aria-label={t('viewer.editEntryLabel', { title: entry.title || '—' })}
                                disabled={busy !== null || editingId !== null} onClick={() => startEdit(entry)}>
                                {t('viewer.edit')}
                              </button>
                              <button type="button" className="pkb-btn pkb-btn-small pkb-danger" data-pkb-action="delete-entry"
                                ref={(node: any) => { deleteButtonRefs.current[entry.id] = node }}
                                aria-label={t('viewer.deleteEntryLabel', { title: entry.title || '—' })}
                                disabled={busy !== null || editingId !== null}
                                onClick={() => { deleteReturnFocusRef.current = null; setDeleteConfirmId(entry.id); setMessage(null) }}>
                                {t('viewer.delete')}
                              </button>
                            </div>
                          ) : null}
                        </div>
                        {editing && editDraft !== null ? (
                          <div className="pkb-entry-form" data-pkb-entry-editor={entry.id}>
                            <div className="pkb-grid">
                              <div className="pkb-field" data-pkb-entry-field="kind">
                                <label className="pkb-label" htmlFor={`${uid}-${entry.id}-kind`}>{t('viewer.kindField')}</label>
                                <select id={`${uid}-${entry.id}-kind`} className="pkb-input" value={editDraft.kind}
                                  disabled={busy !== null} data-pkb-entry-input="kind"
                                  onChange={(event: any) => updateEdit('kind', event.target.value)}>
                                  {ENTRY_KINDS.map(kind => <option key={kind} value={kind}>{t(ENTRY_KIND_COPY[kind])}</option>)}
                                </select>
                              </div>
                              <div className="pkb-field" data-pkb-entry-field="status">
                                <label className="pkb-label" htmlFor={`${uid}-${entry.id}-status`}>{t('viewer.statusField')}</label>
                                <select id={`${uid}-${entry.id}-status`} className="pkb-input" value={editDraft.status}
                                  disabled={busy !== null} data-pkb-entry-input="status"
                                  onChange={(event: any) => updateEdit('status', event.target.value)}>
                                  <option value="active">{t('viewer.statusActive')}</option>
                                  <option value="pending">{t('viewer.statusPending')}</option>
                                </select>
                              </div>
                              <div className="pkb-field" data-pkb-entry-field="confidence">
                                <label className="pkb-label" htmlFor={`${uid}-${entry.id}-confidence`}>{t('viewer.confidenceField')}</label>
                                <input id={`${uid}-${entry.id}-confidence`} className="pkb-input" type="number" min={0} max={1} step={0.01}
                                  inputMode="decimal" value={editDraft.confidence} disabled={busy !== null}
                                  aria-invalid={editErrors.confidence ? true : undefined}
                                  aria-describedby={editErrors.confidence ? `${uid}-${entry.id}-confidence-error` : undefined}
                                  data-pkb-entry-input="confidence"
                                  onChange={(event: any) => updateEdit('confidence', event.target.value)} />
                                {editErrors.confidence ? (
                                  <p id={`${uid}-${entry.id}-confidence-error`} className="pkb-field-error" role="alert">{editErrors.confidence}</p>
                                ) : null}
                              </div>
                              <div className="pkb-field pkb-wide" data-pkb-entry-field="title">
                                <label className="pkb-label" htmlFor={`${uid}-${entry.id}-title`}>{t('viewer.titleField')}</label>
                                <input ref={titleInputRef} id={`${uid}-${entry.id}-title`} className="pkb-input" type="text" value={editDraft.title}
                                  disabled={busy !== null} spellCheck={false}
                                  aria-invalid={editErrors.title ? true : undefined}
                                  aria-describedby={editErrors.title ? `${uid}-${entry.id}-title-error` : undefined}
                                  data-pkb-entry-input="title"
                                  onChange={(event: any) => updateEdit('title', event.target.value)} />
                                <p className="pkb-hint">{t('viewer.titleHint')}</p>
                                {editErrors.title ? (
                                  <p id={`${uid}-${entry.id}-title-error`} className="pkb-field-error" role="alert">{editErrors.title}</p>
                                ) : null}
                              </div>
                              <div className="pkb-field pkb-wide" data-pkb-entry-field="content">
                                <label className="pkb-label" htmlFor={`${uid}-${entry.id}-content`}>{t('viewer.contentField')}</label>
                                <textarea id={`${uid}-${entry.id}-content`} className="pkb-input" rows={6} value={editDraft.content}
                                  disabled={busy !== null} spellCheck={false}
                                  aria-invalid={editErrors.content ? true : undefined}
                                  aria-describedby={editErrors.content ? `${uid}-${entry.id}-content-error` : undefined}
                                  data-pkb-entry-input="content"
                                  onChange={(event: any) => updateEdit('content', event.target.value)} />
                                {editErrors.content ? (
                                  <p id={`${uid}-${entry.id}-content-error`} className="pkb-field-error" role="alert">{editErrors.content}</p>
                                ) : null}
                              </div>
                              <div className="pkb-field pkb-wide" data-pkb-entry-field="tags">
                                <label className="pkb-label" htmlFor={`${uid}-${entry.id}-tags`}>{t('viewer.tagsField')}</label>
                                <input id={`${uid}-${entry.id}-tags`} className="pkb-input" type="text" value={editDraft.tags}
                                  disabled={busy !== null} spellCheck={false}
                                  aria-invalid={editErrors.tags ? true : undefined}
                                  aria-describedby={editErrors.tags ? `${uid}-${entry.id}-tags-error` : undefined}
                                  data-pkb-entry-input="tags"
                                  onChange={(event: any) => updateEdit('tags', event.target.value)} />
                                {editErrors.tags ? (
                                  <p id={`${uid}-${entry.id}-tags-error`} className="pkb-field-error" role="alert">{editErrors.tags}</p>
                                ) : null}
                              </div>
                            </div>
                            <div className="pkb-entry-footer">
                              <button type="button" className="pkb-btn pkb-primary pkb-btn-small" data-pkb-action="save-entry"
                                disabled={busy !== null || hasEditErrors} onClick={() => { void saveEdit(entry.id) }}>
                                {busy === 'saving' ? t('viewer.saving') : t('viewer.save')}
                              </button>
                              <button type="button" className="pkb-btn pkb-btn-small" data-pkb-action="cancel-edit-entry"
                                disabled={busy !== null} onClick={cancelEdit}>
                                {t('viewer.cancel')}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <p className="pkb-entry-content">{entry.content}</p>
                            {entry.tags.length > 0 ? (
                              <div className="pkb-entry-tags">
                                {entry.tags.map(tag => <span className="pkb-tag" key={tag}>{tag}</span>)}
                              </div>
                            ) : null}
                            <p className="pkb-entry-meta" title={entry.id}>
                              {t('viewer.entryMeta', {
                                confidence: entry.confidence.toFixed(2),
                                evidence: entry.evidenceCount,
                                recalled: entry.recalledCount,
                                id: entry.id.slice(0, 8),
                              })}
                              {' · '}
                              {t('viewer.updatedAt', { time: formatLocalTime(entry.updatedAt) })}
                            </p>
                            {confirmingDelete ? (
                              <div className="pkb-entry-confirm" role="alertdialog" aria-modal="false" aria-label={t('viewer.deleteConfirm')}>
                                <p>{t('viewer.deleteWarning', { title: entry.title || '—' })}</p>
                                <div className="pkb-entry-footer">
                                  <button type="button" className="pkb-btn pkb-btn-small pkb-danger" data-pkb-action="confirm-delete-entry"
                                    ref={confirmDeleteRef}
                                    disabled={busy !== null} onClick={() => { void deleteEntry(entry.id) }}>
                                    {busy === 'deleting' ? t('viewer.deleting') : t('viewer.deleteConfirm')}
                                  </button>
                                  <button type="button" className="pkb-btn pkb-btn-small" data-pkb-action="cancel-delete-entry"
                                    disabled={busy !== null}
                                    onClick={() => { deleteReturnFocusRef.current = entry.id; setDeleteConfirmId(null) }}>
                                    {t('viewer.cancel')}
                                  </button>
                                </div>
                              </div>
                            ) : null}
                          </>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </>
      ) : null}
    </div>
  )
}

function BookIcon(props: any) {
  const size = typeof props?.size === 'number' ? props.size : 16
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ display: 'block', flex: 'none' }}>
      <path d="M4.5 5.2c2.7-.8 5.4-.4 7.5 1.1 2.1-1.5 4.8-1.9 7.5-1.1v12.6c-2.7-.8-5.4-.4-7.5 1.1-2.1-1.5-4.8-1.9-7.5-1.1V5.2Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M12 6.3v12.6M7.4 8.7c1.1-.1 2.2.1 3.2.5M7.4 11.5c1.1-.1 2.2.1 3.2.5M13.4 9.2c1-.4 2.1-.6 3.2-.5M13.4 12c1-.4 2.1-.6 3.2-.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" opacity="0.72" />
    </svg>
  )
}

/**
 * Settings section listing every workspace with its vault override selector.
 * Saves immediately on change; the Host invalidates cached routes and recall
 * snapshots so the selected vault takes effect from the next turn.
 */
export function WorkspaceKbSection(props: any) {
  const t = props.t as (key: string, params?: Record<string, unknown>) => string
  const callRef = React.useRef<any>(props.call)
  callRef.current = props.call
  const tRef = React.useRef(t)
  tRef.current = t
  const mountedRef = React.useRef(true)
  const abortRef = React.useRef<AbortController | null>(null)
  const useWorkspaces = typeof props.useWorkspaces === 'function'
    ? props.useWorkspaces
    : (selector: any) => selector({ items: [] })
  const workspaces = useWorkspaces((snapshot: any) => snapshot?.items ?? [])
  const [phase, setPhase] = React.useState<'loading' | 'ready' | 'error'>('loading')
  const [loadError, setLoadError] = React.useState('')
  const [vaults, setVaults] = React.useState<any[]>([])
  const [assignments, setAssignments] = React.useState<Record<string, string>>({})
  const [savingId, setSavingId] = React.useState<string | null>(null)
  const [rowMessages, setRowMessages] = React.useState<Record<string, { kind: 'info' | 'success' | 'error'; text: string }>>({})

  const load = React.useCallback(async () => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, 15000)
    setPhase('loading')
    setLoadError('')
    setRowMessages({})
    try {
      const call = callRef.current
      if (typeof call !== 'function') throw new Error(tRef.current('state.unavailable'))
      const result = await call('workspace-read', null, controller.signal)
      if (!mountedRef.current || controller !== abortRef.current) return
      if (timedOut || controller.signal.aborted) {
        setLoadError(tRef.current('state.loadTimeout'))
        setPhase('error')
        return
      }
      if (!result || result.ok !== true) {
        setLoadError(cleanErrorMessage(result?.error?.message) || tRef.current('error.unknown'))
        setPhase('error')
        return
      }
      setVaults(Array.isArray(result.value?.vaults) ? result.value.vaults : [])
      setAssignments(result.value?.assignments !== null && typeof result.value?.assignments === 'object' && !Array.isArray(result.value.assignments)
        ? { ...result.value.assignments }
        : {})
      setPhase('ready')
    } catch (error) {
      if (!mountedRef.current || controller !== abortRef.current) return
      setLoadError(timedOut
        ? tRef.current('state.loadTimeout')
        : cleanErrorMessage(error instanceof Error ? error.message : String(error)))
      setPhase('error')
    } finally {
      clearTimeout(timer)
    }
  }, [])

  React.useEffect(() => {
    mountedRef.current = true
    void load()
    return () => {
      mountedRef.current = false
      abortRef.current?.abort()
    }
  }, [load])

  const change = async (workspace: any, rawValue: string) => {
    if (savingId !== null) return
    const tt = tRef.current
    const workspaceId = String(workspace?.workspaceId ?? '')
    if (workspaceId === '') return
    const vaultId = rawValue === '' ? null : rawValue
    const workspaceName = String(workspace?.title || workspace?.path || workspaceId)
    setSavingId(workspaceId)
    setRowMessages(previous => ({ ...previous, [workspaceId]: { kind: 'info', text: tt('workspace.saving') } }))
    const controller = new AbortController()
    abortRef.current = controller
    try {
      const call = callRef.current
      if (typeof call !== 'function') throw new Error(tt('state.unavailable'))
      const result = await call('workspace-save', { workspaceId, vaultId }, controller.signal)
      if (!mountedRef.current) return
      if (!result || result.ok !== true) {
        setRowMessages(previous => ({
          ...previous,
          [workspaceId]: { kind: 'error', text: tt('workspace.saveFailed', { message: cleanErrorMessage(result?.error?.message) || tt('error.unknown') }) },
        }))
        return
      }
      if (Array.isArray(result.value?.vaults)) setVaults(result.value.vaults)
      if (result.value?.assignments !== null && typeof result.value?.assignments === 'object' && !Array.isArray(result.value.assignments)) {
        setAssignments({ ...result.value.assignments })
      }
      setRowMessages(previous => ({
        ...previous,
        [workspaceId]: {
          kind: 'success',
          text: vaultId === null
            ? tt('workspace.savedNone', { workspace: workspaceName })
            : tt('workspace.saved', { workspace: workspaceName, vault: vaultId }),
        },
      }))
    } catch (error) {
      if (!mountedRef.current) return
      setRowMessages(previous => ({
        ...previous,
        [workspaceId]: { kind: 'error', text: tt('workspace.saveFailed', { message: cleanErrorMessage(error instanceof Error ? error.message : String(error)) }) },
      }))
    } finally {
      if (mountedRef.current) setSavingId(null)
    }
  }

  const rows = Array.isArray(workspaces) ? workspaces : []
  const validVaultIds = new Set(vaults.map((vault: any) => vault?.id).filter((id: unknown) => typeof id === 'string'))
  const currentFor = (workspaceId: string): string => {
    const assigned = assignments[workspaceId]
    return typeof assigned === 'string' && validVaultIds.has(assigned) ? assigned : ''
  }
  const busy = savingId !== null

  return (
    <div className="pkb-root" data-plugin-root="dsh-personal-kb-workspaces">
      <style>{CSS}</style>
      <div className="pkb-head">
        <div className="pkb-head-copy">
          <h3 className="pkb-title">{t('workspace.title')}</h3>
          <p className="pkb-sub">{t('workspace.subtitle')}</p>
        </div>
        <div className="pkb-actions">
          <button type="button" className="pkb-btn" data-pkb-action="refresh-workspaces" disabled={phase === 'loading' || busy} onClick={() => { void load() }}>
            {t('workspace.refresh')}
          </button>
        </div>
      </div>

      {phase === 'loading' ? <p className="pkb-loading" role="status">{t('workspace.loading')}</p> : null}

      {phase === 'error' ? (
        <div className="pkb-banner is-error" role="alert" data-pkb-error="workspace-load">
          <p>{t('workspace.loadFailed', { message: loadError })}</p>
          <div>
            <button type="button" className="pkb-btn" data-pkb-action="retry-workspaces" onClick={() => { void load() }}>{t('workspace.retry')}</button>
          </div>
        </div>
      ) : null}

      {phase === 'ready' ? (
        <>
          {vaults.length === 0 ? (
            <div className="pkb-banner is-notice" role="status" data-pkb-notice="no-vaults"><p>{t('workspace.noVaults')}</p></div>
          ) : null}
          <p className="pkb-hint">{t('workspace.noneNote')}</p>
          {rows.length === 0 ? (
            <div className="pkb-card"><p className="pkb-empty">{t('workspace.noWorkspaces')}</p></div>
          ) : (
            <div className="pkb-workspace-list" role="list">
              {rows.map((workspace: any) => {
                const workspaceId = String(workspace?.workspaceId ?? '')
                const workspaceName = String(workspace?.title || workspace?.path || workspaceId)
                const current = currentFor(workspaceId)
                const rowMessage = rowMessages[workspaceId]
                const sessionCount = Array.isArray(workspace?.sessionIds) ? workspace.sessionIds.length : null
                return (
                  <div className="pkb-workspace-row" role="listitem" key={workspaceId} data-pkb-workspace-row={workspaceId}>
                    <div className="pkb-workspace-info">
                      <span className="pkb-workspace-name">{workspaceName}</span>
                      {typeof workspace?.path === 'string' && workspace.path !== '' ? <span className="pkb-workspace-path">{workspace.path}</span> : null}
                      {sessionCount !== null ? <span className="pkb-workspace-meta">{t('workspace.sessions', { count: sessionCount })}</span> : null}
                    </div>
                    <div className="pkb-workspace-control">
                      <label className="pkb-label" htmlFor={`pkb-ws-${workspaceId}`}>{t('workspace.fieldLabel')}</label>
                      <select
                        id={`pkb-ws-${workspaceId}`}
                        className="pkb-input"
                        data-pkb-workspace-select={workspaceId}
                        value={current}
                        disabled={busy || vaults.length === 0}
                        aria-label={t('workspace.selectLabel', { workspace: workspaceName })}
                        onChange={(event: any) => { void change(workspace, event.target.value) }}
                      >
                        <option value="">{t('workspace.none')}</option>
                        {vaults.map((vault: any) => (
                          <option key={vault.id} value={vault.id}>{vault.id}{vault.default === true ? ` (${t('vault.default')})` : ''}</option>
                        ))}
                      </select>
                      {rowMessage ? (
                        <span className={`pkb-row-status is-${rowMessage.kind}`} role={rowMessage.kind === 'error' ? 'alert' : 'status'} aria-live={rowMessage.kind === 'error' ? undefined : 'polite'}>
                          {rowMessage.text}
                        </span>
                      ) : null}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </>
      ) : null}
    </div>
  )
}

function registerWorkspaceVaultMenu(ctx: any, call: any, contextMenus: any): (() => void) | undefined {
  if (!contextMenus || typeof contextMenus.register !== 'function') return undefined
  const tt = ctx.locale?.bind ? ctx.locale.bind(NS) : (key: string) => key
  return contextMenus.register({
    id: 'personal-kb.workspace-vault',
    target: 'workspace',
    order: 150,
    resolve: async (target: any, signal?: AbortSignal) => {
      try {
        const result = await call('workspace-read', null, signal)
        if (!result || result.ok !== true) {
          return [{ id: 'unavailable', label: tt('workspace.menuReadFailed'), icon: { key: 'personal-kb' }, disabled: true }]
        }
        const vaults: any[] = Array.isArray(result.value?.vaults) ? result.value.vaults : []
        const assignments = result.value?.assignments !== null && typeof result.value?.assignments === 'object' && !Array.isArray(result.value.assignments)
          ? result.value.assignments
          : {}
        const workspaceId = String(target?.workspaceId ?? '')
        const validIds = new Set(vaults.map((vault: any) => vault?.id).filter((id: unknown) => typeof id === 'string'))
        const current = typeof assignments[workspaceId] === 'string' && validIds.has(assignments[workspaceId]) ? assignments[workspaceId] : null
        const failureLabel = tt('workspace.saveFailedShort')
        const workspaceName = String(target?.displayTitle || target?.workspaceId || '')
        const runFor = (vaultId: string | null) => async () => {
          const saved = await call('workspace-save', { workspaceId, vaultId }, undefined)
          if (!saved || saved.ok !== true) throw new Error(saved?.error?.message || tt('error.unknown'))
          contextMenus.notify(
            vaultId === null
              ? tt('workspace.savedNone', { workspace: workspaceName })
              : tt('workspace.saved', { workspace: workspaceName, vault: vaultId }),
            true,
          )
        }
        const children: any[] = [
          { id: 'none', label: `${current === null ? '✓ ' : ''}${tt('workspace.menuNone')}`, run: runFor(null), failureLabel },
          ...vaults.map((vault: any) => ({
            id: `vault:${vault.id}`,
            label: `${current === vault.id ? '✓ ' : ''}${vault.id}${vault.default === true ? ` (${tt('vault.default')})` : ''}`,
            run: runFor(vault.id),
            failureLabel,
          })),
        ]
        return [{
          id: 'vault-menu',
          label: tt('workspace.menuLabel', { current: current ?? tt('workspace.noneShort') }),
          icon: { key: 'personal-kb' },
          children,
        }]
      } catch (error) {
        if (signal?.aborted) throw error
        return [{ id: 'unavailable', label: tt('workspace.menuReadFailed'), icon: { key: 'personal-kb' }, disabled: true }]
      }
    },
  })
}

function createCall(ctx: any): (endpoint: string, payload: any, signal?: AbortSignal) => Promise<any> {
  const connection = ctx.connection ?? (typeof ctx.get === 'function' ? ctx.get('connection') : undefined)
  const t = ctx.locale?.bind ? ctx.locale.bind(NS) : (key: string) => key
  return async (endpoint: string, payload: any, signal?: AbortSignal) => {
    if (!connection || typeof connection.rpc?.call !== 'function') {
      return { ok: false, error: { code: 'personal-kb/transport-unavailable', message: t('state.unavailable'), details: {} } }
    }
    return connection.rpc.call(CHANNEL, endpoint, payload ?? null, signal)
  }
}

export const inject = ['slots', 'locale', 'connection', 'contextMenus']

export function apply(ctx: any): void {
  ctx.effect(() => ctx.locale.register(NS, { en: EN, zh: ZH }), 'personal-kb: settings labels')
  const call = createCall(ctx)
  const tt = ctx.locale?.bind ? ctx.locale.bind(NS) : (key: string) => key
  ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
    name: 'plugins.bundle.config',
    key: PACKAGE_NAME,
    locale: NS,
    inject: () => ({ call }),
  }, ConfigPanel))
  ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
    name: 'contextMenu.icon',
    key: 'personal-kb',
  }, BookIcon))
  ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
    name: 'settings.section.icon',
    id: 'personal-kb-workspaces',
    order: 45,
    label: () => tt('workspace.nav'),
  }, BookIcon))
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'personal-kb-workspaces',
    order: 45,
    label: () => tt('workspace.nav'),
    locale: NS,
    inject: () => ({ call }),
  }, WorkspaceKbSection))
  const contextMenus = ctx.contextMenus ?? (typeof ctx.get === 'function' ? ctx.get('contextMenus') : undefined)
  if (contextMenus !== undefined) {
    ctx.effect(() => registerWorkspaceVaultMenu(ctx, call, contextMenus) ?? (() => {}), 'personal-kb: workspace vault menu')
  }
}
