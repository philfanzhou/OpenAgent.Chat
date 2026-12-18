import { isHttpEndpoint } from '../../shared/httpEndpoint'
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
  return { name: '', url: '', type: 'Http', protocolVersion: null, tokenHeader: 'None', agentIds: [] }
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
 * and resources without bindings are shared. Changes are saved immediately.
 */
export function useMcpSettings(options: SettingsOptions) {
  const showMcpEditor = ref(false)

  const mcpDraft = ref<McpServerConfig>(createDefaultMcp())

  const mcpServers = ref<McpServerConfig[]>([])

  const showMcpPicker = ref(false)

  const loadingMcpPicker = ref(false)

  const selectedMcpIndex = ref(-1)
  const testingMcp = ref(false)
  const mcpTestResult = ref<McpConnectionTestResult | null>(null)
  const mcpTestTarget = ref<McpServerConfig | null>(null)
  let mcpTestSequence = 0

  const currentAgentId = computed(() => options.agentId() ?? '')

  // 名称带 mcp 前缀：app 层会把各 feature 的返回值展开进同一个对象。
  const ownedMcpServers = computed(() => mcpServers.value.filter(server => ownsResource(server, currentAgentId.value)))

  const genericServers = computed(() => mcpServers.value.filter(isGenericResource))

  // 通用和归属其他 Agent 的 server 都可以共享给当前 Agent。
  const mcpPickerOptions = computed(() => mcpServers.value.filter(server => !ownsResource(server, currentAgentId.value)))

  function upsert(server: McpServerConfig): void {
    const index = mcpServers.value.findIndex(item => isSameServerName(item.name, server.name))
    if (index >= 0) mcpServers.value[index] = server
    else mcpServers.value.push(server)
    if (selectedMcpIndex.value >= 0 && isSameServerName(mcpServers.value[selectedMcpIndex.value]?.name ?? '', server.name)) {
      mcpDraft.value = { ...server, agentIds: [...(server.agentIds ?? [])] }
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

  /** 把 server 共享给当前 Agent；通用的 server 将改为按名单开放。 */
  async function addMcpToAgent(server: McpServerConfig): Promise<void> {
    const agentId = currentAgentId.value
    if (!agentId) {
      options.notifyError(new Error('请先选择 Agent'))
      return
    }
    if (isGenericResource(server)
      && !await confirm(`将「${server.name}」绑定到当前 Agent？未绑定的 Agent 将不可见、不可调用。可在资源明细中继续添加其他 Agent。`)) {
      return
    }
    await setMcpAgents(server, [...(server.agentIds ?? []), agentId])
  }

  /** 解除当前 Agent 的归属；它是最后一个归属时 server 恢复通用。 */
  async function removeMcpFromAgent(server: McpServerConfig): Promise<void> {
    const remaining = (server.agentIds ?? []).filter(agentId => agentId !== currentAgentId.value)
    if (remaining.length === 0
      && !await confirm(`「${server.name}」当前只绑定了一个 Agent，解除最后一个绑定后，所有 Agent 都可使用它。`)) {
      return
    }
    await setMcpAgents(server, remaining)
  }

  async function openMcpPicker(): Promise<void> {
    loadingMcpPicker.value = true
    try {
      if (await loadMcpProfiles()) showMcpPicker.value = true
    } finally {
      loadingMcpPicker.value = false
    }
  }

  async function loadMcpProfiles(): Promise<boolean> {
    try {
      mcpServers.value = await api.listMcpProfiles()
      return true
    } catch (error) {
      options.notifyError(error)
      return false
    }
  }

  function selectMcp(index: number): void {
    const server = mcpServers.value[index]
    if (!server) return
    selectedMcpIndex.value = index
    mcpDraft.value = { ...server, agentIds: [...(server.agentIds ?? [])] }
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

  function tokenIssue(server: McpServerConfig): string | undefined {
    if (!server.tokenHeader || server.tokenHeader === 'None') return
    const token = server.token?.trim()
    if (token) return /^[!-~]{1,8192}$/.test(token) ? undefined : 'Token 不能包含空格或控制字符'
    const existing = mcpServers.value.find(item => item.name === server.name)
    if (!existing || existing.tokenHeader !== server.tokenHeader) return '请填写 MCP Token'
    if (existing.url !== server.url.trim()) return '更换 URL 后请重新输入 Token'
  }

  async function testMcp(server: McpServerConfig): Promise<void> {
    const target = { ...server, name: server.name.trim(), url: server.url.trim() }
    if (!target.url) return
    const issue = tokenIssue(target)
    if (issue) return options.notifyError(new Error(issue))
    const sequence = ++mcpTestSequence
    testingMcp.value = true
    mcpTestResult.value = null
    mcpTestTarget.value = { ...target, token: undefined }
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
    if (!isHttpEndpoint(mcpDraft.value.url)) {
      options.notifyError(new Error('请输入有效的 MCP URL（HTTP 或 HTTPS）'))
      return
    }
    const issue = tokenIssue(mcpDraft.value)
    if (issue) return options.notifyError(new Error(issue))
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

  return { agents: options.agents, currentAgentId, showMcpEditor, mcpDraft, mcpServers, ownedMcpServers, genericServers, mcpPickerOptions, showMcpPicker, loadingMcpPicker, selectedMcpIndex, testingMcp, mcpTestResult, mcpTestTarget, clearMcpTest, testMcp, testMcpRow, addMcpToAgent, removeMcpFromAgent, openMcpPicker, setMcpAgents, loadMcpProfiles, selectMcp, editMcp, newMcp, removeMcp, saveMcp }
}
