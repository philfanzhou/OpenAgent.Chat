import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { ElMessageBox } from 'element-plus'
import * as http from '../shared/api/http'
import { api as authApi } from '../features/auth/api'
import { api as agentsApi } from '../features/agents/api'
import { api as mcpApi } from '../features/mcp/api'
import { api as modelsApi } from '../features/models/api'
import { api as ragApi } from '../features/rag/api'
import { api as skillsApi } from '../features/skills/api'
import type { CurrentUserContext, AgentConfigEntity, AgentSummary, RagInstanceConfig } from '../shared/contracts/types'
import { useAgentResources } from './useAgentResources'
import { useSettings } from './useSettings'

vi.mock('element-plus', () => ({ ElMessage: { success: vi.fn(), warning: vi.fn() }, ElMessageBox: { confirm: vi.fn() } }))
vi.mock('../shared/api/http', async importOriginal => ({ ...await importOriginal<typeof import('../shared/api/http')>(), getTenantId: vi.fn(() => 'tenant-1') }))

function settings() {
  const options = {
    currentUser: ref<CurrentUserContext | null>(null), onAgentFallback: vi.fn(),
    agents: ref<AgentSummary[]>([]), selectedAgentId: ref('agent-1'), selectedLlmProfileId: ref(''),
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

// loadConfig 同时拉取当前用户可见的 MCP / Skill 目录与 RAG 实例；测试里让它们保持为空。
function stubCatalogs() {
  vi.spyOn(mcpApi, 'listMcpProfiles').mockResolvedValue([])
  vi.spyOn(skillsApi, 'listSkills').mockResolvedValue([])
  vi.spyOn(ragApi, 'listRagInstances').mockResolvedValue([])
  vi.spyOn(modelsApi, 'listLlmProfiles').mockResolvedValue([])
}

const ragInstance: RagInstanceConfig = { id: 'rag-1', name: 'K', enabled: true, type: 'ragflow', collectionName: 'c', apiEndpoint: 'http://rag' }

beforeEach(() => vi.restoreAllMocks())

describe('settings composition', () => {
  const user = { tenantId: 'tenant-1', userId: 'u', roles: [], groups: [], audience: [], isAuthenticated: true }

  it('reloads the authorized catalog even if settings close before the identity response', async () => {
    const { state, options } = settings()
    options.currentUser.value = user
    state.showSettings.value = true
    vi.spyOn(authApi, 'getCurrentUser').mockResolvedValue(user)
    const list = vi.spyOn(agentsApi, 'listAgents').mockResolvedValue([])
    const pending = state.refreshPermissions(true)
    state.showSettings.value = false
    await pending
    expect(list).toHaveBeenCalledOnce()
    expect(options.onAgentFallback).toHaveBeenCalledOnce()
  })

  it('keeps a forced reload across another permission check but discards it on workspace reset', async () => {
    const { state, options } = settings()
    options.currentUser.value = user
    vi.spyOn(authApi, 'getCurrentUser').mockResolvedValue(user)
    const list = vi.spyOn(agentsApi, 'listAgents').mockResolvedValue([])
    await Promise.all([state.refreshPermissions(true), state.refreshPermissions()])
    expect(list).toHaveBeenCalledOnce()
    const pending = state.refreshPermissions(true)
    state.resetSettings()
    await pending
    await state.refreshPermissions()
    expect(list).toHaveBeenCalledOnce()
  })

  it('clears previously visible resources when role policies change', async () => {
    const { state, options } = settings()
    state.config.value = agentConfig()
    state.skillCatalog.value = [{ skillId: 'private', name: 'Private', enabled: true, agentIds: ['agent-1'] }]
    state.mcpServers.value = [{ name: 'internal', type: 'Http', url: 'http://internal', agentIds: ['agent-1'] }]
    state.allRagInstances.value = [{ agentId: 'agent-1', instance: ragInstance }]
    vi.spyOn(agentsApi, 'listAgents').mockResolvedValue([])
    await state.refreshAccess()
    expect(state.config.value).toBeNull()
    expect(state.skillCatalog.value).toEqual([])
    expect(state.mcpServers.value).toEqual([])
    expect(state.allRagInstances.value).toEqual([])
    expect(options.agents.value).toEqual([])
  })

  it('discards in-flight catalog and picker results when access changes', async () => {
    const { state, options } = settings()
    vi.spyOn(agentsApi, 'listAgents').mockResolvedValue([])
    vi.spyOn(mcpApi, 'listMcpProfiles').mockResolvedValue([{ name: 'old', type: 'Http', url: 'http://old' }])
    vi.spyOn(skillsApi, 'listSkills').mockResolvedValue([{ skillId: 'old', name: 'Old', enabled: true }])
    vi.spyOn(ragApi, 'listRagInstances').mockResolvedValue([{ agentId: 'agent-1', instance: ragInstance }])

    await Promise.all([state.loadMcpProfiles('agent-1'), state.loadSkillCatalog(), state.loadRagInstances(), state.refreshAccess()])

    expect([state.mcpServers.value, state.skillCatalog.value, state.allRagInstances.value]).toEqual([[], [], []])
    expect(state.skillCatalogLoaded.value).toBe(false)
    expect(options.notifyError).not.toHaveBeenCalled()
  })

  it('keeps the latest catalog and suppresses superseded errors', async () => {
    const { state, options } = settings()
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    vi.spyOn(skillsApi, 'listSkills')
      .mockImplementationOnce(async () => { await gate; return [] })
      .mockResolvedValueOnce([{ skillId: 'new', name: 'New', enabled: true }])
    vi.spyOn(mcpApi, 'listMcpProfiles')
      .mockImplementationOnce(async () => { await gate; throw new Error('obsolete') })
      .mockResolvedValueOnce([])

    const slow = Promise.all([state.loadSkillCatalog(), state.loadMcpProfiles()])
    await Promise.all([state.loadSkillCatalog(), state.loadMcpProfiles()])
    release()
    await slow

    expect(state.skillCatalog.value.map(item => item.skillId)).toEqual(['new'])
    expect(state.skillCatalogLoaded.value).toBe(true)
    expect(options.notifyError).not.toHaveBeenCalled()
  })

  it('rejects an invalid agent response before opening the editor', async () => {
    const { state, options } = settings()
    vi.spyOn(agentsApi, 'getAgentConfig').mockResolvedValue([] as unknown as AgentConfigEntity)
    await state.editAgent('agent-1')
    expect(options.notifyError).toHaveBeenCalledWith(new Error('未获取到 Agent 配置，请刷新后重试。'))
    expect(state.showAgentEditor.value).toBe(false)
  })

  it('discards a stale loadConfig response after the selection moved on', async () => {
    const { state } = settings()
    stubCatalogs()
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

  it('loads the visible MCP and Skill catalogs together with the Agent config', async () => {
    const { state, options } = settings()
    const server = { name: 'orders', url: 'http://mcp', type: 'Http' as const, agentIds: ['agent-2'] }
    const shared = { ...server, name: 'shared', agentIds: ['agent-2', 'agent-1'] }
    const config = agentConfig()
    config.config.mcp = { servers: [server, shared] }
    vi.spyOn(agentsApi, 'getAgentConfig').mockResolvedValue(config)
    vi.spyOn(mcpApi, 'listMcpProfiles').mockResolvedValue([server, shared])
    vi.spyOn(skillsApi, 'listSkills').mockResolvedValue([{ skillId: 'reports', name: 'Reports', enabled: true, agentIds: [] }])
    vi.spyOn(ragApi, 'listRagInstances').mockResolvedValue([{ agentId: 'agent-2', instance: { id: 'rag-2', name: 'K', enabled: true, type: 'ragflow', collectionName: 'c', apiEndpoint: 'http://rag' } }])

    await state.loadConfig()

    expect(mcpApi.listMcpProfiles).toHaveBeenCalledWith('agent-1')
    expect(state.mcpServers.value).toEqual([shared])
    expect(state.legacyInlineMcpServers.value).toEqual([shared])
    expect(state.skillCatalog.value).toEqual([expect.objectContaining({ skillId: 'reports' })])
    expect(state.allRagInstances.value).toEqual([expect.objectContaining({ agentId: 'agent-2' })])
    expect(options.notifyError).not.toHaveBeenCalled()
  })

  it('keeps version metadata intact when editing a Skill package', async () => {
    const { state } = settings()
    const skill = { skillId: 'reports', name: 'reports', enabled: false }
    const markdown = '---\nname: reports\ndescription: report\nmetadata:\n  version: 1.2.3\n---\nBody'
    vi.spyOn(skillsApi, 'getSkillSource').mockResolvedValue({ markdown })
    const save = vi.spyOn(skillsApi, 'updateSkillSource').mockResolvedValue(skill)
    await state.editSkill(skill)
    expect(state.skillEditorMode.value).toBe('markdown')
    state.switchSkillEditorMode()
    expect(state.skillEditorMode.value).toBe('markdown')
    await state.saveTextSkill()
    expect(save).toHaveBeenCalledWith('reports', markdown, [], 2, '1')
  })

  it('stages large Skill selections once and preserves a pending removal without saving', () => {
    const { state } = settings()
    state.config.value = agentConfig()
    state.skillCatalog.value = Array.from({ length: 1000 }, (_, i) => ({
      skillId: 's' + i, name: 'Skill ' + i, enabled: true, agentIds: i < 2 ? ['agent-1'] : [],
    }))
    const save = vi.spyOn(skillsApi, 'setSkillAgents')
    const selection = useAgentResources(state)
    selection.toggle('skill/s0')
    const keys = new Set(selection.rows.value.map(row => row.key))
    selection.add('Skill', keys)
    selection.add('Skill', keys)

    expect(selection.adding.value).toBe(998)
    expect(selection.pending.value).toHaveLength(999)
    expect(selection.pending.value.filter(row => row.bound).map(row => row.key)).toEqual(['skill/s0'])
    expect(save).not.toHaveBeenCalled()
  })

  it('restricts additions by category, MCP visibility and RAG source permissions', () => {
    const { state } = settings()
    state.config.value = agentConfig()
    const generic = { name: 'shared', type: 'Http' as const, url: 'https://example.test', agentIds: [] }
    state.mcpServers.value = [generic, { ...generic, name: 'hidden', agentIds: ['agent-2'] }]
    state.allRagInstances.value = [
      { agentId: 'agent-2', sourceVersion: null, instance: { ...ragInstance, agentIds: [] } },
      { agentId: 'agent-3', sourceVersion: '2', instance: { ...ragInstance, agentIds: [] } },
    ]
    const selection = useAgentResources(state)
    const keys = new Set(selection.rows.value.map(row => row.key))
    expect(keys.has('mcp/hidden')).toBe(false)
    keys.add('mcp/hidden')
    selection.add('MCP', keys)
    expect(selection.pending.value.map(row => row.key)).toEqual(['mcp/shared'])
    selection.add('RAG', keys)
    expect(selection.pending.value).toHaveLength(2)
    expect(selection.pending.value.find(row => row.kind === 'RAG')).toMatchObject({ readonly: false })
  })

  it('never reverses staged additions or removals when a refreshed catalog already reflects them', async () => {
    const { state } = settings()
    state.config.value = agentConfig()
    const add = { skillId: 'add', name: 'Add', enabled: true, agentIds: ['agent-2'] }
    const remove = { ...add, skillId: 'remove', name: 'Remove', agentIds: ['agent-2', 'agent-1'] }
    const keep = { ...add, skillId: 'keep', name: 'Keep', currentVersion: '4' }
    state.skillCatalog.value = [add, remove, keep]
    const selection = useAgentResources(state)
    selection.add('Skill', new Set(['skill/add', 'skill/keep']))
    selection.toggle('skill/remove')
    expect(selection.pending.value).toHaveLength(3)

    state.skillCatalog.value = [{ ...add, agentIds: remove.agentIds }, { ...remove, agentIds: add.agentIds }, keep]
    expect(selection.pending.value.map(row => row.key)).toEqual(['skill/keep'])
    const save = vi.spyOn(skillsApi, 'setSkillAgents').mockResolvedValue({ ...keep, agentIds: ['agent-2', 'agent-1'] })
    await selection.apply()
    expect(save).toHaveBeenCalledExactlyOnceWith('keep', ['agent-2', 'agent-1'], '4')
  })

  it('confirms a generic Skill by ID and keeps the last binding on dismissal', async () => {
    const { state, options } = settings()
    state.config.value = agentConfig()
    const generic = { skillId: 'reports', name: '', enabled: true, agentIds: [] }
    const bound = { ...generic, agentIds: ['agent-1'] }
    const save = vi.spyOn(skillsApi, 'setSkillAgents').mockResolvedValue(bound)
    const confirm = vi.mocked(ElMessageBox.confirm)
    confirm.mockReset()

    state.skillCatalog.value = [generic]
    const selection = useAgentResources(state)
    selection.toggle('skill/reports')
    expect(save).not.toHaveBeenCalled()
    await selection.apply()
    expect(confirm.mock.calls[0][0]).toContain('「reports」')
    expect(save).toHaveBeenCalledWith('reports', ['agent-1'], '1')
    confirm.mockRejectedValueOnce('cancel')
    selection.toggle('skill/reports')
    await selection.apply()
    expect(selection.pending.value).toHaveLength(1)
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenCalledTimes(1)
    expect(options.notifyError).not.toHaveBeenCalled()
  })

  it('keeps only failed bindings for retry, coalesces double saves and confirms generic MCP changes', async () => {
    const { state } = settings()
    state.config.value = agentConfig()
    const mcp = { name: 'tool', type: 'Http' as const, url: 'https://example.test', agentIds: [] }
    const skill = { skillId: 'draft', name: 'task', currentVersion: '3', enabled: true, agentIds: ['agent-2'] }
    state.mcpServers.value = [mcp]
    state.skillCatalog.value = [skill]
    const saveSkill = vi.spyOn(skillsApi, 'setSkillAgents').mockResolvedValue({ ...skill, agentIds: ['agent-2', 'agent-1'] })
    const saveMcp = vi.spyOn(mcpApi, 'setMcpAgents').mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ ...mcp, agentIds: ['agent-1'] })
    const confirm = vi.mocked(ElMessageBox.confirm).mockReset()
    const selection = useAgentResources(state)
    selection.toggle('mcp/tool')
    selection.toggle('skill/draft')
    await Promise.all([selection.apply(), selection.apply()])
    expect(confirm).toHaveBeenCalledOnce()
    expect(confirm.mock.calls[0][0]).toContain('tool')
    expect(saveSkill).toHaveBeenCalledWith('draft', ['agent-2', 'agent-1'], '3')
    expect(saveMcp).toHaveBeenCalledOnce()
    expect([...selection.failed.value]).toEqual(['mcp/tool'])
    await selection.apply()
    expect(saveSkill).toHaveBeenCalledOnce()
    expect(saveMcp).toHaveBeenCalledTimes(2)
    expect(selection.pending.value).toHaveLength(0)
    selection.toggle('mcp/tool')
    confirm.mockRejectedValueOnce('cancel')
    await selection.apply()
    expect(confirm.mock.calls.at(-1)?.[0]).toContain('恢复')
    expect(saveMcp).toHaveBeenCalledTimes(2)
    state.resetSettings()
    expect(selection.changes.value.size).toBe(0)
  })

  it('uses the correct RAG source for each binding, advancing its version without replacing unsaved inputs', async () => {
    const { state } = settings()
    state.config.value = { ...agentConfig(), name: 'unsaved', currentVersion: '3' }
    state.allRagInstances.value = ['agent-1', 'agent-1', 'agent-2', ''].map((agentId, i) => ({
      agentId, sourceVersion: agentId ? '3' : null,
      instance: { ...ragInstance, id: 'kb-' + i, agentIds: ['agent-2'] },
    }))
    const save = vi.spyOn(ragApi, 'setRagAgents').mockImplementation(async (id, agentId, ver, agentIds) =>
      ({ agentId, instance: { ...ragInstance, id, agentIds }, sourceVersion: String(Number(ver) + 1) }))
    const selection = useAgentResources(state)
    expect(selection.rows.value[3].readonly).toBe(true)
    for (const row of selection.rows.value.filter(row => !row.readonly)) selection.toggle(row.key)
    await selection.apply()
    expect(save.mock.calls.map(args => args.slice(0, 3))).toEqual([
      ['kb-0', 'agent-1', '3'], ['kb-1', 'agent-1', '4'], ['kb-2', 'agent-2', '3'],
    ])
    expect(state.config.value).toMatchObject({ name: 'unsaved', currentVersion: '5' })
    expect(state.allRagInstances.value[0].instance.agentIds).toEqual(['agent-2', 'agent-1'])
  })

  it('returns legacy MCP and Skill binding lists unchanged so unassigned resources keep working', async () => {
    const { state } = settings()
    const config = agentConfig()
    config.config.mcp = { enabledServerIds: ['orders', 'ORDERS'], servers: [] }
    config.config.skills = { enabledSkills: ['reports'], instances: [] }
    state.config.value = config
    const save = vi.spyOn(agentsApi, 'saveAgentConfig').mockResolvedValue(config)
    const request = vi.spyOn(http, 'request').mockRejectedValue(new Error('Unexpected resource lookup'))

    await state.saveConfig()

    expect(save).toHaveBeenCalledWith('agent-1', expect.objectContaining({
      config: expect.objectContaining({
        mcp: { enabledServerIds: ['orders', 'ORDERS'], servers: [] },
        skills: { enabledSkills: ['reports'], instances: [] },
      }),
    }))
    expect(request).not.toHaveBeenCalled()
  })

  it('ignores a pending edit after the settings are reset', async () => {
    const { state } = settings()
    stubCatalogs()
    vi.spyOn(agentsApi, 'getAgentConfig').mockResolvedValue(agentConfig())

    const editing = state.editAgent('agent-1')
    state.resetSettings()
    await editing

    expect(state.config.value).toBeNull()
    expect(state.showAgentEditor.value).toBe(false)
  })

  it('edits RAG scope independently of its storage Agent and keeps cancellation local', async () => {
    const { state } = settings()
    state.config.value = agentConfig()
    state.allRagInstances.value = [{ agentId: 'agent-2', sourceVersion: '4', instance: { ...ragInstance, agentIds: [] } }]
    expect(state.availableRag.value).toHaveLength(1)
    state.editRagOf('agent-2', 'rag-1')
    state.ragDraft.value.agentIds?.push('agent-2')
    expect(state.availableRag.value).toHaveLength(1)
    const updated = { ...ragInstance, agentIds: ['agent-2'] }
    const save = vi.spyOn(ragApi, 'saveRag').mockResolvedValue(updated)
    vi.spyOn(ragApi, 'listRagInstances').mockResolvedValue([{ agentId: 'agent-2', instance: updated }])
    await state.saveRag()
    expect(save).toHaveBeenCalledWith('rag-1', 'agent-2', expect.objectContaining({ agentIds: ['agent-2'] }), '4')
    expect(state.availableRag.value).toEqual([])
    expect(state.config.value?.agentId).toBe('agent-1')
    expect(state.config.value?.config.rag?.instances).toEqual([])
  })

  it('deletes the source record and refreshes the RAG catalog', async () => {
    const { state } = settings()
    state.allRagInstances.value = [{ agentId: 'agent-2', sourceVersion: '5', instance: ragInstance }]
    vi.spyOn(ragApi, 'listRagInstances').mockResolvedValue([])
    const spy = vi.spyOn(ragApi, 'deleteRag').mockResolvedValue(undefined)
    await state.deleteRagOf('agent-2', 'rag-1')
    expect(spy).toHaveBeenCalledWith('rag-1', 'agent-2', '5')
    expect(state.allRagInstances.value).toEqual([])
  })

  it('clears capability catalogs and drafts when the selected Agent changes', () => {
    const { state } = settings()
    state.config.value = agentConfig()
    state.mcpServers.value = [{ name: 'private-orders', url: 'http://mcp', type: 'Http', agentIds: ['agent-1'] }]
    state.skillCatalog.value = [{ skillId: 'private-report', name: 'Report', enabled: true, agentIds: ['agent-1'] }]
    state.allRagInstances.value = [{ agentId: 'agent-1', instance: ragInstance }]

    state.handleAgentChange()

    expect(state.mcpServers.value).toEqual([])
    expect(state.skillCatalog.value).toEqual([])
    expect(state.allRagInstances.value).toEqual([])
    expect(state.config.value).toBeNull()
  })

  it('loads another Agent for inline editing without changing the chat', async () => {
    const { state, options } = settings()
    stubCatalogs()
    vi.spyOn(agentsApi, 'getAgentConfig').mockResolvedValue(agentConfig('agent-2'))

    await state.switchToAgent('agent-2')

    expect(options.selectedAgentId.value).toBe('agent-1')
    expect(state.config.value?.agentId).toBe('agent-2')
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

describe('workspace boundaries', () => {
  it.each(['edit', 'create'] as const)('keeps chat selection on %s and cancel', async action => {
    const { state, options } = settings()
    options.selectedLlmProfileId.value = 'chat-model'
    stubCatalogs()
    vi.spyOn(agentsApi, 'getAgentConfig').mockResolvedValue(agentConfig('agent-2'))
    if (action === 'edit') await state.editAgent('agent-2')
    else await state.createAgent()
    expect(state.showAgentEditor.value).toBe(true)
    state.showAgentEditor.value = false
    expect(options.selectedAgentId.value).toBe('agent-1')
    expect(options.selectedLlmProfileId.value).toBe('chat-model')
  })

})

describe('settings and chat selection are independent', () => {
  it('discards a new draft and edits a different agent without switching the chat', async () => {
    const { state, options } = settings()
    stubCatalogs()
    await state.createAgent()
    expect(state.config.value?.agentId).not.toBe('agent-1')
    state.showAgentEditor.value = false
    expect(state.config.value).toBeNull()
    expect(options.selectedAgentId.value).toBe('agent-1')
    vi.spyOn(agentsApi, 'getAgentConfig').mockResolvedValue(agentConfig('agent-2'))
    vi.spyOn(agentsApi, 'saveAgentConfig').mockResolvedValue(agentConfig('agent-2'))
    await state.editAgent('agent-2')
    expect(state.config.value?.agentId).toBe('agent-2')
    expect(options.selectedAgentId.value).toBe('agent-1')
    await state.saveConfig()
    expect(options.selectedAgentId.value).toBe('agent-1')
  })

  it('ignores a delayed Agent list after refreshing permissions', async () => {
    const { state, options } = settings()
    const summary = { tenantId: 't', agentId: 'agent-1', status: 2, name: 'current', currentVersion: '', description: '' }
    let release!: () => void
    const wait = new Promise<void>(resolve => { release = resolve })
    vi.spyOn(agentsApi, 'listAgents').mockImplementationOnce(async () => {
      await wait
      return [{ ...summary, name: 'old' }]
    }).mockResolvedValue([summary])
    const pending = state.refreshAgents(false)
    await state.refreshAccess()
    expect(state.refreshingAgents.value).toBe(false)
    release()
    await pending
    expect(options.agents.value).toEqual([summary])
  })

  it('does not restore a late model list or a late save after resetting the workspace', async () => {
    const { state, options } = settings()
    const profile = { ...state.llmDraft.value, id: 'm', name: 'model', endpoint: 'https://example.org', modelId: 'm' }
    vi.spyOn(modelsApi, 'listLlmProfiles').mockResolvedValue([profile])
    vi.spyOn(modelsApi, 'saveLlmProfile').mockResolvedValue(profile)
    state.llmDraft.value = profile
    const pending = Promise.all([state.loadLlmProfiles(), state.saveLlm()])
    state.resetSettings()
    await pending
    expect(state.llmProfiles.value).toEqual([])
    expect(state.selectedLlmIndex.value).toBe(-1)
    expect(options.selectedLlmProfileId.value).toBe('')
  })
})

it('deletes an inline Skill only after confirmation for the same draft', async () => {
  stubCatalogs()
  const { state, options } = settings()
  const legacy = { skillId: 'old', name: 'Old', enabled: true }
  state.config.value = agentConfig()
  state.config.value.config.skills.instances = [legacy]
  vi.mocked(ElMessageBox.confirm).mockReset()
  await state.removeLegacySkill('old')
  expect(ElMessageBox.confirm).not.toHaveBeenCalled()
  await state.loadSkillCatalog()
  const remove = vi.spyOn(skillsApi, 'deleteSkillPackage').mockRejectedValue(new Error('save failed'))
  vi.mocked(ElMessageBox.confirm).mockRejectedValueOnce('cancel')
  await state.removeLegacySkill('old')
  expect(remove).not.toHaveBeenCalled()
  expect(options.notifyError).not.toHaveBeenCalled()
  expect(ElMessageBox.confirm).toHaveBeenCalledOnce()
  vi.mocked(ElMessageBox.confirm).mockReset()
  const pending = state.removeLegacySkill('old')
  state.config.value = agentConfig('other')
  state.config.value.config.skills.instances = [legacy]
  await pending
  expect(remove).not.toHaveBeenCalled()
  await Promise.all([state.removeLegacySkill('old'), state.removeLegacySkill('old')])
  expect(remove).toHaveBeenCalledExactlyOnceWith('other', 'old')
  expect(state.deletingSkill.value).toBe(false)
})
