<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ElMessage, ElMessageBox, ElPagination, ElPopover, ElSkeleton } from 'element-plus'
import WorkspaceIcon from '../../shared/WorkspaceIcon.vue'
import McpToolTrial from './McpToolTrial.vue'
import { useToolCatalog, type Tool } from './toolCatalog'

const props = defineProps<{ id: string; canEditDefinition: boolean }>()
defineEmits<{ close: [] }>()
const context = useToolCatalog(props.id, () => props.canEditDefinition)
const { catalog, busy, action, error, result, load, toggle, dispose } = context
const query = ref('')
const filter = ref('all')
const page = ref(1)
const pageSize = 10
const picked = ref<Tool>()
const showDetails = ref(false)
const list = ref<HTMLElement>()
const tools = computed(() => catalog.value?.tools ?? [])
const agentNames = computed(() => catalog.value?.agents.map(a => a.name || a.agentId) ?? [])
const scope = computed(() => agentNames.value.length > 2 ? agentNames.value.length + ' 个 Agent' : agentNames.value.join('、'))
const labels = { all: '全部状态', enabled: '已启用', disabled: '已停用', unsupported: '不支持' }

function state(tool: Tool) {
  return !tool.supported ? 'unsupported' : tool.enabled ? 'enabled' : 'disabled'
}
const counts = computed(() => {
  const byState = { all: tools.value.length, enabled: 0, disabled: 0, unsupported: 0 }
  for (const tool of tools.value) byState[state(tool)]++
  return byState
})
const matches = computed(() => {
  const words = query.value.toLowerCase().trim().split(/\s+/).filter(Boolean)
  return tools.value.filter(tool => {
    if (filter.value !== 'all' && state(tool) !== filter.value) return false
    if (!words.length) return true
    const text = [tool.name, ...Object.keys(tool.inputSchema?.properties ?? {}), ...(tool.inputSchema?.required ?? [])].join(' ').toLowerCase()
    return words.every(word => text.includes(word))
  })
})
const visible = computed(() => matches.value.slice((page.value - 1) * pageSize, page.value * pageSize))
const selected = computed(() => picked.value && visible.value.includes(picked.value) ? picked.value : visible.value[0])

watch([query, filter], () => { page.value = 1 })
watch([page, query, filter], () => { list.value?.scrollTo(0, 0) }, { flush: 'post' })
watch(selected, tool => {
  result.value = undefined
  if (tool) error.value = ''
})
watch(catalog, data => {
  if (!data) return
  page.value = Math.min(page.value, Math.max(1, Math.ceil(matches.value.length / pageSize)))
  const previous = picked.value
  picked.value = previous && visible.value.find(tool => tool.name === previous.name)
  if (!picked.value) showDetails.value = false
})
onMounted(load)
onBeforeUnmount(dispose)

function select(tool: Tool) {
  picked.value = tool
  showDetails.value = true
}
async function change(tool: Tool) {
  const verb = tool.enabled ? '停用' : '启用'
  const prompt = '确认' + verb + '「' + props.id + ' / ' + tool.name + '」？变更将从下一轮生效，影响选用此服务的所有 Agent。'
  await toggle(tool, () => ElMessageBox.confirm(prompt, verb + '工具', {
    type: 'warning', confirmButtonText: '确认' + verb, cancelButtonText: '取消',
  }).then(() => true, () => false))
  if (tools.value.some(item => item.name === tool.name && item.enabled !== tool.enabled))
    ElMessage.success('已' + verb + ' ' + tool.name + '，下一轮生效')
}
</script>

<template>
  <el-dialog :model-value="true" append-to-body class="mcp-tools-dialog" width="min(1020px, calc(100vw - 40px))"
    :title="id + ' · MCP 工具'" :close-on-click-modal="false" @close="dispose" @closed="$emit('close')">
    <template #header="{ titleId }">
      <div class="tool-heading">
        <i><WorkspaceIcon name="plug" /></i>
        <div class="tool-title">
          <h2 :id="titleId">MCP 工具 <span :title="id">{{ id }}</span></h2>
          <div v-if="catalog" class="tool-meta">
            <ElPopover v-if="catalog.agents.length" trigger="click" :width="264" placement="bottom-start">
              <template #reference>
                <button type="button" class="scope" aria-label="查看可用范围">
                  <span>{{ canEditDefinition ? '可用范围' : '可见范围' }} · {{ scope }}</span><WorkspaceIcon name="down" />
                </button>
              </template>
              <strong>范围内可见的 Agent（{{ catalog.agents.length }}）</strong>
              <ul class="scope-agents">
                <li v-for="agent in catalog.agents" :key="agent.agentId">{{ agent.name || agent.agentId }}
                  <small v-if="agent.name && agent.name !== agent.agentId">{{ agent.agentId }}</small>
                </li>
              </ul>
            </ElPopover>
            <span v-else>暂无可用 Agent</span>
            <span class="runtime">{{ catalog.piSupported ? 'OpenCode / Pi' : 'OpenCode · Pi 不支持 SSE' }}</span>
          </div>
        </div>
        <el-button :disabled="busy" aria-label="刷新工具" class="reload-tools" @click="load">
          <WorkspaceIcon name="retry" /><span>刷新工具</span>
        </el-button>
      </div>
    </template>

    <div v-if="busy && !catalog" class="discover" role="status" aria-busy="true">
      <strong>{{ action === 'toggle' ? '正在更新工具状态…' : '正在读取工具目录…' }}</strong>
      <el-skeleton :rows="7" animated />
    </div>
    <div v-else-if="!catalog || !tools.length" class="tool-empty">
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-else>此服务尚未提供工具。</p>
      <el-button v-if="error" @click="load">重新加载</el-button>
    </div>
    <div v-else class="tool-browser" :class="{ inspecting: showDetails && selected }">
      <aside>
        <div class="tool-filters">
          <div class="filter-line">
            <strong>工具列表 <small>{{ matches.length }}</small></strong>
            <el-select v-model="filter" size="small" aria-label="工具状态" :disabled="busy">
              <el-option v-for="(label, value) in labels" :key="value" :value="value" :label="label + ' (' + counts[value] + ')'" />
            </el-select>
          </div>
          <el-input v-model="query" placeholder="搜索工具名或参数" aria-label="搜索工具" clearable :disabled="busy">
            <template #prefix><WorkspaceIcon name="search" /></template>
          </el-input>
        </div>
        <div ref="list" class="tool-list">
          <button v-for="(tool, index) in visible" :key="tool.name + index" type="button"
            :aria-pressed="tool === selected" :disabled="busy" @click="select(tool)">
            <span :title="tool.name">{{ tool.name }}</span>
            <small class="tool-state" :class="state(tool)">{{ labels[state(tool)] }}</small>
          </button>
          <div v-if="!visible.length" class="tool-empty">
            没有匹配的工具
            <el-button link type="primary" @click="query = ''; filter = 'all'">清除筛选</el-button>
          </div>
        </div>
        <el-pagination v-model:current-page="page" :disabled="busy" :page-size="pageSize" :total="matches.length"
          hide-on-single-page layout="prev, pager, next" size="small" :pager-count="5" />
      </aside>
      <section v-if="selected" :key="tools.indexOf(selected)" class="tool-detail" aria-label="工具详情">
        <el-button class="back" link aria-label="返回列表" :disabled="busy" @click="showDetails = false">← 返回列表</el-button>
        <div class="tool-summary">
          <div><h3><template v-for="(part, i) in selected.name.split(/(?<=[_.-])/)" :key="i">{{ part }}<wbr /></template></h3>
            <span class="tool-state" :class="state(selected)">{{ labels[state(selected)] }}</span>
          </div>
          <el-button v-if="canEditDefinition && selected.supported" :disabled="busy" :loading="action === 'toggle'"
            :type="selected.enabled ? 'default' : 'primary'" plain @click="change(selected)">{{ selected.enabled ? '停用工具' : '启用工具' }}</el-button>
        </div>
        <p v-if="!canEditDefinition" class="policy">调整工具状态需要可用范围内全部 Agent 的管理权限。</p>
        <McpToolTrial :tool="selected" :context="context" />
      </section>
      <div v-else class="tool-empty no-selection">调整搜索条件后选择工具</div>
    </div>
  </el-dialog>
</template>

<style scoped>
:global(.el-dialog.mcp-tools-dialog) { margin: auto; display: flex; flex-direction: column; padding: 0; height: min(728px, calc(100dvh - 64px)); overflow: hidden; }
:global(.mcp-tools-dialog .el-dialog__header) { padding: 17px 64px 17px 22px; margin: 0; border-bottom: 1px solid var(--border); }
:global(.mcp-tools-dialog .el-dialog__headerbtn) { top: 24px; }
:global(.mcp-tools-dialog .el-dialog__body) { flex: 1; min-height: 0; padding: 0; color: var(--text); }
.tool-heading, .tool-meta, .tool-summary, .filter-line, .tool-summary > div { display: flex; align-items: center; gap: 12px; }
.tool-heading i { flex: none; display: grid; place-items: center; width: 38px; height: 38px; color: var(--accent-hover); background: var(--accent-soft); border-radius: 10px; }
.tool-heading i svg { width: 22px; height: 22px; }
.tool-title { min-width: 0; margin-right: auto; }
h2, h3 { color: var(--text); line-height: 1.4; margin: 0; }
h2 { display: flex; gap: 12px; align-items: center; font-size: 18px; white-space: nowrap; }
h2 span { font: 500 14px var(--font-mono); color: var(--text-muted); }
.tool-meta { color: var(--text-muted); font-size: 12px; margin-top: 4px; }
.scope { display: flex; align-items: center; gap: 4px; padding: 0; min-width: 0; background: none; border: 0; cursor: pointer; }
.scope:hover { color: var(--accent-hover); }
.scope svg { flex: none; width: 13px; height: 13px; }
.scope-agents { list-style: none; padding: 0; max-height: min(250px, 45dvh); overflow: auto; margin: 8px 0 0; }
.scope-agents li { display: flex; justify-content: space-between; gap: 8px; padding: 6px 0; font-size: 13px; overflow-wrap: anywhere; }
.scope-agents small { color: var(--text-muted); }
.runtime { border-left: 1px solid var(--border); padding-left: 12px; flex: none; }
.scope span, h2 span, .tool-list button > span { white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.reload-tools span { margin-left: 7px; }
.tool-browser { display: grid; height: 100%; grid-template-columns: 308px minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); }
aside { display: flex; flex-direction: column; background: var(--bg-subtle); border-right: 1px solid var(--border); min-width: 0; }
.tool-filters { padding: 18px 16px 12px; }
.filter-line { justify-content: space-between; margin-bottom: 14px; font-size: 14px; }
.filter-line small { font-weight: 400; color: var(--text-muted); margin-left: 4px; }
.filter-line .el-select { width: 122px; }
.tool-list { flex: 1; overflow-y: auto; padding: 0 9px 12px; min-height: 0; }
.tool-list button { display: flex; align-items: center; gap: 12px; width: 100%; padding: 12px 10px; border: 0; border-radius: 8px; margin-bottom: 2px; text-align: left; font: 500 13px/20px var(--font-mono); cursor: pointer; background: none; }
.tool-list button:hover { background: var(--bg-hover); }
.tool-list button[aria-pressed=true] { color: var(--accent-hover); background: var(--accent-soft); box-shadow: inset 0 0 0 1px var(--accent-border); }
.tool-state { flex: none; display: inline-flex; gap: 6px; align-items: center; font: 400 12px/20px var(--font-sans); color: var(--text-muted); }
.tool-state::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: var(--text-faint); }
.tool-state.enabled::before { background: var(--accent); }
.tool-state.unsupported { color: var(--warn); }
.tool-state.unsupported::before { background: var(--warn); }
.tool-list small { margin-left: auto; }
.el-pagination { padding: 12px 4px; justify-content: center; border-top: 1px solid var(--border); --el-color-primary: var(--accent-hover); }
.tool-detail { overflow: auto; padding: 24px 28px; min-width: 0; }
.tool-summary { justify-content: space-between; border-bottom: 1px solid var(--border); padding-bottom: 18px; margin-bottom: 22px; }
.tool-summary > div { flex-wrap: wrap; gap: 5px 12px; min-width: 0; }
h3 { font: 600 18px/1.5 var(--font-mono); overflow-wrap: anywhere; }
.policy { font-size: 13px; color: var(--text-muted); margin: 0 0 18px; }
.tool-empty { display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 12px; min-height: 145px; height: 100%; font-size: 13px; color: var(--text-muted); padding: 16px; }
.tool-empty p { margin: 0; }
.discover { padding: 32px; display: grid; gap: 24px; }
.back { display: none; }
@media (max-width: 760px) {
  :global(.el-dialog.mcp-tools-dialog) { width: calc(100vw - 16px); height: calc(100dvh - 24px); }
  :global(.mcp-tools-dialog .el-dialog__header) { padding: 14px 58px 14px 16px; }
  :global(.mcp-tools-dialog .el-dialog__headerbtn) { top: 18px; }
  .tool-summary, .tool-heading { gap: 8px; }
  .tool-heading i, .reload-tools span, .no-selection, .tool-detail { display: none; }
  .tool-meta { flex-direction: column; align-items: flex-start; gap: 2px; }
  .scope { max-width: 100%; }
  .runtime { padding-left: 0; border: 0; }
  .reload-tools { width: 32px; padding: 0; }
  .tool-browser { grid-template-columns: minmax(0, 1fr); }
  .tool-browser.inspecting aside { display: none; }
  .tool-browser.inspecting .tool-detail { display: block; padding: 16px; }
  .tool-list button { padding-block: 14px; }
  .tool-list button[aria-pressed=true] { color: var(--text); background: none; box-shadow: none; }
  .back { display: inline-flex; margin-bottom: 16px; }
  .tool-summary > div { display: grid; }
}
</style>
