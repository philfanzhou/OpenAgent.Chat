<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { ResourceKind, ResourceRow } from './useAgentResources'

const props = defineProps<{ kind: ResourceKind; items: ResourceRow[]; agent: string }>()
const emit = defineEmits<{ select: [kind: ResourceKind, keys: ReadonlySet<string>]; closed: [] }>()
const open = ref(true)
const query = ref('')
const selected = ref(new Set<string>())
const onlySelected = ref(false)
const page = ref(1)
const pageSize = 6
const list = ref<HTMLElement>()
const placeholder = { Skill: '搜索名称、描述或文件名', MCP: '搜索服务名称、地址或协议', RAG: '搜索知识库名称、数据集或地址' }
const results = computed(() => {
  const terms = query.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return props.items.filter(row => {
    if (onlySelected.value && !selected.value.has(row.key)) return false
    if (!terms.length) return true
    const text = [row.name, row.detail, row.info].join(' ').toLowerCase()
    return terms.every(term => text.includes(term))
  })
})
const visible = computed(() => results.value.slice((page.value - 1) * pageSize, page.value * pageSize))
const restricts = computed(() => props.items.some(row => !row.owners.length && selected.value.has(row.key)))
watch([query, onlySelected], () => { page.value = 1 })
watch([page, query, onlySelected], () => list.value?.scrollTo(0, 0))
watch(() => selected.value.size, count => { if (!count) onlySelected.value = false })
function toggleSelected() {
  onlySelected.value = !onlySelected.value
  query.value = ''
}
function accept() {
  emit('select', props.kind, selected.value)
  open.value = false
}
</script>
<template>
  <el-dialog v-model="open" class="resource-picker" :title="'添加 ' + kind" width="min(680px, calc(100vw - 24px))"
    append-to-body align-center destroy-on-close @closed="emit('closed')">
    <div class="picker-tools">
      <el-input v-model="query" clearable :aria-label="'搜索 ' + kind" :placeholder="placeholder[kind]" />
      <button type="button" :aria-pressed="onlySelected" :disabled="!selected.size" @click="toggleSelected">
        {{ onlySelected ? '显示全部' : '已选 ' + selected.size }}
      </button>
    </div>
    <div ref="list" class="picker-list" :style="{ '--rows': Math.max(1, Math.min(items.length, pageSize)) }">
      <label v-for="row in visible" :key="row.key" :class="{ checked: selected.has(row.key) }">
        <input v-model="selected" type="checkbox" :value="row.key" :aria-label="kind + ' ' + row.name" />
        <span class="picker-name">
          <strong :title="row.name">{{ row.name }}</strong>
          <small v-if="row.detail" :title="row.detail">{{ row.detail }}</small>
        </span>
        <span class="picker-info">{{ row.info }}</span>
        <span class="picker-scope" :title="row.scope">{{ row.scope }}</span>
      </label>
      <p v-if="!visible.length">
        <template v-if="query">没有匹配的 {{ kind }} <el-button link type="primary" @click="query = ''">清除搜索</el-button></template>
        <template v-else>暂无可添加的 {{ kind }}</template>
      </p>
    </div>
    <div class="picker-pages">
      <span>共 {{ results.length }} 项</span>
      <el-pagination v-model:current-page="page" :total="results.length" :page-size="pageSize" :pager-count="5"
        size="small" layout="prev, pager, next" hide-on-single-page />
    </div>
    <template #footer>
      <div class="picker-actions">
        <span :class="{ warning: restricts }" :title="agent">{{ restricts ? '所选通用资源保存后仅限当前 Agent 使用' : '添加到 ' + agent }}</span>
        <el-button @click="open = false">取消</el-button>
        <el-button type="primary" :disabled="!selected.size" @click="accept">添加所选 ({{ selected.size }})</el-button>
      </div>
    </template>
  </el-dialog>
</template>
<style>
.el-dialog.resource-picker { display: flex; flex-direction: column; max-height: calc(100dvh - 32px); margin: auto; padding: 20px; --el-color-primary: var(--accent-hover); }
.resource-picker .el-dialog__body { display: flex; flex-direction: column; min-height: 0; }
.resource-picker .el-dialog__footer { border-top: 1px solid var(--border); padding-top: 14px; }
@media (max-width: 600px) {
  .el-dialog.resource-picker { padding: 15px 12px; }
}
</style>
<style scoped>
.picker-tools, .picker-actions, .picker-pages { display: flex; align-items: center; gap: 10px; }
.picker-tools button { white-space: nowrap; min-width: 76px; height: 36px; border: 1px solid var(--border); border-radius: var(--r-sm); background: var(--bg); font: inherit; color: var(--accent-hover); cursor: pointer; }
.picker-tools button:disabled { color: var(--text-muted); cursor: default; }
.picker-tools button[aria-pressed=true], .picker-tools button:enabled:hover { border-color: var(--accent-border); background: var(--accent-soft); }
.picker-list { --row-height: 62px; height: calc(var(--rows) * var(--row-height) + 2px); margin-top: 14px; overflow: auto; overscroll-behavior: contain; border-block: 1px solid var(--border); color: var(--text-muted); font-size: 12px; line-height: 18px; }
.picker-list label { display: grid; align-items: center; grid-template-columns: 16px minmax(0, 1fr) auto 100px; gap: 12px; padding: 8px 10px; min-height: var(--row-height); cursor: pointer; }
.picker-list label + label { border-top: 1px solid var(--border); }
.picker-list label:hover { background: var(--bg-subtle); }
.picker-list label.checked { background: var(--accent-soft); }
.picker-list input { width: 16px; height: 16px; margin: 0; accent-color: var(--accent-hover); cursor: pointer; }
.picker-name strong, .picker-name small, .picker-scope, .picker-actions > span { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.picker-name strong { font-weight: 550; color: var(--text); font-size: 13px; }
.picker-name small { font-size: 12px; margin-top: 4px; }
.picker-scope { text-align: right; }
.picker-list p { text-align: center; margin: 20px auto; }
.picker-pages { flex: none; justify-content: space-between; min-height: 48px; font-size: 12px; color: var(--text-muted); }
.picker-actions > span { margin-right: auto; color: var(--text-muted); font-size: 12px; text-align: left; }
.picker-actions > span.warning { color: var(--warn); white-space: normal; }
.picker-actions .el-button { margin-left: 0; }
@media (max-width: 600px) {
  .picker-list label { grid-template-columns: 16px minmax(0,1fr) 75px; gap: 4px 9px; padding-inline: 5px; }
  .picker-list { --row-height: 80px; }
  .picker-info { grid-column: 2 / 4; }
  .picker-scope { grid-column: 3; grid-row: 1; }
  .picker-pages { flex-wrap: wrap; gap: 4px; padding-block: 6px; }
  .picker-actions { flex-wrap: wrap; justify-content: flex-end; }
  .picker-actions > span { width: 100%; }
}
</style>
