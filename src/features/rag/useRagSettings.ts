import { sameOwners } from '../../shared/agentOwnership'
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

  // 存储位置与可用范围分开，编辑资源无需切换当前 Agent。
  let sourceAgentId = ''
  let initialOwners: string[] = []
  let initialEndpoint: string | undefined
  function newRag(): void {
    if (!catalog.loaded.value || catalog.loading.value) return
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
    if (!instance) return false
    selectedRagIndex.value = index
    sourceAgentId = agentId
    initialEndpoint = instance.apiEndpoint
    initialOwners = [...(instance.agentIds ?? [agentId])]
    ragDraft.value = { ...instance, agentIds: [...initialOwners], adapterConfig: { ...instance.adapterConfig } }
    ragResult.value = null
    showRagEditor.value = true
    return true
  }

  async function testRagRowOf(agentId: string, instanceId: string): Promise<void> {
    if (editRagOf(agentId, instanceId)) await testRag()
  }

  async function saveRag(): Promise<void> {
    if (!catalog.loaded.value || catalog.loading.value) {
      options.notifyError(new Error('请先刷新数据源列表'))
      return
    }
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
      const createOnly = selectedRagIndex.value < 0
      const draft = { ...ragDraft.value }
      if (!createOnly) {
        if (sameOwners(initialOwners, draft.agentIds)) delete draft.agentIds
        // The editor cannot change secret references. Do not replay an old one on an ordinary edit.
        if (!draft.apiKey?.trim() || draft.apiEndpoint !== initialEndpoint) delete draft.apiKeySecretRef
      }
      await api.saveRag(id, sourceAgentId, draft, createOnly)
      showRagEditor.value = false
      ElMessage.success('RAG 配置已保存')
      await loadRagInstances()
    } catch (error) { options.notifyError(error) }
  }

  async function deleteRagOf(agentId: string, instanceId: string): Promise<void> {
    const instance = allRagInstances.value.find(row => row.agentId === agentId && row.instance.id === instanceId)?.instance
    if (!instance) return
    try {
      await ElMessageBox.confirm(`确认移除 RAG「${instance.name || instance.id}」吗？`, '移除 RAG', { type: 'warning' })
      await api.deleteRag(instance.id, agentId, instance.revision)
      ElMessage.success('RAG 已移除')
      await loadRagInstances()
    } catch (error) {
      if (!isDialogDismiss(error)) options.notifyError(error)
    }
  }

  async function testRag(): Promise<void> {
    testingRag.value = true
    try {
      const draft = { ...ragDraft.value }
      if (selectedRagIndex.value >= 0 && draft.apiEndpoint !== initialEndpoint) delete draft.apiKeySecretRef
      ragResult.value = await api.testRag(draft)
    } catch (error) { options.notifyError(error) } finally { testingRag.value = false }
  }

  return {
    ragLoaded: catalog.loaded, ragLoading: catalog.loading, agents: options.agents, testingRag, showRagEditor, ragDraft, allRagInstances, availableRag,
    selectedRagIndex, ragResult, newRag, editRagOf, testRagRowOf, deleteRagOf, loadRagInstances, resetRagCatalog: catalog.reset, saveRag, testRag,
  }
}
