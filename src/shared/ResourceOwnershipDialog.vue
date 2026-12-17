<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { AgentSummary } from './contracts/types'
import { GENERIC_LABEL, UNASSIGNED_LABEL } from './agentOwnership'

type Mode = 'generic' | 'agents' | 'unassigned'

const props = defineProps<{
  agents: AgentSummary[]
  resourceName: string
  /** 当前归属：空数组通用，非空专属，null 未归类。 */
  current: string[] | null
}>()
const visible = defineModel<boolean>({ required: true })
const emit = defineEmits<{ save: [agentIds: string[] | null] }>()

const mode = ref<Mode>('generic')
const selected = ref<string[]>([])

// 每次打开都回到当前归属，避免沿用上一个资源的草稿。
watch(() => [visible.value, props.current] as const, () => {
  if (!visible.value) return
  mode.value = props.current == null ? 'unassigned' : props.current.length === 0 ? 'generic' : 'agents'
  selected.value = [...(props.current ?? [])]
}, { immediate: true })

const canSave = computed(() => mode.value !== 'agents' || selected.value.length > 0)

function submit(): void {
  emit('save', mode.value === 'generic' ? [] : mode.value === 'unassigned' ? null : [...selected.value])
  visible.value = false
}
</script>

<template>
  <el-dialog v-model="visible" class="editor-dialog" modal-class="editor-overlay" title="设置归属" width="min(560px, calc(100vw - 32px))" append-to-body destroy-on-close>
    <p class="ownership-target">{{ resourceName }}</p>
    <el-radio-group v-model="mode" class="ownership-modes">
      <el-radio value="generic">{{ GENERIC_LABEL }}：对所有 Agent 可用</el-radio>
      <el-radio value="agents">指定 Agent</el-radio>
      <el-radio value="unassigned">{{ UNASSIGNED_LABEL }}：不对任何 Agent 生效</el-radio>
    </el-radio-group>
    <el-checkbox-group v-if="mode === 'agents'" v-model="selected" class="ownership-agents">
      <el-checkbox v-for="agent in agents" :key="agent.agentId" :value="agent.agentId">{{ agent.name || agent.agentId }}</el-checkbox>
    </el-checkbox-group>
    <el-alert v-if="mode === 'generic'" title="设为通用后，租户内所有 Agent 都可以使用它。" type="warning" :closable="false" />
    <el-alert v-if="mode === 'unassigned'" title="解除归属后，任何 Agent 都不再使用它，直到重新指定。" type="info" :closable="false" />
    <template #footer>
      <el-button @click="visible = false">取消</el-button>
      <el-button type="primary" :disabled="!canSave" @click="submit">保存归属</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.ownership-target { margin: 0 0 12px; font-weight: 600; overflow-wrap: anywhere; }
.ownership-modes { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
.ownership-agents { display: flex; flex-direction: column; gap: 8px; margin: 12px 0; }
.ownership-agents :deep(.el-checkbox) { height: auto; margin-right: 0; }
.el-alert { margin-top: 12px; }
</style>
