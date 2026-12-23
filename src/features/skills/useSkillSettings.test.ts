import { ref } from 'vue'
import { beforeEach, expect, it, vi } from 'vitest'
import { ElMessageBox } from 'element-plus'
import { api } from './api'
import { useSkillSettings } from './useSkillSettings'

vi.mock('element-plus', () => ({ ElMessage: { success: vi.fn() }, ElMessageBox: { confirm: vi.fn() } }))
vi.mock('./api', () => ({ api: { uploadSkillCatalog: vi.fn(), setSkillAgents: vi.fn() } }))

const settings = () => useSkillSettings({ agents: ref([]), agentId: () => 'a', notifyError: vi.fn() })
const skill = { skillId: 'report', name: 'Report', enabled: true, agentIds: ['a'] }
beforeEach(() => vi.clearAllMocks())

it('keeps package and Markdown ownership independent and merges IDs case-insensitively', async () => {
  const state = settings()
  state.skillCatalog.value = [{ ...skill, skillId: 'REPORT' }]
  state.openSkillTextEditor('a')
  const file = new File(['test'], 'report.md')
  const upload = vi.mocked(api.uploadSkillCatalog).mockResolvedValue({ skill, storage: 'catalog' })
  await state.uploadSkillPackage({ target: { files: [file], value: 'report.md' } } as unknown as Event, 'b')
  expect(upload).toHaveBeenCalledWith(file, 'b')
  await state.saveTextSkill()
  expect(upload).toHaveBeenLastCalledWith(expect.any(File), ['a'])
  expect(state.skillCatalog.value).toHaveLength(1)
})

it('keeps a sole owner after cancellation, then permits explicit release to generic', async () => {
  const state = settings()
  vi.mocked(ElMessageBox.confirm).mockRejectedValueOnce('cancel')
  await state.removeSkillFromAgent(skill)
  expect(api.setSkillAgents).not.toHaveBeenCalled()
  vi.mocked(api.setSkillAgents).mockResolvedValue({ ...skill, agentIds: [] })
  await state.removeSkillFromAgent(skill)
  expect(api.setSkillAgents).toHaveBeenCalledExactlyOnceWith('report', [])
})
