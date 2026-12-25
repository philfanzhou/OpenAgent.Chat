import { createCatalogLoader } from '../../shared/catalogLoader'
import { ElMessage, ElMessageBox } from 'element-plus'
import { computed, ref, type Ref } from 'vue'
import type { AgentSummary, SkillCatalogItem, SkillInstanceConfig } from '../../shared/contracts/types'
import { describeResourceOwners } from '../../shared/agentOwnership'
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
  const editingSkill = ref<SkillCatalogItem | null>(null)
  const skillEditorStatus = ref(0)
  const skillBindingsOnly = computed(() => editingSkill.value?.canEditDefinition === false)
  const changingSkillStatus = ref(new Set<string>())
  let editorRequest = 0

  const skillCatalog = ref<SkillCatalogItem[]>([])
  const catalog = createCatalogLoader(skillCatalog, () => api.listSkills(), options.notifyError)

  const currentAgentId = computed(() => options.agentId() ?? '')

  // 权限变化、刷新或切换 Agent 后，旧请求不能写入新的目录。
  function captureCatalog() {
    const list = skillCatalog.value
    const agentId = currentAgentId.value
    return () => list === skillCatalog.value && agentId === currentAgentId.value
  }

  function resetSkillCatalog(): void {
    catalog.reset()
    editorRequest++
    showSkillTextEditor.value = false
    editingSkill.value = null
    changingSkillStatus.value = new Set()
  }

  function upsert(skill: SkillInstanceConfig): void {
    const index = skillCatalog.value.findIndex(item => isSameSkillId(item.skillId, skill.skillId))
    if (index >= 0) skillCatalog.value[index] = skill
    else skillCatalog.value.unshift(skill)
  }

  async function setSkillAgents(skill: SkillCatalogItem, agentIds: string[] | null): Promise<SkillInstanceConfig | null> {
    if (skill.canEditDefinition === false && !agentIds?.length) {
      options.notifyError(new Error('请至少保留一个可管理的 Agent'))
      return null
    }
    const isCurrent = captureCatalog()
    try {
      const saved = await api.setSkillAgents(skill.skillId, agentIds, skill.currentVersion || '1')
      if (!isCurrent()) return null
      upsert(saved)
      return saved
    } catch (error) {
      if (isCurrent()) options.notifyError(error)
      return null
    }
  }

  async function setSkillStatus(skill: SkillCatalogItem, status: number): Promise<void> {
    const pending = changingSkillStatus.value
    if (skill.canEditDefinition === false || status === (skill.status ?? 2) || pending.has(skill.skillId)) return
    const isCurrent = captureCatalog()
    pending.add(skill.skillId)
    try {
      const saved = await api.setSkillStatus(skill.skillId, status, skill.currentVersion || '1')
      if (isCurrent()) upsert(saved)
    } catch (error) {
      if (isCurrent()) options.notifyError(error)
    } finally {
      pending.delete(skill.skillId)
    }
  }

  function loadSkillCatalog(): Promise<boolean> {
    return catalog.load()
  }

  function currentSkillMarkdown(): string {
    return composeSkillMarkdown(skillEditorName.value, skillEditorDescription.value, skillEditorInstructions.value)
  }

  function openSkillTextEditor(agentId?: string): void {
    editorRequest++
    skillAgentIds.value = agentId ? [agentId] : []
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
      showSkillTextEditor.value = true
    } catch (error) {
      if (request === editorRequest && isCurrent()) options.notifyError(error)
    }
  }

  async function uploadSkillFile(file: File, ids?: string[], status?: number): Promise<void> {
    const extension = file.name.toLowerCase().split('.').pop()
    if (extension !== 'zip' && extension !== 'md') throw new Error('Skill 只能上传 .zip 或单文件 .md')
    if (file.size === 0 || file.size > MAX_SKILL_PACKAGE_BYTES) throw new Error('Skill 文件必须在 1B 到 4MB 之间')
    const isCurrent = captureCatalog()
    const installed = await api.uploadSkillCatalog(file, ids, status)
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
    try {
      await ElMessageBox.confirm(`确认删除 Skill「${skill.name || skill.skillId}」吗？归属它的 Agent 将立即失去这个 Skill。`, '删除 Skill', { type: 'warning' })
      if (!isCurrent()) return
      await api.deleteSkillCatalog(skill.skillId)
      if (!isCurrent()) return
      const index = skillCatalog.value.findIndex(item => isSameSkillId(item.skillId, skill.skillId))
      if (index >= 0) skillCatalog.value.splice(index, 1)
      ElMessage.success('Skill 已从目录删除')
    } catch (error) {
      if (!isDialogDismiss(error)) options.notifyError(error)
    }
  }

  async function saveTextSkill(): Promise<void> {
    if (uploadingSkill.value) return
    const previous = editingSkill.value
    const request = editorRequest
    const isCurrent = captureCatalog()
    uploadingSkill.value = true
    try {
      if (previous?.canEditDefinition === false) {
        if (!await setSkillAgents(previous, skillAgentIds.value)) return
        ElMessage.success('Skill 绑定已保存')
      } else {
        if (skillEditorMode.value === 'form') skillMarkdownDraft.value = currentSkillMarkdown()
        const markdown = skillMarkdownDraft.value
        const frontmatter = parseSkillMarkdown(markdown)
        if (!frontmatter) throw new Error('Skill Markdown 必须以 YAML frontmatter 开始，并包含 name 与 description')
        if (previous) {
          // 编辑已有 Skill 时原地替换 SKILL.md，包内其余文件保持不变。
          const updated = await api.updateSkillSource(previous.skillId, markdown, skillAgentIds.value, skillEditorStatus.value, previous.currentVersion || '1')
          if (!isCurrent()) return
          upsert(updated)
          ElMessage.success('Skill 内容已更新，包内其余文件保持不变')
        } else {
          await uploadSkillFile(new File([markdown], `${frontmatter.name}.md`, { type: 'text/markdown' }), skillAgentIds.value, skillEditorStatus.value)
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
    skillCatalog, skillCatalogLoading: catalog.loading, skillCatalogLoaded: catalog.loaded, loadSkillCatalog, resetSkillCatalog,
    agents: options.agents, currentAgentId, skillAgentIds, setSkillAgents, changingSkillStatus, setSkillStatus,
    editingSkill, skillBindingsOnly, skillEditorStatus, showSkillTextEditor, skillMarkdownDraft, skillEditorMode,
    skillEditorName, skillEditorDescription, skillEditorInstructions, openSkillTextEditor, switchSkillEditorMode,
    editSkill, uploadingSkill, uploadSkillPackage, deleteSkillCatalog, saveTextSkill,
  }
}
