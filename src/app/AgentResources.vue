<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import WorkspaceIcon from '../shared/WorkspaceIcon.vue'
import AgentResourcePicker from './AgentResourcePicker.vue'
import type { ResourceKind, useAgentResources } from './useAgentResources'
import type { SettingsWorkspaceContext } from './settings.types'

const emit = defineEmits<{ manageRag: [] }>()
const props = defineProps<{ selection: ReturnType<typeof useAgentResources>; context: SettingsWorkspaceContext }>()
const { changes, applying, failed, pending, toggle, rows, add } = props.selection
const ctx = props.context
const kinds = [
  { name: 'Skill', icon: 'skill', create: () => ctx.openSkillTextEditor(ctx.currentAgentId.value) },
  { name: 'MCP', icon: 'plug', create: () => ctx.newMcp(ctx.currentAgentId.value) },
  { name: 'RAG', icon: 'data', create: () => emit('manageRag') },
] as const
const picking = ref<ResourceKind>()
const review = ref(false)
const pageSize = 4
const pages = reactive({ Skill: 1, MCP: 1, RAG: 1 })
const query = ref('')
const busy = computed(() => applying.value || ctx.deletingSkill.value || ctx.savingConfig.value)
const candidates = computed(() => rows.value.filter(row =>
  row.kind === picking.value && !row.bound && !row.readonly && !changes.value.has(row.key)))
const items = computed(() => review.value ? pending.value : [
  ...pending.value.filter(row => !row.bound),
  ...rows.value.filter(row => row.bound),
])
const searchable = computed(() => items.value.length > pageSize)
const groups = computed(() => {
  const term = query.value.trim().toLowerCase()
  return kinds.map(kind => {
    const matches = items.value.filter(row => row.kind === kind.name && (!term ||
      [row.name, row.detail, row.info].some(field => field.toLowerCase().includes(term))))
    const start = (pages[kind.name] - 1) * pageSize
    return { ...kind, total: matches.length, items: matches.slice(start, start + pageSize) }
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
    <div class="resource-summary">
      <el-input v-if="searchable" v-model="query" clearable aria-label="搜索当前列表" placeholder="搜索当前列表" />
      <span v-else>{{ pending.length ? '点击「保存绑定」后生效。' : '通用资源无需添加即可使用。' }}</span>
      <el-button v-if="pending.length" link type="primary" @click="review = !review">{{ review ? '返回列表' : '查看变更' }}</el-button>
    </div>
    <section v-for="group in groups" :key="group.name" :aria-label="group.name + ' 资源'">
      <header :class="group.name.toLowerCase()">
        <WorkspaceIcon :name="group.icon" /><strong>{{ group.name }}</strong>
        <span>{{ group.total }}</span>
        <template v-if="!review">
          <el-button v-if="!pending.length" link :disabled="busy" @click="group.create">{{ group.name === 'RAG' ? '管理 RAG ↗' : '新建 ' + group.name }}</el-button>
          <el-button type="primary" plain size="small" :aria-label="'添加 ' + group.name" :disabled="busy" @click="picking = group.name">＋ 添加 {{ group.name }}</el-button>
        </template>
      </header>
      <div v-for="row in group.items" :key="row.key" class="resource-line" :class="{ changed: changes.has(row.key) }">
        <div class="resource-name">
          <strong :title="row.name">{{ row.name }}</strong>
          <small v-if="row.detail" :title="row.detail">{{ row.detail }}</small>
        </div>
        <span class="resource-info">{{ row.info }}</span>
        <span v-if="failed.has(row.key)" class="failed">保存失败</span>
        <span v-else-if="changes.has(row.key)" class="pending">{{ row.bound ? '待解除' : row.owners.length ? '待添加' : '通用 → 仅当前' }}</span>
        <el-button v-if="row.removeLegacy" link type="danger" :disabled="busy || !!pending.length || !ctx.skillCatalogLoaded.value" @click="row.removeLegacy()">删除内嵌 Skill</el-button>
        <span v-else-if="row.readonly">只读</span>
        <el-button v-else link :type="changes.has(row.key) ? 'primary' : 'default'" :disabled="busy" @click="toggle(row.key)">{{ changes.has(row.key) ? '撤销' : '移除' }}</el-button>
      </div>
      <p v-if="!group.total" class="resource-empty">暂未绑定 {{ group.name }}</p>
      <el-pagination v-model:current-page="pages[group.name]" size="small" layout="prev, pager, next" hide-on-single-page
        :page-size="pageSize" :pager-count="5" :total="group.total" />
    </section>
    <div v-if="!groups.length" class="resource-empty">没有匹配的资源 <el-button link type="primary" @click="query = ''">清除搜索</el-button></div>
    <AgentResourcePicker v-if="picking" :kind="picking" :items="candidates" :agent="ctx.config.value?.name || ctx.currentAgentId.value"
      @select="stage" @closed="picking = undefined" />
  </div>
</template>
<style scoped>
.resource-selection { font-size: 13px; color: var(--text); min-width: 0; }
.resource-summary { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 24px; margin-top: 14px; }
.resource-summary, .resource-empty { color: var(--text-muted); font-size: 12px; line-height: 1.6; }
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
.failed { color: var(--danger); }
.el-pagination { justify-content: flex-end; padding: 6px; border-top: 1px solid var(--border); --el-color-primary: var(--accent-hover); }
@media (max-width: 600px) {
  header { padding: 7px 9px; gap: 5px; }
  header .el-button { font-size: 12px; padding-inline: 5px; }
  .resource-line { display: grid; grid-template-columns: minmax(0, 1fr) auto; padding: 10px; gap: 4px 8px; }
  .resource-line > :last-child { grid-column: 2; grid-row: 1; justify-self: end; }
  .resource-info { grid-column: 1; }
  .pending, .failed { text-align: right; }
}
</style>
