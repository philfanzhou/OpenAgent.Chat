import { ElMessage, ElMessageBox } from 'element-plus'
import { computed, ref, type Ref } from 'vue'
import type { AgentSummary, SkillCatalogItem, SkillInstanceConfig } from '../../shared/contracts/types'
import { describeResourceOwners, isGenericResource, ownsResource } from '../../shared/agentOwnership'
import { isDialogDismiss } from '../../shared/dialogDismiss'
import { api } from './api'
import { composeSkillMarkdown, parseSkillMarkdown } from './markdown'

const MAX_SKILL_PACKAGE_BYTES = 4 * 1024 * 1024

const DEFAULT_SKILL_NAME = 'my-skill'

const DEFAULT_SKILL_DESCRIPTION = 'Describe what this Skill does'

const DEFAULT_SKILL_INSTRUCTIONS = '# Instructions\n\n'

const DEFAULT_SKILL_MARKDOWN = `---\nname: ${DEFAULT_SKILL_NAME}\ndescription: ${DEFAULT_SKILL_DESCRIPTION}\n---\n\n${DEFAULT_SKILL_INSTRUCTIONS}`

/** Skill IDs are compared case-insensitively: catalog IDs and bound IDs can differ in case. */
function isSameSkillId(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

interface SettingsOptions {
  /** 设置页正在编辑的 Agent；Agent 编辑器里的归属操作以它为准。 */
  agentId: () => string | undefined
  agents: Ref<AgentSummary[]>
  notifyError: (error: unknown) => void
}

/**
 * Skill settings state: loads the catalog visible to the current user, keeps the
 * Markdown editor in sync, and exposes ownership, upload, edit and delete actions.
 *
 * Ownership lives on the catalog entry: generic Skills (empty agentIds) are available
 * to every Agent, owned Skills only to the selected Agents.
 */
export function useSkillSettings(options: SettingsOptions) {
  const uploadingSkill = ref(false)

  const skillPackageInput = ref<HTMLInputElement | null>(null)

  const showSkillTextEditor = ref(false)

  const skillMarkdownDraft = ref(DEFAULT_SKILL_MARKDOWN)

  const skillEditorMode = ref<'form' | 'markdown'>('form')

  const skillEditorName = ref('')

  const skillEditorDescription = ref('')

  const skillEditorInstructions = ref('')

  const skillAgentIds = ref<string[]>([])
  const editingSkillId = ref('')

  const skillCatalog = ref<SkillCatalogItem[]>([])

  // 本次上传归属的 Agent；从通用分组发起时为空，上传为通用 Skill。
  let uploadAgentId: string | undefined

  const showSkillPicker = ref(false)

  const currentAgentId = computed(() => options.agentId() ?? '')

  // 名称带 skill 前缀：app 层会把各 feature 的返回值展开进同一个对象。
  const ownedSkills = computed(() => skillCatalog.value.filter(skill => ownsResource(skill, currentAgentId.value)))

  const genericSkills = computed(() => skillCatalog.value.filter(isGenericResource))

  // 通用和归属其他 Agent 的 Skill 都可以共享给当前 Agent。
  const skillPickerOptions = computed(() => skillCatalog.value.filter(skill => !ownsResource(skill, currentAgentId.value)))

  function upsert(skill: SkillInstanceConfig): void {
    const index = skillCatalog.value.findIndex(item => isSameSkillId(item.skillId, skill.skillId))
    if (index >= 0) skillCatalog.value[index] = skill
    else skillCatalog.value.unshift(skill)
  }

  async function setSkillAgents(skill: SkillCatalogItem, agentIds: string[] | null): Promise<SkillInstanceConfig | null> {
    try {
      const saved = await api.setSkillAgents(skill.skillId, agentIds)
      upsert(saved)
      return saved
    } catch (error) {
      options.notifyError(error)
      return null
    }
  }

  async function confirm(message: string): Promise<boolean> {
    try {
      await ElMessageBox.confirm(message, '调整归属', { type: 'warning' })
      return true
    } catch (error) {
      if (!isDialogDismiss(error)) options.notifyError(error)
      return false
    }
  }

  /** 把 Skill 共享给当前 Agent；通用的 Skill 将改为按名单开放。 */
  async function addSkillToAgent(skill: SkillCatalogItem): Promise<void> {
    const agentId = currentAgentId.value
    if (!agentId) {
      options.notifyError(new Error('请先选择 Agent'))
      return
    }
    if (isGenericResource(skill)
      && !await confirm(`将「${skill.name || skill.skillId}」绑定到当前 Agent？未绑定的 Agent 将不可见、不可调用。可在资源明细中继续添加其他 Agent。`)) {
      return
    }
    await setSkillAgents(skill, [...(skill.agentIds ?? []), agentId])
  }

  /** 解除当前 Agent 的归属；它是最后一个归属时 Skill 恢复通用。 */
  async function removeSkillFromAgent(skill: SkillCatalogItem): Promise<void> {
    const remaining = (skill.agentIds ?? []).filter(agentId => agentId !== currentAgentId.value)
    if (remaining.length === 0
      && !await confirm(`「${skill.name || skill.skillId}」当前只绑定了一个 Agent，解除最后一个绑定后，所有 Agent 都可使用它。`)) {
      return
    }
    await setSkillAgents(skill, remaining)
  }

  async function openSkillPicker(): Promise<void> {
    try {
      skillCatalog.value = await api.listSkills()
      showSkillPicker.value = true
    } catch (error) {
      options.notifyError(error)
    }
  }

  async function loadSkillCatalog(): Promise<void> {
    try {
      skillCatalog.value = await api.listSkills()
    } catch (error) {
      options.notifyError(error)
    }
  }

  // 分组键是 Agent 时上传归属该 Agent；未指定时新建通用 Skill。
  function setUploadGroup(groupKey?: string): void {
    uploadAgentId = groupKey || undefined
  }

  function chooseSkillPackage(groupKey?: string): void {
    setUploadGroup(groupKey)
    skillPackageInput.value?.click()
  }

  function currentSkillMarkdown(): string {
    return composeSkillMarkdown(skillEditorName.value, skillEditorDescription.value, skillEditorInstructions.value)
  }

  function openSkillTextEditor(groupKey?: string): void {
    setUploadGroup(groupKey)
    skillAgentIds.value = groupKey ? [groupKey] : []
    editingSkillId.value = ''
    skillEditorMode.value = 'form'
    skillEditorName.value = DEFAULT_SKILL_NAME
    skillEditorDescription.value = DEFAULT_SKILL_DESCRIPTION
    skillEditorInstructions.value = DEFAULT_SKILL_INSTRUCTIONS
    skillMarkdownDraft.value = currentSkillMarkdown()
    showSkillTextEditor.value = true
  }

  /** 用解析成功的 SKILL.md 内容回填表单模式编辑器字段。 */
  function applyParsedSkill(parsed: NonNullable<ReturnType<typeof parseSkillMarkdown>>): void {
    skillEditorName.value = parsed.name
    skillEditorDescription.value = parsed.description
    skillEditorInstructions.value = parsed.body
    skillEditorMode.value = 'form'
  }

  function switchSkillEditorMode(): void {
    if (skillEditorMode.value === 'form') {
      skillMarkdownDraft.value = currentSkillMarkdown()
      skillEditorMode.value = 'markdown'
      return
    }
    const parsed = parseSkillMarkdown(skillMarkdownDraft.value)
    if (!parsed) {
      ElMessage.warning('当前 Markdown 无法解析，请修正 frontmatter 或继续使用源码模式')
      return
    }
    applyParsedSkill(parsed)
  }

  async function editSkill(skill: SkillCatalogItem): Promise<void> {
    try {
      const source = await api.getSkillSource(skill.skillId)
      skillAgentIds.value = [...(skill.agentIds ?? [])]
      editingSkillId.value = skill.skillId
      skillMarkdownDraft.value = source.markdown
      const parsed = parseSkillMarkdown(source.markdown)
      if (parsed) {
        applyParsedSkill(parsed)
      } else {
        skillEditorMode.value = 'markdown'
      }
      showSkillTextEditor.value = true
    } catch (error) {
      options.notifyError(error)
    }
  }

  async function uploadSkillFile(file: File, ids?: string[]): Promise<void> {
    const extension = file.name.toLowerCase().split('.').pop()
    if (extension !== 'zip' && extension !== 'md') throw new Error('Skill 只能上传 .zip 或单文件 .md')
    if (file.size === 0 || file.size > MAX_SKILL_PACKAGE_BYTES) throw new Error('Skill 文件必须在 1B 到 4MB 之间')
    const installed = await api.uploadSkillCatalog(file, ids ?? uploadAgentId)
    upsert(installed.skill)
    ElMessage.success(`Skill 已上传 · ${describeResourceOwners(installed.skill, options.agents.value)}`)
  }

  async function uploadSkillPackage(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    uploadingSkill.value = true
    try {
      await uploadSkillFile(file)
    } catch (error) {
      options.notifyError(error)
    } finally {
      uploadingSkill.value = false
      uploadAgentId = undefined
    }
  }

  async function deleteSkillCatalog(skill: SkillCatalogItem): Promise<void> {
    try {
      await ElMessageBox.confirm(`确认删除 Skill「${skill.name || skill.skillId}」吗？归属它的 Agent 将立即失去这个 Skill。`, '删除 Skill', { type: 'warning' })
      await api.deleteSkillCatalog(skill.skillId)
      skillCatalog.value = skillCatalog.value.filter(item => !isSameSkillId(item.skillId, skill.skillId))
      ElMessage.success('Skill 已从目录删除')
    } catch (error) {
      if (!isDialogDismiss(error)) options.notifyError(error)
    }
  }

  async function saveTextSkill(): Promise<void> {
    if (skillEditorMode.value === 'form') skillMarkdownDraft.value = currentSkillMarkdown()
    const frontmatter = parseSkillMarkdown(skillMarkdownDraft.value)
    if (!frontmatter) {
      options.notifyError(new Error('Skill Markdown 必须以 YAML frontmatter 开始，并包含 name 与 description'))
      return
    }
    uploadingSkill.value = true
    try {
      if (editingSkillId.value) {
        // 编辑已有 Skill 时原地替换 SKILL.md：包内其余文件保持不变。
        const updated = await api.updateSkillSource(editingSkillId.value, skillMarkdownDraft.value, skillAgentIds.value)
        upsert(updated)
        ElMessage.success('Skill 内容已更新，包内其余文件保持不变')
      } else {
        await uploadSkillFile(new File([skillMarkdownDraft.value], `${frontmatter.name}.md`, { type: 'text/markdown' }), skillAgentIds.value)
      }
      showSkillTextEditor.value = false
    } catch (error) {
      options.notifyError(error)
    } finally {
      uploadingSkill.value = false
      uploadAgentId = undefined
    }
  }

  return { skillAgentIds, agents: options.agents, currentAgentId, uploadingSkill, skillPackageInput, showSkillTextEditor, skillMarkdownDraft, skillEditorMode, skillEditorName, skillEditorDescription, skillEditorInstructions, editingSkillId, skillCatalog, ownedSkills, genericSkills, skillPickerOptions, showSkillPicker, addSkillToAgent, removeSkillFromAgent, openSkillPicker, setSkillAgents, loadSkillCatalog, chooseSkillPackage, openSkillTextEditor, switchSkillEditorMode, editSkill, uploadSkillPackage, deleteSkillCatalog, saveTextSkill }
}
