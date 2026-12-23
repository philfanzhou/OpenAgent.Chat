import { afterEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { api } from '../features/models/api'
import { ApiError } from '../shared/api/http'
import { AUTO_AGENT_ID, type AgentSummary } from '../shared/contracts/types'
import { useWorkspaceCatalog } from './useWorkspaceCatalog'

const agent: AgentSummary = { agentId: 'a', name: 'Agent', tenantId: 't', description: '', currentVersion: '', status: 2 }
const model = { id: 'm', name: 'Model', modelId: 'm1', contextTokens: 1024 }
function setup() {
  const options = {
    agents: ref<AgentSummary[]>([]), agentId: ref<string>(AUTO_AGENT_ID), modelId: ref(''),
    hasConversation: () => false, refreshAgents: vi.fn(async () => {}), loadRuntimes: vi.fn(async () => {}),
    notifyError: vi.fn(),
  }
  return { options, catalog: useWorkspaceCatalog(options) }
}
afterEach(() => vi.restoreAllMocks())

describe('workspace model and runtime choices', () => {
  it('loads runtimes independently and distinguishes a missing endpoint from an empty authorized catalog', async () => {
    const { options, catalog } = setup()
    vi.spyOn(api, 'availableModels').mockRejectedValueOnce(new ApiError('missing', 404)).mockResolvedValue({ models: [] })
    await catalog.refreshCatalog()
    expect(options.loadRuntimes).toHaveBeenCalledOnce()
    expect(catalog.modelError.value).toContain('未提供模型目录')
    expect(catalog.noAvailableModel.value).toBe(true)
    await catalog.refreshCatalog()
    expect(catalog.modelError.value).toBe('')
    expect(catalog.noAvailableModel.value).toBe(true)
    options.agents.value = [{ ...agent, hasEmbeddedModel: true }]
    expect(catalog.noAvailableModel.value).toBe(false)
    options.agentId.value = 'another'
    expect(catalog.noAvailableModel.value).toBe(true)
  })

  it('applies the selected agent default even if the models arrive first', async () => {
    const { options, catalog } = setup()
    options.agentId.value = 'a'
    vi.spyOn(api, 'availableModels').mockResolvedValue({ models: [model, { ...model, id: 'chosen' }] })
    options.refreshAgents.mockImplementation(async () => {
      await Promise.resolve()
      await Promise.resolve()
      options.agents.value = [{ ...agent, defaultLlmProfileId: 'chosen' }]
    })
    await catalog.refreshCatalog()
    expect(options.modelId.value).toBe('chosen')
  })

  it.each([false, true])('applies a fallback default unless a newer manual choice exists (%s)', async manual => {
    const { options, catalog } = setup()
    options.hasConversation = () => true
    options.modelId.value = 'm'
    options.refreshAgents.mockImplementation(async () => {
      options.agentId.value = 'a'
      options.agents.value = [{ ...agent, defaultLlmProfileId: 'new' }]
      catalog.applyFallbackModel()
      if (manual) options.modelId.value = 'manual'
    })
    vi.spyOn(api, 'availableModels').mockResolvedValue({ models: [model, { ...model, id: 'new' }, { ...model, id: 'manual' }] })
    await catalog.refreshCatalog()
    expect(options.modelId.value).toBe(manual ? 'manual' : 'new')
  })

  it('keeps the current model when the refreshed catalog excludes a cached default', async () => {
    const { options, catalog } = setup()
    options.agentId.value = 'a'
    options.agents.value = [{ ...agent, defaultLlmProfileId: 'hidden' }]
    options.modelId.value = 'm'
    catalog.modelChoices.value = [model, { ...model, id: 'hidden' }]
    options.refreshAgents.mockImplementation(async () => catalog.applyFallbackModel())
    vi.spyOn(api, 'availableModels').mockResolvedValue({ models: [model] })
    await catalog.refreshCatalog()
    expect(options.modelId.value).toBe('m')
  })

  it.each([AUTO_AGENT_ID, 'b'])('drops only the agent default when switching to %s', target => {
    const { options, catalog } = setup()
    options.agents.value = [{ ...agent, defaultLlmProfileId: 'm' }, { ...agent, agentId: 'b' }]
    catalog.modelChoices.value = [model]
    options.agentId.value = 'a'
    catalog.applyFallbackModel()
    expect(options.modelId.value).toBe('m')
    expect(catalog.independentModel()).toBe('')
    options.agentId.value = target
    catalog.applyFallbackModel()
    expect(options.modelId.value).toBe('')
    catalog.selectModel('m')
    catalog.applyFallbackModel()
    expect(options.modelId.value).toBe('m')
  })

  it('ignores both replaced and signed-out requests', async () => {
    const { options, catalog } = setup()
    const read = vi.spyOn(api, 'availableModels').mockResolvedValue({ models: [model] })
    const first = catalog.refreshCatalog()
    read.mockResolvedValue({ models: [] })
    await Promise.all([first, catalog.refreshCatalog()])
    expect(catalog.modelChoices.value).toEqual([])
    read.mockResolvedValue({ models: [model] })
    const late = catalog.refreshCatalog()
    catalog.reset()
    await late
    expect(catalog.modelChoices.value).toEqual([])
    expect(catalog.refreshingCatalog.value).toBe(false)
    expect(options.modelId.value).toBe('')
  })

  it('preserves previously loaded choices on temporary errors and clears them when access is denied', async () => {
    const { catalog, options } = setup()
    vi.spyOn(api, 'availableModels').mockResolvedValueOnce({ models: [model] })
      .mockRejectedValueOnce(new ApiError('retry', 503)).mockRejectedValueOnce(new ApiError('denied', 403))
    await catalog.loadModels()
    await catalog.loadModels()
    expect(catalog.modelChoices.value).toEqual([model])
    expect(options.modelId.value).toBe('m')
    await catalog.loadModels()
    expect(catalog.modelChoices.value).toEqual([])
    expect(options.modelId.value).toBe('')
  })
})
