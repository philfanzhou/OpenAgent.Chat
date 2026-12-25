import { createCatalogLoader } from '../../shared/catalogLoader'
import { isHttpEndpoint } from '../../shared/httpEndpoint'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ref } from 'vue'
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

  const llmResult = ref<LlmTestResult | null>(null)

  const testingLlm = ref(false)

  const savingLlm = ref(false)

  const showLlmEditor = ref(false)

  const isNewLlm = ref(false)

  const catalog = createCatalogLoader(llmProfiles, () => api.listLlmProfiles(), options.notifyError)

  let revision = 0
  function resetLlmCatalog() {
    revision++
    catalog.reset()
    selectedLlmIndex.value = -1
    savingLlm.value = testingLlm.value = false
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
    llmResult.value = null
  }

  function newLlm(): void {
    selectedLlmIndex.value = -1
    llmDraft.value = createDefaultLlm()
    llmResult.value = null
    isNewLlm.value = true
    showLlmEditor.value = true
  }

  function editLlm(index: number): void {
    selectLlm(index)
    isNewLlm.value = false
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

  // A new chat profile uses PUT too. Reusing an image profile ID would replace that connection.
  function imageDraft(): boolean {
    const draft = llmDraft.value
    return isImageProfile(draft) || llmProfiles.value.some(item => item.id === draft.id.trim() && isImageProfile(item))
  }

  async function saveLlm(): Promise<void> {
    const profile = llmDraft.value
    const id = profile.id.trim()
    if (imageDraft()) return options.notifyError(new Error('该 ID 属于生图连接，请为聊天模型使用其他 ID。'))
    if (!id || !isSafeConfigId(id)) return options.notifyError(new Error('模型配置 ID 只能使用字母、数字、点、下划线或短横线'))
    if (!profile.name.trim() || !profile.endpoint.trim() || !profile.modelId.trim() || !Number.isInteger(profile.contextTokens) || profile.contextTokens <= 0) return options.notifyError(new Error('请填写名称、Endpoint、模型 ID 和有效的上下文大小'))
    profile.id = id
    if (!isHttpEndpoint(profile.endpoint)) return options.notifyError(new Error('Endpoint 请输入完整的 HTTP 或 HTTPS 地址'))
    const request = revision
    savingLlm.value = true
    try {
      const saved = await api.saveLlmProfile(id, profile)
      if (request !== revision) return
      const existingIndex = llmProfiles.value.findIndex(item => item.id === saved.id)
      if (existingIndex >= 0) llmProfiles.value[existingIndex] = saved
      else llmProfiles.value.push(saved)
      selectLlm(existingIndex >= 0 ? existingIndex : llmProfiles.value.length - 1)
      showLlmEditor.value = false
      ElMessage.success('模型配置已保存')
    } catch (error) {
      if (request === revision) options.notifyError(error)
    } finally {
      if (request === revision) savingLlm.value = false
    }
  }

  async function testLlm(): Promise<void> {
    if (imageDraft()) return options.notifyError(new Error('请通过 API 测试生图连接，或使用其他聊天模型 ID。'))
    if (!isHttpEndpoint(llmDraft.value.endpoint) || !llmDraft.value.modelId.trim()) {
      options.notifyError(new Error('请填写模型 ID 和有效的 HTTP 或 HTTPS Endpoint 后再测试'))
      return
    }
    const request = revision
    const draft = llmDraft.value
    testingLlm.value = true
    try {
      const result = await api.testLlmProfile(draft)
      if (request === revision && draft === llmDraft.value) llmResult.value = result
    } catch (error) {
      if (request === revision) options.notifyError(error)
    } finally {
      if (request === revision) testingLlm.value = false
    }
  }

  return { resetLlmCatalog, llmProfilesLoaded: catalog.loaded, loadingLlmProfiles: catalog.loading, llmProfiles, llmDraft, selectedLlmIndex, llmResult, testingLlm, savingLlm, showLlmEditor, isNewLlm, loadLlmProfiles, selectLlm, newLlm, editLlm, deleteLlm, saveLlm, testLlm }
}
