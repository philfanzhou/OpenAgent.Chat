import { ElMessage, ElMessageBox } from 'element-plus'
import { computed, ref, type Ref } from 'vue'
import { isSafeConfigId } from '../../shared/configId'
import type { AgentConfigEntity, AgentRagInstance, AgentSummary, RagInstanceConfig, RagTestResult } from '../../shared/contracts/types'
import { isDialogDismiss } from '../../shared/dialogDismiss'
import { createEmptyRagConfig } from '../../shared/ragConfig'
import { api } from './api'

/**
 * Create a blank RAG instance draft with the default retrieval settings.
 */
export function createDefaultRag(): RagInstanceConfig {
  return { id: '', name: '', enabled: true, type: 'ragflow', collectionName: 'default', apiEndpoint: '', apiKeySecretRef: '', apiKey: '' }
}

interface SettingsOptions {
  selectedAgentId: Ref<string>
  config: Ref<AgentConfigEntity | null>
  agents: Ref<AgentSummary[]>
  /** 切换设置页选中的 Agent 并加载它的配置，让其他 Agent 名下的 RAG 也能就地编辑。 */
  switchToAgent: (agentId: string) => Promise<boolean>
  notifyError: (error: unknown) => void
}

/**
 * Per-Agent RAG settings state: keeps the RAG instance list, draft editor and
 * enabled bindings, and exposes save/delete/test actions.
 *
 * RAG instances stay embedded in the Agent configuration, so there is no generic
 * RAG yet: the list is grouped by the Agent each instance belongs to.
 */
export function useRagSettings(options: SettingsOptions) {
  const { config } = options

  const testingRag = ref(false)

  const showRagEditor = ref(false)

  const ragDraft = ref<RagInstanceConfig>(createDefaultRag())

  const ragInstances = ref<RagInstanceConfig[]>([])

  // 当前用户可见的全部 Agent 的 RAG 实例，用于按 Agent 分组展示。
  const allRagInstances = ref<AgentRagInstance[]>([])

  const selectedRagIndex = ref(-1)

  const ragResult = ref<RagTestResult | null>(null)

  const enabledRagIds = computed(() => new Set(config.value?.config.rag?.enabledRagInstanceIds || ragInstances.value.filter(item => item.enabled).map(item => item.id)))

  const ragEnabledText = computed(() => config.value?.config.rag?.enabled ? '已启用' : '未启用')

  function isRagEnabled(id: string): boolean {
    return enabledRagIds.value.has(id)
  }

  function toggleRagBinding(instance: RagInstanceConfig, enabled: boolean): void {
    const ragConfig = config.value?.config.rag || createEmptyRagConfig()
    const ids = new Set(ragConfig.enabledRagInstanceIds)
    if (enabled) ids.add(instance.id)
    else ids.delete(instance.id)
    instance.enabled = enabled
    if (config.value) config.value.config.rag = { ...ragConfig, enabled: ids.size > 0, enabledRagInstanceIds: Array.from(ids), instances: ragInstances.value.map(item => ({ ...item })) }
  }

  function selectRag(index: number): void {
    const instance = ragInstances.value[index]
    if (!instance) return
    selectedRagIndex.value = index
    ragDraft.value = { ...instance, adapterConfig: { ...(instance.adapterConfig || {}) } }
  }

  function newRag(): void {
    selectedRagIndex.value = -1
    ragDraft.value = createDefaultRag()
    ragResult.value = null
    showRagEditor.value = true
  }

  function editRag(index: number): void {
    selectRag(index)
    showRagEditor.value = true
  }

  async function loadRagInstances(): Promise<void> {
    try {
      allRagInstances.value = await api.listRagInstances()
    } catch (error) {
      options.notifyError(error)
    }
  }

  async function newRagFor(agentId: string): Promise<void> {
    if (await options.switchToAgent(agentId)) newRag()
  }

  // 行操作可以落在任意 Agent 的分组里：先切到该 Agent 并加载它的实例，再按 Id 定位。
  async function locate(agentId: string, instanceId: string): Promise<number> {
    if (options.selectedAgentId.value !== agentId) await options.switchToAgent(agentId)
    return ragInstances.value.findIndex(item => item.id === instanceId)
  }

  async function editRagOf(agentId: string, instanceId: string): Promise<void> {
    const index = await locate(agentId, instanceId)
    if (index >= 0) editRag(index)
  }

  async function testRagRowOf(agentId: string, instanceId: string): Promise<void> {
    const index = await locate(agentId, instanceId)
    if (index >= 0) await testRagRow(index)
  }

  async function deleteRagOf(agentId: string, instanceId: string): Promise<void> {
    const index = await locate(agentId, instanceId)
    if (index >= 0) {
      selectRag(index)
      await deleteRag()
    }
  }

  async function saveRag(): Promise<void> {
    const id = ragDraft.value.id.trim()
    if (!options.selectedAgentId.value) {
      options.notifyError(new Error('请先选择 Agent'))
      return
    }
    if (!id) {
      options.notifyError(new Error('请输入 RAG 实例 ID'))
      return
    }
    if (!isSafeConfigId(id)) {
      options.notifyError(new Error('RAG 实例 ID 只能使用字母、数字、点、下划线或短横线'))
      return
    }
    try {
      const saved = await api.saveRag(id, options.selectedAgentId.value, ragDraft.value)
      const existingIndex = ragInstances.value.findIndex(item => item.id === saved.id)
      if (existingIndex >= 0) ragInstances.value[existingIndex] = saved
      else ragInstances.value.push(saved)
      if (config.value) {
        config.value.config.rag = {
          ...(config.value.config.rag || createEmptyRagConfig()),
          instances: ragInstances.value.map(item => ({ ...item })),
          enabledRagInstanceIds: ragInstances.value.filter(item => item.enabled).map(item => item.id),
        }
      }
      selectRag(existingIndex >= 0 ? existingIndex : ragInstances.value.length - 1)
      showRagEditor.value = false
      ElMessage.success('RAG 配置已保存')
      await loadRagInstances()
    } catch (error) { options.notifyError(error) }
  }

  async function deleteRag(): Promise<void> {
    const instance = ragInstances.value[selectedRagIndex.value]
    if (!instance || !options.selectedAgentId.value) return
    try {
      await ElMessageBox.confirm(`确认移除 RAG「${instance.name || instance.id}」吗？`, '移除 RAG', { type: 'warning' })
      await api.deleteRag(instance.id, options.selectedAgentId.value)
      ragInstances.value.splice(selectedRagIndex.value, 1)
      selectedRagIndex.value = ragInstances.value.length ? 0 : -1
      if (selectedRagIndex.value >= 0) selectRag(selectedRagIndex.value)
      // 同步清理当前 Agent 配置里的启用记录，避免失效 ID 随 saveConfig 持久化。
      const rag = config.value?.config.rag
      if (rag) {
        rag.enabledRagInstanceIds = rag.enabledRagInstanceIds.filter(id => id !== instance.id)
        rag.instances = rag.instances.filter(item => item.id !== instance.id)
      }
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

  async function testRagRow(index: number): Promise<void> {
    selectRag(index)
    await testRag()
    showRagEditor.value = true
  }

  return { agents: options.agents, selectedAgentId: options.selectedAgentId, testingRag, showRagEditor, ragDraft, ragInstances, allRagInstances, selectedRagIndex, ragResult, ragEnabledText, isRagEnabled, toggleRagBinding, selectRag, newRag, newRagFor, editRag, editRagOf, testRagRowOf, deleteRagOf, loadRagInstances, saveRag, deleteRag, testRag, testRagRow }
}
