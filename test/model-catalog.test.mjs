import test from 'node:test'
import assert from 'node:assert/strict'
import { loadModelCatalog, normalizeModelCatalog } from '../dist/kb-model-catalog.js'

test('normalizeModelCatalog filters malformed groups/models and keeps reasoning and default selection', () => {
  const normalized = normalizeModelCatalog({
    groups: [
      {
        id: 'p1',
        name: 'Provider 1',
        models: [
          {
            id: 'm1',
            name: 'Model 1',
            description: 'desc 1',
            reasoning: {
              efforts: [{ id: 'high', name: 'High' }, { id: 'low' }, null],
              defaultEffort: 'high',
            },
          },
          { id: 'm1', name: 'duplicate id' },
          { id: 'm2', extra: true },
          { name: 'missing id' },
        ],
      },
      { id: 'p1', name: 'Duplicate group', models: [{ id: 'm3', name: 'M3' }] },
      { id: 'empty', name: 'Empty', models: [] },
      { id: '', name: 'Missing id', models: [{ id: 'm4', name: 'M4' }] },
    ],
    failures: [
      { id: 'bad-provider', name: 'Bad Provider', message: 'catalog failed' },
      { id: '', name: 'Missing id' },
      null,
    ],
    default: { provider: 'p1', model: 'm1', reasoningEffort: 'high' },
  })

  assert.deepEqual(normalized, {
    groups: [
      {
        id: 'p1',
        name: 'Provider 1',
        models: [
          {
            id: 'm1',
            name: 'Model 1',
            description: 'desc 1',
            reasoning: {
              efforts: [{ id: 'high', name: 'High' }, { id: 'low', name: 'low' }],
              defaultEffort: 'high',
            },
          },
          { id: 'm2', name: 'm2' },
        ],
      },
    ],
    failures: [{ id: 'bad-provider', name: 'Bad Provider', message: 'catalog failed' }],
    default: { provider: 'p1', model: 'm1' },
  })
  assert.equal(normalizeModelCatalog({ groups: 'nope' }), undefined)
  assert.equal(normalizeModelCatalog(null), undefined)
  assert.deepEqual(normalizeModelCatalog({ groups: [], default: { provider: '', model: 'm' } }), {
    groups: [],
    failures: [],
    default: null,
  })
})

test('loadModelCatalog prefers modelController.catalog() and does not touch llm', async () => {
  let llmRead = false
  const ctx = {
    get(name) {
      if (name === 'modelController') {
        return {
          async catalog() {
            return {
              groups: [{ id: 'deepseek-account', name: 'DeepSeek Account', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] }],
              failures: [],
              default: { provider: 'deepseek-account', model: 'deepseek-chat', reasoningEffort: 'high' },
              routableProviders: ['deepseek-account'],
            }
          },
        }
      }
      if (name === 'llm') {
        llmRead = true
        return {}
      }
      return undefined
    },
  }
  const catalog = await loadModelCatalog(ctx)
  assert.deepEqual(catalog, {
    groups: [{ id: 'deepseek-account', name: 'DeepSeek Account', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] }],
    failures: [],
    default: { provider: 'deepseek-account', model: 'deepseek-chat' },
  })
  assert.equal(llmRead, false)
})

test('loadModelCatalog falls back to llm providers/models and reports provider failures', async () => {
  const ctx = {
    get(name) {
      if (name === 'llm') {
        return {
          listProviders: () => [
            { id: 'p1', name: 'Provider 1' },
            { id: 'p2', name: 'Provider 2' },
            { id: 'p3', name: 'Empty Provider' },
          ],
          async listModels(provider) {
            if (provider === 'p1') return [{ id: 'm1', name: 'Model 1', description: 'desc' }]
            if (provider === 'p2') throw new Error('listing offline')
            return []
          },
          async resolveModelInfo() {
            return { reasoning: { efforts: [{ id: 'low', name: 'Low' }], defaultEffort: 'low' } }
          },
        }
      }
      if (name === 'agentDefaultModel') {
        return { currentSelection: () => ({ provider: 'p1', model: 'm1', reasoningEffort: 'low' }) }
      }
      return undefined
    },
  }
  const catalog = await loadModelCatalog(ctx)
  assert.deepEqual(catalog, {
    groups: [
      {
        id: 'p1',
        name: 'Provider 1',
        models: [{ id: 'm1', name: 'Model 1', description: 'desc', reasoning: { efforts: [{ id: 'low', name: 'Low' }], defaultEffort: 'low' } }],
      },
    ],
    failures: [{ id: 'p2', name: 'Provider 2', message: 'listing offline' }],
    default: { provider: 'p1', model: 'm1' },
  })
})

test('loadModelCatalog falls back to llm when modelController fails and is unavailable without either service', async () => {
  const ctx = {
    get(name) {
      if (name === 'modelController') {
        return { async catalog() { throw new Error('controller exploded') } }
      }
      if (name === 'llm') {
        return {
          listProviders: () => [{ id: 'p1', name: 'Provider 1' }],
          async listModels() { return [{ id: 'm1', name: 'Model 1' }] },
        }
      }
      return undefined
    },
  }
  assert.deepEqual(await loadModelCatalog(ctx), {
    groups: [{ id: 'p1', name: 'Provider 1', models: [{ id: 'm1', name: 'Model 1' }] }],
    failures: [],
    default: null,
  })
  assert.equal(await loadModelCatalog({ get: () => undefined }), undefined)
  assert.equal(await loadModelCatalog({}), undefined)
})
