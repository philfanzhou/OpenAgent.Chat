import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { ElMessageBox } from 'element-plus'
import * as http from '../shared/api/http'
import { api as authApi } from '../features/auth/api'
import { api as agentsApi } from '../features/agents/api'
import { api as mcpApi } from '../features/mcp/api'
import { api as modelsApi } from '../features/models/api'
import { api as ragApi } from '../features/rag/api'
import { runtimeApi } from '../features/runtimes/api'
import { api as skillsApi } from '../features/skills/api'
import type { CurrentUserContext, AgentConfigEntity, AgentSummary, RagInstanceConfig } from '../shared/contracts/types'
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
    state.allRagInstances.value = [{ agentId: 'agent-1', selectionKey: 'local', instance: ragInstance }]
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
    vi.spyOn(ragApi, 'listRagInstances').mockResolvedValue([{ agentId: 'agent-1', selectionKey: 'local', instance: ragInstance }])

    const [mcp, skills, rag] = await Promise.all([state.loadMcpProfiles('agent-1'), state.loadSkillCatalog(), state.loadRagInstances(), state.refreshAccess()])

    expect([state.mcpServers.value, state.skillCatalog.value, state.allRagInstances.value]).toEqual([[], [], []])
    expect([mcp, skills, rag]).toEqual([false, false, false])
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
    expect([state.loadingSkills.value, state.loadingMcp.value]).toEqual([true, true])
    const current = await Promise.all([state.loadSkillCatalog(), state.loadMcpProfiles()])
    expect([state.loadingSkills.value, state.loadingMcp.value]).toEqual([false, false])
    release()
    await slow

    expect(state.skillCatalog.value.map(item => item.skillId)).toEqual(['new'])
    expect(current).toEqual([true, true])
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
    expect(state.loadingAgentId.value).toBe('agent-1')
    await state.loadConfig('agent-2')
    expect(state.loadingAgentId.value).toBe('')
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
    vi.spyOn(ragApi, 'listRagInstances').mockResolvedValue([{ agentId: 'agent-2', selectionKey: 'other', instance: { id: 'rag-2', name: 'K', enabled: true, type: 'ragflow', collectionName: 'c', apiEndpoint: 'http://rag' } }])

    await state.loadConfig()

    expect(mcpApi.listMcpProfiles).toHaveBeenCalledWith('agent-1')
    expect(state.mcpServers.value).toEqual([shared])
    expect(skillsApi.listSkills).toHaveBeenCalledWith('agent-1')
    expect(ragApi.listRagInstances).toHaveBeenCalledWith('agent-1')
    expect(state.selection.rows.value.map(row => row.key)).toEqual(['skill/reports', 'mcp/shared'])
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
    expect(save).toHaveBeenCalledWith('reports', markdown, undefined, 2, '1')
  })

  it('blocks an image connection as a chat default and leaves image bindings to the API', async () => {
    const { state, options } = settings()
    const config = agentConfig()
    const openCode = { defaultLlmProfileId: 'art', imageModels: [{ profileId: 'art' }] }
    config.config.openCode = openCode
    state.config.value = config
    state.llmProfiles.value = [
      { ...state.llmDraft.value, id: 'art', format: 'OpenAIImages' },
      { ...state.llmDraft.value, id: 'vision', modality: 'Multimodal' },
    ]
    const save = vi.spyOn(agentsApi, 'saveAgentConfig').mockResolvedValue(config)
    await state.saveConfig()
    expect(save).not.toHaveBeenCalled()
    expect(options.notifyError).toHaveBeenCalledOnce()

    openCode.defaultLlmProfileId = 'vision'
    await state.saveConfig()
    expect(save.mock.calls[0]?.[1].config.openCode).toEqual({ defaultLlmProfileId: 'vision' })
    expect(openCode.imageModels).toHaveLength(1)
  })

  it('creates an Agent with three explicit empty selections', async () => {
    const { state } = settings()
    stubCatalogs()
    await state.createAgent()
    const draft = state.config.value!
    draft.name = 'New'
    const save = vi.spyOn(agentsApi, 'saveAgentConfig').mockResolvedValue(draft)
    await state.saveConfig()
    expect(save.mock.calls[0][2]).toBe(true)
    expect(save.mock.calls[0][1].config).toMatchObject({
      skills: { selectedSkillIds: [] }, mcp: { selectedServerIds: [] }, rag: { selectedInstanceKeys: [] },
    })
  })

  it('keeps the new Agent draft for both known and concurrent ID collisions', async () => {
    const { state, options } = settings()
    options.agents.value = [{ ...agentConfig('existing'), tenantId: 'tenant-1' }]
    await state.createAgent()
    const draft = state.config.value!
    draft.agentId = ' existing '
    draft.name = 'New'
    const conflict = new http.ApiError('conflict', 409)
    const save = vi.spyOn(agentsApi, 'saveAgentConfig').mockRejectedValue(conflict)
    await state.saveConfig()
    expect(save).not.toHaveBeenCalled()
    expect(options.notifyError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('已存在') }))
    draft.agentId = 'racing'
    await state.saveConfig()
    expect(save).toHaveBeenCalledWith('racing', draft, true)
    expect(options.notifyError).toHaveBeenLastCalledWith(conflict)
    expect(state.config.value).toBe(draft)
    expect(state.showAgentEditor.value).toBe(true)
    expect(options.agents.value.map(agent => agent.agentId)).toEqual(['existing'])
  })

  it('protects model creation without blocking edits of the same ID', async () => {
    const { state, options } = settings()
    const existing = { ...state.llmDraft.value, id: 'existing', name: 'Original', modelId: 'model', endpoint: 'https://example.test' }
    state.llmProfiles.value = [existing]
    const save = vi.spyOn(modelsApi, 'saveLlmProfile').mockRejectedValue(new http.ApiError('conflict', 409))
    state.newLlm()
    const test = vi.spyOn(modelsApi, 'testLlmProfile').mockResolvedValue({ success: true, connected: true, latencyMs: 1 })
    state.llmDraft.value = { ...existing, id: ' existing ', name: 'New' }
    await state.testLlm()
    expect(test).not.toHaveBeenCalled()
    await state.saveLlm()
    expect(save).not.toHaveBeenCalled()
    expect(options.notifyError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('已存在') }))
    state.llmDraft.value.id = 'racing'
    await state.saveLlm()
    expect(save).toHaveBeenCalledWith(null, state.llmDraft.value)
    expect(state.showLlmEditor.value).toBe(true)
    expect(state.llmProfiles.value).toEqual([existing])
    state.editLlm(0)
    await state.saveLlm()
    expect(save).toHaveBeenLastCalledWith('existing', existing)
    await state.testLlm()
    expect(test).toHaveBeenCalledWith(existing)
  })

  it('stages a large selection once, supports clearing and undoing, and keeps the original draft', async () => {
    const { state } = settings()
    const draft = agentConfig()
    draft.config.skills.selectedSkillIds = ['s0']
    state.config.value = draft
    state.skillCatalog.value = Array.from({ length: 1000 }, (_, i) => ({
      skillId: 's' + i, name: 'Skill ' + i, enabled: true, agentIds: [],
    }))
    const selection = state.selection
    const keys = new Set(selection.rows.value.map(row => row.key))
    selection.add('Skill', keys)
    selection.add('Skill', keys)
    expect(selection.adding.value).toBe(999)
    expect(selection.selectedCount.value).toBe(1000)
    await selection.removeAll('Skill')
    expect(selection.selectedCount.value).toBe(0)
    expect(selection.pending.value.map(row => row.key)).toEqual(['skill/s0'])
    selection.add('Skill', new Set(['skill/s0', 'skill/s999']))
    expect(selection.pending.value.map(row => row.key)).toEqual(['skill/s999'])
    selection.reset()
    expect(selection.pending.value).toHaveLength(0)
    expect(draft.config.skills.selectedSkillIds).toEqual(['s0'])
  })

  it('saves the Agent and all three selections once without writing any resource scope', async () => {
    const { state } = settings()
    const draft = agentConfig()
    draft.config.skills.selectedSkillIds = []
    draft.config.mcp.selectedServerIds = []
    draft.config.rag.selectedInstanceKeys = []
    state.config.value = draft
    state.showAgentEditor.value = true
    const skill = { skillId: 'refund', name: '退款指引', enabled: true, agentIds: [] }
    const mcp = { name: 'lookup', type: 'Http' as const, url: 'https://example.test', agentIds: ['agent-1', 'agent-2'] }
    state.skillCatalog.value = [skill, { ...skill, skillId: 'private', agentIds: ['agent-2'] }]
    state.mcpServers.value = [mcp, { ...mcp, name: 'hidden', agentIds: ['agent-2'] }]
    state.allRagInstances.value = [
      { agentId: '', sourceVersion: null, selectionKey: 'opaque/other', instance: { ...ragInstance, agentIds: ['agent-1'] } },
      { agentId: 'agent-2', selectionKey: 'opaque/shared', instance: { ...ragInstance, agentIds: [] } },
      { agentId: 'agent-1', selectionKey: 'opaque/local', instance: ragInstance },
      { agentId: 'agent-2', selectionKey: 'opaque/restricted', instance: { ...ragInstance, agentIds: ['agent-2'] } },
      { agentId: 'agent-2', selectionKey: 'opaque/legacy', instance: ragInstance },
    ]
    const { selection } = state
    const keys = new Set(selection.rows.value.map(row => row.key))
    expect(keys).toEqual(new Set(['skill/refund', 'mcp/lookup', 'rag/opaque/other', 'rag/opaque/shared', 'rag/opaque/local']))
    expect(selection.selectedCount.value).toBe(0)
    const save = vi.spyOn(agentsApi, 'saveAgentConfig').mockResolvedValue(agentConfig())
    const request = vi.spyOn(http, 'request').mockRejectedValue(new Error('Unexpected resource write'))
    selection.add('MCP', new Set([...keys, 'mcp/hidden']))
    expect(selection.pending.value.map(row => row.key)).toEqual(['mcp/lookup'])
    selection.add('Skill', new Set([...keys, 'skill/private']))
    selection.add('RAG', keys)
    state.config.value.name = 'Changed'
    expect(save).not.toHaveBeenCalled()
    await Promise.all([state.saveConfig(), state.saveConfig()])
    expect(save).toHaveBeenCalledExactlyOnceWith('agent-1', expect.objectContaining({
      name: 'Changed',
      config: expect.objectContaining({
        skills: { ...draft.config.skills, selectedSkillIds: ['refund'] },
        mcp: { ...draft.config.mcp, selectedServerIds: ['lookup'] },
        rag: { ...draft.config.rag, selectedInstanceKeys: ['opaque/other', 'opaque/shared', 'opaque/local'] },
      }),
    }), false)
    expect(request).not.toHaveBeenCalled()
    expect(skill.agentIds).toEqual([])
    expect(mcp.agentIds).toEqual(['agent-1', 'agent-2'])
    expect(state.showAgentEditor.value).toBe(false)
    expect(selection.pending.value).toHaveLength(0)
  })

  it.each(['close', 'cancel'])('keeps the row on dismissal and only writes after explicit save (%s)', async action => {
    const { state, options } = settings()
    state.config.value = agentConfig()
    state.showAgentEditor.value = true
    state.skillCatalog.value = [{ skillId: 'legacy', name: 'Legacy', enabled: true }]
    state.mcpServers.value = [{ name: 'orders', type: 'Http', url: 'http://mcp' }]
    const confirm = vi.mocked(ElMessageBox.confirm).mockClear().mockRejectedValueOnce(action)
    const save = vi.spyOn(agentsApi, 'saveAgentConfig').mockResolvedValue(agentConfig())
    const { selection } = state
    await selection.toggle('skill/legacy')
    expect(confirm).toHaveBeenCalledExactlyOnceWith(expect.anything(), '确认移除 1 项资源？', expect.anything())
    expect(selection.pending.value).toHaveLength(0)
    expect(selection.selectedRows.value).toHaveLength(2)
    expect(options.notifyError).not.toHaveBeenCalled()
    await Promise.all([selection.toggle('skill/legacy'), selection.toggle('skill/legacy')])
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(selection.selectedRows.value.map(row => row.key)).toEqual(['mcp/orders'])
    expect(selection.pending.value.map(row => row.key)).toEqual(['skill/legacy'])
    expect(state.config.value.config.skills.selectedSkillIds).toBeUndefined()
    expect(save).not.toHaveBeenCalled()
    await state.saveConfig()
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0][1].config.skills.selectedSkillIds).toEqual([])
  })

  it('ignores a removal confirmed after switching Agent', async () => {
    const { state } = settings()
    state.config.value = agentConfig()
    state.skillCatalog.value = [{ skillId: 'shared', name: 'Shared', enabled: true }]
    const previous = state.selection.toggle('skill/shared')
    state.config.value = agentConfig('agent-2')
    await previous
    expect(state.selection.pending.value).toHaveLength(0)
    expect(state.selection.selectedRows.value).toHaveLength(1)
  })

  it('converts only an edited automatic selection to an explicit list and respects an explicit empty list', async () => {
    const { state } = settings()
    const draft = agentConfig()
    draft.config.skills.selectedSkillIds = null
    draft.config.rag.selectedInstanceKeys = []
    state.config.value = draft
    const skill = { skillId: 'general', name: 'General', enabled: true, agentIds: [] }
    state.skillCatalog.value = [skill, { ...skill, skillId: 'limited', agentIds: ['agent-1'] }]
    state.mcpServers.value = [{ name: 'orders', type: 'Http', url: 'http://mcp' }]
    state.allRagInstances.value = [{ agentId: 'agent-1', selectionKey: 'local', instance: ragInstance }]
    const { selection } = state
    expect(selection.selectedCount.value).toBe(3)
    await selection.toggle('skill/general')
    const save = vi.spyOn(agentsApi, 'saveAgentConfig').mockResolvedValue(agentConfig())
    await state.saveConfig()
    const config = save.mock.calls[0][1].config
    expect(config.skills.selectedSkillIds).toEqual(['limited'])
    expect(config.rag.selectedInstanceKeys).toEqual([])
    expect(config.mcp).not.toHaveProperty('selectedServerIds')
    expect(draft.config.skills.selectedSkillIds).toBeNull()
  })

  it('keeps legacy inline definitions intact when removing and reselecting them', async () => {
    const { state } = settings()
    const draft = agentConfig()
    const skill = { skillId: 'report', name: 'Quarterly', enabled: true }
    const server = { name: 'notes', type: 'Http' as const, url: 'http://notes' }
    draft.config.skills = {
      enabledSkills: ['QUARTERLY'], instances: [skill, { ...skill, skillId: 'old', name: 'Legacy' }],
    }
    draft.config.mcp = { enabledServerIds: ['other'], servers: [server] }
    state.config.value = draft
    const { selection } = state
    expect(selection.rows.value.filter(row => row.selected).map(row => row.key)).toEqual(['skill/report'])
    await selection.toggle('skill/report')
    selection.add('MCP', new Set(['mcp/notes']))
    const save = vi.spyOn(agentsApi, 'saveAgentConfig').mockImplementation(async (_, value) => value)
    await state.saveConfig()
    const config = save.mock.calls[0][1].config
    expect(config.skills).toEqual({ ...draft.config.skills, selectedSkillIds: [] })
    expect(config.mcp).toEqual({ ...draft.config.mcp, selectedServerIds: ['notes'] })
    expect(selection.rows.value.filter(row => row.selected).map(row => row.key)).toEqual(['mcp/notes'])
    selection.add('Skill', new Set(['skill/report', 'skill/old']))
    await selection.toggle('mcp/notes')
    await state.saveConfig()
    expect(save.mock.calls[1][1].config.skills.selectedSkillIds).toEqual(['report', 'old'])
    expect(save.mock.calls[1][1].config.mcp).toEqual({ ...draft.config.mcp, selectedServerIds: [] })
  })

  it('matches Skill and MCP IDs case-insensitively, while preserving opaque RAG keys exactly', () => {
    const { state } = settings()
    const draft = agentConfig()
    draft.config.skills.selectedSkillIds = ['REPORT']
    draft.config.mcp.selectedServerIds = ['lookup']
    draft.config.rag.selectedInstanceKeys = ['KeyA']
    draft.config.skills.instances = [{ skillId: 'old-copy', name: 'Reports', enabled: true }]
    state.config.value = draft
    state.skillCatalog.value = [{ skillId: 'report', name: 'reports', enabled: true, agentIds: ['agent-1'] }]
    state.mcpServers.value = [
      { name: 'Lookup', type: 'Http', url: 'https://example.test' },
      { name: 'lookup', type: 'SSE', url: 'https://other.example.test' },
    ]
    state.allRagInstances.value = ['KeyA', 'keya'].map(selectionKey => ({
      selectionKey, agentId: '', instance: { ...ragInstance, agentIds: [] },
    }))
    expect(state.selection.rows.value).toHaveLength(4)
    expect(state.selection.rows.value.filter(row => row.selected).map(row => row.key))
      .toEqual(['skill/report', 'mcp/Lookup', 'rag/KeyA'])
  })

  it('preserves the whole selection when a catalog fails even if the Agent has inline definitions', async () => {
    const { state } = settings()
    stubCatalogs()
    const draft = agentConfig()
    draft.config.skills.selectedSkillIds = ['catalog', 'inline']
    draft.config.skills.instances = [{ skillId: 'inline', name: 'Inline', enabled: true }]
    vi.spyOn(agentsApi, 'getAgentConfig').mockResolvedValue(draft)
    vi.mocked(skillsApi.listSkills).mockRejectedValueOnce(new Error('offline'))
    await state.editAgent('agent-1')
    expect(state.selection.unavailable.value).toEqual(['Skill'])
    await state.selection.removeAll('Skill')
    expect(state.selection.pending.value).toEqual([])
    const save = vi.spyOn(agentsApi, 'saveAgentConfig').mockResolvedValue(draft)
    await state.saveConfig()
    expect(save.mock.calls[0][1].config.skills.selectedSkillIds).toEqual(['catalog', 'inline'])
  })

  it('drops inaccessible selections while retaining valid pending changes across a failed save', async () => {
    const { state, options } = settings()
    state.config.value = agentConfig()
    state.config.value.config.skills.selectedSkillIds = []
    state.showAgentEditor.value = true
    const skill = { skillId: 'general', name: 'General', enabled: true, agentIds: [] }
    state.skillCatalog.value = [skill, { ...skill, skillId: 'other' }]
    state.selection.add('Skill', new Set(['skill/general', 'skill/other']))
    state.skillCatalog.value = [skill, { ...skill, skillId: 'other', agentIds: ['agent-2'] }]
    const conflict = new Error('conflict')
    const save = vi.spyOn(agentsApi, 'saveAgentConfig').mockRejectedValue(conflict)
    await state.saveConfig()
    expect(save.mock.calls[0][1].config.skills.selectedSkillIds).toEqual(['general'])
    expect(state.config.value.config.skills.selectedSkillIds).toEqual([])
    expect(state.selection.pending.value.map(row => row.key)).toEqual(['skill/general'])
    expect(state.showAgentEditor.value).toBe(true)
    expect(options.notifyError).toHaveBeenCalledWith(conflict)
    state.handleAgentChange()
    expect(state.selection.pending.value).toEqual([])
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
    }), false)
    expect(request).not.toHaveBeenCalled()
  })

  it('ignores a pending edit after the settings are reset', async () => {
    const { state } = settings()
    stubCatalogs()
    vi.spyOn(agentsApi, 'getAgentConfig').mockResolvedValue(agentConfig())

    const editing = state.editAgent('agent-1')
    expect(state.loadingAgentId.value).toBe('agent-1')
    state.resetSettings()
    expect(state.loadingAgentId.value).toBe('')
    await editing

    expect(state.config.value).toBeNull()
    expect(state.showAgentEditor.value).toBe(false)
  })

  it('blocks RAG saves after a failed refresh and omits unchanged owners after recovery', async () => {
    const { state } = settings()
    const list = vi.spyOn(ragApi, 'listRagInstances').mockResolvedValue([{ agentId: 'agent-2', selectionKey: 'key', instance: ragInstance }])
    const save = vi.spyOn(ragApi, 'saveRag').mockResolvedValue(ragInstance)
    state.newRag()
    expect(state.showRagEditor.value).toBe(false)
    await state.loadRagInstances()
    state.editRagOf('agent-2', 'rag-1')
    list.mockRejectedValueOnce(new Error('offline'))
    await state.loadRagInstances()
    await state.saveRag()
    expect(save).not.toHaveBeenCalled()
    await state.loadRagInstances()
    await state.saveRag()
    expect(save).toHaveBeenCalledWith('rag-1', 'agent-2', expect.not.objectContaining({ agentIds: expect.anything() }), undefined, false)
  })

  it('does not pass a stored secret reference to a changed RAG test destination', async () => {
    const { state } = settings()
    state.allRagInstances.value = [{ agentId: 'agent-1', selectionKey: 'key', instance: { ...ragInstance, apiKeySecretRef: 'stored' } }]
    state.editRagOf('agent-1', 'rag-1')
    state.ragDraft.value.apiEndpoint = 'https://changed.test'
    const test = vi.spyOn(ragApi, 'testRag').mockRejectedValue(new Error('offline'))
    await state.testRag()
    expect(test.mock.calls[0][0]).not.toHaveProperty('apiKeySecretRef')
    expect(state.ragDraft.value.apiKeySecretRef).toBe('stored')
  })

  it('keeps the original RAG revision without replaying the stored reference after refresh', async () => {
    const { state } = settings()
    const original = { ...ragInstance, revision: 'original', apiKeySecretRef: 'previous', apiKey: '' }
    const list = vi.spyOn(ragApi, 'listRagInstances').mockResolvedValue([{ agentId: 'agent-1', selectionKey: 'key', instance: original }])
    await state.loadRagInstances()
    state.editRagOf('agent-1', 'rag-1')
    state.ragDraft.value.name = 'rename'
    list.mockResolvedValue([{ agentId: 'agent-1', selectionKey: 'key', instance: { ...original, revision: 'replacement' } }])
    await state.loadRagInstances()
    const save = vi.spyOn(ragApi, 'saveRag').mockRejectedValueOnce(new Error('conflict'))
    await state.saveRag()
    expect(save.mock.calls[0][2]).toMatchObject({ revision: 'original', name: 'rename' })
    expect(save.mock.calls[0][2]).not.toHaveProperty('apiKeySecretRef')
    expect(state.showRagEditor.value).toBe(true)
    expect(state.ragDraft.value.apiKeySecretRef).toBe('previous')
  })

  it('edits RAG scope independently of its storage Agent and keeps cancellation local', async () => {
    const { state } = settings()
    state.config.value = agentConfig()
    vi.spyOn(ragApi, 'listRagInstances').mockResolvedValue([{ agentId: 'agent-2', selectionKey: 'other', sourceVersion: '4', instance: { ...ragInstance, agentIds: [] } }])
    await state.loadRagInstances()
    expect(state.selection.rows.value).toHaveLength(1)
    state.editRagOf('agent-2', 'rag-1')
    state.ragDraft.value.agentIds?.push('agent-2')
    expect(state.selection.rows.value).toHaveLength(1)
    const updated = { ...ragInstance, agentIds: ['agent-2'] }
    const save = vi.spyOn(ragApi, 'saveRag').mockResolvedValue(updated)
    vi.spyOn(ragApi, 'listRagInstances').mockResolvedValue([{ agentId: 'agent-2', selectionKey: 'other', instance: updated }])
    await state.saveRag()
    expect(save).toHaveBeenCalledWith('rag-1', 'agent-2', expect.objectContaining({ agentIds: ['agent-2'] }), '4', false)
    expect(state.selection.rows.value).toEqual([])
    expect(state.config.value?.agentId).toBe('agent-1')
    expect(state.config.value?.config.rag?.instances).toEqual([])
  })

  it('does not show a RAG test result after the endpoint changes', async () => {
    const { state } = settings()
    state.allRagInstances.value = [{ agentId: 'agent-1', selectionKey: 'local', instance: ragInstance }]
    state.editRagOf('agent-1', 'rag-1')
    vi.spyOn(ragApi, 'testRag').mockResolvedValue({ success: true, connected: true, latencyMs: 10 })
    const pending = state.testRag()
    state.ragDraft.value.apiEndpoint = 'https://other.test'
    await pending
    expect(state.ragResult.value).toBeNull()
    expect(state.testingRag.value).toBe(false)
    await state.testRag()
    expect(state.ragResult.value?.success).toBe(true)
    state.ragDraft.value.collectionName = 'different'
    expect(state.ragResult.value).toBeNull()
  })

  it('submits a RAG draft once and does not close a newer editor on completion', async () => {
    const { state } = settings()
    const list = vi.spyOn(ragApi, 'listRagInstances').mockResolvedValue([{ agentId: 'agent-1', selectionKey: 'local', instance: ragInstance }])
    await state.loadRagInstances()
    state.editRagOf('agent-1', 'rag-1')
    const save = vi.spyOn(ragApi, 'saveRag').mockResolvedValue(ragInstance)
    const pending = Promise.all([state.saveRag(), state.saveRag()])
    state.resetSettings()
    state.allRagInstances.value = [{ agentId: 'agent-2', selectionKey: 'other', instance: ragInstance }]
    state.editRagOf('agent-2', 'rag-1')
    await pending
    expect(save).toHaveBeenCalledOnce()
    expect(list).toHaveBeenCalledOnce()
    expect(state.showRagEditor.value).toBe(true)
    expect(state.savingRag.value).toBe(false)
  })

  it('invalidates pending resource deletions when access is reset', async () => {
    const { state } = settings()
    const runtime = { id: 'custom', name: 'Custom', provider: 'OpenCode' as const, turnTimeoutSeconds: 600 }
    const mcp = { name: 'tools', url: 'https://tools.test', type: 'Http' as const }
    state.mcpServers.value = [mcp]
    state.allRagInstances.value = [{ agentId: 'agent-1', selectionKey: 'local', instance: ragInstance }]
    state.runtimeSettings.profiles.value = [runtime]
    const removeRuntime = vi.spyOn(runtimeApi, 'remove').mockResolvedValue(undefined)
    const removeMcp = vi.spyOn(mcpApi, 'deleteMcpProfile').mockResolvedValue(undefined)
    const removeRag = vi.spyOn(ragApi, 'deleteRag').mockResolvedValue(undefined)
    vi.spyOn(runtimeApi, 'list').mockResolvedValue([])
    vi.spyOn(runtimeApi, 'available').mockResolvedValue([])
    vi.spyOn(ragApi, 'listRagInstances').mockResolvedValue([])
    const pending = [state.runtimeSettings.remove(runtime), state.removeMcp(mcp), state.deleteRagOf('agent-1', 'rag-1')]
    state.resetSettings()
    await Promise.all(pending)
    expect(removeRuntime).not.toHaveBeenCalled()
    expect(removeMcp).not.toHaveBeenCalled()
    expect(removeRag).not.toHaveBeenCalled()
  })

  it('deletes the source record and refreshes the RAG catalog', async () => {
    const { state } = settings()
    state.allRagInstances.value = [{ agentId: 'agent-2', selectionKey: 'other', sourceVersion: '5', instance: ragInstance }]
    vi.spyOn(ragApi, 'listRagInstances').mockResolvedValue([])
    const spy = vi.spyOn(ragApi, 'deleteRag').mockResolvedValue(undefined)
    await state.deleteRagOf('agent-2', 'rag-1')
    expect(spy).toHaveBeenCalledWith('rag-1', 'agent-2', '5', undefined)
    expect(state.allRagInstances.value).toEqual([])
  })

  it('clears capability catalogs and drafts when the selected Agent changes', () => {
    const { state } = settings()
    state.config.value = agentConfig()
    state.mcpServers.value = [{ name: 'private-orders', url: 'http://mcp', type: 'Http', agentIds: ['agent-1'] }]
    state.skillCatalog.value = [{ skillId: 'private-report', name: 'Report', enabled: true, agentIds: ['agent-1'] }]
    state.allRagInstances.value = [{ agentId: 'agent-1', selectionKey: 'local', instance: ragInstance }]

    state.handleAgentChange()

    expect(state.mcpServers.value).toEqual([])
    expect(state.skillCatalog.value).toEqual([])
    expect(state.allRagInstances.value).toEqual([])
    expect(state.config.value).toBeNull()
  })

  it('loads another Agent for resource selection without changing the chat', async () => {
    const { state, options } = settings()
    stubCatalogs()
    vi.spyOn(agentsApi, 'getAgentConfig').mockResolvedValue(agentConfig('agent-2'))

    await state.editAgent('agent-2')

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

  it('invalidates model tests on edits and permits a keyless service at another address', async () => {
    const { state, options } = settings()
    const profile = { ...state.llmDraft.value, id: 'm', name: 'model', endpoint: 'https://example.org', modelId: 'm' }
    state.llmProfiles.value = [profile]
    state.newLlm()
    state.showLlmEditor.value = false
    state.selectLlm(0)
    expect(state.isNewLlm.value).toBe(false)
    const test = vi.spyOn(modelsApi, 'testLlmProfile').mockResolvedValue({ success: true, connected: true, latencyMs: 8 })
    const pending = state.testLlm()
    state.llmDraft.value.endpoint = 'https://other.test'
    await pending
    expect(state.llmResult.value).toBeNull()
    await state.testLlm()
    expect(test).toHaveBeenLastCalledWith(expect.objectContaining({ endpoint: 'https://other.test', apiKey: '' }))
    expect(state.llmResult.value?.success).toBe(true)
    state.llmDraft.value.modelId = 'different'
    expect(state.llmResult.value).toBeNull()
    const save = vi.spyOn(modelsApi, 'saveLlmProfile').mockResolvedValue({ ...state.llmDraft.value })
    await Promise.all([state.saveLlm(), state.saveLlm()])
    expect(save).toHaveBeenCalledOnce()
    expect(options.notifyError).not.toHaveBeenCalled()
  })

  it('does not replace a new model draft with a late save or test failure', async () => {
    const { state, options } = settings()
    const profile = { ...state.llmDraft.value, id: 'm', name: 'model', endpoint: 'https://example.org', modelId: 'm' }
    state.llmProfiles.value = [profile]
    state.editLlm(0)
    vi.spyOn(modelsApi, 'saveLlmProfile').mockResolvedValue(profile)
    vi.spyOn(modelsApi, 'testLlmProfile').mockRejectedValue(new Error('old test'))
    const pending = Promise.all([state.testLlm(), state.saveLlm()])
    state.newLlm()
    await pending
    expect(state.llmDraft.value.id).toBe('')
    expect(state.showLlmEditor.value).toBe(true)
    expect(state.testingLlm.value).toBe(false)
    expect(state.savingLlm.value).toBe(false)
    expect(options.notifyError).not.toHaveBeenCalled()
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
