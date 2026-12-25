import { sameOwners } from '../../shared/agentOwnership'
import { createCatalogLoader } from '../../shared/catalogLoader'
import { isHttpEndpoint } from '../../shared/httpEndpoint'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ref, type Ref } from 'vue'
import { isSafeConfigId } from '../../shared/configId'
import type { AgentRagInstance, AgentSummary, RagInstanceConfig, RagTestResult } from '../../shared/contracts/types'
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
  agents: Ref<AgentSummary[]>
  notifyError: (error: unknown) => void
}

export function useRagSettings(options: SettingsOptions) {
  const testingRag = ref(false)

  const showRagEditor = ref(false)

  const ragDraft = ref<RagInstanceConfig>(createDefaultRag())

  const allRagInstances = ref<AgentRagInstance[]>([])
  const catalog = createCatalogLoader(allRagInstances, () => api.listRagInstances(), options.notifyError)
  const selectedRagIndex = ref(-1)
  const ragResult = ref<RagTestResult | null>(null)
  // 存储位置与可用范围分开，编辑资源无需切换当前 Agent。
  let sourceAgentId = ''
  let editVersion: string | undefined
  let initialOwners: string[] = []
  let initialEndpoint: string | undefined

  function newRag(): void {
    if (!catalog.loaded.value || catalog.loading.value) return
    editVersion = undefined
    sourceAgentId = options.agents.value.find(agent => agent.agentId === options.selectedAgentId.value)?.agentId
      || options.agents.value[0]?.agentId || ''
    selectedRagIndex.value = -1
    ragDraft.value = createDefaultRag()
    ragResult.value = null
    showRagEditor.value = true
  }

  function loadRagInstances(agentId?: string): Promise<boolean> {
    return catalog.load(undefined, () => api.listRagInstances(agentId))
  }

  function editRagOf(agentId: string, instanceId: string): boolean {
    const index = allRagInstances.value.findIndex(row => row.agentId === agentId && row.instance.id === instanceId)
    const instance = allRagInstances.value[index]?.instance
    const version = allRagInstances.value[index]?.sourceVersion
    if (!instance || !agentId || version === null) return false
    editVersion = version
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
    if (!catalog.loaded.value || catalog.loading.value) return options.notifyError(new Error('请先刷新 RAG 列表'))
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
      const draft = { ...ragDraft.value, id }
      const creating = selectedRagIndex.value < 0
      if (!creating) {
        if (sameOwners(initialOwners, draft.agentIds)) delete draft.agentIds
        if (!draft.apiKey?.trim() || draft.apiEndpoint !== initialEndpoint) delete draft.apiKeySecretRef
      }
      await api.saveRag(id, sourceAgentId, draft, editVersion, creating)
      showRagEditor.value = false
      ElMessage.success('RAG 配置已保存')
      await loadRagInstances()
    } catch (error) { options.notifyError(error) }
  }

  async function deleteRagOf(agentId: string, instanceId: string): Promise<void> {
    const row = allRagInstances.value.find(row => row.agentId === agentId && row.instance.id === instanceId)
    if (!row || !agentId || row.sourceVersion === null) return
    const { instance, sourceVersion } = row
    const current = allRagInstances.value
    try {
      await ElMessageBox.confirm(`确认删除 RAG「${instance.name || instance.id}」吗？已选用它的 Agent 将无法继续使用。`, '删除 RAG', { type: 'warning' })
      if (current !== allRagInstances.value) return
      await api.deleteRag(instance.id, agentId, sourceVersion, instance.revision)
      if (current !== allRagInstances.value) return
      ElMessage.success('RAG 已删除')
      await loadRagInstances()
    } catch (error) {
      if (current === allRagInstances.value && !isDialogDismiss(error)) options.notifyError(error)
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
    agents: options.agents, loadingRag: catalog.loading, ragLoaded: catalog.loaded, testingRag, showRagEditor, ragDraft, allRagInstances,
    selectedRagIndex, ragResult, newRag, editRagOf, testRagRowOf, deleteRagOf, loadRagInstances, resetRagCatalog: catalog.reset, saveRag, testRag,
  }
}
