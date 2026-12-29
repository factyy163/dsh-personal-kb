import type { KbLogger } from './kb-distill.js'

/** Provider group and model names shown in the settings model selector. */
export interface ModelCatalogModelView {
  id: string
  name: string
  description?: string
  reasoning?: {
    efforts: Array<{ id: string; name: string; description?: string }>
    defaultEffort?: string
  }
}

export interface ModelCatalogGroupView {
  id: string
  name: string
  models: ModelCatalogModelView[]
}

export interface ModelCatalogFailureView {
  id: string
  name: string
  message: string
}

/**
 * Browser-safe view of the same model catalog the conversation model picker
 * uses. Provider order is normalized by the Client; the Host reports the
 * configured catalog order plus the DSH default selection.
 */
export interface ModelCatalogView {
  groups: ModelCatalogGroupView[]
  failures: ModelCatalogFailureView[]
  default: { provider: string; model: string } | null
}

export interface ModelCatalogContextLike {
  get?: (name: string) => unknown
}

interface ModelControllerLike {
  catalog?: () => Promise<unknown>
}

interface LlmLike {
  listProviders?: () => unknown
  listModels?: (provider: string) => Promise<unknown>
  resolveModelInfo?: (provider: string, model: string) => Promise<unknown>
}

interface DefaultModelServiceLike {
  currentSelection?: () => unknown
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function normalizeReasoning(raw: unknown): ModelCatalogModelView['reasoning'] {
  if (!isRecord(raw) || !Array.isArray(raw.efforts)) return undefined
  const efforts: Array<{ id: string; name: string; description?: string }> = []
  for (const effort of raw.efforts) {
    if (!isRecord(effort)) continue
    const id = nonEmptyString(effort.id)
    if (id === undefined) continue
    const name = nonEmptyString(effort.name) ?? id
    const description = nonEmptyString(effort.description)
    efforts.push({ id, name, ...(description === undefined ? {} : { description }) })
  }
  if (efforts.length === 0) return undefined
  const defaultEffort = nonEmptyString(raw.defaultEffort)
  return { efforts, ...(defaultEffort === undefined ? {} : { defaultEffort }) }
}

function normalizeModels(raw: unknown): ModelCatalogModelView[] {
  if (!Array.isArray(raw)) return []
  const models: ModelCatalogModelView[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    if (!isRecord(entry)) continue
    const id = nonEmptyString(entry.id)
    if (id === undefined || seen.has(id)) continue
    seen.add(id)
    const name = nonEmptyString(entry.name) ?? id
    const description = nonEmptyString(entry.description)
    const reasoning = normalizeReasoning(entry.reasoning)
    models.push({
      id,
      name,
      ...(description === undefined ? {} : { description }),
      ...(reasoning === undefined ? {} : { reasoning }),
    })
  }
  return models
}

/** Normalize the Host `ModelCatalog` (or any compatible shape) for the Client page. */
export function normalizeModelCatalog(raw: unknown): ModelCatalogView | undefined {
  if (!isRecord(raw) || !Array.isArray(raw.groups)) return undefined
  const groups: ModelCatalogGroupView[] = []
  const seenGroups = new Set<string>()
  for (const group of raw.groups) {
    if (!isRecord(group)) continue
    const id = nonEmptyString(group.id)
    if (id === undefined || seenGroups.has(id)) continue
    seenGroups.add(id)
    const models = normalizeModels(group.models)
    if (models.length === 0) continue
    groups.push({
      id,
      name: nonEmptyString(group.name) ?? id,
      models,
    })
  }
  const failures: ModelCatalogFailureView[] = []
  if (Array.isArray(raw.failures)) {
    for (const failure of raw.failures) {
      if (!isRecord(failure)) continue
      const id = nonEmptyString(failure.id)
      if (id === undefined) continue
      failures.push({
        id,
        name: nonEmptyString(failure.name) ?? id,
        message: typeof failure.message === 'string' ? failure.message : '',
      })
    }
  }
  let defaultRoute: ModelCatalogView['default'] = null
  if (isRecord(raw.default)) {
    const provider = nonEmptyString(raw.default.provider)
    const model = nonEmptyString(raw.default.model)
    if (provider !== undefined && model !== undefined) defaultRoute = { provider, model }
  }
  return { groups, failures, default: defaultRoute }
}

function defaultSelectionOf(ctx: ModelCatalogContextLike): ModelCatalogView['default'] {
  try {
    const service = ctx.get?.('agentDefaultModel') as DefaultModelServiceLike | undefined
    const selection = service?.currentSelection?.()
    if (isRecord(selection)) {
      const provider = nonEmptyString(selection.provider)
      const model = nonEmptyString(selection.model)
      if (provider !== undefined && model !== undefined) return { provider, model }
    }
  } catch {
    // Optional service; the catalog remains useful without a default selection.
  }
  return null
}

/**
 * Fallback for compositions without `modelController`: mirror its projection by
 * listing every registered provider and resolving each model's display metadata.
 */
async function buildCatalogFromLlm(ctx: ModelCatalogContextLike, logger?: KbLogger): Promise<ModelCatalogView | undefined> {
  const llm = ctx.get?.('llm') as LlmLike | undefined
  if (llm === undefined || typeof llm.listProviders !== 'function' || typeof llm.listModels !== 'function') return undefined
  let rawProviders: unknown
  try {
    rawProviders = llm.listProviders()
  } catch (error) {
    logger?.warn?.(`personal-kb: could not list model providers: ${error instanceof Error ? error.message : String(error)}`)
    return { groups: [], failures: [], default: defaultSelectionOf(ctx) }
  }
  if (!Array.isArray(rawProviders)) return { groups: [], failures: [], default: defaultSelectionOf(ctx) }
  const groups: ModelCatalogGroupView[] = []
  const failures: ModelCatalogFailureView[] = []
  for (const provider of rawProviders) {
    if (!isRecord(provider)) continue
    const id = nonEmptyString(provider.id)
    if (id === undefined) continue
    const name = nonEmptyString(provider.name) ?? id
    try {
      const rawModels = await llm.listModels(id)
      if (!Array.isArray(rawModels)) {
        failures.push({ id, name, message: 'provider returned an invalid model list' })
        continue
      }
      const models: ModelCatalogModelView[] = []
      for (const entry of rawModels) {
        if (!isRecord(entry)) continue
        const modelId = nonEmptyString(entry.id)
        if (modelId === undefined) continue
        let reasoning: ModelCatalogModelView['reasoning']
        if (typeof llm.resolveModelInfo === 'function') {
          try {
            const info = await llm.resolveModelInfo(id, modelId)
            if (isRecord(info)) reasoning = normalizeReasoning(info.reasoning)
          } catch {
            // Reasoning metadata is optional; the model remains selectable.
          }
        }
        const description = nonEmptyString(entry.description)
        models.push({
          id: modelId,
          name: nonEmptyString(entry.name) ?? modelId,
          ...(description === undefined ? {} : { description }),
          ...(reasoning === undefined ? {} : { reasoning }),
        })
      }
      if (models.length > 0) groups.push({ id, name, models })
    } catch (error) {
      failures.push({ id, name, message: error instanceof Error ? error.message : String(error) })
    }
  }
  return normalizeModelCatalog({ groups, failures, default: defaultSelectionOf(ctx) })
    ?? { groups: [], failures: [], default: null }
}

/**
 * Read the live model catalog for the settings page. The conversation model
 * picker reads this same Host projection (`modelController.catalog()`); when
 * that service is absent, build the equivalent view from the optional `llm`
 * service. Returns `undefined` when neither service is mounted.
 */
export async function loadModelCatalog(ctx: ModelCatalogContextLike, logger?: KbLogger): Promise<ModelCatalogView | undefined> {
  const controller = ctx.get?.('modelController') as ModelControllerLike | undefined
  if (controller !== undefined && typeof controller.catalog === 'function') {
    try {
      const normalized = normalizeModelCatalog(await controller.catalog())
      if (normalized !== undefined) return normalized
      logger?.warn?.('personal-kb: modelController.catalog() returned an unexpected shape; falling back to llm')
    } catch (error) {
      logger?.warn?.(`personal-kb: modelController.catalog() failed; falling back to llm: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return buildCatalogFromLlm(ctx, logger)
}
