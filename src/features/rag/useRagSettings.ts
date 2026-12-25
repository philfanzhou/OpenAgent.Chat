import { createCatalogLoader } from '../../shared/catalogLoader'
import { isHttpEndpoint } from '../../shared/httpEndpoint'
import { ElMessage, ElMessageBox } from 'element-plus'
import { computed, ref, type Ref } from 'vue'
import { isSafeConfigId } from '../../shared/configId'
import type { AgentConfigEntity, AgentRagInstance, AgentSummary, RagInstanceConfig, RagTestResult } from '../../shared/contracts/types'
import { isDialogDismiss } from '../../shared/dialogDismiss'
import { api } from './api'

/**
 * Create a blank RAG instance draft with the default retrieval settings.
 */
export function createDefaultRag(): RagInstanceConfig {
  return { agentIds: [], id: '', name: '', enabled: true, type: 'ragflow', collectionName: 'default', apiEndpoint: '', apiKeySecretRef: '', apiKey: '' }
}

interface SettingsOptions {
  selectedAgentId: Ref<string>
  config: Ref<AgentConfigEntity | null>
  agents: Ref<AgentSummary[]>
  notifyError: (error: unknown) => void
}

export function useRagSettings(options: SettingsOptions) {
  const { config } = options

  const testingRag = ref(false)

  const showRagEditor = ref(false)

  const ragDraft = ref<RagInstanceConfig>(createDefaultRag())

  const allRagInstances = ref<AgentRagInstance[]>([])
  const catalog = createCatalogLoader(allRagInstances, () => api.listRagInstances(), options.notifyError)
  const selectedRagIndex = ref(-1)
  const ragResult = ref<RagTestResult | null>(null)
  const availableRag = computed(() => {
    const id = config.value?.agentId
    return allRagInstances.value
      .filter(({ agentId, instance }) => instance.agentIds == null
        ? agentId === id : !instance.agentIds.length || (!!id && instance.agentIds.includes(id)))
      .map(row => row.instance)
  })

  async function setRagAgents(row: AgentRagInstance, agentIds: string[]): Promise<boolean> {
    const draft = config.value
    const list = allRagInstances.value
    const { agentId, sourceVersion } = row
    if (!draft || !agentId || !sourceVersion || !list.includes(row)) return false
    try {
      if (draft.agentId === agentId && draft.currentVersion !== sourceVersion)
        throw new Error('Agent 版本已变化，请重新打开配置。')
      const updated = await api.setRagAgents(row.instance.id, agentId, sourceVersion, agentIds)
      if (draft !== config.value || list !== allRagInstances.value) return true
      const version = updated.sourceVersion
      if (!version) throw new Error('未返回 RAG 来源版本，请刷新后检查绑定。')
      // 同一来源的所有实例共用版本。只推进本次写入的版本，不覆盖正在编辑的基础信息。
      row.instance = updated.instance
      for (const item of list) {
        if (item.agentId === agentId && item.sourceVersion === sourceVersion) item.sourceVersion = version
      }
      if (draft.agentId === agentId) draft.currentVersion = version
      const source = options.agents.value.find(agent => agent.agentId === agentId)
      if (source) source.currentVersion = version
      return true
    } catch (error) {
      options.notifyError(error)
      return false
    }
  }

  // 存储位置与可用范围分开，编辑资源无需切换当前 Agent。
  let sourceAgentId = ''
  let editVersion: string | undefined
  function newRag(): void {
    editVersion = undefined
    sourceAgentId = options.agents.value.find(agent => agent.agentId === options.selectedAgentId.value)?.agentId
      || options.agents.value[0]?.agentId || ''
    selectedRagIndex.value = -1
    ragDraft.value = createDefaultRag()
    ragResult.value = null
    showRagEditor.value = true
  }

  async function loadRagInstances(): Promise<void> {
    await catalog.load()
  }

  function editRagOf(agentId: string, instanceId: string): boolean {
    const index = allRagInstances.value.findIndex(row => row.agentId === agentId && row.instance.id === instanceId)
    const instance = allRagInstances.value[index]?.instance
    const version = allRagInstances.value[index]?.sourceVersion
    if (!instance || !agentId || version === null) return false
    editVersion = version
    selectedRagIndex.value = index
    sourceAgentId = agentId
    ragDraft.value = { ...instance, agentIds: [...(instance.agentIds ?? [agentId])], adapterConfig: { ...instance.adapterConfig } }
    ragResult.value = null
    showRagEditor.value = true
    return true
  }

  async function testRagRowOf(agentId: string, instanceId: string): Promise<void> {
    if (editRagOf(agentId, instanceId)) await testRag()
  }

  async function saveRag(): Promise<void> {
    const id = ragDraft.value.id.trim()
    if (!sourceAgentId) {
      options.notifyError(new Error('请先选择 Agent'))
      return
    }
    if (!id) {
      options.notifyError(new Error('请输入 RAG 实例 ID'))
      return
    }
    if (ragDraft.value.apiEndpoint?.trim() && !isHttpEndpoint(ragDraft.value.apiEndpoint)) {
      options.notifyError(new Error('Endpoint 请输入完整的 HTTP 或 HTTPS 地址，或留空'))
      return
    }
    if (!isSafeConfigId(id)) {
      options.notifyError(new Error('RAG 实例 ID 只能使用字母、数字、点、下划线或短横线'))
      return
    }
    try {
      if (selectedRagIndex.value < 0 && allRagInstances.value.some(row => row.instance.id.toLowerCase() === id.toLowerCase()))
        throw new Error('RAG 实例 ID 已存在，请使用其他 ID')
      await api.saveRag(id, sourceAgentId, ragDraft.value, editVersion)
      showRagEditor.value = false
      ElMessage.success('RAG 配置已保存')
      await loadRagInstances()
    } catch (error) { options.notifyError(error) }
  }

  async function deleteRagOf(agentId: string, instanceId: string): Promise<void> {
    const row = allRagInstances.value.find(row => row.agentId === agentId && row.instance.id === instanceId)
    if (!row || !agentId || row.sourceVersion === null) return
    const { instance, sourceVersion } = row
    try {
      await ElMessageBox.confirm(`确认移除 RAG「${instance.name || instance.id}」吗？`, '移除 RAG', { type: 'warning' })
      await api.deleteRag(instance.id, agentId, sourceVersion)
      ElMessage.success('RAG 已移除')
      await loadRagInstances()
    } catch (error) {
      if (!isDialogDismiss(error)) options.notifyError(error)
    }
  }

  async function testRag(): Promise<void> {
    testingRag.value = true
    try { ragResult.value = await api.testRag(ragDraft.value) } catch (error) { options.notifyError(error) } finally { testingRag.value = false }
  }

  return {
    agents: options.agents, testingRag, showRagEditor, ragDraft, allRagInstances, availableRag, setRagAgents,
    selectedRagIndex, ragResult, newRag, editRagOf, testRagRowOf, deleteRagOf, loadRagInstances, resetRagCatalog: catalog.reset, saveRag, testRag,
  }
}
