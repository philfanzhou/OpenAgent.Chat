import { ElMessage, ElMessageBox } from 'element-plus'
import { computed, ref, type Ref } from 'vue'
import type { AgentSummary, SkillCatalogItem, SkillInstanceConfig } from '../../shared/contracts/types'
import { GENERIC_GROUP_ID, UNASSIGNED_GROUP_ID, isGenericResource, ownsResource } from '../../shared/agentOwnership'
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
 * to every Agent, owned Skills only to theirs, and unassigned ones (null) to none.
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

  const editingSkillId = ref('')

  const skillCatalog = ref<SkillCatalogItem[]>([])

  // 本次上传归属的 Agent；从通用分组发起时为空，上传为通用 Skill。
  let uploadAgentId: string | undefined

  const showSkillPicker = ref(false)

  const showSkillOwnership = ref(false)

  const skillOwnershipTarget = ref<SkillCatalogItem | null>(null)

  const currentAgentId = computed(() => options.agentId() ?? '')

  // 名称带 skill 前缀：app 层会把各 feature 的返回值展开进同一个对象。
  const ownedSkills = computed(() => skillCatalog.value.filter(skill => ownsResource(skill, currentAgentId.value)))

  const genericSkills = computed(() => skillCatalog.value.filter(isGenericResource))

  // 通用、未归类和归属其他 Agent 的 Skill 都可以共享给当前 Agent。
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

  /** 把 Skill 共享给当前 Agent；通用的 Skill 会因此变为专属。 */
  async function addSkillToAgent(skill: SkillCatalogItem): Promise<void> {
    const agentId = currentAgentId.value
    if (!agentId) {
      options.notifyError(new Error('请先选择 Agent'))
      return
    }
    if (isGenericResource(skill)
      && !await confirm(`将「${skill.name || skill.skillId}」转为当前 Agent 专属？其他 Agent 将不再可用。`)) {
      return
    }
    await setSkillAgents(skill, [...(skill.agentIds ?? []), agentId])
  }

  /** 解除当前 Agent 的归属；它是最后一个归属时 Skill 变为未归类。 */
  async function removeSkillFromAgent(skill: SkillCatalogItem): Promise<void> {
    const remaining = (skill.agentIds ?? []).filter(agentId => agentId !== currentAgentId.value)
    if (remaining.length === 0
      && !await confirm(`「${skill.name || skill.skillId}」只归属当前 Agent，解除后它将变为未归类，不再对任何 Agent 生效。`)) {
      return
    }
    await setSkillAgents(skill, remaining.length === 0 ? null : remaining)
  }

  function openSkillOwnership(skill: SkillCatalogItem): void {
    skillOwnershipTarget.value = skill
    showSkillOwnership.value = true
  }

  async function saveSkillOwnership(agentIds: string[] | null): Promise<void> {
    if (skillOwnershipTarget.value) await setSkillAgents(skillOwnershipTarget.value, agentIds)
    skillOwnershipTarget.value = null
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

  // 分组键是 Agent 时上传归属该 Agent；通用分组与未归类分组都上传为通用 Skill。
  function setUploadGroup(groupKey?: string): void {
    uploadAgentId = groupKey && groupKey !== GENERIC_GROUP_ID && groupKey !== UNASSIGNED_GROUP_ID ? groupKey : undefined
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

  async function uploadSkillFile(file: File): Promise<void> {
    const extension = file.name.toLowerCase().split('.').pop()
    if (extension !== 'zip' && extension !== 'md') throw new Error('Skill 只能上传 .zip 或单文件 .md')
    if (file.size === 0 || file.size > MAX_SKILL_PACKAGE_BYTES) throw new Error('Skill 文件必须在 1B 到 4MB 之间')
    const installed = await api.uploadSkillCatalog(file, uploadAgentId)
    upsert(installed.skill)
    ElMessage.success(uploadAgentId ? `Skill 已上传并归属 ${uploadAgentId}` : 'Skill 已上传为通用 Skill')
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
        const updated = await api.updateSkillSource(editingSkillId.value, skillMarkdownDraft.value)
        upsert(updated)
        ElMessage.success('Skill 内容已更新，包内其余文件保持不变')
      } else {
        await uploadSkillFile(new File([skillMarkdownDraft.value], `${frontmatter.name}.md`, { type: 'text/markdown' }))
      }
      showSkillTextEditor.value = false
    } catch (error) {
      options.notifyError(error)
    } finally {
      uploadingSkill.value = false
      uploadAgentId = undefined
    }
  }

  return { agents: options.agents, currentAgentId, uploadingSkill, skillPackageInput, showSkillTextEditor, skillMarkdownDraft, skillEditorMode, skillEditorName, skillEditorDescription, skillEditorInstructions, editingSkillId, skillCatalog, ownedSkills, genericSkills, skillPickerOptions, showSkillPicker, showSkillOwnership, skillOwnershipTarget, addSkillToAgent, removeSkillFromAgent, openSkillPicker, openSkillOwnership, saveSkillOwnership, loadSkillCatalog, chooseSkillPackage, openSkillTextEditor, switchSkillEditorMode, editSkill, uploadSkillPackage, deleteSkillCatalog, saveTextSkill }
}
