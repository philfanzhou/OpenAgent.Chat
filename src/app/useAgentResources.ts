import { computed, h, ref, watch, type Ref } from 'vue'
import { ElMessageBox } from 'element-plus'
import { isDialogDismiss } from '../shared/dialogDismiss'
import { publishStatuses } from '../shared/publishStatus'
import type { AgentConfigEntity, AgentRagInstance, McpServerConfig, SkillCatalogItem } from '../shared/contracts/types'

export type ResourceKind = 'Skill' | 'MCP' | 'RAG'
export interface ResourceRow {
  key: string
  id: string
  kind: ResourceKind
  name: string
  detail: string
  info: string
  scope: string
  selected: boolean
}

interface ResourceContext {
  config: Ref<AgentConfigEntity | null>
  skillCatalog: Ref<SkillCatalogItem[]>
  mcpServers: Ref<McpServerConfig[]>
  allRagInstances: Ref<AgentRagInstance[]>
}

function selectedIds(ids?: string[] | null) {
  return ids == null ? null : new Set(ids.map(id => id.toLowerCase()))
}

// 资源的可用范围由资源页管理。Agent 只在范围内选用，缺省清单沿用旧的自动加载规则。
export function useAgentResources(ctx: ResourceContext) {
  const edits = ref(new Map<string, boolean>())
  const unavailable = ref<ResourceKind[]>([])
  const lists = computed(() => {
    const config = ctx.config.value?.config
    const rag = config?.rag?.selectedInstanceKeys
    return {
      Skill: selectedIds(config?.skills?.selectedSkillIds),
      MCP: selectedIds(config?.mcp?.selectedServerIds),
      RAG: rag == null ? null : new Set(rag),
    }
  })
  const rows = computed(() => {
    const draft = ctx.config.value
    if (!draft) return []
    const { agentId, config } = draft
    const result: ResourceRow[] = []
    const available = (ids?: string[] | null) => !ids?.length || ids.includes(agentId)
    const scope = (ids?: string[] | null) => ids?.length ? '指定 Agent' : '全部 Agent'
    const append = (kind: ResourceKind, id: string, name: string, detail: string, info: string, range: string, automatic = true) => {
      if (unavailable.value.includes(kind)) return
      result.push({ kind, id, key: kind.toLowerCase() + '/' + id, name: name || id, detail, info, scope: range,
        selected: lists.value[kind]?.has(kind === 'RAG' ? id : id.toLowerCase()) ?? automatic })
    }

    for (const skill of ctx.skillCatalog.value) {
      if (!available(skill.agentIds)) continue
      append('Skill', skill.skillId, skill.name,
        [skill.description, skill.name !== skill.skillId && skill.skillId, skill.packageFileName].filter(Boolean).join(' · '),
        [publishStatuses[skill.status ?? 2], 'v' + (skill.currentVersion || '1'), !skill.enabled && '已停用'].filter(Boolean).join(' · '),
        scope(skill.agentIds))
    }
    // 目录里的 ID 和名称都要保留，不能让同名的内嵌副本绕过可用范围。
    const skillIds = new Set(config.skills?.instances?.length
      ? ctx.skillCatalog.value.flatMap(skill => [skill.skillId.toLowerCase(), skill.name.toLowerCase()]) : [])
    const enabled = selectedIds(config.skills?.enabledSkills)
    for (const skill of config.skills?.instances ?? []) {
      const id = skill.skillId.toLowerCase()
      const name = skill.name.toLowerCase()
      if (skillIds.has(id) || skillIds.has(name) || !available(skill.agentIds)) continue
      skillIds.add(id)
      append('Skill', skill.skillId, skill.name, skill.description || skill.skillId, skill.enabled ? '内嵌' : '内嵌 · 已停用',
        '当前 Agent', !enabled?.size || enabled.has(id) || enabled.has(name))
    }

    // 历史服务可能仅大小写不同，运行时只加载第一个可用项。
    const names = new Set<string>()
    for (const server of ctx.mcpServers.value) {
      const name = server.name.toLowerCase()
      if (!available(server.agentIds) || names.has(name)) continue
      names.add(name)
      append('MCP', server.name, server.name, server.url, server.type === 'SSE' ? 'SSE' : 'HTTP', scope(server.agentIds))
    }
    if (config.mcp?.servers?.length) for (const server of ctx.mcpServers.value) names.add(server.name.toLowerCase())
    for (const server of config.mcp?.servers ?? []) {
      const name = server.name.toLowerCase()
      if (names.has(name) || !available(server.agentIds)) continue
      names.add(name)
      append('MCP', server.name, server.name, server.url, '内嵌', '当前 Agent', !config.mcp.enabledServerIds?.length)
    }

    for (const { selectionKey, instance, agentId: source } of ctx.allRagInstances.value) {
      // 旧 RAG 没有可用范围时仅来源 Agent 可用。来源可能脱敏，选用始终使用服务端的标识。
      const ids = instance.agentIds ?? [source]
      if (!selectionKey || !available(ids)) continue
      const type = instance.type.toLowerCase()
      append('RAG', selectionKey, instance.name || instance.id,
        [instance.collectionName, instance.id, instance.apiEndpoint].filter(Boolean).join(' · '),
        (type === 'ragflow' ? 'RAGFlow' : type === 'qdrant' ? 'Qdrant' : instance.type) + (instance.enabled ? '' : ' · 已停用'), scope(ids))
    }
    return result
  })

  // 记录目标状态，目录刷新后不可将原来的添加反向变成移除。
  const pending = computed(() => edits.value.size ? rows.value.filter(row => edits.value.get(row.key) === !row.selected) : [])
  const changes = computed(() => new Set(pending.value.map(row => row.key)))
  const adding = computed(() => pending.value.filter(row => !row.selected).length)
  const selectedRows = computed(() => [
    ...pending.value.filter(row => !row.selected),
    ...rows.value.filter(row => row.selected && !changes.value.has(row.key)),
  ])
  const selectedCount = computed(() => selectedRows.value.length)
  watch(changes, valid => {
    for (const key of edits.value.keys()) if (!valid.has(key)) edits.value.delete(key)
  })
  function reset() { edits.value.clear() }
  watch(ctx.config, reset, { flush: 'sync' })

  function stage(row: ResourceRow, selected: boolean) {
    if (selected === row.selected) edits.value.delete(row.key)
    else edits.value.set(row.key, selected)
  }

  function add(kind: ResourceKind, keys: ReadonlySet<string>) {
    for (const row of rows.value) if (row.kind === kind && keys.has(row.key)) stage(row, true)
  }

  let confirming = false
  async function confirmRemoval(removing: ResourceRow[]) {
    const draft = ctx.config.value
    if (!draft || !removing.length || confirming) return
    const snapshot = selectedRows.value
    const message = h('div', [
      h('p', `从「${draft.name || draft.agentId}」的选用清单中移除以下资源？点击「保存配置」后才会生效，其他 Agent 和资源可用范围不受影响。`),
      h('ul', { style: { maxHeight: '32vh', overflow: 'auto', overflowWrap: 'anywhere', paddingLeft: '20px', margin: '10px 0 0' } },
        removing.map(row => h('li', `${row.kind} · ${row.name}`))),
    ])
    confirming = true
    try {
      await ElMessageBox.confirm(message, `确认移除 ${removing.length} 项资源？`, {
        type: 'warning', confirmButtonText: '确认移除', cancelButtonText: '取消',
      })
      if (ctx.config.value !== draft || snapshot !== selectedRows.value) return
      for (const row of removing) stage(row, false)
    } catch (error) {
      if (!isDialogDismiss(error)) throw error
    } finally { confirming = false }
  }

  function removeAll(kind: ResourceKind) {
    return confirmRemoval(selectedRows.value.filter(row => row.kind === kind))
  }

  function toggle(key: string) {
    const row = rows.value.find(item => item.key === key)
    if (!row) return
    if (changes.value.has(key)) edits.value.delete(key)
    else if (row.selected) return confirmRemoval([row])
    else stage(row, true)
  }

  // 仅在提交时生成清单，失败或撤销时仍以原配置为基准，未编辑的类别保持缺省或原值。
  function prepareConfig(draft: AgentConfigEntity): AgentConfigEntity {
    if (ctx.config.value !== draft || !pending.value.length) return draft
    const config = { ...draft.config }
    const changed = new Set(pending.value.map(row => row.kind))
    const ids = (kind: ResourceKind) => rows.value.filter(row =>
      row.kind === kind && row.selected !== changes.value.has(row.key)).map(row => row.id)
    if (changed.has('Skill')) config.skills = { ...config.skills, selectedSkillIds: ids('Skill') }
    if (changed.has('MCP')) config.mcp = { ...config.mcp, selectedServerIds: ids('MCP') }
    if (changed.has('RAG')) config.rag = { ...config.rag, selectedInstanceKeys: ids('RAG') }
    return { ...draft, config }
  }

  return { rows, lists, unavailable, changes, pending, adding, selectedRows, selectedCount, reset, add, toggle, removeAll, prepareConfig }
}
