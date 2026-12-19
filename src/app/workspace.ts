import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api as models } from '../features/models/api'
import { resolveAgentDefaultModel } from '../shared/agentDefaultModel'
import { AUTO_AGENT_ID, type AgentSummary, type CurrentUserContext, type ModelChoice } from '../shared/contracts/types'

// Only authenticated, shared choices belong here. Editor drafts and transports
// are scoped to their feature. Never persist the workspace across identities.
export const useWorkspace = defineStore('workspace', () => {
  const currentUser = ref<CurrentUserContext | null>(null)
  const agents = ref<AgentSummary[]>([])
  const modelChoices = ref<ModelChoice[]>([])
  const selectedAgentId = ref(AUTO_AGENT_ID)
  const selectedLlmProfileId = ref('')
  const selectedRuntimeId = ref('')
  const selectedAgent = computed(() => agents.value.find(item => item.agentId === selectedAgentId.value))
  const taskRevision = ref(0)
  let request = 0

  function invalidateTasks() { taskRevision.value++ }

  function chooseDefault() {
    const next = resolveAgentDefaultModel(selectedAgent.value ?? null, modelChoices.value)
    if (next) selectedLlmProfileId.value = next
  }

  async function loadModels(hasConversation: () => boolean) {
    const id = ++request
    try {
      const catalog = await models.availableModels()
      if (request !== id) return false
      const initial = !modelChoices.value.length && !hasConversation() && !selectedLlmProfileId.value
      modelChoices.value = catalog.models
      if (initial) {
        selectedLlmProfileId.value = catalog.models[0]?.id ?? ''
        chooseDefault()
      }
      if (!catalog.models.some(item => item.id === selectedLlmProfileId.value)) selectedLlmProfileId.value = ''
      return true
    } catch (error) {
      if (request === id) throw error
      return false
    }
  }

  function clearCatalog() {
    request++
    agents.value = []
    modelChoices.value = []
  }
  function reset() {
    clearCatalog()
    currentUser.value = null
    selectedAgentId.value = AUTO_AGENT_ID
    selectedLlmProfileId.value = ''
    selectedRuntimeId.value = ''
    taskRevision.value = 0
  }
  return { currentUser, agents, selectedAgent, selectedAgentId, selectedLlmProfileId, selectedRuntimeId,
    modelChoices, taskRevision, invalidateTasks, chooseDefault, loadModels, clearCatalog, reset }
})
