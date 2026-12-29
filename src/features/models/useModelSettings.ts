import { createCatalogLoader } from '../../shared/catalogLoader'
import { isHttpEndpoint } from '../../shared/httpEndpoint'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ref, watch } from 'vue'
import { useConnectionTest } from '../../shared/useConnectionTest'
import { isSafeConfigId } from '../../shared/configId'
import type { LlmProviderProfile, LlmTestResult } from '../../shared/contracts/types'
import { isDialogDismiss } from '../../shared/dialogDismiss'
import { api } from './api'

// Defaults for a newly created LLM provider profile.
const DEFAULT_LLM_CONTEXT_TOKENS = 128000
const DEFAULT_LLM_TEMPERATURE = 0.7

/**
 * Create a blank LLM provider profile draft pre-filled with the default model
 * settings.
 */
export function createDefaultLlm(): LlmProviderProfile {
  return {
    id: '',
    name: '',
    format: 'OpenAIChatCompletions',
    modelId: '',
    contextTokens: DEFAULT_LLM_CONTEXT_TOKENS,
    endpoint: '',
    apiKey: '',
    temperature: DEFAULT_LLM_TEMPERATURE,
    modality: 'Text',
  }
}

export function isImageProfile(profile: LlmProviderProfile): boolean {
  return profile.format === 'OpenAIImages'
}

interface SettingsOptions {
  notifyError: (error: unknown) => void
}

/**
 * LLM provider profile settings state: loads saved profiles, keeps the draft
 * editor and selected index in sync, and exposes save/delete/test actions.
 */
export function useModelSettings(options: SettingsOptions) {
  const llmProfiles = ref<LlmProviderProfile[]>([])

  const llmDraft = ref<LlmProviderProfile>(createDefaultLlm())

  const selectedLlmIndex = ref(-1)

  const { testing: testingLlm, result: llmResult, run, reset } = useConnectionTest<LlmTestResult>(llmDraft, options.notifyError)
  const savingLlm = ref(false)
  watch(llmDraft, () => { savingLlm.value = false }, { flush: 'sync' })

  const showLlmEditor = ref(false)

  const isNewLlm = ref(false)

  const catalog = createCatalogLoader(llmProfiles, () => api.listLlmProfiles(), options.notifyError)

  let revision = 0
  function resetLlmCatalog() {
    revision++
    catalog.reset()
    selectedLlmIndex.value = -1
    reset()
    savingLlm.value = false
    isNewLlm.value = false
  }

  async function loadLlmProfiles(): Promise<void> {
    await catalog.load()
  }

  function selectLlm(index: number): void {
    const profile = llmProfiles.value[index]
    if (!profile) return
    selectedLlmIndex.value = index
    llmDraft.value = { ...profile }
    isNewLlm.value = false
  }

  function newLlm(): void {
    selectedLlmIndex.value = -1
    llmDraft.value = createDefaultLlm()
    isNewLlm.value = true
    showLlmEditor.value = true
  }

  function editLlm(index: number): void {
    selectLlm(index)
    showLlmEditor.value = true
  }

  async function deleteLlm(): Promise<void> {
    const profile = llmProfiles.value[selectedLlmIndex.value]
    if (!profile) return
    const request = revision
    try {
      await ElMessageBox.confirm(`确认删除模型配置「${profile.name}」吗？删除后执行请求将无法再选择该配置。`, '删除模型配置', { type: 'warning' })
      if (request !== revision) return
      await api.deleteLlmProfile(profile.id)
      if (request !== revision) return
      const index = llmProfiles.value.findIndex(item => item.id === profile.id)
      if (index >= 0) llmProfiles.value.splice(index, 1)
      selectedLlmIndex.value = llmProfiles.value.length ? 0 : -1
      if (selectedLlmIndex.value >= 0) selectLlm(selectedLlmIndex.value)
      ElMessage.success('模型配置已删除')
    } catch (error) {
      if (request === revision && !isDialogDismiss(error)) options.notifyError(error)
    }
  }

  function rejectChatProfile(id: string): boolean {
    const existing = llmProfiles.value.find(item => item.id === id)
    if (isImageProfile(llmDraft.value) || (existing && isImageProfile(existing))) {
      options.notifyError(new Error('该 ID 属于生图连接，请为聊天模型使用其他 ID。'))
      return true
    }
    if (!isNewLlm.value || !existing) return false
    options.notifyError(new Error('模型配置 ID 已存在，请更换 ID 或编辑已有配置。'))
    return true
  }

  async function saveLlm(): Promise<void> {
    if (savingLlm.value) return
    const profile = llmDraft.value
    const draftId = profile.id.trim()
    if (!draftId || !isSafeConfigId(draftId)) return options.notifyError(new Error('模型配置 ID 只能使用字母、数字、点、下划线或短横线'))
    if (!profile.name.trim() || !profile.endpoint.trim() || !profile.modelId.trim() || !Number.isInteger(profile.contextTokens) || profile.contextTokens <= 0) return options.notifyError(new Error('请填写名称、Endpoint、模型 ID 和有效的上下文大小'))
    if (rejectChatProfile(draftId)) return
    profile.id = draftId
    const id = isNewLlm.value ? null : draftId
    if (!isHttpEndpoint(profile.endpoint)) return options.notifyError(new Error('Endpoint 请输入完整的 HTTP 或 HTTPS 地址'))
    const request = revision
    const isCurrent = () => request === revision && profile === llmDraft.value
    savingLlm.value = true
    try {
      const saved = await api.saveLlmProfile(id, profile)
      if (!isCurrent()) return
      const existingIndex = llmProfiles.value.findIndex(item => item.id === saved.id)
      if (existingIndex >= 0) llmProfiles.value[existingIndex] = saved
      else llmProfiles.value.push(saved)
      selectLlm(existingIndex >= 0 ? existingIndex : llmProfiles.value.length - 1)
      showLlmEditor.value = false
      ElMessage.success('模型配置已保存')
    } catch (error) {
      if (isCurrent()) options.notifyError(error)
    } finally {
      if (isCurrent()) savingLlm.value = false
    }
  }

  async function testLlm(): Promise<void> {
    if (rejectChatProfile(llmDraft.value.id.trim())) return
    if (!isHttpEndpoint(llmDraft.value.endpoint) || !llmDraft.value.modelId.trim()) {
      options.notifyError(new Error('请填写模型 ID 和有效的 HTTP 或 HTTPS Endpoint 后再测试'))
      return
    }
    await run(() => api.testLlmProfile(llmDraft.value))
  }

  return { resetLlmCatalog, llmProfilesLoaded: catalog.loaded, loadingLlmProfiles: catalog.loading, llmProfiles, llmDraft, selectedLlmIndex, llmResult, testingLlm, savingLlm, showLlmEditor, isNewLlm, loadLlmProfiles, selectLlm, newLlm, editLlm, deleteLlm, saveLlm, testLlm }
}
