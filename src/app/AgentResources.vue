<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import WorkspaceIcon from '../shared/WorkspaceIcon.vue'
import AgentResourcePicker from './AgentResourcePicker.vue'
import type { ResourceKind } from './useAgentResources'
import type { SettingsWorkspaceContext } from './settings.types'

const { context: ctx } = defineProps<{ context: SettingsWorkspaceContext }>()
const { changes, pending, toggle, rows, add, removeAll, lists, unavailable } = ctx.selection
const kinds = [
  { name: 'Skill', icon: 'skill' },
  { name: 'MCP', icon: 'plug' },
  { name: 'RAG', icon: 'data' },
] as const
const picking = ref<ResourceKind>()
const review = ref(false)
const pageSize = 4
const pages = reactive({ Skill: 1, MCP: 1, RAG: 1 })
const query = ref('')
const busy = ctx.savingConfig
const hasAutomatic = computed(() => kinds.some(kind => lists.value[kind.name] === null))
const candidates = computed(() => rows.value.filter(row =>
  row.kind === picking.value && row.selected === changes.value.has(row.key)))
const items = computed(() => review.value ? pending.value : [
  ...pending.value.filter(row => !row.selected),
  ...rows.value.filter(row => row.selected),
])
const searchable = computed(() => items.value.length > pageSize)
const groups = computed(() => {
  const term = query.value.trim().toLowerCase()
  return kinds.map(kind => {
    const matches = items.value.filter(row => row.kind === kind.name && (!term ||
      [row.name, row.detail, row.info].some(field => field.toLowerCase().includes(term))))
    const start = (pages[kind.name] - 1) * pageSize
    const selected = matches.filter(row => row.selected !== changes.value.has(row.key)).length
    const automatic = lists.value[kind.name] === null && !pending.value.some(row => row.kind === kind.name)
    return { ...kind, total: matches.length, items: matches.slice(start, start + pageSize), selected, automatic }
  }).filter(group => group.total || (!review.value && !term))
})
watch([query, review, ctx.config], () => { for (const kind of kinds) pages[kind.name] = 1 })
watch(review, () => { query.value = '' })
watch(searchable, enabled => { if (!enabled) query.value = '' })
watch(() => pending.value.length, count => { if (!count) review.value = false })
watch(ctx.config, () => { picking.value = undefined; query.value = ''; review.value = false })
function stage(kind: ResourceKind, keys: ReadonlySet<string>) {
  add(kind, keys)
  pages[kind] = 1
  query.value = ''
}
</script>
<template>
  <div class="resource-selection">
    <p v-if="hasAutomatic" class="resource-help">旧配置会自动选用可用范围内的资源。手动更改后，该类只选用保存的清单。</p>
    <div class="resource-summary">
      <el-input v-if="searchable" v-model="query" clearable aria-label="搜索当前列表" placeholder="搜索当前列表" />
      <span v-else>选用仅影响当前 Agent，保存配置后生效。</span>
      <el-button v-if="pending.length" link type="primary" @click="review = !review">{{ review ? '返回列表' : '查看变更' }}</el-button>
    </div>
    <section v-for="group in groups" :key="group.name" :aria-label="group.name + ' 资源'">
      <header :class="group.name.toLowerCase()">
        <WorkspaceIcon :name="group.icon" /><strong>{{ group.name }}</strong>
        <span v-if="unavailable.includes(group.name)">加载失败</span>
        <span v-else>{{ review || query.trim() ? group.total + ' 项' : (group.automatic ? '自动选用 ' : '已选用 ') + group.selected + ' 项' }}</span>
        <template v-if="!review && !unavailable.includes(group.name)">
          <el-button v-if="group.selected > 1 && !query.trim()" link :disabled="busy" @click="removeAll(group.name)">移除全部</el-button>
          <el-button type="primary" plain size="small" :aria-label="'添加 ' + group.name" :disabled="busy" @click="picking = group.name">＋ 添加 {{ group.name }}</el-button>
        </template>
      </header>
      <div v-for="row in group.items" :key="row.key" class="resource-line" :class="{ changed: changes.has(row.key) }">
        <div class="resource-name">
          <strong :title="row.name">{{ row.name }}</strong>
          <small v-if="row.detail" :title="row.detail">{{ row.detail }}</small>
        </div>
        <span class="resource-info">{{ row.info }}</span>
        <span v-if="changes.has(row.key)" class="pending">{{ row.selected ? '待移除' : '待添加' }}</span>
        <el-button link :type="changes.has(row.key) ? 'primary' : 'default'" :disabled="busy" @click="toggle(row.key)">{{ changes.has(row.key) ? '撤销' : '移除' }}</el-button>
      </div>
      <p v-if="unavailable.includes(group.name)" class="resource-empty">原清单会保留，请重新打开 Agent 配置后再试。</p>
      <p v-else-if="!group.total" class="resource-empty">暂未选用 {{ group.name }}</p>
      <el-pagination v-model:current-page="pages[group.name]" size="small" layout="prev, pager, next" hide-on-single-page
        :page-size="pageSize" :pager-count="5" :total="group.total" />
    </section>
    <div v-if="!groups.length" class="resource-empty">没有匹配的资源 <el-button link type="primary" @click="query = ''">清除搜索</el-button></div>
    <AgentResourcePicker v-if="picking" :kind="picking" :items="candidates" :agent="ctx.config.value?.name || ctx.config.value?.agentId || ''"
      @select="stage" @closed="picking = undefined" />
  </div>
</template>
<style scoped>
.resource-selection { font-size: 13px; color: var(--text); min-width: 0; }
.resource-summary { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 24px; margin-top: 14px; }
.resource-help, .resource-summary, .resource-empty { color: var(--text-muted); font-size: 12px; line-height: 1.6; }
.resource-help { margin: 12px 0 0; }
.resource-empty { padding: 16px; text-align: center; margin: 0; }
section { margin-top: 16px; border: 1px solid var(--border); border-radius: var(--r-md); overflow: hidden; }
header { display: flex; align-items: center; gap: 8px; background: var(--bg-subtle); padding: 9px 14px; }
header strong { font-size: 14px; }
header span { margin-right: auto; color: var(--text-muted); font-size: 12px; }
header .el-button { margin-left: 4px; font-size: 13px; }
header .el-button.is-plain { min-height: 29px; }
.skill svg { color: #8b66cb; }
.mcp svg { color: var(--accent-hover); }
.rag svg { color: #4982cb; }
.resource-line { display: flex; align-items: center; gap: 18px; border-top: 1px solid var(--border); padding: 11px 16px; font-size: 12px; color: var(--text-muted); }
.resource-line:hover { background: var(--bg-subtle); }
.resource-line.changed { background: var(--accent-soft); }
.resource-name { flex: 1; min-width: 0; }
.resource-name strong, .resource-name small { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.resource-name strong { color: var(--text); font-size: 13px; font-weight: 550; }
.resource-name small { font-size: 12px; margin-top: 3px; }
.resource-line .el-button { font-size: 13px; }
.pending { color: var(--accent-hover); }
.el-pagination { justify-content: flex-end; padding: 6px; border-top: 1px solid var(--border); --el-color-primary: var(--accent-hover); }
@media (max-width: 600px) {
  header { display: grid; grid-template-columns: 16px minmax(0, 1fr) auto auto; gap: 1px 5px; padding: 7px 9px; }
  header span { grid-column: 1 / 3; grid-row: 2; font-size: 11px; white-space: nowrap; }
  header .el-button { grid-row: 1 / 3; margin-left: 0; font-size: 12px; padding-inline: 5px; }
  header .el-button.is-link { grid-column: 3; }
  header .el-button.is-plain { grid-column: 4; }
  .resource-line { display: grid; grid-template-columns: minmax(0, 1fr) auto; padding: 10px; gap: 4px 8px; }
  .resource-line > :last-child { grid-column: 2; grid-row: 1; justify-self: end; }
  .resource-info { grid-column: 1; }
  .pending { text-align: right; }
}
</style>
