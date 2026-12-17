<script setup lang="ts">
import { computed, ref } from 'vue'
import { ElPopover } from 'element-plus'
import type { AgentOwnershipFields, AgentSummary } from './contracts/types'
import { describeResourceOwners, isGenericResource } from './agentOwnership'
import WorkspaceIcon from './WorkspaceIcon.vue'

const props = defineProps<{
  agents: AgentSummary[]
  resource: AgentOwnershipFields
  name: string
  save: (ids: string[]) => Promise<unknown>
}>()
const selected = ref<string[]>([])
const query = ref('')
const saving = ref(false)
const popover = ref<InstanceType<typeof ElPopover>>()
const owners = computed(() => describeResourceOwners(props.resource, props.agents))
const filtered = computed(() => props.agents.filter(agent =>
  [agent.name, agent.agentId].some(text => text?.toLowerCase().includes(query.value.trim().toLowerCase()))))
const changed = computed(() => {
  const current = props.resource.agentIds ?? []
  return current.length !== selected.value.length || selected.value.some(id => !current.includes(id))
})
function begin() {
  query.value = ''
  selected.value = [...(props.resource.agentIds ?? [])]
}
async function submit() {
  if (!changed.value || saving.value) return
  saving.value = true
  try {
    if (await props.save([...selected.value])) popover.value?.hide()
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <ElPopover ref="popover" trigger="click" placement="bottom-start" :width="296" :show-arrow="false"
    :offset="6" :persistent="false" transition="" @before-enter="begin">
    <template #reference>
      <button type="button" class="scope-button" :disabled="saving" :class="{ generic: isGenericResource(resource) }"
        :aria-label="'绑定 Agent · ' + name">
        <span :title="owners">{{ owners }}</span><WorkspaceIcon name="down" />
      </button>
    </template>
    <div class="binding-menu" @keydown.esc.stop="popover?.hide()">
      <el-input v-model="query" placeholder="搜索 Agent" clearable size="small" />
      <button type="button" :aria-pressed="!selected.length" @click="selected = []">
        <WorkspaceIcon v-if="!selected.length" name="steps" /><span v-else class="spacer" />通用<small>所有 Agent</small>
      </button>
      <div class="choices">
        <label v-for="agent in filtered" :key="agent.agentId">
          <input v-model="selected" type="checkbox" :value="agent.agentId" />
          <span>{{ agent.name || agent.agentId }}</span><small v-if="agent.name">{{ agent.agentId }}</small>
        </label>
        <p v-if="!filtered.length">没有匹配的 Agent</p>
      </div>
      <footer>
        <small>{{ selected.length ? '仅限所选 ' + selected.length + ' 个 Agent' : '所有 Agent 可用' }}</small>
        <el-button size="small" text :disabled="saving" @click="popover?.hide()">取消</el-button>
        <el-button size="small" type="primary" :disabled="!changed" :loading="saving" @click="submit">保存</el-button>
      </footer>
    </div>
  </ElPopover>
</template>
<style scoped>
.binding-menu { font-size: 13px; color: var(--text); }
.binding-menu > button, label { display: flex; gap: 8px; align-items: center; border: none; border-radius: 6px; color: inherit; background: transparent; cursor: pointer; width: 100%; padding: 9px 6px; text-align: left; font-size: inherit; }
.binding-menu > button { margin: 8px 0 4px; }
.binding-menu > button:hover, label:hover { background: var(--bg-hover); }
.binding-menu > [aria-pressed=true] { background: var(--accent-soft); color: var(--accent-hover); }
.choices { max-height: min(224px, 30vh); overflow: auto; }
input, .spacer { width: 16px; height: 16px; margin: 0; accent-color: var(--accent); flex: none; }
small, label span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
small, p { margin-left: auto; color: var(--text-muted); font-size: 12px; }
footer { display: flex; align-items: center; border-top: 1px solid var(--border); padding-top: 10px; margin-top: 6px; }
footer small { margin: 0 auto 0 0; }
footer .el-button { margin-left: 4px; }
</style>
