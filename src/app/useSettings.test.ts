import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { api as agentsApi } from '../features/agents/api'
import { api as mcpApi } from '../features/mcp/api'
import { api as modelsApi } from '../features/models/api'
import { api as ragApi } from '../features/rag/api'
import { getTenantId } from '../shared/api/http'
import type { AgentConfigEntity, AgentSummary, ConnectionMode } from '../shared/contracts/types'
import { useSettings } from './useSettings'

vi.mock('element-plus', () => ({ ElMessage: { success: vi.fn(), warning: vi.fn() }, ElMessageBox: { confirm: vi.fn() } }))
vi.mock('../shared/api/http', async importOriginal => ({ ...await importOriginal<typeof import('../shared/api/http')>(), getTenantId: vi.fn(() => 'tenant-1') }))

function settings() {
  const options = {
    agents: ref<AgentSummary[]>([]), selectedAgentId: ref('agent-1'), selectedLlmProfileId: ref(''),
    connectionMode: ref<ConnectionMode>('engine'), routerUrl: ref(''), engineUrl: ref('http://engine'),
    notifyError: vi.fn(),
  }
  return { state: useSettings(options), options }
}

function agentConfig(agentId = 'agent-1', name = 'Agent'): AgentConfigEntity {
  return {
    agentId, name, description: '', status: 0, currentVersion: '',
    config: {
      instructions: '', mcp: { servers: [] },
      skills: { enabledSkills: [], instances: [] }, rag: { enabled: false, enabledRagInstanceIds: [], instances: [] },
    },
  }
}

beforeEach(() => vi.restoreAllMocks())

describe('settings composition', () => {
  it('rejects an invalid agent response before opening the editor', async () => {
    const { state, options } = settings()
    vi.spyOn(agentsApi, 'getAgentConfig').mockResolvedValue([] as unknown as AgentConfigEntity)
    await state.editAgent('agent-1')
    expect(options.notifyError).toHaveBeenCalledWith(new Error('未获取到 Agent 配置，请刷新后重试。'))
    expect(state.showAgentEditor.value).toBe(false)
  })

  it('discards a stale loadConfig response after the selection moved on', async () => {
    const { state } = settings()
    let releaseSlow: () => void = () => {}
    const gate = new Promise<void>(resolve => { releaseSlow = resolve })
    const spy = vi.spyOn(agentsApi, 'getAgentConfig')
      .mockImplementationOnce(() => gate.then(() => agentConfig('agent-1', 'Slow')))
      .mockResolvedValueOnce(agentConfig('agent-2', 'Fast'))

    const slow = state.loadConfig('agent-1')
    await state.loadConfig('agent-2')
    releaseSlow()
    await slow

    expect(spy).toHaveBeenCalledTimes(2)
    // The late agent-1 response must not overwrite the newer agent-2 state.
    expect(state.config.value?.agentId).toBe('agent-2')
    expect(state.config.value?.name).toBe('Fast')
  })
  it('keeps one MCP binding when a legacy server differs only in case', async () => {
    const { state } = settings()
    const server = { name: 'Orders', url: 'http://mcp', type: 'Http' as const }
    const config = agentConfig()
    config.config.mcp = { enabledServerIds: ['orders', 'ORDERS'], servers: [server] }
    vi.spyOn(agentsApi, 'getAgentConfig').mockResolvedValue(config)
    const lookup = vi.spyOn(mcpApi, 'getMcpProfile').mockRejectedValue(new Error('legacy only'))

    await state.loadConfig()

    expect(lookup).toHaveBeenCalledExactlyOnceWith('orders')
    expect(state.boundMcpServers.value).toEqual([server])
    state.toggleMcpBinding(server, true)
    expect(state.agentMcpIds.value).toEqual(['orders'])
    state.toggleMcpBinding(server, false)
    expect(state.agentMcpIds.value).toEqual([])
  })

  it('ignores a pending edit after the settings are reset', async () => {
    const { state } = settings()
    vi.spyOn(agentsApi, 'getAgentConfig').mockResolvedValue(agentConfig())

    const editing = state.editAgent('agent-1')
    state.resetSettings()
    await editing

    expect(state.config.value).toBeNull()
    expect(state.showAgentEditor.value).toBe(false)
  })

  it('saves bindings selected in independent modules through the Agent configuration', async () => {
    const { state, options } = settings()
    const config = agentConfig()
    state.config.value = config
    state.toggleMcpBinding({ name: 'orders', url: 'http://mcp', type: 'Http' }, true)
    state.toggleSkillBinding({ skillId: 'reports', name: 'Reports', enabled: false }, true)
    const save = vi.spyOn(agentsApi, 'saveAgentConfig').mockResolvedValue(config)

    await state.saveConfig()

    expect(save).toHaveBeenCalledWith('agent-1', expect.objectContaining({
      config: expect.objectContaining({
        mcp: { enabledServerIds: ['orders'], servers: [] },
        skills: { enabledSkills: ['reports'], instances: [] },
      }),
    }))
    expect(options.agents.value[0]?.tenantId).toBe(getTenantId())
    expect(options.notifyError).not.toHaveBeenCalled()
  })

const ragInstance: import('../shared/contracts/types').RagInstanceConfig = { id: 'rag-1', name: 'K', enabled: true, type: 'ragflow', collectionName: 'c', apiEndpoint: 'http://rag' }
  it('removes a deleted RAG instance from the agent config bindings', async () => {
    const { state } = settings()
    state.config.value = {
      agentId: 'agent-1', name: 'Agent', description: '', status: 0, currentVersion: '',
      config: {
        instructions: '', mcp: { servers: [] },
        skills: { enabledSkills: [], instances: [] },
        rag: { enabled: true, enabledRagInstanceIds: ['rag-1'], instances: [ragInstance] },
      },
    }
    state.ragInstances.value = [ragInstance]
    state.selectedRagIndex.value = 0
    const spy = vi.spyOn(ragApi, 'deleteRag').mockResolvedValue(undefined)

    await state.deleteRag()

    expect(spy).toHaveBeenCalledWith('rag-1', 'agent-1')
    expect(state.config.value?.config.rag?.enabledRagInstanceIds).toEqual([])
    expect(state.config.value?.config.rag?.instances).toEqual([])
    expect(state.ragInstances.value).toEqual([])
  })
  it('clears capability bindings when the selected Agent changes', () => {
    const { state } = settings()
    state.toggleMcpBinding({ name: 'private-orders', url: 'http://mcp', type: 'Http' }, true)
    state.toggleSkillBinding({ skillId: 'private-report', name: 'Report', enabled: false }, true)
    state.ragInstances.value = [{ id: 'private-knowledge', name: 'Knowledge', enabled: true, type: 'ragflow', collectionName: 'default', apiEndpoint: 'http://rag' }]

    state.handleAgentChange()

    expect(state.boundMcpServers.value).toEqual([])
    expect(state.boundSkills.value).toEqual([])
    expect(state.ragInstances.value).toEqual([])
    expect(state.config.value).toBeNull()
  })

  it('closes module editors and removes MCP diagnostics when the workspace is reset', async () => {
    const { state } = settings()
    state.showLlmEditor.value = true
    state.showMcpEditor.value = true
    vi.spyOn(mcpApi, 'testConnection').mockResolvedValue({
      success: true, connected: true, latencyMs: 10,
      serverName: 'tools', serverVersion: '1', protocolVersion: '2025-11-25', tools: [], error: null,
    })
    await state.testMcp({ name: 'private-tools', url: 'http://mcp', type: 'Http' })

    state.resetSettings()

    expect(state.showLlmEditor.value).toBe(false)
    expect(state.showMcpEditor.value).toBe(false)
    expect(state.mcpTestTarget.value).toBeNull()
    expect(state.mcpTestResult.value).toBeNull()
  })

  it('keeps module failures in the shared error presentation flow', async () => {
    const { state, options } = settings()
    const error = new Error('MCP catalog unavailable')
    vi.spyOn(mcpApi, 'listMcpProfiles').mockRejectedValue(error)
    vi.spyOn(modelsApi, 'listLlmProfiles').mockResolvedValue([])

    await state.loadMcpProfiles()

    expect(options.notifyError).toHaveBeenCalledWith(error)
  })
})


