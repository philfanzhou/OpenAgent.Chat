import { ElMessage } from 'element-plus'
import { ref, type Ref } from 'vue'
import { getTenantId } from '../../shared/api/http'
import { randomUuid } from '../../shared/browserCrypto'
import { isSafeConfigId } from '../../shared/configId'
import type { AgentConfigEntity, AgentSummary } from '../../shared/contracts/types'
import { createEmptyRagConfig } from '../../shared/ragConfig'
import { api } from './api'

interface AgentEditorOptions {
  config: Ref<AgentConfigEntity | null>
  selectedAgentId: Ref<string>
  agents: Ref<AgentSummary[]>
  switchSelectedAgent: (agentId: string) => void
  loadConfig: (agentId: string) => Promise<boolean>
  notifyError: (error: unknown) => void
}

function createDefaultAgent(agentId: string, name: string): AgentConfigEntity {
  return {
    agentId,
    name,
    description: '',
    status: 0,
    currentVersion: '',
    config: {
      instructions: '',
      mcp: { servers: [] },
      rag: createEmptyRagConfig(),
      skills: { enabledSkills: [], instances: [] },
    },
  }
}

export function useAgentSettings(options: AgentEditorOptions) {
  const config = options.config
  const savingConfig = ref(false)
  const showAgentEditor = ref(false)
  const isNewAgent = ref(false)

  async function editAgent(agentId: string): Promise<void> {
    options.switchSelectedAgent(agentId)
    if (!await options.loadConfig(agentId)) return
    isNewAgent.value = false
    showAgentEditor.value = true
  }

  async function createAgent(): Promise<void> {
    const agentId = `agent-${randomUuid().slice(0, 8)}`
    options.switchSelectedAgent(agentId)
    config.value = createDefaultAgent(agentId, '')
    isNewAgent.value = true
    showAgentEditor.value = true
  }

  async function saveConfig(): Promise<void> {
    if (!config.value) return
    const draft = config.value
    const agentId = draft.agentId.trim()
    if (!agentId || !isSafeConfigId(agentId)) {
      options.notifyError(new Error('Agent ID 只能使用字母、数字、点、下划线或短横线'))
      return
    }
    if (!config.value.name.trim()) {
      options.notifyError(new Error('请输入 Agent 名称'))
      return
    }
    config.value.agentId = agentId
    savingConfig.value = true
    try {
      const saved = await api.saveAgentConfig(agentId, config.value)
      if (config.value !== draft) return
      config.value = saved
      options.selectedAgentId.value = agentId
      options.agents.value = [
        ...options.agents.value.filter(item => item.agentId !== agentId),
        { tenantId: getTenantId(), agentId, name: saved.name, description: saved.description, status: saved.status, currentVersion: saved.currentVersion, hasEmbeddedModel: !!saved.config.openCode?.model, defaultLlmProfileId: saved.config.openCode?.defaultLlmProfileId },
      ]
      isNewAgent.value = false
      showAgentEditor.value = false
      ElMessage.success('Agent 配置已保存')
    } catch (error) {
      options.notifyError(error)
    } finally {
      savingConfig.value = false
    }
  }

  return { savingConfig, showAgentEditor, isNewAgent, createAgent, editAgent, saveConfig }
}
