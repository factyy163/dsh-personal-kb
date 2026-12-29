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
  ['vault.hint', 'Each vault has its own SQLite database. Workspace paths route by longest prefix; an empty match list with Default enabled is the fallback. Removing a vault only removes this configuration — its kb.sqlite and existing knowledge stay on disk.', '每个知识库拥有独立的 SQLite 数据库。工作区按最长路径前缀匹配；匹配列表留空并开启“默认库”的可作为兜底。移除知识库只会删除配置项，磁盘上的 kb.sqlite 与已有知识会保留。'],
  ['vault.empty', 'No vaults are configured. Recall and archive distillation stay idle until you add one.', '尚未配置知识库。添加一个后才会启用自动召回与归档沉淀。'],
  ['vault.unnamed', 'Vault {index}', '知识库 #{index}'],
  ['vault.id', 'Vault name', '知识库名称'],
  ['vault.id.hint', 'Shown as the knowledge-base name. Starts with a Chinese character, letter or digit; may contain Chinese characters, letters, digits, “.”, “_” or “-”, max 64 characters. Renaming an existing vault keeps its knowledge as long as the data directory stays the same.', '显示为知识库名称。需以中文、字母或数字开头，可含中文、字母、数字、.、_、-，最多 64 个字符。重命名已有知识库时只要数据目录不变，已有知识会自动归到新名称下。'],
  ['vault.path', 'Data directory', '数据目录'],
  ['vault.path.hint', 'Holds kb.sqlite; supports ~ for your home directory.', '存放 kb.sqlite；支持用 ~ 表示用户主目录。'],
  ['vault.match', 'Workspace prefixes', '匹配的工作区前缀'],
  ['vault.match.hint', 'One prefix per line, supports ~. The longest match wins.', '每行一个路径前缀，支持 ~；最长匹配优先。'],
  ['vault.default', 'Default vault', '默认库'],
  ['vault.default.hint', 'Fallback when a workspace has a cwd but no prefix matches; sessions without a usable cwd never fall back. At most one vault can be default.', '有工作区路径但无前缀匹配时使用；没有可用 cwd 的会话不会回退到默认库。最多只能有一个默认库。'],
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
  ['workspace.subtitle', 'Choose which vault each workspace lands in. The selection applies to every session in that workspace, including existing and archived sessions, and takes effect from the next turn, tool call, or archive without reloading the plugin.', '为每个工作区选择落到的知识库。选择对该工作区的全部会话生效（含已有会话与归档会话），从下一轮对话、下一次工具调用或归档起生效，无需重载插件。'],
  ['workspace.autoNote', 'Without a workspace selection, the path-prefix rules and default vault from plugin settings apply. New workspaces start on Automatic.', '未选择时，使用插件设置中的路径前缀规则与默认库。新工作区默认使用“自动”。'],
  ['workspace.auto', 'Automatic (path prefixes + default vault)', '自动（按路径前缀 + 默认库）'],
  ['workspace.autoShort', 'Automatic', '自动'],
  ['workspace.fieldLabel', 'Knowledge base', '知识库'],
  ['workspace.selectLabel', 'Knowledge base for {workspace}', '{workspace} 使用的知识库'],
  ['workspace.sessions', '{count} sessions', '{count} 个会话'],
  ['workspace.loading', 'Loading workspace routing…', '正在读取工作区知识库设置…'],
  ['workspace.loadFailed', 'Could not read workspace routing: {message}', '无法读取工作区知识库设置：{message}'],
  ['workspace.saveFailed', 'Could not save: {message}', '保存失败：{message}'],
  ['workspace.saveFailedShort', 'Could not save workspace knowledge base', '无法保存工作区知识库设置'],
  ['workspace.saved', 'Saved: {workspace} → {vault}', '已保存：{workspace} → {vault}'],
  ['workspace.savedAuto', 'Saved: {workspace} uses automatic routing', '已保存：{workspace} 使用自动路由'],
  ['workspace.saving', 'Saving…', '保存中…'],
  ['workspace.refresh', 'Refresh', '刷新'],
  ['workspace.retry', 'Retry', '重试'],
  ['workspace.noWorkspaces', 'No workspaces yet. Create a workspace in the sidebar first.', '还没有工作区。请先在侧边栏创建工作区。'],
  ['workspace.noVaults', 'No vaults are configured. Add a vault in Plugins → Personal knowledge base first.', '尚未配置知识库。请先在 Plugins → 个人知识库 中添加知识库。'],
  ['workspace.menu', 'Knowledge base', '知识库'],
  ['workspace.menuLabel', 'Knowledge base ({current})', '知识库（当前：{current}）'],
  ['workspace.menuAuto', 'Automatic (path prefixes + default)', '自动（按路径前缀 + 默认库）'],
  ['workspace.menuReadFailed', 'Knowledge bases are unavailable', '知识库暂时不可用'],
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
@media (max-width: 560px) {
  .pkb-card { padding: 12px; }
  .pkb-actions { width: 100%; justify-content: flex-start; }
  .pkb-status { max-width: 100%; flex-basis: 100%; }
  .pkb-workspace-row { grid-template-columns: 1fr; align-items: stretch; }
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
    }
  }, [reload, loadModels])

  const problems = draft !== null ? validateDraft(draft, t) : []
  const dirty = draft !== null && baseline !== null && JSON.stringify(draft) !== JSON.stringify(baseline)
  const disabled = saving || !savable || phase !== 'ready'
  const canSave = phase === 'ready' && draft !== null && savable && !saving && dirty && problems.length === 0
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
    if (!dirty || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined
    const warn = (event: any) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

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

  const discard = () => {
    if (baseline === null || saving) return
    autoSelectPendingRef.current = false
    setDraft(clone(baseline))
    setConfirmReload(false)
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
        <button type="button" className="pkb-btn" data-pkb-action="reload" title={t('action.reloadHint')} disabled={saving || phase !== 'ready'}
          onClick={() => { if (dirty) setConfirmReload(true); else void reload() }}>
          {t('action.reload')}
        </button>
      ) : null}
      <button type="button" className="pkb-btn" data-pkb-action="discard" disabled={!dirty || saving || phase !== 'ready'} onClick={discard}>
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
        <button type="button" className="pkb-btn" data-pkb-action="discard-footer" disabled={!dirty || saving || phase !== 'ready'} onClick={discard}>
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
            {draft.vaults.map((vault, index) => (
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
              </div>
            ))}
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
            ? tt('workspace.savedAuto', { workspace: workspaceName })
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
          <p className="pkb-hint">{t('workspace.autoNote')}</p>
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
                        <option value="">{t('workspace.auto')}</option>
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
              ? tt('workspace.savedAuto', { workspace: workspaceName })
              : tt('workspace.saved', { workspace: workspaceName, vault: vaultId }),
            true,
          )
        }
        const children: any[] = [
          { id: 'auto', label: `${current === null ? '✓ ' : ''}${tt('workspace.menuAuto')}`, run: runFor(null), failureLabel },
          ...vaults.map((vault: any) => ({
            id: `vault:${vault.id}`,
            label: `${current === vault.id ? '✓ ' : ''}${vault.id}${vault.default === true ? ` (${tt('vault.default')})` : ''}`,
            run: runFor(vault.id),
            failureLabel,
          })),
        ]
        return [{
          id: 'vault-menu',
          label: tt('workspace.menuLabel', { current: current ?? tt('workspace.autoShort') }),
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
