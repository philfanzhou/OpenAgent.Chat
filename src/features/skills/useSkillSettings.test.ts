import { afterEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { useSkillSettings } from './useSkillSettings'
import { api } from './api'

vi.mock('element-plus', () => ({ ElMessage: { success: vi.fn(), warning: vi.fn() }, ElMessageBox: { confirm: vi.fn() } }))

const skill = { skillId: 'reports', name: 'Reports', enabled: true, packageFileName: 'reports.zip' }
const markdown = '---\nname: reports\ndescription: Reports\n---\n\nBody'

function settings() {
  const agent = ref('support')
  const notifyError = vi.fn()
  const state = useSkillSettings({ agents: ref([]), agentId: () => agent.value, notifyError })
  const fetch = vi.fn<typeof globalThis.fetch>()
  vi.stubGlobal('fetch', fetch)
  return { agent, notifyError, state, fetch }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Skill publishing', () => {
  it('creates drafts by default, sends the selected status, and omits status on file uploads', async () => {
    const { state, fetch } = settings()
    fetch.mockImplementation(async () => Response.json({ skill: { ...skill, currentVersion: '1' } }))
    state.openSkillTextEditor('support')
    await state.saveTextSkill()
    state.openSkillTextEditor()
    state.skillEditorStatus.value = 1
    await state.saveTextSkill()
    const input = { files: [new File(['package'], 'reports.zip')] }
    await state.uploadSkillPackage({ target: input } as unknown as Event)

    const forms = fetch.mock.calls.map(([, init]) => init!.body as FormData)
    expect(forms.map(form => form.get('status'))).toEqual(['0', '1', null])
    expect(forms.map(form => form.getAll('agentIds'))).toEqual([['support'], [''], []])
    expect(state.skillCatalog.value[0].currentVersion).toBe('1')
  })

  it('changes ZIP status without reading source and uses server versions including legacy defaults', async () => {
    const { state, fetch } = settings()
    state.skillCatalog.value = [skill]
    await state.setSkillStatus(skill, 2)
    expect(fetch).not.toHaveBeenCalled()
    const saved = { ...skill, status: 0, currentVersion: '8' }
    fetch.mockResolvedValueOnce(Response.json(saved))
    await Promise.all([state.setSkillStatus(skill, 0), state.setSkillStatus(skill, 1)])
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/v1/admin/skills/reports/status', expect.objectContaining({
      method: 'PUT', body: JSON.stringify({ status: 0, currentVersion: '1' }),
    }))
    expect(state.skillCatalog.value).toEqual([saved])
    expect(state.changingSkillStatus.value.size).toBe(0)
  })

  it('saves source, status and bindings from the same snapshot in one update', async () => {
    const { state, fetch } = settings()
    const source = { markdown, currentVersion: '4', status: 0, agentIds: ['support'] }
    const saved = { ...skill, currentVersion: '5', status: 1, agentIds: ['support'] }
    fetch.mockResolvedValueOnce(Response.json(source)).mockResolvedValueOnce(Response.json(saved))
    await state.editSkill({ ...skill, currentVersion: '2', status: 2, agentIds: ['other'] })
    expect(state.skillEditorStatus.value).toBe(0)
    state.skillEditorStatus.value = 1
    await state.saveTextSkill()
    expect(fetch).toHaveBeenCalledTimes(2)
    const [url, init] = fetch.mock.calls[1]
    expect([url, init?.method]).toEqual(['/api/v1/admin/skills/reports/source', 'PUT'])
    expect(JSON.parse(String(init?.body))).toEqual({ ...source, status: 1 })
    expect(state.skillCatalog.value).toEqual([saved])
    expect(state.showSkillTextEditor.value).toBe(false)
  })

  it('keeps the original row and unsaved editor on version conflicts', async () => {
    const { state, notifyError, fetch } = settings()
    state.skillCatalog.value = [skill]
    fetch.mockImplementation(async () => Response.json({ detail: 'refresh' }, { status: 409 }))
    await state.setSkillStatus(skill, 1)
    expect(state.changingSkillStatus.value.size).toBe(0)
    vi.spyOn(api, 'getSkillSource').mockResolvedValueOnce({ markdown })
    await state.editSkill(skill)
    state.skillEditorStatus.value = 0
    await state.saveTextSkill()
    expect(state.skillCatalog.value).toEqual([skill])
    expect(state.showSkillTextEditor.value).toBe(true)
    expect(state.skillEditorStatus.value).toBe(0)
    expect(notifyError).toHaveBeenCalledTimes(2)
    expect(notifyError).toHaveBeenCalledWith(expect.objectContaining({ status: 409 }))
  })

  it('permits only visible binding updates with partial access', async () => {
    const { state, notifyError, fetch } = settings()
    const limited = { ...skill, canEditDefinition: false, agentIds: ['support'], currentVersion: '3' }
    await state.setSkillStatus(limited, 1)
    await state.deleteSkillCatalog(limited)
    await state.editSkill(limited)
    expect(state.skillBindingsOnly.value).toBe(true)
    state.skillAgentIds.value = []
    await state.saveTextSkill()
    expect(notifyError).toHaveBeenCalledOnce()
    expect(fetch).not.toHaveBeenCalled()
    state.skillAgentIds.value = ['other']
    const saved = { ...limited, currentVersion: '4', agentIds: ['other'] }
    fetch.mockResolvedValueOnce(Response.json(saved))
    await state.saveTextSkill()
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/v1/admin/skills/reports/agents', expect.objectContaining({
      method: 'PUT', body: JSON.stringify({ agentIds: ['other'], currentVersion: '3' }),
    }))
    expect(state.skillCatalog.value).toEqual([saved])
  })

  it.each(['reset', 'switch'])('ignores stale results after a catalog %s', async action => {
    const { state, notifyError, agent } = settings()
    vi.spyOn(api, 'setSkillAgents').mockResolvedValue({ ...skill, agentIds: ['support'] })
    vi.spyOn(api, 'setSkillStatus').mockResolvedValue({ ...skill, status: 1 })
    vi.spyOn(api, 'getSkillSource').mockResolvedValue({ markdown })
    const pending = Promise.all([state.setSkillAgents(skill, ['support']), state.setSkillStatus(skill, 1), state.editSkill(skill)])
    if (action === 'switch') agent.value = 'other'
    else state.resetSkillCatalog()
    await pending
    expect(state.skillCatalog.value).toEqual([])
    expect(state.showSkillTextEditor.value).toBe(false)
    expect(notifyError).not.toHaveBeenCalled()
  })
})
