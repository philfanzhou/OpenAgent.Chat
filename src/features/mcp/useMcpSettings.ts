import { createCatalogLoader } from '../../shared/catalogLoader'
import { isHttpEndpoint } from '../../shared/httpEndpoint'
import { ElMessage, ElMessageBox } from 'element-plus'
import { computed, ref, type Ref } from 'vue'
import type { AgentSummary, McpConnectionTestResult, McpServerConfig } from '../../shared/contracts/types'
import { isGenericResource, ownsResource } from '../../shared/agentOwnership'
import { createAgentBindings } from '../../shared/agentBindings'
import { isDialogDismiss } from '../../shared/dialogDismiss'
import { api } from './api'
import { mcpLegacyNameIssue, mcpNameIssue } from './mcpServerName'

export const authMethods = { None: '无需认证', Authorization: 'Bearer Token', 'X-API-Key': 'X-API-Key' } as const
export const transportTypes = { Http: 'Streamable HTTP', SSE: 'Legacy SSE' } as const

/**
 * Create a blank MCP server profile draft with the default connection settings.
 * New servers are generic until an Agent claims them.
 */
export function createDefaultMcp(): McpServerConfig {
  return { name: '', url: '', type: 'Http', protocolVersion: null, tokenHeader: 'None', agentIds: [] }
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
 * (empty agentIds) are available to every Agent, bound servers only to their single owner. Changes are saved immediately.
 */
export function useMcpSettings(options: SettingsOptions) {
  const showMcpEditor = ref(false)
  const mcpEditorAgentId = ref<string>()

  const mcpDraft = ref<McpServerConfig>(createDefaultMcp())

  const mcpServers = ref<McpServerConfig[]>([])
  const catalog = createCatalogLoader(mcpServers, () => api.listMcpProfiles(), options.notifyError)

  const showMcpPicker = ref(false)

  const selectedMcpIndex = ref(-1)
  const savingMcp = ref(false)
  const testingMcp = ref(false)
  const mcpTestResult = ref<McpConnectionTestResult | null>(null)
  const mcpTestTarget = ref<McpServerConfig | null>(null)
  let mcpTestSequence = 0

  const currentAgentId = computed(() => options.agentId() ?? '')

  // 名称带 mcp 前缀：app 层会把各 feature 的返回值展开进同一个对象。
  const ownedMcpServers = computed(() => mcpServers.value.filter(server => server.agentIds?.length === 1 && ownsResource(server, currentAgentId.value)))

  const genericServers = computed(() => mcpServers.value.filter(isGenericResource))

  const mcpPickerOptions = genericServers

  function upsert(server: McpServerConfig): void {
    const index = mcpServers.value.findIndex(item => item.name === server.name)
    if (index >= 0) mcpServers.value[index] = server
    else mcpServers.value.push(server)
    if (selectedMcpIndex.value >= 0 && mcpServers.value[selectedMcpIndex.value]?.name === server.name) {
      mcpDraft.value = { ...server, agentIds: [...(server.agentIds ?? [])] }
    }
  }

  async function setMcpAgents(server: McpServerConfig, agentIds: string[] | null): Promise<McpServerConfig | null> {
    try {
      const id = currentAgentId.value
      const canBind = isGenericResource(server) && agentIds?.length === 1 && agentIds[0] === id
      const canUnbind = server.agentIds?.length === 1 && ownsResource(server, id) && !agentIds?.length
      if (!id || (!canBind && !canUnbind)) throw new Error('只能绑定通用 MCP 或解除当前 Agent 的专属绑定')
      const saved = await api.setMcpAgents(server.name, agentIds, id)
      if (id === currentAgentId.value) upsert(saved)
      return saved
    } catch (error) {
      options.notifyError(error)
      return null
    }
  }

  const { add: addMcpToAgent, remove: removeMcpFromAgent } = createAgentBindings<McpServerConfig>(
    () => currentAgentId.value,
    server => server.name,
    setMcpAgents,
    options.notifyError,
  )

  async function openMcpPicker(): Promise<void> {
    const id = currentAgentId.value
    if (id && await loadMcpProfiles(id) && currentAgentId.value === id) showMcpPicker.value = true
  }

  function loadMcpProfiles(agentId?: string): Promise<boolean> {
    if (!agentId) return catalog.load()
    // 兼容尚未支持 agentId 查询参数的服务端，同时丢弃历史多重绑定。
    return catalog.load(undefined, async () => (await api.listMcpProfiles(agentId)).filter(server =>
      isGenericResource(server) || (server.agentIds?.length === 1 && ownsResource(server, agentId))))
  }

  function selectMcp(index: number): void {
    const server = mcpServers.value[index]
    if (!server) return
    selectedMcpIndex.value = index
    mcpDraft.value = { ...server, agentIds: [...(server.agentIds ?? [])] }
  }

  function editMcp(server: McpServerConfig): void {
    mcpEditorAgentId.value = undefined
    selectMcp(mcpServers.value.findIndex(item => item.name === server.name))
    showMcpEditor.value = true
  }

  // 从 Agent 编辑器新建时预置专属绑定。
  function newMcp(agentId?: string): void {
    mcpEditorAgentId.value = agentId
    selectedMcpIndex.value = -1
    mcpDraft.value = { ...createDefaultMcp(), agentIds: agentId ? [agentId] : [] }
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
      const result = await api.testConnection(target, showMcpEditor.value ? mcpEditorAgentId.value : undefined)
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
      const index = mcpServers.value.findIndex(item => item.name === server.name)
      if (index >= 0) mcpServers.value.splice(index, 1)
      if (selectedMcpIndex.value >= mcpServers.value.length) selectedMcpIndex.value = mcpServers.value.length - 1
      if (selectedMcpIndex.value >= 0) selectMcp(selectedMcpIndex.value)
      ElMessage.success('MCP 配置已删除')
    } catch (error) {
      if (!isDialogDismiss(error)) options.notifyError(error)
    }
  }

  async function saveMcp(): Promise<void> {
    if (savingMcp.value) return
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
    // 目录主键区分大小写。新建仍阻止近似重名，旧条目按精确名称编辑。
    if (selectedMcpIndex.value < 0 && mcpServers.value.some(item => item.name.trim().toLowerCase() === name.toLowerCase())) {
      options.notifyError(new Error(`MCP「${name}」已经存在`))
      return
    }
    const owners = mcpDraft.value.agentIds ?? []
    const previous = mcpServers.value[selectedMcpIndex.value]
    if (selectedMcpIndex.value >= 0 && previous?.name !== name) {
      return options.notifyError(new Error('MCP 列表已变化，请刷新后重新编辑'))
    }
    const wasBound = !!previous?.agentIds?.length
    if (owners.length > 1 || (wasBound && owners.length && !previous.agentIds?.includes(owners[0]))) {
      return options.notifyError(new Error('一个 MCP 只能绑定一个 Agent，改绑前请先解除原绑定'))
    }
    const saved: McpServerConfig = {
      ...mcpDraft.value,
      name,
      url: mcpDraft.value.url.trim(),
    }
    savingMcp.value = true
    try {
      if (wasBound && !owners.length) {
        await ElMessageBox.confirm(`解除「${name}」的绑定后，所有 Agent 都可使用它。`, '恢复通用', { type: 'warning' })
      }
      // 普通连接编辑不覆盖别人刚更改的绑定。
      if (previous && previous.agentIds?.[0] === owners[0] && (previous.agentIds?.length ?? 0) === owners.length) delete saved.agentIds
      const agentId = mcpEditorAgentId.value
      const persisted = await api.saveMcpProfile(name, saved, !!previous, agentId)
      if (agentId && agentId !== currentAgentId.value) return
      upsert(persisted)
      selectedMcpIndex.value = mcpServers.value.findIndex(item => item.name === persisted.name)
      showMcpEditor.value = false
      ElMessage.success('MCP 配置已保存')
    } catch (error) {
      if (!isDialogDismiss(error)) options.notifyError(error)
    } finally {
      savingMcp.value = false
    }
  }

  return { mcpCatalogLoading: catalog.loading, savingMcp, agents: options.agents, currentAgentId, showMcpEditor, mcpEditorAgentId, mcpDraft, mcpServers, ownedMcpServers, genericServers, mcpPickerOptions, showMcpPicker, selectedMcpIndex, testingMcp, mcpTestResult, mcpTestTarget, clearMcpTest, testMcp, testMcpRow, addMcpToAgent, removeMcpFromAgent, openMcpPicker, setMcpAgents, loadMcpProfiles, resetMcpCatalog: catalog.reset, selectMcp, editMcp, newMcp, removeMcp, saveMcp }
}
