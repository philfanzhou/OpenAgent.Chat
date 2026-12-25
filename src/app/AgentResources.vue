<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import WorkspaceIcon from '../shared/WorkspaceIcon.vue'
import type { ResourceKind, useAgentResources } from './useAgentResources'
import type { SettingsWorkspaceContext } from './settings.types'

const emit = defineEmits<{ manageRag: [] }>()
const props = defineProps<{ selection: ReturnType<typeof useAgentResources>; context: SettingsWorkspaceContext }>()
const { changes, applying, failed, pending, toggle, rows } = props.selection
const ctx = props.context
const kinds = [
  { name: 'Skill', icon: 'skill', create: () => ctx.openSkillTextEditor(ctx.currentAgentId.value) },
  { name: 'MCP', icon: 'plug', create: () => ctx.newMcp(ctx.currentAgentId.value) },
  { name: 'RAG', icon: 'data', create: () => emit('manageRag') },
] as const
const filter = ref<ResourceKind | ''>('')
const query = ref('')
const review = ref(false)
watch(() => pending.value.length, count => { if (!count) review.value = false })
const groups = computed(() => {
  const terms = query.value.toLowerCase().trim().split(/\s+/)
  return kinds.map(kind => {
    const items = rows.value.filter(row => row.kind === kind.name)
    const matching = items.filter(item => {
      if (review.value) return changes.value.has(item.key)
      const text = [item.name, item.detail, item.info, item.kind].join(' ').toLowerCase()
      return terms.every(term => text.includes(term))
    })
    return { ...kind, items: matching, count: items.length }
  })
})
const shown = computed(() => groups.value.filter(group => review.value
  ? group.items.length > 0
  : (!filter.value || group.name === filter.value) && (group.items.length || !query.value.trim())))
const busy = computed(() => applying.value || ctx.deletingSkill.value || ctx.savingConfig.value)
</script>
<template>
  <div class="resource-selection">
    <div v-if="!review" class="resource-controls">
      <el-input v-model="query" clearable aria-label="搜索资源" placeholder="搜索名称、用途、地址或数据集" />
      <div role="group" aria-label="资源类型">
        <button :aria-pressed="!filter" @click="filter = ''">全部</button>
        <button v-for="group in groups" :key="group.name" :aria-pressed="filter === group.name"
          @click="filter = group.name">{{ group.name }} <small>{{ group.count }}</small></button>
      </div>
    </div>
    <div class="resource-summary">
      <p v-if="review" class="resource-tip">共 {{ pending.length }} 项变更，点击任意一项可撤销。</p>
      <p v-else class="resource-tip">通用资源已可用，勾选后仅限当前 Agent。解除最后一个绑定会恢复通用。</p>
      <el-button v-if="pending.length" link type="primary" @click="review = !review">{{ review ? '返回列表' : '查看变更' }}</el-button>
    </div>
    <section v-for="group in shown" :key="group.name" :aria-label="group.name + ' 资源'">
      <header :class="group.name.toLowerCase()">
        <WorkspaceIcon :name="group.icon" /><strong>{{ group.name }}</strong>
        <span>{{ group.items.length }} 项</span>
        <el-button v-if="!pending.length" link type="primary" :disabled="busy" @click="group.create">{{ group.name === 'RAG' ? '管理 RAG ↗' : '＋ 新建 ' + group.name }}</el-button>
      </header>
      <div v-for="row in group.items" :key="row.key" class="resource-line" :class="{ changed: changes.has(row.key), failed: failed.has(row.key) }">
        <label :class="{ locked: row.readonly }">
          <input type="checkbox" :aria-label="row.kind + ' ' + row.name" :checked="row.bound !== changes.has(row.key)"
            :disabled="busy || row.readonly" @change="toggle(row.key)" />
          <span class="resource-name">
            <strong :title="row.name">{{ row.name }}</strong>
            <small v-if="row.detail" :title="row.detail">{{ row.detail }}</small>
          </span>
          <span class="resource-info">{{ row.info }}</span>
          <span class="resource-scope" :class="{ bound: row.bound }" :title="row.scope">
            <template v-if="failed.has(row.key)">保存失败</template>
            <template v-else-if="changes.has(row.key)">{{ row.bound ? '待解除' : row.owners.length ? '待添加绑定' : '通用 → 仅当前' }}</template>
            <template v-else-if="row.legacy">存量</template>
            <template v-else>{{ row.bound ? '已绑定' : row.scope }}{{ row.readonly ? ' · 只读' : '' }}</template>
          </span>
        </label>
        <el-button v-if="row.removeLegacy" link type="danger" :disabled="busy || !!pending.length || !ctx.skillCatalogLoaded.value" @click="row.removeLegacy()">删除内嵌 Skill</el-button>
      </div>
      <p v-if="!group.items.length" class="resource-empty">暂无可选的 {{ group.name }}</p>
    </section>
    <div v-if="!shown.length" class="resource-empty">没有匹配的资源 <el-button link type="primary" @click="query = ''; filter = ''">清除筛选</el-button></div>
  </div>
</template>
<style scoped>
.resource-selection { font-size: 13px; color: var(--text); min-width: 0; }
.resource-controls { display: flex; align-items: center; gap: 12px; position: sticky; top: -10px; padding: 10px 0; margin-top: -10px; z-index: 1; background: var(--bg); }
.resource-controls [role=group] { display: flex; align-items: center; background: var(--bg-sink); border-radius: 8px; padding: 3px; }
.resource-controls button { flex: 1; border: 0; background: transparent; color: var(--text-muted); cursor: pointer; font: inherit; padding: 5px 12px; border-radius: 6px; white-space: nowrap; }
.resource-controls button[aria-pressed=true] { background: var(--bg); color: var(--text); box-shadow: 0 1px 3px #0001; font-weight: 600; }
.resource-controls button small { color: var(--text-muted); font-size: 11px; }
.resource-summary { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 22px; }
.resource-tip, .resource-empty { color: var(--text-muted); font-size: 12px; line-height: 1.6; margin: 0; }
.resource-empty { padding: 18px; text-align: center; }
section { margin-top: 18px; }
header { display: flex; align-items: center; gap: 8px; background: var(--bg-subtle); border-block: 1px solid var(--border); padding: 7px 12px; }
header span { margin-right: auto; color: var(--text-muted); font-size: 12px; }
.skill svg { color: #8b66cb; }
.mcp svg { color: var(--accent-hover); }
.rag svg { color: #4982cb; }
.resource-line { display: flex; align-items: center; border-bottom: 1px solid var(--border); }
.resource-line:hover { background: var(--bg-subtle); }
.resource-line label { flex: 1; min-width: 0; display: grid; grid-template-columns: 18px minmax(0, 1fr) auto minmax(86px, 17%); align-items: center; gap: 12px; padding: 10px 12px; cursor: pointer; }
.resource-line .locked { cursor: default; }
.resource-line input { width: 16px; height: 16px; margin: 0; accent-color: var(--accent-hover); cursor: inherit; }
.resource-name strong, .resource-name small, .resource-scope { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.resource-name strong { font-weight: 550; }
.resource-name small, .resource-info, .resource-scope { font-size: 12px; color: var(--text-muted); }
.resource-name small { margin-top: 3px; }
.resource-scope { text-align: right; }
.resource-scope.bound { color: var(--accent-hover); }
.resource-line.changed { background: var(--accent-soft); }
.changed .resource-scope { color: var(--accent-hover); font-weight: 600; }
.failed .resource-scope { color: var(--danger); }
@media (max-width: 700px) {
  .resource-controls { flex-direction: column; align-items: stretch; gap: 8px; }
  .resource-controls button { padding-inline: 6px; }
  .resource-line label { grid-template-columns: 16px minmax(0,1fr) 75px; gap: 4px 9px; padding-inline: 5px; }
  .resource-info { grid-column: 2; }
  .resource-scope { grid-column: 3; grid-row: 1; white-space: normal; }
}
</style>
