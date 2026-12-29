import { createCatalogLoader } from '../../shared/catalogLoader'
import { ElMessage, ElMessageBox } from 'element-plus'
import { computed, ref, type Ref } from 'vue'
import type { AgentSummary, SkillCatalogItem, SkillInstanceConfig } from '../../shared/contracts/types'
import { describeResourceOwners, sameOwners } from '../../shared/agentOwnership'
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
  const editingSkill = ref<SkillCatalogItem | null>(null)
  const loadingSkillId = ref('')
  const skillEditorStatus = ref(0)
  const skillBindingsOnly = computed(() => editingSkill.value?.canEditDefinition === false)
  let initialContent = ''
  let editorRequest = 0

  const skillCatalog = ref<SkillCatalogItem[]>([])
  const catalog = createCatalogLoader(skillCatalog, () => api.listSkills(), options.notifyError)

  // 权限变化、刷新或切换 Agent 后，旧请求不能写入新的目录。
  function captureCatalog() {
    const list = skillCatalog.value
    return () => list === skillCatalog.value
  }

  function resetSkillCatalog(): void {
    catalog.reset()
    editorRequest++
    loadingSkillId.value = ''
    showSkillTextEditor.value = false
    editingSkill.value = null
    initialContent = ''
  }

  function upsert(skill: SkillInstanceConfig): void {
    const index = skillCatalog.value.findIndex(item => isSameSkillId(item.skillId, skill.skillId))
    if (index >= 0) skillCatalog.value[index] = skill
    else skillCatalog.value.unshift(skill)
  }

  function loadSkillCatalog(agentId?: string): Promise<boolean> {
    return catalog.load(undefined, () => api.listSkills(agentId))
  }

  function currentSkillMarkdown(): string {
    return composeSkillMarkdown(skillEditorName.value, skillEditorDescription.value, skillEditorInstructions.value)
  }

  function editorContent(): string {
    return skillEditorMode.value === 'form' ? currentSkillMarkdown() : skillMarkdownDraft.value
  }

  function openSkillTextEditor(): void {
    editorRequest++
    loadingSkillId.value = ''
    skillAgentIds.value = []
    editingSkill.value = null
    skillEditorStatus.value = 0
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
    const request = ++editorRequest
    loadingSkillId.value = skill.canEditDefinition === false ? '' : skill.skillId
    const isCurrent = captureCatalog()
    try {
      const source = skill.canEditDefinition === false ? null : await api.getSkillSource(skill.skillId)
      if (request !== editorRequest || !isCurrent()) return
      // 绑定、状态和版本取自同一份源码快照，防止用目录里的旧绑定覆盖后续更新。
      editingSkill.value = { ...skill, ...source }
      skillAgentIds.value = [...(editingSkill.value.agentIds ?? [])]
      skillEditorStatus.value = editingSkill.value.status ?? 2
      skillMarkdownDraft.value = source?.markdown ?? ''
      const parsed = parseSkillMarkdown(skillMarkdownDraft.value)
      if (parsed && !hasExtraFrontMatter(skillMarkdownDraft.value)) {
        applyParsedSkill(parsed)
      } else {
        skillEditorMode.value = 'markdown'
      }
      // 表单模式会规范化 frontmatter，比较回填后的编辑值，避免仅改状态时重写原始文件。
      initialContent = editorContent()
      showSkillTextEditor.value = true
    } catch (error) {
      if (request === editorRequest && isCurrent()) options.notifyError(error)
    } finally {
      if (request === editorRequest) loadingSkillId.value = ''
    }
  }

  async function uploadSkillFile(file: File, draft?: { agentIds: string[]; status: number }): Promise<void> {
    const extension = file.name.toLowerCase().split('.').pop()
    if (extension !== 'zip' && extension !== 'md') throw new Error('Skill 只能上传 .zip 或单文件 .md')
    if (file.size === 0 || file.size > MAX_SKILL_PACKAGE_BYTES) throw new Error('Skill 文件必须在 1B 到 4MB 之间')
    const isCurrent = captureCatalog()
    const installed = draft
      ? await api.uploadSkillCatalog(file, draft.agentIds, draft.status, undefined, true)
      : await api.uploadSkillCatalog(file)
    if (!isCurrent()) return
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
    if (skill.canEditDefinition === false) return
    const isCurrent = captureCatalog()
    const { skillId, currentVersion = '1', sha256 } = skill
    const matches = (item: SkillCatalogItem) => isSameSkillId(item.skillId, skillId)
      && (item.currentVersion ?? '1') === currentVersion && item.sha256 === sha256
    try {
      await ElMessageBox.confirm(`确认删除 Skill「${skill.name || skill.skillId}」吗？已选用它的 Agent 将无法继续使用。`, '删除 Skill', { type: 'warning' })
      if (!isCurrent()) return
      if (!skillCatalog.value.some(item => matches(item) && item.canEditDefinition !== false)) {
        return options.notifyError(new Error('Skill 已变化，请核对最新内容后重新确认删除。'))
      }
      await api.deleteSkillCatalog(skillId, currentVersion, sha256)
      if (!isCurrent()) return
      const index = skillCatalog.value.findIndex(matches)
      if (index < 0) return
      skillCatalog.value.splice(index, 1)
      ElMessage.success('Skill 已从目录删除')
    } catch (error) {
      if (isCurrent() && !isDialogDismiss(error)) options.notifyError(error)
    }
  }

  async function saveTextSkill(): Promise<void> {
    if (uploadingSkill.value) return
    const previous = editingSkill.value
    const unchangedOwners = sameOwners(previous?.agentIds ?? [], skillAgentIds.value)
    const request = editorRequest
    const isCurrent = captureCatalog()
    uploadingSkill.value = true
    try {
      if (previous?.canEditDefinition === false) {
        if (!skillAgentIds.value.length) throw new Error('请至少保留一个可管理的 Agent')
        const updated = await api.setSkillAgents(previous.skillId, skillAgentIds.value, previous.currentVersion || '1')
        if (!isCurrent()) return
        upsert(updated)
        ElMessage.success('Skill 可用范围已保存')
      } else if (previous && skillEditorStatus.value !== (previous.status ?? 2)
        && editorContent() === initialContent
        && unchangedOwners) {
        const updated = await api.setSkillStatus(previous.skillId, skillEditorStatus.value, previous.currentVersion || '1')
        if (!isCurrent()) return
        upsert(updated)
        ElMessage.success('Skill 发布状态已保存')
      } else {
        const markdown = editorContent()
        const frontmatter = parseSkillMarkdown(markdown)
        if (!frontmatter) throw new Error('Skill Markdown 必须以 YAML frontmatter 开始，并包含 name 与 description')
        if (previous) {
          // 编辑已有 Skill 时原地替换 SKILL.md，包内其余文件保持不变。
          const updated = await api.updateSkillSource(previous.skillId, markdown, unchangedOwners ? undefined : skillAgentIds.value, skillEditorStatus.value, previous.currentVersion || '1')
          if (!isCurrent()) return
          upsert(updated)
          ElMessage.success('Skill 内容已更新，包内其余文件保持不变')
        } else {
          if (skillCatalog.value.some(item => isSameSkillId(item.skillId, frontmatter.name))) {
            throw new Error(`Skill「${frontmatter.name}」已存在，请更换名称或编辑已有 Skill`)
          }
          const file = new File([markdown], `${frontmatter.name}.md`, { type: 'text/markdown' })
          await uploadSkillFile(file, { agentIds: skillAgentIds.value, status: skillEditorStatus.value })
        }
      }
      if (request === editorRequest && isCurrent()) showSkillTextEditor.value = false
    } catch (error) {
      if (request === editorRequest && isCurrent()) options.notifyError(error)
    } finally {
      uploadingSkill.value = false
    }
  }

  return {
    skillCatalog, loadingSkills: catalog.loading, loadSkillCatalog, resetSkillCatalog,
    agents: options.agents, skillAgentIds,
    editingSkill, skillBindingsOnly, skillEditorStatus, showSkillTextEditor, skillMarkdownDraft, skillEditorMode,
    skillEditorName, skillEditorDescription, skillEditorInstructions, openSkillTextEditor, switchSkillEditorMode,
    editSkill, loadingSkillId, uploadingSkill, uploadSkillPackage, deleteSkillCatalog, saveTextSkill,
  }
}
