import { ElMessage } from 'element-plus'
import { ref, watch, type Ref } from 'vue'
import { getTenantId } from '../../shared/api/http'
import { randomUuid } from '../../shared/browserCrypto'
import { isSafeConfigId } from '../../shared/configId'
import type { AgentConfigEntity, AgentSummary } from '../../shared/contracts/types'
import { createEmptyRagConfig } from '../../shared/ragConfig'
import { api } from './api'

interface AgentEditorOptions {
  config: Ref<AgentConfigEntity | null>
  agents: Ref<AgentSummary[]>
  prepareConfig: (draft: AgentConfigEntity) => AgentConfigEntity
  clearEditor: () => void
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
      mcp: { servers: [], selectedServerIds: [] },
      rag: { ...createEmptyRagConfig(), selectedInstanceKeys: [] },
      skills: { enabledSkills: [], instances: [], selectedSkillIds: [] },
    },
  }
}

export function useAgentSettings(options: AgentEditorOptions) {
  const config = options.config
  const savingConfig = ref(false)
  const showAgentEditor = ref(false)
  const isNewAgent = ref(false)

  watch(showAgentEditor, open => {
    if (!open) {
      isNewAgent.value = false
      options.clearEditor()
    }
  }, { flush: 'sync' })

  async function editAgent(agentId: string): Promise<void> {
    options.clearEditor()
    if (!await options.loadConfig(agentId)) return
    isNewAgent.value = false
    showAgentEditor.value = true
  }

  async function createAgent(): Promise<void> {
    const agentId = `agent-${randomUuid().slice(0, 8)}`
    options.clearEditor()
    config.value = createDefaultAgent(agentId, '')
    isNewAgent.value = true
    showAgentEditor.value = true
  }

  async function saveConfig(): Promise<void> {
    if (!config.value || savingConfig.value) return
    const agentId = config.value.agentId.trim()
    if (!agentId || !isSafeConfigId(agentId)) {
      options.notifyError(new Error('Agent ID 只能使用字母、数字、点、下划线或短横线'))
      return
    }
    if (isNewAgent.value && options.agents.value.some(agent => agent.agentId === agentId)) {
      options.notifyError(new Error('Agent ID 已存在，请更换 ID 或编辑已有 Agent。'))
      return
    }
    if (!config.value.name.trim()) {
      options.notifyError(new Error('请输入 Agent 名称'))
      return
    }
    config.value.agentId = agentId
    const draft = config.value
    savingConfig.value = true
    try {
      const saved = await api.saveAgentConfig(agentId, options.prepareConfig(draft), isNewAgent.value)
      if (config.value !== draft) return
      config.value = saved
      options.agents.value = [
        ...options.agents.value.filter(item => item.agentId !== agentId),
        { tenantId: getTenantId(), agentId, name: saved.name, description: saved.description, status: saved.status, currentVersion: saved.currentVersion, hasEmbeddedModel: !!saved.config.openCode?.model, defaultLlmProfileId: saved.config.openCode?.defaultLlmProfileId },
      ]
      isNewAgent.value = false
      showAgentEditor.value = false
      ElMessage.success('Agent 配置已保存')
    } catch (error) {
      if (config.value === draft) options.notifyError(error)
    } finally {
      savingConfig.value = false
    }
  }

  return { savingConfig, showAgentEditor, isNewAgent, createAgent, editAgent, saveConfig }
}
