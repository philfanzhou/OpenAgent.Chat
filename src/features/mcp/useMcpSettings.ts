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
 * An empty binding list makes the server available to all Agents.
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

function sameBindings(current: string[], next: string[]): boolean {
  return current.length === next.length && next.every(id => current.includes(id))
}

/**
 * MCP server settings state: loads the servers visible to the current user,
 * keeps the editor draft, manages Agent ownership, and runs connection tests
 * with stale-result guarding.
 *
 * Ownership lives on the server, not in the Agent configuration: generic servers
 * (empty agentIds) are available to every Agent, bound servers only to the selected Agents.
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
  const ownedMcpServers = computed(() => mcpServers.value.filter(server => ownsResource(server, currentAgentId.value)))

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

  async function setMcpAgents(server: McpServerConfig, agentIds: string[]): Promise<boolean> {
    try {
      const id = currentAgentId.value
      const list = mcpServers.value
      const canBind = isGenericResource(server) && agentIds.length === 1 && agentIds[0] === id
      // 旧服务端可能回显多个绑定，解除时必须保留其余项。
      const remaining = (server.agentIds ?? []).filter(owner => owner !== id)
      const canUnbind = ownsResource(server, id) && sameBindings(remaining, agentIds)
      if (!id || (!canBind && !canUnbind)) throw new Error('只能绑定通用 MCP 或解除当前 Agent 的绑定')
      const saved = await api.setMcpAgents(server.name, agentIds, id)
      if (id !== currentAgentId.value || list !== mcpServers.value) return true
      if (saved && (isGenericResource(saved) || ownsResource(saved, id))) upsert(saved)
      else {
        // 204 表示该 MCP 仍绑定了其他 Agent，不能将它恢复成通用项。
        const index = list.findIndex(item => item.name === server.name)
        if (index >= 0) list.splice(index, 1)
      }
      return true
    } catch (error) {
      options.notifyError(error)
      return false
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
    // 即使旧服务端忽略 agentId，也只向当前 Agent 展示可用的服务。
    return catalog.load(undefined, async () => (await api.listMcpProfiles(agentId))
      .filter(server => isGenericResource(server) || ownsResource(server, agentId)))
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
    if (!server || server.canEditDefinition === false) return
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
    const list = mcpServers.value
    const previous = list[selectedMcpIndex.value]
    if (selectedMcpIndex.value >= 0 && previous?.name !== name) {
      return options.notifyError(new Error('MCP 列表已变化，请刷新后重新编辑'))
    }
    const owners = [...new Set(mcpDraft.value.agentIds ?? [])]
    const original = previous?.agentIds ?? []
    const changed = !sameBindings(original, owners)
    const bindingsOnly = previous?.canEditDefinition === false
    if (bindingsOnly) {
      if (!owners.length) return options.notifyError(new Error('请至少保留一个可管理的 Agent，或前往 Agent 配置单独解除绑定'))
      if (!changed) {
        showMcpEditor.value = false
        return
      }
    } else {
      const nameIssue = previous ? mcpLegacyNameIssue(name) : mcpNameIssue(name)
      if (nameIssue) return options.notifyError(new Error(nameIssue))
      if (!isHttpEndpoint(mcpDraft.value.url)) return options.notifyError(new Error('请输入有效的 MCP URL（HTTP 或 HTTPS）'))
      const issue = tokenIssue(mcpDraft.value)
      if (issue) return options.notifyError(new Error(issue))
      // 新建仍阻止近似重名，旧条目按精确名称编辑。
      if (!previous && list.some(item => item.name.trim().toLowerCase() === name.toLowerCase())) {
        return options.notifyError(new Error(`MCP「${name}」已经存在`))
      }
    }
    const saved = { ...mcpDraft.value, name, url: mcpDraft.value.url.trim() }
    delete saved.canEditDefinition
    // 仅修改连接时不提交旧的绑定快照，避免覆盖其他人刚完成的改绑。
    if (previous && !changed) delete saved.agentIds
    else if (previous || saved.agentIds != null) saved.agentIds = owners
    const agentId = mcpEditorAgentId.value
    const isCurrent = () => list === mcpServers.value && (!agentId || agentId === currentAgentId.value)
    savingMcp.value = true
    try {
      if (original.length && !owners.length) {
        await ElMessageBox.confirm(`解除「${name}」的绑定后，所有 Agent 都可使用它。`, '恢复通用', { type: 'warning' })
      }
      if (!isCurrent()) return
      const persisted = bindingsOnly
        ? await api.setMcpAgents(name, owners)
        : await api.saveMcpProfile(name, saved, !!previous, agentId)
      if (!isCurrent()) return
      if (!persisted) return options.notifyError(new Error('MCP 绑定已变化，请刷新后重新编辑'))
      upsert(persisted)
      selectedMcpIndex.value = mcpServers.value.findIndex(item => item.name === persisted.name)
      showMcpEditor.value = false
      ElMessage.success(bindingsOnly ? 'MCP 绑定已保存' : 'MCP 配置已保存')
    } catch (error) {
      if (!isDialogDismiss(error)) options.notifyError(error)
    } finally {
      savingMcp.value = false
    }
  }

  return { mcpCatalogLoading: catalog.loading, savingMcp, agents: options.agents, currentAgentId, showMcpEditor, mcpEditorAgentId, mcpDraft, mcpServers, ownedMcpServers, genericServers, mcpPickerOptions, showMcpPicker, selectedMcpIndex, testingMcp, mcpTestResult, mcpTestTarget, clearMcpTest, testMcp, testMcpRow, addMcpToAgent, removeMcpFromAgent, openMcpPicker, setMcpAgents, loadMcpProfiles, resetMcpCatalog: catalog.reset, selectMcp, editMcp, newMcp, removeMcp, saveMcp }
}
