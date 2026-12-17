import { ElMessage } from 'element-plus'
import { computed, ref, type Ref } from 'vue'
import { api } from '../features/agents/api'
import { createDefaultMcp, useMcpSettings } from '../features/mcp/useMcpSettings'
import { createDefaultLlm, useModelSettings } from '../features/models/useModelSettings'
import { createDefaultRag, useRagSettings } from '../features/rag/useRagSettings'
import { api as skillApi } from '../features/skills/api'
import { useRuntimeSettings } from '../features/runtimes/useRuntimeSettings'
import { useSkillSettings } from '../features/skills/useSkillSettings'
import { useAgentSettings } from '../features/agents/useAgentSettings'
import { shouldFallbackAgentSelection } from '../shared/agentSelection'
import { AUTO_AGENT_ID, type AgentConfigEntity, type AgentSummary, type ConnectionMode } from '../shared/contracts/types'
import { createEmptyRagConfig } from '../shared/ragConfig'

export type SettingsPanel = 'gateway' | 'health' | 'runtime' | 'llm' | 'mcp' | 'skill' | 'agent' | 'role-access' | 'rag'

interface SettingsOptions {
  agents: Ref<AgentSummary[]>
  selectedAgentId: Ref<string>
  selectedRuntimeId?: Ref<string>
  selectedLlmProfileId: Ref<string>
  connectionMode: Ref<ConnectionMode>
  routerUrl: Ref<string>
  engineUrl: Ref<string>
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
  const showSettings = ref(!(options.connectionMode.value === 'router' ? options.routerUrl.value : options.engineUrl.value))

  const activeSettings = ref<SettingsPanel>('gateway')

  const refreshingAgents = ref(false)

  const refreshingCatalog = ref(false)

  const config = ref<AgentConfigEntity | null>(null)

  const { llmProfiles, llmDraft, selectedLlmIndex, llmResult, testingLlm, savingLlm, showLlmEditor, isNewLlm, loadLlmProfiles, selectLlm, newLlm, editLlm, deleteLlm, saveLlm, testLlm } = useModelSettings({ selectedLlmProfileId: options.selectedLlmProfileId, notifyError: options.notifyError })
  const mcp = useMcpSettings({ agentId: () => config.value?.agentId, agents: options.agents, notifyError: options.notifyError })
  const skill = useSkillSettings({ agentId: () => config.value?.agentId, agents: options.agents, notifyError: options.notifyError })
  const rag = useRagSettings({
    selectedAgentId: options.selectedAgentId, config, agents: options.agents,
    switchToAgent, notifyError: options.notifyError,
  })

  const { savingConfig, showAgentEditor, isNewAgent, createAgent, editAgent, saveConfig } = useAgentSettings({
    config, agents: options.agents, selectedAgentId: options.selectedAgentId, notifyError: options.notifyError,
    switchSelectedAgent, loadConfig,
    syncCapabilityDrafts: syncCapabilityDraftsToAgent,
  })

  // 只有 RAG 仍内嵌在 Agent 配置里，随「保存 Agent 配置」一起持久化。
  function syncCapabilityDraftsToAgent(): void {
    if (!config.value) return
    const current = config.value.config.rag || createEmptyRagConfig()
    config.value.config.rag = {
      ...current,
      enabledRagInstanceIds: [...current.enabledRagInstanceIds],
      instances: rag.ragInstances.value.map(item => ({ ...item })),
    }
  }

  // 归属功能之前内嵌在 Agent 配置里的 MCP/Skill 定义：只能原样保留（Skill 可移除），不能调整归属。
  const legacyInlineMcpServers = computed(() => config.value?.config.mcp?.servers ?? [])
  const legacyInlineSkills = computed(() => (config.value?.config.skills.instances ?? [])
    .filter(item => !skill.skillCatalog.value.some(item2 => item2.skillId.toLowerCase() === item.skillId.toLowerCase())))

  async function removeLegacySkill(skillId: string): Promise<void> {
    const agentId = config.value?.agentId
    if (!agentId) return
    try {
      await skillApi.deleteSkillPackage(agentId, skillId)
      await loadConfig(agentId)
      ElMessage.success('已移除内嵌 Skill')
    } catch (error) {
      options.notifyError(error)
    }
  }

  async function refreshAgents(showSuccess = true): Promise<void> {
    refreshingAgents.value = true
    try {
      const refreshed = await api.listAgents()
      options.agents.value = refreshed
      if (shouldFallbackAgentSelection(options.connectionMode.value, options.selectedAgentId.value, refreshed)) {
        switchSelectedAgent(refreshed[0]?.agentId || '')
      }
      if (options.selectedAgentId.value && options.selectedAgentId.value !== AUTO_AGENT_ID && activeSettings.value === 'agent') {
        await loadConfig()
      }
      if (showSuccess) ElMessage.success('Agent 列表已刷新')
    } catch (error) {
      options.notifyError(error)
    } finally {
      refreshingAgents.value = false
    }
  }

  async function refreshCatalog(): Promise<void> {
    refreshingCatalog.value = true
    try {
      await Promise.all([refreshAgents(false), loadLlmProfiles()])
      ElMessage.success('Agent 和模型列表已刷新')
    } finally {
      refreshingCatalog.value = false
    }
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
        mcp.loadMcpProfiles(),
        skill.loadSkillCatalog(),
        rag.loadRagInstances(),
      ])
      if (requestId !== loadConfigRequestSeq) return false
      config.value = loadedConfig
      const enabledRagInstanceIds = new Set(config.value.config.rag?.enabledRagInstanceIds || [])
      rag.ragInstances.value = (config.value.config.rag?.instances || []).map(item => ({ ...item, enabled: enabledRagInstanceIds.size ? enabledRagInstanceIds.has(item.id) : item.enabled }))
      rag.selectedRagIndex.value = rag.ragInstances.value.length ? 0 : -1
      if (rag.selectedRagIndex.value >= 0) rag.selectRag(rag.selectedRagIndex.value)
      return true
    } catch (error) {
      if (requestId === loadConfigRequestSeq) options.notifyError(error)
      return false
    }
  }

  function handleAgentChange(): void {
    loadConfigRequestSeq++
    config.value = null
    mcp.mcpServers.value = []
    mcp.showMcpPicker.value = false
    mcp.showMcpOwnership.value = false
    mcp.mcpOwnershipTarget.value = null
    skill.skillCatalog.value = []
    skill.showSkillPicker.value = false
    skill.showSkillOwnership.value = false
    skill.skillOwnershipTarget.value = null
    rag.ragInstances.value = []
    rag.allRagInstances.value = []
    rag.selectedRagIndex.value = -1
  }

  /** 切换选中的 Agent，并清掉上一个 Agent 遗留的能力草稿。 */
  function switchSelectedAgent(agentId: string): void {
    options.selectedAgentId.value = agentId
    handleAgentChange()
  }

  function selectAgent(agentId: string): void {
    if (options.selectedAgentId.value === agentId) return
    switchSelectedAgent(agentId)
    void loadConfig()
  }

  // 切到指定 Agent 并加载它的配置；同一个 Agent 也会重新加载，保证编辑器拿到最新内容。
  async function switchToAgent(agentId: string): Promise<boolean> {
    if (options.selectedAgentId.value !== agentId) switchSelectedAgent(agentId)
    return loadConfig(agentId)
  }

  // Panel lazy load: fetch the data a panel needs when it is opened or selected.
  function loadPanelData(panel: string | number): void {
    if (panel === 'llm') void loadLlmProfiles()
    if (panel === 'mcp') void mcp.loadMcpProfiles()
    if (panel === 'skill') void skill.loadSkillCatalog()
    if (panel === 'agent') {
      void loadLlmProfiles()
      void loadConfig()
    }
    if (panel === 'rag') {
      void loadConfig()
      void rag.loadRagInstances()
    }
  }

  function openSettings(panel: SettingsPanel): void {
    activeSettings.value = panel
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
    await Promise.all([loadLlmProfiles(), createAgent(), mcp.loadMcpProfiles(), skill.loadSkillCatalog()])
  }

  function resetSettings(): void {
    runtimeSettings.reset()
    handleAgentChange()
    llmDraft.value = createDefaultLlm()
    llmProfiles.value = []
    mcp.mcpDraft.value = createDefaultMcp()
    rag.ragDraft.value = createDefaultRag()
    llmResult.value = null
    rag.ragResult.value = null
    showAgentEditor.value = false
    showLlmEditor.value = false
    mcp.showMcpEditor.value = false
    mcp.clearMcpTest()
    rag.showRagEditor.value = false
  }

  return {
    runtimeSettings,
    showSettings,
    activeSettings,
    refreshingAgents,
    refreshingCatalog,
    config,
    llmProfiles, llmDraft, selectedLlmIndex, llmResult, testingLlm, savingLlm, showLlmEditor, isNewLlm,
    ...mcp,
    ...skill,
    ...rag,
    legacyInlineMcpServers,
    legacyInlineSkills,
    removeLegacySkill,
    savingConfig,
    showAgentEditor,
    isNewAgent,
    loadLlmProfiles, selectLlm, newLlm, editLlm, deleteLlm, saveLlm, testLlm,
    refreshAgents, refreshCatalog, loadConfig, switchToAgent,
    editAgent: editAgentWithCatalog,
    createAgent: createAgentWithCatalog,
    saveConfig, handleAgentChange, selectAgent, openSettings, handleSettingsTabChange, resetSettings,
  }
}
