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
    expect(api.testConnection).toHaveBeenCalledWith(expect.objectContaining({ token: 'sample' }))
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

    expect(api.saveMcpProfile).toHaveBeenCalledWith(name, { name, url: 'https://example.test/mcp', type: 'Http' }, true)
    expect(options.notifyError).not.toHaveBeenCalled()
    expect(state.showMcpEditor.value).toBe(false)
  })

  it('new servers start as generic unless created inside an Agent group', () => {
    const state = useMcpSettings(options)
    state.newMcp()
    expect(state.mcpDraft.value.agentIds).toEqual([])
    state.newMcp(['agent-2'])
    expect(state.mcpDraft.value.agentIds).toEqual(['agent-2'])
  })
})

describe('useMcpSettings ownership', () => {
  beforeEach(() => vi.clearAllMocks())

  it('asks before turning a generic server into an Agent-owned one', async () => {
    const generic: McpServerConfig = { name: 'shared', url: 'https://example.test', type: 'Http', agentIds: [], revision: 'version-a' }
    const owned: McpServerConfig = { ...generic, agentIds: ['agent-1'] }
    vi.mocked(api.setMcpAgents).mockResolvedValueOnce(owned)
    const state = useMcpSettings(options)
    state.mcpServers.value = [generic]

    await state.addMcpToAgent(generic)

    expect(ElMessageBox.confirm).toHaveBeenCalledTimes(1)
    expect(api.setMcpAgents).toHaveBeenCalledWith('shared', ['agent-1'], 'version-a')
    expect(state.ownedMcpServers.value).toEqual([owned])
    expect(state.genericServers.value).toEqual([])
  })

  it.each([
    ['owned by another Agent', ['agent-2']],
  ])('adds a server that is %s without confirmation', async (_scenario, agentIds: string[] | null) => {
    const server: McpServerConfig = { name: 'other', url: 'https://example.test', type: 'Http', agentIds }
    const merged = [...(agentIds ?? []), 'agent-1']
    vi.mocked(api.setMcpAgents).mockResolvedValueOnce({ ...server, agentIds: merged })
    const state = useMcpSettings(options)
    state.mcpServers.value = [server]

    await state.addMcpToAgent(server)

    expect(ElMessageBox.confirm).not.toHaveBeenCalled()
    expect(api.setMcpAgents).toHaveBeenCalledWith('other', merged, undefined)
  })

  it('asks before the last ownership is removed and then makes the server generic', async () => {
    const owned: McpServerConfig = { name: 'solo', url: 'https://example.test', type: 'Http', agentIds: ['agent-1'] }
    vi.mocked(api.setMcpAgents).mockResolvedValueOnce({ ...owned, agentIds: [] })
    const state = useMcpSettings(options)
    state.mcpServers.value = [owned]

    await state.removeMcpFromAgent(owned)

    expect(ElMessageBox.confirm).toHaveBeenCalledTimes(1)
    expect(api.setMcpAgents).toHaveBeenCalledWith('solo', [], undefined)
    expect(state.mcpServers.value[0]?.agentIds).toEqual([])
  })

  it('keeps the other owners when the current Agent releases a shared server', async () => {
    const owned: McpServerConfig = { name: 'both', url: 'https://example.test', type: 'Http', agentIds: ['agent-1', 'agent-2'] }
    vi.mocked(api.setMcpAgents).mockResolvedValueOnce({ ...owned, agentIds: ['agent-2'] })
    const state = useMcpSettings(options)
    state.mcpServers.value = [owned]

    await state.removeMcpFromAgent(owned)

    expect(ElMessageBox.confirm).not.toHaveBeenCalled()
    expect(api.setMcpAgents).toHaveBeenCalledWith('both', ['agent-2'], undefined)
  })

  it('leaves the ownership untouched when the confirmation is dismissed', async () => {
    const owned: McpServerConfig = { name: 'solo', url: 'https://example.test', type: 'Http', agentIds: ['agent-1'] }
    vi.mocked(ElMessageBox.confirm).mockRejectedValueOnce('cancel')
    const state = useMcpSettings(options)
    state.mcpServers.value = [owned]

    await state.removeMcpFromAgent(owned)

    expect(api.setMcpAgents).not.toHaveBeenCalled()
    expect(options.notifyError).not.toHaveBeenCalled()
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

it('coalesces repeated binding changes for the same MCP', async () => {
  const state = useMcpSettings(options)
  vi.mocked(ElMessageBox.confirm).mockReset()
  const entry: McpServerConfig = { name: 'orders', url: 'https://example.test/orders', type: 'Http', agentIds: [] }
  const save = vi.mocked(api.setMcpAgents).mockClear().mockResolvedValue(entry)
  await Promise.all([state.addMcpToAgent(entry), state.addMcpToAgent({ ...entry })])
  expect(save).toHaveBeenCalledOnce()
})

it('keeps the opened MCP revision and draft when a same-name replacement conflicts', async () => {
  const state = useMcpSettings(options)
  const original: McpServerConfig = { name: 'docs', type: 'Http', url: 'https://example.test', revision: 'original' }
  state.mcpServers.value = [original]
  state.editMcp(original)
  state.mcpDraft.value.url = 'https://edited.test'
  state.mcpServers.value = [{ ...original, revision: 'replacement' }]
  const save = vi.mocked(api.saveMcpProfile).mockRejectedValueOnce(new Error('conflict'))
  await state.saveMcp()
  expect(save).toHaveBeenLastCalledWith('docs', expect.objectContaining({ revision: 'original' }), false)
  expect(state.showMcpEditor.value).toBe(true)
  expect(state.mcpDraft.value.url).toBe('https://edited.test')
  expect(state.mcpServers.value[0].revision).toBe('replacement')
})

it('preserves concurrent ownership changes on ordinary MCP edits but sends explicit unbinding', async () => {
  const state = useMcpSettings(options)
  const original: McpServerConfig = { name: 'work', type: 'Http', url: 'https://example.test', agentIds: ['a', 'b'] }
  const persisted = { ...original, agentIds: ['other'] }
  const save = vi.mocked(api.saveMcpProfile).mockClear().mockResolvedValueOnce(persisted)
  state.mcpServers.value = [original]
  state.editMcp(original)
  state.mcpDraft.value.agentIds = ['b', 'a']
  await state.saveMcp()
  expect(save.mock.calls[0][2]).toBe(false)
  expect(save.mock.calls[0][1]).not.toHaveProperty('agentIds')
  expect(state.mcpServers.value[0].agentIds).toEqual(['other'])
  state.editMcp(persisted)
  state.mcpDraft.value.agentIds = []
  save.mockResolvedValueOnce({ ...persisted, agentIds: [] })
  await state.saveMcp()
  expect(save.mock.calls[1][1].agentIds).toEqual([])
})
