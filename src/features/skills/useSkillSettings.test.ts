import { afterEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { useSkillSettings } from './useSkillSettings'
import { api } from './api'

vi.mock('element-plus', () => ({ ElMessage: { success: vi.fn(), warning: vi.fn() }, ElMessageBox: { confirm: vi.fn() } }))

const skill = { skillId: 'reports', name: 'Reports', enabled: true, packageFileName: 'reports.zip' }
const markdown = '---\nname: reports\ndescription: Reports\n---\n\nBody'

function settings() {
  const notifyError = vi.fn()
  const state = useSkillSettings({ agents: ref([]), notifyError })
  const fetch = vi.fn<typeof globalThis.fetch>()
  vi.stubGlobal('fetch', fetch)
  return { notifyError, state, fetch }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Skill publishing', () => {
  it('creates drafts by default, sends the selected status, and omits status on file uploads', async () => {
    const { state, fetch } = settings()
    fetch.mockImplementation(async () => Response.json({ skill: { ...skill, currentVersion: '1' } }))
    state.openSkillTextEditor()
    state.skillAgentIds.value = ['support']
    await state.saveTextSkill()
    state.openSkillTextEditor()
    state.skillEditorStatus.value = 1
    await state.saveTextSkill()
    const input = { files: [new File(['package'], 'reports.zip')] }
    await state.uploadSkillPackage({ target: input } as unknown as Event)

    const forms = fetch.mock.calls.map(([, init]) => init!.body as FormData)
    expect(forms.map(form => form.get('createOnly'))).toEqual(['true', 'true', null])
    expect(forms.map(form => form.get('status'))).toEqual(['0', '1', null])
    expect(forms.map(form => form.getAll('agentIds'))).toEqual([['support'], [''], []])
    expect(state.skillCatalog.value[0].currentVersion).toBe('1')
  })

  it('keeps the draft when a skill name is taken locally or during creation', async () => {
    const { state, fetch, notifyError } = settings()
    state.skillCatalog.value = [skill]
    state.openSkillTextEditor()
    state.skillEditorMode.value = 'markdown'
    state.skillMarkdownDraft.value = markdown
    await state.saveTextSkill()
    expect(fetch).not.toHaveBeenCalled()
    expect(notifyError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('reports') }))
    expect(state.showSkillTextEditor.value).toBe(true)

    const draft = markdown.replace('name: reports', 'name: fresh')
    state.skillMarkdownDraft.value = draft
    fetch.mockResolvedValueOnce(Response.json({ detail: 'already exists' }, { status: 409 }))
    await state.saveTextSkill()
    expect(fetch).toHaveBeenCalledOnce()
    expect(notifyError).toHaveBeenLastCalledWith(expect.objectContaining({ status: 409 }))
    expect(state.showSkillTextEditor.value).toBe(true)
    expect(state.skillMarkdownDraft.value).toBe(draft)
    expect(state.skillCatalog.value).toEqual([skill])
  })

  it.each([
    ['reports.zip', markdown.replace('name: reports', 'name: "reports"'), undefined, '1'],
    ['reports.md', markdown.replace('description: Reports', 'description: Reports\nmetadata:\n  version: 1.2.3'), '7', '7'],
  ])('saves only the changed status for %s through the editor', async (packageFileName, source, version, expectedVersion) => {
    const { state, fetch } = settings()
    const item = { ...skill, packageFileName }
    state.skillCatalog.value = [item]
    const saved = { ...item, status: 0, currentVersion: '8' }
    fetch.mockResolvedValueOnce(Response.json({ markdown: source, currentVersion: version, agentIds: ['support'] }))
      .mockResolvedValueOnce(Response.json(saved))
    await state.editSkill(item)
    expect(state.skillEditorStatus.value).toBe(2)
    state.skillEditorStatus.value = 0
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(state.skillCatalog.value).toEqual([item])
    await Promise.all([state.saveTextSkill(), state.saveTextSkill()])
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch).toHaveBeenLastCalledWith('/api/v1/admin/skills/reports/status', expect.objectContaining({
      method: 'PUT', body: JSON.stringify({ status: 0, currentVersion: expectedVersion }),
    }))
    expect(state.skillCatalog.value).toEqual([saved])
    expect(state.showSkillTextEditor.value).toBe(false)
  })

  it.each(['scope', 'content', 'unbind'])('saves status and changed %s from the same snapshot in one update', async change => {
    const { state, fetch } = settings()
    const source = { markdown, currentVersion: '4', status: 0, agentIds: ['support'] }
    const agentIds = change === 'scope' ? ['support', 'office'] : change === 'unbind' ? [] : source.agentIds
    const saved = { ...skill, currentVersion: '5', status: 1, agentIds }
    fetch.mockResolvedValueOnce(Response.json(source)).mockResolvedValueOnce(Response.json(saved))
    await state.editSkill({ ...skill, currentVersion: '2', status: 2, agentIds: ['other'] })
    expect(state.skillEditorStatus.value).toBe(0)
    state.skillEditorStatus.value = 1
    state.skillAgentIds.value = [...agentIds]
    if (change === 'content') state.skillEditorInstructions.value = 'Changed'
    await state.saveTextSkill()
    expect(fetch).toHaveBeenCalledTimes(2)
    const [url, init] = fetch.mock.calls[1]
    expect([url, init?.method]).toEqual(['/api/v1/admin/skills/reports/source', 'PUT'])
    expect(JSON.parse(String(init?.body))).toEqual({
      currentVersion: '4', status: 1,
      ...(change === 'content' ? {} : { agentIds }),
      markdown: change === 'content' ? markdown.replace('Body', 'Changed') : markdown,
    })
    expect(state.skillCatalog.value).toEqual([saved])
    expect(state.showSkillTextEditor.value).toBe(false)
  })

  it('keeps the original row and unsaved editor on version conflicts', async () => {
    const { state, notifyError, fetch } = settings()
    state.skillCatalog.value = [skill]
    fetch.mockImplementation(async () => Response.json({ detail: 'refresh' }, { status: 409 }))
    vi.spyOn(api, 'getSkillSource').mockResolvedValueOnce({ markdown })
    await state.editSkill(skill)
    state.skillEditorStatus.value = 0
    await state.saveTextSkill()
    expect(state.skillCatalog.value).toEqual([skill])
    expect(state.showSkillTextEditor.value).toBe(true)
    expect(state.skillEditorStatus.value).toBe(0)
    expect(notifyError).toHaveBeenCalledOnce()
    expect(notifyError).toHaveBeenCalledWith(expect.objectContaining({ status: 409 }))
  })

  it('deletes the displayed version and package only and keeps the row on conflicts', async () => {
    const { state, notifyError, fetch } = settings()
    const item = { ...skill, currentVersion: '3', objectKey: 'private/path', sha256: 'a'.repeat(64) }
    state.skillCatalog.value = [item]
    fetch.mockResolvedValueOnce(Response.json({ detail: 'refresh' }, { status: 409 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    await state.deleteSkillCatalog(item)
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      `/api/v1/admin/skills/reports?currentVersion=3&sha256=${item.sha256}`, expect.objectContaining({ method: 'DELETE' }))
    expect(notifyError).toHaveBeenCalledWith(expect.objectContaining({ status: 409 }))
    expect(state.skillCatalog.value).toEqual([item])
    await state.deleteSkillCatalog(item)
    expect(state.skillCatalog.value).toEqual([])
  })

  it('does not submit a stale confirmation after a same-name package replacement', async () => {
    const { state, notifyError, fetch } = settings()
    const item = { ...skill, currentVersion: '1', sha256: 'a'.repeat(64) }
    state.skillCatalog.value = [item]
    const pending = state.deleteSkillCatalog(item)
    const replacement = { ...item, sha256: 'b'.repeat(64) }
    state.skillCatalog.value[0] = replacement
    await pending
    expect(fetch).not.toHaveBeenCalled()
    expect(state.skillCatalog.value).toEqual([replacement])
    expect(notifyError).toHaveBeenCalledOnce()
  })

  it('keeps a newer package when the old deletion finishes late', async () => {
    const { state, notifyError, fetch } = settings()
    const item = { ...skill, currentVersion: '1', sha256: 'a'.repeat(64) }
    state.skillCatalog.value = [item]
    const replacement = { ...item, sha256: 'b'.repeat(64) }
    fetch.mockImplementationOnce(async () => {
      state.skillCatalog.value[0] = replacement
      return new Response(null, { status: 204 })
    })
    await state.deleteSkillCatalog(item)
    expect(fetch).toHaveBeenCalledOnce()
    expect(state.skillCatalog.value).toEqual([replacement])
    expect(notifyError).not.toHaveBeenCalled()
  })

  it('permits only visible binding updates with partial access', async () => {
    const { state, notifyError, fetch } = settings()
    const limited = { ...skill, canEditDefinition: false, agentIds: ['support'], currentVersion: '3' }
    await state.deleteSkillCatalog(limited)
    await state.editSkill(limited)
    expect(state.skillBindingsOnly.value).toBe(true)
    state.skillEditorStatus.value = 0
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

  it('tracks the current catalog and source requests independently', async () => {
    const { state, notifyError } = settings()
    vi.spyOn(api, 'listSkills').mockResolvedValue([skill])
    let finish!: () => void
    const gate = new Promise<void>(resolve => { finish = resolve })
    vi.spyOn(api, 'getSkillSource').mockResolvedValueOnce({ markdown }).mockImplementationOnce(async () => {
      await gate
      throw new Error('offline')
    })
    const catalog = state.loadSkillCatalog()
    expect(state.loadingSkills.value).toBe(true)
    await catalog
    expect(state.loadingSkills.value).toBe(false)
    const first = state.editSkill(skill)
    expect(state.loadingSkillId.value).toBe('reports')
    const second = state.editSkill({ ...skill, skillId: 'other' })
    await first
    expect(state.loadingSkillId.value).toBe('other')
    finish()
    await second
    expect(state.showSkillTextEditor.value).toBe(false)
    expect(state.loadingSkillId.value).toBe('')
    expect(notifyError).toHaveBeenCalledOnce()
  })

  it('ignores stale results after a catalog reset', async () => {
    const { state, notifyError } = settings()
    vi.spyOn(api, 'setSkillStatus').mockResolvedValue({ ...skill, status: 1 })
    vi.spyOn(api, 'getSkillSource').mockResolvedValue({ markdown })
    await state.editSkill(skill)
    state.skillEditorStatus.value = 1
    const pending = Promise.all([state.saveTextSkill(), state.editSkill(skill)])
    state.resetSkillCatalog()
    await pending
    expect(state.skillCatalog.value).toEqual([])
    expect(state.showSkillTextEditor.value).toBe(false)
    expect(state.loadingSkillId.value).toBe('')
    expect(notifyError).not.toHaveBeenCalled()
  })
})
