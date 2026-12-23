import { computed, ref, type Ref } from 'vue'
import { api as modelsApi } from '../features/models/api'
import { ApiError } from '../shared/api/http'
import { resolveAgentDefaultModel } from '../shared/agentDefaultModel'
import { AUTO_AGENT_ID, type AgentSummary, type ModelChoice } from '../shared/contracts/types'

interface WorkspaceCatalogOptions {
  agents: Ref<AgentSummary[]>
  agentId: Ref<string>
  modelId: Ref<string>
  hasConversation: () => boolean
  refreshAgents: () => Promise<void>
  loadRuntimes: () => Promise<void>
  notifyError: (error: unknown) => void
}

export function useWorkspaceCatalog(options: WorkspaceCatalogOptions) {
  const modelChoices = ref<ModelChoice[]>([])
  const modelError = ref('')
  const refreshingCatalog = ref(false)
  let modelsRequest = 0
  let refreshRequest = 0
  let fallback: { agentId: string; modelId: string; previous: string } | undefined

  let appliedDefault: string | undefined

  function independentModel() {
    return options.modelId.value === appliedDefault ? '' : options.modelId.value
  }

  function selectModel(id: string) {
    appliedDefault = undefined
    fallback = undefined
    options.modelId.value = id
  }

  function applyDefault(id: string | undefined, previous: string) {
    appliedDefault = id
    options.modelId.value = id ?? previous
  }

  function applyFallbackModel() {
    const agent = options.agents.value.find(item => item.agentId === options.agentId.value)
    const previous = independentModel()
    applyDefault(resolveAgentDefaultModel(agent, modelChoices.value), previous)
    // The authorized list may still be in flight. Respect any later manual choice.
    if (refreshingCatalog.value) fallback = { agentId: options.agentId.value, modelId: options.modelId.value, previous }
  }

  const noAvailableModel = computed(() => !modelChoices.value.length &&
    !options.agents.value.some(agent => (options.agentId.value === AUTO_AGENT_ID ||
      agent.agentId === options.agentId.value) && agent.hasEmbeddedModel))

  async function loadModels(agentsReady?: Promise<void>) {
    const id = ++modelsRequest
    try {
      const [catalog] = await Promise.all([modelsApi.availableModels(), agentsReady])
      if (id !== modelsRequest) return
      if (!Array.isArray(catalog?.models)) throw new Error('模型目录响应无效')
      const selected = options.modelId
      const agent = options.agents.value.find(item => item.agentId === options.agentId.value)
      if (fallback?.agentId === options.agentId.value && fallback.modelId === selected.value) {
        applyDefault(resolveAgentDefaultModel(agent, catalog.models), fallback.previous)
      } else if (!modelChoices.value.length && !options.hasConversation() && !selected.value) {
        applyDefault(resolveAgentDefaultModel(agent, catalog.models), catalog.models[0]?.id ?? '')
      }
      modelChoices.value = catalog.models
      if (selected.value && !catalog.models.some(item => item.id === selected.value)) selectModel('')
      modelError.value = ''
    } catch (error) {
      if (id !== modelsRequest) return
      modelError.value = error instanceof ApiError && error.status === 404
        ? '当前服务未提供模型目录，请确认后端版本。'
        : '无法加载模型目录，请刷新后重试。'
      // 失去权限或后端已不提供目录时废弃旧选择。临时网络故障可继续使用原来加载的列表。
      if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
        modelChoices.value = []
        selectModel('')
      }
      if (!(error instanceof ApiError && error.status === 401)) {
        options.notifyError(new Error(modelError.value))
      }
    }
  }

  async function refreshCatalog() {
    const id = ++refreshRequest
    refreshingCatalog.value = true
    try {
      const agentsReady = options.refreshAgents()
      await Promise.all([agentsReady, loadModels(agentsReady), options.loadRuntimes()])
    } finally {
      if (id === refreshRequest) {
        refreshingCatalog.value = false
        fallback = undefined
      }
    }
  }

  function reset() {
    modelsRequest++
    refreshRequest++
    appliedDefault = undefined
    fallback = undefined
    refreshingCatalog.value = false
    modelChoices.value = []
    modelError.value = ''
  }

  return { applyFallbackModel, selectModel, independentModel, modelChoices, noAvailableModel, modelError, refreshingCatalog, loadModels, refreshCatalog, reset }
}
