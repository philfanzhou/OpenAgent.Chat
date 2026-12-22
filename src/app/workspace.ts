import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { AUTO_AGENT_ID, type AgentSummary, type CurrentUserContext } from '../shared/contracts/types'

// Only authenticated, shared choices belong here. Editor drafts and transports
// are scoped to their feature. Never persist the workspace across identities.
export const useWorkspace = defineStore('workspace', () => {
  const currentUser = ref<CurrentUserContext | null>(null)
  const agents = ref<AgentSummary[]>([])
  const selectedAgentId = ref(AUTO_AGENT_ID)
  const selectedLlmProfileId = ref('')
  const selectedRuntimeId = ref('')
  const selectedAgent = computed(() => agents.value.find(item => item.agentId === selectedAgentId.value))
  const taskRevision = ref(0)

  function invalidateTasks() { taskRevision.value++ }

  function resetSelection() {
    agents.value = []
    selectedAgentId.value = AUTO_AGENT_ID
    selectedLlmProfileId.value = ''
    selectedRuntimeId.value = ''
    taskRevision.value = 0
  }
  return { currentUser, agents, selectedAgent, selectedAgentId, selectedLlmProfileId, selectedRuntimeId,
    taskRevision, invalidateTasks, resetSelection }
})
