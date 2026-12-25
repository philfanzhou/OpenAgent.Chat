import { createCatalogLoader } from '../shared/catalogLoader'
import { useAgentResources } from './useAgentResources'
import { ElMessage } from 'element-plus'
import { ref, type Ref } from 'vue'
import { api } from '../features/agents/api'
import { api as authApi } from '../features/auth/api'
import { api as diagnostics } from '../features/diagnostics/api'
import { createDefaultMcp, useMcpSettings } from '../features/mcp/useMcpSettings'
import { createDefaultLlm, isImageProfile, useModelSettings } from '../features/models/useModelSettings'
import { createDefaultRag, useRagSettings } from '../features/rag/useRagSettings'
import { useRuntimeSettings } from '../features/runtimes/useRuntimeSettings'
import { useSkillSettings } from '../features/skills/useSkillSettings'
import { useAgentSettings } from '../features/agents/useAgentSettings'
import { shouldFallbackAgentSelection } from '../shared/agentSelection'
import { AUTO_AGENT_ID, type AgentConfigEntity, type AgentSummary, type CurrentUserContext } from '../shared/contracts/types'

export type SettingsPanel = 'gateway' | 'health' | 'runtime' | 'llm' | 'mcp' | 'skill' | 'agent' | 'role-access' | 'rag'

interface SettingsOptions {
  currentUser: Ref<CurrentUserContext | null>
  onAgentFallback: () => void
  refreshWorkspace?: () => Promise<void>
  agents: Ref<AgentSummary[]>
  selectedAgentId: Ref<string>
  selectedRuntimeId?: Ref<string>
  notifyError: (error: unknown) => void
}

/**
 * Settings panel state: wires the per-feature settings composables, loads and
 * saves Agent configs, and manages panel and editor visibility.
 *
 * 选用清单和 Agent 配置一次保存。可用范围仅在资源页面维护。
 */
export function useSettings(options: SettingsOptions) {
  const runtimeSettings = useRuntimeSettings(options.selectedRuntimeId ?? ref(''), options.notifyError)
  const showSettings = ref(false)

  const activeSettings = ref<SettingsPanel>('gateway')

  const agentCatalog = createCatalogLoader(options.agents, () => api.listAgents(), options.notifyError)
  const refreshingAgents = agentCatalog.loading

  const config = ref<AgentConfigEntity | null>(null)

  const { resetLlmCatalog, llmProfilesLoaded, loadingLlmProfiles, llmProfiles, llmDraft, selectedLlmIndex, llmResult, testingLlm, savingLlm, showLlmEditor, isNewLlm, loadLlmProfiles, selectLlm, newLlm, editLlm, deleteLlm, saveLlm, testLlm } = useModelSettings({ notifyError: options.notifyError })
  const mcp = useMcpSettings({ agents: options.agents, notifyError: options.notifyError })
  const skill = useSkillSettings({ agents: options.agents, notifyError: options.notifyError })
  const rag = useRagSettings({
    selectedAgentId: options.selectedAgentId, agents: options.agents,
    notifyError: options.notifyError,
  })

  const selection = useAgentResources({
    config, skillCatalog: skill.skillCatalog, mcpServers: mcp.mcpServers, allRagInstances: rag.allRagInstances,
  })
  const { savingConfig, showAgentEditor, isNewAgent, createAgent, editAgent, saveConfig } = useAgentSettings({
    config, agents: options.agents, notifyError: options.notifyError,
    clearEditor: handleAgentChange, loadConfig,
    prepareConfig(draft) {
      const prepared = selection.prepareConfig(draft)
      const openCode = prepared.config.openCode
      if (!openCode) return prepared
      if (llmProfiles.value.some(item => item.id === openCode.defaultLlmProfileId && isImageProfile(item))) {
        throw new Error('生图连接不能作为默认聊天模型，请重新选择或清空。')
      }
      // Image bindings are managed separately. Omitting them keeps the server's current bindings.
      if (!('imageModels' in openCode)) return prepared
      const { imageModels: _, ...chat } = openCode
      return { ...prepared, config: { ...prepared.config, openCode: chat } }
    },
  })

  async function refreshAgents(showSuccess = true): Promise<void> {
    await agentCatalog.load(() => {
      if (shouldFallbackAgentSelection(options.selectedAgentId.value, options.agents.value)) {
        options.selectedAgentId.value = options.agents.value[0]?.agentId || AUTO_AGENT_ID
        options.onAgentFallback()
      }
      if (showSuccess) ElMessage.success('Agent 列表已刷新')
    })
  }

  // 并发加载守卫：快速切换 Agent/打开设置时，迟到的旧响应不得覆盖新选择，
  // 否则编辑器会显示旧 Agent 的配置并可能把旧配置保存到错误的 agentId 上。
  let loadConfigRequestSeq = 0
  const loadingAgentId = ref('')

  async function loadConfig(agentId = options.selectedAgentId.value): Promise<boolean> {
    if (!agentId || agentId === AUTO_AGENT_ID) return false
    const requestId = ++loadConfigRequestSeq
    loadingAgentId.value = agentId
    try {
      const [loadedConfig, mcpLoaded, skillLoaded, ragLoaded] = await Promise.all([
        api.getAgentConfig(agentId),
        mcp.loadMcpProfiles(agentId),
        skill.loadSkillCatalog(agentId),
        rag.loadRagInstances(agentId),
      ])
      if (requestId !== loadConfigRequestSeq) return false
      if (!loadedConfig?.config) throw new Error('未获取到 Agent 配置，请刷新后重试。')
      // 目录失败时仍允许编辑基础信息，但不能用残缺的候选项替换这类资源的清单。
      selection.unavailable.value = []
      if (!skillLoaded) selection.unavailable.value.push('Skill')
      if (!mcpLoaded) selection.unavailable.value.push('MCP')
      if (!ragLoaded) selection.unavailable.value.push('RAG')
      config.value = loadedConfig
      return true
    } catch (error) {
      if (requestId === loadConfigRequestSeq) options.notifyError(error)
      return false
    } finally {
      if (requestId === loadConfigRequestSeq) loadingAgentId.value = ''
    }
  }

  function handleAgentChange(): void {
    loadConfigRequestSeq++
    loadingAgentId.value = ''
    config.value = null
    selection.unavailable.value = []
    mcp.resetMcpCatalog()
    skill.resetSkillCatalog()
    rag.resetRagCatalog()
    rag.selectedRagIndex.value = -1
  }

  // Permission changes outlive the dialog. Reopening it must not lose a pending reload.
  let accessRequest = 0
  let accessChanged = false
  async function refreshPermissions(forceReload = false): Promise<void> {
    const previous = options.currentUser.value
    if (!previous) return
    const request = ++accessRequest
    accessChanged ||= forceReload
    try {
      const user = await authApi.getCurrentUser()
      if (request !== accessRequest || options.currentUser.value !== previous ||
          user.tenantId !== previous.tenantId || user.userId !== previous.userId) return
      options.currentUser.value = user
      const allowed = ['gateway', 'health'].includes(activeSettings.value) ||
        (activeSettings.value === 'role-access' ? user.canManageAgentRoles : user.canManageSettings)
      if (!allowed) activeSettings.value = 'gateway'
      if (accessChanged || user.canManageSettings !== previous.canManageSettings ||
          user.canManageAgentRoles !== previous.canManageAgentRoles) await refreshAccess()
    } catch (error) {
      if (request !== accessRequest || options.currentUser.value !== previous) return
      activeSettings.value = 'gateway'
      options.notifyError(error)
    }
  }

  async function refreshAccess(): Promise<void> {
    resetSettings()
    await (options.refreshWorkspace?.() ?? refreshAgents(false))
  }

  // Panel lazy load: fetch the data a panel needs when it is opened or selected.
  function loadPanelData(panel: string | number): void {
    if (panel === 'llm') void loadLlmProfiles()
    if (panel === 'mcp') void mcp.loadMcpProfiles()
    if (panel === 'skill') void skill.loadSkillCatalog()
    if (panel === 'agent') {
      void loadLlmProfiles()
      void refreshAgents(false)
    }
    if (panel === 'rag') void rag.loadRagInstances()
  }

  function openSettings(panel: SettingsPanel): void {
    activeSettings.value = panel
    if (!showSettings.value) void refreshPermissions()
    showSettings.value = true
    loadPanelData(panel)
  }

  function handleSettingsTabChange(name: string | number): void {
    if (name === 'runtime') void runtimeSettings.load()
    loadPanelData(name)
  }

  // 打开 Agent 编辑器前备好模型列表（默认模型下拉）与可见的 MCP/Skill 目录。
  async function editAgentWithCatalog(agentId: string): Promise<void> {
    // 模型列表与配置一起就绪，默认模型下拉打开时才有完整选项（能判断默认模型是否已失效）。
    await Promise.all([loadLlmProfiles(), editAgent(agentId)])
  }

  async function createAgentWithCatalog(): Promise<void> {
    await Promise.all([loadLlmProfiles(), createAgent()])
  }

  async function testHealth(path: '/health' | '/ready'): Promise<void> {
    try {
      await diagnostics.health(path)
      ElMessage.success(path === '/health' ? 'Live 健康检查通过' : 'Ready 健康检查通过')
    } catch (error) {
      options.notifyError(error)
    }
  }

  function resetSettings(): void {
    accessRequest++
    accessChanged = false
    agentCatalog.reset()
    runtimeSettings.reset()
    handleAgentChange()
    llmDraft.value = createDefaultLlm()
    resetLlmCatalog()
    mcp.mcpDraft.value = createDefaultMcp()
    rag.ragDraft.value = createDefaultRag()
    llmResult.value = null
    rag.ragResult.value = null
    showAgentEditor.value = false
    showLlmEditor.value = false
    mcp.showMcpEditor.value = false
    mcp.clearMcpTest()
    rag.showRagEditor.value = false
    skill.showSkillTextEditor.value = false
  }

  return {
    runtimeSettings,
    testHealth,
    showSettings,
    activeSettings,
    refreshingAgents,
    loadingAgentId,
    loadingLlmProfiles,
    config,
    resetLlmCatalog, llmProfilesLoaded, llmProfiles, llmDraft, selectedLlmIndex, llmResult, testingLlm, savingLlm, showLlmEditor, isNewLlm,
    ...mcp,
    ...skill,
    ...rag,
    selection,
    savingConfig,
    showAgentEditor,
    isNewAgent,
    loadLlmProfiles, selectLlm, newLlm, editLlm, deleteLlm, saveLlm, testLlm,
    refreshAgents, refreshAccess, refreshPermissions, loadConfig,
    editAgent: editAgentWithCatalog,
    createAgent: createAgentWithCatalog,
    saveConfig, handleAgentChange, openSettings, handleSettingsTabChange, resetSettings,
  }
}
