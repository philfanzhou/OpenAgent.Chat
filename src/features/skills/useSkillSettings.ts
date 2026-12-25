import { createCatalogLoader } from '../../shared/catalogLoader'
import { ElMessage, ElMessageBox } from 'element-plus'
import { computed, ref, type Ref } from 'vue'
import type { AgentSummary, SkillCatalogItem, SkillInstanceConfig } from '../../shared/contracts/types'
import { describeResourceOwners, isGenericResource, ownsResource } from '../../shared/agentOwnership'
import { createAgentBindings } from '../../shared/agentBindings'
import { isDialogDismiss } from '../../shared/dialogDismiss'
import { api } from './api'
import { composeSkillMarkdown, hasExtraFrontMatter, parseSkillMarkdown } from './markdown'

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

  const showSkillTextEditor = ref(false)

  const skillMarkdownDraft = ref(DEFAULT_SKILL_MARKDOWN)

  const skillEditorMode = ref<'form' | 'markdown'>('form')

  const skillEditorName = ref('')

  const skillEditorDescription = ref('')

  const skillEditorInstructions = ref('')

  const skillAgentIds = ref<string[]>([])
  const editingSkillId = ref('')

  const skillCatalog = ref<SkillCatalogItem[]>([])
  const catalog = createCatalogLoader(skillCatalog, () => api.listSkills(), options.notifyError)

  const changingSkills = ref(new Set<string>())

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

  const { add: addSkillToAgent, remove: removeSkillFromAgent } = createAgentBindings<SkillCatalogItem>(
    () => currentAgentId.value,
    skill => skill.name || skill.skillId,
    setSkillAgents,
    options.notifyError,
    skill => skill.skillId,
  )

  async function openSkillPicker(): Promise<void> {
    await catalog.load(() => { showSkillPicker.value = true })
  }

  function loadSkillCatalog(): Promise<boolean> {
    return catalog.load()
  }

  async function toggleSkill(skill: SkillCatalogItem): Promise<void> {
    const id = skill.skillId
    if (changingSkills.value.has(id)) return
    changingSkills.value.add(id)
    const enabled = !skill.enabled
    const action = enabled ? '启用' : '停用'
    const scope = isGenericResource(skill) ? '所有 Agent' : describeResourceOwners(skill, options.agents.value)
    try {
      await ElMessageBox.confirm(`确认${action}「${skill.name || id}」？将从下一轮对话起影响${scope}。`, action + ' Skill',
        { confirmButtonText: action, cancelButtonText: '取消', type: 'warning' })
      if (!skillCatalog.value.includes(skill)) return
      const saved = await api.setSkillEnabled(id, enabled)
      if (skillCatalog.value.includes(skill)) upsert(saved)
      ElMessage.success('Skill 已' + action)
    } catch (error) {
      if (!isDialogDismiss(error)) options.notifyError(error)
    } finally {
      changingSkills.value.delete(id)
    }
  }

  function currentSkillMarkdown(): string {
    return composeSkillMarkdown(skillEditorName.value, skillEditorDescription.value, skillEditorInstructions.value)
  }

  function openSkillTextEditor(agentId?: string): void {
    skillAgentIds.value = agentId ? [agentId] : []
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
    if (hasExtraFrontMatter(skillMarkdownDraft.value)) {
      ElMessage.warning('表单无法保留额外的元数据，请在 Markdown 源码中编辑')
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
      if (parsed && !hasExtraFrontMatter(source.markdown)) {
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
    const installed = await api.uploadSkillCatalog(file, ids)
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
    }
  }

  return { skillCatalogLoading: catalog.loading, skillCatalogLoaded: catalog.loaded, skillAgentIds, agents: options.agents, currentAgentId, uploadingSkill, showSkillTextEditor, skillMarkdownDraft, skillEditorMode, skillEditorName, skillEditorDescription, skillEditorInstructions, editingSkillId, skillCatalog, ownedSkills, genericSkills, skillPickerOptions, showSkillPicker, addSkillToAgent, removeSkillFromAgent, openSkillPicker, setSkillAgents, loadSkillCatalog, resetSkillCatalog: catalog.reset, changingSkills, toggleSkill, openSkillTextEditor, switchSkillEditorMode, editSkill, uploadSkillPackage, deleteSkillCatalog, saveTextSkill }
}
