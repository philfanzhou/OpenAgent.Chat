import { ElMessage, ElMessageBox } from 'element-plus'
import { computed, ref, type Ref } from 'vue'
import type { AgentSummary, McpConnectionTestResult, McpServerConfig } from '../../shared/contracts/types'
import { isGenericResource, ownsResource } from '../../shared/agentOwnership'
import { isDialogDismiss } from '../../shared/dialogDismiss'
import { api } from './api'
import { mcpLegacyNameIssue, mcpNameIssue } from './mcpServerName'

/**
 * Create a blank MCP server profile draft with the default connection settings.
 * New servers are generic until an Agent claims them.
 */
export function createDefaultMcp(): McpServerConfig {
  return { name: '', url: '', type: 'Http', protocolVersion: null, agentIds: [] }
}

/** MCP server names are compared case-insensitively: bindings and profiles can differ in case. */
function isSameServerName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

interface SettingsOptions {
  /** 设置页正在编辑的 Agent；Agent 编辑器里的归属操作以它为准。 */
  agentId: () => string | undefined
  agents: Ref<AgentSummary[]>
  notifyError: (error: unknown) => void
}

/**
 * MCP server settings state: loads the servers visible to the current user,
 * keeps the editor draft, manages Agent ownership, and runs connection tests
 * with stale-result guarding.
 *
 * Ownership lives on the server, not in the Agent configuration: generic servers
 * (empty agentIds) are available to every Agent, owned servers only to theirs,
 * and unassigned servers (null) to none. Every ownership change is saved at once.
 */
export function useMcpSettings(options: SettingsOptions) {
  const showMcpEditor = ref(false)

  const mcpDraft = ref<McpServerConfig>(createDefaultMcp())

  const mcpServers = ref<McpServerConfig[]>([])

  const showMcpPicker = ref(false)

  const loadingMcpPicker = ref(false)

  const showMcpOwnership = ref(false)

  const mcpOwnershipTarget = ref<McpServerConfig | null>(null)

  const selectedMcpIndex = ref(-1)
  const testingMcp = ref(false)
  const mcpTestResult = ref<McpConnectionTestResult | null>(null)
  const mcpTestTarget = ref<McpServerConfig | null>(null)
  let mcpTestSequence = 0

  const currentAgentId = computed(() => options.agentId() ?? '')

  // 名称带 mcp 前缀：app 层会把各 feature 的返回值展开进同一个对象。
  const ownedMcpServers = computed(() => mcpServers.value.filter(server => ownsResource(server, currentAgentId.value)))

  const genericServers = computed(() => mcpServers.value.filter(isGenericResource))

  // 通用、未归类和归属其他 Agent 的 server 都可以共享给当前 Agent。
  const mcpPickerOptions = computed(() => mcpServers.value.filter(server => !ownsResource(server, currentAgentId.value)))

  function upsert(server: McpServerConfig): void {
    const index = mcpServers.value.findIndex(item => isSameServerName(item.name, server.name))
    if (index >= 0) mcpServers.value[index] = server
    else mcpServers.value.push(server)
    if (selectedMcpIndex.value >= 0 && isSameServerName(mcpServers.value[selectedMcpIndex.value]?.name ?? '', server.name)) {
      mcpDraft.value = { ...server }
    }
  }

  async function setMcpAgents(server: McpServerConfig, agentIds: string[] | null): Promise<McpServerConfig | null> {
    try {
      const saved = await api.setMcpAgents(server.name, agentIds)
      upsert(saved)
      return saved
    } catch (error) {
      options.notifyError(error)
      return null
    }
  }

  async function confirm(message: string): Promise<boolean> {
    try {
      await ElMessageBox.confirm(message, '调整归属', { type: 'warning' })
      return true
    } catch (error) {
      if (!isDialogDismiss(error)) options.notifyError(error)
      return false
    }
  }

  /** 把 server 共享给当前 Agent；通用的 server 会因此变为专属。 */
  async function addMcpToAgent(server: McpServerConfig): Promise<void> {
    const agentId = currentAgentId.value
    if (!agentId) {
      options.notifyError(new Error('请先选择 Agent'))
      return
    }
    if (isGenericResource(server)
      && !await confirm(`将「${server.name}」转为当前 Agent 专属？其他 Agent 将不再可用。`)) {
      return
    }
    await setMcpAgents(server, [...(server.agentIds ?? []), agentId])
  }

  /** 解除当前 Agent 的归属；它是最后一个归属时 server 变为未归类。 */
  async function removeMcpFromAgent(server: McpServerConfig): Promise<void> {
    const remaining = (server.agentIds ?? []).filter(agentId => agentId !== currentAgentId.value)
    if (remaining.length === 0
      && !await confirm(`「${server.name}」只归属当前 Agent，解除后它将变为未归类，不再对任何 Agent 生效。`)) {
      return
    }
    await setMcpAgents(server, remaining.length === 0 ? null : remaining)
  }

  function openMcpOwnership(server: McpServerConfig): void {
    mcpOwnershipTarget.value = server
    showMcpOwnership.value = true
  }

  async function saveMcpOwnership(agentIds: string[] | null): Promise<void> {
    if (mcpOwnershipTarget.value) await setMcpAgents(mcpOwnershipTarget.value, agentIds)
    mcpOwnershipTarget.value = null
  }

  async function openMcpPicker(): Promise<void> {
    loadingMcpPicker.value = true
    try {
      mcpServers.value = await api.listMcpProfiles()
      showMcpPicker.value = true
    } catch (error) {
      options.notifyError(error)
    } finally {
      loadingMcpPicker.value = false
    }
  }

  async function loadMcpProfiles(): Promise<void> {
    try {
      mcpServers.value = await api.listMcpProfiles()
    } catch (error) {
      options.notifyError(error)
    }
  }

  function selectMcp(index: number): void {
    const server = mcpServers.value[index]
    if (!server) return
    selectedMcpIndex.value = index
    mcpDraft.value = { ...server }
  }

  function editMcp(server: McpServerConfig): void {
    selectMcp(mcpServers.value.findIndex(item => isSameServerName(item.name, server.name)))
    showMcpEditor.value = true
  }

  // 新建时按所在分组预置归属：通用分组不带 Agent，某个 Agent 的分组带上该 Agent。
  function newMcp(agentIds: string[] = []): void {
    selectedMcpIndex.value = -1
    mcpDraft.value = { ...createDefaultMcp(), agentIds }
    showMcpEditor.value = true
  }
  function clearMcpTest(): void {
    mcpTestSequence += 1
    testingMcp.value = false
    mcpTestResult.value = null
    mcpTestTarget.value = null
  }

  async function testMcp(server: McpServerConfig): Promise<void> {
    const target = { ...server, name: server.name.trim(), url: server.url.trim() }
    if (!target.url) return
    const sequence = ++mcpTestSequence
    testingMcp.value = true
    mcpTestResult.value = null
    mcpTestTarget.value = target
    try {
      const result = await api.testConnection(target)
      if (sequence === mcpTestSequence) mcpTestResult.value = result
    } catch (error) {
      if (sequence === mcpTestSequence) {
        mcpTestResult.value = { success: false, connected: false, latencyMs: 0, serverName: null, serverVersion: null, protocolVersion: null, tools: [], error: error instanceof Error ? error.message : '连接测试失败' }
      }
    } finally {
      if (sequence === mcpTestSequence) testingMcp.value = false
    }
  }

  function testMcpRow(server: McpServerConfig): Promise<void> {
    return server ? testMcp(server) : Promise.resolve()
  }

  async function removeMcp(server: McpServerConfig): Promise<void> {
    if (!server) return
    try {
      await ElMessageBox.confirm(`确认删除 MCP「${server.name}」吗？归属它的 Agent 将立即失去这个 MCP。`, '删除 MCP', { type: 'warning' })
      await api.deleteMcpProfile(server.name)
      const index = mcpServers.value.findIndex(item => isSameServerName(item.name, server.name))
      if (index >= 0) mcpServers.value.splice(index, 1)
      if (selectedMcpIndex.value >= mcpServers.value.length) selectedMcpIndex.value = mcpServers.value.length - 1
      if (selectedMcpIndex.value >= 0) selectMcp(selectedMcpIndex.value)
      ElMessage.success('MCP 配置已删除')
    } catch (error) {
      if (!isDialogDismiss(error)) options.notifyError(error)
    }
  }

  async function saveMcp(): Promise<void> {
    const name = mcpDraft.value.name.trim()
    const nameIssue = selectedMcpIndex.value >= 0 ? mcpLegacyNameIssue(name) : mcpNameIssue(name)
    if (nameIssue) {
      options.notifyError(new Error(nameIssue))
      return
    }
    if (!mcpDraft.value.url.trim()) {
      options.notifyError(new Error('请输入 MCP URL'))
      return
    }
    const duplicate = mcpServers.value.findIndex((item, index) =>
      index !== selectedMcpIndex.value && item.name.trim().toLowerCase() === name.toLowerCase())
    if (duplicate >= 0) {
      options.notifyError(new Error(`MCP「${name}」已经存在`))
      return
    }
    const saved: McpServerConfig = {
      ...mcpDraft.value,
      name,
      url: mcpDraft.value.url.trim(),
    }
    try {
      // 保存后以服务端返回的归属为准：未携带归属的编辑保持原有归属不变。
      const persisted = await api.saveMcpProfile(name, saved)
      upsert(persisted)
      selectedMcpIndex.value = mcpServers.value.findIndex(item => isSameServerName(item.name, persisted.name))
      showMcpEditor.value = false
      ElMessage.success('MCP 配置已保存')
    } catch (error) {
      options.notifyError(error)
    }
  }

  return { agents: options.agents, currentAgentId, showMcpEditor, mcpDraft, mcpServers, ownedMcpServers, genericServers, mcpPickerOptions, showMcpPicker, loadingMcpPicker, showMcpOwnership, mcpOwnershipTarget, selectedMcpIndex, testingMcp, mcpTestResult, mcpTestTarget, clearMcpTest, testMcp, testMcpRow, addMcpToAgent, removeMcpFromAgent, openMcpPicker, openMcpOwnership, saveMcpOwnership, loadMcpProfiles, selectMcp, editMcp, newMcp, removeMcp, saveMcp }
}
