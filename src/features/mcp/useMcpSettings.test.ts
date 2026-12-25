import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { ElMessageBox } from 'element-plus'
import type { AgentSummary, McpConnectionTestResult, McpServerConfig } from '../../shared/contracts/types'
import { api } from './api'
import { useMcpSettings } from './useMcpSettings'

vi.mock('./api', () => ({ api: { testConnection: vi.fn(), listMcpProfiles: vi.fn(), saveMcpProfile: vi.fn(), deleteMcpProfile: vi.fn(), setMcpAgents: vi.fn() } }))
vi.mock('element-plus', () => ({ ElMessage: { success: vi.fn() }, ElMessageBox: { confirm: vi.fn() } }))

const makeResult = (name: string, latencyMs = 12): McpConnectionTestResult => ({ success: true, connected: true, latencyMs, serverName: name, serverVersion: '1', protocolVersion: '2026-07-28', tools: [], error: null })
const options = { agentId: () => 'agent-1', agents: ref<AgentSummary[]>([]), notifyError: vi.fn() }

function deferredResult() {
  let resolve!: (value: McpConnectionTestResult) => void
  const promise = new Promise<McpConnectionTestResult>(complete => { resolve = complete })
  return { promise, resolve }
}

describe('useMcpSettings connection diagnostics', () => {
  it('starts each new server without authentication or a previous token', () => {
    const state = useMcpSettings(options)
    state.mcpDraft.value.tokenHeader = 'Authorization'
    state.mcpDraft.value.token = 'sample'
    state.newMcp()
    expect(state.mcpDraft.value.tokenHeader).toBe('None')
    expect(state.mcpDraft.value.token).toBeUndefined()
  })

  it('keeps the token out of the diagnostic preview and prevents reuse at another URL', async () => {
    const state = useMcpSettings(options)
    const saved: McpServerConfig = { name: 'orders', url: 'https://example.test/orders', type: 'Http', tokenHeader: 'Authorization' }
    state.mcpServers.value = [saved]
    vi.mocked(api.testConnection).mockResolvedValueOnce(makeResult('orders'))
    await state.testMcp({ ...saved, token: 'sample' })
    expect(api.testConnection).toHaveBeenCalledWith(expect.objectContaining({ token: 'sample' }), undefined)
    expect(state.mcpTestTarget.value?.token).toBeUndefined()
    await state.testMcp({ ...saved, url: 'https://different.test/orders' })
    expect(api.testConnection).toHaveBeenCalledTimes(1)
    expect(options.notifyError).toHaveBeenCalledWith(new Error('更换 URL 后请重新输入 Token'))
  })

  it('keeps a snapshot of the tested draft', async () => {
    const state = useMcpSettings(options)
    state.mcpDraft.value = { name: 'draft', url: ' https://example.test ', type: 'Http' }
    vi.mocked(api.testConnection).mockResolvedValueOnce(makeResult('draft'))
    const pending = state.testMcp(state.mcpDraft.value)
    state.mcpDraft.value.url = 'changed'
    await pending
    expect(state.mcpTestTarget.value).toEqual({ name: 'draft', url: 'https://example.test', type: 'Http' })
  })

  it('applies only the latest repeated test response', async () => {
    const state = useMcpSettings(options)
    const first = deferredResult()
    vi.mocked(api.testConnection).mockReturnValueOnce(first.promise).mockResolvedValueOnce(makeResult('latest', 20))
    const firstPending = state.testMcp({ name: 'one', url: 'https://one', type: 'Http' })
    await state.testMcp({ name: 'two', url: 'https://two', type: 'Http' })
    first.resolve(makeResult('stale'))
    await firstPending
    expect(state.mcpTestResult.value?.serverName).toBe('latest')
  })

  it('clears pending results and ignores a late response', async () => {
    const state = useMcpSettings(options)
    const pending = deferredResult()
    vi.mocked(api.testConnection).mockReturnValueOnce(pending.promise)
    const request = state.testMcp({ name: 'one', url: 'https://one', type: 'Http' })
    state.clearMcpTest()
    pending.resolve(makeResult('late'))
    await request
    await nextTick()
    expect(state.mcpTestTarget.value).toBeNull()
    expect(state.mcpTestResult.value).toBeNull()
    expect(state.testingMcp.value).toBe(false)
  })

  it('stores a safe failure result when the API rejects', async () => {
    const state = useMcpSettings(options)
    vi.mocked(api.testConnection).mockRejectedValueOnce(new Error('请求失败'))
    await state.testMcp({ name: 'one', url: 'https://one', type: 'Http' })
    expect(state.mcpTestResult.value).toMatchObject({ success: false, connected: false, tools: [], error: '请求失败' })
  })
})

describe('useMcpSettings server names', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(['mcp.server', 'my server', '天气服务', 'openagent', 'openagent-docs', 'OpenAgent_docs', 'x'.repeat(33)])('saveMcp rejects %j without calling the API', async name => {
    const state = useMcpSettings(options)
    state.newMcp()
    state.mcpDraft.value = { name, url: 'https://example.test/mcp', type: 'Http' }

    await state.saveMcp()

    expect(api.saveMcpProfile).not.toHaveBeenCalled()
    expect(options.notifyError).toHaveBeenCalledTimes(1)
    expect(state.showMcpEditor.value).toBe(true)
  })

  it('saveMcp tells a stored server with a legacy name to recreate it', async () => {
    const state = useMcpSettings(options)
    state.mcpServers.value = [{ name: 'mcp.server', url: 'https://example.test/mcp', type: 'Http', protocolVersion: null }]
    state.selectMcp(0)
    state.mcpDraft.value = { ...state.mcpDraft.value, url: 'https://new.example.test/mcp' }
    state.showMcpEditor.value = true

    await state.saveMcp()

    expect(api.saveMcpProfile).not.toHaveBeenCalled()
    expect(options.notifyError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('重新绑定') }))
    expect(state.showMcpEditor.value).toBe(true)
  })

  it.each(['local-tools', 'My_MCP-2', 'openagentx'])('saveMcp accepts %j', async name => {
    const persisted: McpServerConfig = { name, url: 'https://example.test/mcp', type: 'Http', protocolVersion: null }
    vi.mocked(api.saveMcpProfile).mockResolvedValueOnce(persisted)
    const state = useMcpSettings(options)
    state.newMcp()
    state.mcpDraft.value = { name: ` ${name} `, url: ' https://example.test/mcp ', type: 'Http' }

    await state.saveMcp()

    expect(api.saveMcpProfile).toHaveBeenCalledWith(name, { name, url: 'https://example.test/mcp', type: 'Http' }, false, undefined)
    expect(options.notifyError).not.toHaveBeenCalled()
    expect(state.showMcpEditor.value).toBe(false)
  })

  it('edits distinct historical names by their exact catalog key', async () => {
    const state = useMcpSettings(options)
    const first: McpServerConfig = { name: 'Docs', url: 'https://example.test/first', type: 'Http', agentIds: ['agent-1'] }
    const second = { ...first, name: 'docs', url: 'https://example.test/second', agentIds: ['agent-2'] }
    state.mcpServers.value = [first, second]
    state.editMcp(second)
    expect(state.mcpDraft.value).toEqual(second)
    vi.mocked(api.saveMcpProfile).mockResolvedValueOnce({ ...second, type: 'SSE' })
    state.mcpDraft.value.type = 'SSE'
    await state.saveMcp()
    expect(state.mcpServers.value).toEqual([first, { ...second, type: 'SSE' }])
  })

  it('new servers start as generic unless created inside an Agent group', () => {
    const state = useMcpSettings(options)
    state.newMcp()
    expect(state.mcpDraft.value.agentIds).toEqual([])
    state.newMcp('agent-2')
    expect(state.mcpDraft.value.agentIds).toEqual(['agent-2'])
  })
})

describe('useMcpSettings ownership', () => {
  beforeEach(() => vi.clearAllMocks())

  it('binds a generic server to the current Agent', async () => {
    const generic: McpServerConfig = { name: 'shared', url: 'https://example.test', type: 'Http', agentIds: [] }
    const owned: McpServerConfig = { ...generic, agentIds: ['agent-1'] }
    vi.mocked(api.setMcpAgents).mockResolvedValueOnce(owned)
    const state = useMcpSettings(options)
    state.mcpServers.value = [generic]

    expect(await state.setMcpAgents(generic, ['agent-1'])).toBe(true)

    expect(api.setMcpAgents).toHaveBeenCalledWith('shared', ['agent-1'], 'agent-1')
    expect(state.mcpServers.value).toEqual([owned])
  })

  it('filters the Agent catalog and preserves other bindings returned by older servers', async () => {
    const server: McpServerConfig = { name: 'other', url: 'https://example.test', type: 'Http', agentIds: ['agent-2'] }
    const generic = { ...server, name: 'generic', agentIds: [] }
    const own = { ...server, name: 'mine', agentIds: ['agent-1'] }
    const shared = { ...server, name: 'shared', agentIds: ['agent-2', 'agent-1'] }
    vi.mocked(api.listMcpProfiles).mockResolvedValueOnce([server, generic, own, shared])
    const state = useMcpSettings(options)
    await state.loadMcpProfiles('agent-1')
    expect(api.listMcpProfiles).toHaveBeenCalledWith('agent-1')
    expect(state.mcpServers.value).toEqual([generic, own, shared])
    expect(await state.setMcpAgents(server, ['agent-2', 'agent-1'])).toBe(false)
    expect(await state.setMcpAgents(shared, [])).toBe(false)
    expect(await state.setMcpAgents(generic, ['agent-2'])).toBe(false)
    expect(api.setMcpAgents).not.toHaveBeenCalled()
    vi.mocked(api.setMcpAgents).mockResolvedValueOnce({ ...shared, agentIds: ['agent-2'] })
    expect(await state.setMcpAgents(shared, ['agent-2'])).toBe(true)
    expect(api.setMcpAgents).toHaveBeenCalledWith('shared', ['agent-2'], 'agent-1')
    expect(state.mcpServers.value).toEqual([generic, own])
  })

  it('removes a scoped row on 204 without making the remaining hidden bindings generic', async () => {
    const server: McpServerConfig = { name: 'shared', url: 'https://example.test', type: 'Http', agentIds: ['agent-1'], canEditDefinition: false }
    vi.mocked(api.setMcpAgents).mockResolvedValueOnce(undefined)
    const state = useMcpSettings(options)
    state.mcpServers.value = [server]
    expect(await state.setMcpAgents(server, [])).toBe(true)
    expect(api.setMcpAgents).toHaveBeenCalledWith('shared', [], 'agent-1')
    expect(state.mcpServers.value).toEqual([])
  })

  it('does not overwrite binding changes when only editing connection details', async () => {
    const server: McpServerConfig = { name: 'orders', url: 'https://example.test', type: 'Http', agentIds: [] }
    const state = useMcpSettings(options)
    state.mcpServers.value = [server]
    state.editMcp(server)
    vi.mocked(api.saveMcpProfile).mockResolvedValueOnce({ ...server, agentIds: ['agent-2'] })
    await state.saveMcp()
    expect(vi.mocked(api.saveMcpProfile).mock.calls[0][1]).not.toHaveProperty('agentIds')
    expect(state.mcpServers.value[0].agentIds).toEqual(['agent-2'])
  })

  it('keeps a server as generic when the last binding is removed', async () => {
    const owned: McpServerConfig = { name: 'solo', url: 'https://example.test', type: 'Http', agentIds: ['agent-1'] }
    vi.mocked(api.setMcpAgents).mockResolvedValueOnce({ ...owned, agentIds: [] })
    const state = useMcpSettings(options)
    state.mcpServers.value = [owned]

    expect(await state.setMcpAgents(owned, [])).toBe(true)

    expect(api.setMcpAgents).toHaveBeenCalledWith('solo', [], 'agent-1')
    expect(state.mcpServers.value[0]?.agentIds).toEqual([])
  })

  it('supports adding, replacing and removing owners without a temporary generic step', async () => {
    const server: McpServerConfig = { name: 'both', url: 'https://example.test', type: 'Http', agentIds: ['agent-1', 'agent-2'] }
    const state = useMcpSettings(options)
    state.mcpServers.value = [server]
    for (const agentIds of [['agent-1', 'agent-3'], ['agent-1', 'agent-2', 'agent-3'], ['agent-3'], ['agent-2']]) {
      state.editMcp(state.mcpServers.value[0])
      state.mcpDraft.value.agentIds = agentIds
      vi.mocked(api.saveMcpProfile).mockResolvedValueOnce({ ...server, agentIds })
      await state.saveMcp()
      expect(api.saveMcpProfile).toHaveBeenLastCalledWith('both', { ...server, agentIds }, true, undefined)
      expect(state.mcpServers.value[0].agentIds).toEqual(agentIds)
    }
    expect(ElMessageBox.confirm).not.toHaveBeenCalled()
  })

  it('omits unchanged multi-bindings and response-only permissions when editing a connection', async () => {
    const server: McpServerConfig = { name: 'both', url: 'https://example.test', type: 'Http', agentIds: ['agent-1', 'agent-2'], canEditDefinition: true }
    const state = useMcpSettings(options)
    state.mcpServers.value = [server]
    state.editMcp(server)
    state.mcpDraft.value.agentIds = ['agent-2', 'agent-1']
    state.mcpDraft.value.type = 'SSE'
    vi.mocked(api.saveMcpProfile).mockResolvedValueOnce({ ...server, type: 'SSE' })
    await state.saveMcp()
    expect(api.saveMcpProfile).toHaveBeenCalledWith('both', { name: 'both', url: server.url, type: 'SSE' }, true, undefined)
  })

  it('sends only visible bindings on partial access and blocks global clear and delete', async () => {
    const server: McpServerConfig = { name: 'shared', url: 'https://example.test', type: 'Http', agentIds: ['agent-1'], canEditDefinition: false }
    const state = useMcpSettings(options)
    state.mcpServers.value = [server]
    state.editMcp(server)
    state.mcpDraft.value.agentIds = []
    await state.saveMcp()
    await state.removeMcp(server)
    expect(api.setMcpAgents).not.toHaveBeenCalled()
    expect(api.deleteMcpProfile).not.toHaveBeenCalled()
    state.mcpDraft.value.agentIds = ['agent-2', 'agent-3']
    state.mcpDraft.value.url = 'https://changed.test'
    vi.mocked(api.setMcpAgents).mockResolvedValueOnce({ ...server, agentIds: ['agent-2', 'agent-3'] })
    await state.saveMcp()
    expect(api.setMcpAgents).toHaveBeenCalledWith('shared', ['agent-2', 'agent-3'])
    expect(api.saveMcpProfile).not.toHaveBeenCalled()
    expect(state.mcpServers.value[0].url).toBe(server.url)
    expect(state.showMcpEditor.value).toBe(false)
  })

  it('does not reinsert a server after access was reset while saving', async () => {
    const server: McpServerConfig = { name: 'shared', url: 'https://example.test', type: 'Http', agentIds: [] }
    const state = useMcpSettings(options)
    state.mcpServers.value = [server]
    vi.mocked(api.setMcpAgents).mockResolvedValueOnce({ ...server, agentIds: ['agent-1'] })
    const pending = state.setMcpAgents(server, ['agent-1'])
    state.resetMcpCatalog()
    await pending
    expect(state.mcpServers.value).toEqual([])
  })

  it('reports a failed update without changing the scoped catalog', async () => {
    const owned: McpServerConfig = { name: 'solo', url: 'https://example.test', type: 'Http', agentIds: ['agent-1'] }
    const error = new Error('请刷新后重试')
    vi.mocked(api.setMcpAgents).mockRejectedValueOnce(error)
    const state = useMcpSettings(options)
    state.mcpServers.value = [owned]

    expect(await state.setMcpAgents(owned, [])).toBe(false)
    expect(options.notifyError).toHaveBeenCalledWith(error)
    expect(state.mcpServers.value).toEqual([owned])
  })
})

it('submits an MCP draft only once while saving', async () => {
  const state = useMcpSettings(options)
  state.newMcp()
  state.mcpDraft.value.name = 'orders'
  state.mcpDraft.value.url = 'https://example.test/orders'
  const save = vi.mocked(api.saveMcpProfile).mockClear().mockResolvedValue(state.mcpDraft.value)
  await Promise.all([state.saveMcp(), state.saveMcp()])
  expect(save).toHaveBeenCalledOnce()
  expect(state.savingMcp.value).toBe(false)
})
