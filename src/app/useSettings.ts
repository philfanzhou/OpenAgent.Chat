import { ElMessage } from 'element-plus'
import { ref, type Ref } from 'vue'
import { api } from '../features/agents/api'
import { api as mcpApi } from '../features/mcp/api'
import { createDefaultMcp, useMcpSettings } from '../features/mcp/useMcpSettings'
import { createDefaultLlm, useModelSettings } from '../features/models/useModelSettings'
import { createDefaultRag, useRagSettings } from '../features/rag/useRagSettings'
import { api as skillApi } from '../features/skills/api'
import { useRuntimeSettings } from '../features/runtimes/useRuntimeSettings'
import { useSkillSettings } from '../features/skills/useSkillSettings'
import { useAgentSettings } from '../features/agents/useAgentSettings'
import { shouldFallbackAgentSelection } from '../shared/agentSelection'
import { AUTO_AGENT_ID, type AgentConfigEntity, type AgentSummary, type ConnectionMode, type McpServerConfig, type SkillCatalogItem } from '../shared/contracts/types'
import { createEmptyRagConfig } from '../shared/ragConfig'

export type SettingsPanel = 'gateway' | 'health' | 'runtime' | 'llm' | 'mcp' | 'skill' | 'agent' | 'rag' | 'role-access'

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
 */
export function useSettings(options: SettingsOptions) {
  const runtimeSettings = useRuntimeSettings(options.selectedRuntimeId ?? ref(''), options.notifyError)
  const showSettings = ref(!(options.connectionMode.value === 'router' ? options.routerUrl.value : options.engineUrl.value))

  const activeSettings = ref<SettingsPanel>('gateway')

  const refreshingAgents = ref(false)

  const refreshingCatalog = ref(false)

  const config = ref<AgentConfigEntity | null>(null)

  const { llmProfiles, llmDraft, selectedLlmIndex, llmResult, testingLlm, savingLlm, showLlmEditor, isNewLlm, loadLlmProfiles, selectLlm, newLlm, editLlm, deleteLlm, saveLlm, testLlm } = useModelSettings({ selectedLlmProfileId: options.selectedLlmProfileId, notifyError: options.notifyError })
  const { showMcpEditor, mcpDraft, mcpServers, agentMcpIds, showMcpBindingPicker, mcpBindingOptions, loadingMcpBindingOptions, selectedMcpIndex, boundMcpServers, testingMcp, mcpTestResult, mcpTestTarget, clearMcpTest, testMcp, testMcpRow, toggleMcpBinding, openMcpBindingPicker, removeMcpBinding, loadMcpProfiles, selectMcp, newMcp, removeMcp, saveMcp } = useMcpSettings({ agentId: () => config.value?.agentId, notifyError: options.notifyError })
  const { uploadingSkill, skillPackageInput, showSkillTextEditor, skillMarkdownDraft, skillEditorMode, skillEditorName, skillEditorDescription, skillEditorInstructions, editingSkillId, showSkillBindingPicker, skillBindingOptions, loadingSkillBindingOptions, skillCatalog, skillDraft, boundSkills, isSkillEnabled, toggleSkillBinding, openSkillBindingPicker, removeSkillBinding, loadSkillCatalog, chooseSkillPackage, openSkillTextEditor, switchSkillEditorMode, editSkill, uploadSkillPackage, deleteSkillCatalog, saveTextSkill } = useSkillSettings({ notifyError: options.notifyError })
  const { testingRag, showRagEditor, ragDraft, ragInstances, selectedRagIndex, ragResult, ragEnabledText, isRagEnabled, toggleRagBinding, selectRag, newRag, editRag, saveRag, deleteRag, testRag, testRagRow } = useRagSettings({ selectedAgentId: options.selectedAgentId, config, notifyError: options.notifyError })

  const { savingConfig, showAgentEditor, isNewAgent, createAgent, editAgent, saveConfig } = useAgentSettings({
    config, agents: options.agents, selectedAgentId: options.selectedAgentId, notifyError: options.notifyError,
    switchSelectedAgent, loadConfig, syncCapabilityDrafts: syncCapabilityDraftsToAgent,
  })

  function syncCapabilityDraftsToAgent(): void {
    if (!config.value) return
    config.value.config.mcp = {
      enabledServerIds: [...agentMcpIds.value],
      servers: [],
    }
    const catalogIds = new Set(skillCatalog.value.map(item => item.skillId.toLowerCase()))
    config.value.config.skills = {
      enabledSkills: [...skillDraft.value.enabledSkills],
      // Keep only legacy inline instances; catalog Skills are bound by ID.
      instances: skillDraft.value.instances
        .filter(item => !catalogIds.has(item.skillId.toLowerCase()))
        .map(item => ({ ...item })),
    }
    config.value.config.rag = {
      ...(config.value.config.rag || createEmptyRagConfig()),
      enabledRagInstanceIds: [...(config.value.config.rag?.enabledRagInstanceIds || [])],
      instances: ragInstances.value.map(item => ({ ...item })),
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
      const loadedConfig = await api.getAgentConfig(agentId)
      if (requestId !== loadConfigRequestSeq) return false
      if (!loadedConfig?.config) {
        throw new Error('未获取到 Agent 配置，请刷新后重试。')
      }
      const legacyServers = loadedConfig.config.mcp?.servers || []
      const mcpIds: string[] = []
      for (const id of [...(loadedConfig.config.mcp?.enabledServerIds || []), ...legacyServers.map(server => server.name)]) {
        if (!mcpIds.some(existing => existing.toLowerCase() === id.toLowerCase())) mcpIds.push(id)
      }
      const [selectedMcps, selectedSkills] = await Promise.all([
        Promise.all(mcpIds.map(id => mcpApi.getMcpProfile(id).catch(() => null))),
        Promise.all(loadedConfig.config.skills.enabledSkills.map(id => skillApi.getSkill(id).catch(() => null))),
      ])
      if (requestId !== loadConfigRequestSeq) return false
      config.value = loadedConfig
      mcpServers.value = selectedMcps.filter((item): item is McpServerConfig => item !== null)
      skillCatalog.value = selectedSkills.filter((item): item is SkillCatalogItem => item !== null)
      agentMcpIds.value = mcpIds
      for (const legacy of legacyServers) {
        if (!mcpServers.value.some(item => item.name.toLowerCase() === legacy.name.toLowerCase())) mcpServers.value.push(legacy)
      }
      skillDraft.value = {
        enabledSkills: [...config.value.config.skills.enabledSkills],
        instances: [...skillCatalog.value, ...config.value.config.skills.instances.filter(item => !skillCatalog.value.some(catalog => catalog.skillId.toLowerCase() === item.skillId.toLowerCase()))]
          .map(item => ({ ...item, enabled: config.value?.config.skills.enabledSkills.includes(item.skillId) ?? item.enabled })),
      }
      const enabledRagInstanceIds = new Set(config.value.config.rag?.enabledRagInstanceIds || [])
      ragInstances.value = (config.value.config.rag?.instances || []).map(item => ({ ...item, enabled: enabledRagInstanceIds.size ? enabledRagInstanceIds.has(item.id) : item.enabled }))
      selectedRagIndex.value = ragInstances.value.length ? 0 : -1
      if (selectedRagIndex.value >= 0) selectRag(selectedRagIndex.value)
      return true
    } catch (error) {
      if (requestId === loadConfigRequestSeq) options.notifyError(error)
      return false
    }
  }

  function handleAgentChange(): void {
    loadConfigRequestSeq++
    config.value = null
    agentMcpIds.value = []
    mcpServers.value = []
    mcpBindingOptions.value = []
    selectedMcpIndex.value = -1
    skillBindingOptions.value = []
    skillDraft.value = { enabledSkills: [], instances: [] }
    ragInstances.value = []
    selectedRagIndex.value = -1
  }

  /** 切换选中的 Agent，并清掉上一个 Agent 遗留的能力绑定草稿。 */
  function switchSelectedAgent(agentId: string): void {
    options.selectedAgentId.value = agentId
    handleAgentChange()
  }

  function selectAgent(agentId: string): void {
    if (options.selectedAgentId.value === agentId) return
    switchSelectedAgent(agentId)
    void loadConfig()
  }

  // Panel lazy load: fetch the data a panel needs when it is opened or selected.
  function loadPanelData(panel: string | number): void {
    if (panel === 'llm') void loadLlmProfiles()
    if (panel === 'mcp') void loadMcpProfiles()
    if (panel === 'skill') void loadSkillCatalog()
    if (panel === 'agent') {
      void loadConfig()
    }
    if (panel === 'rag') void loadConfig()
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

  function resetSettings(): void {
    runtimeSettings.reset()
    handleAgentChange()
    llmDraft.value = createDefaultLlm()
    llmProfiles.value = []
    mcpDraft.value = createDefaultMcp()
    ragDraft.value = createDefaultRag()
    llmResult.value = null
    ragResult.value = null
    showAgentEditor.value = false
    showLlmEditor.value = false
    showMcpEditor.value = false
    clearMcpTest()
    showRagEditor.value = false
  }

  return {
    runtimeSettings,
    showSettings,
    activeSettings,
    savingConfig,
    refreshingAgents,
    refreshingCatalog,
    uploadingSkill,
    testingRag,
    config,
    showAgentEditor,
    isNewAgent,
    showMcpEditor,
    showRagEditor,
    mcpDraft,
    mcpServers,
    agentMcpIds,
    showMcpBindingPicker,
    mcpBindingOptions,
    loadingMcpBindingOptions,
    selectedMcpIndex,
    skillPackageInput,
    showSkillTextEditor,
    skillMarkdownDraft,
    skillEditorMode,
    skillEditorName,
    skillEditorDescription,
    skillEditorInstructions,
    editingSkillId,
    showSkillBindingPicker,
    skillBindingOptions,
    loadingSkillBindingOptions,
    skillCatalog,
    skillDraft,
    ragDraft,
    ragInstances,
    selectedRagIndex,
    ragResult,
    llmProfiles,
    llmDraft,
    selectedLlmIndex,
    llmResult,
    testingLlm,
    savingLlm,
    showLlmEditor,
    isNewLlm,
    testingMcp,
    mcpTestResult,
    mcpTestTarget,
    boundMcpServers,
    boundSkills,
    ragEnabledText,
    isSkillEnabled,
    toggleSkillBinding,
    toggleMcpBinding,
    openMcpBindingPicker,
    openSkillBindingPicker,
    removeMcpBinding,
    removeSkillBinding,
    isRagEnabled,
    toggleRagBinding,
    loadLlmProfiles,
    loadMcpProfiles,
    loadSkillCatalog,
    selectLlm,
    newLlm,
    editLlm,
    deleteLlm,
    saveLlm,
    testLlm,
    refreshAgents,
    refreshCatalog,
    loadConfig,
    selectMcp,
    newMcp,
    removeMcp,
    editAgent,
    chooseSkillPackage,
    openSkillTextEditor,
    switchSkillEditorMode,
    editSkill,
    uploadSkillPackage,
    deleteSkillCatalog,
    saveTextSkill,
    selectRag,
    newRag,
    editRag,
    saveRag,
    deleteRag,
    testRag,
    testRagRow,
    createAgent,
    saveConfig,
    testMcp,
    testMcpRow,
    clearMcpTest,
    saveMcp,
    handleAgentChange,
    selectAgent,
    openSettings,
    handleSettingsTabChange,
    resetSettings,
  }

}
