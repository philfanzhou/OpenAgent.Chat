import { createCatalogLoader } from '../shared/catalogLoader'
import { isDialogDismiss } from '../shared/dialogDismiss'
import { ElMessage, ElMessageBox } from 'element-plus'
import { computed, ref, type Ref } from 'vue'
import { api } from '../features/agents/api'
import { api as authApi } from '../features/auth/api'
import { api as diagnostics } from '../features/diagnostics/api'
import { createDefaultMcp, useMcpSettings } from '../features/mcp/useMcpSettings'
import { createDefaultLlm, useModelSettings } from '../features/models/useModelSettings'
import { createDefaultRag, useRagSettings } from '../features/rag/useRagSettings'
import { api as skillApi } from '../features/skills/api'
import { useRuntimeSettings } from '../features/runtimes/useRuntimeSettings'
import { useSkillSettings } from '../features/skills/useSkillSettings'
import { useAgentSettings } from '../features/agents/useAgentSettings'
import { shouldFallbackAgentSelection } from '../shared/agentSelection'
import { isGenericResource, ownsResource } from '../shared/agentOwnership'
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
 * MCP 和 Skill 的归属保存在资源自身上，由各 feature 即时保存；这里不再把它们写回
 * Agent 配置。Agent 配置里的旧绑定列表原样回传，保证尚未归类的资源继续按旧绑定生效。
 */
export function useSettings(options: SettingsOptions) {
  const runtimeSettings = useRuntimeSettings(options.selectedRuntimeId ?? ref(''), options.notifyError)
  const showSettings = ref(false)

  const activeSettings = ref<SettingsPanel>('gateway')

  const agentCatalog = createCatalogLoader(options.agents, () => api.listAgents(), options.notifyError)
  const refreshingAgents = agentCatalog.loading

  const config = ref<AgentConfigEntity | null>(null)

  const { resetLlmCatalog, llmProfilesLoaded, llmProfiles, llmDraft, selectedLlmIndex, llmResult, testingLlm, savingLlm, showLlmEditor, isNewLlm, loadLlmProfiles, selectLlm, newLlm, editLlm, deleteLlm, saveLlm, testLlm } = useModelSettings({ notifyError: options.notifyError })
  const mcp = useMcpSettings({ agentId: () => config.value?.agentId, agents: options.agents, notifyError: options.notifyError })
  const skill = useSkillSettings({ agentId: () => config.value?.agentId, agents: options.agents, notifyError: options.notifyError })
  const rag = useRagSettings({
    selectedAgentId: options.selectedAgentId, config, agents: options.agents,
    notifyError: options.notifyError,
  })

  const { savingConfig, showAgentEditor, isNewAgent, createAgent, editAgent, saveConfig } = useAgentSettings({
    config, agents: options.agents, notifyError: options.notifyError,
    clearEditor: handleAgentChange, loadConfig,
  })

  // 归属功能之前内嵌在 Agent 配置里的 MCP/Skill 定义：只能原样保留（Skill 可移除），不能调整归属。
  const legacyInlineMcpServers = computed(() => (config.value?.config.mcp?.servers ?? [])
    .filter(server => isGenericResource(server) || ownsResource(server, mcp.currentAgentId.value)))
  const legacyInlineSkills = computed(() => (config.value?.config.skills.instances ?? [])
    .filter(item => !skill.skillCatalog.value.some(item2 => item2.skillId.toLowerCase() === item.skillId.toLowerCase())))

  const deletingSkill = ref(false)
  async function removeLegacySkill(skillId: string): Promise<void> {
    const draft = config.value
    const canDelete = () => skill.skillCatalogLoaded.value && legacyInlineSkills.value.some(item => item.skillId === skillId)
    if (!draft?.agentId || deletingSkill.value || !canDelete()) return
    deletingSkill.value = true
    try {
      await ElMessageBox.confirm(`将立即删除「${draft.name || draft.agentId}」的内嵌 Skill「${skillId}」及其包文件。此操作无法撤销。`, '删除内嵌 Skill', { type: 'warning', confirmButtonText: '删除' })
      if (config.value !== draft || !canDelete()) return
      await skillApi.deleteSkillPackage(draft.agentId, skillId)
      if (config.value === draft) await loadConfig(draft.agentId)
      ElMessage.success('已删除内嵌 Skill')
    } catch (error) {
      if (!isDialogDismiss(error)) options.notifyError(error)
    } finally {
      deletingSkill.value = false
    }
  }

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

  async function loadConfig(agentId = options.selectedAgentId.value): Promise<boolean> {
    if (!agentId || agentId === AUTO_AGENT_ID) return false
    const requestId = ++loadConfigRequestSeq
    try {
      const [loadedConfig] = await Promise.all([
        api.getAgentConfig(agentId),
        mcp.loadMcpProfiles(agentId),
        skill.loadSkillCatalog(),
        rag.loadRagInstances(),
      ])
      if (requestId !== loadConfigRequestSeq) return false
      if (!loadedConfig?.config) throw new Error('未获取到 Agent 配置，请刷新后重试。')
      config.value = loadedConfig
      return true
    } catch (error) {
      if (requestId === loadConfigRequestSeq) options.notifyError(error)
      return false
    }
  }

  function handleAgentChange(): void {
    loadConfigRequestSeq++
    config.value = null
    mcp.resetMcpCatalog()
    mcp.showMcpPicker.value = false
    skill.resetSkillCatalog()
    skill.showSkillPicker.value = false
    rag.resetRagCatalog()
    rag.selectedRagIndex.value = -1
  }

  async function switchToAgent(agentId: string): Promise<boolean> {
    handleAgentChange()
    return loadConfig(agentId)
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
    await Promise.all([loadLlmProfiles(), createAgent(), skill.loadSkillCatalog(), rag.loadRagInstances()])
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
    config,
    resetLlmCatalog, llmProfilesLoaded, llmProfiles, llmDraft, selectedLlmIndex, llmResult, testingLlm, savingLlm, showLlmEditor, isNewLlm,
    ...mcp,
    ...skill,
    ...rag,
    legacyInlineMcpServers,
    legacyInlineSkills,
    removeLegacySkill, deletingSkill,
    savingConfig,
    showAgentEditor,
    isNewAgent,
    loadLlmProfiles, selectLlm, newLlm, editLlm, deleteLlm, saveLlm, testLlm,
    refreshAgents, refreshAccess, refreshPermissions, loadConfig, switchToAgent,
    editAgent: editAgentWithCatalog,
    createAgent: createAgentWithCatalog,
    saveConfig, handleAgentChange, openSettings, handleSettingsTabChange, resetSettings,
  }
}
