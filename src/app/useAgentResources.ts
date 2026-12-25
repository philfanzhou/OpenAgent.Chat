import { computed, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { publishStatuses } from '../shared/publishStatus'
import type { SettingsWorkspaceContext } from './settings.types'

export type ResourceKind = 'Skill' | 'MCP' | 'RAG'
export type ResourceRow = Resource & { bound: boolean; scope: string }

interface Resource {
  key: string
  kind: ResourceKind
  name: string
  detail: string
  info: string
  owners: string[]
  readonly?: boolean
  legacy?: boolean
  removeLegacy?: () => void
  save?: (ids: string[]) => Promise<unknown>
}

// 选择的是显式绑定。通用资源已经可以调用，勾选它会缩小使用范围。
export function useAgentResources(ctx: Pick<SettingsWorkspaceContext,
  'agents' | 'config' | 'skillCatalog' | 'mcpServers' | 'allRagInstances' | 'legacyInlineSkills' | 'legacyInlineMcpServers'
  | 'removeLegacySkill' | 'setSkillAgents' | 'setRagAgents' | 'setMcpAgents'>) {
  const edits = ref(new Map<string, 'add' | 'remove'>())
  const failed = ref(new Set<string>())
  const applying = ref(false)
  const agent = computed(() => ctx.config.value?.agentId || '')
  const agentNames = computed(() => new Map(ctx.agents.value.map(a => [a.agentId, a.name || a.agentId])))
  const rows = computed<ResourceRow[]>(() => {
    const result: Resource[] = []
    for (const skill of ctx.skillCatalog.value) {
      const owners = skill.agentIds ?? []
      result.push({
        kind: 'Skill', key: 'skill/' + skill.skillId, owners,
        name: skill.name || skill.skillId,
        detail: [skill.description, skill.name !== skill.skillId && skill.skillId, skill.packageFileName].filter(Boolean).join(' · '),
        info: [publishStatuses[skill.status ?? 2], 'v' + (skill.currentVersion || '1'), !skill.enabled && '已停用'].filter(Boolean).join(' · '),
        readonly: skill.canEditDefinition === false && owners.length === 1 && owners[0] === agent.value,
        save: ids => ctx.setSkillAgents(skill, ids),
      })
    }
    for (const server of ctx.mcpServers.value) {
      const owners = server.agentIds ?? []
      if (owners.length && !owners.includes(agent.value)) continue
      result.push({
        kind: 'MCP', key: 'mcp/' + server.name, owners,
        name: server.name, detail: server.url, info: server.type === 'SSE' ? 'SSE' : 'HTTP',
        save: ids => ctx.setMcpAgents(server, ids),
      })
    }
    for (const row of ctx.allRagInstances.value) {
      const { instance, agentId } = row
      result.push({
        kind: 'RAG', key: JSON.stringify(['rag', agentId, instance.id]), owners: instance.agentIds ?? [agentId],
        name: instance.name || instance.id,
        detail: [instance.collectionName, instance.id, instance.apiEndpoint].filter(Boolean).join(' · '),
        info: (instance.type.toLowerCase() === 'ragflow' ? 'RAGFlow' : instance.type.toLowerCase() === 'qdrant' ? 'Qdrant' : instance.type) + (instance.enabled ? '' : ' · 已停用'),
        readonly: !agentId || !row.sourceVersion, save: ids => ctx.setRagAgents(row, ids),
      })
    }
    for (const skill of ctx.legacyInlineSkills.value) {
      result.push({
        kind: 'Skill', key: 'inline-skill/' + skill.skillId, owners: [agent.value],
        name: skill.name || skill.skillId, detail: skill.description || skill.skillId,
        info: skill.enabled ? '内嵌' : '内嵌 · 已停用', legacy: true, readonly: true,
        removeLegacy: () => ctx.removeLegacySkill(skill.skillId),
      })
    }
    for (const server of ctx.legacyInlineMcpServers.value) {
      result.push({ kind: 'MCP', key: 'inline-mcp/' + server.name, owners: [agent.value], name: server.name,
        detail: server.url, info: '内嵌', legacy: true, readonly: true })
    }
    return result.map(row => ({
      ...row, bound: row.owners.includes(agent.value),
      scope: row.owners.map(id => agentNames.value.get(id) ?? id).join('、') || '通用',
    }))
  })
  // 刷新后若某项已经达到目标状态，不能把之前的操作反向提交。
  const pending = computed(() => edits.value.size ? rows.value.filter(row =>
    !row.readonly && edits.value.get(row.key) === (row.bound ? 'remove' : 'add')) : [])
  const changes = computed(() => new Set(pending.value.map(row => row.key)))
  watch(changes, valid => {
    for (const key of edits.value.keys()) {
      if (valid.has(key)) continue
      edits.value.delete(key)
      failed.value.delete(key)
    }
  })
  const adding = computed(() => pending.value.filter(row => !row.bound).length)
  function reset() {
    edits.value.clear()
    failed.value.clear()
  }
  watch(() => ctx.config.value, reset, { flush: 'sync' })

  function add(kind: ResourceKind, keys: ReadonlySet<string>) {
    if (applying.value) return
    for (const row of rows.value) {
      if (row.kind === kind && !row.bound && !row.readonly && keys.has(row.key)) edits.value.set(row.key, 'add')
    }
  }

  function toggle(key: string) {
    if (applying.value) return
    const row = rows.value.find(item => item.key === key)
    if (!row || row.readonly) return
    if (!edits.value.delete(key)) edits.value.set(key, row.bound ? 'remove' : 'add')
    failed.value.delete(key)
  }

  async function apply() {
    const draft = ctx.config.value
    if (applying.value || !draft || !pending.value.length) return
    const id = draft.agentId
    const batch = pending.value
    const restricted = batch.filter(row => !row.owners.length)
    const released = batch.filter(row => row.bound && row.owners.length === 1)
    const summarize = (items: Resource[]) => '「' + items.slice(0, 3).map(item => item.name).join('、') + '」'
      + (items.length > 3 ? '等 ' + items.length + ' 项' : '')
    const impact = [
      restricted.length && (summarize(restricted) + '将仅限当前 Agent 使用，其他 Agent 将失去访问权限。'),
      released.length && ('解除' + summarize(released) + '时，若已无其他绑定，将恢复为所有 Agent 通用。'),
    ].filter(Boolean).join(' ')
    applying.value = true
    try {
      if (impact) {
        try {
          await ElMessageBox.confirm(impact, '确认使用范围变化', { type: 'warning', confirmButtonText: '确认保存', cancelButtonText: '返回检查' })
        } catch { return }
      }
      failed.value.clear()
      for (const row of batch) {
        if (ctx.config.value !== draft) return
        if (!changes.value.has(row.key)) continue
        const ids = row.bound ? row.owners.filter(owner => owner !== id) : [...row.owners, id]
        const saved = await row.save?.(ids)
        if (ctx.config.value !== draft) return
        if (saved) edits.value.delete(row.key)
        else failed.value.add(row.key)
      }
      if (!failed.value.size) ElMessage.success('已保存 ' + batch.length + ' 项绑定变更')
    } finally {
      applying.value = false
    }
  }

  return { rows, changes, applying, failed, pending, adding, reset, add, toggle, apply }
}
