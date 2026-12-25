<script setup lang="ts" generic="T extends AgentOwnershipFields & { name: string }">
import { computed, ref, watch } from 'vue'
import type { AgentOwnershipFields, AgentSummary } from './contracts/types'
import { describeResourceOwners, isGenericResource } from './agentOwnership'

const props = defineProps<{
  kind: 'Skill' | 'MCP'
  agents: AgentSummary[]
  agentId: string
  items: T[]
  itemKey: (item: T) => string
  detail: (item: T) => string
  save: (item: T, ids: string[]) => Promise<unknown>
}>()
const visible = defineModel<boolean>({ required: true })
const query = ref('')
const selected = ref<string[]>([])
const saving = ref(false)
const failed = ref(0)
const target = computed(() => props.agents.find(a => a.agentId === props.agentId)?.name || props.agentId)
const filtered = computed(() => props.items.filter(item =>
  [item.name, props.detail(item), props.itemKey(item)].some(text => text.toLowerCase().includes(query.value.trim().toLowerCase()))))
const chosen = computed(() => props.items.filter(item => selected.value.includes(props.itemKey(item))))
watch(visible, open => {
  if (open) {
    selected.value = []
    query.value = ''
    failed.value = 0
  }
})
async function submit() {
  if (saving.value || !props.agentId || !chosen.value.length) return
  const id = props.agentId
  const batch = [...chosen.value]
  failed.value = 0
  saving.value = true
  try {
    for (const item of batch) {
      if (!visible.value || props.agentId !== id) return
      const saved = await props.save(item, props.kind === 'MCP' ? [id] : [...new Set([...(item.agentIds ?? []), id])])
      if (saved) selected.value = selected.value.filter(key => key !== props.itemKey(item))
      else failed.value++
    }
    if (!failed.value) visible.value = false
  } finally {
    saving.value = false
  }
}
</script>
<template>
  <el-dialog v-model="visible" class="editor-dialog resource-picker" modal-class="editor-overlay"
    :title="'添加 ' + kind" append-to-body align-center destroy-on-close width="min(560px, 92vw)"
    :close-on-click-modal="!saving" :close-on-press-escape="!saving" :show-close="!saving">
    <div class="pick-body">
      <p>为 <strong>{{ target }}</strong> 添加 {{ kind }}。{{ kind === 'MCP' ? '仅列出未绑定的服务。' : '已有绑定会保留。' }}</p>
      <el-input v-model="query" :placeholder="'搜索 ' + kind" clearable />
      <div class="pick-list">
        <label v-for="item in filtered" :key="itemKey(item)">
          <input v-model="selected" type="checkbox" :value="itemKey(item)" :disabled="saving" />
          <span><strong>{{ item.name || itemKey(item) }}</strong><small>{{ detail(item) }}</small></span>
          <small :title="describeResourceOwners(item, agents)">{{ describeResourceOwners(item, agents) }}</small>
        </label>
        <p v-if="!filtered.length">{{ items.length ? '没有匹配的资源' : '没有可添加的资源' }}</p>
      </div>
      <p v-if="chosen.some(isGenericResource)" class="warning">选中的通用资源将仅限 {{ target }} 使用，其他 Agent 将失去访问权限。</p>
      <p v-if="failed" role="alert">{{ failed }} 项保存失败。已保留勾选，可以重试。</p>
    </div>
    <template #footer>
      <el-button :disabled="saving" @click="visible = false">取消</el-button>
      <el-button type="primary" :disabled="!chosen.length" :loading="saving" @click="submit">保存绑定{{ chosen.length ? ' (' + chosen.length + ')' : '' }}</el-button>
    </template>
  </el-dialog>
</template>
<style scoped>
.pick-body { display: grid; grid-template-columns: minmax(0,1fr); gap: 14px; }
.pick-body p { margin: 0; line-height: 1.6; font-size: 13px; color: var(--text-muted); }
.pick-list { display: grid; gap: 4px; grid-template-columns: minmax(0, 1fr); max-height: 40vh; overflow: auto; }
.pick-list label { display: flex; align-items: center; gap: 12px; padding: 12px 10px; cursor: pointer; border-radius: 8px; }
.pick-list label:hover { background: var(--bg-hover); }
.pick-list label:has(:checked) { background: var(--accent-soft); }
.pick-list input { width: 16px; height: 16px; margin: 0; accent-color: var(--accent); flex: none; }
.pick-list span { min-width: 0; flex: 1; }
.pick-list strong, small { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.pick-list small { font-size: 12px; color: var(--text-muted); }
.pick-list span small { margin-top: 4px; }
.pick-list label > small { max-width: 34%; }
.pick-body .warning { color: var(--warn); background: var(--warn-soft); padding: 10px; border-radius: 8px; }
.pick-body [role=alert] { color: var(--danger); }
</style>
